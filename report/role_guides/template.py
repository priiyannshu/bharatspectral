"""Reusable 3-page 2-minute presentation & Viva HTML/CSS + WeasyPrint PDF renderer for BharatSpectral role guides."""
from __future__ import annotations

import html
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional

from weasyprint import HTML


@dataclass
class RoleTheme:
    accent: str         # Primary brand color
    accent_dark: str    # Dark header/text accent
    accent_soft: str    # Light tint background
    accent_border: str  # Subtle accent border


THEMES: Dict[int, RoleTheme] = {
    1: RoleTheme(accent="#047857", accent_dark="#064e3b", accent_soft="#ecfdf5", accent_border="#a7f3d0"),
    2: RoleTheme(accent="#4338ca", accent_dark="#312e81", accent_soft="#eef2ff", accent_border="#c7d2fe"),
    3: RoleTheme(accent="#0369a1", accent_dark="#0c4a6e", accent_soft="#f0f9ff", accent_border="#bae6fd"),
    4: RoleTheme(accent="#b45309", accent_dark="#78350f", accent_soft="#fffbeb", accent_border="#fde68a"),
}


@dataclass
class PrimerCard:
    term: str
    tag: str
    plain_english: str
    in_project: str


@dataclass
class SlideBeat:
    step: str
    timing: str
    title: str
    bullets: List[str]


@dataclass
class QAItem:
    category: str
    question: str
    answer: str
    trap_warning: Optional[str] = None


@dataclass
class CheatStat:
    value: str
    label: str


@dataclass
class RoleGuideSpec:
    role_num: int
    filename: str
    role_badge: str
    title: str
    subtitle: str
    elevator_pitch: str
    scope_tags: List[str]
    headline_stats: List[CheatStat]
    primer_intro: str
    primer_cards: List[PrimerCard]
    architecture_svg: str
    architecture_caption: str
    upstream_title: str
    upstream_items: List[str]
    downstream_title: str
    downstream_items: List[str]
    presentation_beats: List[SlideBeat]
    handoff_line: str
    qa_items: List[QAItem]
    closing_summary: str


def esc(text: str) -> str:
    return html.escape(text, quote=True)


def css_str(text: str) -> str:
    return text.replace("\\", "\\\\").replace('"', '\\"')


def render_pipeline_svg(active_role: int, theme: RoleTheme) -> str:
    """Clean 4-stage BharatSpectral BTP-1 pipeline SVG highlighting the active role in plain English."""
    stages = [
        (1, "ROLE 1", "Data Acquisition &", "Cloud Preparation", "NASA AVIRIS-NG & EMIT", "Cleaned cubes + map tiles"),
        (2, "ROLE 2", "Spectroscopy Engine", "& Audit Validation", "Physics-based crop/soil", "7 indices, mix & audits"),
        (3, "ROLE 3", "Core WebGIS &", "Serverless Delivery", "Zero-server cloud edge", "Interactive map & curves"),
        (4, "ROLE 4", "AI Copilot &", "Field Reporting", "English & Hinglish voice", "Guided map + PDF report"),
    ]

    boxes: List[str] = []
    xs = [10, 186, 362, 538]
    w = 144
    h = 90
    y = 14

    for idx, (rnum, badge, line1, line2, sub1, sub2) in enumerate(stages):
        x = xs[idx]
        is_active = rnum == active_role
        fill = theme.accent_soft if is_active else "#f8fafc"
        stroke = theme.accent if is_active else "#cbd5e1"
        sw = "2.2" if is_active else "1.1"
        badge_bg = theme.accent if is_active else "#64748b"
        title_col = theme.accent_dark if is_active else "#334155"
        sub_col = "#1e293b" if is_active else "#64748b"
        glow = (
            f'<rect x="{x-3}" y="{y-3}" width="{w+6}" height="{h+6}" rx="10" fill="none" stroke="{theme.accent_border}" stroke-width="3"/>'
            if is_active
            else ""
        )

        boxes.append(
            f'{glow}'
            f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="8" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"/>'
            f'<rect x="{x+7}" y="{y+8}" width="48" height="15" rx="7.5" fill="{badge_bg}"/>'
            f'<text x="{x+31}" y="{y+18.5}" text-anchor="middle" font-size="7.6" font-weight="700" fill="#ffffff" font-family="Liberation Sans, DejaVu Sans, sans-serif">{badge}</text>'
            + (
                f'<text x="{x+w-7}" y="{y+18.5}" text-anchor="end" font-size="7" font-weight="700" fill="{theme.accent}" font-family="Liberation Sans, DejaVu Sans, sans-serif">YOUR PART</text>'
                if is_active
                else ""
            )
            + f'<text x="{x+7}" y="{y+38}" font-size="9.6" font-weight="700" fill="{title_col}" font-family="Liberation Sans, DejaVu Sans, sans-serif">{esc(line1)}</text>'
            f'<text x="{x+7}" y="{y+51}" font-size="9.6" font-weight="700" fill="{title_col}" font-family="Liberation Sans, DejaVu Sans, sans-serif">{esc(line2)}</text>'
            f'<text x="{x+7}" y="{y+68}" font-size="7.5" fill="{sub_col}" font-family="Liberation Sans, DejaVu Sans, sans-serif">{esc(sub1)}</text>'
            f'<text x="{x+7}" y="{y+80}" font-size="7.4" font-weight="600" fill="{sub_col}" font-family="Liberation Sans, DejaVu Sans, sans-serif">{esc(sub2)}</text>'
        )

    arrows = [
        (154, 186, "Cubes"),
        (330, 362, "Physics"),
        (506, 538, "WebGIS"),
    ]
    arrow_svg: List[str] = []
    for x1, x2, lbl in arrows:
        mid = (x1 + x2) / 2
        arrow_svg.append(
            f'<line x1="{x1+2}" y1="{y+h/2}" x2="{x2-5}" y2="{y+h/2}" stroke="#475569" stroke-width="1.5"/>'
            f'<polygon points="{x2-6},{y+h/2-3.5} {x2-1},{y+h/2} {x2-6},{y+h/2+3.5}" fill="#475569"/>'
            f'<text x="{mid}" y="{y+h/2-7}" text-anchor="middle" font-size="6.3" font-weight="700" fill="#475569" font-family="Liberation Sans, DejaVu Sans, sans-serif">{lbl}</text>'
        )

    footer_bar = (
        f'<rect x="10" y="116" width="672" height="22" rx="5" fill="#f1f5f9" stroke="#cbd5e1" stroke-width="0.9"/>'
        f'<text x="346" y="130" text-anchor="middle" font-size="8" font-weight="600" fill="#334155" font-family="Liberation Sans, DejaVu Sans, sans-serif">'
        f'Shared Platform: 36 Pan-India Corridors (4 Airborne AVIRIS-NG + 32 Spaceborne EMIT)  |  $0 Serverless Hosting'
        f'</text>'
    )

    return (
        '<svg viewBox="0 0 692 146" width="100%" xmlns="http://www.w3.org/2000/svg">'
        + "".join(boxes)
        + "".join(arrow_svg)
        + footer_bar
        + "</svg>"
    )


def build_html(spec: RoleGuideSpec) -> str:
    theme = THEMES[spec.role_num]

    scope_pills = "".join(f'<span class="scope-pill">{esc(tag)}</span>' for tag in spec.scope_tags)

    stats_html = "".join(
        f"""
        <div class="stat-tile">
          <div class="stat-val">{esc(s.value)}</div>
          <div class="stat-lbl">{esc(s.label)}</div>
        </div>
        """
        for s in spec.headline_stats
    )

    primer_html = "".join(
        f"""
        <div class="primer-card">
          <div class="primer-top">
            <span class="primer-term">{esc(c.term)}</span>
            <span class="primer-tag">{esc(c.tag)}</span>
          </div>
          <p class="primer-desc">{c.plain_english}</p>
          <p class="primer-anchor"><strong>In our project:</strong> {c.in_project}</p>
        </div>
        """
        for c in spec.primer_cards
    )

    upstream_li = "".join(f"<li>{item}</li>" for item in spec.upstream_items)
    downstream_li = "".join(f"<li>{item}</li>" for item in spec.downstream_items)

    beats_html = "".join(
        f"""
        <div class="beat-card">
          <div class="beat-head">
            <span class="beat-num">{esc(b.step)}</span>
            <span class="beat-title">{esc(b.title)}</span>
            <span class="beat-time">{esc(b.timing)}</span>
          </div>
          <ul class="beat-bullets">
            {"".join(f"<li>{pt}</li>" for pt in b.bullets)}
          </ul>
        </div>
        """
        for b in spec.presentation_beats
    )

    qa_html = "".join(
        f"""
        <div class="qa-card">
          <div class="qa-head">
            <span class="qa-num">Q{idx}</span>
            <span class="qa-q">{esc(q.question)}</span>
            <span class="qa-cat">{esc(q.category)}</span>
          </div>
          <div class="qa-ans">{q.answer}</div>
          {f'<div class="qa-trap"><strong>KEEP IN MIND:</strong> {q.trap_warning}</div>' if q.trap_warning else ''}
        </div>
        """
        for idx, q in enumerate(spec.qa_items, start=1)
    )

    handoff_label = "Team Closing Line:" if spec.role_num == 4 else "Handoff to Next Speaker:"
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<title>{esc(spec.role_badge)} — {esc(spec.title)}</title>
<style>
  :root {{
    --accent: {theme.accent};
    --accent-dark: {theme.accent_dark};
    --accent-soft: {theme.accent_soft};
    --accent-border: {theme.accent_border};
    --ink: #0f172a;
    --ink-muted: #475569;
    --border: #e2e8f0;
    --surface: #f8fafc;
  }}

  @page {{
    size: A4 portrait;
    margin: 13mm 14mm 14mm 14mm;
    @top-left {{
      content: "BHARATSPECTRAL BTP-1  |  {css_str(spec.role_badge.upper())}";
      font-family: "Liberation Sans", "DejaVu Sans", sans-serif;
      font-size: 7.2pt;
      font-weight: 700;
      color: #64748b;
      letter-spacing: 0.4px;
    }}
    @top-right {{
      content: "2-MINUTE PRESENTATION & PANEL PREP";
      font-family: "Liberation Sans", "DejaVu Sans", sans-serif;
      font-size: 7.2pt;
      font-weight: 600;
      color: #94a3b8;
      letter-spacing: 0.4px;
    }}
    @bottom-left {{
      content: "BharatSpectral · NSUT Geoinformatics";
      font-family: "Liberation Sans", "DejaVu Sans", sans-serif;
      font-size: 7pt;
      color: #64748b;
    }}
    @bottom-right {{
      content: "Page " counter(page) " of " counter(pages);
      font-family: "Liberation Sans", "DejaVu Sans", sans-serif;
      font-size: 7.5pt;
      font-weight: 700;
      color: {theme.accent};
    }}
  }}

  @page :first {{
    margin-top: 11mm;
    @top-left {{ content: none; }}
    @top-right {{ content: none; }}
  }}

  * {{
    box-sizing: border-box;
    margin: 0;
    padding: 0;
  }}

  body {{
    font-family: "Liberation Sans", "DejaVu Sans", sans-serif;
    font-size: 8.8pt;
    line-height: 1.42;
    color: var(--ink);
  }}

  /* Hero Banner */
  .hero {{
    background: linear-gradient(135deg, var(--accent-dark) 0%, var(--accent) 100%);
    color: #ffffff;
    border-radius: 8pt;
    padding: 13pt 15pt 12pt 15pt;
    margin-bottom: 10pt;
  }}
  .hero-top {{
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 6pt;
  }}
  .role-badge {{
    background: rgba(255, 255, 255, 0.2);
    border: 0.8pt solid rgba(255, 255, 255, 0.45);
    border-radius: 99pt;
    padding: 2pt 8.5pt;
    font-size: 7.5pt;
    font-weight: 700;
    letter-spacing: 0.6px;
    text-transform: uppercase;
  }}
  .project-tag {{
    font-size: 7.5pt;
    font-weight: 600;
    opacity: 0.9;
    letter-spacing: 0.3px;
  }}
  .hero h1 {{
    font-size: 16.5pt;
    font-weight: 700;
    line-height: 1.18;
    margin-bottom: 3.5pt;
  }}
  .hero-sub {{
    font-size: 9pt;
    opacity: 0.94;
    margin-bottom: 8pt;
  }}
  .pitch-box {{
    background: rgba(255, 255, 255, 0.14);
    border-left: 2.5pt solid #ffffff;
    border-radius: 0 4pt 4pt 0;
    padding: 6pt 9pt;
    font-size: 8.6pt;
    line-height: 1.38;
    margin-bottom: 7pt;
  }}
  .scope-row {{
    display: flex;
    flex-wrap: wrap;
    gap: 4.5pt;
  }}
  .scope-pill {{
    background: rgba(255, 255, 255, 0.18);
    border-radius: 3pt;
    padding: 2pt 6.5pt;
    font-size: 7.4pt;
    font-weight: 600;
  }}

  /* 4 Headline Numbers */
  .stat-strip {{
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 7pt;
    margin-bottom: 11pt;
  }}
  .stat-tile {{
    background: var(--accent-soft);
    border: 0.9pt solid var(--accent-border);
    border-radius: 6pt;
    padding: 7pt 6pt;
    text-align: center;
  }}
  .stat-val {{
    font-size: 12.5pt;
    font-weight: 700;
    color: var(--accent-dark);
    line-height: 1.15;
  }}
  .stat-lbl {{
    font-size: 7.3pt;
    color: #334155;
    margin-top: 2pt;
    line-height: 1.25;
  }}

  /* Section Headers */
  .sec-head {{
    display: flex;
    align-items: center;
    gap: 6pt;
    border-bottom: 1.5pt solid var(--accent);
    padding-bottom: 3.5pt;
    margin-top: 6pt;
    margin-bottom: 7pt;
    break-after: avoid;
  }}
  .sec-num {{
    background: var(--accent);
    color: #ffffff;
    font-size: 8pt;
    font-weight: 700;
    padding: 1.5pt 6pt;
    border-radius: 3pt;
  }}
  .sec-title {{
    font-size: 11.2pt;
    font-weight: 700;
    color: var(--accent-dark);
  }}
  .sec-lead {{
    font-size: 8.5pt;
    color: var(--ink-muted);
    margin-bottom: 8pt;
  }}

  /* Plain-English Concept Cards (2x2) */
  .primer-grid {{
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8pt;
  }}
  .primer-card {{
    background: #ffffff;
    border: 0.8pt solid var(--border);
    border-top: 2.2pt solid var(--accent);
    border-radius: 5.5pt;
    padding: 8pt 9pt;
    break-inside: avoid;
  }}
  .primer-top {{
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 4pt;
    margin-bottom: 4.5pt;
  }}
  .primer-term {{
    font-size: 9.4pt;
    font-weight: 700;
    color: var(--accent-dark);
  }}
  .primer-tag {{
    font-size: 6.9pt;
    font-weight: 700;
    color: var(--accent);
    background: var(--accent-soft);
    border: 0.5pt solid var(--accent-border);
    border-radius: 99pt;
    padding: 1pt 5.5pt;
    white-space: nowrap;
  }}
  .primer-desc {{
    font-size: 8.4pt;
    color: #1e293b;
    margin-bottom: 5pt;
    line-height: 1.38;
  }}
  .primer-anchor {{
    font-size: 8pt;
    color: #334155;
    background: var(--surface);
    border-left: 2.2pt solid var(--accent);
    padding: 3.5pt 6pt;
    border-radius: 0 3pt 3pt 0;
    line-height: 1.34;
  }}

  /* Page Break Utility */
  .page-break {{
    page-break-before: always;
    break-before: page;
  }}

  /* Diagram Box */
  .diagram-box {{
    background: #ffffff;
    border: 0.8pt solid var(--border);
    border-radius: 6pt;
    padding: 6pt 7pt 5pt 7pt;
    margin-bottom: 7pt;
    break-inside: avoid;
  }}
  .diagram-cap {{
    font-size: 7.5pt;
    color: var(--ink-muted);
    margin-top: 3pt;
    text-align: center;
  }}

  /* Handoff Cards */
  .handoff-grid {{
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 7pt;
    margin-bottom: 9pt;
  }}
  .handoff-card {{
    background: var(--surface);
    border: 0.8pt solid var(--border);
    border-radius: 5pt;
    padding: 6.5pt 8.5pt;
    break-inside: avoid;
  }}
  .handoff-card.out {{
    background: var(--accent-soft);
    border-color: var(--accent-border);
  }}
  .handoff-title {{
    font-size: 8.2pt;
    font-weight: 700;
    color: var(--accent-dark);
    margin-bottom: 4pt;
    text-transform: uppercase;
    letter-spacing: 0.3px;
  }}
  .handoff-card ul {{
    padding-left: 11pt;
    font-size: 8pt;
    line-height: 1.34;
  }}
  .handoff-card li {{
    margin-bottom: 2.5pt;
  }}

  /* 2-Minute Presentation Talking Points */
  .present-card {{
    background: var(--accent-soft);
    border: 1pt solid var(--accent-border);
    border-radius: 6pt;
    padding: 8pt 9.5pt;
    break-inside: avoid;
  }}
  .present-head {{
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 6pt;
  }}
  .present-title {{
    font-size: 9.8pt;
    font-weight: 700;
    color: var(--accent-dark);
  }}
  .present-tag {{
    font-size: 7pt;
    font-weight: 700;
    background: var(--accent);
    color: #ffffff;
    padding: 1.5pt 6.5pt;
    border-radius: 99pt;
  }}
  .beat-grid {{
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6pt;
  }}
  .beat-card {{
    background: #ffffff;
    border: 0.7pt solid var(--accent-border);
    border-radius: 5pt;
    padding: 6pt 7.5pt;
    break-inside: avoid;
  }}
  .beat-head {{
    display: flex;
    align-items: center;
    gap: 5pt;
    margin-bottom: 4pt;
  }}
  .beat-num {{
    background: var(--accent);
    color: #ffffff;
    font-size: 7pt;
    font-weight: 700;
    padding: 1pt 4.5pt;
    border-radius: 3pt;
    white-space: nowrap;
  }}
  .beat-title {{
    font-size: 8.3pt;
    font-weight: 700;
    color: var(--ink);
    flex: 1;
    line-height: 1.2;
  }}
  .beat-time {{
    font-size: 6.9pt;
    font-weight: 700;
    color: var(--accent-dark);
    background: var(--accent-soft);
    padding: 0.8pt 4pt;
    border-radius: 3pt;
    white-space: nowrap;
  }}
  .beat-bullets {{
    padding-left: 11pt;
    font-size: 7.9pt;
    color: #1e293b;
    line-height: 1.34;
  }}
  .beat-bullets li {{
    margin-bottom: 2.2pt;
  }}
  .handoff-line {{
    margin-top: 6.5pt;
    padding-top: 5pt;
    border-top: 0.8pt dashed var(--accent);
    font-size: 8.1pt;
    color: var(--accent-dark);
    line-height: 1.35;
  }}

  /* High-Level Panel Q&A */
  .qa-card {{
    background: #ffffff;
    border: 0.8pt solid var(--border);
    border-left: 2.5pt solid var(--accent);
    border-radius: 5pt;
    padding: 7pt 9pt;
    margin-bottom: 7pt;
    break-inside: avoid;
  }}
  .qa-head {{
    display: flex;
    align-items: flex-start;
    gap: 5.5pt;
    margin-bottom: 3.5pt;
  }}
  .qa-num {{
    background: var(--accent);
    color: #ffffff;
    font-size: 7.3pt;
    font-weight: 700;
    padding: 1pt 4.5pt;
    border-radius: 3pt;
    flex-shrink: 0;
  }}
  .qa-q {{
    font-size: 8.9pt;
    font-weight: 700;
    color: var(--ink);
    flex: 1;
    line-height: 1.28;
  }}
  .qa-cat {{
    font-size: 6.8pt;
    font-weight: 700;
    color: var(--ink-muted);
    background: #f1f5f9;
    padding: 1pt 5pt;
    border-radius: 3pt;
    white-space: nowrap;
  }}
  .qa-ans {{
    font-size: 8.3pt;
    line-height: 1.38;
    color: #1e293b;
    padding-left: 2pt;
  }}
  .qa-trap {{
    margin-top: 4pt;
    background: #fef2f2;
    border-left: 2.2pt solid #dc2626;
    color: #991b1b;
    padding: 2.5pt 6pt;
    border-radius: 0 3pt 3pt 0;
    font-size: 7.6pt;
  }}

  /* 30-Second Closing Summary */
  .closer-box {{
    margin-top: 8pt;
    background: var(--accent-soft);
    border: 0.9pt solid var(--accent-border);
    border-left: 3.5pt solid var(--accent);
    border-radius: 0 6pt 6pt 0;
    padding: 8pt 10pt;
    font-size: 8.5pt;
    line-height: 1.4;
    color: var(--accent-dark);
    break-inside: avoid;
  }}
</style>
</head>
<body>

  <!-- PAGE 1: ROLE OVERVIEW, 4 HEADLINE NUMBERS & PLAIN-ENGLISH CONCEPTS -->
  <div class="hero">
    <div class="hero-top">
      <span class="role-badge">{esc(spec.role_badge)}</span>
      <span class="project-tag">BharatSpectral · BTP-1 Presentation Pack</span>
    </div>
    <h1>{esc(spec.title)}</h1>
    <div class="hero-sub">{esc(spec.subtitle)}</div>
    <div class="pitch-box"><strong>1-Sentence Summary:</strong> {spec.elevator_pitch}</div>
    <div class="scope-row">{scope_pills}</div>
  </div>

  <div class="stat-strip">
    {stats_html}
  </div>

  <div class="sec-head">
    <span class="sec-num">01</span>
    <span class="sec-title">Key Concepts in Plain English</span>
  </div>
  <p class="sec-lead">{spec.primer_intro}</p>
  <div class="primer-grid">
    {primer_html}
  </div>

  <!-- PAGE 2: PIPELINE CONTEXT & 2-MINUTE PRESENTATION TALKING POINTS -->
  <div class="page-break"></div>
  <div class="sec-head" style="margin-top:0;">
    <span class="sec-num">02</span>
    <span class="sec-title">Where Your Role Fits in BharatSpectral</span>
  </div>
  <div class="diagram-box">
    {spec.architecture_svg}
    <div class="diagram-cap">{spec.architecture_caption}</div>
  </div>

  <div class="handoff-grid">
    <div class="handoff-card">
      <div class="handoff-title">{esc(spec.upstream_title)}</div>
      <ul>{upstream_li}</ul>
    </div>
    <div class="handoff-card out">
      <div class="handoff-title">{esc(spec.downstream_title)}</div>
      <ul>{downstream_li}</ul>
    </div>
  </div>

  <div class="sec-head" style="margin-top:2pt;">
    <span class="sec-num">03</span>
    <span class="sec-title">Your 2-Minute Presentation (Static Slides)</span>
  </div>
  <div class="present-card">
    <div class="present-head">
      <span class="present-title">Slide-by-Slide Bulleted Talking Points</span>
      <span class="present-tag">2 MIN TOTAL · ~30 SEC PER SLIDE</span>
    </div>
    <div class="beat-grid">
      {beats_html}
    </div>
    <div class="handoff-line"><strong>{handoff_label}</strong> {spec.handoff_line}</div>
  </div>

  <!-- PAGE 3: HIGH-LEVEL PANEL Q&A & 30-SECOND CLOSER -->
  <div class="page-break"></div>
  <div class="sec-head" style="margin-top:0;">
    <span class="sec-num">04</span>
    <span class="sec-title">Panel Q&amp;A — Common "Why &amp; What" Questions</span>
  </div>
  <p class="sec-lead">High-level questions the panel is most likely to ask after your 2-minute segment, answered clearly without unnecessary code jargon.</p>
  {qa_html}

  <div class="closer-box">
    <strong>30-Second Closing Takeaway:</strong> {spec.closing_summary}
  </div>

</body>
</html>
"""


def render_role_pdf(spec: RoleGuideSpec, out_dir: Path) -> Path:
    out_dir.mkdir(parents=True, exist_ok=True)
    html_str = build_html(spec)
    html_path = out_dir / spec.filename.replace(".pdf", ".html")
    pdf_path = out_dir / spec.filename
    html_path.write_text(html_str, encoding="utf-8")
    HTML(string=html_str, base_url=str(out_dir)).write_pdf(str(pdf_path))
    return pdf_path
