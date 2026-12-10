"""Role 2: Spectroscopy Engine Creator — Streamlined 3-Page 2-Minute Presentation Pack."""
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


def get_role2_spec() -> RoleGuideSpec:
    theme = THEMES[2]
    return RoleGuideSpec(
        role_num=2,
        filename="Role2_Spectroscopy_Engine_and_Validation.pdf",
        role_badge="Role 2 · Spectroscopy & Validation Lead",
        title="Spectroscopy Engine Creator",
        subtitle="Physics-Based Crop & Soil Diagnostics plus Honest Audits of Where Classical & Western AI Tools Fail",
        elevator_pitch=(
            "I built BharatSpectral's physics-based spectroscopy engine—delivering 7 plant and soil indices, "
            "absorption-dip analysis, sub-pixel material unmixing, and spectral matching with verified parity "
            "between Python and the live web edge—and quantified exactly where classical GIS and Western-trained AI break down."
        ),
        scope_tags=[
            "7 Plant & Soil Indices",
            "Absorption Depth Analysis",
            "Sub-Pixel Unmixing + Shade",
            "Indian Reference Signatures",
            "Python ↔ Web Parity",
            "Failure & Transfer Audits",
        ],
        headline_stats=[
            CheatStat("7", "Narrowband Plant, Water & Residue Indices"),
            CheatStat("57 / 57", "Automated Cross-Platform Verification Tests"),
            CheatStat("~1.7 ms", "Analysis Time Per Clicked Pixel"),
            CheatStat("−22% to −37%", "Accuracy Drop of Western AI on Indian Farms"),
        ],
        primer_intro=(
            "Every number shown on BharatSpectral comes from light-physics—not black-box guesses. "
            "Here are the four core ideas in plain English."
        ),
        primer_cards=[
            PrimerCard(
                term="Chemical Absorption Dips",
                tag="Light Physics",
                plain_english=(
                    "Different materials absorb sunlight at exact wavelengths: leaf chlorophyll dips near "
                    "680 nm, leaf water near 970 nm, dry crop straw near 2100 nm, and clay minerals near 2200 nm."
                ),
                in_project=(
                    "Our engine measures how deep each dip is after removing overall brightness slope, so dark "
                    "shadows don't disguise real plant or soil chemistry."
                ),
            ),
            PrimerCard(
                term="Narrowband Indices vs. Standard NDVI",
                tag="Agronomy",
                plain_english=(
                    "Standard broadband NDVI saturates when crops grow thick and cannot distinguish dry straw "
                    "from bare soil. Narrowband indices zoom into the sharp Red-Edge (700–750 nm) and infrared troughs."
                ),
                in_project=(
                    "We compute 7 targeted indices per pixel covering canopy nitrogen, light stress, water "
                    "content, and stubble/tillage residue."
                ),
            ),
            PrimerCard(
                term="Sub-Pixel Unmixing with Shade",
                tag="Mixed Farms",
                plain_english=(
                    "A single 4.8 m or 60 m pixel on a small Indian farm often mixes crop leaves, exposed soil, "
                    "dry straw, and canopy shadow together."
                ),
                in_project=(
                    "We estimate the exact percentage share of each material (always summing to 100%) and include "
                    "a shade component so shadows are not mistaken for standing water."
                ),
            ),
            PrimerCard(
                term="Cross-Region AI Collapse",
                tag="Why Audits Matter",
                plain_english=(
                    "AI models trained on large, uniform American farms memorize field shapes and single-crop "
                    "patterns that do not exist on tiny, fragmented Indian smallholdings."
                ),
                in_project=(
                    "Testing Western-trained models zero-shot on Indian farm conditions revealed 22% to 37% "
                    "accuracy drops—proving why transparent physics is essential first."
                ),
            ),
        ],
        architecture_svg=render_pipeline_svg(2, theme),
        architecture_caption=(
            "Role 2 converts clean pixel spectra from Role 1 into verified crop, soil, and water diagnostics for Roles 3 and 4."
        ),
        upstream_title="What Comes In (From Role 1 & Libraries)",
        upstream_items=[
            "<strong>Cleaned Pixel Spectra:</strong> 425-band (AVIRIS-NG) or 285-band (EMIT) reflectance curves with noisy water-vapor bands masked out.",
            "<strong>Indian Reference Library:</strong> 5 real reference signatures extracted from Indian sites (healthy & stressed crops, black cotton soil, dry straw, wetland water).",
            "<strong>Benchmark Dataset (Audit Only):</strong> Indian Pines (USA) used strictly to measure how Western-trained models fail when transferred to India.",
        ],
        downstream_title="What You Deliver (To Roles 3 & 4)",
        downstream_items=[
            "<strong>Live Web-Edge Engine:</strong> Runs the exact same physics math in the web backend as our Python research engine (~1.7 ms per pixel).",
            "<strong>Complete Pixel Diagnostics:</strong> 7 indices, absorption dip depths, sub-pixel percentage mix, and top-3 material matches.",
            "<strong>Verified Audit Evidence:</strong> Hard numbers showing both where linear physics excels and where non-linear AI will be needed in BTP-2.",
        ],
        presentation_beats=[
            SlideBeat(
                "Slide 1",
                "0:00 – 0:30",
                "Why Start with Physics Instead of Black-Box AI",
                [
                    "Deep AI models need huge labeled Indian field datasets—which barely exist today.",
                    "Our deterministic spectroscopy engine needs <strong>zero training</strong> and works immediately across both 425-band and 285-band sensors.",
                    "Gives farmers and researchers transparent, physically explainable numbers from day one.",
                ],
            ),
            SlideBeat(
                "Slide 2",
                "0:30 – 1:00",
                "What We Measure in Every Clicked Pixel",
                [
                    "Computes <strong>7 narrowband indices</strong> tracking chlorophyll, light stress, leaf water, and dry straw.",
                    "Measures true <strong>absorption dip depths</strong> (chlorophyll, water, straw cellulose, clay) after leveling brightness.",
                    "Splits mixed pixels into exact percentages of crop, soil, straw, water, and shadow.",
                ],
            ),
            SlideBeat(
                "Slide 3",
                "1:00 – 1:30",
                "Speed, Reliability & Real Indian Anchors",
                [
                    "Engine runs in <strong>~1.7 milliseconds per pixel</strong> with exact math parity across Python and the web backend (<strong>57/57 tests passing</strong>).",
                    "Matches pixels against real Indian reference signatures from Gujarat, Punjab, Maharashtra, and Andhra Pradesh.",
                    "Safely backfills missing local materials so single-crop scenes never produce nonsense splits.",
                ],
            ),
            SlideBeat(
                "Slide 4",
                "1:30 – 2:00",
                "Honest Failure & Transfer Audits (Setting Up BTP-2)",
                [
                    "We stress-tested our own tools: angle matching breaks under shadow changes (<strong>36.4% error</strong>), and linear unmixing error spikes on intercropped field edges.",
                    "Western-trained AI models (Indian Pines, USA) collapse by <strong>22% to 37%</strong> when moved zero-shot onto Indian smallholdings.",
                    "Proves both why our physics engine is a trustworthy baseline and why an India-specific foundation model is our next step.",
                ],
            ),
        ],
        handoff_line=(
            "\"Now that every pixel can be analyzed with verified physics in ~1.7 milliseconds, Role 3 will show how "
            "we deliver these diagnostics and live map tiles straight to any browser with zero server cost.\""
        ),
        qa_items=[
            QAItem(
                "Physics",
                "Why include 'shade' as a material when splitting a pixel into percentages?",
                "Tall crops cast shadows onto soil and lower leaves. Without a shade category, the solver tries to match dark shadowed pixels using the darkest material available—water—falsely reporting flooded fields on dry land.",
            ),
            QAItem(
                "Agronomy",
                "Why compute Red-Edge indices instead of sticking to standard NDVI?",
                "Standard NDVI saturates once crops grow dense and cannot separate dry straw from bare soil. Red-Edge and infrared narrowband indices stay sensitive even in dense canopies and clearly detect crop residue.",
            ),
            QAItem(
                "Audit Insight",
                "Why did deep neural networks drop even MORE than simple models in the Western-to-India transfer test?",
                "Deep spatial CNNs memorize the large, uniform rectangular field layouts of US farms. When tested on tiny, irregular Indian multi-crop plots, those memorized spatial patterns hurt accuracy worse than simple pixel-by-pixel models.",
                trap_warning="Make clear which results are from our local controlled experiments vs. literature-grounded projections if asked about specific foundation models.",
            ),
            QAItem(
                "Reliability",
                "How do you know the live web version gives the exact same numbers as your Python research code?",
                "Both versions share the same physical rules, water-vapor masks, and edge-case guards, and are continuously verified against each other by <strong>57 automated tests</strong>.",
            ),
            QAItem(
                "Future Direction",
                "If linear unmixing struggles on intercropped boundaries, why still use it in BTP-1?",
                "On pure and moderately mixed plots it is fast, exact, and transparent. By measuring the exact boundary error jump (0.004 to 0.278), we established a clear quantitative target for non-linear AI in BTP-2.",
            ),
        ],
        closing_summary=(
            "Role 2 delivers a fast (~1.7 ms/px), 57-test-verified physical spectroscopy engine running identically in "
            "Python and on the live web, paired with honest failure audits proving why India needs physics-anchored models."
        ),
    )
