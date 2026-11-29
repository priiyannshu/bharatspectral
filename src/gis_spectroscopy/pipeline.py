"""
pipeline.py - Unified BharatSpectral Deterministic Hyperspectral Diagnostic Engine

Executes end-to-end physical spectroscopy pipeline on 1D spectral vectors
and 3D spatial-spectral cubes:
1. Atmospheric Absorption Masking (AAM) & radiometric clamping
2. Narrowband hyperspectral indices (NDRE, PRI, WBI, NDTI, MTCI, NDVI, CAI)
3. Convex hull continuum removal & targeted absorption diagnostics
4. Fully Constrained Linear Spectral Unmixing (FCLS / LSU)
5. Spectral Angle Mapper (SAM) classification & material matching

Maintains strict schema parity with the Cloudflare Worker engine JSON contract
(Section 3 of plans/deterministic_hyperspectral_engine_plan.md).
"""

from dataclasses import dataclass, asdict, field
from typing import Dict, List, Tuple, Sequence, Optional, Union, Any
import json
import os
import sys
import time
import argparse
import logging
import math
import numpy as np

from src.gis_spectroscopy.wavelength_utils import (
    DEFAULT_AAM_WINDOWS,
    SENSOR_METADATA,
    is_band_masked,
    get_valid_band_mask,
    get_valid_band_indices,
    clamp_reflectance,
    resample_spectrum,
)
from src.gis_spectroscopy.indices import (
    INDEX_REGISTRY,
    NarrowbandIndices,
    compute_narrowband_indices,
    compute_cube_indices,
)
from src.gis_spectroscopy.continuum_removal import (
    ContinuumDiagnostics,
    ContinuumRemovalResult,
    compute_continuum_diagnostics,
    compute_cube_continuum_diagnostics,
)
from src.gis_spectroscopy.linear_unmixing import (
    SHADE_ENDMEMBER_ID,
    SHADE_REFLECTANCE,
    SubpixelAbundances,
    aggregate_abundances_to_buckets,
    classify_endmember_bucket,
    compute_standard_subpixel_abundances,
    compute_cube_unmixing,
    solve_fcls_active_set,
    solve_fcls_pgd,
)
from src.gis_spectroscopy.sam_classifier import (
    SamCandidate,
    SamClassification,
    compute_sam_classification,
    compute_sam_from_matrix,
    compute_cube_sam,
)
from src.gis_spectroscopy.endmember_vca import (
    load_endmember_library_with_wavelengths,
    load_reference_library,
)

logger = logging.getLogger("BharatSpectral.Engine")


@dataclass
class SensorMetadataPayload:
    name: str
    platform: str
    total_bands: int
    valid_bands_used: int
    wavelength_range_nm: List[float]
    ground_sampling_distance_m: float

    def to_dict(self) -> Dict[str, Any]:
        return {
            "name": self.name,
            "platform": self.platform,
            "total_bands": int(self.total_bands),
            "valid_bands_used": int(self.valid_bands_used),
            "wavelength_range_nm": [float(self.wavelength_range_nm[0]), float(self.wavelength_range_nm[1])],
            "ground_sampling_distance_m": float(self.ground_sampling_distance_m),
        }


@dataclass
class CoordinateMetadataPayload:
    latitude: float
    longitude: float
    agro_ecological_zone: str
    flightline_id: str = ""
    flightline_name: str = ""

    def to_dict(self) -> Dict[str, Any]:
        d = {
            "latitude": float(self.latitude),
            "longitude": float(self.longitude),
            "agro_ecological_zone": self.agro_ecological_zone,
        }
        if self.flightline_id:
            d["flightline_id"] = self.flightline_id
        if self.flightline_name:
            d["flightline_name"] = self.flightline_name
        return d


@dataclass
class SpectralCurvePayload:
    wavelengths: List[float]
    reflectance: List[float]
    hull_reflectance: List[float]
    continuum_removed: List[float]
    masked_windows: List[List[float]]
    reference_curves: Optional[Dict[str, List[float]]] = None

    def to_dict(self) -> Dict[str, Any]:
        d = {
            "wavelengths": [float(w) for w in self.wavelengths],
            "reflectance": [float(r) for r in self.reflectance],
            "hull_reflectance": [float(h) for h in self.hull_reflectance],
            "continuum_removed": [float(cr) for cr in self.continuum_removed],
            "masked_windows": [[float(w[0]), float(w[1])] for w in self.masked_windows],
        }
        if self.reference_curves is not None:
            d["reference_curves"] = {
                k: [float(v) for v in vals] for k, vals in self.reference_curves.items()
            }
        return d


@dataclass
class DiagnosticPayload:
    """
    Unified JSON Output Schema conforming strictly to Section 3 of
    plans/deterministic_hyperspectral_engine_plan.md
    """
    sensor: SensorMetadataPayload
    coordinates: CoordinateMetadataPayload
    spectral_curve: SpectralCurvePayload
    narrowband_indices: NarrowbandIndices
    continuum_diagnostics: ContinuumDiagnostics
    subpixel_abundances: SubpixelAbundances
    sam_classification: SamClassification

    def to_dict(self) -> Dict[str, Any]:
        return {
            "sensor": self.sensor.to_dict(),
            "coordinates": self.coordinates.to_dict(),
            "spectral_curve": self.spectral_curve.to_dict(),
            "narrowband_indices": self.narrowband_indices.to_dict(),
            "continuum_diagnostics": self.continuum_diagnostics.to_dict(),
            "subpixel_abundances": self.subpixel_abundances.to_dict(),
            "sam_classification": self.sam_classification.to_dict(),
        }

    def to_json(self, indent: int = 2) -> str:
        return json.dumps(self.to_dict(), indent=indent)


@dataclass
class _GridPlan:
    wls_rounded: List[float]
    valid_band_mask: np.ndarray
    valid_indices: np.ndarray
    masked_flags: Dict[str, bool]
    resampled_em: Dict[str, np.ndarray]
    endmember_metadata: Dict[str, Dict[str, Any]]
    fcls_keys: List[str]
    fcls_E_full: np.ndarray
    fcls_E_valid: np.ndarray
    fcls_M: np.ndarray
    sam_ids: List[str]
    sam_labels: List[str]
    sam_E_full: np.ndarray
    sam_E_valid: np.ndarray
    sam_norms: np.ndarray
    ref_curves: Optional[Dict[str, List[float]]]


def _build_geotiff_params(
    rows: int,
    cols: int,
    map_info: Optional[Dict[str, Any]] = None,
    bbox: Optional[Sequence[float]] = None,
    crs_epsg: Optional[int] = None,
) -> Dict[str, Any]:
    """Builds EPSG CRS code, affine transform parameters, and GeoTIFF tags."""
    if map_info and "easting" in map_info:
        px_x = abs(float(map_info.get("pixel_size_x", 5.0)))
        px_y = abs(float(map_info.get("pixel_size_y", px_x)))
        ref_x = float(map_info.get("ref_pixel_x", 1.0)) - 1.0
        ref_y = float(map_info.get("ref_pixel_y", 1.0)) - 1.0
        easting = float(map_info["easting"])
        northing = float(map_info["northing"])
        rot_deg = float(map_info.get("rotation_deg", 0.0))

        proj = str(map_info.get("projection", "")).upper()
        if crs_epsg is not None:
            epsg = int(crs_epsg)
            is_projected = epsg != 4326
        elif proj == "UTM" and "utm_zone" in map_info:
            zone = int(map_info["utm_zone"])
            northern = not str(map_info.get("hemisphere", "N")).upper().startswith("S")
            epsg = (32600 if northern else 32700) + zone
            is_projected = True
        else:
            epsg = 4326
            is_projected = False

        theta = math.radians(rot_deg)
        cos_t = math.cos(theta)
        sin_t = math.sin(theta)
        a = px_x * cos_t
        b = px_y * sin_t
        d = px_x * sin_t
        e = -px_y * cos_t
        origin_x = easting - a * ref_x - b * ref_y
        origin_y = northing - d * ref_x - e * ref_y

        return {
            "epsg": epsg,
            "is_projected": is_projected,
            "px_x": px_x,
            "px_y": px_y,
            "origin_x": origin_x,
            "origin_y": origin_y,
            "rotation_deg": rot_deg,
            "matrix_4x4": (
                a, b, 0.0, origin_x,
                d, e, 0.0, origin_y,
                0.0, 0.0, 1.0, 0.0,
                0.0, 0.0, 0.0, 1.0,
            ),
        }

    if bbox and len(bbox) == 4:
        min_lon, min_lat, max_lon, max_lat = [float(v) for v in bbox]
        px_x = (max_lon - min_lon) / max(1, cols)
        px_y = (max_lat - min_lat) / max(1, rows)
        return {
            "epsg": int(crs_epsg or 4326),
            "is_projected": bool(crs_epsg and crs_epsg != 4326),
            "px_x": px_x,
            "px_y": px_y,
            "origin_x": min_lon,
            "origin_y": max_lat,
            "rotation_deg": 0.0,
            "matrix_4x4": (
                px_x, 0.0, 0.0, min_lon,
                0.0, -px_y, 0.0, max_lat,
                0.0, 0.0, 1.0, 0.0,
                0.0, 0.0, 0.0, 1.0,
            ),
        }

    return {
        "epsg": int(crs_epsg or 4326),
        "is_projected": False,
        "px_x": 1.0,
        "px_y": 1.0,
        "origin_x": 0.0,
        "origin_y": float(rows),
        "rotation_deg": 0.0,
        "matrix_4x4": (
            1.0, 0.0, 0.0, 0.0,
            0.0, -1.0, 0.0, float(rows),
            0.0, 0.0, 1.0, 0.0,
            0.0, 0.0, 0.0, 1.0,
        ),
    }


def _write_geotiff_cog(
    output_file: str,
    stacked_hwc: np.ndarray,
    band_names: Sequence[str],
    map_info: Optional[Dict[str, Any]] = None,
    bbox: Optional[Sequence[float]] = None,
    crs_epsg: Optional[int] = None,
) -> None:
    """Writes a georeferenced tiled GeoTIFF/COG via rasterio (if available) or tifffile GeoTIFF tags."""
    H, W, C = stacked_hwc.shape
    stacked_chw = np.moveaxis(stacked_hwc, -1, 0).astype(np.float32)
    geo = _build_geotiff_params(H, W, map_info=map_info, bbox=bbox, crs_epsg=crs_epsg)

    try:
        import rasterio
        from rasterio.transform import Affine

        m = geo["matrix_4x4"]
        transform = Affine(m[0], m[1], m[3], m[4], m[5], m[7])
        driver = "COG" if "COG" in rasterio.drivers.raster_driver_extensions() else "GTiff"
        profile: Dict[str, Any] = {
            "driver": driver,
            "height": H,
            "width": W,
            "count": C,
            "dtype": "float32",
            "crs": f"EPSG:{geo['epsg']}",
            "transform": transform,
            "compress": "deflate",
        }
        if driver == "GTiff" and H >= 256 and W >= 256:
            profile.update({"tiled": True, "blockxsize": 256, "blockysize": 256})
        with rasterio.open(output_file, "w", **profile) as dst:
            dst.write(stacked_chw)
            for idx, bname in enumerate(band_names, start=1):
                dst.set_band_description(idx, bname)
        logger.info("Saved georeferenced %s (%d bands, EPSG:%d) to %s", driver, C, geo["epsg"], output_file)
        return
    except ImportError:
        pass

    import tifffile

    if geo["is_projected"]:
        geokey_dir = (
            1, 1, 0, 3,
            1024, 0, 1, 1,            # GTModelTypeGeoKey = ModelTypeProjected
            1025, 0, 1, 1,            # GTRasterTypeGeoKey = RasterPixelIsArea
            3072, 0, 1, geo["epsg"],  # ProjectedCSTypeGeoKey
        )
    else:
        geokey_dir = (
            1, 1, 0, 3,
            1024, 0, 1, 2,            # GTModelTypeGeoKey = ModelTypeGeographic
            1025, 0, 1, 1,            # GTRasterTypeGeoKey = RasterPixelIsArea
            2048, 0, 1, geo["epsg"],  # GeographicTypeGeoKey
        )

    extratags: List[Tuple[int, str, int, Any, bool]] = [
        (34735, "H", len(geokey_dir), geokey_dir, True),
    ]
    if abs(geo["rotation_deg"]) > 1e-6:
        extratags.append((34264, "d", 16, geo["matrix_4x4"], True))
    else:
        extratags.append((33550, "d", 3, (geo["px_x"], geo["px_y"], 0.0), True))
        extratags.append((33922, "d", 6, (0.0, 0.0, 0.0, geo["origin_x"], geo["origin_y"], 0.0), True))

    tile_cfg = (256, 256) if (H >= 256 and W >= 256) else None
    write_kwargs: Dict[str, Any] = {
        "photometric": "minisblack",
        "planarconfig": "separate",
        "extratags": extratags,
        "description": json.dumps({"bands": list(band_names), "epsg": geo["epsg"]}),
    }
    if tile_cfg is not None:
        write_kwargs["tile"] = tile_cfg
    try:
        tifffile.imwrite(output_file, stacked_chw, compression="zlib", **write_kwargs)
    except Exception:
        tifffile.imwrite(output_file, stacked_chw, **write_kwargs)
    logger.info("Saved georeferenced GeoTIFF (%d bands, EPSG:%d) to %s", C, geo["epsg"], output_file)


class HyperspectralDiagnosticEngine:
    """
    BharatSpectral Deterministic Physical Spectroscopy Engine.
    Executes physical algorithms over 1D spectral vectors and 3D data cubes.
    """

    def __init__(
        self,
        endmembers_library_path: Optional[str] = None,
        masked_windows: Sequence[Tuple[float, float]] = DEFAULT_AAM_WINDOWS,
        include_shade: bool = True,
        vca_endmembers_dir: Optional[str] = "outputs/r2_staging/flightlines",
    ):
        self.masked_windows = list(masked_windows)
        self.include_shade = include_shade
        self.explicit_library_path = endmembers_library_path
        self.vca_endmembers_dir = vca_endmembers_dir
        lib_wls, lib_refs = load_endmember_library_with_wavelengths(endmembers_library_path)
        self.reference_library = lib_refs
        self.library_wavelengths = lib_wls if lib_wls is not None else np.linspace(380.0, 2510.0, 425)
        self._zone_library_cache: Dict[str, Tuple[np.ndarray, List[Dict[str, Any]]]] = {}
        self._grid_plan_cache: Dict[Tuple[Any, ...], _GridPlan] = {}
        self._build_endmember_cache()

    def _build_endmember_cache(self):
        """
        Extracts endmember arrays for fast FCLS unmixing and reference curves.
        """
        self.raw_endmembers_dict: Dict[str, List[float]] = {}
        self.endmember_metadata: Dict[str, Dict[str, Any]] = {}
        for ref in self.reference_library:
            self.raw_endmembers_dict[ref["id"]] = ref["reflectance"]
            self.endmember_metadata[ref["id"]] = {
                "label": ref.get("label", ref["id"]),
                "category": ref.get("category"),
            }
        self._resampled_cache: Dict[Tuple[int, float, float], Dict[str, np.ndarray]] = {}
        self._grid_plan_cache.clear()

    def _resolve_library_for_flightline(
        self,
        flightline_id: str,
    ) -> Tuple[np.ndarray, List[Dict[str, Any]]]:
        """Uses scene-specific VCA library if available on disk (and no explicit library override)."""
        if flightline_id and not self.explicit_library_path and self.vca_endmembers_dir:
            if flightline_id in self._zone_library_cache:
                return self._zone_library_cache[flightline_id]
            vca_path = os.path.join(self.vca_endmembers_dir, f"{flightline_id}.vca_endmembers.json")
            if os.path.exists(vca_path):
                z_wls, z_refs = load_endmember_library_with_wavelengths(vca_path)
                if z_refs:
                    pair = (z_wls if z_wls is not None else self.library_wavelengths, z_refs)
                    self._zone_library_cache[flightline_id] = pair
                    return pair
        return self.library_wavelengths, self.reference_library

    def _get_resampled_endmembers(
        self,
        target_wavelengths: Sequence[float],
        flightline_id: str = "",
    ) -> Dict[str, np.ndarray]:
        """
        Resamples endmembers library to match sensor wavelengths, caching by wavelength signature.
        """
        tgt_w = np.asarray(target_wavelengths, dtype=np.float64)
        lib_wls, lib_refs = self._resolve_library_for_flightline(flightline_id)
        cache_key = (
            flightline_id if lib_refs is not self.reference_library else "",
            len(tgt_w),
            float(tgt_w[0]),
            float(tgt_w[-1]),
        )
        if not cache_key[0] and cache_key[1:] in self._resampled_cache:
            return self._resampled_cache[cache_key[1:]]

        resampled: Dict[str, np.ndarray] = {}
        same_grid = len(lib_wls) == len(tgt_w) and bool(np.allclose(lib_wls, tgt_w, atol=0.1))
        for ref in lib_refs:
            k = ref["id"]
            arr = np.asarray(ref["reflectance"], dtype=np.float64)
            if same_grid and len(arr) == len(tgt_w):
                resampled[k] = arr
            else:
                resampled[k] = resample_spectrum(lib_wls, arr, tgt_w)

        if not cache_key[0]:
            self._resampled_cache[cache_key[1:]] = resampled
        return resampled

    def _get_grid_plan(self, wls: np.ndarray, flightline_id: str = "") -> _GridPlan:
        """Precomputes wavelength masks, endmember Gram matrices, and SAM norms once per sensor grid."""
        lib_wls, lib_refs = self._resolve_library_for_flightline(flightline_id)
        zone_tag = flightline_id if lib_refs is not self.reference_library else ""
        mid_wl = float(wls[len(wls) // 2]) if len(wls) > 0 else 0.0
        plan_key = (zone_tag, len(wls), float(wls[0]), mid_wl, float(wls[-1]), self.include_shade)
        if plan_key in self._grid_plan_cache:
            return self._grid_plan_cache[plan_key]

        valid_band_mask = get_valid_band_mask(wls, self.masked_windows)
        valid_indices = np.where(valid_band_mask)[0].astype(int)
        masked_flags = {
            name: idx_def.is_masked(self.masked_windows)
            for name, idx_def in INDEX_REGISTRY.items()
        }

        resampled_em = self._get_resampled_endmembers(wls, flightline_id=flightline_id)
        em_meta: Dict[str, Dict[str, Any]] = {}
        for ref in lib_refs:
            em_meta[ref["id"]] = {
                "label": ref.get("label", ref["id"]),
                "category": ref.get("category"),
            }

        # Build FCLS matrix (optionally augmented with photometric shade)
        fcls_dict = dict(resampled_em)
        if self.include_shade and fcls_dict and not any(
            classify_endmember_bucket(k, em_meta.get(k, {}).get("label"), em_meta.get(k, {}).get("category")) == "shade"
            for k in fcls_dict
        ):
            fcls_dict[SHADE_ENDMEMBER_ID] = np.full(len(wls), SHADE_REFLECTANCE, dtype=np.float64)
            em_meta[SHADE_ENDMEMBER_ID] = {"label": "Photometric Shade", "category": "shade"}

        fcls_keys = list(fcls_dict.keys())
        if fcls_keys:
            fcls_E_full = np.column_stack([fcls_dict[k] for k in fcls_keys])
            fcls_E_valid = fcls_E_full[valid_indices, :]
            fcls_M = fcls_E_valid.T @ fcls_E_valid
        else:
            fcls_E_full = np.empty((len(wls), 0), dtype=np.float64)
            fcls_E_valid = np.empty((len(valid_indices), 0), dtype=np.float64)
            fcls_M = np.empty((0, 0), dtype=np.float64)

        # Build SAM reference matrix (material endmembers excluding shade)
        sam_ids = [ref["id"] for ref in lib_refs]
        sam_labels = [ref.get("label", ref["id"]) for ref in lib_refs]
        if sam_ids:
            sam_E_full = np.column_stack([resampled_em[k] for k in sam_ids])
            sam_E_valid = sam_E_full[valid_indices, :]
            sam_norms = np.linalg.norm(sam_E_valid, axis=0)
        else:
            sam_E_full = np.empty((len(wls), 0), dtype=np.float64)
            sam_E_valid = np.empty((len(valid_indices), 0), dtype=np.float64)
            sam_norms = np.empty(0, dtype=np.float64)

        # Build reference overlay curves dynamically via semantic bucket lookup
        ref_curves: Dict[str, List[float]] = {}
        bucket_to_overlay = {"healthy_crop": "healthy", "exposed_soil": "soil", "dry_residue": "residue"}
        for k, arr in resampled_em.items():
            meta = em_meta.get(k, {})
            bucket = classify_endmember_bucket(k, label=meta.get("label"), category=meta.get("category"))
            ov_key = bucket_to_overlay.get(bucket or "")
            if ov_key and ov_key not in ref_curves:
                ref_curves[ov_key] = np.round(arr, 4).tolist()

        plan = _GridPlan(
            wls_rounded=np.round(wls, 2).tolist(),
            valid_band_mask=valid_band_mask,
            valid_indices=valid_indices,
            masked_flags=masked_flags,
            resampled_em=resampled_em,
            endmember_metadata=em_meta,
            fcls_keys=fcls_keys,
            fcls_E_full=fcls_E_full,
            fcls_E_valid=fcls_E_valid,
            fcls_M=fcls_M,
            sam_ids=sam_ids,
            sam_labels=sam_labels,
            sam_E_full=sam_E_full,
            sam_E_valid=sam_E_valid,
            sam_norms=sam_norms,
            ref_curves=ref_curves if ref_curves else None,
        )
        self._grid_plan_cache[plan_key] = plan
        return plan

    def analyze_pixel(
        self,
        wavelengths: Sequence[float],
        reflectance: Sequence[float],
        sensor_name: str = "AVIRIS-NG India",
        latitude: float = 21.1458,
        longitude: float = 79.0882,
        agro_ecological_zone: str = "Deccan Plateau (Rainfed Cotton-Soybean)",
        flightline_id: str = "",
        flightline_name: str = "",
        ground_sampling_distance_m: Optional[float] = None,
        continuum_mode: str = "hull"
    ) -> DiagnosticPayload:
        """
        Executes end-to-end deterministic spectroscopy analysis on a single pixel.
        Returns a typed DiagnosticPayload conforming to Section 3.
        """
        wls = np.asarray(wavelengths, dtype=np.float64)
        raw_r = np.asarray(reflectance, dtype=np.float64)

        if len(wls) != len(raw_r):
            raise ValueError(f"Wavelengths length ({len(wls)}) does not match reflectance length ({len(raw_r)}).")

        plan = self._get_grid_plan(wls, flightline_id=flightline_id)

        # 1. Preserve raw NaN/out-of-range mask BEFORE clamping radiometric reflectance
        raw_bad_mask = (~np.isfinite(raw_r)) | (raw_r < 0.0) | (raw_r > 1.0)
        has_bad_bands = bool(np.any(raw_bad_mask))
        r_clamped = clamp_reflectance(raw_r, 0.0, 1.0)
        total_bands = len(wls)

        if has_bad_bands:
            pixel_valid_mask = plan.valid_band_mask & (~raw_bad_mask)
            pixel_valid_indices = np.where(pixel_valid_mask)[0].astype(int)
            if pixel_valid_indices.size == 0:
                pixel_valid_indices = plan.valid_indices
            fcls_E = plan.fcls_E_full[pixel_valid_indices, :]
            fcls_M = None
            sam_E = plan.sam_E_full[pixel_valid_indices, :]
            sam_norms = np.linalg.norm(sam_E, axis=0)
        else:
            pixel_valid_indices = plan.valid_indices
            fcls_E = plan.fcls_E_valid
            fcls_M = plan.fcls_M
            sam_E = plan.sam_E_valid
            sam_norms = plan.sam_norms

        valid_bands_count = int(len(pixel_valid_indices))

        # 2. Narrowband Hyperspectral Indices
        indices = compute_narrowband_indices(
            wls,
            r_clamped,
            masked_windows=self.masked_windows,
            masked_flags=plan.masked_flags,
        )

        # 3. Continuum Removal Diagnostics (excluding AAM + corrupted raw bands)
        cr_result = compute_continuum_diagnostics(
            wls,
            r_clamped,
            mode=continuum_mode,
            masked_windows=self.masked_windows,
            valid_band_mask=plan.valid_band_mask,
            raw_reflectance=raw_r,
        )

        # 4. Exact Active-Set FCLS Unmixing (with photometric shade & dynamic schema)
        y_valid = r_clamped[pixel_valid_indices]
        if plan.fcls_keys:
            alpha, rmse = solve_fcls_active_set(y_valid, fcls_E, M=fcls_M)
            raw_abundances = {
                plan.fcls_keys[i]: round(float(alpha[i]), 3)
                for i in range(len(plan.fcls_keys))
            }
            subpixel = aggregate_abundances_to_buckets(
                raw_abundances,
                rmse,
                endmember_metadata=plan.endmember_metadata,
                normalize_shade=self.include_shade,
            )
        else:
            subpixel = aggregate_abundances_to_buckets({}, 0.0, normalize_shade=False)

        # 5. SAM Material Classification
        sam_result = compute_sam_from_matrix(
            y_valid,
            sam_E,
            sam_norms,
            plan.sam_ids,
            plan.sam_labels,
        )

        # Sensor metadata
        sensor_info = SENSOR_METADATA.get(sensor_name, {
            "name": sensor_name,
            "platform": "Airborne" if "AVIRIS" in sensor_name else "Spaceborne",
            "total_bands": total_bands,
            "wavelength_range_nm": [float(wls[0]), float(wls[-1])],
            "ground_sampling_distance_m": ground_sampling_distance_m or 4.8,
        })
        gsd = ground_sampling_distance_m or sensor_info.get("ground_sampling_distance_m", 4.8)

        sensor_meta = SensorMetadataPayload(
            name=sensor_info.get("name", sensor_name),
            platform=sensor_info.get("platform", "Airborne"),
            total_bands=total_bands,
            valid_bands_used=valid_bands_count,
            wavelength_range_nm=[float(wls[0]), float(wls[-1])],
            ground_sampling_distance_m=float(gsd),
        )

        coord_meta = CoordinateMetadataPayload(
            latitude=float(latitude),
            longitude=float(longitude),
            agro_ecological_zone=agro_ecological_zone,
            flightline_id=flightline_id,
            flightline_name=flightline_name,
        )

        curve_payload = SpectralCurvePayload(
            wavelengths=plan.wls_rounded,
            reflectance=np.round(r_clamped, 4).tolist(),
            hull_reflectance=cr_result.hull_reflectance.tolist(),
            continuum_removed=cr_result.continuum_removed.tolist(),
            masked_windows=[list(w) for w in self.masked_windows],
            reference_curves=plan.ref_curves,
        )

        return DiagnosticPayload(
            sensor=sensor_meta,
            coordinates=coord_meta,
            spectral_curve=curve_payload,
            narrowband_indices=indices,
            continuum_diagnostics=cr_result.diagnostics,
            subpixel_abundances=subpixel,
            sam_classification=sam_result,
        )

    def analyze_cube(
        self,
        wavelengths: Sequence[float],
        cube: np.ndarray,
        sensor_name: str = "AVIRIS-NG India",
        output_file: Optional[str] = None,
        continuum_mode: str = "hull",
        flightline_id: str = "",
        map_info: Optional[Dict[str, Any]] = None,
        bbox: Optional[Sequence[float]] = None,
        crs_epsg: Optional[int] = None,
    ) -> Dict[str, Any]:
        """
        Executes high-throughput spatial analysis over a 3D hyperspectral cube (H, W, B).
        Returns spatial diagnostic rasters and optionally writes to .npz or georeferenced GeoTIFF/COG (.tif).
        """
        cube_arr = clamp_reflectance(cube, 0.0, 1.0)
        H, W, B = cube_arr.shape
        wls = np.asarray(wavelengths, dtype=np.float64)

        valid_indices = get_valid_band_indices(wls, self.masked_windows)
        resampled_em = self._get_resampled_endmembers(wls, flightline_id=flightline_id)

        logger.info("Computing cube narrowband indices for shape (%d, %d, %d)...", H, W, B)
        index_maps = compute_cube_indices(wls, cube_arr, masked_windows=self.masked_windows)

        logger.info("Computing cube continuum diagnostics (mode=%s)...", continuum_mode)
        continuum_maps = compute_cube_continuum_diagnostics(
            wls, cube_arr, mode=continuum_mode, masked_windows=self.masked_windows
        )

        logger.info("Computing cube FCLS unmixing...")
        abundance_cube, rmse_map, em_keys = compute_cube_unmixing(
            cube_arr,
            resampled_em,
            valid_band_indices=valid_indices
        )

        logger.info("Computing cube SAM classification...")
        sam_refs = [{"id": k, "label": k, "reflectance": v} for k, v in resampled_em.items()]
        sam_cube_results = compute_cube_sam(cube_arr, sam_refs, valid_band_indices=valid_indices)

        result_bundle = {
            "dimensions": {"rows": H, "cols": W, "bands": B},
            "indices": index_maps,
            "continuum": continuum_maps,
            "abundances": {
                "cube": abundance_cube,
                "endmembers": em_keys,
                "rmse": rmse_map,
            },
            "sam": sam_cube_results,
        }

        if output_file:
            if output_file.endswith(".npz"):
                np.savez_compressed(
                    output_file,
                    abundance_cube=abundance_cube,
                    rmse_map=rmse_map,
                    **index_maps,
                    **continuum_maps
                )
                logger.info("Saved cube analysis rasters to %s", output_file)
            elif output_file.endswith(".tif") or output_file.endswith(".tiff"):
                try:
                    layers = [abundance_cube, rmse_map[..., None]]
                    band_names = [f"abundance_{k}" for k in em_keys] + ["reconstruction_rmse"]
                    for k in sorted(index_maps.keys()):
                        layers.append(index_maps[k][..., None])
                        band_names.append(f"index_{k}")
                    stacked = np.concatenate(layers, axis=-1).astype(np.float32)
                    _write_geotiff_cog(
                        output_file,
                        stacked,
                        band_names,
                        map_info=map_info,
                        bbox=bbox,
                        crs_epsg=crs_epsg,
                    )
                except Exception as e:
                    logger.warning("Failed to save GeoTIFF raster: %s", e)

        return result_bundle


def main():
    parser = argparse.ArgumentParser(description="BharatSpectral Deterministic Hyperspectral Pipeline CLI")
    parser.add_argument("--flightline", type=str, help="Path to seed flightline JSON file")
    parser.add_argument("--row", type=int, default=0, help="Row index for single-pixel inspection")
    parser.add_argument("--col", type=int, default=0, help="Col index for single-pixel inspection")
    parser.add_argument("--output", type=str, help="Output JSON path")
    parser.add_argument("--benchmark", action="store_true", help="Run latency benchmark on flightline pixels")

    args = parser.parse_args()
    engine = HyperspectralDiagnosticEngine()

    if args.flightline:
        with open(args.flightline, "r", encoding="utf-8") as f:
            data = json.load(f)

        wavelengths = data["wavelengths"]
        pixels = data["pixels"]
        grid = data.get("grid", {"rows": 20, "cols": 20})

        target_pixel = None
        for p in pixels:
            if p["row"] == args.row and p["col"] == args.col:
                target_pixel = p
                break
        if not target_pixel:
            target_pixel = pixels[0]

        payload = engine.analyze_pixel(
            wavelengths=wavelengths,
            reflectance=target_pixel["reflectance"],
            sensor_name=data.get("sensor", "AVIRIS-NG India"),
            latitude=target_pixel.get("lat", 21.1458),
            longitude=target_pixel.get("lon", 79.0882),
            agro_ecological_zone=data.get("agro_zone", "Indian Agroecosystem"),
            flightline_id=data.get("id", ""),
            flightline_name=data.get("name", ""),
            ground_sampling_distance_m=data.get("gsd_m", 4.8),
        )

        out_json = payload.to_json(indent=2)
        if args.output:
            with open(args.output, "w", encoding="utf-8") as f:
                f.write(out_json)
            print(f"Diagnostic payload saved to {args.output}")
        else:
            print(out_json[:500] + "\n... [truncated]")

        if args.benchmark:
            n_samples = min(100, len(pixels))
            start_t = time.perf_counter()
            for i in range(n_samples):
                p = pixels[i]
                _ = engine.analyze_pixel(
                    wavelengths=wavelengths,
                    reflectance=p["reflectance"],
                    sensor_name=data.get("sensor", "AVIRIS-NG India")
                )
            elapsed = (time.perf_counter() - start_t) * 1000.0 / n_samples
            print(f"Benchmark: {n_samples} pixels evaluated, avg latency: {elapsed:.2f} ms/pixel")
    else:
        # Default self-test with AVIRIS wavelengths
        wls = np.linspace(380.0, 2510.0, 425)
        spec = np.clip(0.05 + 0.35 / (1.0 + np.exp(-(wls - 720) / 15)), 0.0, 1.0)
        payload = engine.analyze_pixel(wls, spec)
        print("Hyperspectral Diagnostic Engine self-test successful:")
        print(payload.to_json()[:400] + "...")


if __name__ == "__main__":
    main()
