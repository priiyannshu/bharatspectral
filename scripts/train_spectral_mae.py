"""
train_spectral_mae.py - Resumable Multi-Sensor Pretraining, Ph-LoRA+FASU Fine-Tuning,
and Edge ONNX Distillation (<15 MB) for BharatSpectral-MAE.

Designed for maximum stability across BOTH:
  - Interactive GPU Jupyter Notebooks on AIRAWAT (via Python API or !python calls)
  - Batch Slurm 4-hour GPU windows (via torchrun DDP + --walltime_guard_min + --resume_latest)
  - Raspberry Pi 5 CPU micro-training & ONNX verification (--preset nano)
"""

from __future__ import annotations

import argparse
import contextlib
import json
import logging
import os
import sys
import time
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
import torch
import torch.distributed as dist
import torch.nn as nn
import torch.nn.functional as F
from torch.nn.parallel import DistributedDataParallel as DDP

sys.path.insert(0, os.path.abspath("."))

from src.bharat_bench.dataset import MultiSensorPatchDataset, SensorGroupedBatchSampler
from src.bharatspectral_mae.model import BharatSpectralMAE, EdgeStudentUnmixer, MAEConfig
from src.bharatspectral_mae.physics import (
    CANONICAL_BUCKETS,
    SENSOR_SPECS,
    TOTAL_HARMONIC_TOKENS,
    build_harmonic_projection_matrix,
)

logger = logging.getLogger("BharatSpectral.TrainMAE")


def _setup_distributed() -> Tuple[bool, int, int, int]:
    """Initialize DDP if launched via torchrun; otherwise single-process."""
    if "RANK" in os.environ and "WORLD_SIZE" in os.environ:
        rank = int(os.environ["RANK"])
        world_size = int(os.environ["WORLD_SIZE"])
        local_rank = int(os.environ.get("LOCAL_RANK", 0))
        backend = "nccl" if torch.cuda.is_available() else "gloo"
        if not dist.is_initialized():
            dist.init_process_group(backend=backend, init_method="env://")
        if torch.cuda.is_available():
            torch.cuda.set_device(local_rank)
        return True, rank, world_size, local_rank
    return False, 0, 1, 0


def _cleanup_distributed(is_ddp: bool) -> None:
    if is_ddp and dist.is_initialized():
        dist.destroy_process_group()


def _select_device(local_rank: int) -> torch.device:
    if torch.cuda.is_available():
        return torch.device(f"cuda:{local_rank}")
    return torch.device("cpu")


def _amp_context(device: torch.device, amp_dtype_str: str):
    if device.type != "cuda":
        return contextlib.nullcontext()
    dtype = torch.bfloat16 if amp_dtype_str == "bfloat16" else torch.float16
    return torch.amp.autocast(device_type="cuda", dtype=dtype)


def _atomic_save_checkpoint(state: Dict, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(path.suffix + ".tmp")
    torch.save(state, tmp_path)
    os.replace(tmp_path, path)


def _move_batch_to_device(batch: Dict, device: torch.device) -> Dict:
    out = {}
    for k, v in batch.items():
        if isinstance(v, torch.Tensor):
            out[k] = v.to(device, non_blocking=(device.type == "cuda"))
        else:
            out[k] = v
    return out


def evaluate_epoch(
    model: BharatSpectralMAE,
    val_ds: MultiSensorPatchDataset,
    batch_size: int,
    device: torch.device,
    mode: str,
    amp_dtype_str: str,
    max_batches: Optional[int] = None,
) -> Dict[str, float]:
    model.eval()
    sampler = SensorGroupedBatchSampler(val_ds, batch_size=batch_size, shuffle=False)
    losses, low_rmses, sads, abund_rmses = [], [], [], []
    with torch.no_grad():
        for b_idx, idx_list in enumerate(sampler):
            if max_batches is not None and b_idx >= max_batches:
                break
            items = [val_ds[i] for i in idx_list]
            batch = _move_batch_to_device(val_ds.collate_sensor_batch(items), device)
            with _amp_context(device, amp_dtype_str):
                if mode == "pretrain":
                    out = model.forward_pretrain(
                        x=batch["x"],
                        proj_matrix=batch["proj_matrix"],
                        centers_nm=batch["centers_nm"],
                        widths_nm=batch["widths_nm"],
                        token_valid=batch["token_valid"],
                        wavelengths_nm=batch["wavelengths_nm"],
                        band_valid_mask=batch["band_valid_mask"],
                        fwhm_nm=batch["fwhm_nm"],
                        gsd_m=batch["gsd_m"],
                        season_id=batch["season_id"],
                        doy_norm=batch["doy_norm"],
                    )
                    losses.append(float(out["loss"].item()))
                    low_rmses.append(float(out["low_refl_rmse"].item()))
                    sads.append(float(out["sad_rad"].item()))
                else:
                    out = model.forward_downstream(
                        x=batch["x"],
                        proj_matrix=batch["proj_matrix"],
                        centers_nm=batch["centers_nm"],
                        widths_nm=batch["widths_nm"],
                        token_valid=batch["token_valid"],
                        wavelengths_nm=batch["wavelengths_nm"],
                        fwhm_nm=batch["fwhm_nm"],
                        gsd_m=batch["gsd_m"],
                        endmember_matrix=batch["endmember_matrix"],
                        season_id=batch["season_id"],
                        doy_norm=batch["doy_norm"],
                    )
                    abund_loss = F.l1_loss(out["abundances"], batch["abundances"])
                    a_rmse = torch.sqrt(F.mse_loss(out["abundances"], batch["abundances"]))
                    losses.append(float(abund_loss.item()))
                    abund_rmses.append(float(a_rmse.item()))

    return {
        "val_loss": float(np.mean(losses)) if losses else 0.0,
        "val_low_refl_rmse": float(np.mean(low_rmses)) if low_rmses else 0.0,
        "val_sad_rad": float(np.mean(sads)) if sads else 0.0,
        "val_abundance_rmse": float(np.mean(abund_rmses)) if abund_rmses else 0.0,
    }


def export_distilled_onnx(
    teacher_model: Optional[BharatSpectralMAE],
    train_ds: MultiSensorPatchDataset,
    out_dir: Path,
    device: torch.device,
    distill_epochs: int = 12,
    batch_size: int = 64,
    lr: float = 1e-3,
    max_steps_per_epoch: Optional[int] = None,
) -> Dict[str, object]:
    """
    Distill BharatSpectral-MAE (FASU) onto EdgeStudentUnmixer, export to ONNX (<15 MB),
    and verify numerical parity with ONNX Runtime.
    """
    out_dir.mkdir(parents=True, exist_ok=True)
    student = EdgeStudentUnmixer().to(device)
    opt = torch.optim.AdamW(student.parameters(), lr=lr, weight_decay=1e-4)
    sampler = SensorGroupedBatchSampler(train_ds, batch_size=batch_size, shuffle=True)

    if teacher_model is not None:
        teacher_model.eval()

    t0 = time.perf_counter()
    final_loss = 0.0
    for ep in range(distill_epochs):
        sampler.set_epoch(ep)
        ep_losses = []
        for step, idx_list in enumerate(sampler):
            if max_steps_per_epoch is not None and step >= max_steps_per_epoch:
                break
            items = [train_ds[i] for i in idx_list]
            batch = _move_batch_to_device(train_ds.collate_sensor_batch(items), device)

            # Extract center-pixel harmonic reflectance vector (B, N_harm)
            _, _, h, w = batch["x"].shape
            center_spec = batch["x"][:, :, h // 2, w // 2]
            harm_spec = torch.matmul(center_spec, batch["proj_matrix"])

            with torch.no_grad():
                if teacher_model is not None:
                    t_out = teacher_model.forward_downstream(
                        x=batch["x"],
                        proj_matrix=batch["proj_matrix"],
                        centers_nm=batch["centers_nm"],
                        widths_nm=batch["widths_nm"],
                        token_valid=batch["token_valid"],
                        wavelengths_nm=batch["wavelengths_nm"],
                        fwhm_nm=batch["fwhm_nm"],
                        gsd_m=batch["gsd_m"],
                        endmember_matrix=batch["endmember_matrix"],
                        season_id=batch["season_id"],
                        doy_norm=batch["doy_norm"],
                    )
                    target_abund = t_out["abundances"]
                else:
                    target_abund = batch["abundances"]
                # Nitrogen stress proxy = stressed / (healthy + stressed)
                stress_target = (
                    target_abund[:, 1] / (target_abund[:, 0] + target_abund[:, 1] + 1e-4)
                ).unsqueeze(-1)

            pred_abund, pred_stress = student(harm_spec, batch["season_id"])
            loss_kl = F.kl_div((pred_abund + 1e-6).log(), target_abund.clamp_min(1e-6), reduction="batchmean")
            loss_l1 = F.l1_loss(pred_abund, target_abund)
            loss_stress = F.mse_loss(pred_stress, stress_target)
            loss = loss_kl + loss_l1 + 0.5 * loss_stress

            opt.zero_grad(set_to_none=True)
            loss.backward()
            opt.step()
            ep_losses.append(float(loss.item()))
        final_loss = float(np.mean(ep_losses)) if ep_losses else 0.0

    # Export to ONNX on CPU cleanly
    student_cpu = student.to("cpu").eval()
    onnx_path = out_dir / "bharatspectral_edge_student.onnx"
    student_ckpt_path = out_dir / "bharatspectral_edge_student.pt"
    torch.save(student_cpu.state_dict(), student_ckpt_path)

    dummy_harm = torch.rand(2, TOTAL_HARMONIC_TOKENS, dtype=torch.float32)
    dummy_season = torch.tensor([0, 1], dtype=torch.long)

    torch.onnx.export(
        student_cpu,
        (dummy_harm, dummy_season),
        str(onnx_path),
        input_names=["harm_spectrum", "season_id"],
        output_names=["abundances", "nitrogen_stress"],
        dynamic_axes={
            "harm_spectrum": {0: "batch"},
            "season_id": {0: "batch"},
            "abundances": {0: "batch"},
            "nitrogen_stress": {0: "batch"},
        },
        opset_version=17,
        dynamo=False,
    )

    onnx_size_mb = onnx_path.stat().st_size / (1024.0 * 1024.0)
    max_diff = None
    try:
        import onnxruntime as ort

        sess = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
        ort_abund, ort_stress = sess.run(
            None,
            {
                "harm_spectrum": dummy_harm.numpy(),
                "season_id": dummy_season.numpy(),
            },
        )
        with torch.no_grad():
            pt_abund, pt_stress = student_cpu(dummy_harm, dummy_season)
        max_diff = float(
            max(
                np.max(np.abs(ort_abund - pt_abund.numpy())),
                np.max(np.abs(ort_stress - pt_stress.numpy())),
            )
        )
    except Exception as exc:
        logger.warning("ONNX Runtime parity check skipped: %s", exc)

    summary = {
        "onnx_path": str(onnx_path),
        "onnx_size_mb": round(onnx_size_mb, 4),
        "under_15mb_limit": bool(onnx_size_mb < 15.0),
        "distill_loss": round(final_loss, 6),
        "distill_seconds": round(time.perf_counter() - t0, 2),
        "onnx_parity_max_diff": max_diff,
        "student_params": int(sum(p.numel() for p in student_cpu.parameters())),
    }
    (out_dir / "onnx_export_summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")

    # Export sensor harmonic projection matrices so browser/Worker ONNX clients project raw spectra identically
    harm_proj_export = {}
    for skey in ("aviris_ng", "emit", "hysis"):
        spec = SENSOR_SPECS[skey]
        proj_m, tok_v, c_nm, w_nm = build_harmonic_projection_matrix(spec.wavelengths_nm)
        harm_proj_export[skey] = {
            "n_bands": int(spec.total_bands),
            "n_harm": int(proj_m.shape[1]),
            "proj_matrix": np.round(proj_m, 6).tolist(),
            "token_valid": tok_v.tolist(),
            "centers_nm": np.round(c_nm, 2).tolist(),
        }
    (out_dir / "harmonic_projections.json").write_text(json.dumps(harm_proj_export), encoding="utf-8")
    logger.info(
        "Exported ONNX student -> %s (%.3f MB, max_diff=%s)",
        onnx_path,
        onnx_size_mb,
        f"{max_diff:.2e}" if max_diff is not None else "N/A",
    )
    return summary


def run_training(
    data_dir: str | Path = "data/processed/patches/bharathsi_mini",
    checkpoint_dir: str | Path = "outputs/checkpoints/prototype",
    preset: str = "small",
    mode: str = "pretrain",
    epochs: int = 20,
    batch_size: int = 32,
    lr: float = 1.5e-4,
    mask_ratio: float = 0.75,
    amp_dtype: str = "bfloat16",
    resume_latest: bool = True,
    pretrained_ckpt: Optional[str] = None,
    use_ph_lora: bool = True,
    walltime_guard_min: float = 220.0,
    save_every: int = 5,
    crop_spatial: Optional[int] = None,
    max_samples_per_shard: Optional[int] = None,
    max_steps_per_epoch: Optional[int] = None,
    enable_aam: bool = True,
    enable_rnrl: bool = True,
    enable_ecsa: bool = True,
    enable_sspe: bool = True,
    enable_sht: bool = True,
    distill_onnx_after: bool = False,
) -> Dict[str, object]:
    """
    Programmatic training entrypoint callable from CLI, Slurm, or AIRAWAT Jupyter Notebook.
    """
    is_ddp, rank, world_size, local_rank = _setup_distributed()
    is_main = rank == 0
    device = _select_device(local_rank)
    ckpt_dir = Path(checkpoint_dir)
    if is_main:
        ckpt_dir.mkdir(parents=True, exist_ok=True)

    train_ds = MultiSensorPatchDataset(
        data_dir,
        split="train",
        crop_spatial=crop_spatial,
        max_samples_per_shard=max_samples_per_shard,
    )
    val_ds = MultiSensorPatchDataset(
        data_dir,
        split="val",
        crop_spatial=crop_spatial,
        max_samples_per_shard=max_samples_per_shard,
    )

    cfg = MAEConfig.from_preset(
        preset,
        mask_ratio=mask_ratio,
        enable_aam=enable_aam,
        enable_rnrl=enable_rnrl,
        enable_ecsa=enable_ecsa,
        enable_sspe=enable_sspe,
        enable_sht=enable_sht,
        enable_ph_lora=use_ph_lora,
    )
    model = BharatSpectralMAE(cfg).to(device)

    if pretrained_ckpt and Path(pretrained_ckpt).exists():
        state = torch.load(pretrained_ckpt, map_location=device, weights_only=False)
        sd = state.get("model_state_dict", state)
        model.load_state_dict(sd, strict=False)
        if is_main:
            logger.info("Loaded pretrained weights from %s", pretrained_ckpt)

    if mode == "finetune_fasu" and use_ph_lora:
        trainable, total = model.freeze_backbone_for_ph_lora()
    else:
        trainable = sum(p.numel() for p in model.parameters() if p.requires_grad)
        total = sum(p.numel() for p in model.parameters())

    if is_ddp:
        model_wrapped: nn.Module = DDP(
            model,
            device_ids=[local_rank] if device.type == "cuda" else None,
            find_unused_parameters=True,
        )
    else:
        model_wrapped = model

    trainable_params = [p for p in model_wrapped.parameters() if p.requires_grad]
    optimizer = torch.optim.AdamW(trainable_params, lr=lr, weight_decay=0.05)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=max(epochs, 1))

    start_epoch = 0
    best_val = float("inf")
    history: List[Dict[str, float]] = []

    latest_ckpt = ckpt_dir / f"latest_{mode}.pt"
    if resume_latest and latest_ckpt.exists():
        ckpt = torch.load(latest_ckpt, map_location=device, weights_only=False)
        model.load_state_dict(ckpt["model_state_dict"], strict=False)
        if "optimizer_state_dict" in ckpt:
            try:
                optimizer.load_state_dict(ckpt["optimizer_state_dict"])
            except Exception:
                pass
        start_epoch = int(ckpt.get("epoch", 0))
        best_val = float(ckpt.get("best_val", float("inf")))
        history = list(ckpt.get("history", []))
        if is_main:
            logger.info("Resumed %s from epoch %d (best_val=%.5f)", mode, start_epoch, best_val)

    sampler = SensorGroupedBatchSampler(
        train_ds,
        batch_size=batch_size,
        shuffle=True,
        rank=rank,
        world_size=world_size,
    )

    wall_start = time.perf_counter()
    wall_limit_sec = float(walltime_guard_min) * 60.0
    total_samples = 0
    stopped_by_walltime = False

    for epoch in range(start_epoch, epochs):
        if time.perf_counter() - wall_start >= wall_limit_sec:
            stopped_by_walltime = True
            break

        model_wrapped.train()
        sampler.set_epoch(epoch)
        ep_t0 = time.perf_counter()
        ep_losses = []
        ep_samples = 0

        for step, idx_list in enumerate(sampler):
            if max_steps_per_epoch is not None and step >= max_steps_per_epoch:
                break
            items = [train_ds[i] for i in idx_list]
            batch = _move_batch_to_device(train_ds.collate_sensor_batch(items), device)
            bsz = batch["x"].shape[0]

            optimizer.zero_grad(set_to_none=True)
            with _amp_context(device, amp_dtype):
                if mode == "pretrain":
                    out = (model_wrapped.module if is_ddp else model_wrapped).forward_pretrain(
                        x=batch["x"],
                        proj_matrix=batch["proj_matrix"],
                        centers_nm=batch["centers_nm"],
                        widths_nm=batch["widths_nm"],
                        token_valid=batch["token_valid"],
                        wavelengths_nm=batch["wavelengths_nm"],
                        band_valid_mask=batch["band_valid_mask"],
                        fwhm_nm=batch["fwhm_nm"],
                        gsd_m=batch["gsd_m"],
                        season_id=batch["season_id"],
                        doy_norm=batch["doy_norm"],
                    )
                    loss = out["loss"]
                else:
                    out = (model_wrapped.module if is_ddp else model_wrapped).forward_downstream(
                        x=batch["x"],
                        proj_matrix=batch["proj_matrix"],
                        centers_nm=batch["centers_nm"],
                        widths_nm=batch["widths_nm"],
                        token_valid=batch["token_valid"],
                        wavelengths_nm=batch["wavelengths_nm"],
                        fwhm_nm=batch["fwhm_nm"],
                        gsd_m=batch["gsd_m"],
                        endmember_matrix=batch["endmember_matrix"],
                        season_id=batch["season_id"],
                        doy_norm=batch["doy_norm"],
                    )
                    # Physics-guided FASU loss: KL + L1 abundance + full-band reconstruction
                    loss_abund = F.l1_loss(out["abundances"], batch["abundances"])
                    loss_kl = F.kl_div(
                        (out["abundances"] + 1e-6).log(),
                        batch["abundances"].clamp_min(1e-6),
                        reduction="batchmean",
                    )
                    _, _, h, w = batch["x"].shape
                    center_spec = batch["x"][:, :, h // 2, w // 2]
                    valid_m = batch["band_valid_mask"].unsqueeze(0).expand_as(center_spec)
                    loss_recon, _ = model.rnrl(out["full_recon"], center_spec, valid_m)
                    loss = loss_abund + 0.25 * loss_kl + 0.5 * loss_recon

            loss.backward()
            torch.nn.utils.clip_grad_norm_(trainable_params, max_norm=1.0)
            optimizer.step()

            ep_losses.append(float(loss.item()))
            ep_samples += bsz
            total_samples += bsz

            if time.perf_counter() - wall_start >= wall_limit_sec:
                stopped_by_walltime = True
                break

        scheduler.step()
        ep_sec = max(time.perf_counter() - ep_t0, 1e-4)

        if is_main:
            val_metrics = evaluate_epoch(
                model=model,
                val_ds=val_ds,
                batch_size=batch_size,
                device=device,
                mode=mode,
                amp_dtype_str=amp_dtype,
                max_batches=20 if max_steps_per_epoch else None,
            )
            rec = {
                "epoch": epoch + 1,
                "train_loss": round(float(np.mean(ep_losses)) if ep_losses else 0.0, 6),
                "samples_per_sec": round(ep_samples / ep_sec, 2),
                "epoch_sec": round(ep_sec, 2),
                **{k: round(v, 6) for k, v in val_metrics.items()},
            }
            history.append(rec)
            with (ckpt_dir / f"train_log_{mode}.jsonl").open("a", encoding="utf-8") as lf:
                lf.write(json.dumps(rec) + "\n")
            logger.info(
                "[%s E%03d/%03d] train=%.4f val=%.4f low_rmse=%.4f abund_rmse=%.4f (%.1f samp/s)",
                mode,
                epoch + 1,
                epochs,
                rec["train_loss"],
                rec["val_loss"],
                rec["val_low_refl_rmse"],
                rec["val_abundance_rmse"],
                rec["samples_per_sec"],
            )

            ckpt_payload = {
                "epoch": epoch + 1,
                "mode": mode,
                "config": cfg.to_dict(),
                "model_state_dict": model.state_dict(),
                "optimizer_state_dict": optimizer.state_dict(),
                "best_val": min(best_val, val_metrics["val_loss"]),
                "history": history,
            }
            if val_metrics["val_loss"] < best_val:
                best_val = val_metrics["val_loss"]
                _atomic_save_checkpoint(ckpt_payload, ckpt_dir / f"best_{mode}.pt")
            if (epoch + 1) % save_every == 0 or (epoch + 1) == epochs or stopped_by_walltime:
                _atomic_save_checkpoint(ckpt_payload, latest_ckpt)

        if stopped_by_walltime:
            if is_main:
                logger.warning("Walltime guard (%.1f min) reached; saved resumable checkpoint.", walltime_guard_min)
            break

    total_wall = max(time.perf_counter() - wall_start, 1e-4)
    onnx_summary = None
    if is_main and distill_onnx_after:
        onnx_summary = export_distilled_onnx(
            teacher_model=model,
            train_ds=train_ds,
            out_dir=ckpt_dir,
            device=device,
            distill_epochs=max(5, min(15, epochs)),
            batch_size=max(batch_size, 32),
            max_steps_per_epoch=max_steps_per_epoch,
        )

    summary = {
        "mode": mode,
        "preset": preset,
        "device": str(device),
        "gpu_name": torch.cuda.get_device_name(0) if device.type == "cuda" else "CPU",
        "world_size": world_size,
        "trainable_params": int(trainable),
        "total_params": int(total),
        "trainable_pct": round(100.0 * trainable / max(total, 1), 2),
        "epochs_completed": len(history),
        "total_wall_seconds": round(total_wall, 2),
        "avg_throughput_samples_per_sec": round((total_samples * world_size) / total_wall, 2),
        "best_val_loss": round(best_val, 6) if best_val < float("inf") else None,
        "last_metrics": history[-1] if history else {},
        "stopped_by_walltime": stopped_by_walltime,
        "onnx_summary": onnx_summary,
    }
    if is_main:
        (ckpt_dir / f"run_summary_{mode}.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")

    _cleanup_distributed(is_ddp)
    return summary


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Train / Fine-Tune / Distill BharatSpectral-MAE.")
    parser.add_argument("--data_dir", default="data/processed/patches/bharathsi_mini")
    parser.add_argument("--checkpoint_dir", default="outputs/checkpoints/prototype")
    parser.add_argument("--preset", default="small", choices=["nano", "small", "base"])
    parser.add_argument("--mode", default="pretrain", choices=["pretrain", "finetune_fasu", "distill_onnx"])
    parser.add_argument("--epochs", type=int, default=20)
    parser.add_argument("--batch_size", type=int, default=32)
    parser.add_argument("--lr", type=float, default=1.5e-4)
    parser.add_argument("--mask_ratio", type=float, default=0.75)
    parser.add_argument("--amp_dtype", default="bfloat16", choices=["bfloat16", "float16"])
    parser.add_argument("--resume_latest", action="store_true")
    parser.add_argument("--pretrained_ckpt", default=None)
    parser.add_argument("--no_ph_lora", action="store_true")
    parser.add_argument("--walltime_guard_min", type=float, default=220.0)
    parser.add_argument("--save_every", type=int, default=5)
    parser.add_argument("--crop_spatial", type=int, default=None)
    parser.add_argument("--max_samples_per_shard", type=int, default=None)
    parser.add_argument("--max_steps_per_epoch", type=int, default=None)
    # Compatibility flags for existing airawat_slurm_spectral_mae.sh
    parser.add_argument("--bands", type=int, default=425)
    parser.add_argument("--patch_size", nargs="+", type=int, default=[9])
    # Ablation switches
    parser.add_argument("--disable_aam", action="store_true")
    parser.add_argument("--disable_rnrl", action="store_true")
    parser.add_argument("--disable_ecsa", action="store_true")
    parser.add_argument("--disable_sspe", action="store_true")
    parser.add_argument("--disable_sht", action="store_true")
    parser.add_argument("--distill_onnx", action="store_true")
    return parser.parse_args()


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    args = parse_args()
    if args.mode == "distill_onnx":
        device = _select_device(0)
        train_ds = MultiSensorPatchDataset(
            args.data_dir,
            split="train",
            crop_spatial=args.crop_spatial,
            max_samples_per_shard=args.max_samples_per_shard,
        )
        cfg = MAEConfig.from_preset(args.preset)
        teacher = BharatSpectralMAE(cfg).to(device)
        if args.pretrained_ckpt and Path(args.pretrained_ckpt).exists():
            ckpt = torch.load(args.pretrained_ckpt, map_location=device, weights_only=False)
            teacher.load_state_dict(ckpt.get("model_state_dict", ckpt), strict=False)
        res = export_distilled_onnx(
            teacher_model=teacher,
            train_ds=train_ds,
            out_dir=Path(args.checkpoint_dir),
            device=device,
            distill_epochs=args.epochs,
            batch_size=args.batch_size,
            max_steps_per_epoch=args.max_steps_per_epoch,
        )
        print(json.dumps(res, indent=2))
        return

    res = run_training(
        data_dir=args.data_dir,
        checkpoint_dir=args.checkpoint_dir,
        preset=args.preset,
        mode=args.mode,
        epochs=args.epochs,
        batch_size=args.batch_size,
        lr=args.lr,
        mask_ratio=args.mask_ratio,
        amp_dtype=args.amp_dtype,
        resume_latest=args.resume_latest,
        pretrained_ckpt=args.pretrained_ckpt,
        use_ph_lora=not args.no_ph_lora,
        walltime_guard_min=args.walltime_guard_min,
        save_every=args.save_every,
        crop_spatial=args.crop_spatial,
        max_samples_per_shard=args.max_samples_per_shard,
        max_steps_per_epoch=args.max_steps_per_epoch,
        enable_aam=not args.disable_aam,
        enable_rnrl=not args.disable_rnrl,
        enable_ecsa=not args.disable_ecsa,
        enable_sspe=not args.disable_sspe,
        enable_sht=not args.disable_sht,
        distill_onnx_after=args.distill_onnx,
    )
    print(json.dumps(res, indent=2))


if __name__ == "__main__":
    main()
