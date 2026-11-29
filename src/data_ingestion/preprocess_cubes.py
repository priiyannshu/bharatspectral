"""
preprocess_cubes.py - Real Hyperspectral ENVI Cube Reader & Preprocessor.

Zero-GDAL, low-RAM implementation using numpy.memmap for multi-gigabyte
AVIRIS-NG India L2 reflectance (.hdr + .bin) flightlines on Raspberry Pi 5 (s1):
- Parses ENVI .hdr headers (dimensions, interleave BIL/BIP/BSQ, wavelengths, UTM map info)
- Converts UTM Easting/Northing coordinates to WGS-84 (lat, lon) in pure NumPy/math
- Selects high-validity spatial crops avoiding rotated flightline nodata (-9999) margins
- Applies atmospheric water vapor masking (1350-1450 nm, 1800-1950 nm)
- Clamps reflectance to [0.0, 1.0] and exports quantized uint16 BIP cubes (scale=10000)
"""

import argparse
import json
import logging
import math
import os
import re
import sys
from typing import Any, Dict, List, Optional, Sequence, Tuple

import numpy as np

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("BharatSpectral.Preprocess")

ATMOSPHERIC_ABSORPTION_WINDOWS: List[Tuple[float, float]] = [
    (1350.0, 1450.0),  # Strong atmospheric water vapor absorption
    (1800.0, 1950.0),  # Major water vapor / CO2 absorption gap
]

# ENVI data type codes -> NumPy base dtype (without endianness)
ENVI_DTYPE_MAP: Dict[int, str] = {
    1: "u1",
    2: "i2",
    3: "i4",
    4: "f4",
    5: "f8",
    12: "u2",
    13: "u4",
    14: "i8",
    15: "u8",
}

UINT16_SCALE = 10000.0
UINT16_NODATA = 65535


def mask_atmospheric_bands(
    wavelengths: Sequence[float],
    cube_data: Any = None,
    bbl: Optional[Sequence[int]] = None,
) -> List[int]:
    """
    Identifies clean spectral bands outside atmospheric absorption windows
    and ENVI Bad Bands List (bbl == 0) entries. Returns valid band indices.
    """
    has_bbl = bbl is not None and len(bbl) == len(wavelengths)
    valid_indices: List[int] = []
    for idx, wl in enumerate(wavelengths):
        if has_bbl and int(bbl[idx]) == 0:
            continue
        is_bad = any(start <= float(wl) <= end for start, end in ATMOSPHERIC_ABSORPTION_WINDOWS)
        if not is_bad:
            valid_indices.append(idx)
    logger.info("Atmospheric/BBL masking: %d / %d clean bands retained.", len(valid_indices), len(wavelengths))
    return valid_indices


def normalize_reflectance(cube: np.ndarray, scale_factor: float = UINT16_SCALE) -> np.ndarray:
    """Scales integer reflectance values [0, 10000] to float [0.0, 1.0]."""
    return cube / scale_factor


def _strip_comment_outside_braces(line: str, in_braces: bool) -> Tuple[str, bool]:
    """Strips ENVI ';' comments outside '{ ... }' blocks and tracks multi-line brace state."""
    out_chars: List[str] = []
    for ch in line:
        if ch == "{":
            in_braces = True
            out_chars.append(ch)
        elif ch == "}":
            in_braces = False
            out_chars.append(ch)
        elif ch == ";" and not in_braces:
            break
        else:
            out_chars.append(ch)
    return "".join(out_chars).strip(), in_braces


def parse_envi_header(hdr_path: str) -> Dict[str, Any]:
    """Parses a standard ENVI .hdr file, handling multi-line { ... } blocks and inline ';' comments."""
    with open(hdr_path, "r", encoding="utf-8", errors="replace") as f:
        raw_text = f.read()

    fields: Dict[str, str] = {}
    lines = raw_text.splitlines()
    i = 0
    while i < len(lines):
        cleaned, in_braces = _strip_comment_outside_braces(lines[i], False)
        i += 1
        if not cleaned or cleaned.upper() == "ENVI":
            continue
        if "=" not in cleaned:
            continue
        key, val = cleaned.split("=", 1)
        key = key.strip().lower()
        val = val.strip()

        if val.startswith("{") and "}" not in val:
            buf = [val]
            while i < len(lines):
                nxt_cleaned, in_braces = _strip_comment_outside_braces(lines[i], in_braces or True)
                i += 1
                if nxt_cleaned:
                    buf.append(nxt_cleaned)
                if not in_braces or "}" in nxt_cleaned:
                    break
            val = " ".join(buf)

        if val.startswith("{"):
            end_brace = val.rfind("}")
            if end_brace != -1:
                val = val[1:end_brace].strip()
        fields[key] = val

    samples = int(fields["samples"])
    lines_cnt = int(fields["lines"])
    bands = int(fields["bands"])
    data_type = int(fields.get("data type", 4))
    byte_order = int(fields.get("byte order", 0))
    interleave = fields.get("interleave", "bil").strip().lower()
    header_offset = int(fields.get("header offset", 0))
    nodata = float(fields.get("data ignore value", -9999.0))

    endian = "<" if byte_order == 0 else ">"
    if data_type not in ENVI_DTYPE_MAP:
        raise ValueError(f"Unsupported ENVI data type code: {data_type}")
    dtype = np.dtype(endian + ENVI_DTYPE_MAP[data_type])

    wl_units = fields.get("wavelength units", "").strip().lower()
    wavelengths: List[float] = []
    if "wavelength" in fields:
        wavelengths = [float(x) for x in re.split(r"[,\s]+", fields["wavelength"].strip()) if x]
        if len(wavelengths) != bands:
            raise ValueError(
                f"ENVI header wavelength count ({len(wavelengths)}) does not match bands ({bands}) in {hdr_path}"
            )
        if wl_units in ("micrometers", "micrometer", "um", "µm"):
            wavelengths = [round(w * 1000.0, 2) for w in wavelengths]
        elif wl_units in ("nanometers", "nanometer", "nm"):
            wavelengths = [round(w, 2) for w in wavelengths]
        elif wavelengths and max(wavelengths) < 50.0:
            wavelengths = [round(w * 1000.0, 2) for w in wavelengths]
        else:
            wavelengths = [round(w, 2) for w in wavelengths]
    else:
        wavelengths = np.round(np.linspace(380.0, 2510.0, bands), 2).tolist()

    bbl: Optional[List[int]] = None
    if "bbl" in fields:
        parsed_bbl = [int(float(x)) for x in re.split(r"[,\s]+", fields["bbl"].strip()) if x]
        if len(parsed_bbl) == bands:
            bbl = parsed_bbl
        else:
            logger.warning("Ignoring ENVI bbl length %d != bands %d in %s", len(parsed_bbl), bands, hdr_path)

    map_info = _parse_map_info(fields.get("map info", ""))

    return {
        "samples": samples,
        "lines": lines_cnt,
        "bands": bands,
        "interleave": interleave,
        "dtype": dtype,
        "header_offset": header_offset,
        "nodata": nodata,
        "wavelengths": wavelengths,
        "wavelength_units": wl_units or "nanometers",
        "bbl": bbl,
        "map_info": map_info,
    }


def _parse_map_info(raw_map_info: str) -> Dict[str, Any]:
    """Parses ENVI map info string (UTM/Geographic projection, tie point, pixel size, rotation)."""
    if not raw_map_info:
        return {}
    parts = [p.strip() for p in raw_map_info.split(",")]
    if len(parts) < 7:
        return {"raw": raw_map_info}

    proj_name = parts[0]
    ref_x = float(parts[1])
    ref_y = float(parts[2])
    easting = float(parts[3])
    northing = float(parts[4])
    px_x = float(parts[5])
    px_y = float(parts[6])

    info: Dict[str, Any] = {
        "projection": proj_name,
        "ref_pixel_x": ref_x,
        "ref_pixel_y": ref_y,
        "easting": easting,
        "northing": northing,
        "pixel_size_x": px_x,
        "pixel_size_y": px_y,
        "rotation_deg": 0.0,
    }

    if proj_name.upper() == "UTM" and len(parts) >= 9:
        info["utm_zone"] = int(parts[7])
        info["hemisphere"] = parts[8].upper()
        if len(parts) >= 10 and "=" not in parts[9]:
            info["datum"] = parts[9]
        else:
            info["datum"] = "WGS-84"

    for p in parts[7:]:
        rot_match = re.match(r"rotation\s*=\s*([+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)", p, flags=re.IGNORECASE)
        if rot_match:
            info["rotation_deg"] = float(rot_match.group(1))
        units_match = re.match(r"units\s*=\s*(.+)", p, flags=re.IGNORECASE)
        if units_match:
            info["units"] = units_match.group(1).strip()

    return info


def utm_to_latlon(easting: float, northing: float, zone: int, northern: bool = True) -> Tuple[float, float]:
    """Converts WGS-84 UTM (easting, northing) to (latitude, longitude) in degrees."""
    a = 6378137.0
    f = 1.0 / 298.257223563
    e2 = f * (2.0 - f)
    e_prime2 = e2 / (1.0 - e2)
    k0 = 0.9996

    x = easting - 500000.0
    y = northing if northern else northing - 10000000.0

    m = y / k0
    mu = m / (a * (1.0 - e2 / 4.0 - 3.0 * e2 * e2 / 64.0 - 5.0 * (e2 ** 3) / 256.0))

    e1 = (1.0 - math.sqrt(1.0 - e2)) / (1.0 + math.sqrt(1.0 - e2))
    j1 = 3.0 * e1 / 2.0 - 27.0 * (e1 ** 3) / 32.0
    j2 = 21.0 * (e1 ** 2) / 16.0 - 55.0 * (e1 ** 4) / 32.0
    j3 = 151.0 * (e1 ** 3) / 96.0
    j4 = 1097.0 * (e1 ** 4) / 512.0

    fp = mu + j1 * math.sin(2 * mu) + j2 * math.sin(4 * mu) + j3 * math.sin(6 * mu) + j4 * math.sin(8 * mu)

    sin_fp = math.sin(fp)
    cos_fp = math.cos(fp)
    tan_fp = math.tan(fp)

    c1 = e_prime2 * (cos_fp ** 2)
    t1 = tan_fp ** 2
    r1 = a * (1.0 - e2) / ((1.0 - e2 * (sin_fp ** 2)) ** 1.5)
    n1 = a / math.sqrt(1.0 - e2 * (sin_fp ** 2))
    d = x / (n1 * k0)

    q1 = n1 * tan_fp / r1
    q2 = (d ** 2) / 2.0
    q3 = (5.0 + 3.0 * t1 + 10.0 * c1 - 4.0 * (c1 ** 2) - 9.0 * e_prime2) * (d ** 4) / 24.0
    q4 = (61.0 + 90.0 * t1 + 298.0 * c1 + 45.0 * (t1 ** 2) - 252.0 * e_prime2 - 3.0 * (c1 ** 2)) * (d ** 6) / 720.0
    lat_rad = fp - q1 * (q2 - q3 + q4)

    q5 = d
    q6 = (1.0 + 2.0 * t1 + c1) * (d ** 3) / 6.0
    q7 = (5.0 - 2.0 * c1 + 28.0 * t1 - 3.0 * (c1 ** 2) + 8.0 * e_prime2 + 24.0 * (t1 ** 2)) * (d ** 5) / 120.0
    lon0_deg = (zone - 1) * 6.0 - 180.0 + 3.0
    lon_rad = math.radians(lon0_deg) + (q5 - q6 + q7) / cos_fp

    return math.degrees(lat_rad), math.degrees(lon_rad)


def pixel_to_latlon(row: float, col: float, map_info: Dict[str, Any]) -> Tuple[float, float]:
    """Converts 0-based (row, col) pixel index to (lat, lon) using ENVI map_info."""
    if not map_info or "easting" not in map_info:
        raise ValueError("ENVI header missing map_info georeferencing.")

    dx = (col + 1.0) - map_info["ref_pixel_x"]
    dy = (row + 1.0) - map_info["ref_pixel_y"]
    px_x = abs(float(map_info["pixel_size_x"]))
    px_y = abs(float(map_info["pixel_size_y"]))
    theta = math.radians(map_info.get("rotation_deg", 0.0))

    # Standard ENVI affine transform with optional rotation (north-up: row increases southward)
    easting = map_info["easting"] + dx * px_x * math.cos(theta) + dy * px_y * math.sin(theta)
    northing = map_info["northing"] + dx * px_x * math.sin(theta) - dy * px_y * math.cos(theta)

    if map_info.get("projection", "").upper() == "UTM":
        zone = map_info["utm_zone"]
        northern = not str(map_info.get("hemisphere", "N")).upper().startswith("S")
        return utm_to_latlon(easting, northing, zone=zone, northern=northern)

    # Geographic Lat/Lon direct
    return northing, easting


def open_envi_memmap(bin_path: str, hdr: Dict[str, Any]) -> np.memmap:
    """Opens an ENVI binary cube as a read-only NumPy memory-map without loading into RAM."""
    lines_cnt = hdr["lines"]
    samples = hdr["samples"]
    bands = hdr["bands"]
    interleave = hdr["interleave"]

    if interleave == "bil":
        shape = (lines_cnt, bands, samples)
    elif interleave == "bip":
        shape = (lines_cnt, samples, bands)
    elif interleave == "bsq":
        shape = (bands, lines_cnt, samples)
    else:
        raise ValueError(f"Unsupported ENVI interleave: {interleave}")

    return np.memmap(
        bin_path,
        dtype=hdr["dtype"],
        mode="r",
        offset=hdr["header_offset"],
        shape=shape,
    )


def _read_strided_band_2d(mm: np.memmap, interleave: str, band_idx: int, step: int) -> np.ndarray:
    """Reads a spatially subsampled 2D band slice without touching unrequested BIP/BIL rows."""
    H = mm.shape[0] if interleave in ("bil", "bip") else mm.shape[1]
    if interleave == "bsq":
        return np.asarray(mm[band_idx, ::step, ::step], dtype=np.float32)
    if step <= 1:
        if interleave == "bil":
            return np.asarray(mm[:, band_idx, :], dtype=np.float32)
        return np.asarray(mm[:, :, band_idx], dtype=np.float32)

    rows_idx = range(0, H, step)
    if interleave == "bil":
        sampled = [np.asarray(mm[r, band_idx, ::step], dtype=np.float32) for r in rows_idx]
    else:
        sampled = [np.asarray(mm[r, ::step, band_idx], dtype=np.float32) for r in rows_idx]
    return np.stack(sampled, axis=0)


def _box_sum(integral: np.ndarray, r0: int, r1: int, c0: int, c1: int) -> float:
    return float(integral[r1, c1] - integral[r0, c1] - integral[r1, c0] + integral[r0, c0])


def find_best_valid_crop(
    mm: np.memmap,
    hdr: Dict[str, Any],
    crop_rows: int = 1024,
    crop_cols: int = 1024,
    stride: Optional[int] = None,
    min_valid_frac: float = 0.3,
) -> Tuple[int, int, int, int]:
    """
    Finds the (r0, r1, c0, c1) crop window with the highest valid-pixel fraction
    using strided row-chunk scanning + 2D integral images (bounds RAM and page-cache I/O).
    Raises ValueError if no window meets min_valid_frac.
    """
    H, W = hdr["lines"], hdr["samples"]
    crop_r = min(crop_rows, H)
    crop_c = min(crop_cols, W)
    if stride is None:
        stride = max(16, min(crop_r, crop_c) // 8)

    wls = np.asarray(hdr["wavelengths"], dtype=np.float64)
    ref_band = int(np.argmin(np.abs(wls - 660.0))) if wls.size > 0 else hdr["bands"] // 4
    sample_step = max(1, min(crop_r, crop_c) // 64)
    band_sub = _read_strided_band_2d(mm, hdr["interleave"], ref_band, sample_step)

    nodata = hdr["nodata"]
    valid_sub = np.isfinite(band_sub) & (band_sub != nodata) & (band_sub > -0.5) & (band_sub < 2.0)
    vals_clean = np.where(valid_sub, band_sub.astype(np.float64), 0.0)

    Hs, Ws = band_sub.shape
    ps_valid = np.pad(valid_sub.astype(np.int64), ((1, 0), (1, 0))).cumsum(axis=0).cumsum(axis=1)
    ps_sum = np.pad(vals_clean, ((1, 0), (1, 0))).cumsum(axis=0).cumsum(axis=1)
    ps_sq = np.pad(vals_clean ** 2, ((1, 0), (1, 0))).cumsum(axis=0).cumsum(axis=1)

    best_score = -1.0
    best_win: Optional[Tuple[int, int, int, int]] = None

    row_starts = list(range(0, max(1, H - crop_r + 1), stride))
    if H > crop_r and row_starts[-1] != H - crop_r:
        row_starts.append(H - crop_r)

    col_starts = list(range(0, max(1, W - crop_c + 1), stride))
    if W > crop_c and col_starts[-1] != W - crop_c:
        col_starts.append(W - crop_c)

    for r0 in row_starts:
        r1 = r0 + crop_r
        sr0 = min(Hs - 1, r0 // sample_step)
        sr1 = min(Hs, max(sr0 + 1, (r1 + sample_step - 1) // sample_step))
        for c0 in col_starts:
            c1 = c0 + crop_c
            sc0 = min(Ws - 1, c0 // sample_step)
            sc1 = min(Ws, max(sc0 + 1, (c1 + sample_step - 1) // sample_step))
            sub_area = max(1, (sr1 - sr0) * (sc1 - sc0))
            cnt = _box_sum(ps_valid, sr0, sr1, sc0, sc1)
            valid_frac = cnt / sub_area
            if valid_frac < min_valid_frac or cnt < 1:
                continue
            s1 = _box_sum(ps_sum, sr0, sr1, sc0, sc1)
            s2 = _box_sum(ps_sq, sr0, sr1, sc0, sc1)
            mean_v = s1 / cnt
            var_v = max(0.0, s2 / cnt - mean_v * mean_v)
            std_score = math.sqrt(var_v)
            score = valid_frac + 0.5 * min(std_score, 0.2)
            if score > best_score:
                best_score = score
                best_win = (r0, r1, c0, c1)

    if best_win is None:
        raise ValueError(
            f"No crop window ({crop_r}x{crop_c}) met minimum valid pixel fraction >= {min_valid_frac:.2f}."
        )

    logger.info(
        "Selected crop window rows=[%d:%d], cols=[%d:%d] (score=%.3f)",
        best_win[0],
        best_win[1],
        best_win[2],
        best_win[3],
        best_score,
    )
    return best_win


def extract_crop_as_uint16_bip(
    mm: np.memmap,
    hdr: Dict[str, Any],
    crop_win: Tuple[int, int, int, int],
    out_bip_path: str,
    row_chunk: int = 128,
) -> Dict[str, Any]:
    """
    Streams a spatial crop from an ENVI memmap into a quantized uint16 BIP binary cube
    (scale=10000, nodata=65535) with bounded memory usage.
    """
    r0, r1, c0, c1 = crop_win
    out_rows = r1 - r0
    out_cols = c1 - c0
    bands = hdr["bands"]
    interleave = hdr["interleave"]
    nodata = hdr["nodata"]
    valid_bands = mask_atmospheric_bands(hdr["wavelengths"], bbl=hdr.get("bbl"))

    if valid_bands:
        check_bands = sorted({valid_bands[int(frac * (len(valid_bands) - 1))] for frac in (0.1, 0.3, 0.5, 0.7, 0.9)})
    else:
        check_bands = [bands // 4]

    os.makedirs(os.path.dirname(out_bip_path), exist_ok=True)
    out_mm = np.memmap(out_bip_path, dtype="<u2", mode="w+", shape=(out_rows, out_cols, bands))

    valid_mask_2d = np.zeros((out_rows, out_cols), dtype=bool)
    valid_pixel_count = 0

    for rs in range(r0, r1, row_chunk):
        re_idx = min(rs + row_chunk, r1)
        if interleave == "bil":
            # (chunk_r, B, chunk_c) -> (chunk_r, chunk_c, B)
            block = np.asarray(mm[rs:re_idx, :, c0:c1], dtype=np.float32).transpose(0, 2, 1)
        elif interleave == "bip":
            block = np.asarray(mm[rs:re_idx, c0:c1, :], dtype=np.float32)
        else:
            block = np.asarray(mm[:, rs:re_idx, c0:c1], dtype=np.float32).transpose(1, 2, 0)

        # Flag pixel invalid if ANY diagnostic clean band is non-finite, nodata, or < -0.5
        probe = block[:, :, check_bands]
        invalid = np.any((~np.isfinite(probe)) | (probe == nodata) | (probe < -0.5), axis=-1)
        chunk_valid = ~invalid
        valid_mask_2d[rs - r0 : re_idx - r0, :] = chunk_valid
        valid_pixel_count += int(np.sum(chunk_valid))

        # Preserve per-band nodata/NaN inside invalid bands while clamping valid bands
        band_invalid = (~np.isfinite(block)) | (block == nodata) | (block < -0.5)
        clamped = np.clip(np.nan_to_num(block, nan=0.0, posinf=1.0, neginf=0.0), 0.0, 1.0)
        q = np.round(clamped * UINT16_SCALE).astype("<u2")
        if np.any(band_invalid):
            q[band_invalid] = UINT16_NODATA
        if np.any(invalid):
            q[invalid, :] = UINT16_NODATA

        out_mm[rs - r0 : re_idx - r0, :, :] = q

    out_mm.flush()
    del out_mm

    if valid_pixel_count == 0:
        if os.path.exists(out_bip_path):
            os.remove(out_bip_path)
        raise ValueError(f"Cropped window {crop_win} contains 0 valid pixels; aborting export.")

    # Compute georeferenced outer-edge corners [lon, lat] for MapLibre ImageSource
    # Order: top-left (r0, c0), top-right (r0, c1), bottom-right (r1, c1), bottom-left (r1, c0)
    mi = hdr["map_info"]
    if mi and "easting" in mi:
        tl_lat, tl_lon = pixel_to_latlon(r0, c0, mi)
        tr_lat, tr_lon = pixel_to_latlon(r0, c1, mi)
        br_lat, br_lon = pixel_to_latlon(r1, c1, mi)
        bl_lat, bl_lon = pixel_to_latlon(r1, c0, mi)

        # Select center as the closest valid (non-nodata) pixel to crop midpoint
        mid_r, mid_c = out_rows / 2.0, out_cols / 2.0
        valid_rc = np.argwhere(valid_mask_2d)
        dists2 = (valid_rc[:, 0] - mid_r) ** 2 + (valid_rc[:, 1] - mid_c) ** 2
        best_rc = valid_rc[int(np.argmin(dists2))]
        c_lat, c_lon = pixel_to_latlon(r0 + float(best_rc[0]) + 0.5, c0 + float(best_rc[1]) + 0.5, mi)

        corners_lonlat = [
            [round(tl_lon, 6), round(tl_lat, 6)],
            [round(tr_lon, 6), round(tr_lat, 6)],
            [round(br_lon, 6), round(br_lat, 6)],
            [round(bl_lon, 6), round(bl_lat, 6)],
        ]
        lons = [pt[0] for pt in corners_lonlat]
        lats = [pt[1] for pt in corners_lonlat]
        bbox = [min(lons), min(lats), max(lons), max(lats)]
        center = [round(c_lon, 6), round(c_lat, 6)]
        gsd_m = float(abs(mi.get("pixel_size_x", 5.0)))
    else:
        corners_lonlat = []
        bbox = [0.0, 0.0, 0.0, 0.0]
        center = [0.0, 0.0]
        gsd_m = 5.0

    size_mb = os.path.getsize(out_bip_path) / (1024 * 1024)
    logger.info(
        "Exported uint16 BIP cube: %s (%dx%dx%d, %.2f MB, %d valid pixels)",
        out_bip_path,
        out_rows,
        out_cols,
        bands,
        size_mb,
        valid_pixel_count,
    )

    return {
        "rows": out_rows,
        "cols": out_cols,
        "total_bands": bands,
        "valid_pixels": valid_pixel_count,
        "crop_window": list(crop_win),
        "scale_factor": UINT16_SCALE,
        "nodata_uint16": UINT16_NODATA,
        "dtype": "uint16_le_bip",
        "wavelengths": hdr["wavelengths"],
        "valid_band_indices": valid_bands,
        "gsd_m": round(gsd_m, 2),
        "bbox": bbox,
        "center": center,
        "corners_lonlat": corners_lonlat,
        "map_info": mi,
        "size_mb": round(size_mb, 2),
    }


def preprocess_envi_zone(
    hdr_path: str,
    bin_path: str,
    output_dir: str,
    crop_rows: int = 1024,
    crop_cols: int = 1024,
) -> Dict[str, Any]:
    """End-to-end preprocessing for a single downloaded AVIRIS-NG ENVI flightline."""
    hdr = parse_envi_header(hdr_path)
    mm = open_envi_memmap(bin_path, hdr)
    crop_win = find_best_valid_crop(mm, hdr, crop_rows=crop_rows, crop_cols=crop_cols)

    os.makedirs(output_dir, exist_ok=True)
    bip_path = os.path.join(output_dir, "cube.bip.u16")
    meta = extract_crop_as_uint16_bip(mm, hdr, crop_win, bip_path)
    meta["source_hdr"] = os.path.basename(hdr_path)
    meta["source_bin"] = os.path.basename(bin_path)

    meta_path = os.path.join(output_dir, "cube.meta.json")
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)
    return meta


def main() -> None:
    parser = argparse.ArgumentParser(description="Preprocess real AVIRIS-NG ENVI cubes into uint16 BIP")
    parser.add_argument("--hdr", required=True, help="Path to ENVI .hdr file")
    parser.add_argument("--bin", required=True, help="Path to ENVI .bin file")
    parser.add_argument("--out-dir", required=True, help="Output directory for cube.bip.u16 + cube.meta.json")
    parser.add_argument("--crop-size", type=int, default=1024, help="Square spatial crop dimension (default: 1024)")
    args = parser.parse_args()

    meta = preprocess_envi_zone(args.hdr, args.bin, args.out_dir, crop_rows=args.crop_size, crop_cols=args.crop_size)
    print(f"Preprocessed {meta['rows']}x{meta['cols']}x{meta['total_bands']} uint16 BIP cube ({meta['size_mb']} MB)")


if __name__ == "__main__":
    if len(sys.argv) == 1:
        sample_wls = list(range(400, 2500, 10))
        clean = mask_atmospheric_bands(sample_wls)
        print(f"Masked sample: {len(clean)} valid bands from {len(sample_wls)} total bands.")
    else:
        main()
