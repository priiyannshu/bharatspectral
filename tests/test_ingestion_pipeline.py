"""
test_ingestion_pipeline.py - Verification tests for real AVIRIS-NG ENVI ingestion & R2 staging.
Compatible with both `python3 -m unittest` and `pytest`.
"""

import json
import os
import tempfile
import unittest

import numpy as np
from PIL import Image

from src.data_ingestion.preprocess_cubes import (
    UINT16_NODATA,
    UINT16_SCALE,
    parse_envi_header,
    pixel_to_latlon,
    preprocess_envi_zone,
    utm_to_latlon,
)
from src.data_ingestion.prepare_r2_tiles import (
    build_manifest_geojson,
    stage_zone_for_r2,
)
from src.gis_spectroscopy.continuum_removal import compute_continuum_diagnostics


class TestIngestionAndPackaging(unittest.TestCase):
    def test_utm_to_latlon_anand_gujarat(self):
        # Anand, Gujarat (~22.56 N, 72.93 E) lies in UTM Zone 43N (~287100E, ~2496200N)
        lat, lon = utm_to_latlon(287100.0, 2496200.0, zone=43, northern=True)
        self.assertAlmostEqual(lat, 22.56, delta=0.05)
        self.assertAlmostEqual(lon, 72.93, delta=0.05)

    def test_envi_bil_memmap_crop_and_r2_staging(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            raw_dir = os.path.join(tmpdir, "raw")
            proc_dir = os.path.join(tmpdir, "processed")
            stage_dir = os.path.join(tmpdir, "r2_staging")
            os.makedirs(raw_dir, exist_ok=True)

            rows, cols, bands = 40, 40, 425
            wls = np.round(np.linspace(380.0, 2510.0, bands), 2)

            # Build synthetic ENVI BIL float32 cube with -9999 nodata border
            cube_bil = np.full((rows, bands, cols), -9999.0, dtype="<f4")
            for r in range(5, 35):
                for c in range(5, 35):
                    # Realistic vegetation + soil gradient across valid interior
                    veg_frac = (r - 5) / 30.0
                    veg_sig = 0.05 + 0.40 / (1.0 + np.exp(-(wls - 715.0) / 12.0))
                    soil_sig = 0.08 + 0.14 * ((wls - 380.0) / 2130.0)
                    cube_bil[r, :, c] = (veg_frac * veg_sig + (1.0 - veg_frac) * soil_sig).astype("<f4")

            bin_path = os.path.join(raw_dir, "test_scene_corr_img.bin")
            hdr_path = os.path.join(raw_dir, "test_scene_corr_img.hdr")
            cube_bil.tofile(bin_path)

            wl_str = ", ".join(str(w) for w in wls.tolist())
            hdr_content = f"""ENVI
description = {{Test AVIRIS-NG L2 Reflectance}}
samples = {cols}
lines = {rows}
bands = {bands}
header offset = 0
file type = ENVI Standard
data type = 4
interleave = bil
byte order = 0
data ignore value = -9999.0
map info = {{UTM, 1.000, 1.000, 287000.0, 2497000.0, 5.0, 5.0, 43, North, WGS-84}}
wavelength = {{{wl_str}}}
"""
            with open(hdr_path, "w", encoding="utf-8") as f:
                f.write(hdr_content)

            parsed = parse_envi_header(hdr_path)
            self.assertEqual(parsed["samples"], cols)
            self.assertEqual(parsed["lines"], rows)
            self.assertEqual(parsed["bands"], bands)
            self.assertEqual(parsed["interleave"], "bil")
            self.assertEqual(parsed["map_info"]["utm_zone"], 43)

            # Check affine pixel_to_latlon
            lat0, lon0 = pixel_to_latlon(0, 0, parsed["map_info"])
            self.assertTrue(22.0 < lat0 < 23.0)
            self.assertTrue(72.0 < lon0 < 74.0)

            # Preprocess into 24x24 crop
            meta = preprocess_envi_zone(hdr_path, bin_path, proc_dir, crop_rows=24, crop_cols=24)
            self.assertEqual(meta["rows"], 24)
            self.assertEqual(meta["cols"], 24)
            self.assertEqual(meta["total_bands"], bands)
            self.assertGreater(meta["valid_pixels"], 300)

            # Stage for R2
            staged_meta = stage_zone_for_r2("gujarat_anand_canopy", proc_dir, stage_dir)
            bip_staged = os.path.join(stage_dir, staged_meta["file"])
            self.assertTrue(os.path.exists(bip_staged))
            expected_bytes = 24 * 24 * bands * 2
            self.assertEqual(os.path.getsize(bip_staged), expected_bytes)

            # Verify O(1) HTTP Range byte-offset read for center pixel (12, 12)
            row, col = 12, 12
            byte_offset = (row * 24 + col) * bands * 2
            with open(bip_staged, "rb") as f:
                f.seek(byte_offset)
                raw_bytes = f.read(bands * 2)
            spec = np.frombuffer(raw_bytes, dtype="<u2").astype(np.float64) / UINT16_SCALE
            self.assertEqual(len(spec), bands)
            if int(np.frombuffer(raw_bytes, dtype="<u2")[bands // 4]) != UINT16_NODATA:
                self.assertTrue(np.all((spec >= 0.0) & (spec <= 1.0)))

            # Verify overlay PNGs exist and have RGBA shape (24, 24)
            for mode in ("rgb", "cir", "ndre", "ndti"):
                ov_path = os.path.join(stage_dir, staged_meta["overlays"]["rgb"].replace("rgb.png", f"{mode}.png"))
                self.assertTrue(os.path.exists(ov_path))
                with Image.open(ov_path) as img:
                    self.assertEqual(img.size, (24, 24))
                    self.assertEqual(img.mode, "RGBA")

            # Verify manifest GeoJSON generation
            manifest_path = os.path.join(stage_dir, "metadata", "flightlines_manifest.geojson")
            manifest = build_manifest_geojson([staged_meta], manifest_path)
            self.assertEqual(manifest["type"], "FeatureCollection")
            self.assertEqual(len(manifest["features"]), 1)
            self.assertEqual(len(manifest["features"][0]["properties"]["corners_lonlat"]), 4)

    def test_continuum_removal_ignores_atmospheric_spikes(self):
        wls = np.array([550.0, 680.0, 750.0, 1250.0, 1400.0, 1650.0, 1850.0, 2050.0, 2100.0, 2200.0])
        clean = np.array([0.12, 0.04, 0.48, 0.44, 0.42, 0.30, 0.28, 0.25, 0.16, 0.22])
        spiky = np.array([0.12, 0.04, 0.48, 0.44, 0.99, 0.30, 0.99, 0.25, 0.16, 0.22])

        res_clean = compute_continuum_diagnostics(wls, clean)
        res_spiky = compute_continuum_diagnostics(wls, spiky)

        self.assertAlmostEqual(
            res_spiky.diagnostics.chlorophyll_depth_680nm,
            res_clean.diagnostics.chlorophyll_depth_680nm,
            places=3,
        )
        self.assertAlmostEqual(
            res_spiky.diagnostics.cellulose_depth_2100nm,
            res_clean.diagnostics.cellulose_depth_2100nm,
            places=3,
        )


if __name__ == "__main__":
    unittest.main()
