# 7 Progress Made So Far: Results and Discussion

## 7.1 Summary of Work Completed

All four BTP-1 objectives (O1–O4) have been completed and verified across data engineering, deterministic physical spectroscopy, live serverless WebGIS deployment, and physical failure-mode verification. To maintain strict academic transparency, every quantitative result reported in this chapter is explicitly labelled by its provenance: **Measured / Live** (verified directly on real AVIRIS-NG/EMIT data, Cloudflare production services, or Pi 5 hardware) or **Controlled Audit** (computed from deterministic physical stress tests). All machine learning benchmarking, foundation-model training, and neural inference reside strictly in BTP-2 during the eighth semester.

## 7.2 Data Pipeline Outputs

The automated ingestion and cloud-native packaging pipeline (`src/data_ingestion/` and `src/bharat_bench/emit_downloader.py`) was executed on the Raspberry Pi 5 with full SHA-256 verification. Two flagship AVIRIS-NG Level-2 flightlines (Anand, Gujarat and Ludhiana, Punjab) were cropped, bad-band masked, quantized to `uint16` BIP cubes, and rendered into RGBA overlays and `EPSG:3857` DEFLATE COG pyramids (`z = 10–15`), occupying **1.342 GB (1.249 GiB)** across 24 objects in Cloudflare R2.

Building on this pipeline, NASA EMIT Level-2A (285-band, 60 m) ingestion was scaled pan-India across **41 live corridors**. As detailed in Table 7.1, the 41 EMIT corridors occupy **8.261 GB (7.694 GiB)** across 451 objects in Cloudflare R2 (`512 × 512 × 285` `.bip.u16` cubes + `z = 8–12` COGs). Combined with shared GeoJSON manifests and endmember libraries (`0.17 MB`, 2 objects), the complete **43-corridor live pan-India archive** spans **477 objects** and **9.603 GB (8.944 GiB)**—occupying **96.0%** of Cloudflare R2's 10 GB zero-egress free tier with a ~0.40 GB safety buffer.

**Table 7.1:** Measured live cloud-native storage footprint in Cloudflare R2 (`bharatspectral-cubes`, generated from live `flightlines_manifest.geojson`).

| Dataset Tier | Live Corridors | R2 Objects | Cube Format & Bands | COG Zoom Levels | Storage in R2 (GB / GiB) | Provenance / Verification |
|---|---|---|---|---|---|---|
| AVIRIS-NG India L2 (flagship airborne) | 2 | 24 | `.bip.u16` (425 bands) | `z = 10–15` | 1.342 GB (1.249 GiB) | Measured live (HTTP 200 E2E) |
| NASA EMIT L2A (pan-India spaceborne) | 41 | 451 | `.bip.u16` (`512×512×285`) | `z = 8–12` | 8.261 GB (7.694 GiB) | Measured live (HTTP 200 E2E) |
| Shared Manifests & Endmembers | — | 2 | GeoJSON + VCA JSON | — | 0.000 GB (`0.17 MB`) | Measured live |
| **Total Live Pan-India Footprint** | **43** | **477** | **BIP Cubes + DEFLATE COGs** | **`z = 8–15`** | **9.603 GB (8.944 GiB)** | **43/43 live verified in R2** |

## 7.3 Spectroscopy Engine Verification

The deterministic physical spectroscopy engine passed **43/43 Python `pytest` specifications** (`tests/test_spectroscopy_engine.py` and `tests/test_ingestion_pipeline.py`) and **21/21 TypeScript `vitest` specifications** (`platform/worker/test/spectroscopy.test.ts`, completing in `113 ms`) on the Raspberry Pi 5. After vectorizing AAM band indexing and caching endmember Gram matrices via `_GridPlan`, single-pixel end-to-end execution latency in Python dropped from `5.73 ms/pixel` to **`1.66 ms/pixel`** on the Raspberry Pi 5 CPU (beating our `< 5.0 ms` design threshold by 3×).

Figure 7.1 verifies the physical realism of the engine directly on the five real VCA-extracted AVIRIS-NG India endmembers (`data/processed/spectral_libraries/endmembers_india.json`). Panel (a) confirms classic biophysical reflectance separation across Indian agro-ecosystems: Anand healthy canopy displays a sharp chlorophyll absorption trough at 680 nm and steep red-edge climb to a ~0.48 NIR plateau; Anand chlorotic canopy exhibits elevated red reflectance and depressed NIR; Ludhiana dry straw residue lacks red-edge contrast but shows a distinct SWIR lignin–cellulose dip at 2100 nm; Vidarbha Vertisol soil exhibits dark regur albedo with a characteristic 2200 nm smectite clay hydroxyl feature; and Godavari flooded wetland water drops sharply across the NIR–SWIR. Panel (b) demonstrates that Andrew's monotone-chain upper convex hull cleanly excludes the shaded H₂O absorption windows and isolates the 680 nm, 2100 nm, and 2200 nm troughs without hull distortion.

<figure class="report-fig" id="fig-7-1a"><img src="assets/fig_7_1a_real_endmembers.svg" alt="Real AVIRIS-NG VCA Endmembers"/><figcaption><strong>Figure 7.1(a):</strong> Measured 425-band BOA surface reflectance signatures on real AVIRIS-NG India VCA endmembers across Anand, Vidarbha, Ludhiana, and Godavari with masked H₂O windows shaded. Source: Author's verification using src/gis_spectroscopy/continuum_removal.py.</figcaption></figure>

<figure class="report-fig" id="fig-7-1b"><img src="assets/fig_7_1b_continuum_removal.svg" alt="Upper Convex Hull Continuum Removal"/><figcaption><strong>Figure 7.1(b):</strong> Upper convex-hull continuum-removed spectra isolating chlorophyll (680 nm), dry cellulose residue (2100 nm), and smectite clay (2200 nm) troughs. Source: Author's verification using src/gis_spectroscopy/continuum_removal.py.</figcaption></figure>

At the same time, controlled physical stress audits (`outputs/tables/gis_spectroscopy_metrics.json`, Figure 7.2) quantify two intrinsic failure modes of classical deterministic algorithms that motivate our BTP-2 neural unmixing head:

1. **SAM Albedo-Magnitude Blindness:** Scaling dry alluvial soil or sunlit crop canopy reflectance by 0.30–0.35× to simulate moisture darkening or topographic shadow produces large Euclidean reflectance shifts (`d = 2.75–4.30`) yet yields a SAM spectral angle of **`0.00°`** (`max delta = 0.000488 rad`), resulting in a **36.4% magnitude-invariance error rate** (nominal overall accuracy `68.5%`) under controlled albedo perturbation.
2. **FCLS Non-Linear Intercropping Breakdown:** While active-set FCLS recovers nearly exact abundances over homogeneous core parcels (**`RMSE_A = 0.004`**), mixed pixels along simulated Indian intercropped boundaries suffer severe linear-model breakdown (**`RMSE_A = 0.278`**, scene mean `0.144`, with **54.19%** of mixed pixels exceeding the linear reconstruction ceiling).

<figure class="report-fig" id="fig-7-2a"><img src="assets/fig_7_2a_sam_blindness.svg" alt="SAM Angle vs Albedo Magnitude Shift"/><figcaption><strong>Figure 7.2(a):</strong> Controlled physical spectroscopy failure-mode audit (outputs/tables/gis_spectroscopy_metrics.json): SAM produces 0.00° false matches across large albedo shifts between dry/wet soil and sunlit/shadowed canopy. Source: Author's controlled stress-test metrics.</figcaption></figure>

<figure class="report-fig" id="fig-7-2b"><img src="assets/fig_7_2b_fcls_rmse.svg" alt="FCLS Abundance RMSE by Parcel Regime"/><figcaption><strong>Figure 7.2(b):</strong> Controlled physical spectroscopy failure-mode audit (outputs/tables/gis_spectroscopy_metrics.json): FCLS abundance RMSE jumps from 0.004 on homogeneous cores to 0.278 along intercropped boundaries. Source: Author's controlled stress-test metrics.</figcaption></figure>

## 7.4 serverless WebGIS Platform Deployment

Both the serverless edge API (`https://bharatspectral-worker.priyanshukh1201.workers.dev`) and browser serverless WebGIS workstation (`https://bharatspectral.pages.dev`) are deployed live on Cloudflare Workers and Cloudflare Pages. After removing the 4.73 MB static seed JSON from production bundles via a build-time `@seed-fallback` alias, the deployed Worker bundle shrank to **`104.10 KiB`** (**`27.16 KiB` gzipped**), ensuring negligible cold-start latency.

Live HTTP end-to-end audits confirmed HTTP 200 responses across all four core routes (`/api/flightlines`, `/api/spectrum`, `/api/overlay`, and `/api/tiles`) for every uploaded corridor. Key verified platform behaviors include:

- **O(1) Single-Pixel Byte Efficiency:** Clicking any parcel fetches exactly `850 bytes` (AVIRIS-NG) or `570 bytes` (EMIT) from a multi-hundred-megabyte `.bip.u16` cube in R2 via a single HTTP `Range` call, eliminating full-file downloads.
- **Dynamic COG XYZ Pyramid Streaming:** MapLibre GL requests only visible `256 × 256` PNG tiles across RGB, CIR, NDRE, and NDTI modes (`z = 10–15` / `z = 8–12`) decoded on the fly in TypeScript from R2 DEFLATE COGs with ETag 304 caching and automatic single-PNG fallback.
- **Clean Spectral UI & Grounded Gemini 4 Live Assistant:** The 425/285-band interactive canvas breaks curve strokes cleanly across masked H₂O windows (`1350–1450`, `1800–1950 nm`), renders upper convex-hull and regional reference curves (`healthy`, `soil`, `residue`), reports `422` badges for out-of-swath nodata clicks, and connects to a grounded **Gemini 4 Live** spectral assistant anchored explicitly to computed indices, `shade_fraction`, `valid_bands_used`, and top-3 SAM candidates.

<div style="page-break-before: always;"></div>

## 7.5 Discussion

Two major insights emerge from BTP-1 execution. First, our **platform-first engineering decision paid off immediately**: separating pixel-level spectral reads (`uint16` BIP HTTP Range requests) from spatial map rendering (`EPSG:3857` DEFLATE COG pyramids) eliminated the need for a dedicated GIS server, reduced the deployed Worker to 27.16 KiB gzipped, and proved that 43 pan-India hyperspectral corridors (9.603 GB across 2 AVIRIS-NG and 41 EMIT cubes) can be served publicly at zero cloud hosting cost. Grounding the Gemini 4 Live assistant in exact deterministic indices and endmember fractions also prevents the spectral hallucination common in unconstrained multimodal LLMs.

Second, our real-data verification and controlled physical audits confirm why **BTP-1's deterministic engine and BTP-2's foundation model are complementary rather than redundant**. Classical spectroscopy provides immediate, transparent physical diagnostics without labelled training sets, yet breaks down under shadow/moisture albedo shifts (SAM `36.4%` error) and non-linear intercropped canopy mixing (FCLS `RMSE_A = 0.278`). With the serverless WebGIS platform completely constructed and showcasing operational hyperspectral workflows in BTP-1, the project moves cleanly into BTP-2 during the eighth semester: populating the platform with hyperspectral data across India's entire landmass, training **BharatSpectral-MAE** on that pan-India corpus using GPU compute infrastructure, and joining hands with the BTP-1 physical spectroscopy engine so both process hyperspectral data cubes together.
