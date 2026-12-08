# BharatSpectral Real Data Runbook (`s1` Raspberry Pi 5)

This runbook documents how raw **AVIRIS-NG India L2 Surface Reflectance** (`C2659129205-ORNL_CLOUD`) and **NASA EMIT L2A Surface Reflectance** (`C2408750690-LPCLOUD`) granules are acquired, preprocessed with bounded RAM, and staged for **Cloudflare R2** on `s1`.

> **Live Production Catalog:** See [`docs/study_area_corridors.md`](study_area_corridors.md) for all **43 live corridors** (2 flagship AVIRIS-NG + 41 pan-India & Andaman NASA EMIT, `9.603 GB / 10 GB` in R2) and the 2 AVIRIS-NG corridors archived locally on `s1` (`outputs/r2_staging_aviris_archive/`).

---

## 1. NASA Earthdata Credentials & ORNL DAAC Authorization

1. Register / sign in at **[https://urs.earthdata.nasa.gov](https://urs.earthdata.nasa.gov)**.
2. Authorize ORNL DAAC access:
   - Go to **Profile → Applications → Authorized Apps → Approve More Applications**.
   - Approve **`ORNL DAAC`** / **`NASA Earthdata Cloud`** (or click Authorize if prompted once in browser on a `.hdr` link).
3. Choose **one** authentication method on `s1`:
   - **Option A — `.netrc` (Recommended, never expires in 60 days):**
     ```bash
     cat <<'EOF' > ~/.netrc
     machine urs.earthdata.nasa.gov
         login YOUR_EARTHDATA_USERNAME
         password YOUR_EARTHDATA_PASSWORD
     EOF
     chmod 600 ~/.netrc
     ```
   - **Option B — Bearer Token (60-day expiry):**
     - On `urs.earthdata.nasa.gov`, open **Profile → Generate Token → Show Token**.
     - On `s1`: `export EARTHDATA_TOKEN="YOUR_TOKEN_HERE"`.

---

## 2. Dry-Run Discovery (Verify Granules & Disk Sizes)

```bash
python3 src/data_ingestion/download_datasets.py --dry-run
```

This queries NASA CMR (`C2659129205-ORNL_CLOUD`) across the 4 curated Indian agro-ecological zones (`vidarbha_wardha_cotton`, `punjab_ludhiana_residue`, `gujarat_anand_canopy`, `godavari_delta_wetland`) and prints the smallest `_corr_..._img.bin` + `.hdr` flightline per zone (~43 GB total raw).

---

## 3. Download Raw Flightlines onto `s1`

```bash
# Download all 4 zones (resumable .part downloads + SHA-256 verification)
python3 src/data_ingestion/download_datasets.py --data-root data

# Or download one zone at a time:
python3 src/data_ingestion/download_datasets.py --zones gujarat_anand_canopy --data-root data
```

---

## 4. Preprocess & Package for Cloudflare R2 (Zero-GDAL `memmap` Pipeline)

```bash
# Crops highest-validity 1024x1024 region, masks 1350-1450nm & 1800-1950nm,
# quantizes to uint16 BIP (scale=10000), renders RGB/CIR/NDRE/NDTI PNGs,
# extracts VCA endmembers, and writes flightlines_manifest.geojson
python3 -m src.data_ingestion.prepare_r2_tiles --data-root data --staging-dir outputs/r2_staging --crop-size 1024
```

*Each `1024 × 1024 × 425` `uint16` BIP cube is **~848 MB** (~3.4 GB across all 4 zones + ~10 MB overlays), fitting comfortably within Cloudflare R2's **10 GB free tier**.*

---

## 5. Upload Staged Artifacts to Cloudflare R2 (`bharatspectral-cubes`)

> **Important (Wrangler v4):** Always pass `--remote` to `wrangler r2 object put` (otherwise Wrangler writes only to local `.wrangler/state`). Additionally, Wrangler has a `~300 MiB` single-put ceiling, so upload the `~600–850 MB` `.bip.u16` cubes via **S3 Multipart** against Cloudflare R2's S3 API (`https://<ACCOUNT_ID>.r2.cloudflarestorage.com`).

### Option A — Automated Pure-Python S3 + Multipart Uploader (Recommended on `s1`)

Uses `R2_ACCESS_KEY_ID` + `R2_SECRET_ACCESS_KEY`, or derives S3 SigV4 credentials directly from `CLOUDFLARE_API_TOKEN` (`Access Key ID = token id`, `Secret = SHA-256(token)`):

```bash
# Preview all uploads and multipart chunking
python3 -m src.data_ingestion.upload_r2 --dry-run

# Upload metadata, PNG overlays, and >300 MiB .bip.u16 cubes (32 MiB multipart chunks)
python3 -m src.data_ingestion.upload_r2 --staging-dir outputs/r2_staging --bucket bharatspectral-cubes
```

### Option B — Small Metadata, Endmembers, & Overlays (`wrangler r2 object put --remote`)

```bash
npx wrangler r2 object put bharatspectral-cubes/metadata/flightlines_manifest.geojson \
  --file outputs/r2_staging/metadata/flightlines_manifest.geojson --remote

npx wrangler r2 object put bharatspectral-cubes/metadata/endmembers_india.json \
  --file outputs/r2_staging/metadata/endmembers_india.json --remote

for zone in vidarbha_wardha_cotton punjab_ludhiana_residue gujarat_anand_canopy godavari_delta_wetland; do
  npx wrangler r2 object put "bharatspectral-cubes/flightlines/${zone}.meta.json" \
    --file "outputs/r2_staging/flightlines/${zone}.meta.json" --remote
  npx wrangler r2 object put "bharatspectral-cubes/flightlines/${zone}.vca_endmembers.json" \
    --file "outputs/r2_staging/flightlines/${zone}.vca_endmembers.json" --remote
  for mode in rgb cir ndre ndti; do
    npx wrangler r2 object put "bharatspectral-cubes/overlays/${zone}/${mode}.png" \
      --file "outputs/r2_staging/overlays/${zone}/${mode}.png" --remote
  done
done
```

### Option C — Multi-Hundred-MB `.bip.u16` Cubes via S3 Multipart (`rclone` / `boto3`)

```bash
# Using rclone (configured with Cloudflare R2 S3 remote `r2:`):
rclone copy outputs/r2_staging/flightlines/ r2:bharatspectral-cubes/flightlines/ \
  --include "*.bip.u16" --s3-upload-cutoff 100M --s3-chunk-size 64M --progress

# Or using AWS CLI / boto3 S3 multipart against R2 endpoint:
# aws s3 cp outputs/r2_staging/flightlines/ s3://bharatspectral-cubes/flightlines/ \
#   --recursive --exclude "*" --include "*.bip.u16" \
#   --endpoint-url "https://${CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com"
```
