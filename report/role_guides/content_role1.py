"""Role 1: Data Acquirer & Preprocessor — Streamlined 3-Page 2-Minute Presentation Pack."""
from __future__ import annotations

from template import (
    CheatStat,
    PrimerCard,
    QAItem,
    RoleGuideSpec,
    SlideBeat,
    THEMES,
    render_pipeline_svg,
)


def get_role1_spec() -> RoleGuideSpec:
    theme = THEMES[1]
    return RoleGuideSpec(
        role_num=1,
        filename="Role1_Data_Acquisition_and_Preprocessing.pdf",
        role_badge="Role 1 · Data Pipeline Lead",
        title="Data Acquirer & Preprocessor",
        subtitle="Turning Raw NASA Hyperspectral Flightlines into Fast, Cloud-Ready Indian Crop & Soil Maps",
        elevator_pitch=(
            "I built the automated pipeline that collects real Indian hyperspectral imagery from NASA archives, "
            "cleans and compresses 42+ GB of raw data into lightweight cloud-ready cubes and map tiles, "
            "and hosts all 36 pan-India corridors inside a free, zero-egress cloud budget."
        ),
        scope_tags=[
            "36 Pan-India Corridors",
            "AVIRIS-NG (425 Bands, 4.8 m)",
            "NASA EMIT (285 Bands, 60 m)",
            "Atmospheric & Noise Cleaning",
            "15.4× Size Compression",
            "Free-Tier Cloud Hosting",
        ],
        headline_stats=[
            CheatStat("36", "Pan-India Corridors (4 Airborne + 32 Orbital)"),
            CheatStat("15.4×", "Airborne Size Reduction (42.35 GB → 2.74 GB)"),
            CheatStat("~9.2 GB", "Full Archive Size (< 10 GB Free Cloud Tier)"),
            CheatStat("850 B", "Single-Pixel Spectrum Read Size"),
        ],
        primer_intro=(
            "Four simple ideas explain why raw satellite/aircraft imagery needs special preparation before a web map can use it."
        ),
        primer_cards=[
            PrimerCard(
                term="Hyperspectral Data Cube",
                tag="Core Concept",
                plain_english=(
                    "A regular camera captures 3 colors (Red, Green, Blue). A hyperspectral sensor captures "
                    "hundreds of narrow color slices from visible light into shortwave infrared, giving every "
                    "ground pixel a continuous chemical fingerprint."
                ),
                in_project=(
                    "We combine ultra-sharp airborne AVIRIS-NG data (425 bands, 4.8 m pixels) with wide-area "
                    "NASA EMIT spaceborne data (285 bands, 60 m pixels) across India."
                ),
            ),
            PrimerCard(
                term="Surface Reflectance & Water-Vapor Cleaning",
                tag="Data Quality",
                plain_english=(
                    "Raw sunlight measurements are distorted by air moisture. Atmospheric water vapor blocks "
                    "nearly all light around 1350–1450 nm and 1800–1950 nm, creating wild noise spikes."
                ),
                in_project=(
                    "We ingest calibrated ground reflectance data, clamp invalid values, and flag noisy "
                    "water-vapor bands so downstream crop and soil math stays clean."
                ),
            ),
            PrimerCard(
                term="Dual Cloud Packaging (Spectra + Map Tiles)",
                tag="Fast Delivery",
                plain_english=(
                    "Users interact with a web map in two ways: panning across thousands of pixels in color, "
                    "or clicking one farm plot to inspect all 425 bands at once."
                ),
                in_project=(
                    "We store pixel-ordered cubes for instant single-click spectra (~850 bytes) alongside "
                    "pre-tiled color & health map layers so nothing ever lags."
                ),
            ),
            PrimerCard(
                term="Smart Quantization & Cropping",
                tag="Cost Control",
                plain_english=(
                    "Raw scientific cubes store oversized decimal numbers that make just 4 airborne scenes "
                    "weigh over 42 GB—far too big for free web hosting."
                ),
                in_project=(
                    "Trimming empty edges and scaling reflectance into compact 16-bit integers cuts storage "
                    "by 15.4× with zero meaningful loss in scientific precision."
                ),
            ),
        ],
        architecture_svg=render_pipeline_svg(1, theme),
        architecture_caption=(
            "Role 1 is the entry point of BharatSpectral: turning raw NASA archives into clean, fast cloud data for Roles 2 and 3."
        ),
        upstream_title="What Comes In (Raw Archives)",
        upstream_items=[
            "<strong>4 Airborne AVIRIS-NG Scenes:</strong> Ultra-detailed Indian farm corridors (Anand, Ludhiana, Wardha, Godavari) weighing 42.35 GB raw.",
            "<strong>32 Spaceborne NASA EMIT Scenes:</strong> Cloud-filtered orbital snapshots spanning India's diverse agro-climatic zones (including NCR, Thar, Ladakh, Sundarbans, Kerala).",
            "<strong>Indian Boundary Maps:</strong> National and state outlines used to organize corridors across 24+ States and Union Territories.",
        ],
        downstream_title="What You Deliver (To Roles 2 & 3)",
        downstream_items=[
            "<strong>Clean Pixel Cubes:</strong> Compact, georeferenced reflectance cubes ready for instant single-pixel reads.",
            "<strong>4 Ready-to-Stream Map Layers:</strong> True Color, Color Infrared, Red-Edge Crop Health, and Crop Residue views per corridor.",
            "<strong>Corridor Catalog & Pure Signatures:</strong> A live pan-India map directory plus baseline material signatures extracted from each scene.",
        ],
        presentation_beats=[
            SlideBeat(
                "Slide 1",
                "0:00 – 0:30",
                "The Data Challenge Across India",
                [
                    "Indian farms are small and diverse—regular 3-band satellite photos miss subtle crop stress and soil chemistry.",
                    "We combine <strong>4 high-res airborne AVIRIS-NG corridors</strong> (4.8 m, 425 bands) with <strong>32 spaceborne EMIT corridors</strong> (60 m, 285 bands).",
                    "Covers 36 corridors across major Indian agro-climatic regions.",
                ],
            ),
            SlideBeat(
                "Slide 2",
                "0:30 – 1:00",
                "Why Raw Data Cannot Go Straight to the Web",
                [
                    "Just 4 raw airborne scenes total <strong>42.35 GB</strong>—impossible to load in a browser or free server.",
                    "Atmospheric water vapor creates severe noise spikes in infrared bands.",
                    "Our automated pipeline verifies downloads, masks noisy bands, and aligns coordinates cleanly.",
                ],
            ),
            SlideBeat(
                "Slide 3",
                "1:00 – 1:30",
                "Dual-Format Packaging for Speed & Cost",
                [
                    "<strong>15.4× compression</strong> shrinks the 4 airborne scenes from 42.35 GB down to <strong>2.74 GB</strong> without hurting accuracy.",
                    "We split outputs into two complementary formats: fast pixel slices for spectrum clicks, and tiled map layers for smooth zooming.",
                    "Builds 4 visual modes per corridor: True Color, Color Infrared, Crop Health, and Straw/Residue.",
                ],
            ),
            SlideBeat(
                "Slide 4",
                "1:30 – 2:00",
                "Free-Tier Cloud Budget & Handoff",
                [
                    "All 36 pan-India corridors fit inside <strong>~9.2 GB</strong>—staying under our <strong>10 GB free, zero-egress cloud tier</strong>.",
                    "Automated checks verify alignment, clean bands, and cloud upload integrity end to end.",
                    "Ready for Role 2 to extract physical crop and soil diagnostics from every pixel.",
                ],
            ),
        ],
        handoff_line=(
            "\"Once these clean, compressed cubes and map layers sit in cloud storage, Role 2 turns each raw pixel "
            "into physical crop health, soil, and residue measurements.\""
        ),
        qa_items=[
            QAItem(
                "Sensor Choice",
                "Why use both AVIRIS-NG and NASA EMIT instead of just one dataset?",
                "AVIRIS-NG gives ultra-sharp <strong>4.8 m detail</strong> ideal for tiny Indian smallholder plots, but only covers limited airborne strips. NASA EMIT adds repeatable <strong>pan-India coverage</strong> across 32 diverse zones at 60 m, proving our platform works seamlessly across different sensors and resolutions.",
            ),
            QAItem(
                "Storage Design",
                "Why store both pixel cubes and map tiles? Isn't that duplicate storage?",
                "They solve opposite jobs. Map panning needs small color tiles across wide areas, while clicking a farm plot needs all 425 bands at a single point. Keeping both lets a user pan smoothly and still read a full 425-band curve in a single ~850-byte fetch.",
            ),
            QAItem(
                "Accuracy",
                "Does compressing 42.35 GB down by 15.4× hurt scientific accuracy?",
                "No. Cropping empty margins removes wasted space, and storing reflectance at <strong>0.0001 precision</strong> (0.01%) is ten times finer than the sensor's own measurement noise—so plant and soil absorption features stay intact.",
            ),
            QAItem(
                "Cost & Cloud",
                "How can you host 36 hyperspectral corridors without paying cloud server bills?",
                "By keeping the full 36-corridor archive around <strong>9.2 GB</strong> inside Cloudflare R2's 10 GB free tier, which charges <strong>$0 for data egress</strong> even when many users browse maps and click pixels.",
            ),
            QAItem(
                "Scope & Honesty",
                "Is Indian Pines part of your 36 corridors, and do you have ground soil-lab measurements for all 36 sites?",
                "No to both. <strong>Indian Pines (1992) is in Indiana, USA</strong>—Role 2 uses it strictly as an external benchmark to test cross-region model failure. Our 36 Indian corridors are single-date clear-sky snapshots without synchronous field lab assays.",
                trap_warning="Never call Indian Pines an Indian site, and never claim field-validated crop yields in BTP-1.",
            ),
        ],
        closing_summary=(
            "Role 1 turns 42+ GB of raw airborne data and 32 orbital NASA EMIT scenes into a clean, dual-format, "
            "36-corridor pan-India archive (~9.2 GB) that runs completely inside a free, zero-egress cloud budget."
        ),
    )
