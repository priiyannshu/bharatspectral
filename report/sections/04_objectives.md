# 4 Objectives

## 4.1 Aim

To build a free, browser-accessible hyperspectral Earth observation platform for Indian landscapes combining a verified physical spectroscopy engine with a physics-informed foundation model trained on Indian datasets.

## 4.2 Specific Objectives

1. **O1 (BTP-1):** To acquire and preprocess real hyperspectral datasets from AVIRIS-NG India and NASA EMIT Level-2A across 43 pan-India corridors into web-ready uint16 Band-Interleaved-by-Pixel (BIP) spectral cubes and EPSG:3857 Cloud-Optimized GeoTIFF (COG) tile pyramids.
2. **O2 (BTP-1):** To implement and unit-verify a deterministic physical spectroscopy engine—covering narrowband indices, upper convex-hull continuum removal, Spectral Angle Mapper (SAM), Vertex Component Analysis (VCA), and Fully Constrained Least Squares (FCLS) unmixing—capable of fast single-pixel execution.
3. **O3 (BTP-1):** To develop and deploy a complete serverless WebGIS platform on Cloudflare R2, Workers, and Pages that serves the processed cubes alongside real-time pixel spectroscopy, multi-mode raster tiles, and a physically grounded Gemini 4 Live spectral assistant.
4. **O4 (BTP-1):** To verify and quantify the physical failure modes of deterministic spectroscopy (SAM albedo blindness and FCLS non-linear mixing error) on Indian spectra, establishing clear analytical handoff boundaries for machine learning integration in BTP-2.
5. **O5 (BTP-2, Eighth Semester):** To expand the platform to cover hyperspectral data across India's entire landmass, train **BharatSpectral-MAE** on that pan-India hyperspectral corpus using GPU compute infrastructure (to be selected in BTP-2), and benchmark its performance against classical and deep learning baselines.
6. **O6 (BTP-2, Eighth Semester):** To couple the trained BharatSpectral-MAE foundation model with the BTP-1 physical spectroscopy engine inside the live serverless WebGIS platform so both process hyperspectral data cubes jointly for pan-India Earth observation.

Table 4.1 maps each specific objective directly to the corresponding methodology and results sections of this report and records its current completion status.

<div style="page-break-before: always;"></div>

**Table 4.1:** Traceability of project objectives to methodology sections, results sections, project phase, and BTP-1 status.

| Objective | Methodology Section | Results Section | Phase | Status |
|---|---|---|---|---|
| O1: Data acquisition & preprocessing (43 corridors, BIP + COG) | 6.2 | 7.2 | BTP-1 | Completed |
| O2: Deterministic physical spectroscopy engine | 6.3 | 7.3 | BTP-1 | Completed |
| O3: Serverless WebGIS platform & Gemini 4 Live assistant | 6.4 | 7.4 | BTP-1 | Completed |
| O4: Physical spectroscopy failure-mode verification | 6.3, 6.6 | 7.3 | BTP-1 | Completed |
| O5: Pan-India landmass data & BharatSpectral-MAE training | 6.5 | 7.5 (roadmap) | BTP-2 | Planned |
| O6: Joint BharatSpectral-MAE + physical engine serverless WebGIS integration | 6.5 | 7.5 (roadmap) | BTP-2 | Planned |
