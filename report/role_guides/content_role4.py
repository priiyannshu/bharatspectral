"""Role 4: Platform Developer II — AI Copilot & Reporting Layer — Streamlined 3-Page 2-Minute Presentation Pack."""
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


def get_role4_spec() -> RoleGuideSpec:
    theme = THEMES[4]
    return RoleGuideSpec(
        role_num=4,
        filename="Role4_AI_Copilot_and_Reporting.pdf",
        role_badge="Role 4 · AI Copilot & Reporting",
        title="Platform Developer II: AI Copilot & Reporting Layer",
        subtitle="Bilingual Voice & Chat Copilot, Automated Map Guidance & 1-Click Vector PDF Field Reports",
        elevator_pitch=(
            "I built BharatSpectral's human-accessible intelligence layer: a grounded English and Hinglish voice/chat "
            "Copilot that controls the 3D map and spectral plotter through 7 live tools, backed by a 3-tier reliability "
            "chain and 1-click downloadable PDF field reports."
        ),
        scope_tags=[
            "Voice & Chat Copilot",
            "English + Roman Hinglish",
            "7 Live Map & Plot Controls",
            "Zero-Hallucination Grounding",
            "3-Tier Reliable Fallback",
            "1-Click PDF Field Reports",
        ],
        headline_stats=[
            CheatStat("7", "Live Map, Layer & Inspection AI Controls"),
            CheatStat("2", "Languages: English & Clean Roman Hinglish"),
            CheatStat("3-Tier", "Automatic AI Fallback (Never Crashes Live)"),
            CheatStat("1-Click", "Instant Downloadable PDF Field Report"),
        ],
        primer_intro=(
            "Raw 425-band curves and indices are hard for farmers or field officers to read. "
            "Four ideas turn live numbers into clear, trustworthy advice."
        ),
        primer_cards=[
            PrimerCard(
                term="Grounded Tool-Calling AI",
                tag="Zero Guesswork",
                plain_english=(
                    "A plain chatbot invents numbers from memory. A grounded Copilot reads the exact live "
                    "measurements on screen and triggers real UI actions—flying the map, switching layers, or pointing at a wavelength."
                ),
                in_project=(
                    "Our Copilot uses 7 map and plotter tools and is locked to the active corridor so it never "
                    "cites stats from the wrong region."
                ),
            ),
            PrimerCard(
                term="Push-to-Talk Voice & Live Chat",
                tag="Hands-Free",
                plain_english=(
                    "Continuous always-on microphones interrupt users and waste bandwidth, while standard typing "
                    "slows down quick field exploration."
                ),
                in_project=(
                    "Users can hold Spacebar or the Mic button to speak naturally—with silent map updates so "
                    "clicking pixels never triggers unwanted chatter."
                ),
            ),
            PrimerCard(
                term="Clean Roman Hinglish Support",
                tag="Indian Accessibility",
                plain_english=(
                    "Many Indian officers and students speak mixed Hindi-English, but mixed Devanagari script "
                    "often breaks PDF fonts and clashes with English scientific terms."
                ),
                in_project=(
                    "A real-time transliteration filter guarantees readable Roman-script Hinglish across voice "
                    "captions, chat replies, and exported reports."
                ),
            ),
            PrimerCard(
                term="Silent 1-Click PDF Field Reports",
                tag="Take-Home Output",
                plain_english=(
                    "Browser print popups freeze the page, cut off voice audio, and look different across devices."
                ),
                in_project=(
                    "One click generates a structured diagnostic report card and downloads a crisp, standardized "
                    "A4 PDF summary—with zero browser print dialogs."
                ),
            ),
        ],
        architecture_svg=render_pipeline_svg(4, theme),
        architecture_caption=(
            "Role 4 sits on top of Role 3's live WebGIS—turning verified pixel telemetry into bilingual guidance and PDF reports."
        ),
        upstream_title="What Comes In (From Roles 2 & 3)",
        upstream_items=[
            "<strong>Live Pixel Telemetry (Roles 2 & 3):</strong> The active pixel's 7 indices, absorption dip depths, percentage material mix, and top material matches.",
            "<strong>Pan-India Corridor Directory:</strong> Live list of uploaded corridors so coverage questions across all 28 States and 8 UTs are answered accurately.",
            "<strong>Map & Plot Controls (Role 3):</strong> Clean hooks to fly the camera, tilt 3D views, switch map layers, and highlight specific wavelengths.",
        ],
        downstream_title="What You Deliver (End-User Value)",
        downstream_items=[
            "<strong>Bilingual Voice & Chat Bar:</strong> Push-to-Talk voice and text chat responding naturally in English or Roman Hinglish.",
            "<strong>Hands-Free Map Choreography:</strong> Asking about crop residue automatically opens the Spectrum view and highlights the 2100 nm straw dip.",
            "<strong>Instant Diagnostic Reports:</strong> Side-by-side report card plus 1-click PDF and Markdown downloads for field sharing.",
        ],
        presentation_beats=[
            SlideBeat(
                "Slide 1",
                "0:00 – 0:30",
                "Bridging the Last-Mile Usability Gap",
                [
                    "Even a fast WebGIS leaves non-specialists asking: <em>What does an NDRE or 2100 nm dip actually mean for my crop?</em>",
                    "Role 4 adds a bilingual voice and text Copilot that speaks both <strong>English and Hinglish</strong>.",
                    "Translates raw spectra into clear, actionable field-inspection guidance.",
                ],
            ),
            SlideBeat(
                "Slide 2",
                "0:30 – 1:00",
                "Grounded Voice & 7-Tool Map Choreography",
                [
                    "Uses Push-to-Talk voice and live chat secured behind our cloud backend—API keys never touch the browser.",
                    "Controls <strong>7 live actions</strong>: fly to any corridor, tilt 3D terrain, switch layers, inspect tabs, or pin a wavelength pointer.",
                    "Strictly anchored to the clicked pixel's live numbers so it never guesses fake values.",
                ],
            ),
            SlideBeat(
                "Slide 3",
                "1:00 – 1:30",
                "Resilience, Hinglish Clarity & State Coverage",
                [
                    "<strong>3-tier fallback chain</strong> guarantees replies even if an external AI service hits rate limits or goes offline.",
                    "Automatic Roman Hinglish filtering ensures clean, readable text across captions, chat, and reports.",
                    "Deterministic lookup accurately reports coverage across all <strong>28 Indian States and 8 Union Territories</strong>.",
                ],
            ),
            SlideBeat(
                "Slide 4",
                "1:30 – 2:00",
                "1-Click Vector PDF Field Reports & Team Closer",
                [
                    "One click opens a structured diagnostic summary and exports a clean, standardized <strong>A4 PDF report</strong> silently.",
                    "Avoids browser print dialogs and keeps active voice sessions uninterrupted.",
                    "Completes the end-to-end journey from raw NASA data to farmer-ready reports.",
                ],
            ),
        ],
        handoff_line=(
            "\"Together, Roles 1 through 4 deliver a complete, zero-cost hyperspectral platform across 36 Indian "
            "corridors—from raw NASA imagery all the way to bilingual voice guidance and instant PDF reports. Thank you.\""
        ),
        qa_items=[
            QAItem(
                "Reliability",
                "How do you stop the AI Copilot from hallucinating fake crop stress numbers?",
                "Every question passes the exact live pixel measurements to the AI, a strict lock prevents citing other corridors without navigating there first, and India coverage questions run through a deterministic lookup rather than AI memory.",
            ),
            QAItem(
                "Uptime",
                "What happens during a live presentation if the main AI API hits a quota limit?",
                "A <strong>3-tier fallback chain</strong> takes over automatically: primary cloud AI falls back to backup edge AI, and finally to a built-in deterministic physics summary—so the Copilot never freezes or crashes.",
            ),
            QAItem(
                "Security",
                "Is your AI API key exposed in the browser code?",
                "No. All voice and chat requests route through our serverless cloud backend, keeping credentials safely on the server.",
            ),
            QAItem(
                "Accessibility",
                "Why show Hinglish in Roman letters instead of Hindi Devanagari script?",
                "Indian students and agri-officers commonly mix Hindi with English scientific terms like <em>NDRE</em> or <em>2100 nm</em>. Keeping everything in Roman script ensures clean, readable captions and prevents font failures in exported PDFs.",
            ),
            QAItem(
                "Scope & Honesty",
                "Does the Copilot replace an agronomist or physical soil lab test?",
                "No. Because BTP-1 uses single-date satellite/airborne snapshots without field lab assays, the Copilot and PDF report act as a <strong>rapid remote-sensing triage tool</strong>—guiding where to inspect in the field rather than replacing lab chemistry.",
                trap_warning="Never claim the AI diagnoses exact pest species or replaces physical soil testing.",
            ),
        ],
        closing_summary=(
            "Role 4 turns complex 425-band telemetry into a grounded English/Hinglish voice Copilot with 7 live map "
            "controls, 3-tier uptime protection, and instant 1-click PDF field reports."
        ),
    )
