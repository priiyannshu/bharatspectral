"""Role 3: Platform Developer I — Core WebGIS & Edge API — Streamlined 3-Page 2-Minute Presentation Pack."""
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


def get_role3_spec() -> RoleGuideSpec:
    theme = THEMES[3]
    return RoleGuideSpec(
        role_num=3,
        filename="Role3_Core_WebGIS_and_Edge_API.pdf",
        role_badge="Role 3 · Core WebGIS & Edge API",
        title="Platform Developer I: Core WebGIS & Edge API",
        subtitle="Zero-Server Serverless Delivery & Interactive Map Workstation for Pan-India Hyperspectral Exploration",
        elevator_pitch=(
            "I built BharatSpectral's live web platform and serverless edge backend: a tiny 27 KiB cloud edge engine "
            "that fetches single-pixel spectra and streams map tiles on demand at zero hosting cost, paired with a "
            "smooth 60 fps interactive map and 425-band curve inspector."
        ),
        scope_tags=[
            "Zero-Server Cloud Edge",
            "On-Demand Pixel & Tile Reads",
            "4 Interactive Map Modes",
            "60 fps WebGIS Workstation",
            "425-Band Curve Plotter",
            "3-Tab Pixel Inspector",
        ],
        headline_stats=[
            CheatStat("$0", "Monthly Server Cost (Fully Serverless Edge)"),
            CheatStat("27 KiB", "Tiny Compressed Backend Engine Size"),
            CheatStat("4", "Instant Map Views (RGB, Infrared, Health, Residue)"),
            CheatStat("60 fps", "Smooth Map Panning & Linked Spectrum Plotter"),
        ],
        primer_intro=(
            "Normally, serving hyperspectral maps online requires expensive 24/7 cloud servers. "
            "Four design choices let us run everything fast and free."
        ),
        primer_cards=[
            PrimerCard(
                term="Serverless Edge Computing",
                tag="Zero Servers",
                plain_english=(
                    "Instead of renting a heavy 24/7 virtual machine that sits idle most of the day, serverless "
                    "edge functions wake up in milliseconds near the user and run only during a request."
                ),
                in_project=(
                    "Our entire edge backend shrinks to ~27 KiB compressed and connects straight to our cloud "
                    "storage bucket for instant, zero-cost global delivery."
                ),
            ),
            PrimerCard(
                term="Byte-Range Pixel Slicing",
                tag="Instant Clicks",
                plain_english=(
                    "Instead of downloading a 500 MB image file just to inspect one farm plot, byte-range "
                    "requests ask storage for only the exact few hundred bytes belonging to that spot."
                ),
                in_project=(
                    "Clicking any pixel on the map fetches just ~850 bytes (or ~570 bytes for EMIT) and returns "
                    "its complete spectral diagnostics immediately."
                ),
            ),
            PrimerCard(
                term="On-Demand Map Tile Streaming",
                tag="Smooth Zooming",
                plain_english=(
                    "Web maps divide imagery into a grid of small 256×256 tiles across zoom levels so the browser "
                    "only loads the piece of India currently on screen."
                ),
                in_project=(
                    "Our edge engine decodes compressed map tiles directly from cloud storage and caches them "
                    "in browsers and edge nodes, with automatic fallback images if needed."
                ),
            ),
            PrimerCard(
                term="Linked Map & Curve Workstation",
                tag="Clean UX",
                plain_english=(
                    "Scientific tools often clutter the screen with overlapping popups that hide the satellite "
                    "imagery underneath."
                ),
                in_project=(
                    "A docked 3-tab inspection card (Spectrum, Mix, Indices) connects via a smooth leader line "
                    "to the clicked ground spot while keeping the map swath completely clear."
                ),
            ),
        ],
        architecture_svg=render_pipeline_svg(3, theme),
        architecture_caption=(
            "Role 3 connects cloud storage (Role 1) and physics math (Role 2) into a fast, live browser WebGIS for users and Role 4."
        ),
        upstream_title="What Comes In (From Roles 1 & 2)",
        upstream_items=[
            "<strong>Cloud Storage Archive (Role 1):</strong> Pixel cubes, map tile pyramids, fallback overlays, and pan-India corridor footprints.",
            "<strong>Spectroscopy Engine (Role 2):</strong> Imported directly inside the edge backend so every clicked pixel gets live indices, unmixing, and matching.",
            "<strong>India & State Boundaries:</strong> Clean national and state outlines displayed at the pan-India overview.",
        ],
        downstream_title="What You Deliver (To Users & Role 4)",
        downstream_items=[
            "<strong>Live Public WebGIS:</strong> Interactive map of all 36 Indian corridors with Dark/Satellite basemaps and 4 instant band views.",
            "<strong>3-Tab Pixel Telemetry:</strong> Full spectral curve plot (with water-vapor gaps), 100%-rounded material mix bars, and 7 index gauges.",
            "<strong>Clean Control Hooks for AI:</strong> Exposes map layers, active pixel telemetry, and chart highlights so Role 4's Copilot can drive the UI.",
        ],
        presentation_beats=[
            SlideBeat(
                "Slide 1",
                "0:00 – 0:30",
                "Eliminating Expensive GIS Servers",
                [
                    "Traditional hyperspectral portals need costly, always-on GIS servers just to slice pixels and serve map tiles.",
                    "BharatSpectral runs completely serverless at <strong>$0 hosting cost</strong> using a tiny <strong>27 KiB</strong> cloud edge backend.",
                    "Gives any student, researcher, or agency instant browser access with no software to install.",
                ],
            ),
            SlideBeat(
                "Slide 2",
                "0:30 – 1:00",
                "How One Click Stays Instant Regardless of File Size",
                [
                    "Clicking a farm plot reads only the exact <strong>~850 bytes</strong> for that pixel—constant speed whether a corridor is 100 MB or 10 GB.",
                    "Panning and zooming stream only the visible 256×256 map tiles, cached automatically at the network edge.",
                    "Smart boundary checks reject empty margins around rotated flight strips instead of showing fake zeros.",
                ],
            ),
            SlideBeat(
                "Slide 3",
                "1:00 – 1:30",
                "The Interactive WebGIS Workstation",
                [
                    "Opens on a pan-India overview showing all 36 corridors, searchable by state or sensor.",
                    "Users can switch cleanly across <strong>4 spectral views</strong>: True Color, Color Infrared, Red-Edge Crop Health, and Residue/Tillage.",
                    "A floating, unobstructed layout keeps the satellite swath front and center at 60 fps.",
                ],
            ),
            SlideBeat(
                "Slide 4",
                "1:30 – 2:00",
                "Inspecting the 425-Band Fingerprint & Handoff",
                [
                    "Clicking a field opens a linked 3-tab panel showing the <strong>Spectrum curve</strong>, <strong>Sub-pixel Mix</strong>, and <strong>7 Indices</strong>.",
                    "The high-resolution plotter overlays hull baselines, absorption dips, and Indian reference curves with clean gaps over noisy water bands.",
                    "Passes live pixel telemetry cleanly to Role 4's AI Copilot and report generator.",
                ],
            ),
        ],
        handoff_line=(
            "\"So anyone can now explore 36 Indian corridors and inspect 425-band curves in milliseconds—but raw "
            "wavelengths and indices are still hard for non-specialists to interpret. Role 4 turns these live numbers "
            "into bilingual voice guidance and instant PDF field reports.\""
        ),
        qa_items=[
            QAItem(
                "Architecture",
                "Why didn't you use standard GIS servers like GeoServer or a Python backend for map tiles?",
                "Dedicated GIS servers require always-on cloud machines with recurring monthly costs and slow cold starts. Building a lightweight edge tile and pixel reader lets us serve live maps globally at <strong>$0 hosting cost</strong>.",
            ),
            QAItem(
                "Scalability",
                "What happens if dozens of reviewers open the live website at the exact same time?",
                "Static web pages and map tiles are heavily cached across the global CDN, edge functions scale automatically per request, and our cloud storage bucket charges <strong>$0 for bandwidth egress</strong>.",
            ),
            QAItem(
                "Data Accuracy",
                "What happens if someone clicks the empty black corner outside a tilted airborne flight strip?",
                "Airborne paths are tilted rectangles, so their bounding box has empty corners. Our map checks the exact tilted boundary first and cleanly reports a <strong>nodata notice</strong> if a pixel has no imagery, never plotting fake zeros.",
            ),
            QAItem(
                "UI Clarity",
                "Why do the sub-pixel material bars always add up to exactly 100%?",
                "Naive rounding (like rounding 33.4%, 33.4%, 33.2% to 33%, 33%, 33%) leaves 99%, which confuses users. We distribute rounding remainders cleanly so displayed material shares always sum to <strong>100%</strong>.",
            ),
            QAItem(
                "Modularity",
                "Does the WebGIS still work if the AI Copilot is turned off or unavailable?",
                "Yes, 100%. Role 3's map, corridor search, 4 spectral views, and 3-tab pixel inspector run completely standalone; Role 4 simply plugs into clean UI hooks on top.",
                trap_warning="If asked deep questions about AI audio streaming or PDF internals, keep your answer high-level and defer details to Role 4.",
            ),
        ],
        closing_summary=(
            "Role 3 replaces heavy, costly GIS servers with a 27 KiB serverless edge engine and a 60 fps browser WebGIS "
            "that streams 36 Indian corridors and 425-band pixel curves at zero hosting cost."
        ),
    )
