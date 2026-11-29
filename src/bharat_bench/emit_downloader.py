"""
emit_downloader.py - NASA EMIT L2A Surface Reflectance Ingestion & Cropper (Path B).

Discovers EMIT_L2A_RFL (C2408750690-LPCLOUD) granules over Indian agro-ecological zones
via NASA CMR, downloads NetCDF4 reflectance granules with Earthdata auth (~/.netrc or
EARTHDATA_TOKEN), and crops compact uint16 BIP cubes into data/processed/emit_cubes/.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
import requests

from src.bharatspectral_mae.physics import compute_aam_valid_mask, infer_phenology_from_iso_date

logger = logging.getLogger("BharatSpectral.EMIT")

CMR_GRANULES_URL = "https://cmr.earthdata.nasa.gov/search/granules.json"
EMIT_L2A_RFL_CONCEPT_ID = "C2408750690-LPCLOUD"

INDIA_EMIT_ZONES: Dict[str, Dict[str, object]] = {
    "gujarat_anand_emit": {
        "bbox": [72.60, 22.30, 73.25, 22.85],
        "agro_zone": "Western Plains & Gujarat (Anand Intensive Cropping)",
        "preferred_months": [1, 2, 10, 11],
    },
    "punjab_ludhiana_emit": {
        "bbox": [75.50, 30.65, 76.15, 31.15],
        "agro_zone": "Trans-Gangetic Plain (Punjab Wheat-Rice Stubble Belt)",
        "preferred_months": [10, 11, 2, 3],
    },
    "vidarbha_wardha_emit": {
        "bbox": [78.30, 20.45, 78.95, 21.05],
        "agro_zone": "Central Plateau & Black Cotton Soil (Vidarbha)",
        "preferred_months": [9, 10, 11, 1],
    },
    "godavari_delta_emit": {
        "bbox": [81.65, 16.45, 82.35, 17.05],
        "agro_zone": "East Coast Plains & Godavari Delta Wetland",
        "preferred_months": [1, 2, 10, 11],
    },
}


def search_emit_granules(
    bbox: List[float],
    max_results: int = 10,
    timeout: int = 30,
) -> List[Dict[str, object]]:
    """Query NASA CMR for EMIT L2A reflectance (.nc) granules intersecting bbox."""
    params = {
        "collection_concept_id": EMIT_L2A_RFL_CONCEPT_ID,
        "bounding_box": ",".join(str(x) for x in bbox),
        "page_size": max_results,
        "sort_key": "-start_date",
    }
    resp = requests.get(CMR_GRANULES_URL, params=params, timeout=timeout)
    resp.raise_for_status()
    entries = resp.json().get("feed", {}).get("entry", [])
    results = []
    for e in entries:
        rfl_url = None
        for link in e.get("links", []):
            href = link.get("href", "")
            if href.startswith("https://") and "EMIT_L2A_RFL_" in href and href.endswith(".nc"):
                rfl_url = href
                break
        if rfl_url:
            results.append({
                "id": e.get("title", e.get("id")),
                "time_start": e.get("time_start", ""),
                "rfl_url": rfl_url,
                "granule_size_mb": float(e.get("granule_size", 0.0)),
            })
    return results


class _EarthdataSession(requests.Session):
    """Preserve Earthdata Bearer/Basic auth strictly across URS/LPCLOUD redirects."""

    AUTH_HOSTS = {"urs.earthdata.nasa.gov", "data.lpdaac.earthdatacloud.nasa.gov"}

    def rebuild_auth(self, prepared_request, response):
        super().rebuild_auth(prepared_request, response)
        headers = prepared_request.headers
        url = prepared_request.url
        from urllib.parse import urlparse

        host = (urlparse(url).hostname or "").lower()
        if host not in self.AUTH_HOSTS and not host.endswith(".earthdata.nasa.gov"):
            headers.pop("Authorization", None)
        else:
            token = os.environ.get("EARTHDATA_TOKEN")
            if token and "Authorization" not in headers:
                headers["Authorization"] = f"Bearer {token}"


def download_emit_granule(url: str, dest_path: Path, timeout: int = 60) -> Path:
    """Resumable download for EMIT NetCDF4 granule."""
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    if dest_path.exists() and dest_path.stat().st_size > 1_000_000:
        return dest_path

    part_path = dest_path.with_suffix(dest_path.suffix + ".part")
    existing = part_path.stat().st_size if part_path.exists() else 0

    sess = _EarthdataSession()
    token = os.environ.get("EARTHDATA_TOKEN")
    if token:
        sess.headers.update({"Authorization": f"Bearer {token}"})

    headers = {"Range": f"bytes={existing}-"} if existing > 0 else {}
    with sess.get(url, headers=headers, stream=True, timeout=timeout, allow_redirects=True) as r:
        if r.status_code == 416 and existing > 0:
            part_path.replace(dest_path)
            return dest_path
        r.raise_for_status()
        mode = "ab" if (existing > 0 and r.status_code == 206) else "wb"
        with part_path.open(mode) as f:
            for chunk in r.iter_content(chunk_size=1024 * 1024):
                if chunk:
                    f.write(chunk)
    part_path.replace(dest_path)
    return dest_path


def crop_emit_nc_to_bip_u16(
    nc_path: Path,
    out_dir: Path,
    zone_id: str,
    agro_zone: str,
    crop_size: int = 512,
    time_start: str = "",
) -> Path:
    """
    Read EMIT L2A NetCDF4 reflectance cube, select highest-validity window,
    mask AAM/nodata (-9999), quantize to uint16 [0, 10000], and write cube.bip.u16 + cube.meta.json.
    """
    try:
        import netCDF4 as nc
    except ImportError as exc:
        raise RuntimeError("netCDF4 is required to read EMIT .nc granules.") from exc

    out_dir.mkdir(parents=True, exist_ok=True)
    with nc.Dataset(str(nc_path), "r") as ds:
        refl_var = ds.variables["reflectance"]
        rows, cols, bands = refl_var.shape

        if "sensor_band_parameters" in ds.groups:
            sb = ds.groups["sensor_band_parameters"]
            wls = np.asarray(sb.variables["wavelengths"][:], dtype=np.float64)
            good_wl = (
                np.asarray(sb.variables["good_wavelengths"][:], dtype=bool)
                if "good_wavelengths" in sb.variables
                else np.ones((bands,), dtype=bool)
            )
        else:
            wls = np.round(np.linspace(381.0, 2493.0, bands), 2)
            good_wl = np.ones((bands,), dtype=bool)

        valid_bands = good_wl & compute_aam_valid_mask(wls)
        probe_band = int(np.where(valid_bands)[0][len(np.where(valid_bands)[0]) // 2])
        probe = np.asarray(refl_var[:, :, probe_band], dtype=np.float32)
        valid_mask_2d = np.isfinite(probe) & (probe > -0.05) & (probe <= 1.2)

        ch = min(crop_size, rows)
        cw = min(crop_size, cols)
        # Integral image scan to locate densest valid crop window
        integ = np.pad(valid_mask_2d.astype(np.int64), ((1, 0), (1, 0)), mode="constant")
        integ = integ.cumsum(axis=0).cumsum(axis=1)
        scores = integ[ch:, cw:] - integ[:-ch, cw:] - integ[ch:, :-cw] + integ[:-ch, :-cw]
        best_r, best_c = np.unravel_index(np.argmax(scores), scores.shape)
        r0, r1 = int(best_r), int(best_r + ch)
        c0, c1 = int(best_c), int(best_c + cw)

        sub = np.asarray(refl_var[r0:r1, c0:c1, :], dtype=np.float32)
        # EMIT fill value is typically -9999.0
        bad_px = (~np.isfinite(sub)) | (sub < -0.5)
        any_bad = bad_px.any(axis=-1)
        sub_clamped = np.clip(np.nan_to_num(sub, nan=0.0), 0.0, 1.0)
        u16 = np.round(sub_clamped * 10000.0).astype(np.uint16)
        u16[:, :, ~valid_bands] = 65535
        u16[any_bad, :] = 65535

        # Extract nominal center lat/lon if location group exists
        center_lat, center_lon = 22.5, 75.0
        if "location" in ds.groups:
            loc = ds.groups["location"]
            if "lat" in loc.variables and "lon" in loc.variables:
                lats = np.asarray(loc.variables["lat"][r0:r1, c0:c1], dtype=np.float64)
                lons = np.asarray(loc.variables["lon"][r0:r1, c0:c1], dtype=np.float64)
                center_lat = float(np.nanmedian(lats))
                center_lon = float(np.nanmedian(lons))

    cube_path = out_dir / "cube.bip.u16"
    u16.tofile(str(cube_path))

    season_id, doy_norm = infer_phenology_from_iso_date(time_start)
    meta = {
        "zone_id": zone_id,
        "sensor": "NASA EMIT",
        "gsd_m": 60.0,
        "fwhm_nm": 7.4,
        "agro_zone": agro_zone,
        "time_start": time_start,
        "season_id": season_id,
        "doy_norm": doy_norm,
        "rows": ch,
        "cols": cw,
        "total_bands": int(bands),
        "valid_pixels": int((~any_bad).sum()),
        "crop_window": [r0, r1, c0, c1],
        "scale_factor": 10000.0,
        "nodata_uint16": 65535,
        "dtype": "uint16_le_bip",
        "center_latlon": [center_lat, center_lon],
        "wavelengths": [round(float(w), 2) for w in wls],
        "valid_band_mask": [bool(v) for v in valid_bands],
    }
    meta_path = out_dir / "cube.meta.json"
    meta_path.write_text(json.dumps(meta, indent=2), encoding="utf-8")
    logger.info("Staged EMIT crop %s -> %s (%dx%dx%d)", zone_id, cube_path, ch, cw, bands)
    return meta_path


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    parser = argparse.ArgumentParser(description="Search/download/crop NASA EMIT L2A granules for Path B.")
    parser.add_argument("--zones", nargs="*", default=["gujarat_anand_emit", "punjab_ludhiana_emit"])
    parser.add_argument("--raw-dir", default="data/raw/emit_india")
    parser.add_argument("--out-dir", default="data/processed/emit_cubes")
    parser.add_argument("--crop-size", type=int, default=512)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    for zone in args.zones:
        if zone not in INDIA_EMIT_ZONES:
            logger.warning("Unknown EMIT zone: %s", zone)
            continue
        cfg = INDIA_EMIT_ZONES[zone]
        granules = search_emit_granules(cfg["bbox"], max_results=5)
        if not granules:
            logger.warning("No EMIT L2A granules found for %s", zone)
            continue
        chosen = granules[0]
        logger.info("[%s] Found %d EMIT granules; top=%s (%.1f MB, %s)", zone, len(granules), chosen["id"], chosen["granule_size_mb"], chosen["time_start"])
        if args.dry_run:
            continue
        nc_path = Path(args.raw_dir) / zone / f"{chosen['id']}.nc"
        download_emit_granule(chosen["rfl_url"], nc_path)
        crop_emit_nc_to_bip_u16(
            nc_path=nc_path,
            out_dir=Path(args.out_dir) / zone,
            zone_id=zone,
            agro_zone=str(cfg["agro_zone"]),
            crop_size=args.crop_size,
            time_start=str(chosen["time_start"]),
        )


if __name__ == "__main__":
    main()
