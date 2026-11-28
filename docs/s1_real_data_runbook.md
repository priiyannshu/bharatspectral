# BharatSpectral Real Data Runbook (`s1` Raspberry Pi 5)

This runbook documents how raw **AVIRIS-NG India L2 Surface Reflectance** flightlines (`C2659129205-ORNL_CLOUD`) are acquired, preprocessed with bounded RAM, and staged for **Cloudflare R2** on `s1`.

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

```bash
wrangler r2 object put bharatspectral-cubes/metadata/flightlines_manifest.geojson --file outputs/r2_staging/metadata/flightlines_manifest.geojson

for zone in vidarbha_wardha_cotton punjab_ludhiana_residue gujarat_anand_canopy godavari_delta_wetland; do
  wrangler r2 object put "bharatspectral-cubes/flightlines/${zone}.bip.u16" --file "outputs/r2_staging/flightlines/${zone}.bip.u16"
  wrangler r2 object put "bharatspectral-cubes/flightlines/${zone}.meta.json" --file "outputs/r2_staging/flightlines/${zone}.meta.json"
  for mode in rgb cir ndre ndti; do
    wrangler r2 object put "bharatspectral-cubes/overlays/${zone}/${mode}.png" --file "outputs/r2_staging/overlays/${zone}/${mode}.png"
  done
done
```
