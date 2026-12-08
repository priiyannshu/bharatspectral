# BharatSpectral Documentation (`docs/`)

This directory contains formal capstone proposals, defense grounding notes, roadmap milestones, and interactive HTML workflow reports.

---

## 📑 File Directory & Purpose

### 1. Research & Master Plans
* [`study_area_corridors.md`](study_area_corridors.md) — **Live Study Area & 43-Corridor Catalog:** Authoritative table of all 43 live hyperspectral corridors (2 flagship AVIRIS-NG + 41 pan-India & Andaman NASA EMIT L2A) served from Cloudflare R2 (`9.603 GB / 10 GB`).
* [`project_synopsis.md`](project_synopsis.md) — **Master Capstone Synopsis & Proposal:** Formal problem statement, national relevance (IndiaAI & ISRO Bhoonidhi), mathematical formalization of the 7 innovations, and expected outcomes.
* [`midterm_defense_grounding_and_gis_analysis.md`](midterm_defense_grounding_and_gis_analysis.md) — **Defense Grounding & GIS vs AI Analysis:** Detailed mathematical comparison between classical GIS spectroscopic tools (SAM, Linear Spectral Unmixing) and BharatSpectral-MAE, including baseline proofs on Indian agroecosystems.
* [`MASTER_PLAN.md`](MASTER_PLAN.md) — **Master Execution Roadmap:** Step-by-step milestone tracker spanning Phase 0 (Data Pipeline) through Phase 5 (Defense & DPI Deployment).

### 2. Interactive Handbooks & Visual Pinboards
* [`workflow-handbook.html`](workflow-handbook.html) — Standalone interactive workflow handbook for development protocols.
* [`references_pinboard.html`](references_pinboard.html) — Interactive visual pinboard summarizing key literature, sensor specs, and spectral library references.

### 3. Phase-Specific Deep Dive HTML Reports
* [`phase1.html`](phase1.html) — **Phase 1:** Problem space, data acquisition (AVIRIS-NG / HysIS / EMIT), and pretraining architecture.
* [`phase2.html`](phase2.html) — **Phase 2:** Downstream task fine-tuning (crop classification, nitrogen estimation, sub-pixel unmixing).
* [`phase3.html`](phase3.html) — **Phase 3:** WebGIS product pillar, Cloudflare Workers ONNX inference engine, and tile serving.
* [`phase4&5.html`](phase4&5.html) — **Phases 4 & 5:** Ground truth validation, cross-season generalization, deployment, and final defense preparation.

---

## 🧭 Recommended Reading Order for Team Members
1. [`project_synopsis.md`](project_synopsis.md) (15 mins overview of the entire project)
2. [`midterm_defense_grounding_and_gis_analysis.md`](midterm_defense_grounding_and_gis_analysis.md) (spectroscopy vs deep learning fundamentals)
3. [`MASTER_PLAN.md`](MASTER_PLAN.md) (current execution tasks and milestone deliverables)
4. Open [`workflow-handbook.html`](workflow-handbook.html) and [`references_pinboard.html`](references_pinboard.html) in your browser for interactive visuals.
