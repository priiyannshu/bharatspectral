---
name: btp-report
description: >-
  Guides section-by-section drafting of the BharatSpectral BTP-1 report
  (report/sections/*.md -> report/BTP1_Report.pdf). Use whenever the user asks
  to work on, resume, review, or build the BTP report or any chapter.
---

# BharatSpectral BTP-1 Report Writing Workflow

## 1. Resume From Live State
Before prompting the user, inspect `report/sections/*.md` to see which chapters and subsections already contain prose and which are still bare headings. Resume at the **first incomplete subsection** in the intended writing order below—never rely on memory for what is done.

### Intended Writing Order (Spine → Technical Core → Context → Bookends)
1. **Ch 3 — Problem Statement** (`03_problem_statement.md`)
2. **Ch 4 — Objectives** (`04_objectives.md`)
3. **Ch 5 — Study Area and Data Description** (`05_study_area_and_data.md`)
4. **Ch 6 — Methodology** (`06_methodology.md`)
5. **Ch 7 — Progress Made So Far: Results and Discussion** (`07_results_and_discussion.md`)
6. **Ch 2 — Literature Review** (`02_literature_review.md`)
7. **Ch 1 — Introduction** (`01_introduction.md`)
8. **Ch 8 — Conclusions and Future Work** (`08_conclusions_and_future_work.md`, hard limit ≤ 300 words)
9. **Abstract** (`00_abstract.md`, hard limit ≤ 250 words) + **Acknowledgement** (`00_acknowledgement.md`) + **References & Appendices** (`09_references.md`, `10_appendices.md`)

**Completion criterion for Step 1:** Report a 1-line status tally (done vs. next up) and present 2–4 crisp bullet cues + verified repo facts for the next incomplete subsection.

## 2. Section-by-Section Authoring Loop (Critique First, Save Second)
Follow this loop for every subsection:

1. **Cue:** Give the user target word count, 2–4 structural bullets, and exact verified repo numbers/facts for the subsection.
2. **User writes prose:** The user types their own prose so the report stays authentic and passes AI-content checks (e.g., ZeroGPT). Only draft prose on their behalf if they explicitly ask (e.g., *"you write 3.3"*).
3. **Critique before editing:** Review the user's draft for factual precision, examiner traps, structure, capitalization, and grammar **without modifying any file yet**. Keep critique concise and actionable.
4. **Save on approval:** Once the user approves (or asks to apply specific fixes), edit the matching `report/sections/*.md` file preserving the user's voice and phrasing—apply only agreed factual, grammar, and capitalization fixes.
5. **Auto-fill factual assets:** Populate factual Markdown tables, equations, figure placeholders, IEEE references, and repo appendices directly from verified repo files/R2 outputs so the user spends time only on prose.
6. **Rebuild PDF:** After every file edit, run `python3 report/build_report.py` to regenerate `report/BTP1_Report.pdf` and verify zero build errors.

## 3. Project Guardrails & Examiner Checks
- **Formatting & submission rules:** Consult `report/workbook/README.md` (Dr. Navdeep Agrawal's NSUT guidelines: A4, Left 1.25" / other 1" margins, Times New Roman 12 pt justified body, 14 pt bold chapters, 12 pt bold subsections, 1.15 spacing, table captions above, figure captions below, IEEE references, Dec 10–11 evaluation).
- **Per-section targets & equations:** Consult `report/workbook/build_workbook.py` for target word counts, planned figures/tables, equation numbering, and reference leads to verify before citing.
- **Technical accuracy checks (flag immediately if contradicted):**
  - *Storage split:* Multi-band spectral cubes are **uint16 BIP** (`.bip.u16`) for single-pixel HTTP Range reads; map tile pyramids/overlays are **Cloud-Optimized GeoTIFFs (COGs)**.
  - *Sensors & live R2 footprint (43 pan-India + island corridors, 9.603 GB / 8.944 GiB total in `bharatspectral-cubes`; full catalog in `docs/study_area_corridors.md`):* **AVIRIS-NG India** (425 bands, 4–8 m airborne archival backbone; 2 flagship corridors live = 1.342 GB / 1.249 GiB; 2 additional archived on `s1`), **NASA EMIT L2A** (285 bands, 60 m ISS active/ongoing ingestion via open Earthdata CMR API; 41 corridors incl. NSUT West Campus & Andaman/Nicobar = 8.261 GB / 7.694 GiB), **ISRO HysIS** (220 bands, 30 m, planned for BTP-2 because Bhoonidhi lacks an open bulk API and L2 public coverage is sparse), **Indian Pines** (1992, Indiana, USA — transfer-audit dataset only, never Indian landscapes).
  - *Indian platforms:* **Bhoonidhi** (raw HSI download, no web analytics), **VEDAS/AVHYAS** (offline desktop QGIS plugin), **Bhuvan/Krishi-DSS** (web-based, multispectral only).
  - *BTP-1 vs. BTP-2 honesty:* BTP-1 delivers data pipeline, physical spectroscopy engine, live serverless WebGIS + LLM assistant, baseline audit, and code-level BharatSpectral-MAE prototype (CPU/ONNX verified). Full `BharatHSI-Bench` construction, AIRAWAT GPU pre-training, and < 15 MB ONNX web integration are BTP-2.
  - *Pre-Ch 7 provenance check:* Confirm whether numbers in `outputs/tables/cross_scene_evaluation.json` and `outputs/tables/gis_vs_ai_summary.json` are real experimental runs or synthetic/illustrative before citing them in Chapter 7, and label them transparently.
