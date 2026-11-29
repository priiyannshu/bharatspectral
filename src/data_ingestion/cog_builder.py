"""
cog_builder.py - Pure-NumPy EPSG:3857 Cloud-Optimized GeoTIFF (COG) Pyramid Builder

Generates spec-compliant, internally tiled (256x256) DEFLATE-compressed RGBA
Cloud-Optimized GeoTIFFs aligned to Web Mercator XYZ tile grids across full 30+ km
AVIRIS-NG and NASA EMIT corridors, using bounded RAM via NumPy memmap streaming.
"""

from __future__ import annotations

import logging
import math
import os
import struct
import zlib
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

import numpy as np

from src.data_ingestion.preprocess_cubes import (
    mask_atmospheric_bands,
    open_envi_memmap,
    parse_envi_header,
    pixel_to_latlon,
)

logger = logging.getLogger("BharatSpectral.COGBuilder")

MERCATOR_HALF_WORLD = 20037508.342789244
EARTH_RADIUS_M = 6378137.0

NDRE_STOPS: List[Tuple[float, Tuple[int, int, int]]] = [
    (0.0, (127, 29, 29)),    # Bare / severe stress
    (0.35, (234, 179, 8)),   # Moderate
    (0.65, (34, 197, 94)),   # Healthy canopy
    (1.0, (6, 95, 70)),      # Dense high-nitrogen canopy
]

NDTI_STOPS: List[Tuple[float, Tuple[int, int, int]]] = [
    (0.0, (30, 58, 138)),    # Water / moist dark soil
    (0.45, (120, 53, 15)),   # Bare soil
    (0.75, (245, 158, 11)),  # Moderate residue
    (1.0, (254, 240, 138)),  # High dry combustible stubble
]


def stretch_channel(arr: np.ndarray, valid_mask: np.ndarray, p_low: float = 2.0, p_high: float = 98.0) -> np.ndarray:
    """Applies percentile stretch over valid pixels to uint8 [0, 255]."""
    out = np.zeros(arr.shape, dtype=np.uint8)
    valid_vals = arr[valid_mask]
    if valid_vals.size == 0:
        return out
    lo = float(np.percentile(valid_vals, p_low))
    hi = float(np.percentile(valid_vals, p_high))
    if hi - lo < 1e-6:
        hi = lo + 1e-3
    scaled = np.clip((arr - lo) / (hi - lo), 0.0, 1.0) * 255.0
    out[valid_mask] = scaled[valid_mask].astype(np.uint8)
    return out


def apply_colormap(
    index_arr: np.ndarray,
    valid_mask: np.ndarray,
    stops: List[Tuple[float, Tuple[int, int, int]]],
    vmin: float,
    vmax: float,
) -> np.ndarray:
    """Maps a scalar 2D array to RGB uint8 using piecewise-linear color stops."""
    h, w = index_arr.shape
    rgb = np.zeros((h, w, 3), dtype=np.uint8)
    t = np.clip((index_arr - vmin) / max(1e-6, vmax - vmin), 0.0, 1.0)

    positions = np.array([s[0] for s in stops], dtype=np.float64)
    colors = np.array([s[1] for s in stops], dtype=np.float64)

    for c_idx in range(3):
        rgb[:, :, c_idx] = np.interp(t, positions, colors[:, c_idx]).astype(np.uint8)
    rgb[~valid_mask] = 0
    return rgb


def compute_mode_rgba_dict(
    bands: Dict[str, np.ndarray],
    valid_mask: np.ndarray,
) -> Dict[str, np.ndarray]:
    """Computes RGBA uint8 images for rgb, cir, ndre, and ndti from narrowband reflectance arrays."""
    alpha = np.where(valid_mask, 255, 0).astype(np.uint8)
    r460 = bands["460"]
    r550 = bands["550"]
    r640 = bands["640"]
    r720 = bands["720"]
    r790 = bands["790"]
    r850 = bands["850"]
    r1660 = bands["1660"]
    r2330 = bands["2330"]

    def _to_rgba(rgb_u8: np.ndarray) -> np.ndarray:
        return np.dstack([rgb_u8, alpha])

    rgb_u8 = np.stack(
        [stretch_channel(r640, valid_mask), stretch_channel(r550, valid_mask), stretch_channel(r460, valid_mask)],
        axis=-1,
    )
    cir_u8 = np.stack(
        [stretch_channel(r850, valid_mask), stretch_channel(r640, valid_mask), stretch_channel(r550, valid_mask)],
        axis=-1,
    )

    ndre_sum = r790 + r720
    ndre_denom = np.where(np.abs(ndre_sum) > 1e-3, ndre_sum, 1.0)
    ndre = np.where(valid_mask & (np.abs(ndre_sum) > 1e-3), np.clip((r790 - r720) / ndre_denom, -1.0, 1.0), 0.0)
    ndre_u8 = apply_colormap(ndre, valid_mask, NDRE_STOPS, vmin=-0.05, vmax=0.55)

    ndti_sum = r1660 + r2330
    ndti_denom = np.where(np.abs(ndti_sum) > 1e-3, ndti_sum, 1.0)
    ndti = np.where(valid_mask & (np.abs(ndti_sum) > 1e-3), np.clip((r1660 - r2330) / ndti_denom, -1.0, 1.0), 0.0)
    ndti_u8 = apply_colormap(ndti, valid_mask, NDTI_STOPS, vmin=-0.1, vmax=0.45)

    return {
        "rgb": _to_rgba(rgb_u8),
        "cir": _to_rgba(cir_u8),
        "ndre": _to_rgba(ndre_u8),
        "ndti": _to_rgba(ndti_u8),
    }


def latlon_to_mercator(lat_deg: np.ndarray, lon_deg: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    """Vectorized WGS-84 (lat, lon) -> EPSG:3857 Web Mercator (x, y) meters."""
    x = np.asarray(lon_deg, dtype=np.float64) * (MERCATOR_HALF_WORLD / 180.0)
    lat_c = np.clip(np.asarray(lat_deg, dtype=np.float64), -85.05112878, 85.05112878)
    y = np.log(np.tan(np.pi / 4.0 + np.radians(lat_c) / 2.0)) * EARTH_RADIUS_M
    return x, y


def mercator_to_latlon(x: np.ndarray, y: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    """Vectorized EPSG:3857 (x, y) meters -> WGS-84 (lat, lon) degrees."""
    lon = np.asarray(x, dtype=np.float64) * (180.0 / MERCATOR_HALF_WORLD)
    lat = np.degrees(2.0 * np.arctan(np.exp(np.asarray(y, dtype=np.float64) / EARTH_RADIUS_M)) - np.pi / 2.0)
    return lat, lon


def latlon_to_utm_vec(
    lat_deg: np.ndarray,
    lon_deg: np.ndarray,
    zone: int,
    northern: bool = True,
) -> Tuple[np.ndarray, np.ndarray]:
    """Vectorized WGS-84 (lat, lon) -> UTM (easting, northing) meters."""
    a = 6378137.0
    f = 1.0 / 298.257223563
    e2 = f * (2.0 - f)
    ep2 = e2 / (1.0 - e2)
    k0 = 0.9996

    lat = np.radians(lat_deg)
    lon = np.radians(lon_deg)
    lon0 = math.radians((zone - 1) * 6.0 - 180.0 + 3.0)

    sin_lat = np.sin(lat)
    cos_lat = np.cos(lat)
    tan_lat = np.tan(lat)

    n = a / np.sqrt(1.0 - e2 * sin_lat * sin_lat)
    t = tan_lat * tan_lat
    c = ep2 * cos_lat * cos_lat
    a_coef = cos_lat * (lon - lon0)

    e4 = e2 * e2
    e6 = e4 * e2
    m = a * (
        (1.0 - e2 / 4.0 - 3.0 * e4 / 64.0 - 5.0 * e6 / 256.0) * lat
        - (3.0 * e2 / 8.0 + 3.0 * e4 / 32.0 + 45.0 * e6 / 1024.0) * np.sin(2.0 * lat)
        + (15.0 * e4 / 256.0 + 45.0 * e6 / 1024.0) * np.sin(4.0 * lat)
        - (35.0 * e6 / 3072.0) * np.sin(6.0 * lat)
    )

    easting = (
        k0
        * n
        * (
            a_coef
            + ((1.0 - t + c) * (a_coef ** 3)) / 6.0
            + ((5.0 - 18.0 * t + t * t + 72.0 * c - 58.0 * ep2) * (a_coef ** 5)) / 120.0
        )
        + 500000.0
    )

    northing = k0 * (
        m
        + n
        * tan_lat
        * (
            (a_coef * a_coef) / 2.0
            + ((5.0 - t + 9.0 * c + 4.0 * c * c) * (a_coef ** 4)) / 24.0
            + ((61.0 - 58.0 * t + t * t + 600.0 * c - 330.0 * ep2) * (a_coef ** 6)) / 720.0
        )
    )
    if not northern:
        northing = northing + 10000000.0
    return easting, northing


def _downsample_2x_rgba(children: Dict[Tuple[int, int], np.ndarray], px: int, py: int) -> Optional[np.ndarray]:
    """Builds a 256x256 parent RGBA tile from up to 4 (2x2) child tiles using alpha-weighted averaging."""
    canvas = np.zeros((512, 512, 4), dtype=np.uint8)
    has_child = False
    for dy in (0, 1):
        for dx in (0, 1):
            c_tile = children.get((2 * px + dx, 2 * py + dy))
            if c_tile is not None:
                canvas[dy * 256 : (dy + 1) * 256, dx * 256 : (dx + 1) * 256, :] = c_tile
                has_child = True
    if not has_child:
        return None

    blocks = canvas.reshape(256, 2, 256, 2, 4).astype(np.float32)
    alpha = blocks[:, :, :, :, 3:4]
    alpha_sum = alpha.sum(axis=(1, 3))
    out = np.zeros((256, 256, 4), dtype=np.uint8)
    nonzero = alpha_sum[:, :, 0] > 0
    if not np.any(nonzero):
        return None

    rgb_weighted = (blocks[:, :, :, :, :3] * alpha).sum(axis=(1, 3))
    out_rgb = np.zeros((256, 256, 3), dtype=np.float32)
    out_rgb[nonzero] = rgb_weighted[nonzero] / alpha_sum[nonzero]
    out[:, :, :3] = np.clip(np.round(out_rgb), 0, 255).astype(np.uint8)
    out[:, :, 3] = np.clip(np.round(alpha_sum[:, :, 0] / 4.0), 0, 255).astype(np.uint8)
    return out


def _write_epsg3857_cog(
    out_path: str,
    levels: List[Dict[str, Any]],
) -> None:
    """
    Writes a spec-compliant Little-Endian Classic TIFF / Cloud-Optimized GeoTIFF (EPSG:3857)
    with IFD0 (finest zoom) followed by overview IFDs and all compressed 256x256 tiles.

    Each level dict contains:
      width, height, tiles_across, tiles_down, origin_x, origin_y, scale_x, scale_y,
      tile_blobs (dict (tx, ty) -> zlib bytes), is_overview (bool)
    """
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    header_size = 8

    # First pass: compute byte layout of all IFDs and external tag payloads starting at offset 8
    cur_off = header_size
    ifd_records: List[Dict[str, Any]] = []

    for lvl in levels:
        num_tiles = lvl["tiles_across"] * lvl["tiles_down"]
        tags_meta: List[Tuple[int, int, int, bytes]] = []
        # Strictly ascending TIFF tag IDs!
        tags_meta.append((254, 4, 1, struct.pack("<I", 1 if lvl["is_overview"] else 0)))
        tags_meta.append((256, 4, 1, struct.pack("<I", lvl["width"])))
        tags_meta.append((257, 4, 1, struct.pack("<I", lvl["height"])))
        tags_meta.append((258, 3, 4, struct.pack("<4H", 8, 8, 8, 8)))
        tags_meta.append((259, 3, 1, struct.pack("<H", 8)))   # Compression = DEFLATE
        tags_meta.append((262, 3, 1, struct.pack("<H", 2)))   # Photometric = RGB
        tags_meta.append((277, 3, 1, struct.pack("<H", 4)))   # SamplesPerPixel = 4
        tags_meta.append((284, 3, 1, struct.pack("<H", 1)))   # PlanarConfiguration = 1
        tags_meta.append((322, 4, 1, struct.pack("<I", 256))) # TileWidth
        tags_meta.append((323, 4, 1, struct.pack("<I", 256))) # TileLength
        # Placeholder 324 TileOffsets & 325 TileByteCounts (filled after tile offsets known)
        tags_meta.append((324, 4, num_tiles, b"\x00" * (4 * num_tiles)))
        tags_meta.append((325, 4, num_tiles, b"\x00" * (4 * num_tiles)))
        tags_meta.append((338, 3, 1, struct.pack("<H", 2)))   # ExtraSamples = Unassociated Alpha
        tags_meta.append((33550, 12, 3, struct.pack("<3d", lvl["scale_x"], lvl["scale_y"], 0.0)))
        tags_meta.append((33922, 12, 6, struct.pack("<6d", 0.0, 0.0, 0.0, lvl["origin_x"], lvl["origin_y"], 0.0)))
        if not lvl["is_overview"]:
            # GeoKeyDirectoryTag: ProjCRS = EPSG:3857, ModelType = Projected (1), RasterType = PixelIsArea (1)
            geokeys = (1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, 3857)
            tags_meta.append((34735, 3, len(geokeys), struct.pack(f"<{len(geokeys)}H", *geokeys)))

        ifd_start = cur_off
        ifd_body_size = 2 + len(tags_meta) * 12 + 4
        cur_off += ifd_body_size

        ext_offsets: Dict[int, int] = {}
        for tag_id, _t_type, _cnt, payload in tags_meta:
            if len(payload) > 4:
                if cur_off % 2 != 0:
                    cur_off += 1
                ext_offsets[tag_id] = cur_off
                cur_off += len(payload)

        ifd_records.append(
            {
                "lvl": lvl,
                "ifd_start": ifd_start,
                "ifd_end_check": cur_off,
                "tags_meta": tags_meta,
                "ext_offsets": ext_offsets,
            }
        )

    # Second pass: assign compressed tile offsets right after the IFD block
    tile_cursor = cur_off
    for rec in ifd_records:
        lvl = rec["lvl"]
        ta = lvl["tiles_across"]
        td = lvl["tiles_down"]
        offsets = [0] * (ta * td)
        counts = [0] * (ta * td)
        ordered_blobs: List[bytes] = []
        for ty in range(td):
            for tx in range(ta):
                blob = lvl["tile_blobs"].get((tx, ty))
                if blob:
                    idx = ty * ta + tx
                    offsets[idx] = tile_cursor
                    counts[idx] = len(blob)
                    ordered_blobs.append(blob)
                    tile_cursor += len(blob)
        rec["ordered_blobs"] = ordered_blobs
        # Replace placeholders for 324 & 325
        new_tags = []
        for tag_id, t_type, cnt, payload in rec["tags_meta"]:
            if tag_id == 324:
                payload = struct.pack(f"<{cnt}I", *offsets)
            elif tag_id == 325:
                payload = struct.pack(f"<{cnt}I", *counts)
            new_tags.append((tag_id, t_type, cnt, payload))
        rec["tags_meta"] = new_tags

    # Write file sequentially
    with open(out_path, "wb") as f:
        f.write(b"II")
        f.write(struct.pack("<HI", 42, ifd_records[0]["ifd_start"]))

        for idx, rec in enumerate(ifd_records):
            assert f.tell() == rec["ifd_start"]
            next_ifd = ifd_records[idx + 1]["ifd_start"] if idx + 1 < len(ifd_records) else 0
            tags_meta = rec["tags_meta"]
            f.write(struct.pack("<H", len(tags_meta)))

            for tag_id, t_type, cnt, payload in tags_meta:
                if len(payload) <= 4:
                    padded = payload + b"\x00" * (4 - len(payload))
                    f.write(struct.pack("<HHI", tag_id, t_type, cnt))
                    f.write(padded)
                else:
                    f.write(struct.pack("<HHII", tag_id, t_type, cnt, rec["ext_offsets"][tag_id]))

            f.write(struct.pack("<I", next_ifd))

            for tag_id, _t_type, _cnt, payload in tags_meta:
                if len(payload) > 4:
                    if f.tell() < rec["ext_offsets"][tag_id]:
                        f.write(b"\x00" * (rec["ext_offsets"][tag_id] - f.tell()))
                    f.write(payload)

        assert f.tell() == cur_off
        for rec in ifd_records:
            for blob in rec["ordered_blobs"]:
                f.write(blob)


def build_cog_pyramids_from_rgba_swath(
    rgba_modes: Dict[str, np.ndarray],
    corridor_corners_lonlat: List[List[float]],
    inverse_mapper: Callable[[np.ndarray, np.ndarray], Tuple[np.ndarray, np.ndarray]],
    out_cog_dir: str,
    z_min: int,
    z_max: int,
) -> Dict[str, Any]:
    """
    Resamples full-corridor RGBA images onto XYZ-aligned EPSG:3857 tiles at z_max,
    builds 2x2 overviews down to z_min, and writes 4 Cloud-Optimized GeoTIFFs.
    """
    os.makedirs(out_cog_dir, exist_ok=True)
    lons_c = np.array([pt[0] for pt in corridor_corners_lonlat], dtype=np.float64)
    lats_c = np.array([pt[1] for pt in corridor_corners_lonlat], dtype=np.float64)
    mx_c, my_c = latlon_to_mercator(lats_c, lons_c)

    span_min = (2.0 * MERCATOR_HALF_WORLD) / (2 ** z_min)
    x_min_0 = max(0, int(math.floor((float(np.min(mx_c)) + MERCATOR_HALF_WORLD) / span_min)))
    x_max_0 = min((2 ** z_min) - 1, int(math.floor((float(np.max(mx_c)) + MERCATOR_HALF_WORLD) / span_min)))
    y_min_0 = max(0, int(math.floor((MERCATOR_HALF_WORLD - float(np.max(my_c))) / span_min)))
    y_max_0 = min((2 ** z_min) - 1, int(math.floor((MERCATOR_HALF_WORLD - float(np.min(my_c))) / span_min)))

    scale_factor_z = 2 ** (z_max - z_min)
    tx_base = x_min_0 * scale_factor_z
    ty_base = y_min_0 * scale_factor_z
    tiles_across_max = (x_max_0 - x_min_0 + 1) * scale_factor_z
    tiles_down_max = (y_max_0 - y_min_0 + 1) * scale_factor_z

    span_max = (2.0 * MERCATOR_HALF_WORLD) / (2 ** z_max)
    px_scale_max = span_max / 256.0
    origin_x = -MERCATOR_HALF_WORLD + x_min_0 * span_min
    origin_y = MERCATOR_HALF_WORLD - y_min_0 * span_min

    # Precompute active z_max tile coordinates -> sampled (row, col) maps ONCE across all 4 modes!
    first_arr = next(iter(rgba_modes.values()))
    src_h, src_w = first_arr.shape[:2]

    # Sample coarse grid across tiles at z_max to prune blank off-swath tiles rapidly
    ox_vec = (np.arange(256, dtype=np.float64) + 0.5) * px_scale_max
    oy_vec = (np.arange(256, dtype=np.float64) + 0.5) * px_scale_max
    active_tile_coords: Dict[Tuple[int, int], Tuple[np.ndarray, np.ndarray, np.ndarray]] = {}

    for ty_rel in range(tiles_down_max):
        global_ty = ty_base + ty_rel
        tile_top_y = MERCATOR_HALF_WORLD - global_ty * span_max
        tile_bot_y = tile_top_y - span_max
        for tx_rel in range(tiles_across_max):
            global_tx = tx_base + tx_rel
            tile_left_x = -MERCATOR_HALF_WORLD + global_tx * span_max
            tile_right_x = tile_left_x + span_max

            # Quick 5x5 probe inside tile to avoid allocating 256x256 meshgrids on empty off-swath tiles
            px_probe = np.linspace(tile_left_x, tile_right_x, 5)
            py_probe = np.linspace(tile_top_y, tile_bot_y, 5)
            gx_p, gy_p = np.meshgrid(px_probe, py_probe)
            lat_p, lon_p = mercator_to_latlon(gx_p, gy_p)
            sr_p, sc_p = inverse_mapper(lat_p, lon_p)
            if not np.any((sr_p >= -4) & (sr_p < src_h + 4) & (sc_p >= -4) & (sc_p < src_w + 4)):
                continue

            wx = tile_left_x + ox_vec
            wy = tile_top_y - oy_vec
            gx, gy = np.meshgrid(wx, wy)
            lat_g, lon_g = mercator_to_latlon(gx, gy)
            sr, sc = inverse_mapper(lat_g, lon_g)
            inb = (sr >= 0) & (sr < src_h) & (sc >= 0) & (sc < src_w)
            if not np.any(inb):
                continue
            active_tile_coords[(tx_rel, ty_rel)] = (inb, sr[inb], sc[inb])

    logger.info(
        "COG pyramid grid z=%d..%d (%dx%d tiles at z_max, %d active swath tiles)",
        z_min,
        z_max,
        tiles_across_max,
        tiles_down_max,
        len(active_tile_coords),
    )

    cog_paths: Dict[str, str] = {}
    for mode, src_rgba in rgba_modes.items():
        # Build finest z_max tiles
        level_tiles: Dict[int, Dict[Tuple[int, int], np.ndarray]] = {z_max: {}}
        for (tx_rel, ty_rel), (inb, sr_inb, sc_inb) in active_tile_coords.items():
            sampled_rgba = src_rgba[sr_inb, sc_inb, :]
            if not np.any(sampled_rgba[:, 3] > 0):
                continue
            tile_buf = np.zeros((256, 256, 4), dtype=np.uint8)
            tile_buf[inb] = sampled_rgba
            level_tiles[z_max][(tx_rel, ty_rel)] = tile_buf

        # Build overview levels z_max - 1 .. z_min
        for z in range(z_max - 1, z_min - 1, -1):
            children = level_tiles[z + 1]
            parent_coords = {(tx // 2, ty // 2) for (tx, ty) in children.keys()}
            parents: Dict[Tuple[int, int], np.ndarray] = {}
            for px, py in parent_coords:
                down = _downsample_2x_rgba(children, px, py)
                if down is not None:
                    parents[(px, py)] = down
            level_tiles[z] = parents

        # Compress tiles per level and assemble IFD descriptors (z_max -> z_min)
        ifd_levels: List[Dict[str, Any]] = []
        for z in range(z_max, z_min - 1, -1):
            div = 2 ** (z_max - z)
            ta = max(1, tiles_across_max // div)
            td = max(1, tiles_down_max // div)
            span_z = (2.0 * MERCATOR_HALF_WORLD) / (2 ** z)
            px_scale_z = span_z / 256.0
            blobs = {
                coord: zlib.compress(arr.tobytes(), level=6)
                for coord, arr in level_tiles[z].items()
            }
            ifd_levels.append(
                {
                    "width": ta * 256,
                    "height": td * 256,
                    "tiles_across": ta,
                    "tiles_down": td,
                    "origin_x": origin_x,
                    "origin_y": origin_y,
                    "scale_x": px_scale_z,
                    "scale_y": px_scale_z,
                    "tile_blobs": blobs,
                    "is_overview": z != z_max,
                }
            )

        out_tif = os.path.join(out_cog_dir, f"{mode}.cog.tif")
        _write_epsg3857_cog(out_tif, ifd_levels)
        cog_paths[mode] = out_tif
        logger.info("Wrote %s (%.2f MB)", out_tif, os.path.getsize(out_tif) / (1024 * 1024))

    tile_bounds = [
        round(float(np.min(lons_c)), 6),
        round(float(np.min(lats_c)), 6),
        round(float(np.max(lons_c)), 6),
        round(float(np.max(lats_c)), 6),
    ]
    return {
        "cog_paths": cog_paths,
        "tile_minzoom": z_min,
        "tile_maxzoom": z_max,
        "tile_bounds": tile_bounds,
        "corridor_bbox": tile_bounds,
        "corridor_corners_lonlat": corridor_corners_lonlat,
    }


def _read_envi_full_band(
    mm: np.memmap,
    hdr: Dict[str, Any],
    band_idx: int,
    row_chunk: int = 1024,
) -> np.ndarray:
    """Reads a single full-corridor 2D band from an ENVI memmap in bounded RAM."""
    H, W = hdr["lines"], hdr["samples"]
    interleave = hdr["interleave"]
    if interleave == "bsq":
        return np.asarray(mm[band_idx, :, :], dtype=np.float32)

    out = np.empty((H, W), dtype=np.float32)
    for r0 in range(0, H, row_chunk):
        r1 = min(H, r0 + row_chunk)
        if interleave == "bil":
            out[r0:r1, :] = mm[r0:r1, band_idx, :]
        else:
            out[r0:r1, :] = mm[r0:r1, :, band_idx]
    return out


def build_envi_corridor_cogs(
    hdr_path: str,
    bin_path: str,
    out_cog_dir: str,
    z_min: int = 10,
    z_max: int = 15,
) -> Dict[str, Any]:
    """Builds full-corridor EPSG:3857 RGBA COGs directly from a raw ENVI .hdr + .bin flightline."""
    hdr = parse_envi_header(hdr_path)
    mm = open_envi_memmap(bin_path, hdr)
    H, W = hdr["lines"], hdr["samples"]
    wls = np.asarray(hdr["wavelengths"], dtype=np.float64)
    nodata = float(hdr["nodata"])
    valid_bands = mask_atmospheric_bands(hdr["wavelengths"], bbl=hdr.get("bbl"))

    # Determine valid swath mask from 3 well-spaced clean bands
    probe_sel = [valid_bands[int(f * (len(valid_bands) - 1))] for f in (0.15, 0.5, 0.85)] if valid_bands else [0]
    valid_mask = np.ones((H, W), dtype=bool)
    band_cache: Dict[int, np.ndarray] = {}

    def get_raw_band(b_idx: int) -> np.ndarray:
        if b_idx not in band_cache:
            band_cache[b_idx] = _read_envi_full_band(mm, hdr, b_idx)
        return band_cache[b_idx]

    for pb in probe_sel:
        arr = get_raw_band(pb)
        valid_mask &= np.isfinite(arr) & (arr != nodata) & (arr > -0.5) & (arr < 2.0)

    def band_at(target_nm: float) -> np.ndarray:
        if target_nm <= wls[0]:
            idx0, idx1, t = 0, 0, 0.0
        elif target_nm >= wls[-1]:
            idx0, idx1, t = len(wls) - 1, len(wls) - 1, 0.0
        else:
            pos = int(np.searchsorted(wls, target_nm, side="left"))
            if abs(wls[pos] - target_nm) <= 1e-3:
                idx0, idx1, t = pos, pos, 0.0
            else:
                idx0 = max(0, pos - 1)
                idx1 = min(len(wls) - 1, pos)
                dx = wls[idx1] - wls[idx0]
                t = float((target_nm - wls[idx0]) / dx) if abs(dx) > 1e-7 else 0.0

        b0 = np.clip(np.nan_to_num(get_raw_band(idx0), nan=0.0), 0.0, 1.0)
        if idx0 == idx1 or t == 0.0:
            res = b0
        else:
            b1 = np.clip(np.nan_to_num(get_raw_band(idx1), nan=0.0), 0.0, 1.0)
            res = b0 + t * (b1 - b0)
        res[~valid_mask] = 0.0
        return res

    target_bands = {
        "460": band_at(460.0),
        "550": band_at(550.0),
        "640": band_at(640.0),
        "720": band_at(720.0),
        "790": band_at(790.0),
        "850": band_at(850.0),
        "1660": band_at(1660.0),
        "2330": band_at(2330.0),
    }
    band_cache.clear()
    del mm

    rgba_modes = compute_mode_rgba_dict(target_bands, valid_mask)
    del target_bands, valid_mask

    mi = hdr["map_info"]
    tl_lat, tl_lon = pixel_to_latlon(0, 0, mi)
    tr_lat, tr_lon = pixel_to_latlon(0, W, mi)
    br_lat, br_lon = pixel_to_latlon(H, W, mi)
    bl_lat, bl_lon = pixel_to_latlon(H, 0, mi)
    corridor_corners = [
        [round(tl_lon, 6), round(tl_lat, 6)],
        [round(tr_lon, 6), round(tr_lat, 6)],
        [round(br_lon, 6), round(br_lat, 6)],
        [round(bl_lon, 6), round(bl_lat, 6)],
    ]

    px_x = abs(float(mi["pixel_size_x"]))
    px_y = abs(float(mi["pixel_size_y"]))
    theta = math.radians(float(mi.get("rotation_deg", 0.0)))
    cos_t = math.cos(theta)
    sin_t = math.sin(theta)
    ref_x = float(mi["ref_pixel_x"])
    ref_y = float(mi["ref_pixel_y"])
    easting0 = float(mi["easting"])
    northing0 = float(mi["northing"])
    is_utm = str(mi.get("projection", "")).upper() == "UTM" and "utm_zone" in mi

    def inverse_mapper(lat_arr: np.ndarray, lon_arr: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
        if is_utm:
            northern = not str(mi.get("hemisphere", "N")).upper().startswith("S")
            x_c, y_c = latlon_to_utm_vec(lat_arr, lon_arr, int(mi["utm_zone"]), northern=northern)
        else:
            x_c, y_c = lon_arr, lat_arr
        de = x_c - easting0
        dn = y_c - northing0
        col = np.floor((de * cos_t + dn * sin_t) / px_x + ref_x - 1.0).astype(np.int32)
        row = np.floor((de * sin_t - dn * cos_t) / px_y + ref_y - 1.0).astype(np.int32)
        return row, col

    return build_cog_pyramids_from_rgba_swath(
        rgba_modes=rgba_modes,
        corridor_corners_lonlat=corridor_corners,
        inverse_mapper=inverse_mapper,
        out_cog_dir=out_cog_dir,
        z_min=z_min,
        z_max=z_max,
    )


def build_emit_corridor_cogs(
    nc_path: str,
    out_cog_dir: str,
    z_min: int = 8,
    z_max: int = 12,
) -> Dict[str, Any]:
    """Builds full-swath EPSG:3857 RGBA COGs directly from a NASA EMIT L2A NetCDF4 (.nc) granule."""
    try:
        import netCDF4 as nc
    except ImportError as exc:
        raise RuntimeError("netCDF4 is required to build EMIT COGs.") from exc

    with nc.Dataset(str(nc_path), "r") as ds:
        refl_var = ds.variables["reflectance"]
        H, W, bands = refl_var.shape

        if "sensor_band_parameters" in ds.groups:
            sb = ds.groups["sensor_band_parameters"]
            wls = np.asarray(sb.variables["wavelengths"][:], dtype=np.float64)
            good_wl = (
                np.asarray(sb.variables["good_wavelengths"][:], dtype=bool)
                if "good_wavelengths" in sb.variables
                else np.ones((bands,), dtype=bool)
            )
        else:
            wls = np.round(np.linspace(381.0, 2493.0, bands), 2)
            good_wl = np.ones((bands,), dtype=bool)

        valid_bands = mask_atmospheric_bands(wls.tolist(), bbl=good_wl.astype(int).tolist())
        probe_sel = [valid_bands[int(f * (len(valid_bands) - 1))] for f in (0.15, 0.5, 0.85)] if valid_bands else [0]
        band_cache: Dict[int, np.ndarray] = {}

        def get_raw_band(b_idx: int) -> np.ndarray:
            if b_idx not in band_cache:
                band_cache[b_idx] = np.asarray(refl_var[:, :, b_idx], dtype=np.float32)
            return band_cache[b_idx]

        valid_mask = np.ones((H, W), dtype=bool)
        for pb in probe_sel:
            arr = get_raw_band(pb)
            valid_mask &= np.isfinite(arr) & (arr > -0.05) & (arr < 2.0)

        def band_at(target_nm: float) -> np.ndarray:
            if target_nm <= wls[0]:
                idx0, idx1, t = 0, 0, 0.0
            elif target_nm >= wls[-1]:
                idx0, idx1, t = len(wls) - 1, len(wls) - 1, 0.0
            else:
                pos = int(np.searchsorted(wls, target_nm, side="left"))
                if abs(wls[pos] - target_nm) <= 1e-3:
                    idx0, idx1, t = pos, pos, 0.0
                else:
                    idx0 = max(0, pos - 1)
                    idx1 = min(len(wls) - 1, pos)
                    dx = wls[idx1] - wls[idx0]
                    t = float((target_nm - wls[idx0]) / dx) if abs(dx) > 1e-7 else 0.0

            b0 = np.clip(np.nan_to_num(get_raw_band(idx0), nan=0.0), 0.0, 1.0)
            if idx0 == idx1 or t == 0.0:
                res = b0
            else:
                b1 = np.clip(np.nan_to_num(get_raw_band(idx1), nan=0.0), 0.0, 1.0)
                res = b0 + t * (b1 - b0)
            res[~valid_mask] = 0.0
            return res

        target_bands = {
            "460": band_at(460.0),
            "550": band_at(550.0),
            "640": band_at(640.0),
            "720": band_at(720.0),
            "790": band_at(790.0),
            "850": band_at(850.0),
            "1660": band_at(1660.0),
            "2330": band_at(2330.0),
        }
        band_cache.clear()

        if "location" not in ds.groups or "lat" not in ds.groups["location"].variables:
            raise ValueError(f"EMIT granule missing location/lat & lon groups: {nc_path}")
        loc = ds.groups["location"]
        lats = np.asarray(loc.variables["lat"][:, :], dtype=np.float64)
        lons = np.asarray(loc.variables["lon"][:, :], dtype=np.float64)

    rgba_modes = compute_mode_rgba_dict(target_bands, valid_mask)
    del target_bands

    # Fit 2nd-order polynomial (dlon, dlat) -> (row, col) across valid swath pixels
    step_r = max(1, H // 64)
    step_c = max(1, W // 64)
    rr, cc = np.meshgrid(np.arange(0, H, step_r), np.arange(0, W, step_c), indexing="ij")
    sub_lat = lats[::step_r, ::step_c]
    sub_lon = lons[::step_r, ::step_c]
    sub_ok = np.isfinite(sub_lat) & np.isfinite(sub_lon) & valid_mask[::step_r, ::step_c]
    if np.sum(sub_ok) < 12:
        sub_ok = np.isfinite(sub_lat) & np.isfinite(sub_lon)

    lat0 = float(np.mean(sub_lat[sub_ok]))
    lon0 = float(np.mean(sub_lon[sub_ok]))
    dlon = sub_lon[sub_ok] - lon0
    dlat = sub_lat[sub_ok] - lat0
    design = np.column_stack([np.ones_like(dlon), dlon, dlat, dlon ** 2, dlon * dlat, dlat ** 2])
    row_coef, *_ = np.linalg.lstsq(design, rr[sub_ok].astype(np.float64), rcond=None)
    col_coef, *_ = np.linalg.lstsq(design, cc[sub_ok].astype(np.float64), rcond=None)

    corridor_corners = [
        [round(float(lons[0, 0]), 6), round(float(lats[0, 0]), 6)],
        [round(float(lons[0, W - 1]), 6), round(float(lats[0, W - 1]), 6)],
        [round(float(lons[H - 1, W - 1]), 6), round(float(lats[H - 1, W - 1]), 6)],
        [round(float(lons[H - 1, 0]), 6), round(float(lats[H - 1, 0]), 6)],
    ]
    del lats, lons, valid_mask

    def inverse_mapper(lat_arr: np.ndarray, lon_arr: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
        dl = lon_arr - lon0
        da = lat_arr - lat0
        r_f = (
            row_coef[0]
            + row_coef[1] * dl
            + row_coef[2] * da
            + row_coef[3] * (dl * dl)
            + row_coef[4] * (dl * da)
            + row_coef[5] * (da * da)
        )
        c_f = (
            col_coef[0]
            + col_coef[1] * dl
            + col_coef[2] * da
            + col_coef[3] * (dl * dl)
            + col_coef[4] * (dl * da)
            + col_coef[5] * (da * da)
        )
        return np.round(r_f).astype(np.int32), np.round(c_f).astype(np.int32)

    return build_cog_pyramids_from_rgba_swath(
        rgba_modes=rgba_modes,
        corridor_corners_lonlat=corridor_corners,
        inverse_mapper=inverse_mapper,
        out_cog_dir=out_cog_dir,
        z_min=z_min,
        z_max=z_max,
    )
