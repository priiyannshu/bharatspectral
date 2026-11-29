"""
model.py - BharatSpectral-MAE Architecture & Distilled Edge Student (<15 MB ONNX).

Supports three size presets:
  - 'nano':  d_model=64,  depth=2, heads=4  (~180k params; trains on Pi 5 CPU)
  - 'small': d_model=192, depth=4, heads=6  (~2.6M params; ideal for 4h AIRAWAT GPU window)
  - 'base':  d_model=384, depth=8, heads=6  (~16M params; reference scaled config)
"""

from __future__ import annotations

import math
from dataclasses import asdict, dataclass
from typing import Dict, Optional, Tuple

import torch
import torch.nn as nn
import torch.nn.functional as F

from src.bharatspectral_mae.modules import (
    AtmosphericAbsorptionMasking,
    EndmemberConstrainedSelfAttention,
    FoundationAugmentedSpectralUnmixing,
    ReflectanceNormalizedReconstructionLoss,
    ScaleSpectralPositionalEncoding,
    SpectralHarmonicTokenizer,
)
from src.bharatspectral_mae.physics import CANONICAL_BUCKETS, TOTAL_HARMONIC_TOKENS


@dataclass
class MAEConfig:
    variant: str = "small"
    d_model: int = 192
    encoder_depth: int = 4
    decoder_dim: int = 128
    decoder_depth: int = 2
    num_heads: int = 6
    spatial_grid: int = 2
    mask_ratio: float = 0.75
    num_endmembers: int = len(CANONICAL_BUCKETS)
    num_classes: int = 16
    lora_rank: int = 8
    # Ablation flags
    enable_sht: bool = True
    enable_sspe: bool = True
    enable_aam: bool = True
    enable_ecsa: bool = True
    enable_rnrl: bool = True
    enable_ph_lora: bool = True

    @classmethod
    def from_preset(cls, preset: str, **overrides) -> "MAEConfig":
        presets = {
            "nano": dict(
                variant="nano",
                d_model=64,
                encoder_depth=2,
                decoder_dim=64,
                decoder_depth=1,
                num_heads=4,
                spatial_grid=1,
                lora_rank=4,
            ),
            "small": dict(
                variant="small",
                d_model=192,
                encoder_depth=4,
                decoder_dim=128,
                decoder_depth=2,
                num_heads=6,
                spatial_grid=2,
                lora_rank=8,
            ),
            "base": dict(
                variant="base",
                d_model=384,
                encoder_depth=8,
                decoder_dim=192,
                decoder_depth=3,
                num_heads=6,
                spatial_grid=2,
                lora_rank=16,
            ),
        }
        if preset not in presets:
            raise ValueError(f"Unknown preset '{preset}'. Choose from {list(presets.keys())}.")
        cfg_dict = dict(presets[preset])
        cfg_dict.update(overrides)
        return cls(**cfg_dict)

    def to_dict(self) -> Dict:
        return asdict(self)


class BharatSpectralMAE(nn.Module):
    """
    Multi-sensor physics-informed Masked Autoencoder with FASU unmixing & Ph-LoRA.
    """

    def __init__(self, cfg: MAEConfig):
        super().__init__()
        self.cfg = cfg
        self.n_harm = TOTAL_HARMONIC_TOKENS

        self.sht = SpectralHarmonicTokenizer(
            d_model=cfg.d_model,
            spatial_grid=cfg.spatial_grid,
            n_harm=self.n_harm,
        )
        self.sspe = ScaleSpectralPositionalEncoding(d_model=cfg.d_model)
        self.aam = AtmosphericAbsorptionMasking(
            mask_ratio=cfg.mask_ratio,
            enable_structured_aam=cfg.enable_aam,
        )

        lora_r = cfg.lora_rank if cfg.enable_ph_lora else 0
        self.encoder_blocks = nn.ModuleList([
            EndmemberConstrainedSelfAttention(
                d_model=cfg.d_model,
                num_heads=cfg.num_heads,
                enable_ecsa=cfg.enable_ecsa,
                lora_rank=lora_r,
            )
            for _ in range(cfg.encoder_depth)
        ])
        self.encoder_norm = nn.LayerNorm(cfg.d_model)

        # Lightweight MAE Decoder (reconstructs harmonic + arbitrary sensor bands)
        self.enc_to_dec = nn.Linear(cfg.d_model, cfg.decoder_dim)
        self.mask_token = nn.Parameter(torch.randn(1, 1, cfg.decoder_dim) * 0.02)
        self.dec_pos_proj = nn.Linear(cfg.d_model, cfg.decoder_dim)
        dec_heads = 4 if cfg.decoder_dim % 4 == 0 else 2
        self.decoder_blocks = nn.ModuleList([
            EndmemberConstrainedSelfAttention(
                d_model=cfg.decoder_dim,
                num_heads=dec_heads,
                enable_ecsa=False,
                lora_rank=0,
            )
            for _ in range(cfg.decoder_depth)
        ])
        self.decoder_norm = nn.LayerNorm(cfg.decoder_dim)

        # Continuous wavelength band decoder: cross-projects harmonic latents onto any sensor grid
        self.harm_to_band_proj = nn.Linear(cfg.decoder_dim, cfg.d_model)
        self.band_query_head = nn.Sequential(
            nn.Linear(cfg.d_model, cfg.d_model),
            nn.GELU(),
        )

        # Downstream heads
        self.fasu = FoundationAugmentedSpectralUnmixing(
            d_model=cfg.d_model,
            num_endmembers=cfg.num_endmembers,
        )
        self.classifier = nn.Sequential(
            nn.LayerNorm(cfg.d_model),
            nn.Linear(cfg.d_model, cfg.num_classes),
        )

        self.rnrl = ReflectanceNormalizedReconstructionLoss(enable_rnrl=cfg.enable_rnrl)

        # Fallback learnable pos embed when SSPE ablation disables physical encoding
        self.fallback_pos = nn.Parameter(torch.randn(1, self.n_harm * 4, cfg.d_model) * 0.02)

    def freeze_backbone_for_ph_lora(self) -> Tuple[int, int]:
        """Freeze core encoder weights, leaving only Ph-LoRA + FASU + classifier trainable."""
        for name, param in self.named_parameters():
            is_adapter_or_head = any(
                key in name
                for key in ("lora_", "season_emb", "gate_mlp", "fasu.", "classifier.")
            )
            param.requires_grad = is_adapter_or_head
        trainable = sum(p.numel() for p in self.parameters() if p.requires_grad)
        total = sum(p.numel() for p in self.parameters())
        return trainable, total

    def _compute_pos_encoding(
        self,
        centers_nm: torch.Tensor,
        widths_nm: torch.Tensor,
        gsd_m: torch.Tensor,
        gh: int,
        gw: int,
        x_patch: torch.Tensor,
    ) -> torch.Tensor:
        if self.cfg.enable_sspe:
            # Spatial mixture entropy proxy: std across spatial patch pixels averaged across bands
            if x_patch.shape[-1] > 1 or x_patch.shape[-2] > 1:
                spatial_std = x_patch.flatten(2).std(dim=-1).mean(dim=-1)
                entropy_proxy = torch.log1p(spatial_std * 10.0)
            else:
                entropy_proxy = None
            return self.sspe(centers_nm, widths_nm, gsd_m, gh, gw, entropy_proxy=entropy_proxy)
        n_tok = self.n_harm * gh * gw
        return self.fallback_pos[:, :n_tok, :].expand(x_patch.shape[0], -1, -1)

    def encode(
        self,
        x: torch.Tensor,
        proj_matrix: torch.Tensor,
        centers_nm: torch.Tensor,
        widths_nm: torch.Tensor,
        token_valid: torch.Tensor,
        gsd_m: torch.Tensor,
        season_id: Optional[torch.Tensor] = None,
        doy_norm: Optional[torch.Tensor] = None,
        mask_tokens: Optional[torch.Tensor] = None,
    ) -> Tuple[torch.Tensor, torch.Tensor, Tuple[int, int]]:
        """
        Encode either all valid tokens (mask_tokens=None) or only unmasked visible tokens.
        """
        tokens, _, grid_hw = self.sht(x, proj_matrix)
        gh, gw = int(grid_hw[0].item()), int(grid_hw[1].item())
        pos = self._compute_pos_encoding(centers_nm, widths_nm, gsd_m, gh, gw, x)
        tokens_pos = tokens + pos

        bsz, n_tok, d_model = tokens_pos.shape
        if mask_tokens is None:
            # Keep only valid harmonic bins (exclude opaque AAM gap tokens)
            valid_harm = token_valid.to(device=x.device, dtype=torch.bool)
            keep_mask = valid_harm.unsqueeze(-1).expand(self.n_harm, gh * gw).reshape(n_tok)
            vis = tokens_pos[:, keep_mask, :]
        else:
            # Select visible tokens per sample (same keep count per batch item from AAM)
            vis_mask = ~mask_tokens
            keep_counts = vis_mask.sum(dim=1)
            k_min = int(keep_counts.min().item())
            # Gather fixed k_min visible tokens per batch element cleanly
            vis_list = []
            for b in range(bsz):
                idx = torch.where(vis_mask[b])[0][:k_min]
                vis_list.append(tokens_pos[b, idx, :])
            vis = torch.stack(vis_list, dim=0)

        h = vis
        for blk in self.encoder_blocks:
            h = blk(h, season_id=season_id, doy_norm=doy_norm)
        h = self.encoder_norm(h)
        return h, pos, (gh, gw)

    def forward_pretrain(
        self,
        x: torch.Tensor,
        proj_matrix: torch.Tensor,
        centers_nm: torch.Tensor,
        widths_nm: torch.Tensor,
        token_valid: torch.Tensor,
        wavelengths_nm: torch.Tensor,
        band_valid_mask: torch.Tensor,
        fwhm_nm: torch.Tensor,
        gsd_m: torch.Tensor,
        season_id: Optional[torch.Tensor] = None,
        doy_norm: Optional[torch.Tensor] = None,
    ) -> Dict[str, torch.Tensor]:
        """
        Self-supervised pretraining forward pass:
        Masks tokens with AAM -> encodes visible tokens -> decodes full harmonic lattice ->
        queries sensor-specific wavelengths -> computes RNRL on masked clean bands.
        """
        bsz, bands, h, w = x.shape
        _, _, grid_hw = self.sht(x, proj_matrix)
        gh, gw = int(grid_hw[0].item()), int(grid_hw[1].item())

        token_mask = self.aam.generate_masks(
            batch_size=bsz,
            centers_nm=centers_nm,
            token_valid=token_valid,
            gh=gh,
            gw=gw,
            device=x.device,
        )

        vis_enc, pos, _ = self.encode(
            x=x,
            proj_matrix=proj_matrix,
            centers_nm=centers_nm,
            widths_nm=widths_nm,
            token_valid=token_valid,
            gsd_m=gsd_m,
            season_id=season_id,
            doy_norm=doy_norm,
            mask_tokens=token_mask,
        )

        # Scatter encoded visible tokens back into full (B, N_tok, decoder_dim) lattice
        n_tok = self.n_harm * gh * gw
        dec_tokens = self.mask_token.expand(bsz, n_tok, -1).clone()
        vis_dec = self.enc_to_dec(vis_enc)
        vis_mask = ~token_mask
        k_vis = vis_dec.shape[1]
        for b in range(bsz):
            idx = torch.where(vis_mask[b])[0][:k_vis]
            dec_tokens[b, idx, :] = vis_dec[b]

        dec_tokens = dec_tokens + self.dec_pos_proj(pos)
        for blk in self.decoder_blocks:
            dec_tokens = blk(dec_tokens)
        dec_tokens = self.decoder_norm(dec_tokens)

        # Collapse spatial grid to harmonic representation (B, N_harm, decoder_dim)
        dec_harm = dec_tokens.reshape(bsz, self.n_harm, gh * gw, -1).mean(dim=2)
        harm_lat = self.harm_to_band_proj(dec_harm)  # (B, N_harm, d_model)

        # Cross-project harmonic latents onto sensor wavelengths via SSPE band queries
        band_q = self.band_query_head(self.sspe.encode_wavelength_queries(wavelengths_nm, fwhm_nm))  # (1, Bands, d_model)
        harm_q = self.band_query_head(self.sspe.encode_wavelength_queries(centers_nm, widths_nm))     # (1, N_harm, d_model)
        attn_band = F.softmax(
            torch.matmul(band_q, harm_q.transpose(-2, -1)) / math.sqrt(self.cfg.d_model),
            dim=-1,
        )  # (1, Bands, N_harm)
        # Reconstructed spectrum per band: weighted harmonic latent dotted with band query
        band_latent = torch.einsum("ck,bkd->bcd", attn_band[0], harm_lat)
        pred_spectrum = torch.sigmoid(
            torch.einsum("bcd,cd->bc", band_latent, band_q[0]) / math.sqrt(self.cfg.d_model)
        )

        # Target spectrum: center pixel of the patch (or mean over patch)
        center_r, center_c = h // 2, w // 2
        target_spectrum = x[:, :, center_r, center_c]

        # Build band-level eval mask from masked harmonic tokens + clean sensor bands
        # A band is evaluated if its assigned harmonic token was masked across all spatial cells
        harm_masked = token_mask.reshape(bsz, self.n_harm, gh * gw).all(dim=-1)  # (B, N_harm)
        band_to_harm = (proj_matrix > 0).to(dtype=torch.float32)  # (Bands, N_harm)
        band_masked = torch.matmul(harm_masked.float(), band_to_harm.t()) > 0.5
        eval_mask = band_masked & band_valid_mask.to(device=x.device, dtype=torch.bool).unsqueeze(0)
        if not eval_mask.any():
            eval_mask = band_valid_mask.to(device=x.device, dtype=torch.bool).unsqueeze(0).expand(bsz, -1)

        loss, loss_metrics = self.rnrl(pred_spectrum, target_spectrum, eval_mask)
        return {
            "loss": loss,
            "pred_spectrum": pred_spectrum,
            "target_spectrum": target_spectrum,
            "eval_mask": eval_mask,
            **{k: torch.tensor(v, device=x.device) for k, v in loss_metrics.items()},
        }

    def forward_downstream(
        self,
        x: torch.Tensor,
        proj_matrix: torch.Tensor,
        centers_nm: torch.Tensor,
        widths_nm: torch.Tensor,
        token_valid: torch.Tensor,
        wavelengths_nm: torch.Tensor,
        fwhm_nm: torch.Tensor,
        gsd_m: torch.Tensor,
        endmember_matrix: torch.Tensor,
        season_id: Optional[torch.Tensor] = None,
        doy_norm: Optional[torch.Tensor] = None,
    ) -> Dict[str, torch.Tensor]:
        """Full inference / fine-tuning pass returning abundances, recon spectrum, and class logits."""
        h_enc, _, _ = self.encode(
            x=x,
            proj_matrix=proj_matrix,
            centers_nm=centers_nm,
            widths_nm=widths_nm,
            token_valid=token_valid,
            gsd_m=gsd_m,
            season_id=season_id,
            doy_norm=doy_norm,
            mask_tokens=None,
        )
        pooled = h_enc.mean(dim=1)
        band_queries = self.sspe.encode_wavelength_queries(wavelengths_nm, fwhm_nm)
        fasu_out = self.fasu(pooled, endmember_matrix=endmember_matrix, band_queries=band_queries)
        logits = self.classifier(pooled)
        return {
            "logits": logits,
            "latent": pooled,
            **fasu_out,
        }


class EdgeStudentUnmixer(nn.Module):
    """
    Distilled Lightweight Student for Serverless Spectral Inference (SSI) & Pi 5 Edge.

    Takes fixed harmonic token reflectances (B, TOTAL_HARMONIC_TOKENS) plus season_id
    (or raw spectrum projected via precomputed harmonic matrix -> always <2 MB ONNX!)
    and directly predicts canonical 6-bucket sub-pixel abundances + stress logits.
    """

    def __init__(
        self,
        n_harm: int = TOTAL_HARMONIC_TOKENS,
        hidden_dim: int = 128,
        num_endmembers: int = len(CANONICAL_BUCKETS),
        num_seasons: int = 4,
    ):
        super().__init__()
        self.n_harm = n_harm
        self.season_emb = nn.Embedding(num_seasons, 16)
        self.net = nn.Sequential(
            nn.Linear(n_harm + 16, hidden_dim),
            nn.GELU(),
            nn.LayerNorm(hidden_dim),
            nn.Linear(hidden_dim, hidden_dim),
            nn.GELU(),
            nn.LayerNorm(hidden_dim),
            nn.Linear(hidden_dim, hidden_dim // 2),
            nn.GELU(),
        )
        self.abundance_head = nn.Linear(hidden_dim // 2, num_endmembers)
        self.stress_head = nn.Linear(hidden_dim // 2, 1)

    def forward(self, harm_spectrum: torch.Tensor, season_id: torch.Tensor) -> Tuple[torch.Tensor, torch.Tensor]:
        """
        Args:
            harm_spectrum: (B, N_harm) normalized harmonic reflectance in [0, 1]
            season_id: (B,) int64 season ID (0=Kharif, 1=Rabi, 2=Zaid, 3=Unknown)
        Returns:
            abundances: (B, 6) strictly non-negative, sum == 1.0
            nitrogen_stress_score: (B, 1) in [0, 1]
        """
        s = self.season_emb(season_id)
        feat = self.net(torch.cat([harm_spectrum, s], dim=-1))
        abundances = F.softmax(self.abundance_head(feat), dim=-1)
        stress = torch.sigmoid(self.stress_head(feat))
        return abundances, stress


def build_bharatspectral_mae(preset: str = "small", **overrides) -> BharatSpectralMAE:
    cfg = MAEConfig.from_preset(preset, **overrides)
    return BharatSpectralMAE(cfg)
