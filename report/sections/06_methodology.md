# 6 Methodology

## 6.1 Overall Workflow

BharatSpectral follows a two-phase "platform-first" workflow (Figure 6.1) that cleanly separates what has been **adopted and deployed in BTP-1** from what is **planned for BTP-2 in the eighth semester**. Rather than training a neural network on static local files and treating delivery as an afterthought, Phase 1 establishes and deploys the complete end-to-end cloud-native hyperspectral data pipeline, deterministic physical spectroscopy engine, serverless edge API, and browser serverless WebGIS workstation first. In Phase 2 (BTP-2), the platform will be expanded to cover India's entire landmass hyperspectral data, and the **BharatSpectral-MAE** foundation model will be trained on that pan-India corpus before joining hands with the BTP-1 physical spectroscopy engine to process hyperspectral data cubes jointly.

<figure class="report-fig" id="fig-6-1"><img src="assets/fig_6_1_end_to_end_workflow.svg" alt="Two-Phase Workflow and Serverless Architecture"/><figcaption><strong>Figure 6.1:</strong> End-to-end BharatSpectral methodology showing Phase 1 (adopted and live in BTP-1: NASA CMR ingestion, Raspberry Pi 5 preprocessing into uint16 BIP cubes and EPSG:3857 COGs, Cloudflare R2/Worker serverless spectroscopy, Gemini 4 Live assistant, and MapLibre GL browser serverless WebGIS) and Phase 2 (planned for BTP-2 in the eighth semester: pan-India landmass hyperspectral ingestion, BharatSpectral-MAE GPU training, and joint cube processing with the BTP-1 physical spectroscopy engine). Source: Author's system architecture.</figcaption></figure>

## 6.2 Data Acquisition and Preprocessing

Data ingestion and preprocessing are executed programmatically on our headless Linux compute node (Raspberry Pi 5, `s1`) via `src/data_ingestion/` and `src/bharat_bench/emit_downloader.py` so multi-gigabyte granules never overwhelm workstation memory:

1. **Automated CMR Discovery and Verified Download:** `download_datasets.py` and `emit_downloader.py` query NASA's CMR REST API for AVIRIS-NG L2 (`C2659129205-ORNL_CLOUD`) and EMIT L2A (`C2408750690-LPCLOUD`) granules intersecting each corridor bounding box, scoring candidates by cloud fraction and target crop phenology months. Files are downloaded with Earthdata Bearer token authentication, HTTP resume support, `Content-Range` checks, and SHA-256 checksum validation prior to atomic file promotion.
2. **Low-RAM `memmap` Reading and Bad-Band Masking:** Raw ENVI `.hdr`/`.bin` cubes (up to ~12 GB each) are mapped directly from disk via NumPy `memmap` without loading full cubes into RAM. Inline header comments are stripped, sensor Bad Band Lists (`bbl`) are combined with Atmospheric Absorption Masking (AAM) windows (`1350–1450 nm` and `1800–1950 nm`), and reflectance values are sanitized to `[0.0, 1.0]`. Pure-Python UTM-to-WGS-84 and affine geo-transform routines preserve exact spatial referencing for rotated airborne swaths and EMIT L2A grids.
3. **Storage Split — `uint16` BIP Cubes vs. EPSG:3857 COG Pyramids:** Because pixel-click spectroscopy and map-tile rendering have opposite disk access patterns, `prepare_r2_tiles.py` and `cog_builder.py` write two complementary cloud-native formats:
   - **Quantized `uint16` BIP Cubes (`.bip.u16`):** Each cropped corridor cube is interleaved by pixel (`H × W × B`) and quantized as `round(reflectance × 10000)` in little-endian unsigned 16-bit integers (`65535` reserved for nodata). Because all `B` bands of a single pixel sit contiguously in bytes, any pixel spectrum can be read in one O(1) HTTP `Range` request (`850` bytes for AVIRIS-NG, `570` bytes for EMIT).
   - **DEFLATE Cloud-Optimized GeoTIFF Pyramids (`.cog.tif`):** Four diagnostic raster modes—True-Color RGB, Color Infrared (CIR), NDRE, and NDTI—are reprojected to Web Mercator (`EPSG:3857`) into tiled multi-overview DEFLATE COGs (`z = 10–15` for AVIRIS-NG; `z = 8–12` for EMIT), paired with transparent RGBA overview PNGs and VCA scene endmember JSONs, and uploaded to Cloudflare R2 (`bharatspectral-cubes`) via a pure-Python AWS SigV4 uploader (`upload_r2.py`).

## 6.3 Deterministic Spectroscopy Engine

The analytical core (`src/gis_spectroscopy/`) implements five deterministic radiative-transfer and geometric algorithms in Python, with an exact TypeScript parity port inside the Cloudflare Worker (`platform/worker/src/spectroscopy/`). All wavelengths are linearly interpolated onto exact target centers, and a denominator floor of 0.005 prevents division blow-up over dark water or shadow pixels.

### 6.3.1 Narrowband Vegetation Indices

Seven narrowband indices are computed per pixel (Equations 6.1–6.6, plus standard narrowband NDVI at 800 nm and 670 nm) to capture chlorophyll, photosynthetic efficiency, canopy water, and dry crop residue without broadband saturation [4], [11]–[13]:

<div class="eq-row"><div class="eq-expr">NDRE = <span class="frac"><span class="num"><i>R</i><sub>790</sub> &minus; <i>R</i><sub>720</sub></span><span class="den"><i>R</i><sub>790</sub> + <i>R</i><sub>720</sub></span></span></div><div class="eq-num">(6.1)</div></div>

<div class="eq-row"><div class="eq-expr">PRI = <span class="frac"><span class="num"><i>R</i><sub>531</sub> &minus; <i>R</i><sub>570</sub></span><span class="den"><i>R</i><sub>531</sub> + <i>R</i><sub>570</sub></span></span></div><div class="eq-num">(6.2)</div></div>

<div class="eq-row"><div class="eq-expr">WBI = <span class="frac"><span class="num"><i>R</i><sub>900</sub></span><span class="den"><i>R</i><sub>970</sub></span></span></div><div class="eq-num">(6.3)</div></div>

<div class="eq-row"><div class="eq-expr">NDTI = <span class="frac"><span class="num"><i>R</i><sub>1660</sub> &minus; <i>R</i><sub>2330</sub></span><span class="den"><i>R</i><sub>1660</sub> + <i>R</i><sub>2330</sub></span></span></div><div class="eq-num">(6.4)</div></div>

<div class="eq-row"><div class="eq-expr">MTCI = <span class="frac"><span class="num"><i>R</i><sub>753</sub> &minus; <i>R</i><sub>708</sub></span><span class="den"><i>R</i><sub>708</sub> &minus; <i>R</i><sub>681</sub></span></span></div><div class="eq-num">(6.5)</div></div>

<div class="eq-row"><div class="eq-expr">CAI = 0.5 &middot; (<i>R</i><sub>2000</sub> + <i>R</i><sub>2200</sub>) &minus; <i>R</i><sub>2100</sub></div><div class="eq-num">(6.6)</div></div>

where *R*<sub>λ</sub> denotes atmospherically corrected surface reflectance linearly interpolated at wavelength λ (in nm). NDRE and MTCI track dense canopy chlorophyll/nitrogen along the red-edge; PRI tracks xanthophyll-cycle light-use efficiency; WBI tracks leaf liquid water at 970 nm; and NDTI and CAI separate dry cellulose/lignin crop residue from bare soil in the SWIR.

### 6.3.2 Continuum Removal and Absorption Depth

To isolate specific biochemical and clay absorption troughs independently of overall brightness slope [6], `continuum_removal.py` fits the upper convex hull *R*<sub>c</sub>(λ) over clean, unmasked bands using Andrew's monotone chain algorithm (strictly excluding AAM H₂O bands so atmospheric spikes cannot anchor the hull). The continuum-removed spectrum *R'*(λ) and normalized band depth *D*(λ) are computed as:

<div class="eq-row"><div class="eq-expr"><i>R'</i>(&lambda;) = <span class="frac"><span class="num"><i>R</i>(&lambda;)</span><span class="den"><i>R</i><sub>c</sub>(&lambda;)</span></span></div><div class="eq-num">(6.7)</div></div>

<div class="eq-row"><div class="eq-expr"><i>D</i>(&lambda;) = 1 &minus; <i>R'</i>(&lambda;)</div><div class="eq-num">(6.8)</div></div>

where *R*(λ) is pixel reflectance, *R*<sub>c</sub>(λ) ≥ *R*(λ) is the interpolated upper convex hull baseline at wavelength λ, and *D*(λ) ∈ [0, 1] measures diagnostic trough depth. The engine also extracts local continuum-removed band depths at 680 nm (chlorophyll), 705 nm (red-edge), 2100 nm (cellulose), and 2200 nm (clay O–H), integrates chlorophyll absorption area (AUC) strictly across 650–700 nm, and locates the red-edge inflection wavelength using a 5-point triangular smoothed first derivative.

### 6.3.3 Spectral Angle Mapper

For fast reference matching against scene VCA and regional Indian endmember libraries [7], `sam_classifier.py` computes the spectral angle θ (in radians) between the valid-band pixel vector **t** and each reference spectrum **r**:

<div class="eq-row"><div class="eq-expr">&theta;(<b>t</b>, <b>r</b>) = arccos <span class="frac"><span class="num">&sum;<sub><i>i</i>=1</sub><sup><i>B</i><sub>v</sub></sup> <i>t<sub>i</sub> r<sub>i</sub></i></span><span class="den">(&sum;<sub><i>i</i>=1</sub><sup><i>B</i><sub>v</sub></sup> <i>t<sub>i</sub></i><sup>2</sup>)<sup>1/2</sup> (&sum;<sub><i>i</i>=1</sub><sup><i>B</i><sub>v</sub></sup> <i>r<sub>i</sub></i><sup>2</sup>)<sup>1/2</sup></span></span></div><div class="eq-num">(6.9)</div></div>

where *B*<sub>v</sub> is the number of valid (non-masked) spectral bands, and *t*<sub>i</sub>, *r*<sub>i</sub> are the reflectance values of the target pixel and reference endmember at band *i*. Smaller θ indicates stronger shape similarity; the Worker returns the best match along with top-3 candidates and angular margin. Because scaling **t** by any positive constant leaves θ unchanged, SAM is magnitude-invariant—a known physical weakness audited quantitatively in Section 7.3.

### 6.3.4 Endmember Extraction (VCA) and Fully Constrained Linear Unmixing

During preprocessing, pure scene endmembers are extracted via Vertex Component Analysis (VCA) [8], which iteratively projects valid reflectance vectors (filtered to reflectance `< 0.85` to reject specular/cloud outliers) onto subspaces orthogonal to previously selected vertices of the data simplex. At query time, scene VCA endmembers are merged with missing core material buckets from `endmembers_india.json` (healthy crop, stressed crop, exposed soil, dry residue, standing water) plus a zero-reflectance photometric shade endmember so shadowed canopies do not distort material proportions.

Under the linear mixing model [9], [10], observed pixel reflectance **y** ∈ ℝ<sup>*B*<sub>v</sub></sup> is modeled as:

<div class="eq-row"><div class="eq-expr"><b>y</b> = <b>M</b>&alpha; + &epsilon;</div><div class="eq-num">(6.10)</div></div>

and fractional abundances α = [α<sub>1</sub>, …, α<sub>*p*</sub>]<sup>T</sup> are solved by minimizing the squared reconstruction residual subject to the Abundance Non-Negativity Constraint (ANC) and Abundance Sum-to-One Constraint (ASC):

<div class="eq-row"><div class="eq-expr">min<sub>&alpha;</sub> &frac12; &Vert;<b>y</b> &minus; <b>M</b>&alpha;&Vert;<sub>2</sub><sup>2</sup> &nbsp;&nbsp; subject to &nbsp;&nbsp; &alpha;<sub><i>k</i></sub> &ge; 0 &nbsp; (&forall;<i>k</i>), &nbsp;&nbsp; &sum;<sub><i>k</i>=1</sub><sup><i>p</i></sup> &alpha;<sub><i>k</i></sub> = 1</div><div class="eq-num">(6.11)</div></div>

where **M** ∈ ℝ<sup>*B*<sub>v</sub> × *p*</sup> is the endmember matrix, *p* is the number of endmembers (including photometric shade), and ε is the residual vector capturing noise and non-linear scattering. Both Python (`_GridPlan`-cached Gram solver) and TypeScript (`unmixing.ts`) solve Equation (6.11) via exact Active-Set Simplex Quadratic Programming for *p* ≤ 20 (falling back to FISTA projected gradient descent for larger libraries), guaranteeing sub-millisecond edge execution.

## 6.4 Platform Architecture

To achieve zero-cost public delivery without persistent GIS servers, the live platform splits responsibilities across three Cloudflare serverless layers:

- **Zero-Egress Object Storage (Cloudflare R2):** Hosts all `.bip.u16` cubes, `.meta.json` headers, `.cog.tif` pyramids, fallback RGBA `.png` overlays, and endmember libraries inside the `bharatspectral-cubes` bucket under Cloudflare's 10 GB free tier with zero egress bandwidth fees.
- **Serverless Edge API (Cloudflare Worker — `platform/worker/`):** Executes inside V8 isolates at edge points of presence. For `/api/spectrum`, the Worker maps clicked `(lat, lon)` coordinates through the corridor's UTM or affine geo-transform to `(row, col)`, computes the exact byte offset `offset = (row × W + col) × B × 2`, issues a single HTTP `Range` read of `2B` bytes to R2, runs the full TypeScript spectroscopy suite (indices, continuum removal, SAM, active-set FCLS), and returns a structured JSON diagnostic payload. For `/api/tiles/:id/:mode/:z/:x/:y.png`, a pure-TypeScript COG decoder (`cog_tile_reader.ts`) parses TIFF IFD headers via cached range reads, decompresses only the intersecting DEFLATE tile(s), and streams PNG tiles with ETag/Cache-Control headers. For conversational spectral interpretation, an integrated **Gemini 4 Live** spectral assistant consumes the pixel's returned numerical indices, continuum depths, `shade_fraction`, `valid_bands_used`, and top-3 SAM matches so explanations stay strictly anchored to verified physical measurements without hallucinating spectra.
- **Browser serverless WebGIS Workstation (Cloudflare Pages — `platform/frontend/`):** Built with React, TypeScript, Tailwind CSS, and MapLibre GL JS. Users switch between all pan-India corridors, toggle dark/satellite basemaps and four spectral visualization modes (RGB, CIR, NDRE, NDTI) streamed as dynamic COG XYZ tiles, click any parcel to inspect its interactive 425-band or 285-band reflectance and convex-hull curve (with clean visual breaks across masked H₂O windows), view sub-pixel abundance bars and telemetry HUD indicators, and open the on-demand Copilot drawer.

## 6.5 Planned BTP-2 Foundation Model Framework: BharatSpectral-MAE

While BTP-1 delivers the complete serverless WebGIS platform and deterministic physical spectroscopy engine, Section 7.3 demonstrates two classical physical bottlenecks—SAM albedo blindness and FCLS breakdown under non-linear canopy scattering—that require learned representations. All machine learning development, benchmarking, and training will be executed in **BTP-2 during the eighth semester** under the following framework:

1. **Pan-India Landmass Hyperspectral Expansion:** Using the automated ingestion and cloud-native BIP/COG pipeline established in BTP-1, coverage will scale from the 43 BTP-1 corridors to hyperspectral data spanning India's entire landmass (incorporating multi-season NASA EMIT, AVIRIS-NG, and available ISRO HysIS scenes hosted directly on the platform).
2. **Self-Supervised Foundation Model Training:** **BharatSpectral-MAE**, a physics-informed Masked Autoencoder framework tailored to multi-sensor Indian spectra, will be trained on the full-India hyperspectral corpus using dedicated GPU compute infrastructure (to be selected and provisioned in BTP-2) and benchmarked against classical and deep learning baselines.
3. **Joint Neural and Physical Cube Processing:** Rather than replacing the BTP-1 physical spectroscopy engine, the trained BharatSpectral-MAE model will join hands with it inside the serverless WebGIS platform. The physical engine will provide exact narrowband indices, continuum-removed band depths, and atmospheric/bad-band masks, while BharatSpectral-MAE resolves non-linear sub-pixel mixtures and cross-sensor spectral variations across hyperspectral data cubes.

## 6.6 Validation and Evaluation Metrics

BTP-1 validation combines automated software verification, unmixing residual error, and live runtime profiling (with classification and cross-scene machine learning benchmarks deferred to BTP-2):

- **Unmixing & Angular Fidelity:** Abundance Root Mean Square Error (RMSE<sub>A</sub>) between estimated (α̂) and reference (α) fractional abundances across *N* pixels and *p* endmembers (Equation 6.12), paired with SAM angular error under controlled albedo perturbation:

<div class="eq-row"><div class="eq-expr">RMSE<sub>A</sub> = &radic;<span style="border-top:0.7pt solid #000;padding-top:0.4mm;"><span class="frac"><span class="num">1</span><span class="den"><i>N p</i></span></span> &sum;<sub><i>n</i>=1</sub><sup><i>N</i></sup> &sum;<sub><i>k</i>=1</sub><sup><i>p</i></sup> (&alpha;&#770;<sub><i>n,k</i></sub> &minus; &alpha;<sub><i>n,k</i></sub>)<sup>2</sup></span></div><div class="eq-num">(6.12)</div></div>

where *N* is the number of evaluated pixels, *p* is the endmember count, and α̂<sub>*n,k*</sub>, α<sub>*n,k*</sub> denote predicted and true fractional abundance of endmember *k* at pixel *n*.
- **Engine Parity & Runtime Verification:** Automated unit tests in Python (`pytest` across `tests/`) and TypeScript (`vitest` across `platform/worker/test/`), HTTP 200 live endpoint audits across deployed corridors, and single-pixel spectroscopy latency (ms/pixel).
- **Planned BTP-2 ML Metrics:** Overall Accuracy (OA), class-balanced Average Accuracy (AA), and Cohen's Kappa coefficient (κ) for cross-scene classification and ablation benchmarking once foundation-model training begins in the eighth semester.

## 6.7 Tools and Software

Development follows a dual-node workflow separating lightweight authoring (`s4`) from heavy data acquisition, preprocessing, builds, and R2 uploads on a Raspberry Pi 5 (`s1`), kept synchronized through Git. Table 6.1 lists the hardware and software stack used throughout BTP-1 and planned for BTP-2.

**Table 6.1:** Hardware environment and software stack adopted in BharatSpectral (BTP-1) and planned for BTP-2.

| Layer | Tools / Technologies | Primary Role in Project |
|---|---|---|
| Authoring & Heavy Compute Nodes | Termux workstation (`s4`); Raspberry Pi 5 (`s1`, 4-core ARM Cortex-A76 aarch64) | Code authoring, CMR ingestion, `memmap` cube cropping, COG generation, R2 uploads, latency profiling |
| Scientific Python Stack | Python 3.13/3.14, NumPy 2.4, SciPy, `tifffile`, `netCDF4`, `pytest` | Reference physical spectroscopy engine, BIP/COG packaging, physical stress audits |
| Edge Cloud & Storage | Cloudflare R2 (`bharatspectral-cubes`), Cloudflare Workers (TypeScript, Wrangler, Node v22), `vitest` | Zero-egress cube/COG hosting, O(1) HTTP Range reader, edge spectroscopy port, COG XYZ tiles |
| Frontend serverless WebGIS & AI Assistant | React, TypeScript, Vite, Tailwind CSS, MapLibre GL JS, HTML5 Canvas, Cloudflare Pages, Gemini 4 Live | Interactive pan-India map, dynamic COG tile layers, 425/285-band curve/continuum viewer, grounded spectral assistant |
| BTP-2 ML & GPU Infrastructure (Planned) | GPU compute cluster (to be selected in BTP-2) | Full-India landmass BharatSpectral-MAE training, baseline benchmarking, and joint serverless WebGIS integration |
