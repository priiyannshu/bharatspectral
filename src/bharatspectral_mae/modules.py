"""
modules.py - The 7 Physics-Informed Architectural Innovations of BharatSpectral-MAE.

Modules:
  1. SpectralHarmonicTokenizer (SHT)
  2. ScaleSpectralPositionalEncoding (SSPE)
  3. AtmosphericAbsorptionMasking (AAM)
  4. EndmemberConstrainedSelfAttention (ECSA)
  5. PhenologyConditionedLoRA (Ph-LoRA)
  6. FoundationAugmentedSpectralUnmixing (FASU)
  7. ReflectanceNormalizedReconstructionLoss (RNRL)
"""

from __future__ import annotations

import math
from typing import Dict, Optional, Sequence, Tuple

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

from src.bharatspectral_mae.physics import (
    CANONICAL_BUCKETS,
    PHENOLOGY_SEASONS,
    SECONDARY_AAM_WINDOWS_NM,
    TOTAL_HARMONIC_TOKENS,
)


def _fourier_encode_1d(values: torch.Tensor, num_freqs: int, min_period: float, max_period: float) -> torch.Tensor:
    """Encode scalar tensor (...) -> (..., 2 * num_freqs) multi-scale sin/cos features."""
    freqs = torch.logspace(
        math.log10(1.0 / max_period),
        math.log10(1.0 / min_period),
        steps=num_freqs,
        device=values.device,
        dtype=values.dtype,
    )
    angles = values.unsqueeze(-1) * (2.0 * math.pi * freqs)
    return torch.cat([torch.sin(angles), torch.cos(angles)], dim=-1)


class SpectralHarmonicTokenizer(nn.Module):
    """
    1. Spectral Harmonic Tokenizer (SHT)

    Converts arbitrary sensor cubes (B, Bands, H, W) into a unified physical token grid
    of shape (B, N_harm * gh * gw, d_model) using sensor-specific harmonic projection
    matrices (dense across 680-750 nm Red-Edge and 2050-2350 nm SWIR, coarser across
    continuum plateaus), preserving local spatial context via a shared spatial conv stem.
    """

    def __init__(self, d_model: int, spatial_grid: int = 2, n_harm: int = TOTAL_HARMONIC_TOKENS):
        super().__init__()
        self.d_model = d_model
        self.spatial_grid = spatial_grid
        self.n_harm = n_harm
        # Shared 2D local spatial context extractor per harmonic channel
        self.spatial_dw = nn.Conv2d(n_harm, n_harm, kernel_size=3, padding=1, groups=n_harm)
        # Dual-feature projection: (harmonic reflectance mean, local spatial contrast) -> d_model
        self.token_proj = nn.Sequential(
            nn.Linear(2, d_model),
            nn.GELU(),
            nn.Linear(d_model, d_model),
        )
        self.norm = nn.LayerNorm(d_model)

    def forward(
        self,
        x: torch.Tensor,
        proj_matrix: torch.Tensor,
        spatial_grid_override: Optional[int] = None,
    ) -> Tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        """
        Args:
            x: (B, Bands, H, W) reflectance in [0, 1]
            proj_matrix: (Bands, N_harm) float32 harmonic averaging weights
        Returns:
            tokens: (B, N_harm * gh * gw, d_model)
            harm_grid: (B, N_harm, gh, gw) pooled harmonic reflectance targets
            grid_hw: tensor [gh, gw]
        """
        bsz, bands, h, w = x.shape
        if proj_matrix.dim() == 3:
            # Per-batch not expected here; take first if batched
            proj_matrix = proj_matrix[0]
        # (B, N_harm, H, W)
        harm = torch.einsum("bchw,ck->bkhw", x, proj_matrix.to(dtype=x.dtype, device=x.device))

        # Local spatial texture contrast relative to patch center/neighbors
        if h >= 3 and w >= 3:
            spatial_ctx = self.spatial_dw(harm)
        else:
            spatial_ctx = harm

        grid = spatial_grid_override or self.spatial_grid
        gh = 1 if h == 1 else min(grid, h)
        gw = 1 if w == 1 else min(grid, w)

        harm_pooled = F.adaptive_avg_pool2d(harm, (gh, gw))        # (B, N_harm, gh, gw)
        ctx_pooled = F.adaptive_avg_pool2d(spatial_ctx, (gh, gw))  # (B, N_harm, gh, gw)

        # Reshape to (B, N_harm * gh * gw, 2)
        feat = torch.stack([harm_pooled, ctx_pooled], dim=-1)
        feat = feat.reshape(bsz, self.n_harm * gh * gw, 2)
        tokens = self.norm(self.token_proj(feat))
        return tokens, harm_pooled, torch.tensor([gh, gw], device=x.device, dtype=torch.long)


class ScaleSpectralPositionalEncoding(nn.Module):
    """
    2. Scale-Spectral Positional Encoding (SSPE)

    Jointly encodes spectral center wavelength (nm), spectral bin width (nm),
    sensor ground sampling distance (log GSD_m), physical spatial offsets (meters),
    and local patch mixture entropy proxy.
    """

    def __init__(self, d_model: int, num_freqs: int = 8):
        super().__init__()
        self.d_model = d_model
        self.num_freqs = num_freqs
        # 5 encoded scalars -> 5 * 2 * num_freqs features
        in_dim = 5 * 2 * num_freqs
        self.mlp = nn.Sequential(
            nn.Linear(in_dim, d_model),
            nn.GELU(),
            nn.Linear(d_model, d_model),
        )
        # Continuous band-query encoder for sensor-agnostic wavelength reconstruction
        self.band_mlp = nn.Sequential(
            nn.Linear(2 * 2 * num_freqs, d_model),
            nn.GELU(),
            nn.Linear(d_model, d_model),
        )

    def forward(
        self,
        centers_nm: torch.Tensor,
        widths_nm: torch.Tensor,
        gsd_m: torch.Tensor,
        gh: int,
        gw: int,
        entropy_proxy: Optional[torch.Tensor] = None,
    ) -> torch.Tensor:
        """
        Args:
            centers_nm: (N_harm,) or (B, N_harm)
            widths_nm:  (N_harm,) or (B, N_harm)
            gsd_m:      (B,) scalar GSD in meters
            gh, gw:     spatial grid dimensions
            entropy_proxy: optional (B,) spectral variance/entropy scalar
        Returns:
            pos_emb: (B, N_harm * gh * gw, d_model)
        """
        if centers_nm.dim() == 1:
            centers_nm = centers_nm.unsqueeze(0).expand(gsd_m.shape[0], -1)
        if widths_nm.dim() == 1:
            widths_nm = widths_nm.unsqueeze(0).expand(gsd_m.shape[0], -1)

        bsz, n_harm = centers_nm.shape
        device, dtype = centers_nm.device, centers_nm.dtype

        # Spatial physical coordinates in meters relative to patch center
        ys = torch.linspace(-0.5, 0.5, steps=gh, device=device, dtype=dtype)
        xs = torch.linspace(-0.5, 0.5, steps=gw, device=device, dtype=dtype)
        yy, xx = torch.meshgrid(ys, xs, indexing="ij")
        yy_flat = yy.reshape(1, 1, gh * gw).expand(bsz, n_harm, -1)
        xx_flat = xx.reshape(1, 1, gh * gw).expand(bsz, n_harm, -1)

        gsd_exp = gsd_m.to(dtype=dtype).reshape(bsz, 1, 1).expand(-1, n_harm, gh * gw)
        y_meters = yy_flat * gsd_exp * 3.0
        x_meters = xx_flat * gsd_exp * 3.0
        log_gsd = torch.log(gsd_exp.clamp_min(0.5))

        lam = centers_nm.unsqueeze(-1).expand(-1, -1, gh * gw)
        dlam = widths_nm.unsqueeze(-1).expand(-1, -1, gh * gw)

        if entropy_proxy is None:
            ent = torch.zeros_like(log_gsd)
        else:
            ent = entropy_proxy.to(dtype=dtype).reshape(bsz, 1, 1).expand_as(log_gsd)

        # Combine bandwidth + entropy scale modulation
        scale_feat = log_gsd + 0.25 * ent

        enc = torch.cat([
            _fourier_encode_1d(lam, self.num_freqs, min_period=10.0, max_period=2500.0),
            _fourier_encode_1d(dlam, self.num_freqs, min_period=2.0, max_period=400.0),
            _fourier_encode_1d(scale_feat, self.num_freqs, min_period=0.25, max_period=12.0),
            _fourier_encode_1d(y_meters, self.num_freqs, min_period=2.0, max_period=600.0),
            _fourier_encode_1d(x_meters, self.num_freqs, min_period=2.0, max_period=600.0),
        ], dim=-1)  # (B, N_harm, gh*gw, in_dim)

        pos = self.mlp(enc.reshape(bsz, n_harm * gh * gw, -1))
        return pos

    def encode_wavelength_queries(
        self,
        wavelengths_nm: torch.Tensor,
        fwhm_nm: torch.Tensor,
    ) -> torch.Tensor:
        """Encode arbitrary target sensor band wavelengths (Bands,) -> (1, Bands, d_model)."""
        if wavelengths_nm.dim() == 1:
            wavelengths_nm = wavelengths_nm.unsqueeze(0)
        if fwhm_nm.dim() == 0:
            fwhm_nm = fwhm_nm.reshape(1, 1).expand_as(wavelengths_nm)
        elif fwhm_nm.dim() == 1:
            fwhm_nm = fwhm_nm.unsqueeze(0)

        enc = torch.cat([
            _fourier_encode_1d(wavelengths_nm, self.num_freqs, min_period=10.0, max_period=2500.0),
            _fourier_encode_1d(fwhm_nm, self.num_freqs, min_period=1.0, max_period=100.0),
        ], dim=-1)
        return self.band_mlp(enc)


class AtmosphericAbsorptionMasking(nn.Module):
    """
    3. Atmospheric Absorption Masking (AAM)

    Generates structured radiative-transfer pretraining masks:
    - Permanently excludes opaque water-vapor / CO2 channels from reconstruction targets.
    - Probabilistically drops contiguous transition shoulders (925-965 nm, 1110-1160 nm,
      and 1300-1350 / 1450-1500 / 1750-1800 / 1950-2020 nm wings) before filling the
      remaining quota up to mask_ratio.
    """

    def __init__(
        self,
        mask_ratio: float = 0.75,
        p_structured_shoulder: float = 0.65,
        enable_structured_aam: bool = True,
    ):
        super().__init__()
        self.mask_ratio = float(mask_ratio)
        self.p_structured_shoulder = float(p_structured_shoulder)
        self.enable_structured_aam = bool(enable_structured_aam)

    @torch.no_grad()
    def generate_masks(
        self,
        batch_size: int,
        centers_nm: torch.Tensor,
        token_valid: torch.Tensor,
        gh: int,
        gw: int,
        device: torch.device,
    ) -> torch.Tensor:
        """
        Returns boolean mask of shape (B, N_harm * gh * gw) where True = MASKED
        (hidden from encoder). Invalid atmospheric gap tokens are always masked.
        """
        n_harm = centers_nm.shape[0]
        n_spatial = gh * gw
        n_tokens = n_harm * n_spatial

        # Valid harmonic tokens replicated across spatial positions
        valid_harm = token_valid.to(device=device, dtype=torch.bool)
        valid_tok = valid_harm.unsqueeze(-1).expand(n_harm, n_spatial).reshape(n_tokens)

        masks = torch.ones((batch_size, n_tokens), dtype=torch.bool, device=device)

        shoulder_windows = SECONDARY_AAM_WINDOWS_NM + (
            (1300.0, 1350.0),
            (1450.0, 1500.0),
            (1750.0, 1800.0),
            (1950.0, 2020.0),
        )
        c_dev = centers_nm.to(device=device)

        valid_indices = torch.where(valid_tok)[0]
        n_valid = int(valid_indices.numel())
        if n_valid == 0:
            return masks

        target_keep = max(4, int(round(n_valid * (1.0 - self.mask_ratio))))

        for b in range(batch_size):
            # Candidate scores: lower score => kept visible; higher score => masked
            scores = torch.rand(n_tokens, device=device)
            if self.enable_structured_aam and torch.rand(1, device=device).item() < self.p_structured_shoulder:
                # Pick 1-2 atmospheric shoulder windows to prioritize masking out
                for lo, hi in shoulder_windows:
                    if torch.rand(1, device=device).item() < 0.5:
                        in_win = (c_dev >= lo) & (c_dev <= hi)
                        in_win_tok = in_win.unsqueeze(-1).expand(n_harm, n_spatial).reshape(n_tokens)
                        scores[in_win_tok] += 2.0

            # Force invalid atmospheric tokens to highest score so they stay masked
            scores[~valid_tok] = 1e6
            # Keep lowest `target_keep` valid tokens visible (mask = False)
            _, order = torch.sort(scores, descending=False)
            keep_idx = order[:target_keep]
            masks[b, keep_idx] = False

        return masks


class PhenologyConditionedLoRALinear(nn.Module):
    """
    6. Phenology-Conditioned Low-Rank Adaptation (Ph-LoRA)

    Wraps an nn.Linear layer with rank-r low-rank updates dynamically gated by
    season (Kharif/Rabi/Zaid/Unknown) and cyclic day-of-year (DOY) embeddings.
    """

    def __init__(
        self,
        base_linear: nn.Linear,
        rank: int = 8,
        lora_alpha: float = 16.0,
        num_seasons: int = len(PHENOLOGY_SEASONS),
        enable_lora: bool = True,
    ):
        super().__init__()
        self.base = base_linear
        self.rank = rank
        self.scaling = lora_alpha / float(max(rank, 1))
        self.enable_lora = enable_lora

        in_f = base_linear.in_features
        out_f = base_linear.out_features

        self.lora_a = nn.Parameter(torch.randn(rank, in_f) * (1.0 / math.sqrt(in_f)))
        self.lora_b = nn.Parameter(torch.zeros(out_f, rank))
        # Phenology conditioner: season embedding + sin/cos(2*pi*doy) -> rank gate
        self.season_emb = nn.Embedding(num_seasons, 16)
        self.gate_mlp = nn.Sequential(
            nn.Linear(18, 32),
            nn.SiLU(),
            nn.Linear(32, rank),
        )
        nn.init.zeros_(self.gate_mlp[-1].weight)
        nn.init.zeros_(self.gate_mlp[-1].bias)

    def forward(
        self,
        x: torch.Tensor,
        season_id: Optional[torch.Tensor] = None,
        doy_norm: Optional[torch.Tensor] = None,
    ) -> torch.Tensor:
        out = self.base(x)
        if not self.enable_lora:
            return out

        bsz = x.shape[0]
        if season_id is None:
            season_id = torch.full((bsz,), PHENOLOGY_SEASONS["unknown"], dtype=torch.long, device=x.device)
        if doy_norm is None:
            doy_norm = torch.zeros((bsz,), dtype=x.dtype, device=x.device)

        s_vec = self.season_emb(season_id.to(device=x.device)).to(dtype=x.dtype)
        angle = 2.0 * math.pi * doy_norm.to(device=x.device, dtype=x.dtype).unsqueeze(-1)
        pheno_in = torch.cat([s_vec, torch.sin(angle), torch.cos(angle)], dim=-1)
        gate = 1.0 + torch.tanh(self.gate_mlp(pheno_in))  # (B, rank)

        low = F.linear(x, self.lora_a)  # (B, ..., rank)
        if low.dim() == 3:
            low = low * gate.unsqueeze(1)
        else:
            low = low * gate
        delta = F.linear(low, self.lora_b) * self.scaling
        return out + delta


class EndmemberConstrainedSelfAttention(nn.Module):
    """
    4. Endmember-Constrained Self-Attention (ECSA) Block

    Transformer encoder block that regularizes attention weights using a soft
    physical material prototype similarity prior, encouraging tokens belonging to
    similar crop/soil/water endmembers to attend across fragmented Indian field boundaries.
    """

    def __init__(
        self,
        d_model: int,
        num_heads: int = 4,
        mlp_ratio: float = 2.0,
        num_endmembers: int = len(CANONICAL_BUCKETS),
        dropout: float = 0.0,
        enable_ecsa: bool = True,
        lora_rank: int = 0,
    ):
        super().__init__()
        if d_model % num_heads != 0:
            raise ValueError(f"d_model ({d_model}) must be divisible by num_heads ({num_heads})")
        self.d_model = d_model
        self.num_heads = num_heads
        self.head_dim = d_model // num_heads
        self.enable_ecsa = enable_ecsa
        self.use_lora = lora_rank > 0

        self.norm1 = nn.LayerNorm(d_model)
        qkv_base = nn.Linear(d_model, d_model * 3)
        proj_base = nn.Linear(d_model, d_model)
        if self.use_lora:
            self.qkv = PhenologyConditionedLoRALinear(qkv_base, rank=lora_rank)
            self.proj = PhenologyConditionedLoRALinear(proj_base, rank=lora_rank)
        else:
            self.qkv = qkv_base
            self.proj = proj_base

        # Endmember prototype projection for physical attention prior
        self.endmember_proj = nn.Linear(d_model, num_endmembers)
        self.prior_scale = nn.Parameter(torch.full((1, num_heads, 1, 1), 0.5))

        self.attn_drop = nn.Dropout(dropout)
        self.norm2 = nn.LayerNorm(d_model)
        hidden = int(d_model * mlp_ratio)
        self.mlp = nn.Sequential(
            nn.Linear(d_model, hidden),
            nn.GELU(),
            nn.Dropout(dropout),
            nn.Linear(hidden, d_model),
            nn.Dropout(dropout),
        )

    def compute_attention_prior(self, x_norm: torch.Tensor) -> torch.Tensor:
        """Return pairwise physical endmember similarity matrix of shape (B, 1, N, N)."""
        proto_probs = F.softmax(self.endmember_proj(x_norm), dim=-1)  # (B, N, K)
        proto_unit = F.normalize(proto_probs, p=2, dim=-1)
        sim = torch.bmm(proto_unit, proto_unit.transpose(1, 2))       # (B, N, N) in [0, 1]
        return sim.unsqueeze(1)

    def forward(
        self,
        x: torch.Tensor,
        season_id: Optional[torch.Tensor] = None,
        doy_norm: Optional[torch.Tensor] = None,
    ) -> torch.Tensor:
        bsz, n_tok, c = x.shape
        x_norm = self.norm1(x)

        if self.use_lora:
            qkv = self.qkv(x_norm, season_id=season_id, doy_norm=doy_norm)
        else:
            qkv = self.qkv(x_norm)
        qkv = qkv.reshape(bsz, n_tok, 3, self.num_heads, self.head_dim).permute(2, 0, 3, 1, 4)
        q, k, v = qkv[0], qkv[1], qkv[2]  # (B, H, N, D_h)

        attn_logits = torch.matmul(q, k.transpose(-2, -1)) / math.sqrt(self.head_dim)
        if self.enable_ecsa:
            phys_prior = self.compute_attention_prior(x_norm)
            attn_logits = attn_logits + self.prior_scale * phys_prior

        attn = F.softmax(attn_logits, dim=-1)
        attn = self.attn_drop(attn)
        out = torch.matmul(attn, v).transpose(1, 2).reshape(bsz, n_tok, c)
        if self.use_lora:
            out = self.proj(out, season_id=season_id, doy_norm=doy_norm)
        else:
            out = self.proj(out)

        x = x + out
        x = x + self.mlp(self.norm2(x))
        return x


class FoundationAugmentedSpectralUnmixing(nn.Module):
    """
    7. Foundation-Augmented Spectral Unmixing (FASU)

    Predicts strictly constrained sub-pixel endmember abundances (alpha >= 0, sum == 1)
    from pretrained MAE latent representations, plus a bounded non-linear canopy
    scattering residual over any sensor's reference endmember dictionary.
    """

    def __init__(self, d_model: int, num_endmembers: int = len(CANONICAL_BUCKETS)):
        super().__init__()
        self.num_endmembers = num_endmembers
        self.abundance_head = nn.Sequential(
            nn.LayerNorm(d_model),
            nn.Linear(d_model, d_model),
            nn.GELU(),
            nn.Linear(d_model, num_endmembers),
        )
        # Non-linear scattering corrector conditioned on latent + wavelength queries
        self.nonlinear_proj = nn.Sequential(
            nn.Linear(d_model, d_model),
            nn.GELU(),
        )
        self.max_nonlinear_delta = 0.08

    def forward(
        self,
        latent_pooled: torch.Tensor,
        endmember_matrix: torch.Tensor,
        band_queries: Optional[torch.Tensor] = None,
    ) -> Dict[str, torch.Tensor]:
        """
        Args:
            latent_pooled: (B, d_model)
            endmember_matrix: (K, Bands) physical endmembers on current sensor grid
            band_queries: optional (1, Bands, d_model) SSPE band embeddings
        Returns:
            dict with 'abundances' (B, K), 'linear_recon' (B, Bands),
            'nonlinear_residual' (B, Bands), 'full_recon' (B, Bands)
        """
        logits = self.abundance_head(latent_pooled)
        abundances = F.softmax(logits, dim=-1)  # Strictly >= 0 and sum == 1

        em = endmember_matrix.to(device=latent_pooled.device, dtype=latent_pooled.dtype)
        linear_recon = torch.matmul(abundances, em)  # (B, Bands)

        if band_queries is not None:
            lat_nl = self.nonlinear_proj(latent_pooled)  # (B, d_model)
            q = band_queries.to(device=latent_pooled.device, dtype=latent_pooled.dtype)
            raw_nl = torch.einsum("bd,ncd->bc", lat_nl, q) / math.sqrt(lat_nl.shape[-1])
            nonlinear_residual = self.max_nonlinear_delta * torch.tanh(raw_nl)
        else:
            nonlinear_residual = torch.zeros_like(linear_recon)

        full_recon = torch.clamp(linear_recon + nonlinear_residual, 0.0, 1.0)
        return {
            "abundances": abundances,
            "linear_recon": linear_recon,
            "nonlinear_residual": nonlinear_residual,
            "full_recon": full_recon,
        }


class ReflectanceNormalizedReconstructionLoss(nn.Module):
    """
    5. Reflectance-Normalized Reconstruction Loss (RNRL)

    Normalizes masked spectral reconstruction error by target reflectance magnitude
    so low-reflectance aquatic/SWIR mineral signatures (<5% reflectance) receive
    balanced gradient signal alongside bright soil/canopy bands.
    """

    def __init__(
        self,
        gamma: float = 0.75,
        min_refl: float = 0.02,
        sad_weight: float = 0.15,
        enable_rnrl: bool = True,
    ):
        super().__init__()
        self.gamma = float(gamma)
        self.min_refl = float(min_refl)
        self.sad_weight = float(sad_weight)
        self.enable_rnrl = bool(enable_rnrl)

    def forward(
        self,
        pred: torch.Tensor,
        target: torch.Tensor,
        eval_mask: torch.Tensor,
    ) -> Tuple[torch.Tensor, Dict[str, float]]:
        """
        Args:
            pred: (B, Bands) reconstructed center-pixel or pooled spectrum
            target: (B, Bands) ground-truth spectrum in [0, 1]
            eval_mask: (B, Bands) bool (True = masked clean band included in loss)
        """
        mask_f = eval_mask.to(dtype=pred.dtype)
        denom = mask_f.sum().clamp_min(1.0)
        sq_err = (pred - target) ** 2

        if self.enable_rnrl:
            # Inverse magnitude weighting clamped smoothly & mean-normalized over valid bands
            raw_w = 1.0 / (target.detach().clamp(self.min_refl, 1.0) ** self.gamma)
            # Normalize per-sample so total effective weight equals mask count
            sample_w_sum = (raw_w * mask_f).sum(dim=-1, keepdim=True).clamp_min(1e-6)
            sample_m_sum = mask_f.sum(dim=-1, keepdim=True).clamp_min(1.0)
            weights = raw_w * (sample_m_sum / sample_w_sum)
            recon_loss = (weights * sq_err * mask_f).sum() / denom
        else:
            recon_loss = (sq_err * mask_f).sum() / denom

        # Spectral Angle Divergence (SAD) on masked bands
        p_m = pred * mask_f
        t_m = target * mask_f
        dot = (p_m * t_m).sum(dim=-1)
        norms = (torch.norm(p_m, p=2, dim=-1) * torch.norm(t_m, p=2, dim=-1)).clamp_min(1e-6)
        cos_sim = torch.clamp(dot / norms, -1.0 + 1e-6, 1.0 - 1e-6)
        sad = torch.acos(cos_sim).mean()

        total = recon_loss + self.sad_weight * sad

        # Track water/low-reflectance subset RMSE (<0.08 reflectance) for ablation proof
        low_mask = eval_mask & (target < 0.08)
        if low_mask.any():
            low_rmse = torch.sqrt(sq_err[low_mask].mean()).item()
        else:
            low_rmse = 0.0

        metrics = {
            "recon_loss": float(recon_loss.detach().item()),
            "sad_rad": float(sad.detach().item()),
            "low_refl_rmse": float(low_rmse),
        }
        return total, metrics
