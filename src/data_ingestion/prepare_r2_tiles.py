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
import shutil
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
from PIL import Image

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


def _stretch_channel(arr: np.ndarray, valid_mask: np.ndarray, p_low: float = 2.0, p_high: float = 98.0) -> np.ndarray:
    """Applies 2-98% percentile stretch over valid pixels to uint8 [0, 255]."""
    out = np.zeros(arr.shape, dtype=np.uint8)
    valid_vals = arr[valid_mask]
    if valid_vals.size == 0:
        return out
    lo = float(np.percentile(valid_vals, p_low))
    hi = float(np.percentile(valid_vals, p_high))
    if hi - lo < 1e-6:
        hi = lo + 1e-3
    scaled = np.clip((arr - lo) / (hi - lo), 0.0, 1.0) * 255.0
    out[valid_mask] = scaled[valid_mask].astype(np.uint8)
    return out


def _apply_colormap(index_arr: np.ndarray, valid_mask: np.ndarray, stops: List[Tuple[float, Tuple[int, int, int]]], vmin: float, vmax: float) -> np.ndarray:
    """Maps a scalar 2D array to RGB uint8 using piecewise-linear color stops."""
    h, w = index_arr.shape
    rgb = np.zeros((h, w, 3), dtype=np.uint8)
    t = np.clip((index_arr - vmin) / max(1e-6, vmax - vmin), 0.0, 1.0)

    positions = np.array([s[0] for s in stops], dtype=np.float64)
    colors = np.array([s[1] for s in stops], dtype=np.float64)

    for c_idx in range(3):
        rgb[:, :, c_idx] = np.interp(t, positions, colors[:, c_idx]).astype(np.uint8)
    rgb[~valid_mask] = 0
    return rgb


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
    alpha = np.where(valid_mask, 255, 0).astype(np.uint8)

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

    # Needed narrowbands
    r460 = band_at(460.0)
    r550 = band_at(550.0)
    r640 = band_at(640.0)
    r720 = band_at(720.0)
    r790 = band_at(790.0)
    r850 = band_at(850.0)
    r1660 = band_at(1660.0)
    r2330 = band_at(2330.0)

    created: List[str] = []

    def save_rgba(name: str, rgb_u8: np.ndarray) -> None:
        rgba = np.dstack([rgb_u8, alpha])
        out_path = os.path.join(overlay_dir, f"{name}.png")
        Image.fromarray(rgba, mode="RGBA").save(out_path, optimize=True)
        created.append(out_path)

    # 1. True Color RGB
    rgb_img = np.stack(
        [
            _stretch_channel(r640, valid_mask),
            _stretch_channel(r550, valid_mask),
            _stretch_channel(r460, valid_mask),
        ],
        axis=-1,
    )
    save_rgba("rgb", rgb_img)

    # 2. False Color CIR (NIR / Red / Green)
    cir_img = np.stack(
        [
            _stretch_channel(r850, valid_mask),
            _stretch_channel(r640, valid_mask),
            _stretch_channel(r550, valid_mask),
        ],
        axis=-1,
    )
    save_rgba("cir", cir_img)

    # 3. NDRE Canopy Nitrogen: (R790 - R720) / (R790 + R720)
    ndre_sum = r790 + r720
    ndre_denom = np.where(np.abs(ndre_sum) > 1e-3, ndre_sum, 1.0)
    ndre = np.where(valid_mask & (np.abs(ndre_sum) > 1e-3), np.clip((r790 - r720) / ndre_denom, -1.0, 1.0), 0.0)
    ndre_stops = [
        (0.0, (127, 29, 29)),    # Bare / severe stress (dark red)
        (0.35, (234, 179, 8)),   # Sparse / moderate (amber)
        (0.65, (34, 197, 94)),   # Healthy canopy (green)
        (1.0, (6, 95, 70)),      # Dense high-nitrogen canopy (emerald)
    ]
    save_rgba("ndre", _apply_colormap(ndre, valid_mask, ndre_stops, vmin=-0.05, vmax=0.55))

    # 4. NDTI Residue / Tillage: (R1660 - R2330) / (R1660 + R2330)
    ndti_sum = r1660 + r2330
    ndti_denom = np.where(np.abs(ndti_sum) > 1e-3, ndti_sum, 1.0)
    ndti = np.where(valid_mask & (np.abs(ndti_sum) > 1e-3), np.clip((r1660 - r2330) / ndti_denom, -1.0, 1.0), 0.0)
    ndti_stops = [
        (0.0, (30, 58, 138)),    # Water / moist dark soil
        (0.45, (120, 53, 15)),   # Bare soil
        (0.75, (245, 158, 11)),  # Moderate crop residue
        (1.0, (254, 240, 138)),  # High dry combustible stubble
    ]
    save_rgba("ndti", _apply_colormap(ndti, valid_mask, ndti_stops, vmin=-0.1, vmax=0.45))

    del mm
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

    # Run VCA strictly on clean atmospheric bands, then recover full-band signatures
    extracted_clean, indices = vertex_component_analysis(vca_pool[:, valid_bands], n_endmembers=n_endmembers)
    del extracted_clean
    full_endmembers = vca_pool[indices, :]

    # Resample reference library to sensor wavelengths for SAM labeling
    loaded_wls, raw_lib = load_endmember_library_with_wavelengths()
    lib_wls = loaded_wls if loaded_wls is not None else np.linspace(380.0, 2510.0, 425)
    resampled_lib = []
    for ref in raw_lib:
        r_arr = np.asarray(ref["reflectance"], dtype=np.float64)
        if len(r_arr) != len(wls) or len(lib_wls) != len(wls) or not np.allclose(lib_wls, wls, atol=0.1):
            r_arr = resample_spectrum(lib_wls, r_arr, wls)
        resampled_lib.append({"id": ref["id"], "label": ref["label"], "reflectance": r_arr})

    labeled = label_endmembers_with_sam(full_endmembers, resampled_lib, valid_band_indices=valid_bands)
    for item in labeled:
        em_id = f"vca_{item['endmember_index']}"
        item["id"] = em_id
        item["label"] = item["top_match"]
        item["category"] = classify_endmember_bucket(em_id, label=item["top_match"])
    return labeled


def stage_zone_for_r2(
    zone_id: str,
    processed_cube_dir: str,
    staging_dir: str,
) -> Dict[str, Any]:
    """Stages binary cube, metadata, overlays, and VCA endmembers for a single zone."""
    bip_src = os.path.join(processed_cube_dir, "cube.bip.u16")
    meta_src = os.path.join(processed_cube_dir, "cube.meta.json")
    with open(meta_src, "r", encoding="utf-8") as f:
        meta = json.load(f)

    zone_spec = ZONE_SEARCH_SPECS.get(zone_id, {})
    meta.update(
        {
            "id": zone_id,
            "name": zone_spec.get("name", zone_id),
            "sensor": "AVIRIS-NG India",
            "platform": "Airborne",
            "agro_zone": zone_spec.get("agro_zone", "Indian Agroecosystem"),
            "primary_diagnostic": zone_spec.get("primary_diagnostic", "Surface Reflectance Spectroscopy"),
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
    os.makedirs(fl_out_dir, exist_ok=True)

    bip_dst = os.path.join(fl_out_dir, f"{zone_id}.bip.u16")
    meta_dst = os.path.join(fl_out_dir, f"{zone_id}.meta.json")
    if os.path.abspath(bip_src) != os.path.abspath(bip_dst):
        if os.path.exists(bip_dst):
            os.remove(bip_dst)
        try:
            os.link(bip_src, bip_dst)
        except (OSError, AttributeError):
            shutil.copy2(bip_src, bip_dst)

    generate_overlay_pngs(bip_dst, meta, ov_out_dir)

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

        features.append(
            {
                "type": "Feature",
                "id": meta["id"],
                "geometry": {"type": "Polygon", "coordinates": [ring]},
                "properties": {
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
                    "data_source": "NASA ORNL DAAC AVIRIS-NG L2 Reflectance",
                },
            }
        )

    manifest = {
        "type": "FeatureCollection",
        "description": "BharatSpectral Real AVIRIS-NG India Hyperspectral Flightlines Manifest",
        "total_flightlines": len(features),
        "features": features,
    }
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser(description="Package preprocessed real HSI cubes for Cloudflare R2")
    parser.add_argument("--data-root", default="data", help="Root data directory (default: data)")
    parser.add_argument("--staging-dir", default="outputs/r2_staging", help="R2 staging output directory")
    parser.add_argument("--crop-size", type=int, default=1024, help="Crop size if preprocessing raw ENVI cubes")
    parser.add_argument("--zones", nargs="*", default=None, help="Specific zone IDs to package (default: auto-discover)")
    args = parser.parse_args()

    zones = args.zones or list(ZONE_SEARCH_SPECS.keys())
    staged_metas: List[Dict[str, Any]] = []

    for zone_id in zones:
        proc_dir = os.path.join(args.data_root, "processed", "cubes", zone_id)
        if not os.path.exists(os.path.join(proc_dir, "cube.bip.u16")):
            # Auto-preprocess if raw .hdr + .bin pair with matching stem exists for this zone
            raw_dir = os.path.join(args.data_root, "raw", "aviris_ng_india", zone_id)
            if os.path.isdir(raw_dir):
                files = os.listdir(raw_dir)
                hdr_by_stem = {os.path.splitext(f)[0]: f for f in files if f.endswith(".hdr")}
                bin_by_stem = {os.path.splitext(f)[0]: f for f in files if f.endswith(".bin")}
                matched_stems = sorted(set(hdr_by_stem.keys()) & set(bin_by_stem.keys()))
                if matched_stems:
                    stem = matched_stems[0]
                    preprocess_envi_zone(
                        os.path.join(raw_dir, hdr_by_stem[stem]),
                        os.path.join(raw_dir, bin_by_stem[stem]),
                        proc_dir,
                        crop_rows=args.crop_size,
                        crop_cols=args.crop_size,
                    )

        if os.path.exists(os.path.join(proc_dir, "cube.bip.u16")):
            meta = stage_zone_for_r2(zone_id, proc_dir, args.staging_dir)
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
