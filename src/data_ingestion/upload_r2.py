"""
upload_r2.py - Pure-Python Cloudflare R2 S3-Compatible & Multipart Uploader.

Uploads all staged artifacts from outputs/r2_staging/ into Cloudflare R2:
- Single PUT (with MD5/ETag deduplication) for small metadata, VCA endmembers,
  and RGBA PNG overlays.
- AWS SigV4 S3 Multipart Upload (CreateMultipartUpload / UploadPart /
  CompleteMultipartUpload) for >300 MiB `.bip.u16` hyperspectral cubes.

Supports explicit R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY or automatic
derivation from CLOUDFLARE_API_TOKEN (Access Key ID = token id,
Secret Access Key = SHA-256(token)).
"""

import argparse
import datetime
import hashlib
import hmac
import json
import logging
import mimetypes
import os
import time
import urllib.parse
import xml.etree.ElementTree as ET
from typing import Any, Dict, List, Optional, Tuple

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("BharatSpectral.R2Upload")

DEFAULT_ACCOUNT_ID = "913053598d368551936e69dd07298da5"
DEFAULT_BUCKET = "bharatspectral-cubes"
DEFAULT_PART_SIZE = 32 * 1024 * 1024
MULTIPART_THRESHOLD = 64 * 1024 * 1024

CONTENT_TYPES = {
    ".json": "application/json; charset=utf-8",
    ".geojson": "application/geo+json; charset=utf-8",
    ".png": "image/png",
    ".tif": "image/tiff",
    ".tiff": "image/tiff",
    ".u16": "application/octet-stream",
}


def _guess_content_type(path: str) -> str:
    lower = path.lower()
    for ext, ctype in CONTENT_TYPES.items():
        if lower.endswith(ext):
            return ctype
    guessed, _ = mimetypes.guess_type(path)
    return guessed or "application/octet-stream"


def _build_session(max_retries: int = 4) -> requests.Session:
    sess = requests.Session()
    retry = Retry(
        total=max_retries,
        connect=max_retries,
        read=max_retries,
        status=max_retries,
        backoff_factor=1.0,
        status_forcelist=(429, 500, 502, 503, 504),
        allowed_methods=frozenset({"GET", "HEAD", "PUT", "POST", "DELETE"}),
        raise_on_status=False,
    )
    adapter = HTTPAdapter(max_retries=retry)
    sess.mount("https://", adapter)
    return sess


def resolve_r2_credentials(account_id: Optional[str] = None) -> Tuple[str, str, str]:
    """
    Resolves (account_id, access_key_id, secret_access_key) from environment.
    Supports R2_ACCESS_KEY_ID + R2_SECRET_ACCESS_KEY or CLOUDFLARE_API_TOKEN.
    """
    resolved_acc = (account_id or os.environ.get("CLOUDFLARE_ACCOUNT_ID", "")).strip() or DEFAULT_ACCOUNT_ID
    ak = os.environ.get("R2_ACCESS_KEY_ID", "").strip()
    sk = os.environ.get("R2_SECRET_ACCESS_KEY", "").strip()
    if ak and sk:
        return resolved_acc, ak, sk

    cf_token = os.environ.get("CLOUDFLARE_API_TOKEN", "").strip()
    if not cf_token:
        raise RuntimeError(
            "Missing R2 credentials. Set R2_ACCESS_KEY_ID + R2_SECRET_ACCESS_KEY "
            "or CLOUDFLARE_API_TOKEN."
        )

    resp = requests.get(
        "https://api.cloudflare.com/client/v4/user/tokens/verify",
        headers={"Authorization": f"Bearer {cf_token}"},
        timeout=15,
    )
    resp.raise_for_status()
    payload = resp.json()
    if not payload.get("success") or not payload.get("result", {}).get("id"):
        raise RuntimeError(f"Failed verifying CLOUDFLARE_API_TOKEN: {payload}")

    token_id = str(payload["result"]["id"])
    secret_key = hashlib.sha256(cf_token.encode("utf-8")).hexdigest()
    return resolved_acc, token_id, secret_key


class R2S3Client:
    """Minimal AWS SigV4 client for Cloudflare R2 S3-compatible operations."""

    def __init__(self, account_id: str, access_key_id: str, secret_access_key: str):
        self.account_id = account_id
        self.access_key_id = access_key_id
        self.secret_access_key = secret_access_key
        self.host = f"{account_id}.r2.cloudflarestorage.com"
        self.region = "auto"
        self.service = "s3"
        self.session = _build_session()

    def _sign_headers(
        self,
        method: str,
        canonical_uri: str,
        query_params: Optional[Dict[str, str]],
        payload_sha256: str,
        extra_headers: Optional[Dict[str, str]] = None,
    ) -> Tuple[str, Dict[str, str]]:
        now = datetime.datetime.now(datetime.timezone.utc)
        amz_date = now.strftime("%Y%m%dT%H%M%SZ")
        date_stamp = now.strftime("%Y%m%d")

        headers: Dict[str, str] = {
            "host": self.host,
            "x-amz-content-sha256": payload_sha256,
            "x-amz-date": amz_date,
        }
        if extra_headers:
            for k, v in extra_headers.items():
                headers[k.lower()] = v

        sorted_header_keys = sorted(headers.keys())
        canonical_headers = "".join(f"{k}:{headers[k].strip()}\n" for k in sorted_header_keys)
        signed_headers = ";".join(sorted_header_keys)

        if query_params:
            sorted_q = sorted((k, v) for k, v in query_params.items())
            canonical_qs = "&".join(
                f"{urllib.parse.quote(k, safe='~')}={urllib.parse.quote(v, safe='~')}"
                for k, v in sorted_q
            )
        else:
            canonical_qs = ""

        canonical_request = (
            f"{method}\n{canonical_uri}\n{canonical_qs}\n"
            f"{canonical_headers}\n{signed_headers}\n{payload_sha256}"
        )
        scope = f"{date_stamp}/{self.region}/{self.service}/aws4_request"
        string_to_sign = (
            f"AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n"
            + hashlib.sha256(canonical_request.encode("utf-8")).hexdigest()
        )

        def _hmac(key: bytes, msg: str) -> bytes:
            return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()

        k_date = _hmac(("AWS4" + self.secret_access_key).encode("utf-8"), date_stamp)
        k_region = _hmac(k_date, self.region)
        k_service = _hmac(k_region, self.service)
        k_signing = _hmac(k_service, "aws4_request")
        signature = hmac.new(k_signing, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()

        req_headers = dict(headers)
        req_headers["Authorization"] = (
            f"AWS4-HMAC-SHA256 Credential={self.access_key_id}/{scope}, "
            f"SignedHeaders={signed_headers}, Signature={signature}"
        )
        url = f"https://{self.host}{canonical_uri}"
        if canonical_qs:
            url = f"{url}?{canonical_qs}"
        return url, req_headers

    def head_object(self, bucket: str, key: str) -> Optional[Dict[str, Any]]:
        uri = "/" + urllib.parse.quote(f"{bucket}/{key.lstrip('/')}", safe="/~")
        empty_hash = hashlib.sha256(b"").hexdigest()
        url, headers = self._sign_headers("HEAD", uri, None, empty_hash)
        headers["Accept-Encoding"] = "identity"
        resp = self.session.head(url, headers=headers, timeout=30)
        if resp.status_code == 404:
            return None
        resp.raise_for_status()
        raw_etag = resp.headers.get("ETag", "").strip()
        if raw_etag.startswith("W/"):
            raw_etag = raw_etag[2:].strip()
        cl_hdr = resp.headers.get("Content-Length")
        return {
            "content_length": int(cl_hdr) if cl_hdr and cl_hdr.isdigit() else None,
            "etag": raw_etag.strip('"'),
        }

    def put_small_object(self, bucket: str, key: str, data: bytes, content_type: str) -> str:
        uri = "/" + urllib.parse.quote(f"{bucket}/{key.lstrip('/')}", safe="/~")
        payload_hash = hashlib.sha256(data).hexdigest()
        url, headers = self._sign_headers(
            "PUT",
            uri,
            None,
            payload_hash,
            extra_headers={"content-type": content_type},
        )
        resp = self.session.put(url, headers=headers, data=data, timeout=120)
        if resp.status_code >= 300:
            raise RuntimeError(f"R2 PUT {key} failed ({resp.status_code}): {resp.text[:300]}")
        return resp.headers.get("ETag", "").strip('"')

    def put_multipart_file(
        self,
        bucket: str,
        key: str,
        file_path: str,
        content_type: str,
        part_size: int = DEFAULT_PART_SIZE,
    ) -> str:
        uri = "/" + urllib.parse.quote(f"{bucket}/{key.lstrip('/')}", safe="/~")
        empty_hash = hashlib.sha256(b"").hexdigest()

        # 1. CreateMultipartUpload
        init_url, init_headers = self._sign_headers(
            "POST",
            uri,
            {"uploads": ""},
            empty_hash,
            extra_headers={"content-type": content_type},
        )
        init_resp = self.session.post(init_url, headers=init_headers, timeout=60)
        if init_resp.status_code >= 300:
            raise RuntimeError(
                f"CreateMultipartUpload failed for {key} ({init_resp.status_code}): {init_resp.text[:300]}"
            )
        root = ET.fromstring(init_resp.text)
        ns = {"s3": "http://s3.amazonaws.com/doc/2006-03-01/"}
        uid_el = root.find("s3:UploadId", ns)
        if uid_el is None:
            uid_el = root.find("UploadId")
        if uid_el is None or not uid_el.text:
            raise RuntimeError(f"Missing UploadId in CreateMultipartUpload response: {init_resp.text[:300]}")
        upload_id = uid_el.text.strip()

        total_bytes = os.path.getsize(file_path)
        total_parts = max(1, (total_bytes + part_size - 1) // part_size)
        parts: List[Tuple[int, str]] = []
        t0 = time.time()

        try:
            with open(file_path, "rb") as f:
                for part_num in range(1, total_parts + 1):
                    chunk = f.read(part_size)
                    if not chunk:
                        break
                    chunk_hash = hashlib.sha256(chunk).hexdigest()
                    last_err: Optional[Exception] = None
                    etag = ""
                    for attempt in range(1, 5):
                        try:
                            p_url, p_headers = self._sign_headers(
                                "PUT",
                                uri,
                                {"partNumber": str(part_num), "uploadId": upload_id},
                                chunk_hash,
                            )
                            p_resp = self.session.put(p_url, headers=p_headers, data=chunk, timeout=300)
                            if p_resp.status_code >= 300:
                                raise RuntimeError(f"HTTP {p_resp.status_code}: {p_resp.text[:200]}")
                            etag = p_resp.headers.get("ETag", "").strip('"')
                            if not etag:
                                raise RuntimeError("Missing ETag header on UploadPart response")
                            break
                        except Exception as exc:
                            last_err = exc
                            if attempt < 4:
                                time.sleep(2 ** attempt)
                            else:
                                raise RuntimeError(f"UploadPart {part_num}/{total_parts} failed for {key}: {last_err}") from exc

                    parts.append((part_num, etag))
                    done_mb = min(total_bytes, part_num * part_size) / (1024 * 1024)
                    tot_mb = total_bytes / (1024 * 1024)
                    rate = done_mb / max(1e-3, time.time() - t0)
                    logger.info("  %s part %d/%d (%.1f / %.1f MB @ %.2f MB/s)", key, part_num, total_parts, done_mb, tot_mb, rate)

            # 3. CompleteMultipartUpload
            comp_root = ET.Element("CompleteMultipartUpload")
            for pn, et in parts:
                part_el = ET.SubElement(comp_root, "Part")
                ET.SubElement(part_el, "PartNumber").text = str(pn)
                ET.SubElement(part_el, "ETag").text = f'"{et}"'
            comp_xml = ET.tostring(comp_root, encoding="utf-8", xml_declaration=True)
            comp_hash = hashlib.sha256(comp_xml).hexdigest()

            c_url, c_headers = self._sign_headers(
                "POST",
                uri,
                {"uploadId": upload_id},
                comp_hash,
                extra_headers={"content-type": "application/xml"},
            )
            c_resp = self.session.post(c_url, headers=c_headers, data=comp_xml, timeout=120)
            if c_resp.status_code >= 300:
                raise RuntimeError(
                    f"CompleteMultipartUpload failed for {key} ({c_resp.status_code}): {c_resp.text[:300]}"
                )
            return c_resp.headers.get("ETag", "").strip('"')

        except Exception:
            # Abort incomplete multipart upload so partial fragments do not linger in R2
            try:
                a_url, a_headers = self._sign_headers("DELETE", uri, {"uploadId": upload_id}, empty_hash)
                self.session.delete(a_url, headers=a_headers, timeout=30)
            except Exception as abort_exc:
                logger.warning("Failed aborting multipart upload %s for %s: %s", upload_id, key, abort_exc)
            raise


def collect_staged_files(staging_dir: str, prefix: Optional[str] = None) -> List[Tuple[str, str]]:
    """Collects (local_path, r2_key) pairs under staging_dir sorted small-first."""
    items: List[Tuple[str, str]] = []
    root_abs = os.path.abspath(staging_dir)
    for dirpath, _, filenames in os.walk(root_abs):
        for fname in sorted(filenames):
            local_path = os.path.join(dirpath, fname)
            rel_key = os.path.relpath(local_path, root_abs).replace(os.sep, "/")
            if prefix and not rel_key.startswith(prefix):
                continue
            items.append((local_path, rel_key))
    items.sort(key=lambda pair: (os.path.getsize(pair[0]), pair[1]))
    return items


def upload_staging_to_r2(
    staging_dir: str = "outputs/r2_staging",
    bucket: str = DEFAULT_BUCKET,
    account_id: Optional[str] = None,
    prefix: Optional[str] = None,
    force: bool = False,
    dry_run: bool = False,
    part_size: int = DEFAULT_PART_SIZE,
) -> Dict[str, Any]:
    files = collect_staged_files(staging_dir, prefix=prefix)
    if not files:
        raise FileNotFoundError(f"No files found in staging directory '{staging_dir}' (prefix={prefix!r}).")

    total_bytes = sum(os.path.getsize(p) for p, _ in files)
    logger.info("Found %d staged files (%.2f MB total) for bucket '%s'.", len(files), total_bytes / (1024 * 1024), bucket)

    if dry_run:
        for local_path, key in files:
            sz = os.path.getsize(local_path)
            mode = "MULTIPART" if sz >= MULTIPART_THRESHOLD else "PUT"
            logger.info("  [DRY-RUN] %-9s %8.2f MB -> %s", mode, sz / (1024 * 1024), key)
        return {"uploaded": 0, "skipped": 0, "total_files": len(files), "total_bytes": total_bytes, "dry_run": True}

    acc_id, ak, sk = resolve_r2_credentials(account_id=account_id)
    client = R2S3Client(acc_id, ak, sk)

    uploaded = 0
    skipped = 0
    for local_path, key in files:
        sz = os.path.getsize(local_path)
        ctype = _guess_content_type(local_path)

        if not force:
            head = client.head_object(bucket, key)
            if head:
                if sz < MULTIPART_THRESHOLD:
                    with open(local_path, "rb") as f:
                        md5_hex = hashlib.md5(f.read()).hexdigest()
                    if head["etag"] == md5_hex and (head["content_length"] is None or head["content_length"] == sz):
                        logger.info("Skipping unchanged %s (ETag match)", key)
                        skipped += 1
                        continue
                elif head["content_length"] == sz:
                    logger.info("Skipping unchanged large object %s (%.2f MB size match)", key, sz / (1024 * 1024))
                    skipped += 1
                    continue

        if sz >= MULTIPART_THRESHOLD:
            logger.info("Uploading %s (%.2f MB) via S3 Multipart...", key, sz / (1024 * 1024))
            put_etag = client.put_multipart_file(bucket, key, local_path, ctype, part_size=part_size)
        else:
            logger.info("Uploading %s (%.2f KB) via S3 PUT...", key, sz / 1024.0)
            with open(local_path, "rb") as f:
                data = f.read()
            put_etag = client.put_small_object(bucket, key, data, ctype)

        remote = client.head_object(bucket, key)
        if not remote:
            raise RuntimeError(f"Post-upload HEAD missing for {key}")
        size_ok = remote["content_length"] == sz
        etag_ok = bool(put_etag and remote["etag"] == put_etag)
        if not (size_ok or (remote["content_length"] is None and etag_ok)):
            raise RuntimeError(f"Post-upload HEAD check failed for {key}: expected {sz}/{put_etag}, got {remote}")
        uploaded += 1

    logger.info("R2 upload complete: %d uploaded, %d skipped (%d total).", uploaded, skipped, len(files))
    return {"uploaded": uploaded, "skipped": skipped, "total_files": len(files), "total_bytes": total_bytes, "dry_run": False}


def main() -> None:
    parser = argparse.ArgumentParser(description="Upload staged BharatSpectral cubes & overlays to Cloudflare R2")
    parser.add_argument("--staging-dir", default="outputs/r2_staging", help="Local staging directory")
    parser.add_argument("--bucket", default=DEFAULT_BUCKET, help="Target R2 bucket name")
    parser.add_argument("--account-id", default=None, help="Cloudflare Account ID")
    parser.add_argument("--prefix", default=None, help="Only upload keys matching prefix (e.g. flightlines/gujarat)")
    parser.add_argument("--part-size-mb", type=int, default=32, help="Multipart chunk size in MiB (default: 32)")
    parser.add_argument("--force", action="store_true", help="Re-upload even if remote size/ETag matches")
    parser.add_argument("--dry-run", action="store_true", help="List files and upload modes without uploading")
    args = parser.parse_args()

    result = upload_staging_to_r2(
        staging_dir=args.staging_dir,
        bucket=args.bucket,
        account_id=args.account_id,
        prefix=args.prefix,
        force=args.force,
        dry_run=args.dry_run,
        part_size=max(5, args.part_size_mb) * 1024 * 1024,
    )
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
