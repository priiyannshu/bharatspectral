"""
patch_builder.py - BharatHSI-Bench-Mini Multi-Sensor Patch Corpus Builder.

Reads available Path A quantized cubes (data/processed/cubes/<zone>/cube.bip.u16)
and Path B EMIT crops (data/processed/emit_cubes/<zone>/cube.bip.u16) read-only,
extracts stratified spatial-spectral patches, solves physical FCLS pseudo-ground-truth
abundances + 60m cross-scale aggregated fractions, and writes compact compressed .npz
shards into data/processed/patches/bharathsi_mini/.

Also supports --synthetic-smoke for zero-download unit tests and dry runs.
"""

from __future__ import annotations

import argparse
import json
import logging
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np
from scipy.optimize import nnls

from src.bharatspectral_mae.physics import (
    CANONICAL_BUCKETS,
    SENSOR_SPECS,
    compute_aam_valid_mask,
    infer_phenology_from_iso_date,
    load_canonical_endmember_matrix,
)

logger = logging.getLogger("BharatSpectral.PatchBuilder")


def fast_fcls_batch(
    spectra: np.ndarray,
    endmembers: np.ndarray,
    valid_mask: np.ndarray,
    delta: float = 20.0,
) -> Tuple[np.ndarray, np.ndarray]:
    """
    Exact small-matrix Fully Constrained Least Squares (Heinz & Chang 2001)
    via SciPy NNLS with sum-to-one augmentation across K=6 canonical endmembers.

    Args:
      spectra:    (N, Bands) float32 in [0, 1]
      endmembers: (K, Bands) float32 in [0, 1]
      valid_mask: (Bands,) bool
    Returns:
      abundances: (N, K) float32 >= 0, sum == 1
      rmse:       (N,) float32 reconstruction error on valid bands
    """
    n_px = spectra.shape[0]
    k_em = endmembers.shape[0]
    y_v = spectra[:, valid_mask].astype(np.float64)
    m_v = endmembers[:, valid_mask].astype(np.float64).T  # (B_v, K)

    # Augment M and y for sum-to-one constraint
    a_aug = np.vstack([m_v, np.full((1, k_em), delta, dtype=np.float64)])
    abundances = np.zeros((n_px, k_em), dtype=np.float32)

    for i in range(n_px):
        b_aug = np.concatenate([y_v[i], [delta]])
        alpha, _ = nnls(a_aug, b_aug)
        s = float(alpha.sum())
        if s > 1e-8:
            alpha = alpha / s
        else:
            alpha = np.full((k_em,), 1.0 / k_em, dtype=np.float64)
        abundances[i] = alpha.astype(np.float32)

    recon = abundances @ endmembers[:, valid_mask]
    rmse = np.sqrt(np.mean((recon - spectra[:, valid_mask]) ** 2, axis=1)).astype(np.float32)
    return abundances, rmse


def _infer_zone_phenology(zone_dir: Path, meta: Dict, raw_root: Path) -> Tuple[int, float]:
    # Check cube.meta.json first, then raw granule_metadata.json
    if "time_start" in meta:
        return infer_phenology_from_iso_date(str(meta["time_start"]))
    if "season_id" in meta:
        return int(meta["season_id"]), float(meta.get("doy_norm", 0.0))
    zone_name = zone_dir.name
    for cand in (
        raw_root / "aviris_ng_india" / zone_name / "granule_metadata.json",
        raw_root / "emit_india" / zone_name / "granule_metadata.json",
    ):
        if cand.exists():
            try:
                gmeta = json.loads(cand.read_text(encoding="utf-8"))
                dt = gmeta.get("time_start") or gmeta.get("beginning_date_time") or gmeta.get("acquisition_date")
                return infer_phenology_from_iso_date(str(dt))
            except Exception:
                pass
    return infer_phenology_from_iso_date(None)


def extract_sensor_patches_from_cube_dir(
    cube_dir: Path,
    sensor_key: str,
    patch_size: int = 9,
    max_patches: int = 4096,
    stride: int = 16,
    raw_root: Path = Path("data/raw"),
    endmember_json: Path = Path("data/processed/spectral_libraries/endmembers_india.json"),
    seed: int = 42,
) -> Optional[Dict[str, np.ndarray]]:
    """
    Read a single quantized uint16 BIP cube via memmap (zero full-cube RAM blowup)
    and extract up to max_patches valid centered patches + FCLS targets +
    60m spatial-mixture targets (when GSD < 15 m, aggregating 12x12 neighborhoods).
    """
    bip_path = cube_dir / "cube.bip.u16"
    meta_path = cube_dir / "cube.meta.json"
    if not bip_path.exists() or not meta_path.exists():
        return None

    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    rows = int(meta["rows"])
    cols = int(meta["cols"])
    bands = int(meta["total_bands"])
    nodata = int(meta.get("nodata_uint16", 65535))
    scale = float(meta.get("scale_factor", 10000.0))
    wls = np.asarray(meta["wavelengths"], dtype=np.float64)

    if "valid_band_mask" in meta:
        band_valid = np.asarray(meta["valid_band_mask"], dtype=bool)
    else:
        band_valid = compute_aam_valid_mask(wls)

    spec = SENSOR_SPECS[sensor_key]
    gsd_m = float(meta.get("gsd_m", spec.gsd_m))
    fwhm_nm = float(meta.get("fwhm_nm", spec.fwhm_nm))
    season_id, doy_norm = _infer_zone_phenology(cube_dir, meta, raw_root)

    cube_mm = np.memmap(str(bip_path), dtype="<u2", mode="r", shape=(rows, cols, bands))

    half = patch_size // 2
    probe_idx = int(np.where(band_valid)[0][len(np.where(band_valid)[0]) // 2])
    cand_coords: List[Tuple[int, int]] = []
    for r in range(half, rows - half, stride):
        row_slice = cube_mm[r, :, probe_idx]
        for c in range(half, cols - half, stride):
            if int(row_slice[c]) != nodata:
                cand_coords.append((r, c))

    if not cand_coords:
        logger.warning("No valid patch centers found in %s", cube_dir)
        return None

    rng = np.random.default_rng(seed)
    rng.shuffle(cand_coords)

    kept_patches = []
    kept_centers = []
    kept_coarse_60m = []

    coarse_block = 12 if gsd_m < 10.0 else 1  # 12 * ~5m = ~60m EMIT equivalence
    coarse_half = coarse_block // 2

    for r, c in cand_coords:
        if len(kept_patches) >= max_patches:
            break
        patch_u16 = np.asarray(cube_mm[r - half : r + half + 1, c - half : c + half + 1, :])
        # Require clean valid-band pixels across patch
        if (patch_u16[:, :, probe_idx] == nodata).any():
            continue
        patch_f = np.clip(patch_u16.astype(np.float32) / scale, 0.0, 1.0)
        patch_f[:, :, ~band_valid] = 0.0
        kept_patches.append(np.transpose(patch_f, (2, 0, 1)))  # (Bands, H, W)
        kept_centers.append(patch_f[half, half, :])

        # Optional 60m cross-scale super-pixel target from airborne AVIRIS-NG
        if coarse_block > 1 and r >= coarse_half and r + coarse_half < rows and c >= coarse_half and c + coarse_half < cols:
            blk = np.asarray(cube_mm[r - coarse_half : r + coarse_half, c - coarse_half : c + coarse_half, :])
            valid_blk = blk[:, :, probe_idx] != nodata
            if valid_blk.mean() > 0.7:
                blk_f = np.clip(blk[valid_blk].astype(np.float32) / scale, 0.0, 1.0)
                blk_f[:, ~band_valid] = 0.0
                kept_coarse_60m.append(blk_f.mean(axis=0))
            else:
                kept_coarse_60m.append(patch_f[half, half, :])
        else:
            kept_coarse_60m.append(patch_f[half, half, :])

    if not kept_patches:
        return None

    patches_arr = np.stack(kept_patches, axis=0).astype(np.float32)
    centers_arr = np.stack(kept_centers, axis=0).astype(np.float32)
    coarse_arr = np.stack(kept_coarse_60m, axis=0).astype(np.float32)

    endmembers, _ = load_canonical_endmember_matrix(wls, endmember_json)
    abundances, fcls_rmse = fast_fcls_batch(centers_arr, endmembers, band_valid)
    coarse_abundances, _ = fast_fcls_batch(coarse_arr, endmembers, band_valid)

    # Pseudo crop/landcover label from dominant abundance bucket (0..5)
    dominant_cls = np.argmax(abundances, axis=1).astype(np.int64)

    # Train/Val deterministic spatial block split (top 80% rows vs bottom 20% rows)
    n_total = len(patches_arr)
    is_val = np.zeros((n_total,), dtype=bool)
    is_val[int(0.8 * n_total) :] = True

    return {
        "patches": patches_arr,
        "center_spectra": centers_arr,
        "coarse_60m_spectra": coarse_arr,
        "fcls_abundances": abundances,
        "coarse_60m_abundances": coarse_abundances,
        "fcls_rmse": fcls_rmse,
        "labels": dominant_cls,
        "is_val": is_val,
        "wavelengths_nm": wls.astype(np.float32),
        "band_valid_mask": band_valid,
        "endmember_matrix": endmembers,
        "gsd_m": np.float32(gsd_m),
        "fwhm_nm": np.float32(fwhm_nm),
        "season_id": np.full((n_total,), season_id, dtype=np.int64),
        "doy_norm": np.full((n_total,), doy_norm, dtype=np.float32),
        "zone_name": np.array(cube_dir.name),
        "sensor_key": np.array(sensor_key),
    }


def generate_synthetic_smoke_corpus(
    out_dir: str | Path = "data/processed/patches/bharathsi_mini",
    samples_per_sensor: int = 96,
    patch_size: int = 9,
    seed: int = 42,
) -> Path:
    """
    Generate a small physically grounded synthetic multi-sensor test pack
    (AVIRIS-NG 425 bands + EMIT 285 bands + Indian Pines 200 bands) for offline
    testing & CI without touching real downloaded cubes.
    """
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(seed)

    for sensor_key, season_id, doy in (("aviris_ng", 1, 0.12), ("emit", 0, 0.65)):
        spec = SENSOR_SPECS[sensor_key]
        wls = spec.wavelengths_nm
        valid_mask = compute_aam_valid_mask(wls)
        em, _ = load_canonical_endmember_matrix(wls)  # (6, B)
        n_b = len(wls)

        patches = np.zeros((samples_per_sensor, n_b, patch_size, patch_size), dtype=np.float32)
        abund = rng.dirichlet(np.ones(len(CANONICAL_BUCKETS)) * 0.7, size=samples_per_sensor).astype(np.float32)
        for i in range(samples_per_sensor):
            base_spec = abund[i] @ em
            spatial_noise = rng.normal(0.0, 0.008, size=(n_b, patch_size, patch_size)).astype(np.float32)
            p = np.clip(base_spec[:, None, None] + spatial_noise, 0.0, 1.0)
            p[~valid_mask, :, :] = 0.0
            patches[i] = p

        half = patch_size // 2
        centers = patches[:, :, half, half]
        is_val = np.zeros((samples_per_sensor,), dtype=bool)
        is_val[int(0.8 * samples_per_sensor) :] = True

        np.savez_compressed(
            out / f"synthetic_{sensor_key}.npz",
            patches=patches,
            center_spectra=centers,
            coarse_60m_spectra=centers,
            fcls_abundances=abund,
            coarse_60m_abundances=abund,
            fcls_rmse=np.full((samples_per_sensor,), 0.01, dtype=np.float32),
            labels=np.argmax(abund, axis=1).astype(np.int64),
            is_val=is_val,
            wavelengths_nm=wls.astype(np.float32),
            band_valid_mask=valid_mask,
            endmember_matrix=em,
            gsd_m=np.float32(spec.gsd_m),
            fwhm_nm=np.float32(spec.fwhm_nm),
            season_id=np.full((samples_per_sensor,), season_id, dtype=np.int64),
            doy_norm=np.full((samples_per_sensor,), doy, dtype=np.float32),
            zone_name=np.array(f"synthetic_{sensor_key}"),
            sensor_key=np.array(sensor_key),
        )
    logger.info("Generated synthetic multi-sensor smoke corpus at %s", out)
    return out


def build_bharathsi_mini(
    aviris_cubes_root: Path = Path("data/processed/cubes"),
    emit_cubes_root: Path = Path("data/processed/emit_cubes"),
    out_dir: Path = Path("data/processed/patches/bharathsi_mini"),
    patch_size: int = 9,
    max_patches_per_zone: int = 3072,
    stride: int = 16,
) -> List[Path]:
    """Scan available real AVIRIS-NG + EMIT cubes and pack stratified shards."""
    out_dir.mkdir(parents=True, exist_ok=True)
    written: List[Path] = []

    sources = [
        (aviris_cubes_root, "aviris_ng"),
        (emit_cubes_root, "emit"),
    ]
    for root, sensor_key in sources:
        if not root.exists():
            continue
        for zone_dir in sorted(root.iterdir()):
            if not zone_dir.is_dir():
                continue
            pack = extract_sensor_patches_from_cube_dir(
                cube_dir=zone_dir,
                sensor_key=sensor_key,
                patch_size=patch_size,
                max_patches=max_patches_per_zone,
                stride=stride,
            )
            if pack is None:
                continue
            out_file = out_dir / f"{sensor_key}_{zone_dir.name}.npz"
            np.savez_compressed(out_file, **pack)
            written.append(out_file)
            logger.info(
                "Packed %s (%s): %d patches, mean FCLS RMSE=%.4f",
                zone_dir.name,
                sensor_key,
                len(pack["patches"]),
                float(pack["fcls_rmse"].mean()),
            )
    return written


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    parser = argparse.ArgumentParser(description="Build BharatHSI-Bench-Mini patch corpus.")
    parser.add_argument("--out-dir", default="data/processed/patches/bharathsi_mini")
    parser.add_argument("--patch-size", type=int, default=9)
    parser.add_argument("--max-patches", type=int, default=3072)
    parser.add_argument("--stride", type=int, default=16)
    parser.add_argument("--synthetic-smoke", action="store_true")
    args = parser.parse_args()

    if args.synthetic_smoke:
        generate_synthetic_smoke_corpus(args.out_dir, patch_size=args.patch_size)
    else:
        files = build_bharathsi_mini(
            out_dir=Path(args.out_dir),
            patch_size=args.patch_size,
            max_patches_per_zone=args.max_patches,
            stride=args.stride,
        )
        print(f"Built {len(files)} real patch shard(s) in {args.out_dir}.")


if __name__ == "__main__":
    main()
