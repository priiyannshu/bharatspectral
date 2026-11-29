"""
BharatSpectral-MAE — Path B Physics-Informed Spectral Foundation Model Package.

Implements the 7 architectural innovations for multi-sensor Indian hyperspectral
Earth observation:
  1. SHT    — Spectral Harmonic Tokenizer
  2. SSPE   — Scale-Spectral Positional Encoding
  3. AAM    — Atmospheric Absorption Masking
  4. ECSA   — Endmember-Constrained Self-Attention
  5. RNRL   — Reflectance-Normalized Reconstruction Loss
  6. Ph-LoRA — Phenology-Conditioned Low-Rank Adaptation
  7. FASU   — Foundation-Augmented Spectral Unmixing
"""

from src.bharatspectral_mae.physics import (
    AAM_WINDOWS_NM,
    CANONICAL_BUCKETS,
    PHENOLOGY_SEASONS,
    SENSOR_SPECS,
    harmonic_band_groups,
    infer_phenology_from_iso_date,
    load_canonical_endmember_matrix,
)
from src.bharatspectral_mae.model import (
    BharatSpectralMAE,
    EdgeStudentUnmixer,
    MAEConfig,
    build_bharatspectral_mae,
)

__all__ = [
    "AAM_WINDOWS_NM",
    "CANONICAL_BUCKETS",
    "PHENOLOGY_SEASONS",
    "SENSOR_SPECS",
    "harmonic_band_groups",
    "infer_phenology_from_iso_date",
    "load_canonical_endmember_matrix",
    "BharatSpectralMAE",
    "EdgeStudentUnmixer",
    "MAEConfig",
    "build_bharatspectral_mae",
]
