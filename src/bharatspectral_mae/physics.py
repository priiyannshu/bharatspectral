"""
physics.py - Physical Spectroscopy Constants, Multi-Sensor Grids & Harmonic Spectral Regions.

Kept strictly aligned with src/gis_spectroscopy/wavelength_utils.py and
src/gis_spectroscopy/linear_unmixing.py without modifying Path A files.
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np

# Standard Atmospheric Absorption Masking (AAM) water vapor / CO2 windows (nm)
AAM_WINDOWS_NM: Tuple[Tuple[float, float], ...] = (
    (1350.0, 1450.0),
    (1800.0, 1950.0),
)

# Secondary weaker O2/H2O bands usable for stochastic AAM perturbation during pre-training
SECONDARY_AAM_WINDOWS_NM: Tuple[Tuple[float, float], ...] = (
    (925.0, 965.0),
    (1110.0, 1160.0),
)

CANONICAL_BUCKETS: Tuple[str, ...] = (
    "healthy_crop",
    "stressed_crop",
    "exposed_soil",
    "dry_residue",
    "standing_water",
    "shade",
)

PHENOLOGY_SEASONS: Dict[str, int] = {
    "kharif": 0,   # June - October
    "rabi": 1,     # October - March
    "zaid": 2,     # March - June
    "unknown": 3,
}

# Harmonic spectral regions defining SHT resolution density:
# Diagnostic biochemical/mineral zones get finer sub-token chunking than broad plateaus.
HARMONIC_REGIONS: Tuple[Tuple[str, float, float, int], ...] = (
    # (name, start_nm, end_nm, target_subtokens)
    ("blue_green_pigment", 370.0, 560.0, 3),
    ("chlorophyll_red_well", 560.0, 665.0, 3),
    ("red_edge_diagnostic", 665.0, 765.0, 6),      # High density across 680-750 nm Red-Edge
    ("nir_plateau", 765.0, 920.0, 2),
    ("canopy_water_970", 920.0, 1050.0, 3),        # High density around 970 nm liquid water
    ("swir1_continuum", 1050.0, 1350.0, 3),
    ("aam_gap_1", 1350.0, 1450.0, 1),
    ("swir1_moisture", 1450.0, 1800.0, 4),
    ("aam_gap_2", 1800.0, 1950.0, 1),
    ("swir2_cellulose_lignin", 1950.0, 2180.0, 5), # High density for 2100 nm stubble/cellulose
    ("swir2_clay_mineral", 2180.0, 2360.0, 5),     # High density for 2200 nm clay Al-OH / smectite
    ("swir2_tail", 2360.0, 2550.0, 2),
)

TOTAL_HARMONIC_TOKENS: int = sum(region[3] for region in HARMONIC_REGIONS)


@dataclass(frozen=True)
class SensorSpec:
    name: str
    sensor_id: int
    total_bands: int
    gsd_m: float
    fwhm_nm: float
    wavelengths_nm: np.ndarray


SENSOR_SPECS: Dict[str, SensorSpec] = {
    "aviris_ng": SensorSpec(
        name="AVIRIS-NG India",
        sensor_id=0,
        total_bands=425,
        gsd_m=4.8,
        fwhm_nm=5.0,
        wavelengths_nm=np.round(np.linspace(380.0, 2510.0, 425), 2),
    ),
    "emit": SensorSpec(
        name="NASA EMIT",
        sensor_id=1,
        total_bands=285,
        gsd_m=60.0,
        fwhm_nm=7.4,
        wavelengths_nm=np.round(np.linspace(381.0, 2493.0, 285), 2),
    ),
    "hysis": SensorSpec(
        name="ISRO HysIS",
        sensor_id=2,
        total_bands=320,
        gsd_m=30.0,
        fwhm_nm=10.0,
        wavelengths_nm=np.unique(
            np.concatenate([
                np.round(np.linspace(400.0, 950.0, 64), 2),
                np.round(np.linspace(900.0, 2500.0, 256), 2),
            ])
        ),
    ),
    "indian_pines": SensorSpec(
        name="Indian Pines (1992)",
        sensor_id=3,
        total_bands=200,
        gsd_m=20.0,
        fwhm_nm=10.0,
        wavelengths_nm=np.round(np.linspace(400.0, 2500.0, 200), 2),
    ),
}


def compute_aam_valid_mask(
    wavelengths_nm: Sequence[float],
    windows: Sequence[Tuple[float, float]] = AAM_WINDOWS_NM,
) -> np.ndarray:
    """Return boolean mask where True denotes clean atmospheric-window bands."""
    wls = np.asarray(wavelengths_nm, dtype=np.float64)
    mask = np.isfinite(wls)
    for lo, hi in windows:
        mask &= (wls < lo) | (wls > hi)
    return mask


def harmonic_band_groups(
    wavelengths_nm: Sequence[float],
    valid_mask: Optional[Sequence[bool]] = None,
) -> List[Dict[str, object]]:
    """
    Partition an arbitrary sensor's wavelength grid into TOTAL_HARMONIC_TOKENS fixed
    physical harmonic tokens (finer across Red-Edge/SWIR biochemical features,
    coarser across continuum plateaus).

    Returns a deterministic list of dicts of length TOTAL_HARMONIC_TOKENS:
      - 'indices': np.ndarray of band indices falling in that harmonic bin
      - 'center_nm': float
      - 'bandwidth_nm': float
      - 'is_valid': bool (False if bin is empty or completely inside AAM gaps)
      - 'region': str
    """
    wls = np.asarray(wavelengths_nm, dtype=np.float64)
    if valid_mask is None:
        clean = compute_aam_valid_mask(wls)
    else:
        clean = np.asarray(valid_mask, dtype=bool) & compute_aam_valid_mask(wls)

    groups: List[Dict[str, object]] = []
    for region_name, start_nm, end_nm, n_sub in HARMONIC_REGIONS:
        edges = np.linspace(start_nm, end_nm, n_sub + 1)
        is_aam_region = region_name.startswith("aam_gap")
        for i in range(n_sub):
            lo, hi = float(edges[i]), float(edges[i + 1])
            if i == n_sub - 1:
                in_bin = (wls >= lo) & (wls <= hi)
            else:
                in_bin = (wls >= lo) & (wls < hi)
            if not is_aam_region:
                valid_idx = np.where(in_bin & clean)[0]
            else:
                valid_idx = np.where(in_bin)[0]

            center = 0.5 * (lo + hi)
            bw = max(hi - lo, 1.0)
            groups.append({
                "indices": valid_idx.astype(np.int64),
                "center_nm": float(center),
                "bandwidth_nm": float(bw),
                "is_valid": bool((not is_aam_region) and len(valid_idx) > 0),
                "region": region_name,
            })
    return groups


def build_harmonic_projection_matrix(
    wavelengths_nm: Sequence[float],
    valid_mask: Optional[Sequence[bool]] = None,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """
    Construct sensor-specific linear aggregation matrix P of shape
    (Bands, TOTAL_HARMONIC_TOKENS) where each column averages valid bands in that
    harmonic bin, enabling O(1) sensor-agnostic tokenization inside PyTorch & ONNX.

    Returns:
      proj_matrix: (Bands, TOTAL_HARMONIC_TOKENS) float32
      token_valid: (TOTAL_HARMONIC_TOKENS,) bool
      centers_nm:  (TOTAL_HARMONIC_TOKENS,) float32
      widths_nm:   (TOTAL_HARMONIC_TOKENS,) float32
    """
    wls = np.asarray(wavelengths_nm, dtype=np.float64)
    groups = harmonic_band_groups(wls, valid_mask=valid_mask)
    n_bands = len(wls)
    n_tok = len(groups)
    proj = np.zeros((n_bands, n_tok), dtype=np.float32)
    tok_valid = np.zeros((n_tok,), dtype=bool)
    centers = np.zeros((n_tok,), dtype=np.float32)
    widths = np.zeros((n_tok,), dtype=np.float32)

    for j, g in enumerate(groups):
        idx = g["indices"]
        centers[j] = float(g["center_nm"])
        widths[j] = float(g["bandwidth_nm"])
        tok_valid[j] = bool(g["is_valid"])
        if len(idx) > 0 and g["is_valid"]:
            proj[idx, j] = 1.0 / float(len(idx))
    return proj, tok_valid, centers, widths


def infer_phenology_from_iso_date(date_str: Optional[str]) -> Tuple[int, float]:
    """
    Map an ISO timestamp or YYYY-MM-DD string to Indian crop season ID
    (0=Kharif, 1=Rabi, 2=Zaid, 3=Unknown) and normalized day-of-year [0, 1).
    """
    if not date_str:
        return PHENOLOGY_SEASONS["unknown"], 0.0
    try:
        # Handle YYYY-MM-DD or YYYYMMDD or ISO timestamps
        clean = str(date_str).strip()
        if len(clean) >= 8 and clean[:8].isdigit():
            month = int(clean[4:6])
            day = int(clean[6:8])
        else:
            parts = clean.split("T")[0].split("-")
            month = int(parts[1])
            day = int(parts[2])
        doy = max(1, min(365, (month - 1) * 30 + day))
        doy_norm = float(doy - 1) / 365.0
        if 6 <= month <= 10:
            # Oct overlap: early Oct Kharif harvest, late Oct Rabi sowing
            season = PHENOLOGY_SEASONS["rabi"] if (month == 10 and day >= 20) else PHENOLOGY_SEASONS["kharif"]
        elif month >= 11 or month <= 2 or (month == 3 and day <= 15):
            season = PHENOLOGY_SEASONS["rabi"]
        else:
            season = PHENOLOGY_SEASONS["zaid"]
        return season, doy_norm
    except Exception:
        return PHENOLOGY_SEASONS["unknown"], 0.0


def load_canonical_endmember_matrix(
    target_wavelengths_nm: Sequence[float],
    endmember_json_path: str | Path = "data/processed/spectral_libraries/endmembers_india.json",
) -> Tuple[np.ndarray, List[str]]:
    """
    Load endmembers_india.json, resample to target_wavelengths_nm, and aggregate
    into the 6 canonical abundance buckets (healthy_crop, stressed_crop, exposed_soil,
    dry_residue, standing_water, shade) as shape (6, Bands) float32 matrix.
    """
    target_wls = np.asarray(target_wavelengths_nm, dtype=np.float64)
    path = Path(endmember_json_path)
    if not path.exists():
        # Deterministic physical fallback endmembers if file is missing in isolated test envs
        return _synthetic_canonical_endmembers(target_wls), list(CANONICAL_BUCKETS)

    with path.open("r", encoding="utf-8") as f:
        lib = json.load(f)

    src_wls = np.asarray(lib.get("wavelengths", []), dtype=np.float64)
    raw_endmembers = lib.get("endmembers", {})

    bucket_curves: Dict[str, List[np.ndarray]] = {b: [] for b in CANONICAL_BUCKETS}
    for key, entry in raw_endmembers.items():
        if not isinstance(entry, dict) or "reflectance" not in entry:
            continue
        refl = np.asarray(entry["reflectance"], dtype=np.float64)
        if len(src_wls) == len(refl) and len(src_wls) > 1:
            interp = np.interp(target_wls, src_wls, refl)
        elif len(refl) == len(target_wls):
            interp = refl
        else:
            continue
        interp = np.clip(interp, 0.0, 1.0)
        cat = str(entry.get("category", "")).lower()
        name_text = f"{key} {entry.get('label', '')}".lower()
        matched = None
        for b in CANONICAL_BUCKETS:
            if cat == b or b in name_text:
                matched = b
                break
        if matched is None:
            if any(t in name_text for t in ("water", "wetland", "lake")):
                matched = "standing_water"
            elif any(t in name_text for t in ("residue", "stubble", "straw", "cellulose")):
                matched = "dry_residue"
            elif any(t in name_text for t in ("soil", "clay", "vertisol", "sand")):
                matched = "exposed_soil"
            elif any(t in name_text for t in ("stress", "chlorotic", "senesc")):
                matched = "stressed_crop"
            elif any(t in name_text for t in ("shade", "shadow")):
                matched = "shade"
            else:
                matched = "healthy_crop"
        bucket_curves[matched].append(interp)

    fallback = _synthetic_canonical_endmembers(target_wls)
    out = np.zeros((len(CANONICAL_BUCKETS), len(target_wls)), dtype=np.float32)
    for i, bucket in enumerate(CANONICAL_BUCKETS):
        if bucket == "shade":
            out[i] = np.full((len(target_wls),), 0.01, dtype=np.float32)
        elif bucket_curves[bucket]:
            out[i] = np.mean(np.stack(bucket_curves[bucket], axis=0), axis=0).astype(np.float32)
        else:
            out[i] = fallback[i]
    return out, list(CANONICAL_BUCKETS)


def _synthetic_canonical_endmembers(wls: np.ndarray) -> np.ndarray:
    """Physically plausible 6-bucket fallback endmembers over 380-2510 nm."""
    healthy = (
        0.04
        + 0.07 * np.exp(-0.5 * ((wls - 550.0) / 35.0) ** 2)
        + 0.40 / (1.0 + np.exp(-(wls - 712.0) / 14.0))
        - 0.24 / (1.0 + np.exp(-(wls - 1400.0) / 120.0))
        - 0.08 * np.exp(-0.5 * ((wls - 970.0) / 30.0) ** 2)
    )
    stressed = (
        0.06
        + 0.09 * np.exp(-0.5 * ((wls - 590.0) / 45.0) ** 2)
        + 0.24 / (1.0 + np.exp(-(wls - 702.0) / 16.0))
        - 0.12 / (1.0 + np.exp(-(wls - 1550.0) / 150.0))
    )
    soil = 0.08 + 0.24 * (1.0 - np.exp(-(wls - 380.0) / 700.0)) - 0.05 * np.exp(-0.5 * ((wls - 2205.0) / 25.0) ** 2)
    residue = 0.10 + 0.30 * (1.0 - np.exp(-(wls - 380.0) / 650.0)) - 0.07 * np.exp(-0.5 * ((wls - 2100.0) / 30.0) ** 2)
    water = 0.045 * np.exp(-(wls - 420.0) / 260.0) + 0.005
    shade = np.full_like(wls, 0.01)
    mat = np.stack([healthy, stressed, soil, residue, water, shade], axis=0)
    return np.clip(mat, 0.0, 1.0).astype(np.float32)
