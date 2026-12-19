# BharatSpectral: Democratized Spectral-Semantic Intelligence (DSSI)

> **Pending rescue branch (`s1-rescue-2026-12-19`):** Uncommitted `s1` edits (`report/build_report.py`, `report/BTP1_Report.pdf`, and an `81 KB` `report/BTP1_Certificate.pdf`) were saved to branch `s1-rescue-2026-12-19` during the Dec 19, 2026 `s1` NVMe cleanse. Review and merge/drop before starting new work here. Raw/processed data and `outputs/` (incl. `r2_staging_aviris_archive/`) are archived on Google Drive at `gdrive:archives/s1-2026-12-19/bharatspectral/`.


[![Python 3.10+](https://img.shields.io/badge/python-3.10+-blue.svg)](https://www.python.org/downloads/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Mission](https://img.shields.io/badge/National%20Mission-IndiaAI%20%7C%20ISRO-orange)](https://indiaai.gov.in/)

BharatSpectral is a dual-pillar hyperspectral foundation model and geospatial public infrastructure initiative tailored for Indian Earth Observation (EO). It addresses smallholder agricultural fragmentation, multi-crop intercropping, multi-season phenology, and multi-sensor heterogeneity across **AVIRIS-NG India** (425 bands), **ISRO HysIS** (220 bands), and **NASA EMIT** (285 bands).

---

## 🏛️ Dual-Pillar Framework

```text
┌──────────────────────────────────────────────────────────────────┐
│                     RESEARCH PILLAR                              │
│   BharatSpectral-MAE: Physics-Informed Foundation Model          │
│   Innovations: SSPE · RNRL · SHT · AAM · ECSA · Ph-LoRA · FASU  │
│   Sensors: AVIRIS-NG India · NASA EMIT · ISRO HysIS              │
│   Benchmark: BharatHSI-Bench                                     │
└────────────────────────────┬─────────────────────────────────────┘
                             │ Inference Engine
                             ▼
┌──────────────────────────────────────────────────────────────────┐
│                     PRODUCT PILLAR                               │
│   BharatSpectral Platform: WebGIS Public Infrastructure          │
│   Stack: Cloudflare R2 (zero-egress) · Workers (ONNX) · MapLibre │
└──────────────────────────────────────────────────────────────────┘
```

1. **Research Pillar (BharatSpectral-MAE):** A 100M-parameter physics-informed hyperspectral Masked Autoencoder designed with 7 novel architectural mechanisms for complex tropical agroecosystems.
2. **Product Pillar (BharatSpectral WebGIS Platform):** A zero-cost, citizen-facing Digital Public Infrastructure (DPI) delivering sub-pixel biochemical analytics (crop nutrients, soil health, water quality) with sub-second serverless edge inference on Cloudflare Workers (ONNX Runtime Web).

---

## 📂 Repository Directory Structure

| Directory | Description | Readme Link |
|---|---|---|
| [`platform/`](platform/) | Cloudflare WebGIS Platform: Cloudflare Pages frontend, Worker spectroscopy engine, R2 seeds | [`platform/README.md`](platform/README.md) |
| [`data/`](data/) | Boundary GeoJSONs (`data/geo/`), raw HSI data cubes, and processed spatial-spectral patches | — |
| [`src/`](src/) | GIS spectroscopy (continuum removal, unmixing, SAM), data ingestion, evaluation, and baseline models | — |
| [`notebooks/`](notebooks/) | Hyperspectral information theory and spectral entropy analysis | — |
| [`docs/`](docs/) | Master capstone synopsis, VISION, red team audit, thesis defense grounding, and execution plans | [`docs/README.md`](docs/README.md) |
| [`narratives/`](narratives/) | "Grand Narrative" 7-chapter foundational primer and physics theory | [`narratives/README.md`](narratives/README.md) |
| [`outputs/`](outputs/) | Empirical benchmark tables, cross-scene evaluations, and figure artifacts | [`outputs/README.md`](outputs/README.md) |
| [`scripts/`](scripts/) | HPC training and distributed Slurm execution scripts (AIRAWAT DGX A100) | — |
| [`archive/`](archive/) | Historical session transcripts and early conceptual ideation artifacts | — |

---

## 🔬 The 7 Core Architectural Innovations

* **SSPE (Scale-Spectral Positional Encoding):** Jointly encodes Ground Sample Distance (GSD: 4m–60m), spectral resolution, and mixture entropy.
* **RNRL (Reflectance-Normalized Reconstruction Loss):** Dynamically scales reconstruction errors by spectral reflectance magnitude to resolve low-reflectance SWIR features (< 5%).
* **SHT (Spectral Harmonic Tokenizer):** Dynamically chunks spectral bands according to absorption density (finer tokens in Red-Edge).
* **AAM (Atmospheric Absorption Masking):** Structured masking across physical atmospheric water vapor / CO₂ bands ($1350\text{--}1420\,\text{nm}$, $1800\text{--}1950\,\text{nm}$).
* **ECSA (Endmember-Constrained Self-Attention):** Physical spectral unmixing regularizer guiding Transformer attention heads to physically valid spectral mixtures.
* **Ph-LoRA (Phenology-Conditioned LoRA):** Crop calendar and season-aware low-rank adapters (Kharif, Rabi, Zaid).
* **FASU (Foundation-Augmented Spectral Unmixing):** Sub-pixel canopy decomposition head operating directly on pre-trained foundation embeddings.

---

## 🚀 Quickstart & Workflows

### Generating & Deploying Presentations
* **Rebuild & Deploy to Cloudflare Pages:**
  ```bash
  ./deploy.sh
  ```
  *(Live presentation hosted at [https://bharatspectral.pages.dev/](https://bharatspectral.pages.dev/))*
* **Local PowerPoint (`.pptx`):** `python3 presentation/build_deck.py`
* **Local Web Slides (`.html`):** `python3 presentation/build_html_deck.py`

### Rebuilding Grand Narrative PDFs
```bash
python3 narratives/convert_md_to_pdf.py
```

---

## 👥 Team Orientation & Reading Guide

If you are new to the codebase, follow this onboarding sequence:
1. Read the **Grand Narrative** in [`narratives/`](narratives/) for physics, AI principles, and problem intuition.
2. Review the **Master Plan & Synopsis** in [`docs/`](docs/) for research milestones and architectural proofs.
3. Inspect benchmark figures and metrics in [`outputs/`](outputs/).
4. Check [`AGENTS.md`](AGENTS.md) before writing or refactoring foundation model code.
