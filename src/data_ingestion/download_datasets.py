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
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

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
        "preferred_months": [8, 9, 10, 11, 12],
        "phenology_note": "Kharif cotton/soybean peak canopy & boll maturity (Aug-Dec)",
    },
    "punjab_ludhiana_residue": {
        "name": "Punjab Ludhiana Stubble Corridor",
        "bbox": "75.5,30.7,76.7,31.4",
        "agro_zone": "Indo-Gangetic Plain (Intensive Wheat-Rice Stubble Zone)",
        "primary_diagnostic": "Dry Straw Residue, Lignin-Cellulose (2100nm) Stubble Burn Risk",
        "preferred_months": [10, 11, 4, 5],
        "phenology_note": "Post-harvest paddy/wheat stubble window (Oct-Nov / Apr-May)",
    },
    "gujarat_anand_canopy": {
        "name": "Gujarat Anand High-Nitrogen Canopy",
        "bbox": "72.7,22.4,73.2,22.8",
        "agro_zone": "Charotar Intensive Mixed Canopy & Tobacco Agroecosystem",
        "primary_diagnostic": "Canopy Nitrogen Density, Chlorophyll-a (680nm), Steep Red-Edge",
        "preferred_months": [10, 11, 12, 1, 2, 3],
        "phenology_note": "Irrigated Rabi/winter high-nitrogen mixed canopy (Oct-Mar)",
    },
    "godavari_delta_wetland": {
        "name": "Godavari Delta Wetland & Paddy Corridor",
        "bbox": "82.25,16.80,82.31,17.0",
        "agro_zone": "Eastern Coastal Deltaic Wetland & Paddy Ecosystem",
        "primary_diagnostic": "Liquid Water Absorption (970nm & 1200nm), Hydric Soil Unmixing",
        "preferred_months": [8, 9, 10, 11, 12, 1, 2],
        "phenology_note": "Deltaic Kharif/Rabi paddy & coastal wetland saturation",
    },
}


def _build_retry_adapter(max_retries: int = 5) -> HTTPAdapter:
    retry = Retry(
        total=max_retries,
        connect=max_retries,
        read=max_retries,
        status=max_retries,
        backoff_factor=1.0,
        status_forcelist=(429, 500, 502, 503, 504),
        allowed_methods=frozenset({"GET", "HEAD"}),
        raise_on_status=False,
    )
    return HTTPAdapter(max_retries=retry)


class EarthdataSession(requests.Session):
    """
    Requests Session that preserves Authorization headers ONLY for NASA Earthdata hosts
    and strips them when redirected to S3/CloudFront pre-signed URLs.
    """

    AUTH_HOSTS = (
        "urs.earthdata.nasa.gov",
        "data.ornldaac.earthdata.nasa.gov",
        "data.lpdaac.earthdatacloud.nasa.gov",
    )

    def __init__(self, token: Optional[str] = None, username: Optional[str] = None, password: Optional[str] = None):
        super().__init__()
        self.token = token
        adapter = _build_retry_adapter(5)
        self.mount("https://", adapter)
        self.mount("http://", adapter)
        if token:
            self.headers.update({"Authorization": f"Bearer {token}"})
        elif username and password:
            self.auth = (username, password)

    def rebuild_auth(self, prepared_request: requests.PreparedRequest, response: requests.Response) -> None:
        super().rebuild_auth(prepared_request, response)
        headers = prepared_request.headers
        url = prepared_request.url or ""
        parsed = urlparse(url)
        host = (parsed.hostname or "").lower()

        if host in self.AUTH_HOSTS:
            if self.token:
                headers["Authorization"] = f"Bearer {self.token}"
            elif self.auth and "Authorization" not in headers:
                # Explicitly attach Basic auth when redirected between ORNL DAAC and URS OAuth
                from requests.auth import _basic_auth_str
                user, pwd = self.auth
                headers["Authorization"] = _basic_auth_str(user, pwd)
            return

        # Strip Earthdata credentials before hitting S3 / CloudFront signed URLs
        headers.pop("Authorization", None)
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


def _extract_month(time_start: str) -> Optional[int]:
    if len(time_start) >= 7 and time_start[4] == "-":
        try:
            return int(time_start[5:7])
        except ValueError:
            return None
    return None


def search_aviris_ng_zone(
    zone_id: str,
    page_size: int = 200,
    prefer_phenology: bool = True,
) -> List[Dict[str, Any]]:
    """
    Searches NASA CMR (paginating via CMR-Search-After) for AVIRIS-NG L2 reflectance (_corr_)
    .bin + .hdr pairs in a zone. When prefer_phenology=True, ranks seasonal/crop-stage
    aligned granules first, then smallest .bin size.
    """
    if zone_id not in ZONE_SEARCH_SPECS:
        raise ValueError(f"Unknown zone '{zone_id}'. Valid zones: {list(ZONE_SEARCH_SPECS.keys())}")

    spec = ZONE_SEARCH_SPECS[zone_id]
    bbox = spec["bbox"]
    preferred_months = set(spec.get("preferred_months", []))

    cmr_sess = requests.Session()
    cmr_sess.mount("https://", _build_retry_adapter(5))

    entries: List[Dict[str, Any]] = []
    search_after: Optional[str] = None
    while True:
        req_headers = {"CMR-Search-After": search_after} if search_after else {}
        resp = cmr_sess.get(
            CMR_GRANULES_URL,
            params={
                "concept_id": AVIRIS_NG_L2_CONCEPT_ID,
                "bounding_box": bbox,
                "page_size": page_size,
            },
            headers=req_headers,
            timeout=30,
        )
        resp.raise_for_status()
        batch = resp.json().get("feed", {}).get("entry", [])
        if not batch:
            break
        entries.extend(batch)
        next_cursor = resp.headers.get("CMR-Search-After")
        if not next_cursor or next_cursor == search_after or len(batch) < page_size:
            break
        search_after = next_cursor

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

        time_start = entry.get("time_start", "")
        month = _extract_month(time_start)
        phenology_match = (month in preferred_months) if (preferred_months and month is not None) else True

        rec = grouped.setdefault(
            stem,
            {
                "zone_id": zone_id,
                "flightline_stem": stem,
                "flightline_id": stem.split("_corr_")[0],
                "time_start": time_start,
                "phenology_match": phenology_match,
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
    if prefer_phenology:
        complete.sort(key=lambda item: (0 if item.get("phenology_match") else 1, item["size_mb"]))
    else:
        complete.sort(key=lambda item: item["size_mb"])
    return complete


def _parse_content_range(header_val: Optional[str]) -> Tuple[Optional[int], Optional[int], Optional[int]]:
    """Parses HTTP Content-Range header: 'bytes start-end/total' or 'bytes */total'."""
    if not header_val:
        return None, None, None
    val = header_val.strip()
    if not val.lower().startswith("bytes "):
        return None, None, None
    spec = val[6:].strip()
    if "/" not in spec:
        return None, None, None
    range_part, total_part = spec.split("/", 1)
    total_len = int(total_part) if total_part.isdigit() else None
    if range_part == "*":
        return None, None, total_len
    if "-" not in range_part:
        return None, None, total_len
    start_s, end_s = range_part.split("-", 1)
    start_b = int(start_s) if start_s.isdigit() else None
    end_b = int(end_s) if end_s.isdigit() else None
    return start_b, end_b, total_len


def download_file_resumable(
    session: requests.Session,
    url: str,
    dest_path: str,
    expected_sha256: Optional[str] = None,
    chunk_bytes: int = 8 * 1024 * 1024,
    max_attempts: int = 4,
) -> str:
    """Streams a remote file to dest_path with validated .part resume support and pre-promote SHA-256 verification."""
    os.makedirs(os.path.dirname(dest_path), exist_ok=True)
    if os.path.exists(dest_path) and os.path.getsize(dest_path) > 0:
        if expected_sha256:
            if _verify_sha256(dest_path, expected_sha256):
                logger.info("Already verified on disk: %s", dest_path)
                return dest_path
            logger.warning("Existing %s failed SHA-256 verification; re-downloading.", dest_path)
        else:
            logger.info("Already present on disk: %s", dest_path)
            return dest_path

    part_path = dest_path + ".part"
    last_exc: Optional[Exception] = None

    for attempt in range(1, max_attempts + 1):
        existing_bytes = os.path.getsize(part_path) if os.path.exists(part_path) else 0
        headers = {"Range": f"bytes={existing_bytes}-"} if existing_bytes > 0 else {}
        if existing_bytes > 0:
            logger.info("Resuming %s from byte %d (attempt %d/%d)...", os.path.basename(dest_path), existing_bytes, attempt, max_attempts)
        else:
            logger.info("Downloading %s (attempt %d/%d)...", os.path.basename(dest_path), attempt, max_attempts)

        start_t = time.time()
        try:
            with session.get(url, headers=headers, stream=True, timeout=120, allow_redirects=True) as r:
                if r.status_code == 401:
                    raise PermissionError(
                        "HTTP 401 Unauthorized from Earthdata/ORNL DAAC. "
                        "Verify credentials and confirm ORNL DAAC is authorized under Earthdata > Applications."
                    )

                if r.status_code == 416:
                    _, _, cr_total = _parse_content_range(r.headers.get("Content-Range"))
                    if not os.path.exists(part_path) or os.path.getsize(part_path) == 0:
                        raise IOError("Received HTTP 416 with missing or empty .part file.")
                    if cr_total is not None and existing_bytes != cr_total:
                        logger.warning("HTTP 416 byte mismatch (%d != %d); restarting %s.", existing_bytes, cr_total, dest_path)
                        os.remove(part_path)
                        continue
                    if expected_sha256:
                        if not _verify_sha256(part_path, expected_sha256):
                            logger.warning("HTTP 416 .part failed SHA-256; removing corrupt .part and restarting.")
                            os.remove(part_path)
                            continue
                    elif cr_total is None:
                        raise IOError("HTTP 416 without Content-Range total or expected SHA-256; cannot verify completeness.")
                    os.replace(part_path, dest_path)
                    logger.info("Verified & promoted %s after 416 check.", dest_path)
                    return dest_path

                r.raise_for_status()

                if r.status_code == 206 and existing_bytes > 0:
                    cr_start, _, cr_total = _parse_content_range(r.headers.get("Content-Range"))
                    if cr_start is None or cr_start != existing_bytes:
                        raise IOError(
                            f"HTTP 206 Content-Range start mismatch (expected {existing_bytes}, got {cr_start})."
                        )
                    mode = "ab"
                    session_start_bytes = existing_bytes
                    downloaded = existing_bytes
                    content_len = int(r.headers.get("Content-Length", 0))
                    total_len = cr_total if cr_total is not None else (existing_bytes + content_len if content_len > 0 else 0)
                else:
                    mode = "wb"
                    session_start_bytes = 0
                    downloaded = 0
                    total_len = int(r.headers.get("Content-Length", 0))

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
                            speed = (downloaded - session_start_bytes) / max(1e-3, now - start_t) / (1024 * 1024)
                            logger.info(
                                "  %s: %.1f / %.1f MB (%.1f%%) @ %.2f MB/s",
                                os.path.basename(dest_path),
                                mb_done,
                                mb_tot,
                                pct,
                                speed,
                            )
                            last_log_t = now

            if total_len > 0 and downloaded != total_len:
                raise IOError(f"Truncated stream for {dest_path}: downloaded {downloaded} bytes, expected {total_len} bytes.")

            if expected_sha256:
                if not _verify_sha256(part_path, expected_sha256):
                    os.remove(part_path)
                    raise ValueError(f"SHA-256 checksum mismatch for {part_path} (removed corrupt partial file)")
                logger.info("SHA-256 verified on .part: %s", os.path.basename(dest_path))

            os.replace(part_path, dest_path)
            return dest_path

        except PermissionError:
            raise
        except Exception as exc:
            last_exc = exc
            if attempt < max_attempts:
                wait_s = min(30, 2 ** attempt)
                logger.warning("Download attempt %d failed for %s: %s. Retrying in %ds...", attempt, os.path.basename(dest_path), exc, wait_s)
                time.sleep(wait_s)
            else:
                raise

    raise RuntimeError(f"Failed downloading {dest_path} after {max_attempts} attempts: {last_exc}")


def _verify_sha256(path: str, expected_hex: str) -> bool:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            buf = f.read(8 * 1024 * 1024)
            if not buf:
                break
            h.update(buf)
    return h.hexdigest().lower() == expected_hex.strip().lower()


def _fetch_sha256_hex(sha_url: Optional[str], session: Optional[requests.Session] = None) -> Optional[str]:
    if not sha_url:
        return None
    sess = session or requests.Session()
    if session is None:
        sess.mount("https://", _build_retry_adapter(4))
    r = sess.get(sha_url, timeout=20, allow_redirects=True)
    if r.status_code == 404:
        logger.warning("SHA-256 sidecar not found (404) at %s; skipping checksum check.", sha_url)
        return None
    r.raise_for_status()
    text = r.text.strip()
    if not text:
        return None
    return text.split()[0]


def download_zone_flightline(
    zone_id: str,
    data_root: str = "data",
    flightline_stem: Optional[str] = None,
    dry_run: bool = False,
    hdr_only: bool = False,
    prefer_phenology: bool = True,
) -> Dict[str, Any]:
    """Searches and optionally downloads one real AVIRIS-NG L2 flightline (.hdr + .bin) for a zone."""
    candidates = search_aviris_ng_zone(zone_id, prefer_phenology=prefer_phenology)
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
        "[%s] Selected %s (%.1f MB, %s, phenology_match=%s)",
        zone_id,
        selected["flightline_stem"],
        selected["size_mb"],
        selected["time_start"][:10],
        selected.get("phenology_match"),
    )

    if dry_run:
        return {**selected, "hdr_path": hdr_path, "bin_path": bin_path, "status": "dry_run", "candidate_count": len(candidates)}

    os.makedirs(zone_dir, exist_ok=True)
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump({**selected, **ZONE_SEARCH_SPECS[zone_id]}, f, indent=2)

    session = resolve_earthdata_session()
    hdr_sha = _fetch_sha256_hex(selected.get("hdr_sha256_url"), session=session)
    download_file_resumable(session, selected["hdr_url"], hdr_path, expected_sha256=hdr_sha)

    if not hdr_only:
        bin_sha = _fetch_sha256_hex(selected.get("bin_sha256_url"), session=session)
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
    parser.add_argument("--ignore-phenology", action="store_true", help="Pick strictly smallest granule regardless of crop season")
    parser.add_argument("--flightline-stem", default=None, help="Explicit flightline stem substring filter")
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
            flightline_stem=args.flightline_stem,
            dry_run=args.dry_run,
            hdr_only=args.hdr_only,
            prefer_phenology=not args.ignore_phenology,
        )
        total_mb += info["size_mb"]
        results.append(info)

    print(f"\nSummary ({len(results)} zones, total raw size: {total_mb / 1024:.2f} GB):")
    for r in results:
        print(
            f"  - {r['zone_id']}: {r['flightline_stem']} ({r['size_mb']:.1f} MB, {r['time_start'][:10]}, "
            f"phenology={r.get('phenology_match')}) [{r['status']}]"
        )


if __name__ == "__main__":
    if len(sys.argv) == 1:
        # Preserve legacy run_pipeline.sh behavior when invoked without arguments
        verify_and_prepare_datasets()
    else:
        main()
