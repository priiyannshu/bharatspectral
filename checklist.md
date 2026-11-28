# BharatSpectral — Master Project Checklist & Readiness Inventory

**Project Scope:** Dual-Pillar Hyperspectral Earth Observation Platform (Path A: Deterministic Real-Data WebGIS DPI; Path B: Physics-Informed `BharatSpectral-MAE` Foundation Model & Benchmarks).  
**Last Updated:** 2026-11-29  
**Legend:**  
* `[x]` = Built & verified (verification method noted inline)  
* `[ ]` = Incomplete, unverified in target environment, or broken by audit findings (category tagged inline)

---

## Executive Summary for Project Management

| Pillar / Category | Overall Status | Built & Verified Scope | Remaining Work Owner Category |
|---|---|---|---|
| **1. Geospatial Boundaries & Seed Artifacts** | **Done (Synthetic Baseline)** | India/state GeoJSONs, synthetic 4-zone JSON cubes, synthetic endmembers | **Path A (Data Replacement)** for real libraries & manifests |
| **2. Deterministic GIS Spectroscopy Engine (Python)** | **~65% Ready (Path A)** | Core indices, hull continuum removal, FCLS, SAM, VCA, 1D/cube pipeline | **Path A (Hardening)** for pre-clamp NaN/BBL & FCLS/AUC fixes |
| **3. Data Ingestion & R2 Packaging Pipeline** | **~45% Ready (Path A)** | CMR searcher, ENVI `memmap` cropper, `uint16` BIP & RGBA PNG stager | **Path A (Fixes + Execution on `s1`)** — 0 real cubes downloaded yet |
| **4. Cloudflare Worker Edge API** | **~55% Ready (Path A)** | Edge router, TS spectroscopy port, `Range` BIP reader, SSE Copilot | **Path A (Remediation + `s1`/R2 Tests)** — FCLS drift & caching bugs |
| **5. WebGIS Frontend Workstation** | **~50% Ready (Path A)** | Full-screen MapLibre UI, docks, 425-band canvas, HUD, Copilot drawer | **Path A (Remediation + Build)** — MapLibre lifecycle & H₂O chart bugs |
| **6. Cloud Storage & Live Production Ops** | **~20% Ready (Path A)** | `wrangler.jsonc` configs, legacy static deployment setup | **Path A (R2 Upload + Deploy)** — `rclone`/S3 upload + live Pages/Worker |
| **7. AI Foundation Model (`BharatSpectral-MAE`) & Benchmarks** | **~10% Ready (Path B)** | Structural baseline skeletons, Slurm script template, static output tables | **Path B (Research / ML)** — Model code, real training, ONNX edge inference |

---

## Category 1: Geospatial Vector Assets & Seed Data
*What is built:* Static boundary layers and synthetic reference datasets used for offline testing and UI prototyping.

- [x] National and state administrative boundaries (`data/geo/india.geojson`, `data/geo/states.geojson`) and lightweight frontend copies (`platform/frontend/public/geo/*.geojson`). *(Verified: present on disk, ~106 KB & ~280 KB)*
- [x] Synthetic 4-zone seed generator (`platform/data_seed/generate_seed_granules.py`) producing 4 × 400-pixel analytical cubes (`vidarbha_wardha_cotton`, `punjab_ludhiana_residue`, `gujarat_anand_canopy`, `godavari_delta_wetland`) and manifests. *(Verified: executed & consumed by Worker tests)*
- [ ] **[Path A — Data Replacement]** Replace synthetic analytical curves in `data/processed/spectral_libraries/endmembers_india.json` and `platform/data_seed/endmembers_india.json` with real measured Indian/USGS/ECOSTRESS or VCA-extracted AVIRIS-NG spectra.

---

## Category 2: Deterministic GIS Spectroscopy Engine (`src/gis_spectroscopy/`)
*What is built:* Reference Python algorithms for physical radiative-transfer diagnostics across 1D spectra and 3D cubes.

- [x] Wavelength interpolation, cross-sensor resampling, and AAM window definitions (`src/gis_spectroscopy/wavelength_utils.py`). *(Verified: `tests/test_spectroscopy_engine.py` authoring + `pipeline.py` benchmark run)*
- [x] Narrowband hyperspectral indices (`NDRE`, `PRI`, `WBI`, `NDTI`, `MTCI`, `NDVI`, `CAI`) with `INDEX_REGISTRY` (`src/gis_spectroscopy/indices.py`). *(Verified: `pipeline.py` run; full pytest run pending on `s1`)*
- [x] Upper convex hull continuum removal, local shoulder depths, 650–700 nm AUC, and red-edge inflection (`src/gis_spectroscopy/continuum_removal.py`). *(Verified: `unittest` `test_continuum_removal_ignores_atmospheric_spikes` passed in Termux)*
- [x] FCLS unmixing (Simplex projection, FISTA PGD, SciPy SLSQP & augmented NNLS) and batch 3D cube unmixing (`src/gis_spectroscopy/linear_unmixing.py`). *(Verified: `pipeline.py` benchmark run)*
- [x] Spectral Angle Mapper (`sam_classifier.py`), Vertex Component Analysis (`endmember_vca.py`), and unified `HyperspectralDiagnosticEngine` (`pipeline.py`, `11.24 ms/pixel` measured on Termux ARM CPU).
- [ ] **[Path A — Engine Fix]** Run full `pytest tests/test_spectroscopy_engine.py` on `s1` (`pytest` missing on Termux).
- [ ] **[Path A — Engine Fix]** Fix pre-clamping in `pipeline.py` (`clamp_reflectance` before continuum removal masks NaN/`>1.0` anomalies), fix `chl_auc` `[650, 700]` nm boundary clipping, align 1D vs 3D `local` continuum mode, bound `WBI` / dark-pixel index denominators, and add real-5 nm red-edge derivative smoothing.
- [ ] **[Path A — Engine Fix]** Remove hardcoded 5-key abundance schema (`compute_standard_subpixel_abundances`) and add photometric shade/scene-VCA endmember support.
- [ ] **[Path A — Engine Fix]** Add georeferenced GeoTIFF/COG writing (`rasterio`/CRS) to `analyze_cube()` (currently un-georeferenced `tifffile` only).

---

## Category 3: Real-Data Ingestion & R2 Packaging (`src/data_ingestion/`)
*What is built:* Automated NASA CMR discovery, pure-NumPy ENVI `memmap` preprocessing, and Cloudflare R2 binary/PNG staging scripts.

- [x] NASA CMR granule discovery (`C2659129205-ORNL_CLOUD`) across all 4 curated Indian zones (`src/data_ingestion/download_datasets.py`). *(Verified: live CMR `--dry-run` confirmed 4 real AVIRIS-NG L2 granules totaling 42.35 GB)*
- [x] Pure-NumPy ENVI `.hdr`/`.bin` `memmap` reader, pure-Python UTM → WGS-84 converter, crop selector, and quantized `uint16` BIP exporter (`src/data_ingestion/preprocess_cubes.py`). *(Verified: `tests/test_ingestion_pipeline.py` 3/3 passed on synthetic BIL cube & Anand UTM test)*
- [x] R2 staging packager generating `.bip.u16`, `.meta.json`, transparent RGBA overlays (`rgb.png`, `cir.png`, `ndre.png`, `ndti.png`), VCA endmember JSONs, and `flightlines_manifest.geojson` (`src/data_ingestion/prepare_r2_tiles.py`), plus `docs/s1_real_data_runbook.md`. *(Verified: `tests/test_ingestion_pipeline.py`)*
- [ ] **[Path A — Ingestion Fix]** Harden `download_datasets.py`: fix URS OAuth Bearer/Basic redirect auth, validate `Content-Range` + `downloaded == total_len`, run SHA-256 *before* `os.replace()` (and on `416`), add network retries, CMR pagination, and seasonal/phenology-aware granule selection (replacing `2018-04-03` Vidarbha summer / `2016-02-17` Punjab green wheat defaults).
- [ ] **[Path A — Ingestion Fix]** Harden `preprocess_cubes.py` & `prepare_r2_tiles.py`: strip inline `;` `.hdr` comments, enforce `hdr["bbl"]` bad-band masking, replace 18 GB page-cache thrashing crop scan with strided/integral-image scoring, fail loudly on all-nodata crops, select a valid non-nodata `center` pixel, fix `corners_lonlat` outer bounds + CCW winding, fix `prepare_r2_tiles.py` wavelength comparison (`np.allclose` vs `len()`), and pair `.hdr`/`.bin` by stem.
- [ ] **[Path A — Data Execution (`s1`)]** Configure NASA Earthdata credentials (`~/.netrc` / token + ORNL DAAC app approval) on `s1`, download all 4 real AVIRIS-NG flightlines, and execute `prepare_r2_tiles.py` against real `.bin` granules.
- [ ] **[Path A — Future Expansion]** Add NASA EMIT L2A (`.nc`, 285 bands) ingestion & multi-zoom XYZ/COG tile pyramids for full 30+ km corridors (beyond `1024×1024` crops).

---

## Category 4: Serverless Cloudflare Worker (`platform/worker/`)
*What is built:* Edge HTTP API router, TypeScript deterministic spectroscopy math port, O(1) R2 `Range` reader, `/api/overlay` PNG endpoint, and SSE Specialist Copilot.

- [x] Worker TypeScript API router (`/api/health`, `/api/flightlines`, `/api/spectrum`, `/api/overlay/:id/:mode.png`, `/api/copilot/chat`) in `platform/worker/src/index.ts`. *(Verified: `tsc --noEmit` exits `0`)*
- [x] TypeScript spectroscopy port (`masking.ts`, `indices.ts`, `continuum.ts` with AAM hull filtering, `unmixing.ts`, `sam.ts`) and SSE Copilot (`ai/copilot.ts`). *(Verified: `tsc --noEmit` exits `0`; Vitest suite contains 16 tests)*
- [x] O(1) R2 HTTP `Range` binary cube reader (`latlonToUtm`, `latlonToCropPixel`, `resolvePixelSpectrum`, `getOverlayPng`) in `platform/worker/src/storage/r2_cube_reader.ts`. *(Verified: `tsc --noEmit` exits `0`)*
- [ ] **[Path A — Verification (`s1`)]** Run `vitest` test suite (`platform/worker/test/spectroscopy.test.ts`) and `wrangler deploy --dry-run` on `s1` (blocked in Termux due to `x86_64` Rollup/esbuild binaries).
- [ ] **[Path A — Worker Critical Fix]** Fix TypeScript `solveFCLS` convergence failure (100-iter plain PGD diverges by up to **15.9–24.8 pp** on $\kappa = 6,672$ endmembers) by switching to Lawson-Hanson NNLS or 300+ iter FISTA with $\lambda_{\max}$ + convergence tolerance, and align continuum/SAM/index thresholds with Python.
- [ ] **[Path A — Worker Fix]** Fix `r2_cube_reader.ts` caching logic (add TTL/ETag to `getBinaryCubeMeta`, stop bypassing manifest/endmember cache in production), remove 4.73 MB static seed JSON bundle imports, support non-UTM `map_info`, and consume real VCA/regional endmembers.
- [ ] **[Path A — Worker Security/Reliability Fix]** Validate finite `lat`/`lon` query params (eliminating HTTP 500 on `?lat=abc`), validate `POST /api/copilot/chat` payloads (`400` vs `500`), restrict `/api/overlay/` to `GET`/`HEAD` and stream `obj.body` directly with `ETag`, and wrap fallback SSE stream in `ctx.waitUntil()`.

---

## Category 5: Frontend WebGIS Workstation (`platform/frontend/`)
*What is built:* React + Tailwind + MapLibre GL single-page workstation with dual basemaps, corridor selector, band-mode controls, 425-band interactive canvas, Telemetry HUD, and on-demand Copilot drawer.

- [x] Full-viewport MapLibre layout, floating glassmorphism docks (`FlightlineDock`, `SpectralCurveDock`, `TelemetryHUD`, `CopilotDrawer`, `BasemapToggle`), and `ImageSource` raster overlay wiring. *(Verified: `tsc --noEmit` exits `0`)*
- [x] Configurable `API_BASE` (`VITE_API_BASE` / Vite dev proxy) and `getOverlayImageUrl()` (`platform/frontend/src/lib/api.ts`), plus visible error badge on `422` nodata clicks (`App.tsx`). *(Verified: `tsc --noEmit` exits `0`)*
- [ ] **[Path A — Verification (`s1`)]** Run clean `npm ci && npm run build` (`vite build`) on `s1` — `platform/frontend/dist/` is currently stale from Oct 31 and lacks all Nov 29 Path A changes.
- [ ] **[Path A — Frontend Critical Fix (`MapCanvas.tsx`)]** Replace `map.isStyleLoaded()`/`map.once("load")` deadlock with `styleReadyRef`, add `"glyphs"` to `DARK_STYLE` for labels, separate `opacity` slider from `bandMode` `updateImage()` + add `"raster-fade-duration": 0`, add `manifest` to initial `flyTo` dependencies, replace `bbox` click test with rotated polygon containment, fix double `/api/spectrum` fetch race, and handle `404` overlay fallbacks cleanly.
- [ ] **[Path A — Frontend Fix (`App.tsx`, `chart_utils.ts`, UI)]** Add `AbortController` + clear stale `payload` on corridor switch/`422`, ignore `1–4` hotkeys inside text inputs, exclude `maskedWindows` from `chart_utils.ts` `maxY` scaling and break curve strokes across H₂O windows (`1350–1450`, `1800–1950`), de-collide `680`/`705` pin badges, add canvas `ResizeObserver`, and bind band count/wavelength/LLM labels dynamically.

---

## Category 6: Cloud Infrastructure & Deployment (Cloudflare R2, Workers, Pages)
*What is built:* Cloudflare project bindings (`platform/worker/wrangler.jsonc`, `platform/frontend/wrangler.jsonc`) and initial deployment routes.

- [x] Cloudflare bindings configured for R2 bucket `bharatspectral-cubes` and Workers AI (`platform/worker/wrangler.jsonc`) and Cloudflare Pages (`platform/frontend/wrangler.jsonc`). *(Verified: config inspection)*
- [ ] **[Path A — Cloud Ops]** Upload staged real `.bip.u16` cubes (~3.4 GB) to R2 via `rclone` or S3 multipart (`boto3`/`aws`), and upload `.meta.json`, `flightlines_manifest.geojson`, `endmembers_india.json`, and `overlays/*.png` via `wrangler r2 object put --remote`.
- [ ] **[Path A — Cloud Ops]** Deploy updated Worker (`npx wrangler deploy`) and rebuilt Pages `dist/` (`npx wrangler pages deploy dist --project-name bharatspectral`), and verify live end-to-end clicking, streaming Copilot, and R2 Range latency.

---

## Category 7: Research Pillar — `BharatSpectral-MAE` & Empirical Benchmarks *(Path B)*
*What is built:* Documentation, architectural specs (`SSPE`, `RNRL`, `SHT`, `AAM`, `ECSA`, `Ph-LoRA`, `FASU`), structural PyTorch model files, and baseline tables/figures.

- [x] Formal project documentation (`docs/VISION.md`, `docs/red_team_validation.md`, `docs/phased_trajectory.md`), 7-chapter theory primers + PDFs (`narratives/`), and AIRAWAT Slurm template (`scripts/airawat_slurm_spectral_mae.sh`).
- [x] Baseline PyTorch/sklearn model class definitions (`src/baselines/classical_ml.py`, `hybrid_sn.py`, `cnn3d.py`, `spectral_transformer.py`, `spectral_gpt.py`, `ss_mae.py`, `hypersigma.py`) and metric helpers (`src/evaluation/metrics.py`). *(Verified: structural Python files on disk)*
- [ ] **[Path B — Neural Model]** Implement `BharatSpectral-MAE` architecture with all 7 named innovations (`SSPE`, `RNRL`, `SHT`, `AAM`, `ECSA`, `Ph-LoRA`, `FASU`) and missing `scripts/train_spectral_mae.py`.
- [ ] **[Path B — Real Benchmarks]** Acquire Indian Pines & `BharatHSI-Bench` real patches (`data/processed/patches/` currently empty), implement real training & cross-domain zero-shot evaluation loops (replacing hardcoded static benchmark tables in `src/baselines/download_sota_models.py` and `outputs/tables/`).
- [ ] **[Path B — Edge Inference]** Pre-train on AIRAWAT DGX A100, distill to `<15 MB` ONNX student model (`outputs/checkpoints/` currently empty), and integrate ONNX Runtime Web inference into the Cloudflare Worker / browser.
