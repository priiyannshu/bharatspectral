"""
emit_downloader.py - NASA EMIT L2A Surface Reflectance Ingestion & Cropper (Path B).

Discovers EMIT_L2A_RFL (C2408750690-LPCLOUD) granules over Indian agro-ecological zones
via NASA CMR, downloads NetCDF4 reflectance granules with Earthdata auth (~/.netrc or
EARTHDATA_TOKEN), and crops compact uint16 BIP cubes into data/processed/emit_cubes/.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
import requests

from src.data_ingestion.download_datasets import download_file_resumable, resolve_earthdata_session
from src.gis_spectroscopy.wavelength_utils import get_valid_band_mask

logger = logging.getLogger("BharatSpectral.EMIT")

_PHENOLOGY_SEASONS = {"kharif": 0, "rabi": 1, "zaid": 2, "unknown": 3}


def _infer_phenology_from_iso_date(date_str: Optional[str]) -> Tuple[int, float]:
    """Maps an ISO timestamp or YYYY-MM-DD string to Indian crop season ID and normalized DOY."""
    if not date_str:
        return _PHENOLOGY_SEASONS["unknown"], 0.0
    try:
        clean = str(date_str).strip()
        if len(clean) >= 8 and clean[:8].isdigit():
            month, day = int(clean[4:6]), int(clean[6:8])
        else:
            parts = clean.split("T")[0].split("-")
            month, day = int(parts[1]), int(parts[2])
        doy = max(1, min(365, (month - 1) * 30 + day))
        doy_norm = float(doy - 1) / 365.0
        if 6 <= month <= 10:
            season = _PHENOLOGY_SEASONS["rabi"] if (month == 10 and day >= 20) else _PHENOLOGY_SEASONS["kharif"]
        elif month >= 11 or month <= 2 or (month == 3 and day <= 15):
            season = _PHENOLOGY_SEASONS["rabi"]
        else:
            season = _PHENOLOGY_SEASONS["zaid"]
        return season, doy_norm
    except Exception:
        return _PHENOLOGY_SEASONS["unknown"], 0.0

CMR_GRANULES_URL = "https://cmr.earthdata.nasa.gov/search/granules.json"
EMIT_L2A_RFL_CONCEPT_ID = "C2408750690-LPCLOUD"

INDIA_EMIT_ZONES: Dict[str, Dict[str, object]] = {
    "gujarat_anand_emit": {
        "name": "Gujarat Anand EMIT L2A Corridor (285-Band)",
        "bbox": [72.60, 22.30, 73.25, 22.85],
        "agro_zone": "Western Plains & Gujarat (Anand Intensive Cropping)",
        "primary_diagnostic": "Cross-Sensor Canopy Nitrogen & Red-Edge (60m GSD)",
        "preferred_months": [1, 2, 10, 11, 12],
    },
    "punjab_ludhiana_emit": {
        "name": "Punjab Ludhiana EMIT L2A Stubble Corridor (285-Band)",
        "bbox": [75.50, 30.65, 76.15, 31.15],
        "agro_zone": "Trans-Gangetic Plain (Punjab Wheat-Rice Stubble Belt)",
        "primary_diagnostic": "Wide-Swath Stubble Burning & Cellulose Residue (60m GSD)",
        "preferred_months": [10, 11, 12, 2, 3],
    },
    "vidarbha_wardha_emit": {
        "name": "Vidarbha Wardha EMIT L2A Vertisol Corridor (285-Band)",
        "bbox": [78.30, 20.45, 78.95, 21.05],
        "agro_zone": "Central Plateau & Black Cotton Soil (Vidarbha)",
        "primary_diagnostic": "Smectite Clay Hydroxyl & Dryland Moisture (60m GSD)",
        "preferred_months": [1, 2, 10, 11, 12],
    },
    "godavari_delta_emit": {
        "name": "Godavari Delta EMIT L2A Wetland Corridor (285-Band)",
        "bbox": [81.65, 16.45, 82.35, 17.05],
        "agro_zone": "East Coast Plains & Godavari Delta Wetland",
        "primary_diagnostic": "Deltaic Paddy Flooding & Coastal Moisture (60m GSD)",
        "preferred_months": [1, 2, 3, 11, 12],
    },
    "rajasthan_jodhpur_emit": {
        "name": "Rajasthan Jodhpur Thar EMIT L2A Arid Corridor (285-Band)",
        "bbox": [72.65, 26.00, 73.35, 26.60],
        "agro_zone": "Western Dry Region (Thar Desert & Arid Scrubland)",
        "primary_diagnostic": "Arid Soil Mineralogy, Carbonate/Gypsum & Salinity (60m GSD)",
        "preferred_months": [1, 2, 3, 10, 11, 12],
    },
    "mp_malwa_emit": {
        "name": "Madhya Pradesh Malwa EMIT L2A Black-Soil Corridor (285-Band)",
        "bbox": [75.55, 22.45, 76.25, 23.05],
        "agro_zone": "Central Plateau & Hills (Malwa Soybean-Wheat Vertisols)",
        "primary_diagnostic": "Black Cotton Vertisol Clay & Rabi-Kharif Cropping (60m GSD)",
        "preferred_months": [1, 2, 10, 11, 12],
    },
    "tn_cauvery_emit": {
        "name": "Tamil Nadu Cauvery Delta EMIT L2A Paddy Corridor (285-Band)",
        "bbox": [79.00, 10.55, 79.75, 11.20],
        "agro_zone": "East Coast Plains & Hills (Cauvery Irrigated Rice Delta)",
        "primary_diagnostic": "Irrigated Paddy Canopy Moisture & Deltaic Alluvium (60m GSD)",
        "preferred_months": [1, 2, 3, 4, 9, 10],
    },
    "up_lucknow_emit": {
        "name": "Uttar Pradesh Lucknow EMIT L2A Gangetic Corridor (285-Band)",
        "bbox": [80.60, 26.55, 81.30, 27.15],
        "agro_zone": "Upper-Middle Gangetic Plain (Central UP Alluvial Belt)",
        "primary_diagnostic": "Intensive Wheat-Sugarcane Canopy Nitrogen & Alluvial Soil (60m GSD)",
        "preferred_months": [1, 2, 3, 10, 11, 12],
    },
    "wb_sundarbans_emit": {
        "name": "West Bengal Sundarbans-Hooghly EMIT L2A Delta Corridor (285-Band)",
        "bbox": [87.60, 21.65, 88.95, 23.25],
        "agro_zone": "Lower Gangetic Plain (Sundarbans Mangrove & Saline Paddy)",
        "primary_diagnostic": "Mangrove Canopy, Saline Paddy & Estuarine Sediment (60m GSD)",
        "preferred_months": [1, 2, 3, 11, 12],
    },
    "bihar_patna_emit": {
        "name": "Bihar Patna-Kosi EMIT L2A Floodplain Corridor (285-Band)",
        "bbox": [85.00, 25.30, 86.20, 26.10],
        "agro_zone": "Middle Gangetic Plain (Bihar Alluvial Rice-Wheat Floodplain)",
        "primary_diagnostic": "Floodplain Moisture, Alluvial Soil & Rice-Wheat Phenology (60m GSD)",
        "preferred_months": [1, 2, 3, 11, 12],
    },
    "assam_jorhat_emit": {
        "name": "Assam Jorhat EMIT L2A Brahmaputra Corridor (285-Band)",
        "bbox": [93.80, 26.40, 94.75, 27.10],
        "agro_zone": "Eastern Himalayan & Brahmaputra Valley (Tea & Riparian)",
        "primary_diagnostic": "Tea Plantation Chlorophyll, Acid Soil & Riparian Wetlands (60m GSD)",
        "preferred_months": [1, 2, 3, 11, 12],
    },
    "karnataka_raichur_emit": {
        "name": "Karnataka Raichur EMIT L2A Deccan Corridor (285-Band)",
        "bbox": [76.95, 15.85, 77.75, 16.55],
        "agro_zone": "Southern Plateau & Hills (Tungabhadra Red-Black Soil Mosaic)",
        "primary_diagnostic": "Iron-Oxide Red Soil vs Vertisol Unmixing & Canal Crops (60m GSD)",
        "preferred_months": [1, 2, 3, 11, 12],
    },
    "kerala_palakkad_emit": {
        "name": "Kerala Palakkad-Wayanad EMIT L2A Ghats Corridor (285-Band)",
        "bbox": [76.10, 10.45, 76.90, 11.45],
        "agro_zone": "West Coast Plains & Western Ghats (Tropical Plantation)",
        "primary_diagnostic": "Humid Tropical Plantation Canopy & Lateritic Soil (60m GSD)",
        "preferred_months": [1, 2, 3, 12],
    },
    "haryana_karnal_emit": {
        "name": "Haryana Karnal EMIT L2A Yamuna Corridor (285-Band)",
        "bbox": [76.65, 29.40, 77.35, 30.00],
        "agro_zone": "Trans-Gangetic Plain (Karnal Irrigated Wheat-Rice Belt)",
        "primary_diagnostic": "Intensive Wheat-Rice Nitrogen & Soil Sodicity (60m GSD)",
        "preferred_months": [1, 2, 3, 10, 11, 12],
    },
    "gujarat_kutch_emit": {
        "name": "Gujarat Rann of Kutch EMIT L2A Evaporite Corridor (285-Band)",
        "bbox": [69.50, 23.45, 70.60, 24.30],
        "agro_zone": "Gujarat Plains & Arid Salt Marsh (Rann of Kutch)",
        "primary_diagnostic": "Hypersaline Evaporite Minerals, Gypsum & Halophytes (60m GSD)",
        "preferred_months": [1, 2, 3, 10, 11, 12],
    },
    "odisha_chilika_emit": {
        "name": "Odisha Chilika EMIT L2A Lagoon Corridor (285-Band)",
        "bbox": [85.05, 19.45, 85.75, 20.05],
        "agro_zone": "East Coast Plains (Chilika Brackish Lagoon & Coastal Paddy)",
        "primary_diagnostic": "Lagoon Water Quality, Algal Chlorophyll-a & Sediment (60m GSD)",
        "preferred_months": [1, 2, 3, 11, 12],
    },
    "ladakh_leh_emit": {
        "name": "Ladakh Leh EMIT L2A Trans-Himalayan Corridor (285-Band)",
        "bbox": [77.15, 33.85, 78.10, 34.45],
        "agro_zone": "Western Himalayan Cold Desert (Ladakh Indus Valley)",
        "primary_diagnostic": "High-Altitude Cold Desert Mineralogy & Alpine Cover (60m GSD)",
        "preferred_months": [6, 7, 8, 9, 10],
    },
    "jharkhand_singhbhum_emit": {
        "name": "Jharkhand Singhbhum EMIT L2A Mineral Corridor (285-Band)",
        "bbox": [85.20, 22.00, 86.20, 22.85],
        "agro_zone": "Eastern Plateau & Hills (Singhbhum Laterite & Forest Belt)",
        "primary_diagnostic": "Iron-Oxide Laterite, Hematite/Goethite & Sal Forest (60m GSD)",
        "preferred_months": [1, 2, 3, 11, 12],
    },
    "telangana_nalgonda_emit": {
        "name": "Telangana Nalgonda EMIT L2A Krishna Corridor (285-Band)",
        "bbox": [78.85, 16.70, 79.65, 17.35],
        "agro_zone": "Southern Plateau & Hills (Telangana Granitic Dryland)",
        "primary_diagnostic": "Granitic Soil Mineralogy, Tank Irrigation & Dryland Crops (60m GSD)",
        "preferred_months": [1, 2, 3, 11, 12],
    },
    "uttarakhand_pantnagar_emit": {
        "name": "Uttarakhand Pantnagar EMIT L2A Terai Corridor (285-Band)",
        "bbox": [79.10, 28.75, 79.85, 29.30],
        "agro_zone": "Western Himalayan Foothills (Terai Sugarcane-Wheat Belt)",
        "primary_diagnostic": "Terai Sugarcane-Wheat Canopy & Foothill Alluvium (60m GSD)",
        "preferred_months": [1, 2, 3, 10, 11, 12],
    },
    "delhi_nsut_west_emit": {
        "name": "Aravalli Foothills NCR (Manesar-Bhiwadi) EMIT L2A Corridor (285-Band)",
        "bbox": [76.60, 27.80, 77.25, 28.45],
        "agro_zone": "Trans-Gangetic Peri-Urban Belt (Aravalli Foothills NCR / Manesar-Bhiwadi)",
        "primary_diagnostic": "Peri-Urban Cropland, Aravalli Scrub & Industrial-Agri Contrast (60m GSD)",
        "preferred_months": [1, 2, 3, 10, 11, 12],
    },
    "jk_kashmir_emit": {
        "name": "Jammu & Kashmir Valley (Srinagar-Dal) EMIT L2A Corridor (285-Band)",
        "bbox": [74.45, 33.75, 75.25, 34.40],
        "agro_zone": "Western Himalayan Intermontane Basin (Kashmir Karewa & Orchards)",
        "primary_diagnostic": "Dal Lake Optics, Saffron Karewas & Temperate Orchards (60m GSD)",
        "preferred_months": [5, 6, 7, 8, 9, 10],
    },
    "hp_spiti_kangra_emit": {
        "name": "Himachal Pradesh Spiti-Kangra EMIT L2A Himalayan Corridor (285-Band)",
        "bbox": [77.60, 31.85, 78.45, 32.55],
        "agro_zone": "Western Himalayan Alpine & Trans-Himalayan Valley (Spiti)",
        "primary_diagnostic": "High-Altitude Lithology, Snow-Rock Interface & Alpine Cover (60m GSD)",
        "preferred_months": [6, 7, 8, 9, 10],
    },
    "cg_raipur_emit": {
        "name": "Chhattisgarh Raipur Mahanadi EMIT L2A Rice-Bowl Corridor (285-Band)",
        "bbox": [81.30, 20.90, 82.10, 21.60],
        "agro_zone": "Eastern Plateau & Hills (Mahanadi Basin Rice Bowl)",
        "primary_diagnostic": "Intensive Paddy Canopy & Red-Yellow Lateritic Soils (60m GSD)",
        "preferred_months": [1, 2, 3, 10, 11, 12],
    },
    "rajasthan_kota_emit": {
        "name": "Rajasthan Kota Chambal EMIT L2A Ravine Corridor (285-Band)",
        "bbox": [75.55, 24.90, 76.35, 25.55],
        "agro_zone": "Central Plateau & Hills (Hadoti-Chambal Irrigated Belt)",
        "primary_diagnostic": "Mustard-Wheat Canopy & Chambal Badland Erosion Mineralogy (60m GSD)",
        "preferred_months": [1, 2, 3, 10, 11, 12],
    },
    "mh_nashik_emit": {
        "name": "Maharashtra Nashik Sahyadri EMIT L2A Deccan Corridor (285-Band)",
        "bbox": [73.45, 19.70, 74.25, 20.35],
        "agro_zone": "Western Plateau & Hills (Sahyadri Deccan Trap Horticulture)",
        "primary_diagnostic": "Basaltic Deccan Trap Soil, Vineyards & Onion-Grape Canopy (60m GSD)",
        "preferred_months": [1, 2, 3, 11, 12],
    },
    "goa_konkan_emit": {
        "name": "Goa Konkan Coast EMIT L2A Laterite Corridor (285-Band)",
        "bbox": [73.65, 15.10, 74.35, 15.75],
        "agro_zone": "West Coast Plains & Ghats (Konkan Laterite & Estuaries)",
        "primary_diagnostic": "Iron-Rich Laterite Plateaus, Mangroves & Coastal Water (60m GSD)",
        "preferred_months": [1, 2, 3, 11, 12],
    },
    "manipur_loktak_emit": {
        "name": "Manipur Loktak Lake EMIT L2A Wetland Corridor (285-Band)",
        "bbox": [93.55, 24.30, 94.25, 24.95],
        "agro_zone": "Eastern Himalayan Intermontane Valley (Loktak Phumdi Wetland)",
        "primary_diagnostic": "Floating Phumdi Biomass, Lake Water Optics & Valley Paddy (60m GSD)",
        "preferred_months": [1, 2, 3, 11, 12],
    },
    "meghalaya_shillong_emit": {
        "name": "Meghalaya Shillong Plateau EMIT L2A Karst Corridor (285-Band)",
        "bbox": [91.40, 25.15, 92.20, 25.80],
        "agro_zone": "Eastern Himalayan Plateau (Meghalaya Karst & Subtropical Forest)",
        "primary_diagnostic": "Limestone Karst Mineralogy, Subtropical Canopy & Jhum Mosaic (60m GSD)",
        "preferred_months": [1, 2, 3, 11, 12],
    },
    "gujarat_saurashtra_emit": {
        "name": "Gujarat Saurashtra Gir EMIT L2A Peninsula Corridor (285-Band)",
        "bbox": [70.25, 21.05, 71.05, 21.75],
        "agro_zone": "Gujarat Plains & Hills (Saurashtra Groundnut-Cotton & Gir)",
        "primary_diagnostic": "Semi-Arid Groundnut-Cotton & Gir Dry Deciduous Forest (60m GSD)",
        "preferred_months": [1, 2, 3, 10, 11, 12],
    },
    "up_varanasi_emit": {
        "name": "Uttar Pradesh Varanasi EMIT L2A Eastern Ganga Corridor (285-Band)",
        "bbox": [82.65, 25.05, 83.40, 25.65],
        "agro_zone": "Middle Gangetic Plain (Eastern UP Alluvial Belt)",
        "primary_diagnostic": "Ganga River Sediment, Rice-Wheat Canopy & Alluvial Plains (60m GSD)",
        "preferred_months": [1, 2, 3, 10, 11, 12],
    },
    "ap_anantapur_emit": {
        "name": "Andhra Pradesh Anantapur EMIT L2A Rayalaseema Corridor (285-Band)",
        "bbox": [77.20, 14.35, 78.00, 15.05],
        "agro_zone": "Southern Plateau & Hills (Rayalaseema Rain-Shadow Dryland)",
        "primary_diagnostic": "Red Alfisol Iron-Oxide Soil, Groundnut & Drought Stress (60m GSD)",
        "preferred_months": [1, 2, 3, 11, 12],
    },
    "rajasthan_jaisalmer_emit": {
        "name": "Rajasthan Jaisalmer Thar EMIT L2A Hyper-Arid Corridor (285-Band)",
        "bbox": [70.45, 26.55, 71.30, 27.25],
        "agro_zone": "Western Dry Region (Jaisalmer Hyper-Arid Sand Dunes)",
        "primary_diagnostic": "Aeolian Quartz-Calcite Dunes, Desert Varnish & Arid Minerals (60m GSD)",
        "preferred_months": [1, 2, 3, 10, 11, 12],
    },
    "wb_darjeeling_emit": {
        "name": "West Bengal Darjeeling-Dooars EMIT L2A Tea Corridor (285-Band)",
        "bbox": [88.15, 26.45, 89.05, 27.05],
        "agro_zone": "Eastern Himalayan Foothills (Darjeeling & Teesta Dooars)",
        "primary_diagnostic": "Tea Garden Canopy Chlorophyll & Himalayan Piedmont Alluvium (60m GSD)",
        "preferred_months": [1, 2, 3, 11, 12],
    },
    "karnataka_mysuru_emit": {
        "name": "Karnataka Mysuru-Bengaluru EMIT L2A Plateau Corridor (285-Band)",
        "bbox": [76.45, 12.15, 77.35, 12.85],
        "agro_zone": "Southern Plateau & Hills (Cauvery Upland Red-Soil Belt)",
        "primary_diagnostic": "Red-Soil Agri-Urban Mosaic, Ragi-Sugarcane & Tank Water (60m GSD)",
        "preferred_months": [1, 2, 3, 11, 12],
    },
    "tn_nilgiris_emit": {
        "name": "Tamil Nadu Nilgiris-Coimbatore EMIT L2A Ghats Corridor (285-Band)",
        "bbox": [76.45, 10.90, 77.25, 11.55],
        "agro_zone": "Western Ghats & Kongu Uplands (Nilgiri Tea-Shola & Dryland)",
        "primary_diagnostic": "Montane Tea-Shola Forest & Rain-Shadow Dryland Contrast (60m GSD)",
        "preferred_months": [1, 2, 3, 12],
    },
    "mp_satpura_emit": {
        "name": "Madhya Pradesh Satpura-Kanha EMIT L2A Forest Corridor (285-Band)",
        "bbox": [79.85, 21.85, 80.75, 22.55],
        "agro_zone": "Central Plateau & Hills (Satpura Teak-Sal Deciduous Belt)",
        "primary_diagnostic": "Tropical Deciduous Teak-Sal Canopy & Basaltic Soils (60m GSD)",
        "preferred_months": [1, 2, 3, 11, 12],
    },
    "sikkim_teesta_emit": {
        "name": "Sikkim Teesta Himalayas EMIT L2A Alpine Corridor (285-Band)",
        "bbox": [88.15, 27.20, 88.95, 27.95],
        "agro_zone": "Eastern Himalayas (Sikkim Montane & Glacial Basin)",
        "primary_diagnostic": "High-Altitude Glacial Lithology, Snow & Montane Forest (60m GSD)",
        "preferred_months": [1, 2, 3, 10, 11, 12],
    },
    "odisha_mahanadi_emit": {
        "name": "Odisha Mahanadi Delta (Cuttack) EMIT L2A Paddy Corridor (285-Band)",
        "bbox": [85.65, 20.15, 86.50, 20.80],
        "agro_zone": "East Coast Plains (Mahanadi Alluvial Paddy Delta)",
        "primary_diagnostic": "Deltaic Irrigated Rice, River Sediment & Coastal Moisture (60m GSD)",
        "preferred_months": [1, 2, 3, 11, 12],
    },
    "mh_pune_emit": {
        "name": "Maharashtra Pune-Bhima EMIT L2A Deccan Corridor (285-Band)",
        "bbox": [73.60, 18.25, 74.45, 18.90],
        "agro_zone": "Western Plateau & Hills (Bhima Basin Sugarcane-Horticulture)",
        "primary_diagnostic": "Deccan Trap Basalt, Sugarcane Canopy & Reservoir Water (60m GSD)",
        "preferred_months": [1, 2, 3, 11, 12],
    },
    "andaman_nicobar_emit": {
        "name": "Andaman & Nicobar Islands EMIT L2A Island Corridor (285-Band)",
        "bbox": [92.50, 11.45, 93.15, 12.60],
        "agro_zone": "Islands Region (Andaman Tropical Rainforest & Coral Coast)",
        "primary_diagnostic": "Tropical Island Rainforest Canopy & Shallow Coastal Reefs (60m GSD)",
        "preferred_months": [1, 2, 3, 4, 12],
    },
}


def search_emit_granules(
    bbox: List[float],
    max_results: int = 10,
    timeout: int = 30,
    preferred_months: Optional[List[int]] = None,
    max_cloud_cover: float = 35.0,
) -> List[Dict[str, object]]:
    """Query NASA CMR for EMIT L2A reflectance (.nc) granules, prioritizing clear-sky & phenology match."""
    params = {
        "collection_concept_id": EMIT_L2A_RFL_CONCEPT_ID,
        "bounding_box": ",".join(str(x) for x in bbox),
        "page_size": max(40, max_results),
        "sort_key": "-start_date",
    }
    resp = requests.get(CMR_GRANULES_URL, params=params, timeout=timeout)
    resp.raise_for_status()
    entries = resp.json().get("feed", {}).get("entry", [])
    results = []
    for e in entries:
        rfl_url = None
        for link in e.get("links", []):
            href = link.get("href", "")
            if href.startswith("https://") and "EMIT_L2A_RFL_" in href and href.endswith(".nc"):
                rfl_url = href
                break
        if rfl_url:
            cloud_raw = e.get("cloud_cover")
            try:
                cloud_pct = float(cloud_raw) if cloud_raw is not None else 50.0
            except (TypeError, ValueError):
                cloud_pct = 50.0
            ts = str(e.get("time_start", ""))
            month = 0
            if len(ts) >= 7 and ts[5:7].isdigit():
                month = int(ts[5:7])
            results.append({
                "id": e.get("title", e.get("id")),
                "time_start": ts,
                "rfl_url": rfl_url,
                "granule_size_mb": float(e.get("granule_size", 0.0)),
                "cloud_cover": cloud_pct,
                "month": month,
            })

    pref_set = set(preferred_months or [])

    def _rank(item: Dict[str, object]) -> Tuple[int, int, float, str]:
        cc = float(item.get("cloud_cover", 50.0))
        clear_tier = 0 if cc <= max_cloud_cover else 1
        phen_tier = 0 if (not pref_set or int(item.get("month", 0)) in pref_set) else 1
        # Prioritize clear sky, then preferred crop month, then lowest cloud, then newest date
        return (clear_tier, phen_tier, cc, "")

    results.sort(key=_rank)
    return results[:max_results]


def download_emit_granule(url: str, dest_path: Path, timeout: int = 60) -> Path:
    """Resumable download for EMIT NetCDF4 granule using shared EarthdataSession."""
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    if dest_path.exists() and dest_path.stat().st_size > 1_000_000:
        return dest_path
    sess = resolve_earthdata_session()
    download_file_resumable(sess, url, str(dest_path), expected_sha256=None)
    return dest_path


def _fit_geo_transform_from_grid(lats: np.ndarray, lons: np.ndarray) -> Tuple[List[float], List[List[float]], List[float]]:
    """
    Fits a 2D pixel-corner affine transform [lon0, dlon_dc, dlon_dr, lat0, dlat_dc, dlat_dr]
    and computes outer corners_lonlat + bbox from EMIT 2D lat/lon grids.
    """
    h, w = lats.shape
    step_r = max(1, h // 32)
    step_c = max(1, w // 32)
    rr, cc = np.meshgrid(np.arange(0, h, step_r), np.arange(0, w, step_c), indexing="ij")
    sub_lat = lats[::step_r, ::step_c]
    sub_lon = lons[::step_r, ::step_c]
    good = np.isfinite(sub_lat) & np.isfinite(sub_lon)
    if np.sum(good) < 4:
        return [75.0, 0.0005, 0.0, 22.5, 0.0, -0.0005], [[75.0, 22.5], [75.1, 22.5], [75.1, 22.4], [75.0, 22.4]], [75.0, 22.4, 75.1, 22.5]

    # Pixel centers sit at (col + 0.5, row + 0.5)
    a_mat = np.column_stack([
        np.ones(int(np.sum(good)), dtype=np.float64),
        cc[good].astype(np.float64) + 0.5,
        rr[good].astype(np.float64) + 0.5,
    ])
    lon_coef, *_ = np.linalg.lstsq(a_mat, sub_lon[good].astype(np.float64), rcond=None)
    lat_coef, *_ = np.linalg.lstsq(a_mat, sub_lat[good].astype(np.float64), rcond=None)
    geo_transform = [
        float(lon_coef[0]),
        float(lon_coef[1]),
        float(lon_coef[2]),
        float(lat_coef[0]),
        float(lat_coef[1]),
        float(lat_coef[2]),
    ]

    def _corner(c_val: float, r_val: float) -> List[float]:
        lon_v = geo_transform[0] + geo_transform[1] * c_val + geo_transform[2] * r_val
        lat_v = geo_transform[3] + geo_transform[4] * c_val + geo_transform[5] * r_val
        return [round(float(lon_v), 6), round(float(lat_v), 6)]

    corners_lonlat = [
        _corner(0.0, 0.0),
        _corner(float(w), 0.0),
        _corner(float(w), float(h)),
        _corner(0.0, float(h)),
    ]
    lons_c = [pt[0] for pt in corners_lonlat]
    lats_c = [pt[1] for pt in corners_lonlat]
    bbox = [min(lons_c), min(lats_c), max(lons_c), max(lats_c)]
    return geo_transform, corners_lonlat, bbox


def crop_emit_nc_to_bip_u16(
    nc_path: Path,
    out_dir: Path,
    zone_id: str,
    agro_zone: str,
    crop_size: int = 512,
    time_start: str = "",
    zone_name: Optional[str] = None,
    primary_diagnostic: Optional[str] = None,
) -> Path:
    """
    Read EMIT L2A NetCDF4 reflectance cube, select highest-validity window,
    mask AAM/nodata (-9999), quantize to uint16 [0, 10000], and write cube.bip.u16 + cube.meta.json.
    """
    try:
        import netCDF4 as nc
    except ImportError as exc:
        raise RuntimeError("netCDF4 is required to read EMIT .nc granules.") from exc

    out_dir.mkdir(parents=True, exist_ok=True)
    with nc.Dataset(str(nc_path), "r") as ds:
        refl_var = ds.variables["reflectance"]
        rows, cols, bands = refl_var.shape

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

        valid_bands = good_wl & get_valid_band_mask(wls)
        valid_band_indices = [int(i) for i in np.where(valid_bands)[0].tolist()]
        probe_band = valid_band_indices[len(valid_band_indices) // 2] if valid_band_indices else bands // 2
        probe = np.asarray(refl_var[:, :, probe_band], dtype=np.float32)
        valid_mask_2d = np.isfinite(probe) & (probe > -0.05) & (probe <= 1.2)

        ch = min(crop_size, rows)
        cw = min(crop_size, cols)
        # Integral image scan to locate densest valid crop window
        integ = np.pad(valid_mask_2d.astype(np.int64), ((1, 0), (1, 0)), mode="constant")
        integ = integ.cumsum(axis=0).cumsum(axis=1)
        scores = integ[ch:, cw:] - integ[:-ch, cw:] - integ[ch:, :-cw] + integ[:-ch, :-cw]
        best_r, best_c = np.unravel_index(np.argmax(scores), scores.shape)
        r0, r1 = int(best_r), int(best_r + ch)
        c0, c1 = int(best_c), int(best_c + cw)

        sub = np.asarray(refl_var[r0:r1, c0:c1, :], dtype=np.float32)
        # EMIT fill value is typically -9999.0
        bad_px = (~np.isfinite(sub)) | (sub < -0.5)
        any_bad = bad_px.any(axis=-1)
        sub_clamped = np.clip(np.nan_to_num(sub, nan=0.0), 0.0, 1.0)
        u16 = np.round(sub_clamped * 10000.0).astype("<u2")
        u16[:, :, ~valid_bands] = 65535
        u16[any_bad, :] = 65535

        # Extract georeferenced affine, corners_lonlat, bbox, and valid center pixel
        center_lat, center_lon = 22.5, 75.0
        geo_transform = [75.0, 0.0005, 0.0, 22.5, 0.0, -0.0005]
        corners_lonlat = [[75.0, 22.5], [75.1, 22.5], [75.1, 22.4], [75.0, 22.4]]
        bbox = [75.0, 22.4, 75.1, 22.5]
        if "location" in ds.groups:
            loc = ds.groups["location"]
            if "lat" in loc.variables and "lon" in loc.variables:
                lats = np.asarray(loc.variables["lat"][r0:r1, c0:c1], dtype=np.float64)
                lons = np.asarray(loc.variables["lon"][r0:r1, c0:c1], dtype=np.float64)
                geo_transform, corners_lonlat, bbox = _fit_geo_transform_from_grid(lats, lons)
                valid_rc = np.argwhere(~any_bad & np.isfinite(lats) & np.isfinite(lons))
                if len(valid_rc) > 0:
                    mid_r, mid_c = ch / 2.0, cw / 2.0
                    d2 = (valid_rc[:, 0] - mid_r) ** 2 + (valid_rc[:, 1] - mid_c) ** 2
                    best_rc = valid_rc[int(np.argmin(d2))]
                    center_lat = float(lats[best_rc[0], best_rc[1]])
                    center_lon = float(lons[best_rc[0], best_rc[1]])
                else:
                    center_lat = float(np.nanmedian(lats))
                    center_lon = float(np.nanmedian(lons))

    cube_path = out_dir / "cube.bip.u16"
    u16.tofile(str(cube_path))

    season_id, doy_norm = _infer_phenology_from_iso_date(time_start)
    meta = {
        "id": zone_id,
        "zone_id": zone_id,
        "name": zone_name or zone_id,
        "sensor": "NASA EMIT",
        "platform": "ISS",
        "gsd_m": 60.0,
        "fwhm_nm": 7.4,
        "agro_zone": agro_zone,
        "primary_diagnostic": primary_diagnostic or "Wide-Swath Surface Reflectance Spectroscopy (60m GSD)",
        "time_start": time_start,
        "season_id": season_id,
        "doy_norm": doy_norm,
        "rows": ch,
        "cols": cw,
        "total_bands": int(bands),
        "valid_pixels": int((~any_bad).sum()),
        "crop_window": [r0, r1, c0, c1],
        "scale_factor": 10000.0,
        "nodata_uint16": 65535,
        "dtype": "uint16_le_bip",
        "center": [round(center_lon, 6), round(center_lat, 6)],
        "center_latlon": [center_lat, center_lon],
        "bbox": bbox,
        "corners_lonlat": corners_lonlat,
        "geo_transform": geo_transform,
        "wavelengths": [round(float(w), 2) for w in wls],
        "valid_band_indices": valid_band_indices,
        "valid_band_mask": [bool(v) for v in valid_bands],
        "source_nc": nc_path.name,
    }
    meta_path = out_dir / "cube.meta.json"
    meta_path.write_text(json.dumps(meta, indent=2), encoding="utf-8")
    logger.info("Staged EMIT crop %s -> %s (%dx%dx%d)", zone_id, cube_path, ch, cw, bands)
    return meta_path


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    parser = argparse.ArgumentParser(description="Search/download/crop NASA EMIT L2A granules for Path B.")
    parser.add_argument("--zones", nargs="*", default=["gujarat_anand_emit", "punjab_ludhiana_emit"])
    parser.add_argument("--raw-dir", default="data/raw/emit_india")
    parser.add_argument("--out-dir", default="data/processed/emit_cubes")
    parser.add_argument("--crop-size", type=int, default=512)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    for zone in args.zones:
        if zone not in INDIA_EMIT_ZONES:
            logger.warning("Unknown EMIT zone: %s", zone)
            continue
        cfg = INDIA_EMIT_ZONES[zone]
        granules = search_emit_granules(
            cfg["bbox"],
            max_results=5,
            preferred_months=cfg.get("preferred_months"),
        )
        if not granules:
            logger.warning("No EMIT L2A granules found for %s", zone)
            continue
        chosen = granules[0]
        logger.info(
            "[%s] Found %d EMIT granules; top=%s (cloud=%.0f%%, %.1f MB, %s)",
            zone,
            len(granules),
            chosen["id"],
            chosen.get("cloud_cover", -1),
            chosen["granule_size_mb"],
            chosen["time_start"],
        )
        if args.dry_run:
            continue
        nc_path = Path(args.raw_dir) / zone / f"{chosen['id']}.nc"
        download_emit_granule(chosen["rfl_url"], nc_path)
        crop_emit_nc_to_bip_u16(
            nc_path=nc_path,
            out_dir=Path(args.out_dir) / zone,
            zone_id=zone,
            agro_zone=str(cfg["agro_zone"]),
            crop_size=args.crop_size,
            time_start=str(chosen["time_start"]),
            zone_name=str(cfg.get("name", zone)),
            primary_diagnostic=str(cfg.get("primary_diagnostic", "")),
        )


if __name__ == "__main__":
    main()
