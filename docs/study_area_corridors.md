# BharatSpectral Live Study Area & Corridor Catalog

Authoritative reference of all **43 live hyperspectral corridors** currently served by BharatSpectral (`https://bharatspectral.pages.dev`) from Cloudflare R2 (`bharatspectral-cubes`), generated directly from the live `flightlines_manifest.geojson`.

## R2 Storage Summary (`bharatspectral-cubes`)

| Dataset / Sensor | Live Corridors | R2 Objects | Size (GB, base-10) | Size (GiB, base-2) | Notes |
|---|---:|---:|---:|---:|---|
| **AVIRIS-NG India** (425 bands, 4–8 m GSD, airborne) | 2 | 24 | **1.342 GB** | **1.249 GiB** | Flagship high-res corridors; 2 additional (`vidarbha_wardha_cotton`, `godavari_delta_wetland`) archived locally on `s1` |
| **NASA EMIT L2A** (285 bands, 60 m GSD, ISS spaceborne) | 41 | 451 | **8.261 GB** | **7.694 GiB** | Pan-India + Aravalli Foothills NCR + Andaman & Nicobar Islands |
| **Shared Metadata** | — | 2 | **0.000 GB** (`0.17 MB`) | **0.000 GiB** | `flightlines_manifest.geojson` + `endmembers_india.json` |
| **Total Live R2 Footprint** | **43** | **477** | **9.603 GB** (`96.0%` of 10 GB) | **8.944 GiB** | ~0.40 GB safety buffer remaining on R2 free tier |

---

## 1. Airborne High-Resolution Corridors — AVIRIS-NG India (2 Live)

| # | Corridor ID | Name | Bands / GSD | Center (Lon, Lat) | Agro-Ecological Zone | Primary Diagnostic |
|---:|---|---|---|---|---|---|
| 1 | `gujarat_anand_canopy` | Gujarat Anand High-Nitrogen Canopy | 425b / 4 m | `73.0119, 22.5145` | Charotar Intensive Mixed Canopy & Tobacco Agroecosystem | Canopy Nitrogen Density, Chlorophyll-a (680nm), Steep Red-Edge |
| 2 | `punjab_ludhiana_residue` | Punjab Ludhiana Stubble Corridor | 425b / 4 m | `76.5462, 31.0269` | Indo-Gangetic Plain (Intensive Wheat-Rice Stubble Zone) | Dry Straw Residue, Lignin-Cellulose (2100nm) Stubble Burn Risk |

### Archived AVIRIS-NG Corridors (Backed up on `s1` in `outputs/r2_staging_aviris_archive/`)
- `vidarbha_wardha_cotton` — Vidarbha Wardha Cotton Corridor, Maharashtra (425 bands, 4–8 m GSD; paired EMIT corridor `vidarbha_wardha_emit` remains live)
- `godavari_delta_wetland` — Godavari Delta Wetland Corridor, Andhra Pradesh (425 bands, 4–8 m GSD; paired EMIT corridor `godavari_delta_emit` remains live)

---

## 2. Spaceborne Wide-Swath Corridors — NASA EMIT L2A (41 Live)

| # | Corridor ID | Name | Center (Lon, Lat) | Agro-Ecological Zone | Primary Diagnostic |
|---:|---|---|---|---|---|
| 1 | `andaman_nicobar_emit` | Andaman & Nicobar Islands EMIT L2A Island Corridor (285-Band) | `92.6155, 10.1823` | Islands Region (Andaman Tropical Rainforest & Coral Coast) | Tropical Island Rainforest Canopy & Shallow Coastal Reefs (60m GSD) |
| 2 | `ap_anantapur_emit` | Andhra Pradesh Anantapur EMIT L2A Rayalaseema Corridor (285-Band) | `78.0480, 15.2089` | Southern Plateau & Hills (Rayalaseema Rain-Shadow Dryland) | Red Alfisol Iron-Oxide Soil, Groundnut & Drought Stress (60m GSD) |
| 3 | `assam_jorhat_emit` | Assam Jorhat EMIT L2A Brahmaputra Corridor (285-Band) | `94.3428, 26.7468` | Eastern Himalayan & Brahmaputra Valley (Tea & Riparian) | Tea Plantation Chlorophyll, Acid Soil & Riparian Wetlands (60m GSD) |
| 4 | `bihar_patna_emit` | Bihar Patna-Kosi EMIT L2A Floodplain Corridor (285-Band) | `85.5798, 25.0674` | Middle Gangetic Plain (Bihar Alluvial Rice-Wheat Floodplain) | Floodplain Moisture, Alluvial Soil & Rice-Wheat Phenology (60m GSD) |
| 5 | `cg_raipur_emit` | Chhattisgarh Raipur Mahanadi EMIT L2A Rice-Bowl Corridor (285-Band) | `82.5073, 21.4181` | Eastern Plateau & Hills (Mahanadi Basin Rice Bowl) | Intensive Paddy Canopy & Red-Yellow Lateritic Soils (60m GSD) |
| 6 | `delhi_nsut_west_emit` | Aravalli Foothills NCR (Manesar-Bhiwadi) EMIT L2A Corridor (285-Band) | `76.8592, 28.0335` | Trans-Gangetic Peri-Urban Belt (Aravalli Foothills NCR / Manesar-Bhiwadi) | Peri-Urban Cropland, Aravalli Scrub & Industrial-Agri Contrast (60m GSD) |
| 7 | `goa_konkan_emit` | Goa Konkan Coast EMIT L2A Laterite Corridor (285-Band) | `74.3472, 15.7076` | West Coast Plains & Ghats (Konkan Laterite & Estuaries) | Iron-Rich Laterite Plateaus, Mangroves & Coastal Water (60m GSD) |
| 8 | `godavari_delta_emit` | Godavari Delta EMIT L2A Wetland Corridor (285-Band) | `81.6246, 16.3105` | East Coast Plains & Godavari Delta Wetland | Deltaic Paddy Flooding & Coastal Moisture (60m GSD) |
| 9 | `gujarat_anand_emit` | Gujarat Anand EMIT L2A Corridor (285-Band) | `72.8792, 21.4734` | Western Plains & Gujarat (Anand Intensive Cropping) | Cross-Sensor Canopy Nitrogen & Red-Edge (60m GSD) |
| 10 | `gujarat_kutch_emit` | Gujarat Rann of Kutch EMIT L2A Evaporite Corridor (285-Band) | `70.8670, 23.4903` | Gujarat Plains & Arid Salt Marsh (Rann of Kutch) | Hypersaline Evaporite Minerals, Gypsum & Halophytes (60m GSD) |
| 11 | `gujarat_saurashtra_emit` | Gujarat Saurashtra Gir EMIT L2A Peninsula Corridor (285-Band) | `70.5364, 20.1831` | Gujarat Plains & Hills (Saurashtra Groundnut-Cotton & Gir) | Semi-Arid Groundnut-Cotton & Gir Dry Deciduous Forest (60m GSD) |
| 12 | `haryana_karnal_emit` | Haryana Karnal EMIT L2A Yamuna Corridor (285-Band) | `76.1449, 29.4801` | Trans-Gangetic Plain (Karnal Irrigated Wheat-Rice Belt) | Intensive Wheat-Rice Nitrogen & Soil Sodicity (60m GSD) |
| 13 | `hp_spiti_kangra_emit` | Himachal Pradesh Spiti-Kangra EMIT L2A Himalayan Corridor (285-Band) | `77.4576, 32.9828` | Western Himalayan Alpine & Trans-Himalayan Valley (Spiti) | High-Altitude Lithology, Snow-Rock Interface & Alpine Cover (60m GSD) |
| 14 | `jharkhand_singhbhum_emit` | Jharkhand Singhbhum EMIT L2A Mineral Corridor (285-Band) | `86.4061, 22.1886` | Eastern Plateau & Hills (Singhbhum Laterite & Forest Belt) | Iron-Oxide Laterite, Hematite/Goethite & Sal Forest (60m GSD) |
| 15 | `jk_kashmir_emit` | Jammu & Kashmir Valley (Srinagar-Dal) EMIT L2A Corridor (285-Band) | `74.4888, 32.8255` | Western Himalayan Intermontane Basin (Kashmir Karewa & Orchards) | Dal Lake Optics, Saffron Karewas & Temperate Orchards (60m GSD) |
| 16 | `karnataka_mysuru_emit` | Karnataka Mysuru-Bengaluru EMIT L2A Plateau Corridor (285-Band) | `77.0770, 12.1628` | Southern Plateau & Hills (Cauvery Upland Red-Soil Belt) | Red-Soil Agri-Urban Mosaic, Ragi-Sugarcane & Tank Water (60m GSD) |
| 17 | `karnataka_raichur_emit` | Karnataka Raichur EMIT L2A Deccan Corridor (285-Band) | `77.8372, 16.5733` | Southern Plateau & Hills (Tungabhadra Red-Black Soil Mosaic) | Iron-Oxide Red Soil vs Vertisol Unmixing & Canal Crops (60m GSD) |
| 18 | `kerala_palakkad_emit` | Kerala Palakkad-Wayanad EMIT L2A Ghats Corridor (285-Band) | `76.0375, 10.8735` | West Coast Plains & Western Ghats (Tropical Plantation) | Humid Tropical Plantation Canopy & Lateritic Soil (60m GSD) |
| 19 | `ladakh_leh_emit` | Ladakh Leh EMIT L2A Trans-Himalayan Corridor (285-Band) | `77.7459, 34.4098` | Western Himalayan Cold Desert (Ladakh Indus Valley) | High-Altitude Cold Desert Mineralogy & Alpine Cover (60m GSD) |
| 20 | `manipur_loktak_emit` | Manipur Loktak Lake EMIT L2A Wetland Corridor (285-Band) | `93.0010, 24.3489` | Eastern Himalayan Intermontane Valley (Loktak Phumdi Wetland) | Floating Phumdi Biomass, Lake Water Optics & Valley Paddy (60m GSD) |
| 21 | `meghalaya_shillong_emit` | Meghalaya Shillong Plateau EMIT L2A Karst Corridor (285-Band) | `91.2415, 25.2176` | Eastern Himalayan Plateau (Meghalaya Karst & Subtropical Forest) | Limestone Karst Mineralogy, Subtropical Canopy & Jhum Mosaic (60m GSD) |
| 22 | `mh_nashik_emit` | Maharashtra Nashik Sahyadri EMIT L2A Deccan Corridor (285-Band) | `74.0469, 20.3907` | Western Plateau & Hills (Sahyadri Deccan Trap Horticulture) | Basaltic Deccan Trap Soil, Vineyards & Onion-Grape Canopy (60m GSD) |
| 23 | `mh_pune_emit` | Maharashtra Pune-Bhima EMIT L2A Deccan Corridor (285-Band) | `73.3711, 18.9151` | Western Plateau & Hills (Bhima Basin Sugarcane-Horticulture) | Deccan Trap Basalt, Sugarcane Canopy & Reservoir Water (60m GSD) |
| 24 | `mp_malwa_emit` | Madhya Pradesh Malwa EMIT L2A Black-Soil Corridor (285-Band) | `74.8391, 23.8379` | Central Plateau & Hills (Malwa Soybean-Wheat Vertisols) | Black Cotton Vertisol Clay & Rabi-Kharif Cropping (60m GSD) |
| 25 | `mp_satpura_emit` | Madhya Pradesh Satpura-Kanha EMIT L2A Forest Corridor (285-Band) | `80.1540, 21.9913` | Central Plateau & Hills (Satpura Teak-Sal Deciduous Belt) | Tropical Deciduous Teak-Sal Canopy & Basaltic Soils (60m GSD) |
| 26 | `odisha_chilika_emit` | Odisha Chilika EMIT L2A Lagoon Corridor (285-Band) | `85.7923, 18.7923` | East Coast Plains (Chilika Brackish Lagoon & Coastal Paddy) | Lagoon Water Quality, Algal Chlorophyll-a & Sediment (60m GSD) |
| 27 | `odisha_mahanadi_emit` | Odisha Mahanadi Delta (Cuttack) EMIT L2A Paddy Corridor (285-Band) | `86.7635, 19.9535` | East Coast Plains (Mahanadi Alluvial Paddy Delta) | Deltaic Irrigated Rice, River Sediment & Coastal Moisture (60m GSD) |
| 28 | `punjab_ludhiana_emit` | Punjab Ludhiana EMIT L2A Stubble Corridor (285-Band) | `75.1751, 30.5893` | Trans-Gangetic Plain (Punjab Wheat-Rice Stubble Belt) | Wide-Swath Stubble Burning & Cellulose Residue (60m GSD) |
| 29 | `rajasthan_jaisalmer_emit` | Rajasthan Jaisalmer Thar EMIT L2A Hyper-Arid Corridor (285-Band) | `71.2540, 27.1321` | Western Dry Region (Jaisalmer Hyper-Arid Sand Dunes) | Aeolian Quartz-Calcite Dunes, Desert Varnish & Arid Minerals (60m GSD) |
| 30 | `rajasthan_jodhpur_emit` | Rajasthan Jodhpur Thar EMIT L2A Arid Corridor (285-Band) | `72.4858, 26.5336` | Western Dry Region (Thar Desert & Arid Scrubland) | Arid Soil Mineralogy, Carbonate/Gypsum & Salinity (60m GSD) |
| 31 | `rajasthan_kota_emit` | Rajasthan Kota Chambal EMIT L2A Ravine Corridor (285-Band) | `76.7568, 24.4972` | Central Plateau & Hills (Hadoti-Chambal Irrigated Belt) | Mustard-Wheat Canopy & Chambal Badland Erosion Mineralogy (60m GSD) |
| 32 | `sikkim_teesta_emit` | Sikkim Teesta Himalayas EMIT L2A Alpine Corridor (285-Band) | `87.7262, 26.8140` | Eastern Himalayas (Sikkim Montane & Glacial Basin) | High-Altitude Glacial Lithology, Snow & Montane Forest (60m GSD) |
| 33 | `telangana_nalgonda_emit` | Telangana Nalgonda EMIT L2A Krishna Corridor (285-Band) | `78.9728, 16.3822` | Southern Plateau & Hills (Telangana Granitic Dryland) | Granitic Soil Mineralogy, Tank Irrigation & Dryland Crops (60m GSD) |
| 34 | `tn_cauvery_emit` | Tamil Nadu Cauvery Delta EMIT L2A Paddy Corridor (285-Band) | `78.6071, 11.0986` | East Coast Plains & Hills (Cauvery Irrigated Rice Delta) | Irrigated Paddy Canopy Moisture & Deltaic Alluvium (60m GSD) |
| 35 | `tn_nilgiris_emit` | Tamil Nadu Nilgiris-Coimbatore EMIT L2A Ghats Corridor (285-Band) | `77.2113, 10.7804` | Western Ghats & Kongu Uplands (Nilgiri Tea-Shola & Dryland) | Montane Tea-Shola Forest & Rain-Shadow Dryland Contrast (60m GSD) |
| 36 | `up_lucknow_emit` | Uttar Pradesh Lucknow EMIT L2A Gangetic Corridor (285-Band) | `81.7643, 26.8170` | Upper-Middle Gangetic Plain (Central UP Alluvial Belt) | Intensive Wheat-Sugarcane Canopy Nitrogen & Alluvial Soil (60m GSD) |
| 37 | `up_varanasi_emit` | Uttar Pradesh Varanasi EMIT L2A Eastern Ganga Corridor (285-Band) | `82.8965, 25.0735` | Middle Gangetic Plain (Eastern UP Alluvial Belt) | Ganga River Sediment, Rice-Wheat Canopy & Alluvial Plains (60m GSD) |
| 38 | `uttarakhand_pantnagar_emit` | Uttarakhand Pantnagar EMIT L2A Terai Corridor (285-Band) | `78.7339, 28.6549` | Western Himalayan Foothills (Terai Sugarcane-Wheat Belt) | Terai Sugarcane-Wheat Canopy & Foothill Alluvium (60m GSD) |
| 39 | `vidarbha_wardha_emit` | Vidarbha Wardha EMIT L2A Vertisol Corridor (285-Band) | `79.0376, 20.3700` | Central Plateau & Black Cotton Soil (Vidarbha) | Smectite Clay Hydroxyl & Dryland Moisture (60m GSD) |
| 40 | `wb_darjeeling_emit` | West Bengal Darjeeling-Dooars EMIT L2A Tea Corridor (285-Band) | `88.2686, 26.2621` | Eastern Himalayan Foothills (Darjeeling & Teesta Dooars) | Tea Garden Canopy Chlorophyll & Himalayan Piedmont Alluvium (60m GSD) |
| 41 | `wb_sundarbans_emit` | West Bengal Sundarbans-Hooghly EMIT L2A Delta Corridor (285-Band) | `87.1465, 23.3781` | Lower Gangetic Plain (Sundarbans Mangrove & Saline Paddy) | Mangrove Canopy, Saline Paddy & Estuarine Sediment (60m GSD) |

---

## 3. Planned & Transfer-Audit Datasets
- **ISRO HysIS (220 bands, 30 m GSD):** Planned for BTP-2 (Bhoonidhi requires manual per-scene registration/approval rather than an open CMR API).
- **Indian Pines (1992, Indiana, USA; 145×145 px, 220 bands):** Strictly a cross-scene transfer-audit benchmark, never an Indian study corridor.
