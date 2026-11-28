# Path A Remediation & `s1` Verification Plan

**Scope:** Fixes required to bring **Path A (Real-Data Deterministic WebGIS Platform)** from scaffolding (~45–55%) to production readiness, plus immediate verification on `s1` (`aarch64` Linux) of tests/builds blocked on Termux Android.

---

## Phase 1: Baseline `s1` Environment Verification *(Executed 2026-11-29)*

Verified on `s1` (`alarm@100.70.211.104`, `aarch64` Raspberry Pi 5, `156 GB` free disk) against commit `c9addcb`:

1. **Python Test Suites (`s1` `.venv`, Python 3.14.5):**
   - `pytest tests/test_spectroscopy_engine.py tests/test_ingestion_pipeline.py -v`: **33 passed, 1 failed** (`1.79s`).
   - **Failure to fix:** `test_single_pixel_latency_benchmark` measured **`5.73 ms/pixel`** on Pi 5 vs **`< 5.0 ms`** assertion (optimize per-pixel Python loops/masking in `compute_continuum_diagnostics` & `pipeline.py`).
2. **Cloudflare Worker Suite (`platform/worker` on `s1`):**
   - `npm ci` + `npm run build` (`tsc --noEmit`): **Passed**.
   - `npm test` (`vitest run`): **16/16 passed** (`113 ms`).
   - `wrangler deploy --dry-run` (requires Node `>= 22`; `s1` has `v22.23.2` in `~/.n/n/versions/node/22.23.2/bin` while default PATH is `v20.20.2`): **Total Upload `4867.05 KiB` (`1162.55 KiB` gzip)** (`4.8M` `index.js`).
3. **Frontend Build (`platform/frontend` on `s1`):**
   - `npm ci` + `npm run build` (`tsc && vite build`): **Built cleanly in `9.55s`** into `platform/frontend/dist/`.

---

## Phase 2: Data Ingestion & R2 Packaging Fixes (`src/data_ingestion/`)

### 2.1 `src/data_ingestion/download_datasets.py`
* **Earthdata Auth & Redirect Hardening:**
  * Call `super().rebuild_auth()` inside `EarthdataSession.rebuild_auth()`, restrict `AUTH_HOSTS` strictly to `urs.earthdata.nasa.gov` and `data.ornldaac.earthdata.nasa.gov`, and handle URS OAuth `401 Basic` fallback cleanly alongside Bearer tokens.
* **Resumable Download & Integrity Safety:**
  * Validate `Content-Range` start byte on HTTP `206` before appending (`ab`).
  * Verify `downloaded == total_len` before closing stream; never promote HTTP `416` or truncated streams without running `_verify_sha256()`.
  * Verify SHA-256 on `.part` **before** `os.replace(part_path, dest_path)` so corrupted multi-GB files don't overwrite targets.
  * Retry `_fetch_sha256_hex()` and wrap 5–18 GB downloads with `HTTPAdapter(max_retries=...)` + backoff instead of silently disabling checksum verification.
  * Fix negative transfer speed log when server returns `200` on resume.
* **CMR Pagination & Phenology-Aware Selection:**
  * Paginate CMR using `CMR-Search-After` and support seasonal/crop-stage filtering or explicit granule selection (avoiding blindly picking `2018-04-03` summer fallow for Vidarbha or `2016-02-17` green Rabi wheat for Punjab stubble).

### 2.2 `src/data_ingestion/preprocess_cubes.py`
* **ENVI `.hdr` & Georeferencing Fixes:**
  * Strip inline `;` comments and trailing comments after `}`, validate `len(wavelengths) == bands`, honor `wavelength units`, parse `rotation = <deg>` with spaces, handle omitted `datum` vs `units=Meters`, and handle negative `pixel_size_y`.
  * Verify `rotation_deg` sign against a real downloaded NASA ORNL AVIRIS-NG `.hdr` file.
  * Apply `hdr["bbl"]` (Bad Bands List) alongside AAM windows (`1350–1450 nm`, `1800–1950 nm`), and flag partial-band nodata rather than checking only `bands // 4`.
* **Raspberry Pi 5 (`s1`) Low-RAM Cropping & Valid Center Selection:**
  * Replace full-cube single-band read in `find_best_valid_crop()` (which thrashes 18 GB page cache on BIP files) with strided row-chunk scanning + 2D integral image scoring.
  * Raise an explicit error if no crop meets `valid_frac` threshold instead of silently returning `(0, crop_r, 0, crop_c)`.
  * Compute `corners_lonlat` from outer pixel edges `(r0, c0)` to `(r1, c1)` and select `center` as the closest **valid (non-nodata)** pixel to crop midpoint so initial map loads never hit `422`.

### 2.3 `src/data_ingestion/prepare_r2_tiles.py` & `docs/s1_real_data_runbook.md`
* Fix `extract_scene_endmembers_vca()` wavelength alignment check (`np.allclose` instead of `len(r_arr) != len(wls)`).
* Use linear interpolation (`get_reflectance_at`) instead of nearest-band `argmin` for `ndre.png` / `ndti.png`.
* Pair `.hdr`/`.bin` files by stem, emit RFC 7946 CCW polygon rings, and hardlink/stage `.bip.u16` cubes without duplicating 3.4 GB on disk.
* Update `docs/s1_real_data_runbook.md`: add `--remote` for Wrangler v4 small-object uploads, add `rclone` / `boto3` S3 multipart commands for `>300 MB` `.bip.u16` cubes, and include `metadata/endmembers_india.json` + VCA library uploads.

---

## Phase 3: GIS Engine & Cloudflare Worker Fixes (`src/gis_spectroscopy/`, `platform/worker/`)

### 3.1 FCLS Convergence, Parity & Endmember Generalization
* **Exact/Accelerated Worker FCLS (`platform/worker/src/spectroscopy/unmixing.ts`):**
  * Replace 100-iteration plain PGD (`1 / trace(M)`) with Lawson-Hanson Active-Set NNLS (exact for `p <= 16`) or 300+ iteration FISTA using power-iteration $\lambda_{\max}(M)$ + early-stop tolerance (`1e-6`) to eliminate the **15.9–24.8 pp drift** observed on $\kappa = 6,672$ Indian endmembers.
* **Real Endmember Calibration & Flexible Schema:**
  * Replace synthetic curves in `endmembers_india.json` with real AVIRIS-NG VCA / USGS / ECOSTRESS spectra and add a photometric shade/albedo strategy (preventing shadowed vegetation from collapsing into `standing_water`).
  * Support scene-specific `.vca_endmembers.json` or calibrated regional libraries instead of zeroing out whenever keys differ from the 5 hardcoded synthetic IDs.

### 3.2 Spectroscopy Edge-Case Parity
* Preserve raw `NaN`/out-of-range band masks **before** clamping reflectance in `src/gis_spectroscopy/pipeline.py` and `platform/worker/src/index.ts`.
* Optimize `compute_continuum_diagnostics` / `pipeline.py` per-pixel band-masking (cache/vectorize mask lookup instead of per-pixel Python comprehension) to bring Pi 5 (`s1`) single-pixel latency back under `< 5.0 ms` (currently `5.73 ms/pixel`).
* Align convex hull floor (`1e-4` vs `0.001`), clamp hull endpoints instead of extrapolating outside hull vertices in `continuum.ts`, compute diagnostics before rounding, and clip `chl_auc` integration bounds strictly to `[650, 700]` nm.
* Add spectral smoothing/guard for real 5 nm red-edge derivatives, clamp `WBI` and apply noise-floor denominators on `NDRE`/`PRI`/`NDTI`, align `isIdenticalGrid` full-array check, align SAM angle rounding (4 decimals before sort), and align 1D vs 3D `local` continuum mode.

### 3.3 Worker Storage, Validation & Streaming (`r2_cube_reader.ts`, `index.ts`, `copilot.ts`)
* Fix `cache` logic: add TTL/ETag invalidation to `getBinaryCubeMeta()`, enable safe in-memory caching for R2 manifest/endmembers in production, and remove the 4.73 MB static seed JSON bundle imports from production Worker builds.
* Support `Geographic Lat/Lon` `map_info` in `latlonToCropPixel()`; validate `Number.isFinite(lat/lon)` and cube dimensions (eliminating HTTP 500 on `?lat=abc`).
* Validate `POST /api/copilot/chat` payloads (`400` on invalid input, no raw error stack leaks), wrap fallback SSE `TransformStream` in `ctx.waitUntil()`, and include complete CORS headers.
* Restrict `/api/overlay/` to `GET`/`HEAD`, decode/validate path params, and stream `obj.body` directly with `ETag` instead of buffering via `arrayBuffer()`.

---

## Phase 4: Frontend WebGIS Fixes (`platform/frontend/`)

### 4.1 `MapCanvas.tsx` Lifecycle & Rendering
* Replace `map.isStyleLoaded()` / `map.once("load")` deadlock with a `styleReadyRef` set inside `map.on("load")`.
* Add `"glyphs"` URL to `DARK_STYLE` so `flightlines-label` renders without throwing `"glyphsUrl is not set"`.
* Separate `bandMode` (`updateImage` with `"raster-fade-duration": 0`) from `opacity` (`setPaintProperty("raster-opacity", ...)` only).
* Add `manifest` to the `flyTo` `useEffect` dependencies so the initial default corridor centers properly.
* Replace axis-aligned `bbox` click hit-testing with `queryRenderedFeatures` / rotated-polygon containment, eliminate the double `/api/spectrum` fetch race when switching corridors via map click, and avoid firing `/api/spectrum` on empty-map clicks.
* Add `map.on("error")` handling and restore visible solid-fill fallback when an overlay PNG returns `404` (avoiding MapLibre's stale texture retention).

### 4.2 `App.tsx`, `chart_utils.ts` & UI Polish
* Add `AbortController` + stale `payload` clearing on corridor change and `422` errors; surface `/api/flightlines` load errors in UI; ignore `1–4` hotkeys when focus is inside `<input>`/`<textarea>`.
* Update `chart_utils.ts` + `SpectralCurveDock.tsx`: exclude `maskedWindows` from `maxY` auto-scaling, split canvas polylines/fills across atmospheric H₂O gaps (`1350–1450`, `1800–1950`), display `"MASKED"` on scrubber hover inside gaps, de-collide `680`/`705` badges, and add `ResizeObserver`.
* Bind sensor band counts, wavelength ranges, and LLM model labels dynamically from `payload`; make `TelemetryHUD` rounded percentages sum to `100%`; bundle `maplibre-gl.css`; align `vite preview` / `_redirects`.

---

## Phase 5: Real-Data Execution & End-to-End Acceptance
1. Download the 4 real AVIRIS-NG India flightlines onto `s1` via Earthdata Login.
2. Run preprocessing + R2 staging (`prepare_r2_tiles.py`) and inspect real extracted pixels/overlays.
3. Upload `.bip.u16`, `.meta.json`, manifests, real endmembers, and overlays to R2 (`bharatspectral-cubes`).
4. Rebuild `platform/frontend/dist/`, deploy Worker + Pages, and verify real pixel queries across all 4 zones end-to-end.
