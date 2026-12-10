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

from src.data_ingestion.download_datasets import (
    EarthdataSession,
    download_file_resumable,
)
from src.data_ingestion.preprocess_cubes import (
    UINT16_NODATA,
    UINT16_SCALE,
    find_best_valid_crop,
    mask_atmospheric_bands,
    open_envi_memmap,
    parse_envi_header,
    pixel_to_latlon,
    preprocess_envi_zone,
    utm_to_latlon,
)
from src.data_ingestion.prepare_r2_tiles import (
    build_manifest_geojson,
    extract_acquisition_date,
    extract_scene_endmembers_vca,
    stage_zone_for_r2,
)
from src.data_ingestion.cog_builder import build_envi_corridor_cogs
from src.data_ingestion.upload_r2 import (
    R2S3Client,
    collect_staged_files,
    upload_staging_to_r2,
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

    def test_envi_header_comments_bbl_units_and_all_nodata_error(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            rows, cols, bands = 20, 20, 6
            wls_um = [0.45, 0.55, 0.68, 1.40, 2.10, 2.20]
            hdr_path = os.path.join(tmpdir, "um_test.hdr")
            bin_path = os.path.join(tmpdir, "um_test.bin")
            hdr_text = f"""ENVI
samples = {cols} ; inline comment
lines = {rows}
bands = {bands}
data type = 4
interleave = bip
byte order = 0
data ignore value = -9999.0
wavelength units = Micrometers
wavelength = {{ {", ".join(str(x) for x in wls_um)} }} ; trailing comment
bbl = {{ 1, 0, 1, 1, 1, 1 }}
map info = {{ UTM , 1.0 , 1.0 , 653507.0 , 1856235.0 , 5.0 , -5.0 , 44 , North , units=Meters , rotation = -15.0 }}
"""
            with open(hdr_path, "w", encoding="utf-8") as f:
                f.write(hdr_text)

            parsed = parse_envi_header(hdr_path)
            self.assertEqual(parsed["wavelengths"], [450.0, 550.0, 680.0, 1400.0, 2100.0, 2200.0])
            self.assertEqual(parsed["map_info"]["rotation_deg"], -15.0)
            self.assertEqual(parsed["map_info"]["datum"], "WGS-84")
            # Band 1 (bbl=0) and Band 3 (1400nm AAM) must both be masked
            valid_b = mask_atmospheric_bands(parsed["wavelengths"], bbl=parsed["bbl"])
            self.assertEqual(valid_b, [0, 2, 4, 5])

            # All-nodata cube must fail loudly
            np.full((rows, cols, bands), -9999.0, dtype="<f4").tofile(bin_path)
            mm = open_envi_memmap(bin_path, parsed)
            with self.assertRaises(ValueError):
                find_best_valid_crop(mm, parsed, crop_rows=10, crop_cols=10)

    def test_valid_center_selection_and_ccw_manifest(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            rows, cols, bands = 20, 20, 10
            wls = np.linspace(450.0, 2250.0, bands)
            cube = np.full((rows, cols, bands), 0.25, dtype="<f4")
            # Force exact midpoint (10, 10) to be nodata
            cube[9:12, 9:12, :] = -9999.0
            hdr_path = os.path.join(tmpdir, "hole.hdr")
            bin_path = os.path.join(tmpdir, "hole.bin")
            cube.tofile(bin_path)
            with open(hdr_path, "w", encoding="utf-8") as f:
                f.write(
                    f"""ENVI
samples = {cols}
lines = {rows}
bands = {bands}
data type = 4
interleave = bip
byte order = 0
data ignore value = -9999.0
map info = {{UTM, 1.0, 1.0, 287000.0, 2497000.0, 5.0, 5.0, 43, North, WGS-84}}
wavelength = {{{", ".join(str(round(x, 2)) for x in wls.tolist())}}}
"""
                )
            proc_dir = os.path.join(tmpdir, "proc")
            meta = preprocess_envi_zone(hdr_path, bin_path, proc_dir, crop_rows=20, crop_cols=20)
            # Midpoint pixel (10, 10) lat/lon would be nodata; chosen center must differ
            mid_lat, mid_lon = pixel_to_latlon(10.5, 10.5, meta["map_info"])
            self.assertNotEqual(meta["center"], [round(mid_lon, 6), round(mid_lat, 6)])

            meta["id"] = "hole_zone"
            meta["name"] = "Hole Zone"
            meta["sensor"] = "AVIRIS-NG India"
            meta["platform"] = "Airborne"
            meta["agro_zone"] = "Test"
            meta["primary_diagnostic"] = "Test"
            meta["file"] = "flightlines/hole_zone.bip.u16"
            meta["meta_file"] = "flightlines/hole_zone.meta.json"
            meta["overlays"] = {}
            manifest = build_manifest_geojson([meta], os.path.join(tmpdir, "manifest.geojson"))
            ring = manifest["features"][0]["geometry"]["coordinates"][0]
            area2 = sum(ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1] for i in range(len(ring) - 1))
            self.assertGreater(area2, 0.0)

    def test_earthdata_session_strips_auth_on_s3_redirect_and_sha_guard(self):
        import requests
        from unittest.mock import MagicMock

        sess = EarthdataSession(token="secret-token")
        # Redirect to Earthdata host keeps Bearer
        req_ed = requests.Request("GET", "https://urs.earthdata.nasa.gov/oauth/authorize").prepare()
        resp_mock = MagicMock()
        resp_mock.request = requests.Request("GET", "https://data.ornldaac.earthdata.nasa.gov/file.bin").prepare()
        sess.rebuild_auth(req_ed, resp_mock)
        self.assertEqual(req_ed.headers.get("Authorization"), "Bearer secret-token")

        # Redirect to S3 signed URL must strip Authorization
        req_s3 = requests.Request("GET", "https://ornl-cumulus-prod.s3.us-west-2.amazonaws.com/file.bin?X-Amz-Signature=abc").prepare()
        req_s3.headers["Authorization"] = "Bearer secret-token"
        sess.rebuild_auth(req_s3, resp_mock)
        self.assertNotIn("Authorization", req_s3.headers)

        # Pre-replace SHA-256 failure removes .part and never creates dest_path
        with tempfile.TemporaryDirectory() as tmpdir:
            dest = os.path.join(tmpdir, "bad.bin")
            mock_sess = MagicMock()
            mock_resp = MagicMock()
            mock_resp.status_code = 200
            mock_resp.headers = {"Content-Length": "5"}
            mock_resp.iter_content.return_value = [b"hello"]
            mock_resp.__enter__.return_value = mock_resp
            mock_resp.__exit__.return_value = False
            mock_sess.get.return_value = mock_resp

            with self.assertRaises(ValueError):
                download_file_resumable(mock_sess, "https://example.com/bad.bin", dest, expected_sha256="0" * 64, max_attempts=1)
            self.assertFalse(os.path.exists(dest))
            self.assertFalse(os.path.exists(dest + ".part"))

    def test_r2_uploader_collect_sigv4_and_dry_run(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            os.makedirs(os.path.join(tmpdir, "metadata"), exist_ok=True)
            os.makedirs(os.path.join(tmpdir, "flightlines"), exist_ok=True)
            manifest = os.path.join(tmpdir, "metadata", "flightlines_manifest.geojson")
            cube = os.path.join(tmpdir, "flightlines", "zone.bip.u16")
            with open(manifest, "w", encoding="utf-8") as f:
                f.write("{}")
            with open(cube, "wb") as f:
                f.write(b"\x00" * 16)

            collected = collect_staged_files(tmpdir)
            self.assertEqual([k for _, k in collected], ["metadata/flightlines_manifest.geojson", "flightlines/zone.bip.u16"])

            res = upload_staging_to_r2(staging_dir=tmpdir, dry_run=True)
            self.assertTrue(res["dry_run"])
            self.assertEqual(res["total_files"], 2)

            client = R2S3Client("acc123", "ak123", "sk123")
            url, hdrs = client._sign_headers("PUT", "/bharatspectral-cubes/metadata/test.json", {"partNumber": "1"}, "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855")
            self.assertIn("https://acc123.r2.cloudflarestorage.com/bharatspectral-cubes/metadata/test.json?partNumber=1", url)
            self.assertIn("AWS4-HMAC-SHA256 Credential=ak123/", hdrs["Authorization"])

    def test_vca_filters_saturated_swir_outliers(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            rows, cols, bands = 20, 20, 20
            wls = np.linspace(450.0, 2250.0, bands)
            cube = np.zeros((rows, cols, bands), dtype="<u2")
            veg = np.round((0.05 + 0.35 / (1.0 + np.exp(-(wls - 720.0) / 15.0))) * UINT16_SCALE).astype("<u2")
            cube[:, :, :] = veg
            # Inject 1% saturated SWIR glint/thermal outlier pixels (max == 1.0)
            cube[0, 0, -5:] = UINT16_SCALE
            cube[0, 1, -5:] = UINT16_SCALE
            bip_path = os.path.join(tmpdir, "cube.bip.u16")
            cube.tofile(bip_path)
            meta = {
                "rows": rows,
                "cols": cols,
                "total_bands": bands,
                "wavelengths": wls.tolist(),
                "valid_band_indices": list(range(bands)),
                "scale_factor": UINT16_SCALE,
                "nodata_uint16": UINT16_NODATA,
            }
            ems = extract_scene_endmembers_vca(bip_path, meta, n_endmembers=3)
            self.assertEqual(len(ems), 3)
            for em in ems:
                self.assertLess(max(em["reflectance"]), 0.85)

    def test_cog_builder_and_emit_r2_staging(self):
        import struct
        import zlib

        with tempfile.TemporaryDirectory() as tmpdir:
            # 1. Build synthetic rotated ENVI BIL cube -> test full-corridor EPSG:3857 COG pyramid
            raw_dir = os.path.join(tmpdir, "raw")
            proc_dir = os.path.join(tmpdir, "proc")
            stage_dir = os.path.join(tmpdir, "stage")
            os.makedirs(raw_dir, exist_ok=True)
            rows, cols, bands = 32, 32, 16
            wls = np.round(np.linspace(450.0, 2350.0, bands), 2)
            cube_bil = np.zeros((rows, bands, cols), dtype="<f4")
            for b_i, wl in enumerate(wls):
                cube_bil[:, b_i, :] = 0.06 if wl < 700 else 0.42

            hdr_path = os.path.join(raw_dir, "cog_test.hdr")
            bin_path = os.path.join(raw_dir, "cog_test.bin")
            cube_bil.tofile(bin_path)
            with open(hdr_path, "w", encoding="utf-8") as f:
                f.write(
                    f"""ENVI
samples = {cols}
lines = {rows}
bands = {bands}
data type = 4
interleave = bil
byte order = 0
data ignore value = -9999.0
map info = {{UTM, 1.0, 1.0, 287000.0, 2497000.0, 30.0, 30.0, 43, North, WGS-84, rotation=-15.0}}
wavelength = {{{", ".join(str(x) for x in wls.tolist())}}}
"""
                )

            cog_res = build_envi_corridor_cogs(
                hdr_path,
                bin_path,
                os.path.join(stage_dir, "cogs", "gujarat_anand_canopy"),
                z_min=12,
                z_max=13,
            )
            self.assertEqual(cog_res["tile_minzoom"], 12)
            self.assertEqual(cog_res["tile_maxzoom"], 13)
            rgb_cog = cog_res["cog_paths"]["rgb"]
            self.assertTrue(os.path.exists(rgb_cog))

            # Validate Little-Endian Classic TIFF + 2 IFDs (z=13, z=12) + zlib-compressed tile data
            with open(rgb_cog, "rb") as f:
                tiff = f.read()
            self.assertEqual(tiff[:2], b"II")
            magic, ifd0_off = struct.unpack("<HI", tiff[2:8])
            self.assertEqual(magic, 42)
            num_tags = struct.unpack("<H", tiff[ifd0_off : ifd0_off + 2])[0]
            next_ifd = struct.unpack("<I", tiff[ifd0_off + 2 + num_tags * 12 : ifd0_off + 6 + num_tags * 12])[0]
            self.assertGreater(next_ifd, ifd0_off)

            # Parse TileOffsets (324) and TileByteCounts (325) from IFD0 and inflate one non-empty tile
            offsets = []
            counts = []
            for i in range(num_tags):
                tag, ttype, cnt, val = struct.unpack("<HHII", tiff[ifd0_off + 2 + i * 12 : ifd0_off + 14 + i * 12])
                if tag == 324:
                    offsets = list(struct.unpack(f"<{cnt}I", tiff[val : val + 4 * cnt])) if cnt > 1 else [val]
                elif tag == 325:
                    counts = list(struct.unpack(f"<{cnt}I", tiff[val : val + 4 * cnt])) if cnt > 1 else [val]
            non_empty = [(o, c) for o, c in zip(offsets, counts) if c > 0]
            self.assertGreater(len(non_empty), 0)
            raw_tile = zlib.decompress(tiff[non_empty[0][0] : non_empty[0][0] + non_empty[0][1]])
            self.assertEqual(len(raw_tile), 256 * 256 * 4)

            # 2. Verify EMIT-style staging with geo_transform & manifest COG metadata
            os.makedirs(proc_dir, exist_ok=True)
            emit_u16 = np.full((16, 16, bands), 2500, dtype="<u2")
            emit_u16.tofile(os.path.join(proc_dir, "cube.bip.u16"))
            with open(os.path.join(proc_dir, "cube.meta.json"), "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "id": "gujarat_anand_emit",
                        "sensor": "NASA EMIT",
                        "rows": 16,
                        "cols": 16,
                        "total_bands": bands,
                        "gsd_m": 60.0,
                        "wavelengths": wls.tolist(),
                        "valid_band_mask": [True] * bands,
                        "center_latlon": [22.5, 73.0],
                        "bbox": [72.99, 22.49, 73.01, 22.51],
                        "corners_lonlat": [[72.99, 22.51], [73.01, 22.51], [73.01, 22.49], [72.99, 22.49]],
                        "geo_transform": [72.99, 0.00125, 0.0, 22.51, 0.0, -0.00125],
                        "scale_factor": UINT16_SCALE,
                        "nodata_uint16": UINT16_NODATA,
                        "time_start": "2025-02-01T04:57:13.000Z",
                    },
                    f,
                )
            staged = stage_zone_for_r2("gujarat_anand_emit", proc_dir, stage_dir)
            self.assertEqual(staged["sensor"], "NASA EMIT")
            self.assertEqual(staged["platform"], "ISS")
            self.assertEqual(staged["acquisition_date"], "2025-02-01")
            self.assertEqual(len(staged["valid_band_indices"]), bands)
            manifest = build_manifest_geojson([staged], os.path.join(stage_dir, "manifest.geojson"))
            self.assertEqual(manifest["features"][0]["properties"]["data_source"], "NASA LP DAAC EMIT L2A Reflectance")
            self.assertEqual(manifest["features"][0]["properties"]["acquisition_date"], "2025-02-01")

    def test_extract_acquisition_date_sources(self):
        self.assertEqual(
            extract_acquisition_date({"time_start": "2026-03-22T07:04:01.000Z"}),
            "2026-03-22",
        )
        self.assertEqual(
            extract_acquisition_date({"source_hdr": "ang20160208t062935_corr_v2m2_img.hdr"}),
            "2016-02-08",
        )
        self.assertEqual(
            extract_acquisition_date({"source_nc": "/data/EMIT_L2A_RFL_001_20240609T033352_2416103_016.nc"}),
            "2024-06-09",
        )
        self.assertIsNone(extract_acquisition_date({}))


if __name__ == "__main__":
    unittest.main()
