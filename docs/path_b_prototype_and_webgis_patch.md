# BharatSpectral Path B Prototype Runbook & Decoupled WebGIS Integration Guide

**Target:** December 10, 2026 Review Panel & Reimbursement Justification  
**Design Principle:** Zero changes to active Path A files (`platform/`, `src/gis_spectroscopy/`, `src/data_ingestion/`). All Path B code, data loaders, training scripts, tests, and distilled ONNX outputs live cleanly in `src/bharatspectral_mae/`, `src/bharat_bench/`, `scripts/`, `notebooks/04_airawat_path_b_prototype.ipynb`, and `tests/test_bharatspectral_mae.py`.

---

## 1. Architecture Summary (7 Physics-Informed Innovations)

Implemented in [`src/bharatspectral_mae/modules.py`](../src/bharatspectral_mae/modules.py) and [`src/bharatspectral_mae/model.py`](../src/bharatspectral_mae/model.py):

| Innovation | Module | Purpose |
|---|---|---|
| **SHT** | `SpectralHarmonicTokenizer` | Maps arbitrary sensor band grids (`425` AVIRIS-NG, `285` EMIT, `320` HysIS, `200` Indian Pines) into `38` adaptive harmonic tokens (dense across 680–750 nm Red-Edge and 2050–2350 nm SWIR). |
| **SSPE** | `ScaleSpectralPositionalEncoding` | Jointly encodes center wavelength, spectral bandwidth, physical GSD (`4.8m` vs `60m`), meter-scaled spatial coordinates, and patch mixture entropy. |
| **AAM** | `AtmosphericAbsorptionMasking` | Excludes opaque water vapor windows (`1350–1450`, `1800–1950 nm`) and stochastically drops contiguous atmospheric transition shoulders during MAE pretraining. |
| **ECSA** | `EndmemberConstrainedSelfAttention` | Regularizes transformer attention logits with a differentiable 6-endmember material similarity prior across fragmented field boundaries. |
| **RNRL** | `ReflectanceNormalizedReconstructionLoss` | Weights reconstruction MSE inversely by target reflectance magnitude + Spectral Angle Divergence so `<5%` reflectance aquatic/SWIR signatures are not drowned out. |
| **Ph-LoRA** | `PhenologyConditionedLoRALinear` | Rank-`r` adapters gated by Indian crop season (`Kharif`, `Rabi`, `Zaid`) and cyclic day-of-year. |
| **FASU** | `FoundationAugmentedSpectralUnmixing` | Predicts strictly simplex-constrained (`alpha >= 0`, `sum == 1`) 6-bucket fractional abundances + bounded non-linear canopy residual. |

---

## 2. Execution Order Once Path A Data Finishes Downloading

### Step A — Prepare `BharatHSI-Bench-Mini` on `s1` (Pi 5)
```bash
# Activate Path B ML environment
source venv/bin/activate

# 1. Stage 1-2 NASA EMIT L2A India crops (~1-1.5 GB) using Earthdata credentials
python -m src.bharat_bench.emit_downloader --zones gujarat_anand_emit punjab_ludhiana_emit --crop-size 512

# 2. Fetch Indian Pines (1992) baseline (~6 MB)
python -m src.bharat_bench.indian_pines

# 3. Extract stratified multi-sensor patches + FCLS & 60m cross-scale targets into data/processed/patches/bharathsi_mini/
python -m src.bharat_bench.patch_builder --patch-size 9 --max-patches 3072 --stride 16

# 4. Run local Pi 5 hardware profile & edge ONNX latency check
python scripts/benchmark_pi5_vs_gpu.py --tag pi5_aarch64 --preset nano
```

### Step B — Run 4-Hour GPU Session on AIRAWAT (Notebook or Slurm)
Copy `data/processed/patches/bharathsi_mini/` (`~1–2 GB`) to AIRAWAT and either:
* Open [`notebooks/04_airawat_path_b_prototype.ipynb`](../notebooks/04_airawat_path_b_prototype.ipynb) in the GPU session notebook and run Cells 1–7, **or**
* Submit [`scripts/airawat_slurm_path_b_prototype.sh`](../scripts/airawat_slurm_path_b_prototype.sh) via `sbatch`.

Both use `--walltime_guard_min` and `--resume_latest` atomic checkpoints (`latest_pretrain.pt`, `best_pretrain.pt`), so if a 4h window ends mid-sweep, re-running resumes cleanly from the last epoch.

### Step C — Re-run Cost & Scaling Projection with Measured AIRAWAT + Pi 5 Profiles
Copy `outputs/tables/hardware_profile_cuda.json`, `outputs/tables/path_b_benchmarks.*`, `outputs/tables/path_b_ablations.*`, and `outputs/checkpoints/airawat_proto/bharatspectral_edge_student.onnx` back to `s1`, then regenerate unified figures:
```bash
python scripts/benchmark_pi5_vs_gpu.py --tag pi5_aarch64 --preset nano \
  --onnx-path outputs/checkpoints/airawat_proto/bharatspectral_edge_student.onnx
```

---

## 3. Drop-In WebGIS Integration Patch (Apply After Path A Finishes)

Because `EdgeStudentUnmixer` consumes fixed `38`-dim harmonic token vectors `(B, 38)` + `season_id` (`int64`), the exported `bharatspectral_edge_student.onnx` (`< 0.5 MB`, well below the `15 MB` ceiling) works identically across `425`-band AVIRIS-NG and `285`-band EMIT pixels without retraining or resizing the ONNX graph.

### Step 1: Export Harmonic Projection JSON for Browser / Worker
```python
import json, numpy as np
from src.bharatspectral_mae.physics import SENSOR_SPECS, build_harmonic_projection_matrix

out = {}
for key in ("aviris_ng", "emit"):
    spec = SENSOR_SPECS[key]
    proj, tok_valid, centers, widths = build_harmonic_projection_matrix(spec.wavelengths_nm)
    out[key] = {
        "n_bands": int(spec.total_bands),
        "n_harm": int(proj.shape[1]),
        "proj_matrix": proj.tolist(),  # (Bands, 38)
    }
with open("outputs/r2_staging/metadata/harmonic_projections.json", "w") as f:
    json.dump(out, f)
```

### Step 2: Upload ONNX & Projection JSON to R2
```bash
npx wrangler r2 object put bharatspectral-cubes/models/bharatspectral_edge_student.onnx \
  --file outputs/checkpoints/airawat_proto/bharatspectral_edge_student.onnx --remote
npx wrangler r2 object put bharatspectral-cubes/metadata/harmonic_projections.json \
  --file outputs/r2_staging/metadata/harmonic_projections.json --remote
```

### Step 3: Browser `onnxruntime-web` Inference Adapter (`platform/frontend/src/lib/fasu_onnx.ts`)
Once Path A settles, add `onnxruntime-web` to `platform/frontend` and add a `"Physical FCLS (Path A)"` vs. `"BharatSpectral-MAE FASU (Path B Prototype)"` comparison badge inside `TelemetryHUD.tsx`:

```ts
import * as ort from "onnxruntime-web";

let sessionPromise: Promise<ort.InferenceSession> | null = null;

export async function runFasuOnnxInference(
  reflectance: number[],
  projMatrix: number[][], // [Bands][38]
  seasonId: 0 | 1 | 2 | 3 = 1
) {
  if (!sessionPromise) {
    sessionPromise = ort.InferenceSession.create("/api/model/bharatspectral_edge_student.onnx", {
      executionProviders: ["wasm"],
    });
  }
  const session = await sessionPromise;
  const nHarm = projMatrix[0].length;
  const harm = new Float32Array(nHarm);
  for (let b = 0; b < reflectance.length; b++) {
    const r = Number.isFinite(reflectance[b]) ? reflectance[b] : 0;
    const row = projMatrix[b];
    for (let k = 0; k < nHarm; k++) harm[k] += r * row[k];
  }
  const feeds = {
    harm_spectrum: new ort.Tensor("float32", harm, [1, nHarm]),
    season_id: new ort.Tensor("int64", BigInt64Array.from([BigInt(seasonId)]), [1]),
  };
  const results = await session.run(feeds);
  const probs = results.abundances.data as Float32Array;
  const stress = (results.nitrogen_stress.data as Float32Array)[0];
  return {
    healthy_crop_fraction: probs[0],
    stressed_crop_fraction: probs[1],
    exposed_soil_fraction: probs[2],
    dry_residue_fraction: probs[3],
    standing_water_fraction: probs[4],
    shade_fraction: probs[5],
    nitrogen_stress_score: stress,
  };
}
```
