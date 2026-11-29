"""
indian_pines.py - Indian Pines (1992) Source Benchmark Loader (Path B).

Acquires Indian_pines_corrected.mat and Indian_pines_gt.mat into
data/raw/indian_pines/ and builds standardized 9x9x200 patches + stratified splits
for genuine cross-domain Western->Indian collapse benchmarks.
"""

from __future__ import annotations

import argparse
import logging
from pathlib import Path
from typing import Dict, Optional, Tuple

import numpy as np
import requests
from scipy.io import loadmat

from src.bharatspectral_mae.physics import SENSOR_SPECS, compute_aam_valid_mask

logger = logging.getLogger("BharatSpectral.IndianPines")

INDIAN_PINES_MIRRORS = {
    "Indian_pines_corrected.mat": [
        "https://www.ehu.eus/ccwintco/uploads/6/67/Indian_pines_corrected.mat",
        "https://github.com/eecn/Hyperspectral-Classification/raw/master/Data/Indian_pines_corrected.mat",
    ],
    "Indian_pines_gt.mat": [
        "https://www.ehu.eus/ccwintco/uploads/c/c4/Indian_pines_gt.mat",
        "https://github.com/eecn/Hyperspectral-Classification/raw/master/Data/Indian_pines_gt.mat",
    ],
}


def ensure_indian_pines(raw_dir: str | Path = "data/raw/indian_pines") -> Tuple[Path, Path]:
    """Download Indian Pines corrected cube & ground truth if missing."""
    raw = Path(raw_dir)
    raw.mkdir(parents=True, exist_ok=True)
    paths = {}
    for fname, urls in INDIAN_PINES_MIRRORS.items():
        dst = raw / fname
        if dst.exists() and dst.stat().st_size > 10_000:
            paths[fname] = dst
            continue
        last_err: Optional[Exception] = None
        for url in urls:
            try:
                logger.info("Downloading %s from %s ...", fname, url)
                r = requests.get(url, timeout=60)
                r.raise_for_status()
                dst.write_bytes(r.content)
                paths[fname] = dst
                break
            except Exception as exc:
                last_err = exc
        if fname not in paths:
            raise RuntimeError(f"Failed to download {fname} from all mirrors: {last_err}")
    return paths["Indian_pines_corrected.mat"], paths["Indian_pines_gt.mat"]


def load_indian_pines_cube(raw_dir: str | Path = "data/raw/indian_pines") -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """
    Returns:
      cube: (145, 145, 200) float32 normalized to [0, 1]
      gt:   (145, 145) int64 labels (0 = background, 1..16 = crop classes)
      wls:  (200,) float64 nominal wavelengths (nm)
    """
    cube_mat_p, gt_mat_p = ensure_indian_pines(raw_dir)
    cube_dict = loadmat(str(cube_mat_p))
    gt_dict = loadmat(str(gt_mat_p))

    cube_key = [k for k in cube_dict.keys() if not k.startswith("__")][0]
    gt_key = [k for k in gt_dict.keys() if not k.startswith("__")][0]

    raw_cube = np.asarray(cube_dict[cube_key], dtype=np.float32)
    gt = np.asarray(gt_dict[gt_key], dtype=np.int64)

    # Reflectance scaling: AVIRIS 1992 radiance/DN scaled linearly into [0, 1] via 99.9th pct
    p99 = float(np.percentile(raw_cube, 99.9))
    cube = np.clip(raw_cube / max(p99, 1.0), 0.0, 1.0).astype(np.float32)
    wls = SENSOR_SPECS["indian_pines"].wavelengths_nm
    return cube, gt, wls


def build_indian_pines_patches(
    raw_dir: str | Path = "data/raw/indian_pines",
    out_npz: str | Path = "data/processed/patches/bharathsi_mini/indian_pines_patches.npz",
    patch_size: int = 9,
    train_ratio: float = 0.2,
    seed: int = 42,
) -> Path:
    """Extract centered labeled patches with stratified train/test split."""
    cube, gt, wls = load_indian_pines_cube(raw_dir)
    h, w, b = cube.shape
    half = patch_size // 2
    padded = np.pad(cube, ((half, half), (half, half), (0, 0)), mode="reflect")

    rows, cols = np.where(gt > 0)
    labels = gt[rows, cols] - 1  # 0..15

    patches = np.empty((len(rows), b, patch_size, patch_size), dtype=np.float32)
    for idx, (r, c) in enumerate(zip(rows, cols)):
        patches[idx] = np.transpose(padded[r : r + patch_size, c : c + patch_size, :], (2, 0, 1))

    rng = np.random.default_rng(seed)
    is_train = np.zeros((len(rows),), dtype=bool)
    for cls in range(16):
        cls_idx = np.where(labels == cls)[0]
        if len(cls_idx) == 0:
            continue
        rng.shuffle(cls_idx)
        n_tr = max(1, int(round(len(cls_idx) * train_ratio)))
        is_train[cls_idx[:n_tr]] = True

    out_path = Path(out_npz)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    valid_mask = compute_aam_valid_mask(wls)
    np.savez_compressed(
        out_path,
        patches=patches,
        labels=labels.astype(np.int64),
        is_train=is_train,
        wavelengths_nm=wls.astype(np.float32),
        band_valid_mask=valid_mask,
        gsd_m=np.float32(20.0),
        fwhm_nm=np.float32(10.0),
    )
    logger.info(
        "Saved %d Indian Pines patches (%d train, %d test) -> %s",
        len(labels),
        int(is_train.sum()),
        int((~is_train).sum()),
        out_path,
    )
    return out_path


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    parser = argparse.ArgumentParser(description="Prepare Indian Pines benchmark patches.")
    parser.add_argument("--raw-dir", default="data/raw/indian_pines")
    parser.add_argument("--out", default="data/processed/patches/bharathsi_mini/indian_pines_patches.npz")
    parser.add_argument("--patch-size", type=int, default=9)
    args = parser.parse_args()
    build_indian_pines_patches(args.raw_dir, args.out, patch_size=args.patch_size)


if __name__ == "__main__":
    main()
