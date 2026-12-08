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
| **1. Geospatial Boundaries & Seed Artifacts** | **Done (Real + Seed Baseline)** | India/state GeoJSONs, real AVIRIS-NG `endmembers_india.json` + synthetic test seed | **Complete** (`platform/data_seed/` kept for offline unit tests) |
| **2. Deterministic GIS Spectroscopy Engine (Python)** | **Done (Path A)** | **43/43** `pytest` specs pass on `s1` (`1.66 ms/px` Pi 5, GeoTIFF, shade/VCA, COG builder) | **Complete** |
| **3. Data Ingestion & R2 Packaging Pipeline** | **Done (Path A)** | 4 real AVIRIS-NG corridors + 2 clear-sky NASA EMIT L2A (285-band) corridors + 24 full-corridor EPSG:3857 COGs staged | **Complete** (`vidarbha_wardha_emit` / `godavari_delta_emit` optional future expansion) |
| **4. Cloudflare Worker Edge API** | **Done (Path A)** | **21/21** Vitest + `tsc` + `wrangler deploy` (`104.10 KiB` / `27.16 KiB` gzip; COG XYZ decoder + Copilot fixes) | **Complete** |
| **5. WebGIS Frontend Workstation** | **Done (Path A)** | MapLibre COG XYZ tile pyramid + corridor extents, H₂O curve breaks, `Shade%` grounding, `vite build` | **Complete** |
| **6. Cloud Storage & Live Production Ops** | **Done (Path A)** | 68 artifacts (`~2.93 GiB`) in R2 incl. 24 `.cog.tif` & 6 `.bip.u16`; Worker & Pages deployed & live E2E verified | **Complete** |
| **7. AI Foundation Model (`BharatSpectral-MAE`) & Benchmarks** | **~55% Ready (Path B Prototype Scaffolded)** | All 7 innovations + `EdgeStudentUnmixer`, `BharatHSI-Bench-Mini` loaders, resumable 4h AIRAWAT trainer/notebook, Pi 5 profile & cost BOM (`5/5` tests pass on `s1`) | **Path B (Execution on `s1` + AIRAWAT 4h GPU)** — Build real patches, run GPU training/ablations, export real ONNX & drop into WebGIS |

---

## Category 1: Geospatial Vector Assets & Seed Data
*What is built:* Static boundary layers and synthetic reference datasets used for offline testing and UI prototyping.

- [x] National and state administrative boundaries (`data/geo/india.geojson`, `data/geo/states.geojson`) and lightweight frontend copies (`platform/frontend/public/geo/*.geojson`). *(Verified: present on disk, ~106 KB & ~280 KB)*
- [x] Synthetic 4-zone seed generator (`platform/data_seed/generate_seed_granules.py`) producing 4 × 400-pixel analytical cubes (`vidarbha_wardha_cotton`, `punjab_ludhiana_residue`, `gujarat_anand_canopy`, `godavari_delta_wetland`) and manifests. *(Verified: executed & consumed by Worker tests)*
- [x] **[Path A — Data Replacement]** Replace synthetic analytical curves in `data/processed/spectral_libraries/endmembers_india.json` (and R2 `metadata/endmembers_india.json`) with real VCA-extracted AVIRIS-NG India spectra across Gujarat, Vidarbha, Punjab, and Godavari (`platform/data_seed/` retained as offline unit-test fixture). *(Verified: `42/42` `pytest` + live R2/Worker)*

---

## Category 2: Deterministic GIS Spectroscopy Engine (`src/gis_spectroscopy/`)
*What is built:* Reference Python algorithms for physical radiative-transfer diagnostics across 1D spectra and 3D cubes.

- [x] Wavelength interpolation, cross-sensor resampling, and AAM window definitions (`src/gis_spectroscopy/wavelength_utils.py`). *(Verified: `tests/test_spectroscopy_engine.py` passed 5/5 on `s1`)*
- [x] Narrowband hyperspectral indices (`NDRE`, `PRI`, `WBI`, `NDTI`, `MTCI`, `NDVI`, `CAI`) with `INDEX_REGISTRY` (`src/gis_spectroscopy/indices.py`). *(Verified: `tests/test_spectroscopy_engine.py` passed 3/3 on `s1`)*
- [x] Upper convex hull continuum removal, local shoulder depths, 650–700 nm AUC, and red-edge inflection (`src/gis_spectroscopy/continuum_removal.py`). *(Verified: 4/4 `TestContinuumRemoval` + `test_continuum_removal_ignores_atmospheric_spikes` passed on `s1`)*
- [x] FCLS unmixing (Simplex projection, FISTA PGD, SciPy SLSQP & augmented NNLS) and batch 3D cube unmixing (`src/gis_spectroscopy/linear_unmixing.py`). *(Verified: 5/5 `TestLinearSpectralUnmixing` passed on `s1`)*
- [x] Spectral Angle Mapper (`sam_classifier.py`), Vertex Component Analysis (`endmember_vca.py`), and unified `HyperspectralDiagnosticEngine` (`pipeline.py`: 6/7 engine tests passed on `s1`; `11.24 ms/pixel` Termux, `5.73 ms/pixel` Pi 5).
- [x] **[Path A — Engine Perf Fix]** Fix `test_single_pixel_latency_benchmark` failure on `s1` (`1.66 ms/pixel` vs `< 5.0 ms` threshold) by caching/vectorizing AAM masking & Gram matrices via `_GridPlan` inside `pipeline.py`. *(Verified: `pytest` on `s1`)*
- [x] **[Path A — Engine Fix]** Fix pre-clamping in `pipeline.py`, clip `chl_auc` strictly to `[650, 700]` nm, align 1D vs 3D `local` continuum mode, bound `WBI` / dark-pixel index & continuum noise-floor denominators (`5e-3`), and add 5-point triangular red-edge derivative smoothing. *(Verified: `pytest` on `s1`)*
- [x] **[Path A — Engine Fix]** Remove hardcoded 5-key abundance schema (`compute_standard_subpixel_abundances` + `SubpixelAbundances`) and add photometric shade/scene-VCA endmember support. *(Verified: `test_photometric_shade_and_dynamic_vca_schema`)*
- [x] **[Path A — Engine Fix]** Add georeferenced GeoTIFF/COG writing (`rasterio`/CRS + `tifffile` GeoTIFF tags) to `analyze_cube()`. *(Verified: `test_cube_analysis_and_tiff_export`)*

---

## Category 3: Real-Data Ingestion & R2 Packaging (`src/data_ingestion/`)
*What is built:* Automated NASA CMR discovery, pure-NumPy ENVI `memmap` preprocessing, and Cloudflare R2 binary/PNG staging scripts.

- [x] NASA CMR granule discovery (`C2659129205-ORNL_CLOUD`) across all 4 curated Indian zones (`src/data_ingestion/download_datasets.py`). *(Verified: live CMR `--dry-run` confirmed 4 real AVIRIS-NG L2 granules totaling 42.35 GB)*
- [x] Pure-NumPy ENVI `.hdr`/`.bin` `memmap` reader, pure-Python UTM → WGS-84 converter, crop selector, and quantized `uint16` BIP exporter (`src/data_ingestion/preprocess_cubes.py`). *(Verified: `tests/test_ingestion_pipeline.py` 3/3 passed on synthetic BIL cube & Anand UTM test)*
- [x] R2 staging packager generating `.bip.u16`, `.meta.json`, transparent RGBA overlays (`rgb.png`, `cir.png`, `ndre.png`, `ndti.png`), VCA endmember JSONs, and `flightlines_manifest.geojson` (`src/data_ingestion/prepare_r2_tiles.py`), plus `docs/s1_real_data_runbook.md`. *(Verified: `tests/test_ingestion_pipeline.py`)*
- [x] **[Path A — Ingestion Fix]** Harden `download_datasets.py`: fix URS OAuth Bearer/Basic redirect auth, validate `Content-Range` + `downloaded == total_len`, run SHA-256 *before* `os.replace()` (and on `416`), add network retries, CMR pagination, phenology-aware granule selection, and coastal land-intersecting `godavari_delta_wetland` bbox. *(Verified: `test_ingestion_pipeline.py` + 4 live downloads)*
- [x] **[Path A — Ingestion Fix]** Harden `preprocess_cubes.py` & `prepare_r2_tiles.py`: strip inline `;` `.hdr` comments, enforce `hdr["bbl"]` bad-band masking, strided/integral-image crop scoring, fail loudly on all-nodata crops, select valid non-nodata `center` pixel, outer-edge `corners_lonlat` + CCW winding, `np.allclose` grid check, outlier-filtered VCA (`< 0.85`), and stem `.hdr`/`.bin` pairing. *(Verified: `7/7` ingestion tests)*
- [x] **[Path A — Data Execution (`s1`)]** Download all 4 real AVIRIS-NG flightlines on `s1` with SHA-256 verification and execute `prepare_r2_tiles.py` (`gujarat_anand_canopy`, `punjab_ludhiana_residue`, `vidarbha_wardha_cotton`, `godavari_delta_wetland`). *(Verified: 4 real `.bip.u16` cubes + 16 PNGs + diversified VCA + 16 full-corridor `z=10..15` COGs staged)*
- [x] **[Path A — Expansion (COG Pyramids & EMIT Pipeline)]** Implemented pure-NumPy EPSG:3857 DEFLATE COG pyramid builder (`src/data_ingestion/cog_builder.py`), integrated clear-sky NASA EMIT L2A (`.nc`, 285 bands) cropping/affine `geo_transform`/COG staging into `prepare_r2_tiles.py` & `emit_downloader.py`, and built/uploaded all 16 full-corridor AVIRIS-NG COGs to R2. *(Verified: `43/43` pytest, `tifffile` multi-IFD check, live EMIT CMR clear-sky search `0–12%` cloud; live EMIT `.nc` download on `s1` blocked solely on user Earthdata `~/.netrc`/`EARTHDATA_TOKEN`)*
- [x] **[Path A — Live EMIT Execution (`s1`)]** Persisted `EARTHDATA_TOKEN` in `~/.bashrc` on `s1`, downloaded clear-sky `gujarat_anand_emit` (`5%` cloud) and `punjab_ludhiana_emit` (`0%` cloud) `.nc` granules, staged `512×512×285` `.bip.u16` cubes + 8 `z=8..12` COGs + 8 overlays + VCA endmembers, and uploaded to R2 (`68` total artifacts, `~2.93 GiB`). *(Verified: live `/api/flightlines`, `/api/spectrum`, `/api/tiles`, and Workers AI E2E)*
- [x] **[Path A — Optional Location Scaling (`s1`)]** Expanded live NASA EMIT L2A coverage across 3 waves to **32 EMIT corridors** pan-India (2 initial + 6 Wave 1 + 12 Wave 2 + 12 Wave 3 including `delhi_nsut_west_emit` at NSUT West Campus, `jk_kashmir_emit`, `hp_spiti_kangra_emit`, `cg_raipur_emit`, `rajasthan_kota_emit`, `mh_nashik_emit`, `goa_konkan_emit`, `manipur_loktak_emit`, `meghalaya_shillong_emit`, `gujarat_saurashtra_emit`, `up_varanasi_emit`, `ap_anantapur_emit`), bringing the platform to **36 live pan-India corridors** (4 AVIRIS-NG + 32 NASA EMIT) occupying **9.173 GB (8.543 GiB)** of R2 free-tier storage (`AVIRIS-NG: 2.744 GB / 2.555 GiB`; `NASA EMIT: 6.429 GB / 5.987 GiB`; `Shared Metadata: 0.15 MB`). *(Verified: 36/36 live HTTP 200 across `/api/flightlines`, `/api/spectrum`, `/api/overlay`, and `/api/tiles`)*

---

## Category 4: Serverless Cloudflare Worker (`platform/worker/`)
*What is built:* Edge HTTP API router, TypeScript deterministic spectroscopy math port, O(1) R2 `Range` reader, `/api/overlay` PNG endpoint, and SSE Specialist Copilot.

- [x] Worker TypeScript API router (`/api/health`, `/api/flightlines`, `/api/spectrum`, `/api/overlay/:id/:mode.png`, `/api/copilot/chat`) in `platform/worker/src/index.ts`. *(Verified: `tsc --noEmit` + `vitest` on `s1`)*
- [x] TypeScript spectroscopy port (`masking.ts`, `indices.ts`, `continuum.ts` with AAM hull filtering, `unmixing.ts`, `sam.ts`) and SSE Copilot (`ai/copilot.ts`). *(Verified: **16/16 Vitest tests passed** in `113 ms` on `s1`)*
- [x] O(1) R2 HTTP `Range` binary cube reader (`latlonToUtm`, `latlonToCropPixel`, `resolvePixelSpectrum`, `getOverlayPng`) in `platform/worker/src/storage/r2_cube_reader.ts`. *(Verified: Vitest mocked R2 Range test + `wrangler deploy --dry-run` on `s1` using Node `v22.23.2` -> `4867.05 KiB` / `1162.55 KiB` gzip)*
- [x] **[Path A — Worker Critical Fix]** Replace 100-iter PGD with exact Active-Set Simplex QP (`p <= 20`) + FISTA fallback (`p > 20`) + photometric shade in `unmixing.ts`, and align continuum/SAM/index thresholds with Python. *(Verified: `19/19` Vitest)*
- [x] **[Path A — Worker Fix]** Add TTL/ETag caching in `r2_cube_reader.ts`, strip 4.73 MB static seed JSON bundle via `@seed-fallback` alias (`80.09 KiB` / `21.19 KiB` gzip upload), support non-UTM `map_info`, and consume real VCA/regional endmembers. *(Verified: `wrangler deploy --dry-run` & live R2)*
- [x] **[Path A — Worker Security/Reliability Fix]** Validate finite `lat`/`lon` query params (`400` vs `500`), validate `POST /api/copilot/chat` payloads, restrict `/api/overlay/` to `GET`/`HEAD` with `ETag` streaming, and wrap fallback SSE stream in `ctx.waitUntil()`. *(Verified: `21/21` Vitest)*
- [x] **[Path A — Worker COG XYZ, Endmember Merge & Copilot Fix]** Added pure-TS `cog_tile_reader.ts` HTTP `Range` DEFLATE COG decoder + `/api/tiles/:id/:mode/:z/:x/:y.png` PNG stream, merged scene VCA with regional `metadata/endmembers_india.json` buckets & `reference_curves` (`healthy`, `soil`, `residue`), raised Copilot `max_tokens` to `1024`, and added `shade_fraction`, `valid_bands_used`, top 3 SAM candidates, and physical scale anchors. *(Verified: `21/21` Vitest + live R2/Workers AI E2E)*

---

## Category 5: Frontend WebGIS Workstation (`platform/frontend/`)
*What is built:* React + Tailwind + MapLibre GL single-page workstation with dual basemaps, corridor selector, band-mode controls, 425-band interactive canvas, Telemetry HUD, and on-demand Copilot drawer.

- [x] Full-viewport MapLibre layout, floating glassmorphism docks (`FlightlineDock`, `SpectralCurveDock`, `TelemetryHUD`, `CopilotDrawer`, `BasemapToggle`), and `ImageSource` raster overlay wiring. *(Verified: `tsc --noEmit` exits `0`)*
- [x] Configurable `API_BASE` (`VITE_API_BASE` / Vite dev proxy) and `getOverlayImageUrl()` (`platform/frontend/src/lib/api.ts`), plus visible error badge on `422` nodata clicks (`App.tsx`). *(Verified: `tsc && vite build` passed in `9.55s` on `s1`, producing fresh `platform/frontend/dist/` on `s1`)*
- [x] **[Path A — Frontend Critical Fix (`MapCanvas.tsx`)]** Replace `map.isStyleLoaded()`/`map.once("load")` deadlock with `styleReadyRef`, add `"glyphs"` to `DARK_STYLE`, separate `opacity` from `bandMode` `updateImage()` + `"raster-fade-duration": 0`, add `manifest` to `flyTo` deps, use rotated polygon containment, fix double `/api/spectrum` fetch race, and handle `404` overlay fallbacks. *(Verified: `tsc && vite build`)*
- [x] **[Path A — Frontend Fix (`App.tsx`, `chart_utils.ts`, UI)]** Add `AbortController` + clear stale `payload` on corridor switch/`422`, ignore `1–4` hotkeys inside text inputs, exclude `maskedWindows` from `maxY` scaling and break curve strokes across H₂O windows (`1350–1450`, `1800–1950`), de-collide `680`/`705` pin badges, add `ResizeObserver`, and bind labels dynamically. *(Verified: `tsc && vite build`)*
- [x] **[Path A — Frontend COG XYZ & Copilot HUD]** Upgraded `MapCanvas.tsx` to render dynamic `/api/tiles/` COG XYZ raster pyramids with full-corridor dashed outlines (`corridor_corners_lonlat`) and automatic single-PNG fallback, and added `Shade%` to `CopilotDrawer.tsx`. *(Verified: `tsc && vite build` + live Pages bundle check)*

---

## Category 6: Cloud Infrastructure & Deployment (Cloudflare R2, Workers, Pages)
*What is built:* Cloudflare project bindings (`platform/worker/wrangler.jsonc`, `platform/frontend/wrangler.jsonc`) and initial deployment routes.

- [x] Cloudflare bindings configured for R2 bucket `bharatspectral-cubes` and Workers AI (`platform/worker/wrangler.jsonc`) and Cloudflare Pages (`platform/frontend/wrangler.jsonc`). *(Verified: config inspection)*
- [x] **[Path A — Cloud Ops]** Upload staged real `.bip.u16` cubes, `.meta.json`, `.vca_endmembers.json`, `flightlines_manifest.geojson`, `endmembers_india.json`, 16 `overlays/*.png`, and 16 full-corridor `cogs/*.cog.tif` (`46` artifacts, `~2.55 GiB` total) to R2 via pure-Python SigV4 uploader (`src/data_ingestion/upload_r2.py`). *(Verified: post-upload HEAD ETag/size checks)*
- [x] **[Path A — Cloud Ops]** Deploy updated Worker (`https://bharatspectral-worker.priyanshukh1201.workers.dev`) and rebuilt Pages `dist/` (`https://bharatspectral.pages.dev`), and verify live `/api/flightlines`, `/api/spectrum`, `/api/overlay`, `/api/tiles` COG XYZ PNGs, and zero-truncation `/api/copilot/chat` SSE across all 4 zones. *(Verified: live HTTP checks)*

---

## Category 7: Research Pillar — `BharatSpectral-MAE` & Empirical Benchmarks *(Path B Prototype)*
*What is built:* Complete modular Path B prototype implementation, multi-sensor `BharatHSI-Bench-Mini` loader, resumable 4-hour AIRAWAT training/ablation/ONNX pipeline, Pi 5 CPU hardware profile, and Dec 10 reimbursement projection.

- [x] Formal project documentation (`docs/VISION.md`, `docs/red_team_validation.md`, `docs/phased_trajectory.md`), 7-chapter theory primers + PDFs (`narratives/`), and AIRAWAT Slurm templates (`scripts/airawat_slurm_spectral_mae.sh`, `scripts/airawat_slurm_path_b_prototype.sh`).
- [x] Baseline PyTorch/sklearn model class definitions (`src/baselines/classical_ml.py`, `hybrid_sn.py`, `cnn3d.py`, `spectral_transformer.py`, `spectral_gpt.py`, `ss_mae.py`, `hypersigma.py`) and metric helpers (`src/evaluation/metrics.py`). *(Verified: structural Python files on disk)*
- [x] **[Path B — Neural Model & 7 Innovations]** Implemented `BharatSpectralMAE` (`nano`/`small`/`base`), `EdgeStudentUnmixer`, and all 7 innovations (`SHT`, `SSPE`, `AAM`, `ECSA`, `RNRL`, `Ph-LoRA`, `FASU`) in `src/bharatspectral_mae/` plus resumable trainer/ONNX exporter (`scripts/train_spectral_mae.py`) and AIRAWAT 4h notebook (`notebooks/04_airawat_path_b_prototype.ipynb`). *(Verified: `venv/bin/python -m pytest tests/test_bharatspectral_mae.py -v` 5/5 passed in 7.00s; `nbformat.validate` passed)*
- [x] **[Path B — Multi-Sensor Loader & Benchmark Runner]** Implemented `src/bharat_bench/` (`emit_downloader.py`, `indian_pines.py`, `patch_builder.py`, `dataset.py`) and `scripts/run_benchmarks_and_ablations.py`. *(Verified: live EMIT CMR `--dry-run` returned 5+5 granules; synthetic smoke + ONNX parity verified)*
- [x] **[Path B — Pi 5 Edge Profile & Reimbursement BOM]** Set up isolated `venv/` (`torch==2.15.0+cpu`, `onnxruntime`, `scikit-learn`, `netCDF4`, `matplotlib`) on `s1`, measured Pi 5 throughput (`19.39 samp/s` `small`, `111.15 samp/s` `nano`, `0.1286 MB` ONNX @ `0.0835 ms/px`), and generated `outputs/tables/path_b_reimbursement_projection.json` + `outputs/figures/path_b_scaling_and_cost.png`.
- [ ] **[Path B — Real Data Prep (`s1`)]** Once Path A finishes downloading/cropping all 4 AVIRIS-NG zones, run `src.bharat_bench.emit_downloader` (1–2 EMIT L2A crops), `src.bharat_bench.indian_pines`, and `src.bharat_bench.patch_builder` to populate `data/processed/patches/bharathsi_mini/`.
- [ ] **[Path B — AIRAWAT 4h GPU Execution]** Run `notebooks/04_airawat_path_b_prototype.ipynb` (or `scripts/airawat_slurm_path_b_prototype.sh`) on AIRAWAT to complete `pretrain`, `finetune_fasu`, `<15 MB` ONNX distillation, real baseline/ablation tables (`outputs/tables/path_b_benchmarks.*`, `path_b_ablations.*`), and measured `hardware_profile_cuda.json`.
- [ ] **[Path B — Final Cost Report & WebGIS Drop-In]** Re-run `scripts/benchmark_pi5_vs_gpu.py` on `s1` with the measured AIRAWAT CUDA profile to finalize the Dec 10 reimbursement scaling charts, and apply the `onnxruntime-web` integration patch (`docs/path_b_prototype_and_webgis_patch.md`) once Path A settles.
