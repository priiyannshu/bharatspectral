"""
benchmark_pi5_vs_gpu.py - Edge (Pi 5) vs. HPC (AIRAWAT) Hardware Profiler & Cost/Scaling Projector.

Measures real local PyTorch training throughput (samples/sec) and <15 MB ONNX Runtime
inference latency (ms/pixel, ms/tile), stores machine-tagged profiles in
outputs/tables/hardware_profile_<tag>.json, and computes the evidence-backed
GPU-hour + Cloudflare R2 storage reimbursement projection for the Dec 10 panel.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import platform
import sys
import time
from pathlib import Path
from typing import Dict, List, Optional

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import torch

sys.path.insert(0, os.path.abspath("."))

from src.bharatspectral_mae.model import BharatSpectralMAE, EdgeStudentUnmixer, MAEConfig
from src.bharatspectral_mae.physics import (
    SENSOR_SPECS,
    TOTAL_HARMONIC_TOKENS,
    build_harmonic_projection_matrix,
    compute_aam_valid_mask,
)

logger = logging.getLogger("BharatSpectral.HardwareBench")


def benchmark_model_throughput(
    preset: str = "nano",
    batch_size: int = 16,
    steps: int = 8,
    patch_size: int = 9,
) -> Dict[str, object]:
    """Measure real PyTorch forward+backward training throughput on active hardware."""
    device = torch.device("cuda:0" if torch.cuda.is_available() else "cpu")
    cfg = MAEConfig.from_preset(preset)
    model = BharatSpectralMAE(cfg).to(device)
    model.train()
    opt = torch.optim.AdamW(model.parameters(), lr=1e-4)

    spec = SENSOR_SPECS["aviris_ng"]
    wls = spec.wavelengths_nm
    valid_mask = compute_aam_valid_mask(wls)
    proj, tok_valid, centers, widths = build_harmonic_projection_matrix(wls, valid_mask=valid_mask)

    x = torch.rand(batch_size, spec.total_bands, patch_size, patch_size, device=device)
    proj_t = torch.from_numpy(proj).to(device)
    tok_v_t = torch.from_numpy(tok_valid).to(device)
    centers_t = torch.from_numpy(centers).to(device)
    widths_t = torch.from_numpy(widths).to(device)
    wls_t = torch.from_numpy(wls.astype(np.float32)).to(device)
    bvalid_t = torch.from_numpy(valid_mask).to(device)
    fwhm_t = torch.tensor(spec.fwhm_nm, dtype=torch.float32, device=device)
    gsd_t = torch.full((batch_size,), spec.gsd_m, dtype=torch.float32, device=device)

    # Warmup
    for _ in range(2):
        opt.zero_grad(set_to_none=True)
        out = model.forward_pretrain(x, proj_t, centers_t, widths_t, tok_v_t, wls_t, bvalid_t, fwhm_t, gsd_t)
        out["loss"].backward()
        opt.step()

    if device.type == "cuda":
        torch.cuda.synchronize()
    t0 = time.perf_counter()
    for _ in range(steps):
        opt.zero_grad(set_to_none=True)
        out = model.forward_pretrain(x, proj_t, centers_t, widths_t, tok_v_t, wls_t, bvalid_t, fwhm_t, gsd_t)
        out["loss"].backward()
        opt.step()
    if device.type == "cuda":
        torch.cuda.synchronize()
    elapsed = max(time.perf_counter() - t0, 1e-6)

    samp_per_sec = (steps * batch_size) / elapsed
    total_params = sum(p.numel() for p in model.parameters())
    return {
        "preset": preset,
        "device": str(device),
        "accelerator": torch.cuda.get_device_name(0) if device.type == "cuda" else f"{platform.machine()} CPU ({os.cpu_count()} cores)",
        "total_params": int(total_params),
        "batch_size": int(batch_size),
        "patch_size": int(patch_size),
        "samples_per_sec": round(float(samp_per_sec), 2),
        "ms_per_step": round((elapsed / steps) * 1000.0, 2),
    }


def benchmark_onnx_edge_inference(onnx_path: Optional[Path] = None, tmp_export_dir: Path = Path("outputs/checkpoints/bench_tmp")) -> Dict[str, object]:
    """Measure <15 MB ONNX student inference latency for 1 pixel and 1024-pixel batch."""
    import onnxruntime as ort

    if onnx_path is None or not onnx_path.exists():
        tmp_export_dir.mkdir(parents=True, exist_ok=True)
        student = EdgeStudentUnmixer().eval()
        onnx_path = tmp_export_dir / "edge_student_bench.onnx"
        dummy_h = torch.rand(1, TOTAL_HARMONIC_TOKENS, dtype=torch.float32)
        dummy_s = torch.tensor([1], dtype=torch.long)
        torch.onnx.export(
            student,
            (dummy_h, dummy_s),
            str(onnx_path),
            input_names=["harm_spectrum", "season_id"],
            output_names=["abundances", "nitrogen_stress"],
            dynamic_axes={"harm_spectrum": {0: "batch"}, "season_id": {0: "batch"}},
            opset_version=17,
            dynamo=False,
        )

    size_mb = onnx_path.stat().st_size / (1024.0 * 1024.0)
    sess = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])

    x1 = np.random.rand(1, TOTAL_HARMONIC_TOKENS).astype(np.float32)
    s1 = np.array([1], dtype=np.int64)
    for _ in range(20):
        sess.run(None, {"harm_spectrum": x1, "season_id": s1})
    t0 = time.perf_counter()
    for _ in range(200):
        sess.run(None, {"harm_spectrum": x1, "season_id": s1})
    single_ms = ((time.perf_counter() - t0) / 200.0) * 1000.0

    x1k = np.random.rand(1024, TOTAL_HARMONIC_TOKENS).astype(np.float32)
    s1k = np.ones((1024,), dtype=np.int64)
    for _ in range(5):
        sess.run(None, {"harm_spectrum": x1k, "season_id": s1k})
    t1 = time.perf_counter()
    for _ in range(30):
        sess.run(None, {"harm_spectrum": x1k, "season_id": s1k})
    tile_1024_ms = ((time.perf_counter() - t1) / 30.0) * 1000.0

    return {
        "onnx_path": str(onnx_path),
        "onnx_size_mb": round(float(size_mb), 4),
        "under_15mb": bool(size_mb < 15.0),
        "single_pixel_latency_ms": round(float(single_ms), 4),
        "batch_1024_tile_ms": round(float(tile_1024_ms), 3),
        "throughput_pixels_per_sec": round(1024.0 / max(tile_1024_ms / 1000.0, 1e-6), 1),
    }


def compute_cost_and_scaling_projection(
    pi5_profile: Optional[Dict],
    gpu_profile: Optional[Dict],
    epochs_full: int = 100,
    bytes_per_patch_uncompressed: int = 425 * 9 * 9 * 2,  # uint16 9x9x425 = ~68.85 KB
    gpu_hourly_rate_usd: float = 1.89,  # Reference rented A100 80GB rate (configurable assumption)
) -> Dict[str, object]:
    """
    Derive empirical compute hours & storage BOM across Pilot (4 GB),
    Regional (100 GB), and Pan-India Multi-Season (2 TB) scales from real measured throughput.
    """
    pi5_sps = (pi5_profile or {}).get("train_bench_small", (pi5_profile or {}).get("train_bench", {})).get("samples_per_sec")
    gpu_sps = (gpu_profile or {}).get("train_bench_small", (gpu_profile or {}).get("train_bench", {})).get("samples_per_sec")

    # Fallback conservative A100 estimate ONLY clearly flagged when GPU has not been profiled yet
    gpu_is_measured = gpu_sps is not None
    effective_gpu_sps = float(gpu_sps) if gpu_is_measured else 1800.0

    tiers = [
        ("Path B Pilot (4 Real Zones + EMIT)", 4.0),
        ("Regional Multi-Season (15 Zones)", 100.0),
        ("Pan-India Foundation Corpus (All Seasons)", 2048.0),  # 2 TB
    ]

    projections = []
    for label, corpus_gb in tiers:
        # ~30% non-overlapping patch sampling density across spatial footprint
        effective_patches = int((corpus_gb * (1024 ** 3)) / bytes_per_patch_uncompressed * 0.30)
        total_patch_passes = effective_patches * epochs_full

        gpu_hours = total_patch_passes / (effective_gpu_sps * 3600.0)
        airawat_4h_windows = gpu_hours / 3.75  # 3.75h productive inside 4h Slurm walltime
        pi5_hours = (total_patch_passes / (float(pi5_sps) * 3600.0)) if pi5_sps else None

        # Cloudflare R2: first 10 GB free, $0.015/GB-month above, $0 egress
        r2_billable_gb = max(0.0, corpus_gb - 10.0)
        r2_monthly_usd = r2_billable_gb * 0.015
        # Traditional cloud S3 comparison (storage ~$0.023/GB + 2x corpus/month egress @ $0.09/GB)
        s3_monthly_with_egress_usd = corpus_gb * 0.023 + (corpus_gb * 2.0) * 0.09

        projections.append({
            "tier": label,
            "corpus_gb": corpus_gb,
            "effective_training_patches": effective_patches,
            "epochs": epochs_full,
            "pi5_estimated_days": round(pi5_hours / 24.0, 1) if pi5_hours else None,
            "gpu_hours_1x_a100_equiv": round(gpu_hours, 2),
            "gpu_hours_is_measured": gpu_is_measured,
            "airawat_4h_windows_needed": round(airawat_4h_windows, 1),
            "rented_gpu_cost_usd_est": round(gpu_hours * gpu_hourly_rate_usd, 2),
            "r2_monthly_storage_usd": round(r2_monthly_usd, 2),
            "aws_s3_comparable_monthly_usd": round(s3_monthly_with_egress_usd, 2),
        })

    return {
        "assumptions": {
            "epochs_full": epochs_full,
            "patch_footprint_bytes": bytes_per_patch_uncompressed,
            "sampling_density": 0.30,
            "rented_a100_rate_usd_per_hr": gpu_hourly_rate_usd,
            "r2_rate_usd_per_gb_month": 0.015,
            "r2_free_tier_gb": 10.0,
            "gpu_throughput_source": "measured" if gpu_is_measured else "placeholder_until_airawat_run",
        },
        "projections": projections,
    }


def generate_cost_and_ablation_figures(
    cost_report: Dict,
    ablation_json: Optional[Path],
    fig_dir: Path,
) -> List[str]:
    fig_dir.mkdir(parents=True, exist_ok=True)
    generated: List[str] = []

    proj = cost_report.get("projections", [])
    if proj:
        labels = [p["tier"].split("(")[0].strip() for p in proj]
        r2_costs = [p["r2_monthly_storage_usd"] for p in proj]
        s3_costs = [p["aws_s3_comparable_monthly_usd"] for p in proj]
        gpu_hrs = [p["gpu_hours_1x_a100_equiv"] for p in proj]

        fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(12, 4.8), dpi=300)
        x = np.arange(len(labels))
        w = 0.35
        ax1.bar(x - w / 2, r2_costs, w, label="Cloudflare R2 ($0 Egress)", color="#0d9488")
        ax1.bar(x + w / 2, s3_costs, w, label="Standard S3 (Storage + 2x Egress)", color="#64748b")
        ax1.set_xticks(x)
        ax1.set_xticklabels(labels, rotation=12, fontsize=9)
        ax1.set_ylabel("Monthly Hosting Cost (USD)")
        ax1.set_title("Zero-Egress R2 vs. Standard Cloud Storage BOM")
        ax1.legend()
        ax1.grid(axis="y", alpha=0.3)

        ax2.bar(x, gpu_hrs, 0.5, color="#0284c7")
        ax2.axhline(3.75, color="#dc2626", linestyle="--", linewidth=1.2, label="1 AIRAWAT 4h Window (3.75h)")
        ax2.set_xticks(x)
        ax2.set_xticklabels(labels, rotation=12, fontsize=9)
        ax2.set_yscale("log")
        ax2.set_ylabel("A100-Equivalent Hours (log scale)")
        title_sfx = "(Measured GPU)" if cost_report["assumptions"]["gpu_throughput_source"] == "measured" else "(Pending AIRAWAT Run)"
        ax2.set_title(f"Compute Scaling Projection {title_sfx}")
        ax2.legend()
        ax2.grid(axis="y", alpha=0.3)

        fig.tight_layout()
        p1 = fig_dir / "path_b_scaling_and_cost.png"
        fig.savefig(p1, dpi=300)
        plt.close(fig)
        generated.append(str(p1))

    if ablation_json and ablation_json.exists():
        rows = json.loads(ablation_json.read_text(encoding="utf-8"))
        if rows:
            names = [r["variant"] for r in rows]
            water_rmse = [r.get("low_refl_water_rmse") or 0.0 for r in rows]
            fasu_rmse = [r.get("fasu_abundance_rmse") or 0.0 for r in rows]

            fig, ax = plt.subplots(figsize=(9, 4.5), dpi=300)
            x = np.arange(len(names))
            w = 0.35
            ax.bar(x - w / 2, water_rmse, w, label="Low-Reflectance (<8%) RMSE", color="#0284c7")
            ax.bar(x + w / 2, fasu_rmse, w, label="FASU Sub-Pixel Abundance RMSE", color="#0d9488")
            ax.set_xticks(x)
            ax.set_xticklabels(names, rotation=15, fontsize=8.5)
            ax.set_ylabel("RMSE (Lower is Better)")
            ax.set_title("BharatSpectral-MAE Ablation Progression Across 7 Innovations")
            ax.legend()
            ax.grid(axis="y", alpha=0.3)
            fig.tight_layout()
            p2 = fig_dir / "path_b_ablation_summary.png"
            fig.savefig(p2, dpi=300)
            plt.close(fig)
            generated.append(str(p2))

    return generated


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    parser = argparse.ArgumentParser(description="Benchmark Pi 5 vs GPU & project scaling/cost.")
    parser.add_argument("--tag", default="cuda" if torch.cuda.is_available() else "pi5_aarch64")
    parser.add_argument("--preset", default="small")
    parser.add_argument("--batch-size", type=int, default=32 if torch.cuda.is_available() else 4)
    parser.add_argument("--steps", type=int, default=10 if torch.cuda.is_available() else 3)
    parser.add_argument("--onnx-path", default="outputs/checkpoints/prototype/bharatspectral_edge_student.onnx")
    parser.add_argument("--out-dir", default="outputs/tables")
    parser.add_argument("--fig-dir", default="outputs/figures")
    args = parser.parse_args()

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    train_bench_small = benchmark_model_throughput(preset=args.preset, batch_size=args.batch_size, steps=args.steps)
    train_bench_nano = (
        benchmark_model_throughput(preset="nano", batch_size=8, steps=4)
        if not torch.cuda.is_available()
        else None
    )
    onnx_bench = benchmark_onnx_edge_inference(Path(args.onnx_path) if args.onnx_path else None)

    profile = {
        "tag": args.tag,
        "machine": platform.machine(),
        "train_bench_small": train_bench_small,
        "train_bench_nano": train_bench_nano,
        "onnx_edge_bench": onnx_bench,
    }
    prof_path = out_dir / f"hardware_profile_{args.tag}.json"
    prof_path.write_text(json.dumps(profile, indent=2), encoding="utf-8")

    # Load both pi5 and gpu profiles if available to emit unified reimbursement report
    pi5_p = out_dir / "hardware_profile_pi5_aarch64.json"
    gpu_p = out_dir / "hardware_profile_cuda.json"
    pi5_prof = json.loads(pi5_p.read_text()) if pi5_p.exists() else (profile if args.tag.startswith("pi5") else None)
    gpu_prof = json.loads(gpu_p.read_text()) if gpu_p.exists() else (profile if args.tag == "cuda" else None)

    cost_report = compute_cost_and_scaling_projection(pi5_prof, gpu_prof)
    cost_path = out_dir / "path_b_reimbursement_projection.json"
    cost_path.write_text(json.dumps(cost_report, indent=2), encoding="utf-8")

    figs = generate_cost_and_ablation_figures(
        cost_report,
        ablation_json=out_dir / "path_b_ablations.json",
        fig_dir=Path(args.fig_dir),
    )
    logger.info("Saved profile -> %s | cost projection -> %s | figures=%s", prof_path, cost_path, figs)
    print(json.dumps({"profile": profile, "cost_projection": cost_report, "figures": figs}, indent=2))


if __name__ == "__main__":
    main()
