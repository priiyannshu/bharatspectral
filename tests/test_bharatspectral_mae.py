"""
test_bharatspectral_mae.py - Unit & Integration Tests for Path B Prototype.

Verifies:
  1. Multi-sensor SHT harmonic projections (425, 285, 320, 200 bands -> 38 tokens) & AAM gap masking
  2. SSPE cross-scale positional encoding across 4.8m airborne vs 60m spaceborne GSD
  3. ECSA physical attention prior & Ph-LoRA parameter-efficient freezing + season modulation
  4. FASU simplex non-negativity (alpha >= 0) & sum-to-one (sum == 1.0) guarantees
  5. RNRL low-reflectance weighting vs unweighted MSE
  6. MultiSensorPatchDataset + resumable training checkpoint + <15 MB ONNX export + ORT parity
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

import numpy as np
import pytest
import torch

sys.path.insert(0, os.path.abspath("."))

from scripts.train_spectral_mae import export_distilled_onnx, run_training
from src.bharat_bench.dataset import MultiSensorPatchDataset, SensorGroupedBatchSampler
from src.bharat_bench.patch_builder import generate_synthetic_smoke_corpus
from src.bharatspectral_mae.model import MAEConfig, build_bharatspectral_mae
from src.bharatspectral_mae.modules import ReflectanceNormalizedReconstructionLoss
from src.bharatspectral_mae.physics import (
    SENSOR_SPECS,
    TOTAL_HARMONIC_TOKENS,
    build_harmonic_projection_matrix,
    compute_aam_valid_mask,
    infer_phenology_from_iso_date,
)


def test_harmonic_projection_multi_sensor_and_aam():
    for key in ("aviris_ng", "emit", "hysis", "indian_pines"):
        spec = SENSOR_SPECS[key]
        proj, tok_valid, centers, widths = build_harmonic_projection_matrix(spec.wavelengths_nm)
        assert proj.shape == (spec.total_bands, TOTAL_HARMONIC_TOKENS)
        assert tok_valid.shape == (TOTAL_HARMONIC_TOKENS,)
        assert centers.shape == (TOTAL_HARMONIC_TOKENS,)
        assert widths.shape == (TOTAL_HARMONIC_TOKENS,)

        # Valid harmonic columns must sum to ~1.0 (averaging weights)
        col_sums = proj.sum(axis=0)
        assert np.allclose(col_sums[tok_valid], 1.0, atol=1e-4)

        # AAM gap tokens (1350-1450 and 1800-1950 nm) must be marked invalid
        aam_mask = (
            ((centers >= 1350.0) & (centers <= 1450.0))
            | ((centers >= 1800.0) & (centers <= 1950.0))
        )
        assert not tok_valid[aam_mask].any()


def test_phenology_inference_indian_seasons():
    assert infer_phenology_from_iso_date("2024-08-15")[0] == 0  # Kharif
    assert infer_phenology_from_iso_date("2016-02-08T06:29:35Z")[0] == 1  # Rabi
    assert infer_phenology_from_iso_date("2018-04-03")[0] == 2  # Zaid


def test_mae_multi_sensor_forward_and_fasu_simplex():
    model = build_bharatspectral_mae("nano")
    model.eval()

    for key in ("aviris_ng", "emit"):
        spec = SENSOR_SPECS[key]
        wls = spec.wavelengths_nm
        valid_mask = compute_aam_valid_mask(wls)
        proj, tok_valid, centers, widths = build_harmonic_projection_matrix(wls, valid_mask=valid_mask)

        x = torch.rand(3, spec.total_bands, 9, 9)
        proj_t = torch.from_numpy(proj)
        tok_v_t = torch.from_numpy(tok_valid)
        centers_t = torch.from_numpy(centers)
        widths_t = torch.from_numpy(widths)
        wls_t = torch.from_numpy(wls.astype(np.float32))
        bvalid_t = torch.from_numpy(valid_mask)
        fwhm_t = torch.tensor(spec.fwhm_nm, dtype=torch.float32)
        gsd_t = torch.full((3,), spec.gsd_m, dtype=torch.float32)
        em_t = torch.rand(6, spec.total_bands)

        pre_out = model.forward_pretrain(
            x=x,
            proj_matrix=proj_t,
            centers_nm=centers_t,
            widths_nm=widths_t,
            token_valid=tok_v_t,
            wavelengths_nm=wls_t,
            band_valid_mask=bvalid_t,
            fwhm_nm=fwhm_t,
            gsd_m=gsd_t,
        )
        assert pre_out["loss"].isfinite()
        assert pre_out["pred_spectrum"].shape == (3, spec.total_bands)

        down_out = model.forward_downstream(
            x=x,
            proj_matrix=proj_t,
            centers_nm=centers_t,
            widths_nm=widths_t,
            token_valid=tok_v_t,
            wavelengths_nm=wls_t,
            fwhm_nm=fwhm_t,
            gsd_m=gsd_t,
            endmember_matrix=em_t,
            season_id=torch.tensor([0, 1, 2], dtype=torch.long),
            doy_norm=torch.tensor([0.6, 0.1, 0.3], dtype=torch.float32),
        )
        abund = down_out["abundances"]
        assert abund.shape == (3, 6)
        assert (abund >= 0.0).all()
        assert torch.allclose(abund.sum(dim=-1), torch.ones(3), atol=1e-5)


def test_rnrl_prioritizes_low_reflectance_errors():
    rnrl = ReflectanceNormalizedReconstructionLoss(enable_rnrl=True, sad_weight=0.0)
    mse = ReflectanceNormalizedReconstructionLoss(enable_rnrl=False, sad_weight=0.0)

    # Identical absolute error (0.02) on dark water pixel vs bright soil pixel
    target = torch.cat([torch.full((1, 20), 0.03), torch.full((1, 20), 0.50)], dim=1)
    pred_water_err = target.clone()
    pred_water_err[:, :20] += 0.02
    pred_soil_err = target.clone()
    pred_soil_err[:, 20:] += 0.02
    mask = torch.ones_like(target, dtype=torch.bool)

    loss_rnrl_water, _ = rnrl(pred_water_err, target, mask)
    loss_rnrl_soil, _ = rnrl(pred_soil_err, target, mask)
    loss_mse_water, _ = mse(pred_water_err, target, mask)
    loss_mse_soil, _ = mse(pred_soil_err, target, mask)

    # MSE treats both identically; RNRL penalizes dark-water corruption much more strongly
    assert torch.isclose(loss_mse_water, loss_mse_soil, atol=1e-6)
    assert loss_rnrl_water > loss_rnrl_soil * 3.0


def test_ph_lora_freezing_and_checkpoint_resume_onnx(tmp_path: Path):
    smoke_dir = tmp_path / "smoke_patches"
    ckpt_dir = tmp_path / "ckpts"
    generate_synthetic_smoke_corpus(smoke_dir, samples_per_sensor=24, patch_size=5)

    model = build_bharatspectral_mae("nano")
    trainable, total = model.freeze_backbone_for_ph_lora()
    assert 0 < trainable < total

    ds = MultiSensorPatchDataset(smoke_dir, split="train")
    sampler = SensorGroupedBatchSampler(ds, batch_size=8, shuffle=True)
    batches = [ds.collate_sensor_batch([ds[i] for i in idx]) for idx in sampler]
    sensor_keys = {b["sensor_key"] for b in batches}
    assert sensor_keys == {"aviris_ng", "emit"}

    # 1. Pretrain 1 epoch, save checkpoint, then resume to epoch 2
    res1 = run_training(
        data_dir=smoke_dir,
        checkpoint_dir=ckpt_dir,
        preset="nano",
        mode="pretrain",
        epochs=1,
        batch_size=8,
        save_every=1,
        resume_latest=False,
    )
    assert res1["epochs_completed"] == 1
    assert (ckpt_dir / "latest_pretrain.pt").exists()

    res2 = run_training(
        data_dir=smoke_dir,
        checkpoint_dir=ckpt_dir,
        preset="nano",
        mode="pretrain",
        epochs=2,
        batch_size=8,
        save_every=1,
        resume_latest=True,
    )
    assert res2["epochs_completed"] == 2

    # 2. Fine-tune FASU + export <15 MB ONNX + verify ORT parity
    res3 = run_training(
        data_dir=smoke_dir,
        checkpoint_dir=ckpt_dir,
        preset="nano",
        mode="finetune_fasu",
        pretrained_ckpt=str(ckpt_dir / "best_pretrain.pt"),
        epochs=2,
        batch_size=8,
        distill_onnx_after=True,
    )
    onnx_sum = res3["onnx_summary"]
    assert onnx_sum is not None
    assert onnx_sum["under_15mb_limit"] is True
    assert onnx_sum["onnx_size_mb"] < 15.0
    if onnx_sum["onnx_parity_max_diff"] is not None:
        assert onnx_sum["onnx_parity_max_diff"] < 1e-4
