"""
prepare_r2_tiles.py - Packages preprocessed uint16 BIP cubes for Cloudflare R2 & WebGIS.

For each preprocessed zone under data/processed/cubes/<zone_id>/ (or raw ENVI .hdr+.bin):
1. Copies/generates R2-ready artifacts in outputs/r2_staging/:
   - flightlines/<zone_id>.bip.u16     (O(1) byte-offset binary cube for Worker Range reads)
   - flightlines/<zone_id>.meta.json   (geometry, wavelengths, affine/UTM metadata)
   - overlays/<zone_id>/rgb.png        (True Color: ~640/550/460 nm, percentile stretched)
   - overlays/<zone_id>/cir.png        (False Color CIR: ~850/650/550 nm)
   - overlays/<zone_id>/ndre.png       (Red-Edge Nitrogen colormap)
   - overlays/<zone_id>/ndti.png       (Cellulose / Tillage Residue colormap)
2. Runs Vertex Component Analysis (VCA) on valid pixels to extract real scene endmembers
   and labels them against the Indian reference spectral library.
3. Emits metadata/flightlines_manifest.geojson with exact cropped footprints & quad corners.
"""

import argparse
import json
import logging
import os
import re
import shutil
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
from PIL import Image

from src.bharat_bench.emit_downloader import (
    INDIA_EMIT_ZONES,
    crop_emit_nc_to_bip_u16,
)
from src.data_ingestion.cog_builder import (
    apply_colormap as _apply_colormap,
    build_emit_corridor_cogs,
    build_envi_corridor_cogs,
    compute_mode_rgba_dict,
    stretch_channel as _stretch_channel,
)
from src.data_ingestion.download_datasets import ZONE_SEARCH_SPECS
from src.data_ingestion.preprocess_cubes import (
    UINT16_NODATA,
    UINT16_SCALE,
    preprocess_envi_zone,
)
from src.gis_spectroscopy.endmember_vca import (
    label_endmembers_with_sam,
    load_endmember_library_with_wavelengths,
    vertex_component_analysis,
)
from src.gis_spectroscopy.linear_unmixing import classify_endmember_bucket
from src.gis_spectroscopy.wavelength_utils import resample_spectrum

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("BharatSpectral.R2Packager")


def extract_acquisition_date(
    meta: Dict[str, Any],
    raw_hdr_path: Optional[str] = None,
    raw_nc_path: Optional[str] = None,
) -> Optional[str]:
    """Extracts the UTC acquisition date (YYYY-MM-DD) from scene metadata or source filenames."""
    for key in ("acquisition_date", "time_start"):
        val = meta.get(key)
        if isinstance(val, str):
            m = re.search(r"(\d{4}-\d{2}-\d{2})", val)
            if m:
                return m.group(1)

    candidates = [
        meta.get("source_nc"),
        meta.get("source_hdr"),
        meta.get("flightline_stem"),
        raw_nc_path,
        raw_hdr_path,
    ]
    for candidate in candidates:
        if not isinstance(candidate, str) or not candidate:
            continue
        base = os.path.basename(candidate)
        m_ang = re.search(r"ang(\d{4})(\d{2})(\d{2})t", base, re.IGNORECASE)
        if m_ang:
            return f"{m_ang.group(1)}-{m_ang.group(2)}-{m_ang.group(3)}"
        m_emit = re.search(r"EMIT_L2A_RFL_\d+_(\d{4})(\d{2})(\d{2})T", base, re.IGNORECASE)
        if m_emit:
            return f"{m_emit.group(1)}-{m_emit.group(2)}-{m_emit.group(3)}"

    return None


def generate_overlay_pngs(bip_path: str, meta: Dict[str, Any], overlay_dir: str) -> List[str]:
    """Generates transparent RGBA PNG overlays (rgb, cir, ndre, ndti) from a uint16 BIP cube."""
    os.makedirs(overlay_dir, exist_ok=True)
    rows, cols, bands = int(meta["rows"]), int(meta["cols"]), int(meta["total_bands"])
    wls = np.asarray(meta["wavelengths"], dtype=np.float64)
    scale = float(meta.get("scale_factor", UINT16_SCALE))
    nodata_u16 = int(meta.get("nodata_uint16", UINT16_NODATA))

    mm = np.memmap(bip_path, dtype="<u2", mode="r", shape=(rows, cols, bands))

    # Determine valid pixels across multiple clean bands
    valid_bands = meta.get("valid_band_indices") or list(range(bands))
    check_bands = sorted({int(valid_bands[int(f * (len(valid_bands) - 1))]) for f in (0.1, 0.3, 0.5, 0.7, 0.9)})
    valid_mask = np.all(mm[:, :, check_bands] != nodata_u16, axis=-1)

    def band_at(target_nm: float) -> np.ndarray:
        if wls.size == 0:
            return np.zeros((rows, cols), dtype=np.float32)
        if target_nm <= wls[0]:
            idx0, idx1, t = 0, 0, 0.0
        elif target_nm >= wls[-1]:
            idx0, idx1, t = len(wls) - 1, len(wls) - 1, 0.0
        else:
            pos = int(np.searchsorted(wls, target_nm, side="left"))
            if abs(wls[pos] - target_nm) <= 1e-3:
                idx0, idx1, t = pos, pos, 0.0
            else:
                idx0 = max(0, pos - 1)
                idx1 = min(len(wls) - 1, pos)
                dx = wls[idx1] - wls[idx0]
                t = float((target_nm - wls[idx0]) / dx) if abs(dx) > 1e-7 else 0.0

        b0 = mm[:, :, idx0].astype(np.float32) / scale
        if idx0 == idx1 or t == 0.0:
            arr = b0
        else:
            b1 = mm[:, :, idx1].astype(np.float32) / scale
            arr = b0 + t * (b1 - b0)
        arr[~valid_mask] = 0.0
        return arr

    band_dict = {
        "460": band_at(460.0),
        "550": band_at(550.0),
        "640": band_at(640.0),
        "720": band_at(720.0),
        "790": band_at(790.0),
        "850": band_at(850.0),
        "1660": band_at(1660.0),
        "2330": band_at(2330.0),
    }
    del mm

    rgba_modes = compute_mode_rgba_dict(band_dict, valid_mask)
    created: List[str] = []
    for mode_name, rgba in rgba_modes.items():
        out_path = os.path.join(overlay_dir, f"{mode_name}.png")
        Image.fromarray(rgba, mode="RGBA").save(out_path, optimize=True)
        created.append(out_path)

    logger.info("Generated %d overlay PNGs in %s", len(created), overlay_dir)
    return created


def extract_scene_endmembers_vca(
    bip_path: str,
    meta: Dict[str, Any],
    n_endmembers: int = 5,
    max_sample_pixels: int = 5000,
) -> List[Dict[str, Any]]:
    """Samples valid pixels from the uint16 BIP cube and extracts real scene endmembers via VCA."""
    rows, cols, bands = int(meta["rows"]), int(meta["cols"]), int(meta["total_bands"])
    wls = np.asarray(meta["wavelengths"], dtype=np.float64)
    scale = float(meta.get("scale_factor", UINT16_SCALE))
    nodata_u16 = int(meta.get("nodata_uint16", UINT16_NODATA))
    valid_bands = np.asarray(meta["valid_band_indices"], dtype=int)

    mm = np.memmap(bip_path, dtype="<u2", mode="r", shape=(rows, cols, bands))
    check_bands = sorted({int(valid_bands[int(f * (len(valid_bands) - 1))]) for f in (0.1, 0.3, 0.5, 0.7, 0.9)}) if len(valid_bands) > 0 else [bands // 4]
    valid_mask = np.all(mm[:, :, check_bands] != nodata_u16, axis=-1)
    valid_rc = np.argwhere(valid_mask)
    if valid_rc.shape[0] == 0:
        return []

    step = max(1, valid_rc.shape[0] // max_sample_pixels)
    sampled_rc = valid_rc[::step][:max_sample_pixels]
    spectra_raw = mm[sampled_rc[:, 0], sampled_rc[:, 1], :]
    del mm
    spectra = np.where(spectra_raw == nodata_u16, 0.0, spectra_raw.astype(np.float64) / scale)

    # Filter out rare saturated glint/thermal outliers (>= 0.85 on clean bands) when >=80% remain
    clean_max = np.max(spectra[:, valid_bands], axis=1) if len(valid_bands) > 0 else np.max(spectra, axis=1)
    inliers = spectra[clean_max < 0.85]
    vca_pool = inliers if len(inliers) >= max(n_endmembers, int(0.80 * len(spectra))) else spectra

    # Run VCA over an expanded candidate pool on clean bands, then select bucket-diverse endmembers
    n_candidates = min(len(vca_pool), max(n_endmembers, n_endmembers * 3))
    extracted_clean, indices = vertex_component_analysis(vca_pool[:, valid_bands], n_endmembers=n_candidates)
    del extracted_clean
    cand_endmembers = vca_pool[indices, :]

    # Resample reference library to sensor wavelengths for SAM labeling
    loaded_wls, raw_lib = load_endmember_library_with_wavelengths()
    lib_wls = loaded_wls if loaded_wls is not None else np.linspace(380.0, 2510.0, 425)
    resampled_lib = []
    for ref in raw_lib:
        r_arr = np.asarray(ref["reflectance"], dtype=np.float64)
        if len(r_arr) != len(wls) or len(lib_wls) != len(wls) or not np.allclose(lib_wls, wls, atol=0.1):
            r_arr = resample_spectrum(lib_wls, r_arr, wls)
        resampled_lib.append({"id": ref["id"], "label": ref["label"], "category": ref.get("category"), "reflectance": r_arr})

    labeled_all = label_endmembers_with_sam(cand_endmembers, resampled_lib, valid_band_indices=valid_bands)
    for item in labeled_all:
        item["category"] = classify_endmember_bucket(item.get("id", ""), label=item["top_match"])

    # Phase 1: pick tightest-angle representative per distinct material bucket
    selected_idx: List[int] = []
    seen_buckets = set()
    sorted_by_angle = sorted(range(len(labeled_all)), key=lambda i: float(labeled_all[i]["spectral_angle_rad"]))
    for i in sorted_by_angle:
        cat = labeled_all[i].get("category")
        if cat and cat not in seen_buckets:
            seen_buckets.add(cat)
            selected_idx.append(i)
            if len(selected_idx) >= n_endmembers:
                break

    # Phase 2: fill any remaining slots by max-min spectral angle separation from chosen endmembers
    if len(selected_idx) < min(n_endmembers, len(labeled_all)):
        vb = valid_bands if len(valid_bands) > 0 else np.arange(cand_endmembers.shape[1])
        cand_norms = np.linalg.norm(cand_endmembers[:, vb], axis=1, keepdims=True)
        cand_norms = np.where(cand_norms > 1e-8, cand_norms, 1.0)
        cand_unit = cand_endmembers[:, vb] / cand_norms

        while len(selected_idx) < min(n_endmembers, len(labeled_all)):
            best_i = -1
            best_min_angle = -1.0
            for i in range(len(labeled_all)):
                if i in selected_idx:
                    continue
                if not selected_idx:
                    best_i = i
                    break
                dots = np.clip(cand_unit[selected_idx] @ cand_unit[i], -1.0, 1.0)
                min_ang = float(np.min(np.arccos(dots)))
                if min_ang > best_min_angle:
                    best_min_angle = min_ang
                    best_i = i
            if best_i == -1:
                break
            selected_idx.append(best_i)

    labeled: List[Dict[str, Any]] = []
    for new_i, orig_i in enumerate(selected_idx):
        item = dict(labeled_all[orig_i])
        em_id = f"vca_{new_i}"
        item["endmember_index"] = new_i
        item["id"] = em_id
        item["label"] = item["top_match"]
        labeled.append(item)
    return labeled


def _resolve_zone_defaults(zone_id: str, meta: Dict[str, Any]) -> Dict[str, Any]:
    """Resolves sensor/zone metadata defaults for AVIRIS-NG or NASA EMIT corridors."""
    if zone_id in INDIA_EMIT_ZONES or str(meta.get("sensor", "")).upper().startswith("NASA EMIT"):
        spec = INDIA_EMIT_ZONES.get(zone_id, {})
        return {
            "name": str(meta.get("name") or spec.get("name") or zone_id),
            "sensor": "NASA EMIT",
            "platform": "ISS",
            "agro_zone": str(meta.get("agro_zone") or spec.get("agro_zone") or "Indian Agroecosystem"),
            "primary_diagnostic": str(
                meta.get("primary_diagnostic") or spec.get("primary_diagnostic") or "Wide-Swath Hyperspectral (60m GSD)"
            ),
            "data_source": "NASA LP DAAC EMIT L2A Reflectance",
        }

    spec = ZONE_SEARCH_SPECS.get(zone_id, {})
    return {
        "name": str(spec.get("name") or meta.get("name") or zone_id),
        "sensor": "AVIRIS-NG India",
        "platform": "Airborne",
        "agro_zone": str(spec.get("agro_zone") or meta.get("agro_zone") or "Indian Agroecosystem"),
        "primary_diagnostic": str(
            spec.get("primary_diagnostic") or meta.get("primary_diagnostic") or "Surface Reflectance Spectroscopy"
        ),
        "data_source": "NASA ORNL DAAC AVIRIS-NG L2 Reflectance",
    }


def stage_zone_for_r2(
    zone_id: str,
    processed_cube_dir: str,
    staging_dir: str,
    raw_hdr_path: Optional[str] = None,
    raw_bin_path: Optional[str] = None,
    raw_nc_path: Optional[str] = None,
    build_cogs: bool = False,
) -> Dict[str, Any]:
    """Stages binary cube, metadata, overlays, VCA endmembers, and optional full-corridor COGs."""
    bip_src = os.path.join(processed_cube_dir, "cube.bip.u16")
    meta_src = os.path.join(processed_cube_dir, "cube.meta.json")
    with open(meta_src, "r", encoding="utf-8") as f:
        meta = json.load(f)

    # Normalize EMIT valid_band_mask -> valid_band_indices if needed
    if "valid_band_indices" not in meta and isinstance(meta.get("valid_band_mask"), list):
        meta["valid_band_indices"] = [int(i) for i, ok in enumerate(meta["valid_band_mask"]) if ok]
    if "center" not in meta and isinstance(meta.get("center_latlon"), list) and len(meta["center_latlon"]) == 2:
        meta["center"] = [round(float(meta["center_latlon"][1]), 6), round(float(meta["center_latlon"][0]), 6)]

    defaults = _resolve_zone_defaults(zone_id, meta)
    acq_date = extract_acquisition_date(meta, raw_hdr_path=raw_hdr_path, raw_nc_path=raw_nc_path)
    meta.update(
        {
            "id": zone_id,
            "name": defaults["name"],
            "sensor": defaults["sensor"],
            "platform": defaults["platform"],
            "agro_zone": defaults["agro_zone"],
            "primary_diagnostic": defaults["primary_diagnostic"],
            "data_source": defaults["data_source"],
            **({"acquisition_date": acq_date} if acq_date else {}),
            "file": f"flightlines/{zone_id}.bip.u16",
            "meta_file": f"flightlines/{zone_id}.meta.json",
            "overlays": {
                "rgb": f"overlays/{zone_id}/rgb.png",
                "cir": f"overlays/{zone_id}/cir.png",
                "ndre": f"overlays/{zone_id}/ndre.png",
                "ndti": f"overlays/{zone_id}/ndti.png",
            },
        }
    )

    fl_out_dir = os.path.join(staging_dir, "flightlines")
    ov_out_dir = os.path.join(staging_dir, "overlays", zone_id)
    cog_out_dir = os.path.join(staging_dir, "cogs", zone_id)
    os.makedirs(fl_out_dir, exist_ok=True)

    bip_dst = os.path.join(fl_out_dir, f"{zone_id}.bip.u16")
    meta_dst = os.path.join(fl_out_dir, f"{zone_id}.meta.json")
    if os.path.abspath(bip_src) != os.path.abspath(bip_dst):
        same_inode = os.path.exists(bip_dst) and os.stat(bip_src).st_ino == os.stat(bip_dst).st_ino
        if not same_inode:
            if os.path.exists(bip_dst):
                os.remove(bip_dst)
            try:
                os.link(bip_src, bip_dst)
            except (OSError, AttributeError):
                shutil.copy2(bip_src, bip_dst)

    generate_overlay_pngs(bip_dst, meta, ov_out_dir)

    if build_cogs:
        cog_info: Optional[Dict[str, Any]] = None
        if raw_hdr_path and raw_bin_path and os.path.exists(raw_hdr_path) and os.path.exists(raw_bin_path):
            cog_info = build_envi_corridor_cogs(raw_hdr_path, raw_bin_path, cog_out_dir, z_min=10, z_max=15)
        elif raw_nc_path and os.path.exists(raw_nc_path):
            cog_info = build_emit_corridor_cogs(raw_nc_path, cog_out_dir, z_min=8, z_max=12)

        if cog_info:
            meta["cogs"] = {mode: f"cogs/{zone_id}/{mode}.cog.tif" for mode in cog_info["cog_paths"].keys()}
            meta["tile_minzoom"] = cog_info["tile_minzoom"]
            meta["tile_maxzoom"] = cog_info["tile_maxzoom"]
            meta["tile_bounds"] = cog_info["tile_bounds"]
            meta["corridor_bbox"] = cog_info["corridor_bbox"]
            meta["corridor_corners_lonlat"] = cog_info["corridor_corners_lonlat"]

    vca_endmembers = extract_scene_endmembers_vca(bip_dst, meta)
    meta["scene_vca_endmembers"] = [
        {"endmember_index": e["endmember_index"], "top_match": e["top_match"], "confidence_pct": e["confidence_pct"]}
        for e in vca_endmembers
    ]

    with open(meta_dst, "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)

    # Save full extracted endmember vectors for offline analysis / library refinement
    em_out_path = os.path.join(fl_out_dir, f"{zone_id}.vca_endmembers.json")
    with open(em_out_path, "w", encoding="utf-8") as f:
        json.dump({"zone_id": zone_id, "wavelengths": meta["wavelengths"], "endmembers": vca_endmembers}, f, indent=2)

    return meta


def _ensure_ccw_ring(ring: List[List[float]]) -> List[List[float]]:
    """Ensures a closed GeoJSON polygon ring follows RFC 7946 counter-clockwise winding."""
    if len(ring) < 4:
        return ring
    pts = ring if ring[0] == ring[-1] else ring + [ring[0]]
    area2 = 0.0
    for i in range(len(pts) - 1):
        x0, y0 = pts[i]
        x1, y1 = pts[i + 1]
        area2 += x0 * y1 - x1 * y0
    if area2 < 0.0:
        rev = list(reversed(pts))
        return rev
    return pts


def build_manifest_geojson(zone_metas: List[Dict[str, Any]], out_path: str) -> Dict[str, Any]:
    """Builds metadata/flightlines_manifest.geojson from real staged zone metadata."""
    features = []
    for meta in zone_metas:
        corners = meta.get("corners_lonlat")
        if corners and len(corners) == 4:
            ring = _ensure_ccw_ring([list(pt) for pt in corners] + [list(corners[0])])
        else:
            min_lon, min_lat, max_lon, max_lat = meta["bbox"]
            ring = _ensure_ccw_ring([
                [min_lon, min_lat],
                [max_lon, min_lat],
                [max_lon, max_lat],
                [min_lon, max_lat],
                [min_lon, min_lat],
            ])

        props: Dict[str, Any] = {
            "id": meta["id"],
            "name": meta["name"],
            "sensor": meta["sensor"],
            "platform": meta["platform"],
            "total_bands": meta["total_bands"],
            "gsd_m": meta["gsd_m"],
            "wavelength_range_nm": [meta["wavelengths"][0], meta["wavelengths"][-1]],
            "center": meta["center"],
            "bbox": meta["bbox"],
            "corners_lonlat": meta.get("corners_lonlat", []),
            "rows": meta["rows"],
            "cols": meta["cols"],
            "agro_zone": meta["agro_zone"],
            "primary_diagnostic": meta["primary_diagnostic"],
            "file": meta["file"],
            "meta_file": meta["meta_file"],
            "overlays": meta["overlays"],
            "data_source": meta.get("data_source", "NASA ORNL DAAC AVIRIS-NG L2 Reflectance"),
        }
        acq_date = extract_acquisition_date(meta)
        if acq_date:
            props["acquisition_date"] = acq_date
        if meta.get("cogs"):
            props["cogs"] = meta["cogs"]
            props["tile_minzoom"] = meta.get("tile_minzoom")
            props["tile_maxzoom"] = meta.get("tile_maxzoom")
            props["tile_bounds"] = meta.get("tile_bounds")
            props["corridor_bbox"] = meta.get("corridor_bbox")
            props["corridor_corners_lonlat"] = meta.get("corridor_corners_lonlat")

        features.append(
            {
                "type": "Feature",
                "id": meta["id"],
                "geometry": {"type": "Polygon", "coordinates": [ring]},
                "properties": props,
            }
        )

    manifest = {
        "type": "FeatureCollection",
        "description": "BharatSpectral Real AVIRIS-NG & EMIT India Hyperspectral Flightlines Manifest",
        "total_flightlines": len(features),
        "features": features,
    }
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
    return manifest


def _find_envi_pair(raw_dir: str) -> Tuple[Optional[str], Optional[str]]:
    if not os.path.isdir(raw_dir):
        return None, None
    files = os.listdir(raw_dir)
    hdr_by_stem = {os.path.splitext(f)[0]: f for f in files if f.endswith(".hdr")}
    bin_by_stem = {os.path.splitext(f)[0]: f for f in files if f.endswith(".bin")}
    matched_stems = sorted(set(hdr_by_stem.keys()) & set(bin_by_stem.keys()))
    if not matched_stems:
        return None, None
    stem = matched_stems[0]
    return os.path.join(raw_dir, hdr_by_stem[stem]), os.path.join(raw_dir, bin_by_stem[stem])


def _find_emit_nc(raw_dir: str) -> Optional[str]:
    if not os.path.isdir(raw_dir):
        return None
    nc_files = sorted(f for f in os.listdir(raw_dir) if f.endswith(".nc"))
    return os.path.join(raw_dir, nc_files[0]) if nc_files else None


def main() -> None:
    parser = argparse.ArgumentParser(description="Package preprocessed real AVIRIS-NG & EMIT cubes for Cloudflare R2")
    parser.add_argument("--data-root", default="data", help="Root data directory (default: data)")
    parser.add_argument("--staging-dir", default="outputs/r2_staging", help="R2 staging output directory")
    parser.add_argument("--crop-size", type=int, default=1024, help="Crop size for AVIRIS-NG ENVI cubes")
    parser.add_argument("--emit-crop-size", type=int, default=512, help="Crop size for NASA EMIT .nc cubes")
    parser.add_argument("--include-emit", action="store_true", help="Include NASA EMIT L2A zones if raw/processed data exists")
    parser.add_argument("--build-cogs", action="store_true", help="Build full-corridor EPSG:3857 RGBA COGs for XYZ tiles")
    parser.add_argument("--zones", nargs="*", default=None, help="Specific zone IDs to package (default: auto-discover)")
    args = parser.parse_args()

    default_zones = list(ZONE_SEARCH_SPECS.keys())
    if args.include_emit:
        default_zones.extend(list(INDIA_EMIT_ZONES.keys()))
    zones = args.zones or default_zones
    staged_metas: List[Dict[str, Any]] = []

    for zone_id in zones:
        is_emit = zone_id in INDIA_EMIT_ZONES or zone_id.endswith("_emit")
        if is_emit:
            proc_dir = os.path.join(args.data_root, "processed", "emit_cubes", zone_id)
            raw_nc = _find_emit_nc(os.path.join(args.data_root, "raw", "emit_india", zone_id))
            if not os.path.exists(os.path.join(proc_dir, "cube.bip.u16")) and raw_nc:
                cfg = INDIA_EMIT_ZONES.get(zone_id, {})
                crop_emit_nc_to_bip_u16(
                    nc_path=Path(raw_nc),
                    out_dir=Path(proc_dir),
                    zone_id=zone_id,
                    agro_zone=str(cfg.get("agro_zone", "Indian Agroecosystem")),
                    crop_size=args.emit_crop_size,
                    zone_name=str(cfg.get("name", zone_id)),
                    primary_diagnostic=str(cfg.get("primary_diagnostic", "")),
                )
            if os.path.exists(os.path.join(proc_dir, "cube.bip.u16")):
                meta = stage_zone_for_r2(
                    zone_id,
                    proc_dir,
                    args.staging_dir,
                    raw_nc_path=raw_nc,
                    build_cogs=args.build_cogs,
                )
                staged_metas.append(meta)
            else:
                logger.warning("Skipping EMIT zone %s (no raw .nc or processed cube found).", zone_id)
        else:
            proc_dir = os.path.join(args.data_root, "processed", "cubes", zone_id)
            raw_hdr, raw_bin = _find_envi_pair(os.path.join(args.data_root, "raw", "aviris_ng_india", zone_id))
            if not os.path.exists(os.path.join(proc_dir, "cube.bip.u16")) and raw_hdr and raw_bin:
                preprocess_envi_zone(
                    raw_hdr,
                    raw_bin,
                    proc_dir,
                    crop_rows=args.crop_size,
                    crop_cols=args.crop_size,
                )

            if os.path.exists(os.path.join(proc_dir, "cube.bip.u16")):
                meta = stage_zone_for_r2(
                    zone_id,
                    proc_dir,
                    args.staging_dir,
                    raw_hdr_path=raw_hdr,
                    raw_bin_path=raw_bin,
                    build_cogs=args.build_cogs,
                )
                staged_metas.append(meta)
            else:
                logger.warning("Skipping %s (no raw or processed cube found).", zone_id)

    if staged_metas:
        manifest_path = os.path.join(args.staging_dir, "metadata", "flightlines_manifest.geojson")
        build_manifest_geojson(staged_metas, manifest_path)
        for lib_candidate in (
            os.path.join(args.data_root, "processed", "spectral_libraries", "endmembers_india.json"),
            "platform/data_seed/endmembers_india.json",
        ):
            if os.path.exists(lib_candidate):
                shutil.copy2(lib_candidate, os.path.join(args.staging_dir, "metadata", "endmembers_india.json"))
                break
        logger.info("Staged %d real flightlines in %s", len(staged_metas), args.staging_dir)
    else:
        logger.warning("No flightlines were staged.")


if __name__ == "__main__":
    main()
