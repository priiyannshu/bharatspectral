"""
download_datasets.py - Dataset acquisition and ingest verification for BharatSpectral.

Supports:
1. NASA CMR search for real AVIRIS-NG India L2 Surface Reflectance granules
   (Collection C2659129205-ORNL_CLOUD) across the 4 curated agro-ecological zones.
2. Authenticated streaming downloads via NASA Earthdata Login (~/.netrc or
   EARTHDATA_TOKEN / EARTHDATA_USERNAME + EARTHDATA_PASSWORD) with safe redirect
   handling, resume support (.part files), and SHA-256 verification.
3. Backward-compatible verify_and_prepare_datasets() directory initialization.
"""

import argparse
import hashlib
import json
import logging
import netrc
import os
import sys
import time
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

import requests

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("BharatSpectral.DataIngestion")

CMR_GRANULES_URL = "https://cmr.earthdata.nasa.gov/search/granules.json"
AVIRIS_NG_L2_CONCEPT_ID = "C2659129205-ORNL_CLOUD"

# Curated bounding boxes covering our 4 Indian agro-ecological zones
ZONE_SEARCH_SPECS: Dict[str, Dict[str, Any]] = {
    "vidarbha_wardha_cotton": {
        "name": "Vidarbha Wardha Cotton Corridor",
        "bbox": "78.0,20.2,79.2,21.4",
        "agro_zone": "Deccan Plateau (Rainfed Cotton-Soybean)",
        "primary_diagnostic": "Cotton Chlorosis, Vertisol Smectite Clay (2200nm Hydroxyl)",
    },
    "punjab_ludhiana_residue": {
        "name": "Punjab Ludhiana Stubble Corridor",
        "bbox": "75.5,30.7,76.7,31.4",
        "agro_zone": "Indo-Gangetic Plain (Intensive Wheat-Rice Stubble Zone)",
        "primary_diagnostic": "Dry Straw Residue, Lignin-Cellulose (2100nm) Stubble Burn Risk",
    },
    "gujarat_anand_canopy": {
        "name": "Gujarat Anand High-Nitrogen Canopy",
        "bbox": "72.7,22.4,73.2,22.8",
        "agro_zone": "Charotar Intensive Mixed Canopy & Tobacco Agroecosystem",
        "primary_diagnostic": "Canopy Nitrogen Density, Chlorophyll-a (680nm), Steep Red-Edge",
    },
    "godavari_delta_wetland": {
        "name": "Godavari Delta Wetland & Paddy Corridor",
        "bbox": "82.0,16.5,82.5,17.0",
        "agro_zone": "Eastern Coastal Deltaic Wetland & Paddy Ecosystem",
        "primary_diagnostic": "Liquid Water Absorption (970nm & 1200nm), Hydric Soil Unmixing",
    },
}


class EarthdataSession(requests.Session):
    """
    Requests Session that preserves Authorization headers ONLY for NASA Earthdata hosts
    and strips them when redirected to S3/CloudFront pre-signed URLs.
    """

    AUTH_HOSTS = ("urs.earthdata.nasa.gov", "data.ornldaac.earthdata.nasa.gov")

    def __init__(self, token: Optional[str] = None, username: Optional[str] = None, password: Optional[str] = None):
        super().__init__()
        self.token = token
        if token:
            self.headers.update({"Authorization": f"Bearer {token}"})
        elif username and password:
            self.auth = (username, password)

    def rebuild_auth(self, prepared_request: requests.PreparedRequest, response: requests.Response) -> None:
        headers = prepared_request.headers
        url = prepared_request.url or ""
        parsed = urlparse(url)
        host = parsed.hostname or ""

        if any(host == h or host.endswith(".earthdata.nasa.gov") for h in self.AUTH_HOSTS):
            if self.token:
                headers["Authorization"] = f"Bearer {self.token}"
            return

        # Strip Earthdata credentials before hitting S3 / CloudFront signed URLs
        if "Authorization" in headers:
            del headers["Authorization"]
        return


def resolve_earthdata_session() -> EarthdataSession:
    """Builds an EarthdataSession from EARTHDATA_TOKEN, env vars, or ~/.netrc."""
    token = os.environ.get("EARTHDATA_TOKEN", "").strip()
    if token:
        logger.info("Using EARTHDATA_TOKEN environment variable for Earthdata auth.")
        return EarthdataSession(token=token)

    env_user = os.environ.get("EARTHDATA_USERNAME", "").strip()
    env_pass = os.environ.get("EARTHDATA_PASSWORD", "").strip()
    if env_user and env_pass:
        logger.info("Using EARTHDATA_USERNAME/PASSWORD environment variables for Earthdata auth.")
        return EarthdataSession(username=env_user, password=env_pass)

    netrc_path = os.path.expanduser("~/.netrc")
    if os.path.exists(netrc_path):
        try:
            nrc = netrc.netrc(netrc_path)
            auth_tuple = nrc.authenticators("urs.earthdata.nasa.gov")
            if auth_tuple:
                logger.info("Using ~/.netrc credentials for urs.earthdata.nasa.gov.")
                return EarthdataSession(username=auth_tuple[0], password=auth_tuple[2])
        except Exception as exc:
            logger.warning("Failed reading ~/.netrc: %s", exc)

    raise RuntimeError(
        "No NASA Earthdata credentials found. Set EARTHDATA_TOKEN, "
        "EARTHDATA_USERNAME/EARTHDATA_PASSWORD, or configure ~/.netrc for urs.earthdata.nasa.gov."
    )


def verify_and_prepare_datasets(data_root: str = "data") -> bool:
    """Initializes standard raw and processed directory tree under data_root."""
    os.makedirs(os.path.join(data_root, "raw", "indian_pines"), exist_ok=True)
    os.makedirs(os.path.join(data_root, "raw", "aviris_ng_india"), exist_ok=True)
    os.makedirs(os.path.join(data_root, "raw", "emit_india"), exist_ok=True)
    os.makedirs(os.path.join(data_root, "processed", "patches"), exist_ok=True)
    os.makedirs(os.path.join(data_root, "processed", "cubes"), exist_ok=True)
    os.makedirs(os.path.join(data_root, "processed", "spectral_libraries"), exist_ok=True)
    logger.info("Dataset directories initialized successfully under %s", data_root)
    return True


def _extract_data_urls(entry: Dict[str, Any]) -> Tuple[Optional[str], Optional[str]]:
    """Extracts primary protected data URL and optional .sha256 URL from a CMR entry."""
    data_url = None
    sha_url = None
    for link in entry.get("links", []):
        href = link.get("href", "")
        rel = link.get("rel", "")
        if not rel.endswith("/data#"):
            continue
        if href.endswith(".sha256"):
            sha_url = href
        elif not href.endswith(".xml") and "search.earthdata.nasa.gov" not in href:
            data_url = href
    return data_url, sha_url


def search_aviris_ng_zone(zone_id: str, page_size: int = 200) -> List[Dict[str, Any]]:
    """
    Searches NASA CMR for AVIRIS-NG L2 reflectance (_corr_) .bin + .hdr pairs in a zone.
    Returns flightlines sorted from smallest to largest .bin size.
    """
    if zone_id not in ZONE_SEARCH_SPECS:
        raise ValueError(f"Unknown zone '{zone_id}'. Valid zones: {list(ZONE_SEARCH_SPECS.keys())}")

    bbox = ZONE_SEARCH_SPECS[zone_id]["bbox"]
    resp = requests.get(
        CMR_GRANULES_URL,
        params={
            "concept_id": AVIRIS_NG_L2_CONCEPT_ID,
            "bounding_box": bbox,
            "page_size": page_size,
        },
        timeout=30,
    )
    resp.raise_for_status()
    entries = resp.json().get("feed", {}).get("entry", [])

    # Pair .bin and .hdr by flightline base stem (e.g. ang20160208t062935_corr_v2m2_img)
    grouped: Dict[str, Dict[str, Any]] = {}
    for entry in entries:
        title = entry.get("title", "")
        if "_corr_" not in title:
            continue
        if not (title.endswith(".bin") or title.endswith(".hdr")):
            continue

        # Strip prefix "AVIRIS-NG_L2_Reflectance." and extension
        base = title.split(".", 1)[-1]
        stem = base.rsplit(".", 1)[0]
        ext = base.rsplit(".", 1)[1]

        data_url, sha_url = _extract_data_urls(entry)
        if not data_url:
            continue

        rec = grouped.setdefault(
            stem,
            {
                "zone_id": zone_id,
                "flightline_stem": stem,
                "flightline_id": stem.split("_corr_")[0],
                "time_start": entry.get("time_start", ""),
                "polygons": entry.get("polygons", []),
                "size_mb": 0.0,
            },
        )
        rec[f"{ext}_url"] = data_url
        if sha_url:
            rec[f"{ext}_sha256_url"] = sha_url
        if ext == "bin":
            rec["size_mb"] = float(entry.get("granule_size", 0.0))

    complete = [v for v in grouped.values() if "bin_url" in v and "hdr_url" in v]
    complete.sort(key=lambda item: item["size_mb"])
    return complete


def download_file_resumable(
    session: requests.Session,
    url: str,
    dest_path: str,
    expected_sha256: Optional[str] = None,
    chunk_bytes: int = 8 * 1024 * 1024,
) -> str:
    """Streams a remote file to dest_path with .part resume support and progress logging."""
    os.makedirs(os.path.dirname(dest_path), exist_ok=True)
    if os.path.exists(dest_path) and os.path.getsize(dest_path) > 0:
        if expected_sha256 and _verify_sha256(dest_path, expected_sha256):
            logger.info("Already verified on disk: %s", dest_path)
            return dest_path
        elif not expected_sha256:
            logger.info("Already present on disk: %s", dest_path)
            return dest_path

    part_path = dest_path + ".part"
    existing_bytes = os.path.getsize(part_path) if os.path.exists(part_path) else 0
    headers = {}
    if existing_bytes > 0:
        headers["Range"] = f"bytes={existing_bytes}-"
        logger.info("Resuming %s from byte %d...", os.path.basename(dest_path), existing_bytes)
    else:
        logger.info("Downloading %s...", os.path.basename(dest_path))

    start_t = time.time()
    with session.get(url, headers=headers, stream=True, timeout=120, allow_redirects=True) as r:
        if r.status_code == 401:
            raise PermissionError(
                "HTTP 401 Unauthorized from Earthdata/ORNL DAAC. "
                "Verify credentials and confirm ORNL DAAC is authorized under Earthdata > Applications."
            )
        if r.status_code == 416:
            # Range already satisfied
            os.replace(part_path, dest_path)
            return dest_path
        r.raise_for_status()

        # If server ignored Range (200 instead of 206), restart from 0
        mode = "ab" if (r.status_code == 206 and existing_bytes > 0) else "wb"
        downloaded = existing_bytes if mode == "ab" else 0
        total_len = int(r.headers.get("Content-Length", 0)) + downloaded

        last_log_t = start_t
        with open(part_path, mode) as f:
            for chunk in r.iter_content(chunk_size=chunk_bytes):
                if not chunk:
                    continue
                f.write(chunk)
                downloaded += len(chunk)
                now = time.time()
                if now - last_log_t >= 10.0:
                    mb_done = downloaded / (1024 * 1024)
                    mb_tot = total_len / (1024 * 1024) if total_len > 0 else 0.0
                    pct = (downloaded / total_len * 100.0) if total_len > 0 else 0.0
                    speed = (downloaded - existing_bytes) / max(1e-3, now - start_t) / (1024 * 1024)
                    logger.info(
                        "  %s: %.1f / %.1f MB (%.1f%%) @ %.2f MB/s",
                        os.path.basename(dest_path),
                        mb_done,
                        mb_tot,
                        pct,
                        speed,
                    )
                    last_log_t = now

    os.replace(part_path, dest_path)
    if expected_sha256:
        if not _verify_sha256(dest_path, expected_sha256):
            raise ValueError(f"SHA-256 checksum mismatch for {dest_path}")
        logger.info("SHA-256 verified: %s", dest_path)
    return dest_path


def _verify_sha256(path: str, expected_hex: str) -> bool:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            buf = f.read(8 * 1024 * 1024)
            if not buf:
                break
            h.update(buf)
    return h.hexdigest().lower() == expected_hex.strip().lower()


def _fetch_sha256_hex(sha_url: Optional[str]) -> Optional[str]:
    if not sha_url:
        return None
    try:
        r = requests.get(sha_url, timeout=15)
        if r.ok:
            return r.text.strip().split()[0]
    except Exception:
        pass
    return None


def download_zone_flightline(
    zone_id: str,
    data_root: str = "data",
    flightline_stem: Optional[str] = None,
    dry_run: bool = False,
    hdr_only: bool = False,
) -> Dict[str, Any]:
    """Searches and optionally downloads one real AVIRIS-NG L2 flightline (.hdr + .bin) for a zone."""
    candidates = search_aviris_ng_zone(zone_id)
    if not candidates:
        raise RuntimeError(f"No AVIRIS-NG _corr_ granules found in CMR for zone '{zone_id}'.")

    selected = candidates[0]
    if flightline_stem:
        matches = [c for c in candidates if flightline_stem in c["flightline_stem"]]
        if not matches:
            raise ValueError(f"Flightline '{flightline_stem}' not found in zone '{zone_id}'.")
        selected = matches[0]

    zone_dir = os.path.join(data_root, "raw", "aviris_ng_india", zone_id)
    hdr_path = os.path.join(zone_dir, f"{selected['flightline_stem']}.hdr")
    bin_path = os.path.join(zone_dir, f"{selected['flightline_stem']}.bin")
    meta_path = os.path.join(zone_dir, "granule_metadata.json")

    logger.info(
        "[%s] Selected %s (%.1f MB, %s)",
        zone_id,
        selected["flightline_stem"],
        selected["size_mb"],
        selected["time_start"][:10],
    )

    if dry_run:
        return {**selected, "hdr_path": hdr_path, "bin_path": bin_path, "status": "dry_run"}

    os.makedirs(zone_dir, exist_ok=True)
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump({**selected, **ZONE_SEARCH_SPECS[zone_id]}, f, indent=2)

    session = resolve_earthdata_session()
    hdr_sha = _fetch_sha256_hex(selected.get("hdr_sha256_url"))
    download_file_resumable(session, selected["hdr_url"], hdr_path, expected_sha256=hdr_sha)

    if not hdr_only:
        bin_sha = _fetch_sha256_hex(selected.get("bin_sha256_url"))
        download_file_resumable(session, selected["bin_url"], bin_path, expected_sha256=bin_sha)

    return {**selected, "hdr_path": hdr_path, "bin_path": bin_path, "status": "downloaded"}


def main() -> None:
    parser = argparse.ArgumentParser(description="BharatSpectral Real AVIRIS-NG India Downloader")
    parser.add_argument("--data-root", default="data", help="Root data directory (default: data)")
    parser.add_argument(
        "--zones",
        nargs="+",
        default=list(ZONE_SEARCH_SPECS.keys()),
        help="Zones to query/download (default: all 4 curated zones)",
    )
    parser.add_argument("--dry-run", action="store_true", help="List selected CMR granules and sizes without downloading")
    parser.add_argument("--hdr-only", action="store_true", help="Download only tiny .hdr header files to inspect geometry")
    parser.add_argument("--init-only", action="store_true", help="Only initialize data directories")
    args = parser.parse_args()

    verify_and_prepare_datasets(args.data_root)
    if args.init_only:
        return

    results = []
    total_mb = 0.0
    for zone_id in args.zones:
        info = download_zone_flightline(
            zone_id=zone_id,
            data_root=args.data_root,
            dry_run=args.dry_run,
            hdr_only=args.hdr_only,
        )
        total_mb += info["size_mb"]
        results.append(info)

    print(f"\nSummary ({len(results)} zones, total raw size: {total_mb / 1024:.2f} GB):")
    for r in results:
        print(f"  - {r['zone_id']}: {r['flightline_stem']} ({r['size_mb']:.1f} MB) [{r['status']}]")


if __name__ == "__main__":
    if len(sys.argv) == 1:
        # Preserve legacy run_pipeline.sh behavior when invoked without arguments
        verify_and_prepare_datasets()
    else:
        main()
