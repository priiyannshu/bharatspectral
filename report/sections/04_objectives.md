# 4 Objectives

## 4.1 Aim

To provide free and accessible HSI analytics for Indian landscapes via a web-based platform, using physical spectroscopy algorithms and a custom model trained on Indian HSI datasets.

## 4.2 Specific Objectives

1. **O1 (BTP-1):** To acquire and preprocess HSI datasets from AVIRIS-NG and NASA EMIT into web-ready Band-Interleaved-by-Pixel (BIP) spectral cubes and Cloud-Optimized GeoTIFF (COG) tile pyramids.
2. **O2 (BTP-1):** To build and verify a deterministic physical spectroscopy engine (narrowband indices, continuum removal, SAM, VCA, and FCLS) capable of fast single-pixel analysis.
3. **O3 (BTP-1):** To build and deploy a web-based GIS platform that serves the processed data cubes alongside the spectroscopy engine, interactive spectral inspection, and a conversational assistant.
4. **O4 (BTP-1):** To audit baseline limitations on cross-scene transfer and prototype the foundation model architecture in code, verified via unit tests and ONNX export benchmarks.
5. **O5 (BTP-2):** To construct an Indian HSI benchmark dataset, pre-train the foundation model on a large collection of Indian datasets, and evaluate it against existing baselines.
6. **O6 (BTP-2):** To distill the trained foundation model into a lightweight ONNX model (< 15 MB) for web inference inside the platform alongside the physical spectroscopy engine.

**Table 4.1:** Traceability of project objectives to methodology, results, and current status.

| Objective | Methodology Section | Results Section | Phase | Status |
|---|---|---|---|---|
| O1: Data acquisition & preprocessing | 6.2 | 7.2 | BTP-1 | Completed |
| O2: Physical spectroscopy engine | 6.3 | 7.3 | BTP-1 | Completed |
| O3: WebGIS platform & assistant | 6.4 | 7.4 | BTP-1 | Completed |
| O4: Baseline audit & model prototype | 6.5, 6.6 | 7.5, 7.6 | BTP-1 | Completed |
| O5: Benchmark & foundation model training | 6.5, 6.6 | 7.6 (pending) | BTP-2 | Planned |
| O6: ONNX distillation & web integration | 6.5 | 7.6 (pending) | BTP-2 | Planned |
