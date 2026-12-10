# Appendices

## Appendix A: Source Code Repository Structure

```text
bharatspectral/
├── data/
│   ├── geo/                                   # india.geojson (~106 KB), states.geojson (~280 KB)
│   └── processed/spectral_libraries/          # endmembers_india.json (real AVIRIS-NG VCA curves)
├── src/
│   ├── data_ingestion/                        # download_datasets.py, preprocess_cubes.py,
│   │                                          # prepare_r2_tiles.py, cog_builder.py, upload_r2.py
│   ├── gis_spectroscopy/                      # wavelength_utils.py, indices.py, continuum_removal.py,
│   │                                          # sam_classifier.py, endmember_vca.py, linear_unmixing.py, pipeline.py
│   └── bharat_bench/                          # emit_downloader.py (41 pan-India EMIT zones)
├── platform/
│   ├── worker/                                # Cloudflare Worker (TS spectroscopy port, R2 Range & COG XYZ decoder)
│   ├── frontend/                              # React + Tailwind + MapLibre GL serverless WebGIS + Gemini 4 Live assistant
│   └── data_seed/                             # Offline unit-test fixtures & flightline manifests
├── tests/                                     # test_spectroscopy_engine.py, test_ingestion_pipeline.py
├── outputs/                                   # tables/ (physical stress audit JSONs), figures/
└── report/                                    # sections/*.md, assets/*.svg, generate_report_figures.py, build_report.py
```

## Appendix B: Worker API Endpoints

Table B.1 documents the live REST and SSE endpoints exposed by the deployed Cloudflare Worker (`https://bharatspectral-worker.priyanshukh1201.workers.dev`).

**Table B.1:** Serverless Cloudflare Worker API specification (`platform/worker/src/index.ts`).

| Route | Method | Query / Body Parameters | Response & Caching Behavior |
|---|---|---|---|
| `/api/health` | `GET`, `HEAD` | None | JSON health status, engine ID, ISO timestamp (`no-store`) |
| `/api/flightlines` | `GET`, `HEAD` | None | GeoJSON `FeatureCollection` of live corridors (`max-age=3600`) |
| `/api/spectrum` | `GET`, `HEAD` | `flightline_id`, `lat`, `lon` | O(1) R2 Range BIP read; JSON curve, hull, 7 indices, FCLS abundances, SAM top-3 (`max-age=60`; `422` on nodata) |
| `/api/overlay/:id/:mode.png` | `GET`, `HEAD` | `mode` ∈ `{rgb, cir, ndre, ndti}` | Transparent RGBA PNG streamed from R2 with `ETag` / `304` (`max-age=3600`) |
| `/api/tiles/:id/:mode/:z/:x/:y.png` | `GET`, `HEAD` | `mode`, integer `z` (0–20), `x`, `y` | Dynamic DEFLATE COG XYZ tile decoded in Worker with `ETag` / `304` (`max-age=86400`) |

In addition to the Worker endpoints above, the frontend serverless WebGIS workstation integrates **Gemini 4 Live**, grounded directly in the `/api/spectrum` numerical payload (indices, continuum depths, `shade_fraction`, and top-3 SAM matches).

## Appendix C: Complete 43-Corridor Live Pan-India Inventory

Table C.1 lists all 43 live BharatSpectral study corridors served from Cloudflare R2 across the AVIRIS-NG India airborne archive (2 live flagship corridors, with 2 additional archived locally on `s1`) and NASA EMIT L2A spaceborne expansion (41 live corridors, sourced directly from `flightlines_manifest.geojson` and `src/bharat_bench/emit_downloader.py`).

**Table C.1:** Complete 43-corridor live pan-India hyperspectral catalog (2 AVIRIS-NG + 41 NASA EMIT L2A).

| # | Corridor ID | Sensor | Agro-Ecological Setting | Primary Diagnostic Focus |
|---|---|---|---|---|
| 1 | `gujarat_anand_canopy` | AVIRIS-NG | Western Plains (Anand, GJ) | Canopy nitrogen & red-edge stress (4 m) |
| 2 | `punjab_ludhiana_residue` | AVIRIS-NG | Trans-Gangetic Plain (Ludhiana, PB) | Dry straw cellulose 2100 nm burn risk (4 m) |
| 3 | `andaman_nicobar_emit` | EMIT L2A | Islands Region (Andaman & Nicobar) | Tropical island rainforest & shallow coastal reefs (60 m) |
| 4 | `ap_anantapur_emit` | EMIT L2A | Southern Plateau (Rayalaseema, AP) | Red Alfisol iron-oxide soil, groundnut & drought stress |
| 5 | `assam_jorhat_emit` | EMIT L2A | Brahmaputra Valley (Jorhat, AS) | Tea plantation chlorophyll, acid soil & riparian wetlands |
| 6 | `bihar_patna_emit` | EMIT L2A | Middle Gangetic Floodplain (BR) | Floodplain moisture, alluvial soil & rice–wheat phenology |
| 7 | `cg_raipur_emit` | EMIT L2A | Eastern Plateau Mahanadi Basin (CG) | Intensive paddy canopy & red-yellow lateritic soils |
| 8 | `delhi_nsut_west_emit` | EMIT L2A | Trans-Gangetic Peri-Urban (Delhi-NCR) | Peri-urban cropland, scrub & urban–agri contrast |
| 9 | `goa_konkan_emit` | EMIT L2A | West Coast Plains & Ghats (GA) | Iron-rich laterite plateaus, mangroves & coastal water |
| 10 | `godavari_delta_emit` | EMIT L2A | East Coast Godavari Delta (AP) | Deltaic paddy flooding & coastal moisture |
| 11 | `gujarat_anand_emit` | EMIT L2A | Western Plains (Anand, GJ) | Cross-sensor canopy nitrogen & red-edge comparison (60 m) |
| 12 | `gujarat_kutch_emit` | EMIT L2A | Rann of Kutch Salt Marsh (GJ) | Hypersaline evaporite minerals, gypsum & halophytes |
| 13 | `gujarat_saurashtra_emit` | EMIT L2A | Saurashtra Peninsula & Gir (GJ) | Semi-arid groundnut–cotton & Gir dry deciduous forest |
| 14 | `haryana_karnal_emit` | EMIT L2A | Trans-Gangetic Yamuna (HR) | Intensive wheat–rice nitrogen & soil sodicity |
| 15 | `hp_spiti_kangra_emit` | EMIT L2A | Western Himalayan Spiti–Kangra (HP) | High-altitude lithology, snow–rock interface & alpine cover |
| 16 | `jharkhand_singhbhum_emit` | EMIT L2A | Eastern Plateau Laterite (JH) | Iron-oxide laterite, hematite/goethite & sal forest |
| 17 | `jk_kashmir_emit` | EMIT L2A | Himalayan Intermontane Basin (JK) | Dal Lake optics, saffron Karewas & temperate orchards |
| 18 | `karnataka_mysuru_emit` | EMIT L2A | Southern Plateau Cauvery Upland (KA) | Red-soil agri–urban mosaic, ragi–sugarcane & tank water |
| 19 | `karnataka_raichur_emit` | EMIT L2A | Southern Plateau Tungabhadra (KA) | Iron-oxide red soil vs. Vertisol unmixing & canal crops |
| 20 | `kerala_palakkad_emit` | EMIT L2A | Western Ghats & Coast (KL) | Humid tropical plantation canopy & lateritic soil |
| 21 | `ladakh_leh_emit` | EMIT L2A | Western Himalayan Cold Desert (LA) | High-altitude cold desert mineralogy & alpine cover |
| 22 | `manipur_loktak_emit` | EMIT L2A | Eastern Himalayan Valley (MN) | Floating phumdi biomass, lake optics & valley paddy |
| 23 | `meghalaya_shillong_emit` | EMIT L2A | Meghalaya Karst Plateau (ML) | Limestone karst mineralogy, subtropical canopy & jhum mosaic |
| 24 | `mh_nashik_emit` | EMIT L2A | Sahyadri Deccan Trap (MH) | Basaltic Deccan Trap soil, vineyards & onion–grape canopy |
| 25 | `mh_pune_emit` | EMIT L2A | Bhima Basin Deccan Plateau (MH) | Deccan Trap basalt, sugarcane canopy & reservoir water |
| 26 | `mp_malwa_emit` | EMIT L2A | Central Plateau Malwa (MP) | Black cotton Vertisol clay & Rabi–Kharif cropping |
| 27 | `mp_satpura_emit` | EMIT L2A | Central Plateau Satpura–Kanha (MP) | Tropical deciduous teak–sal canopy & basaltic soils |
| 28 | `odisha_chilika_emit` | EMIT L2A | East Coast Chilika Lagoon (OD) | Lagoon water quality, algal chlorophyll-a & sediment |
| 29 | `odisha_mahanadi_emit` | EMIT L2A | East Coast Mahanadi Delta (OD) | Deltaic irrigated rice, river sediment & coastal moisture |
| 30 | `punjab_ludhiana_emit` | EMIT L2A | Trans-Gangetic Plain (Ludhiana, PB) | Wide-swath stubble burning & cellulose residue (60 m) |
| 31 | `rajasthan_jaisalmer_emit` | EMIT L2A | Western Dry Jaisalmer Thar (RJ) | Aeolian quartz–calcite dunes, desert varnish & arid minerals |
| 32 | `rajasthan_jodhpur_emit` | EMIT L2A | Western Dry Thar Desert (RJ) | Arid soil mineralogy, carbonate/gypsum & salinity |
| 33 | `rajasthan_kota_emit` | EMIT L2A | Hadoti–Chambal Ravine Belt (RJ) | Mustard–wheat canopy & Chambal badland erosion mineralogy |
| 34 | `sikkim_teesta_emit` | EMIT L2A | Eastern Himalayas Teesta Basin (SK) | High-altitude glacial lithology, snow & montane forest |
| 35 | `telangana_nalgonda_emit` | EMIT L2A | Southern Granitic Plateau (TS) | Granitic soil mineralogy, tank irrigation & dryland crops |
| 36 | `tn_cauvery_emit` | EMIT L2A | East Coast Cauvery Delta (TN) | Irrigated paddy canopy moisture & deltaic alluvium |
| 37 | `tn_nilgiris_emit` | EMIT L2A | Western Ghats & Kongu Uplands (TN) | Montane tea–shola forest & rain-shadow dryland contrast |
| 38 | `up_lucknow_emit` | EMIT L2A | Upper–Middle Gangetic Plain (UP) | Intensive wheat–sugarcane canopy N & alluvial soil |
| 39 | `up_varanasi_emit` | EMIT L2A | Middle Gangetic Eastern UP (UP) | Ganga river sediment, rice–wheat canopy & alluvial plains |
| 40 | `uttarakhand_pantnagar_emit` | EMIT L2A | Himalayan Foothills Terai (UK) | Terai sugarcane–wheat canopy & foothill alluvium |
| 41 | `vidarbha_wardha_emit` | EMIT L2A | Central Plateau Vertisols (MH) | Smectite clay hydroxyl & dryland moisture |
| 42 | `wb_darjeeling_emit` | EMIT L2A | Eastern Himalayan Foothills (WB) | Tea garden canopy chlorophyll & Himalayan piedmont alluvium |
| 43 | `wb_sundarbans_emit` | EMIT L2A | Lower Gangetic Delta (WB) | Mangrove canopy, saline paddy & estuarine sediment |

## Appendix D: Automated Test Suite Summary

Table D.1 summarizes the automated verification suites executed on `s1` (Raspberry Pi 5) across the Python spectroscopy/ingestion backend and TypeScript Cloudflare Worker.

**Table D.1:** Summary of automated unit and integration test suites verified in BTP-1.

| Test Suite | Framework | Passing Specs | Scope Verified |
|---|---|---|---|
| `tests/test_spectroscopy_engine.py` | `pytest` (Python) | 36 / 36 | AAM masking, wavelength interpolation, 7 indices, convex hull CR, SAM, VCA, FCLS + shade, GeoTIFF export, `< 5 ms/px` latency (`1.66 ms/px`) |
| `tests/test_ingestion_pipeline.py` | `pytest` (Python) | 7 / 7 | ENVI `.hdr`/`.bin` `memmap`, BBL masking, UTM–WGS-84 conversion, BIP quantization, COG pyramid multi-IFD check, SHA-256 download validation |
| `platform/worker/test/spectroscopy.test.ts` | `vitest` (TypeScript) | 21 / 21 | Edge spectroscopy math parity vs. Python, active-set FCLS, mocked R2 HTTP `Range` BIP & COG tile decoding, route validation |
| **Total Automated Verification** | **`pytest` + `vitest`** | **64 / 64** | **Full-stack deterministic spectroscopy, ingestion, and edge API coverage** |
