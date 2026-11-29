"""
dataset.py - Sensor-Grouped Multi-Sensor PyTorch Dataset & Batch Sampler.

Allows BharatSpectral-MAE to train seamlessly across heterogeneous sensor shards
(AVIRIS-NG 425 bands, NASA EMIT 285 bands, Indian Pines 200 bands) within the
same epoch by grouping each mini-batch to a single sensor shard while interleaving
sensors evenly.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Dict, Iterator, List, Optional, Sequence, Tuple

import numpy as np
import torch
from torch.utils.data import Dataset, Sampler

from src.bharatspectral_mae.physics import build_harmonic_projection_matrix


@dataclass
class SensorShard:
    name: str
    sensor_key: str
    patches: np.ndarray            # (N, Bands, H, W)
    abundances: np.ndarray         # (N, 6)
    labels: np.ndarray             # (N,)
    season_id: np.ndarray          # (N,)
    doy_norm: np.ndarray           # (N,)
    wavelengths_nm: torch.Tensor   # (Bands,)
    band_valid_mask: torch.Tensor  # (Bands,)
    endmember_matrix: torch.Tensor # (6, Bands)
    proj_matrix: torch.Tensor      # (Bands, N_harm)
    token_valid: torch.Tensor      # (N_harm,)
    centers_nm: torch.Tensor       # (N_harm,)
    widths_nm: torch.Tensor        # (N_harm,)
    gsd_m: float
    fwhm_nm: float


class MultiSensorPatchDataset(Dataset):
    """
    Loads all .npz shards from BharatHSI-Bench-Mini directory for split ('train' or 'val').
    """

    def __init__(
        self,
        shards_dir: str | Path,
        split: str = "train",
        include_prefixes: Optional[Sequence[str]] = None,
        exclude_prefixes: Optional[Sequence[str]] = None,
        crop_spatial: Optional[int] = None,
        max_samples_per_shard: Optional[int] = None,
    ):
        self.shards_dir = Path(shards_dir)
        self.split = split
        self.shards: List[SensorShard] = []
        self.index_map: List[Tuple[int, int]] = []  # (shard_idx, local_idx)
        self.shard_indices: List[List[int]] = []

        npz_files = sorted(self.shards_dir.glob("*.npz"))
        if not npz_files:
            raise FileNotFoundError(f"No .npz shards found in {self.shards_dir}")

        for p in npz_files:
            if p.name == "indian_pines_patches.npz":
                continue
            if include_prefixes and not any(p.name.startswith(pre) for pre in include_prefixes):
                continue
            if exclude_prefixes and any(p.name.startswith(pre) for pre in exclude_prefixes):
                continue

            data = np.load(str(p), allow_pickle=False)
            is_val = data["is_val"].astype(bool)
            mask = is_val if split == "val" else (~is_val)
            if not mask.any():
                continue

            patches = data["patches"][mask].astype(np.float32)
            if crop_spatial is not None and patches.shape[-1] > crop_spatial:
                cur = patches.shape[-1]
                start = (cur - crop_spatial) // 2
                patches = patches[:, :, start : start + crop_spatial, start : start + crop_spatial]

            if max_samples_per_shard is not None and len(patches) > max_samples_per_shard:
                patches = patches[:max_samples_per_shard]
                sel_idx = np.where(mask)[0][:max_samples_per_shard]
            else:
                sel_idx = np.where(mask)[0]

            wls = data["wavelengths_nm"].astype(np.float32)
            band_valid = data["band_valid_mask"].astype(bool)
            proj, tok_valid, centers, widths = build_harmonic_projection_matrix(wls, valid_mask=band_valid)

            shard = SensorShard(
                name=p.stem,
                sensor_key=str(data["sensor_key"].item()) if "sensor_key" in data else p.stem,
                patches=patches,
                abundances=data["fcls_abundances"][sel_idx].astype(np.float32),
                labels=data["labels"][sel_idx].astype(np.int64),
                season_id=data["season_id"][sel_idx].astype(np.int64),
                doy_norm=data["doy_norm"][sel_idx].astype(np.float32),
                wavelengths_nm=torch.from_numpy(wls),
                band_valid_mask=torch.from_numpy(band_valid),
                endmember_matrix=torch.from_numpy(data["endmember_matrix"].astype(np.float32)),
                proj_matrix=torch.from_numpy(proj),
                token_valid=torch.from_numpy(tok_valid),
                centers_nm=torch.from_numpy(centers),
                widths_nm=torch.from_numpy(widths),
                gsd_m=float(data["gsd_m"]),
                fwhm_nm=float(data["fwhm_nm"]),
            )
            shard_idx = len(self.shards)
            self.shards.append(shard)

            g_indices = []
            for loc_i in range(len(patches)):
                g_indices.append(len(self.index_map))
                self.index_map.append((shard_idx, loc_i))
            self.shard_indices.append(g_indices)

        if not self.index_map:
            raise ValueError(f"No samples found for split='{split}' in {self.shards_dir}")

    def __len__(self) -> int:
        return len(self.index_map)

    def __getitem__(self, idx: int) -> Tuple[int, int]:
        return self.index_map[idx]

    def collate_sensor_batch(self, items: List[Tuple[int, int]]) -> Dict[str, torch.Tensor]:
        """Collate homogeneous-sensor batch into tensor dict ready for BharatSpectralMAE."""
        shard_idx = items[0][0]
        shard = self.shards[shard_idx]
        loc_indices = [loc for _, loc in items]

        x = torch.from_numpy(shard.patches[loc_indices])
        abund = torch.from_numpy(shard.abundances[loc_indices])
        labels = torch.from_numpy(shard.labels[loc_indices])
        season = torch.from_numpy(shard.season_id[loc_indices])
        doy = torch.from_numpy(shard.doy_norm[loc_indices])
        bsz = len(loc_indices)

        return {
            "x": x,
            "abundances": abund,
            "labels": labels,
            "season_id": season,
            "doy_norm": doy,
            "proj_matrix": shard.proj_matrix,
            "token_valid": shard.token_valid,
            "centers_nm": shard.centers_nm,
            "widths_nm": shard.widths_nm,
            "wavelengths_nm": shard.wavelengths_nm,
            "band_valid_mask": shard.band_valid_mask,
            "endmember_matrix": shard.endmember_matrix,
            "gsd_m": torch.full((bsz,), shard.gsd_m, dtype=torch.float32),
            "fwhm_nm": torch.tensor(shard.fwhm_nm, dtype=torch.float32),
            "shard_name": shard.name,
            "sensor_key": shard.sensor_key,
        }


class SensorGroupedBatchSampler(Sampler[List[int]]):
    """
    Yields mini-batches where every batch belongs to a single sensor shard,
    interleaving batches across all shards and optionally sharding across DDP ranks.
    """

    def __init__(
        self,
        dataset: MultiSensorPatchDataset,
        batch_size: int = 32,
        shuffle: bool = True,
        rank: int = 0,
        world_size: int = 1,
        seed: int = 42,
    ):
        self.dataset = dataset
        self.batch_size = batch_size
        self.shuffle = shuffle
        self.rank = rank
        self.world_size = world_size
        self.seed = seed
        self.epoch = 0

    def set_epoch(self, epoch: int) -> None:
        self.epoch = epoch

    def __iter__(self) -> Iterator[List[int]]:
        rng = np.random.default_rng(self.seed + self.epoch)
        all_batches: List[List[int]] = []
        for g_idx_list in self.dataset.shard_indices:
            arr = np.array(g_idx_list, dtype=np.int64)
            if self.shuffle:
                rng.shuffle(arr)
            for start in range(0, len(arr), self.batch_size):
                batch = arr[start : start + self.batch_size].tolist()
                if len(batch) > 0:
                    all_batches.append(batch)

        if self.shuffle:
            order = rng.permutation(len(all_batches))
            all_batches = [all_batches[i] for i in order]

        # Ensure equal batch count across DDP ranks
        if self.world_size > 1:
            n_keep = (len(all_batches) // self.world_size) * self.world_size
            all_batches = all_batches[:n_keep]
            all_batches = all_batches[self.rank :: self.world_size]

        return iter(all_batches)

    def __len__(self) -> int:
        total = sum((len(g) + self.batch_size - 1) // self.batch_size for g in self.dataset.shard_indices)
        if self.world_size > 1:
            return total // self.world_size
        return total
