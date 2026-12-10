# 5 Study Area and Data Description

## 5.1 Study Area

Rather than restricting evaluation to a single homogeneous test site, BharatSpectral is designed around pan-India agro-ecological and biophysical diversity. The live BTP-1 study area spans **43 hyperspectral corridors** distributed across Indian states, union territories, and major agro-climatic zones (Figure 5.1). The spatial design combines **two live high-resolution airborne AVIRIS-NG anchor corridors** (`gujarat_anand_canopy` and `punjab_ludhiana_residue`) with **41 spaceborne NASA EMIT Level-2A corridors** spanning the country from Ladakh and Kashmir to Tamil Nadu and the Andaman and Nicobar Islands (with two additional AVIRIS-NG corridors—`vidarbha_wardha_cotton` and `godavari_delta_wetland`—archived locally on `s1` while their paired EMIT corridors remain live in R2).

The two live AVIRIS-NG anchor corridors isolate distinct spectroscopic and agronomic challenges representative of Indian farming:

- **Anand, Gujarat (`gujarat_anand_canopy`):** Located in the Western Plains intensive smallholder belt, this corridor captures irrigated mixed crops (tobacco, wheat, banana, and vegetables) and tests red-edge chlorophyll and nitrogen diagnostics (680–750 nm) across dense and chlorotic canopies.
- **Ludhiana, Punjab (`punjab_ludhiana_residue`):** Situated in the Trans-Gangetic rice–wheat corridor, this site captures post-harvest dry paddy/wheat straw and tilled alluvial fields, testing SWIR lignin–cellulose absorption near 2100 nm (CAI and NDTI) relevant to stubble-burning risk monitoring.

To scale from localized airborne campaigns to national coverage and evaluate cross-resolution dynamics (4.8 m vs. 60 m GSD), 41 spaceborne NASA EMIT L2A corridors extend sampling across paired anchor overlaps and diverse Indian biomes: arid deserts and evaporite marshes (Jaisalmer, Jodhpur Thar, Rann of Kutch), upper-to-lower Gangetic and Terai plains (Karnal, Lucknow, Varanasi, Patna–Kosi, Pantnagar, Sundarbans, Delhi-NCR), coastal deltas, lagoons, and island ecosystems (Cauvery, Godavari, Mahanadi, Chilika, Konkan, Andaman and Nicobar), Peninsular mineral and dryland plateaus (Malwa, Satpura, Kota Chambal, Raichur, Nalgonda, Anantapur, Raipur, Singhbhum, Nashik, Pune, Mysuru, Saurashtra), humid tropical and Northeast valleys (Palakkad–Wayanad, Nilgiris, Jorhat, Darjeeling, Loktak Lake, Shillong Plateau, Sikkim Teesta), and Western Himalayan and Trans-Himalayan cold deserts (Kashmir Valley, Spiti–Kangra, Leh Ladakh). Table 5.1 summarizes the primary anchor and representative regional corridor groups; the complete 43-corridor catalog is listed in Appendix C.

<figure class="report-fig" id="fig-5-1"><img src="assets/fig_5_1_study_area_map.svg" alt="Pan-India Study Area Map"/><figcaption><strong>Figure 5.1:</strong> Pan-India location map of the 43 live BharatSpectral study corridors (2 airborne AVIRIS-NG anchor corridors in red and 41 NASA EMIT L2A corridors in blue) plotted over Indian national and state boundaries in EPSG:4326 (WGS-84). Source: Author's cartographic compilation from repository GeoJSON boundaries and NASA ORNL/LP DAAC corridor footprints.</figcaption></figure>

**Table 5.1:** Summary of primary anchor corridors and representative regional biome groups in BharatSpectral (full 43-corridor inventory in Appendix C).

| Corridor / Regional Group | State / UT | Agro-Ecological Setting | Primary Diagnostic Target | Sensor(s) | Spatial Extent (Approx. BBox) |
|---|---|---|---|---|---|
| Anand (`gujarat_anand_*`) | Gujarat | Western Plains intensive cropping | Red-edge chlorophyll & canopy N | AVIRIS-NG + EMIT | 72.60–73.25°E, 22.30–22.85°N |
| Ludhiana (`punjab_ludhiana_*`) | Punjab | Trans-Gangetic rice–wheat belt | Dry straw cellulose (2100 nm) | AVIRIS-NG + EMIT | 75.50–76.15°E, 30.65–31.15°N |
| Arid & Evaporite (Jaisalmer, Jodhpur, Kutch) | Rajasthan, Gujarat | Thar Desert & Rann salt marsh | Carbonates, gypsum, salinity | NASA EMIT | 69.50–73.35°E, 23.45–26.60°N |
| Gangetic & Peri-Urban Plains (7 corridors) | DL, HR, UP, UK, BR, WB | Alluvial plains & peri-urban belt | Wheat–rice N, mangroves, cropland | NASA EMIT | 76.10–88.95°E, 23.00–30.00°N |
| Coastal Deltas & Islands (6 corridors) | AP, GA, OD, TN, AN | Deltas, lagoons & tropical islands | Paddy water, reefs, coastal moisture | NASA EMIT | 74.00–93.00°E, 10.00–20.20°N |
| Plateaus, Ghats & Himalayas (25 corridors) | MP, MH, KA, KL, JH, TS, CG, AS, MN, ML, SK, JK, HP, LA | Deccan traps, laterite, tea, alpine | Iron-oxide soil, clay, tea, snow–rock | NASA EMIT | 70.25–94.75°E, 10.45–34.45°N |

## 5.2 Datasets

BharatSpectral integrates two active multi-sensor hyperspectral archives in BTP-1 and plans to incorporate an indigenous spaceborne sensor alongside a legacy cross-scene benchmark during BTP-2 machine learning evaluation. Their technical specifications are compared in Table 5.2.

1. **AVIRIS-NG India (Primary Airborne Backbone):** Acquired jointly by ISRO and NASA JPL during the AVIRIS-NG India science campaign [2], the sensor records **425 contiguous bands** from **380 to 2510 nm** at ~5 nm spectral sampling and **4–8 m GSD** (~4.8 m across our anchor corridors). We ingest **Level-2 (L2) atmospherically corrected bottom-of-atmosphere (BOA) surface reflectance** products in ENVI `.hdr`/`.bin` format via NASA's ORNL DAAC Common Metadata Repository (CMR) collection `C2659129205-ORNL_CLOUD` [28]. Two flagship corridors (`gujarat_anand_canopy` and `punjab_ludhiana_residue`) are live in R2, with two additional corridors archived locally on `s1`.
2. **NASA EMIT Level-2A (Spaceborne Scaling & Pan-India Coverage):** Mounted aboard the International Space Station (ISS), NASA's EMIT imaging spectrometer captures **285 contiguous bands** spanning **381–2493 nm** (~7.4 nm sampling) at **60 m GSD** [3]. We programmatically discover and download **Level-2A estimated surface reflectance (`EMIT_L2A_RFL` v001)** NetCDF4 (`.nc`) granules via NASA's LP DAAC CMR API (`C2408750690-LPCLOUD`) [27], filtering automatically for low-cloud scenes across 41 live pan-India corridors. In BTP-2, ingestion will expand toward wall-to-wall coverage across India's landmass.
3. **ISRO HysIS (Planned for BTP-2):** ISRO's Hyperspectral Imaging Satellite operates across VNIR and SWIR channels (**220 standard usable bands** across ~400–2500 nm, ~10 nm sampling) at **30 m GSD**, bridging the spatial gap between AVIRIS-NG and EMIT. HysIS ingestion is deferred to BTP-2 because ISRO's Bhoonidhi portal currently lacks an open programmatic bulk API and public Level-2 surface reflectance coverage over our target agricultural corridors remains sparse.
4. **Indian Pines (1992 — Planned BTP-2 Transfer-Audit Benchmark):** Collected by the original airborne AVIRIS sensor over northwestern Indiana, USA in June 1992 [25], Indian Pines comprises **145 × 145 pixels**, **220 bands** (200 usable after water-absorption removal), **20 m GSD**, and 16 agricultural/forest ground-truth classes. Throughout this project, Indian Pines is never treated as an Indian landscape; it is reserved strictly for BTP-2 cross-scene transfer benchmarking against India-trained models.

**Table 5.2:** Technical specifications, product levels, and data sources of hyperspectral sensors used or planned in BharatSpectral.

| Sensor | Platform | Wavelength Range (nm) | Bands (Sampling) | GSD (m) | Product Level & Format | Provider / Access Route | Project Role |
|---|---|---|---|---|---|---|---|
| AVIRIS-NG India [2], [28] | Airborne (B200) | 380–2510 | 425 (~5.0 nm) | 4–8 (4.8 typ.) | L2 BOA Reflectance (ENVI `.hdr`/`.bin`) | ISRO–NASA / ORNL DAAC CMR (`C2659129205`) | Primary high-res backbone (BTP-1) |
| NASA EMIT [3], [27] | Spaceborne (ISS) | 381–2493 | 285 (~7.4 nm) | 60 | L2A Surface Reflectance (NetCDF4 `.nc`) | NASA JPL / LP DAAC CMR (`C2408750690`) | Pan-India scaling (BTP-1; full landmass BTP-2) |
| ISRO HysIS | Spaceborne (LEO) | 400–2500 | 220 usable (~10 nm) | 30 | L1B/L2 Radiance & Reflectance | ISRO NRSC / Bhoonidhi portal | Mid-res spaceborne transfer (BTP-2) |
| AVIRIS Indian Pines [25] | Airborne (ER-2) | 400–2500 | 220 / 200 (~10 nm) | 20 | Radiance/Reflectance cube (`.mat`) | NASA JPL / Purdue Univ. Archive | Cross-scene ML audit benchmark (BTP-2) |

## 5.3 Ancillary Data

In addition to primary hyperspectral granules, the platform incorporates three lightweight ancillary vector and spectral assets stored in the repository and synchronized to Cloudflare R2:

- **Administrative Boundaries (`data/geo/india.geojson` and `states.geojson`):** National (~106 KB) and state/UT (~280 KB) GeoJSON boundary polygons in WGS-84 (EPSG:4326), mirrored into `platform/frontend/public/geo/` for map orientation and used to generate Figure 5.1.
- **Regional Indian Spectral Endmember Library (`data/processed/spectral_libraries/endmembers_india.json`):** Five real 425-band reference endmember signatures extracted via Vertex Component Analysis (VCA) directly from the four AVIRIS-NG India corridors (Anand healthy and chlorotic canopy, Vidarbha Vertisol smectite soil, Ludhiana dry paddy/wheat straw residue, and Godavari flooded wetland water). These serve as fallback buckets during FCLS unmixing and reference overlays in the serverless WebGIS curve viewer.
- **Corridor Footprints and Metadata Manifests (`flightlines_manifest.geojson`, `*.meta.json`, `*.vca_endmembers.json`):** Machine-readable GeoJSON bounding polygons, UTM/affine geo-transforms, wavelength grids, bad-band indices, and per-corridor VCA endmember JSONs generated automatically during preprocessing.

## 5.4 Data Characteristics and Limitations

Working with real airborne and orbital imaging spectroscopy imposes several practical data constraints that must be acknowledged clearly:

- **Atmospheric Water-Vapour & Bad Bands:** Both AVIRIS-NG and EMIT exhibit severe atmospheric H₂O/CO₂ opacity across 1350–1450 nm and 1800–1950 nm, plus sensor edge noise below 400 nm and above 2450 nm. Unmasked spikes distort convex hulls and vector angles, so explicit Bad Band List (BBL) and Atmospheric Absorption Masking (AAM) filtering is mandatory.
- **Cloud Cover and Seasonal Availability:** Optical imaging spectrometers cannot penetrate clouds. Especially over eastern and coastal India (such as Sundarbans, Assam, and Kerala), finding clear-sky EMIT scenes requires relaxing cloud filters or selecting dry winter/post-monsoon windows (November–March), which introduces seasonal sampling bias toward Rabi/post-Kharif periods.
- **Single-Date Snapshots & Lack of Field Ground Truth:** Each currently ingested corridor represents a single clear-sky acquisition date without synchronous field spectroradiometer or crop-cutting surveys. Consequently, BTP-1 spectral interpretations rely on physical radiative-transfer diagnostics rather than field-validated yield or soil-lab assays.
- **Raw Granule Volume and Free-Tier Storage Envelope:** Raw AVIRIS-NG L2 flightlines average > 10 GB each; serving raw archives directly on the web is infeasible. Cropping representative high-information windows (e.g., `512 × 512` EMIT crops and scored AVIRIS-NG windows), quantizing to `uint16`, and staging DEFLATE-compressed COGs keeps the full **43-corridor** live deployment at **9.603 GB (8.944 GiB)** within the 10 GB Cloudflare R2 free tier, at the trade-off of covering curated corridor windows in BTP-1 before expanding to wall-to-wall Indian landmass hyperspectral data in BTP-2.
- **Data Access Constraints:** NASA ORNL/LP DAAC archives require authenticated Earthdata tokens and permit open academic redistribution of derived tiles with proper attribution; ISRO Bhoonidhi's manual download workflow currently restricts automated HysIS ingestion until BTP-2.
