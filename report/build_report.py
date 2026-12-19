#!/usr/bin/env python3
"""Build the clean BTP-1 Report PDF from report/sections/*.md.

Follows Dr. Navdeep Agrawal's NSUT BTP-1 formatting guidelines:
- A4 portrait; Margins: Left 1.25 in, Right/Top/Bottom 1 in
- Times New Roman (Liberation Serif fallback), 12 pt justified body, 1.15 spacing
- 14 pt bold left-aligned chapter headings; 12 pt bold left-aligned subsections
- Preliminary pages numbered in lower-roman (i, ii, iii...); main report in Arabic (1, 2, 3...)
- Auto-generated Table of Contents, List of Figures, List of Tables, and List of Abbreviations
- Official NSUT logo, 4-student group layout, single supervisor signature block

Usage:
    python3 report/build_report.py
Output:
    report/BTP1_Report.pdf
"""
from __future__ import annotations

import html
import re
from pathlib import Path

from weasyprint import HTML

HERE = Path(__file__).resolve().parent
SECTIONS_DIR = HERE / "sections"
OUT_PDF = HERE / "BTP1_Report.pdf"
OUT_HTML = HERE / "BTP1_Report.html"

METADATA = {
    "title": "BharatSpectral: A Serverless WebGIS Platform and Foundation Model Framework for Indian Hyperspectral Earth Observation",
    "report_type": "B.Tech Project-I (BTP-1) Report",
    "degree": "Bachelor of Technology in Geoinformatics",
    "department": "Department of Geoinformatics",
    "university": "Netaji Subhas University of Technology (West Campus)",
    "city": "New Delhi",
    "date": "December 2026",
    "logo_path": "assets/nsut_logo.png",
    "supervisor": "Dr. Joy Mondal, Assistant Professor",
    "students": [
        ("Priyanshu", "2023UCG7063"),
        ("Abdul Danish", "2023UCG7061"),
        ("Deepanshu Gupta", "2023UCG7009"),
        ("Shivam", "2023UCG7042"),
    ],
}

ABBREVIATIONS: list[tuple[str, str]] = [
    ("AA", "Average Accuracy"),
    ("AAM", "Atmospheric Absorption Masking"),
    ("API", "Application Programming Interface"),
    ("AVIRIS-NG", "Airborne Visible/Infrared Imaging Spectrometer - Next Generation"),
    ("BBL", "Bad Band List"),
    ("BIP", "Band-Interleaved-by-Pixel"),
    ("BOA", "Bottom-of-Atmosphere"),
    ("BTP", "B.Tech Project"),
    ("CAI", "Cellulose Absorption Index"),
    ("CIR", "Color Infrared"),
    ("CMR", "Common Metadata Repository (NASA Earthdata)"),
    ("CNN", "Convolutional Neural Network"),
    ("COG", "Cloud-Optimized GeoTIFF"),
    ("CRS", "Coordinate Reference System"),
    ("DPI", "Digital Public Infrastructure"),
    ("ECSA", "Endmember-Constrained Self-Attention"),
    ("EMIT", "Earth Surface Mineral Dust Source Investigation (NASA)"),
    ("ENVI", "Environment for Visualizing Images"),
    ("FASU", "Foundation-Augmented Spectral Unmixing"),
    ("FCLS", "Fully Constrained Least Squares"),
    ("FISTA", "Fast Iterative Shrinkage-Thresholding Algorithm"),
    ("GeoTIFF", "Georeferenced Tagged Image File Format"),
    ("GIS", "Geographic Information System"),
    ("GSD", "Ground Sampling Distance"),
    ("HSI", "Hyperspectral Imaging / Hyperspectral Imagery"),
    ("HTTP", "Hypertext Transfer Protocol"),
    ("HysIS", "Hyperspectral Imaging Satellite (ISRO)"),
    ("ISRO", "Indian Space Research Organisation"),
    ("ISS", "International Space Station"),
    ("L2 / L2A", "Level-2 / Level-2A Atmospherically Corrected Surface Reflectance"),
    ("LLM", "Large Language Model"),
    ("LoRA", "Low-Rank Adaptation"),
    ("LSU", "Linear Spectral Unmixing"),
    ("MAE", "Masked Autoencoder"),
    ("MTCI", "MERIS Terrestrial Chlorophyll Index"),
    ("NASA", "National Aeronautics and Space Administration"),
    ("NDRE", "Normalized Difference Red Edge"),
    ("NDTI", "Normalized Difference Tillage Index"),
    ("NDVI", "Normalized Difference Vegetation Index"),
    ("NIR", "Near-Infrared"),
    ("NSUT", "Netaji Subhas University of Technology"),
    ("OA", "Overall Accuracy"),
    ("ONNX", "Open Neural Network Exchange"),
    ("ORNL / LP DAAC", "Oak Ridge National Laboratory / Land Processes Distributed Active Archive Center"),
    ("Ph-LoRA", "Phenology-Conditioned Low-Rank Adaptation"),
    ("PNG", "Portable Network Graphics"),
    ("PRI", "Photochemical Reflectance Index"),
    ("R2", "Cloudflare R2 Zero-Egress Object Storage"),
    ("RBF", "Radial Basis Function"),
    ("RMSE", "Root Mean Square Error"),
    ("RNRL", "Reflectance-Normalized Reconstruction Loss"),
    ("SAM", "Spectral Angle Mapper"),
    ("SHT", "Spectral Harmonic Tokenizer"),
    ("SNR", "Signal-to-Noise Ratio"),
    ("SSE", "Server-Sent Events"),
    ("SSI", "Serverless Spectral Inference"),
    ("SSPE", "Scale-Spectral Positional Encoding"),
    ("SVM", "Support Vector Machine"),
    ("SWIR", "Short-Wave Infrared"),
    ("UTM", "Universal Transverse Mercator"),
    ("VCA", "Vertex Component Analysis"),
    ("VNIR", "Visible and Near-Infrared"),
    ("WBI", "Water Band Index"),
    ("WebGIS", "Web-based Geographic Information System"),
    ("WGS-84", "World Geodetic System 1984"),
]


def slugify(text: str) -> str:
    s = re.sub(r"[^a-zA-Z0-9]+", "-", text.strip().lower()).strip("-")
    return s or "sec"


def format_inline(text: str) -> str:
    text = html.escape(text, quote=False)
    text = re.sub(r"&lt;sub&gt;(.+?)&lt;/sub&gt;", r"<sub>\1</sub>", text)
    text = re.sub(r"&lt;sup&gt;(.+?)&lt;/sup&gt;", r"<sup>\1</sup>", text)
    text = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", text)
    text = re.sub(r"\*(.+?)\*", r"<em>\1</em>", text)
    text = re.sub(r"`(.+?)`", r"<code>\1</code>", text)
    return text


def md_to_html(
    md_text: str,
    toc_entries: list[tuple[str, str, str, str]],
    fig_entries: list[tuple[str, str]],
    tab_entries: list[tuple[str, str]],
    page_style: str,
) -> str:
    """Zero-dependency Markdown -> HTML converter for report chapters with table/figure/code/equation support."""
    lines = md_text.splitlines()
    out: list[str] = []
    para_buf: list[str] = []
    list_type: str | None = None
    bq_buf: list[str] = []
    table_buf: list[list[str]] = []
    in_code = False
    code_buf: list[str] = []

    def flush_para() -> None:
        if para_buf:
            joined = " ".join(para_buf)
            # Detect Markdown table caption: **Table X.Y:** ...
            m_tab = re.match(r"^\*\*(Table\s+[\dA-Z]+\.[\d]+):?\*\*\s*(.*)$", joined)
            if m_tab:
                clean_title = re.sub(r"`([^`]+)`", r"\1", m_tab.group(2))
                tab_label = f"{m_tab.group(1)}: {clean_title}"
                tab_id = slugify(m_tab.group(1))
                tab_entries.append((tab_id, tab_label))
                out.append(
                    f'<div class="table-caption" id="{tab_id}"><strong>{html.escape(m_tab.group(1))}:</strong> '
                    f"{format_inline(m_tab.group(2))}</div>"
                )
            else:
                out.append(f"<p>{format_inline(joined)}</p>")
            para_buf.clear()

    def flush_list() -> None:
        nonlocal list_type
        if list_type:
            out.append(f"</{list_type}>")
            list_type = None

    def flush_bq() -> None:
        if bq_buf:
            out.append(f'<div class="boxed-statement"><p>{format_inline(" ".join(bq_buf))}</p></div>')
            bq_buf.clear()

    def flush_table() -> None:
        if not table_buf:
            return
        header = table_buf[0]
        rows = [r for r in table_buf[1:] if not all(set(c.strip()) <= {"-", ":"} for c in r)]
        ths = "".join(f"<th>{format_inline(c.strip())}</th>" for c in header)
        trs = "".join(
            "<tr>" + "".join(f"<td>{format_inline(c.strip())}</td>" for c in r) + "</tr>"
            for r in rows
        )
        out.append(f"<table class='data-table'><thead><tr>{ths}</tr></thead><tbody>{trs}</tbody></table>")
        table_buf.clear()

    def flush_all() -> None:
        flush_para()
        flush_list()
        flush_bq()
        flush_table()

    for raw in lines:
        line = raw.rstrip()

        # Fenced code blocks
        if line.strip().startswith("```"):
            if in_code:
                out.append(f'<pre class="code-block"><code>{html.escape(chr(10).join(code_buf))}</code></pre>')
                code_buf.clear()
                in_code = False
            else:
                flush_all()
                in_code = True
            continue
        if in_code:
            code_buf.append(line)
            continue

        if line.strip() == "":
            flush_all()
            continue

        # Raw HTML block passthrough (figures, equations, custom divs)
        if line.lstrip().startswith("<") and line.rstrip().endswith(">"):
            flush_all()
            # Capture figures for List of Figures
            m_fig = re.search(r'<figure[^>]*id="([^"]+)"[^>]*>.*?<figcaption>(.*?)</figcaption>', line, re.S)
            if m_fig:
                clean_cap = re.sub(r"<[^>]+>", "", m_fig.group(2)).strip()
                fig_entries.append((m_fig.group(1), clean_cap))
            out.append(line)
            continue

        # Table row
        if line.strip().startswith("|") and line.strip().endswith("|"):
            flush_para()
            flush_list()
            flush_bq()
            cells = line.strip()[1:-1].split("|")
            table_buf.append(cells)
            continue
        else:
            flush_table()

        # Blockquote (used for Formal Problem Statement box)
        if line.startswith("> "):
            flush_para()
            flush_list()
            bq_buf.append(line[2:].strip())
            continue
        else:
            flush_bq()

        # Headings
        m = re.match(r"^(#{1,4})\s+(.*)$", line)
        if m:
            flush_all()
            level = len(m.group(1))
            title = m.group(2).strip()
            sec_id = slugify(title)
            if level == 1:
                out.append(f'<h1 id="{sec_id}">{format_inline(title)}</h1>')
                toc_entries.append(("h1", sec_id, title, page_style))
            elif level == 2:
                out.append(f'<h2 id="{sec_id}">{format_inline(title)}</h2>')
                toc_entries.append(("h2", sec_id, title, page_style))
            elif level == 3:
                out.append(f'<h3 id="{sec_id}">{format_inline(title)}</h3>')
            else:
                out.append(f'<h4 id="{sec_id}">{format_inline(title)}</h4>')
            continue

        # IEEE Reference lines: [1] Author, ...
        m_ref = re.match(r"^\[(\d+)\]\s+(.*)$", line.strip())
        if m_ref:
            flush_all()
            out.append(
                f'<div class="ref-item"><span class="ref-num">[{m_ref.group(1)}]</span>'
                f'<span class="ref-body">{format_inline(m_ref.group(2))}</span></div>'
            )
            continue

        # Unordered list
        m_ul = re.match(r"^[-*]\s+(.*)$", line)
        if m_ul:
            flush_para()
            if list_type != "ul":
                flush_list()
                list_type = "ul"
                out.append("<ul>")
            out.append(f"<li>{format_inline(m_ul.group(1).strip())}</li>")
            continue

        # Ordered list
        m_ol = re.match(r"^\d+\.\s+(.*)$", line)
        if m_ol:
            flush_para()
            if list_type != "ol":
                flush_list()
                list_type = "ol"
                out.append("<ol>")
            out.append(f"<li>{format_inline(m_ol.group(1).strip())}</li>")
            continue

        flush_list()
        para_buf.append(line.strip())

    flush_all()
    return "\n".join(out)


CSS = """
@page {
  size: A4 portrait;
  margin: 1in 1in 1in 1.25in;
}

@page title_page {
  @bottom-center { content: none; }
}

@page prelim {
  counter-increment: prelim_page;
  @bottom-center {
    content: counter(prelim_page, lower-roman);
    font-family: "Times New Roman", "Liberation Serif", serif;
    font-size: 11pt;
  }
}

@page main {
  counter-increment: main_page;
  @bottom-center {
    content: counter(main_page, decimal);
    font-family: "Times New Roman", "Liberation Serif", serif;
    font-size: 11pt;
  }
}

body {
  font-family: "Times New Roman", "Liberation Serif", serif;
  font-size: 12pt;
  line-height: 1.15;
  color: #000;
  margin: 0;
  padding: 0;
}

.title-page {
  page: title_page;
  text-align: center;
}

.title-page .project-title {
  font-size: 15.5pt;
  font-weight: bold;
  margin-top: 6mm;
  margin-bottom: 7mm;
  line-height: 1.3;
}

.title-page .report-type {
  font-size: 13pt;
  font-weight: bold;
  margin-bottom: 3mm;
}

.title-page .degree-line {
  font-size: 12pt;
  margin-bottom: 8mm;
}

.title-page .logo-wrap {
  margin: 0 auto 8mm auto;
}

.title-page .logo-wrap img {
  width: 34mm;
  height: 34mm;
  object-fit: contain;
}

.title-page .block-label {
  font-size: 11pt;
  font-weight: bold;
  letter-spacing: 0.5px;
  margin-top: 5mm;
  margin-bottom: 2.5mm;
}

.title-page table.students {
  margin: 0 auto 7mm auto;
  border-collapse: collapse;
  width: 82%;
  font-size: 11.5pt;
}

.title-page table.students td, .title-page table.students th {
  padding: 1.6mm 4mm;
  text-align: center;
  border-bottom: 0.5pt solid #ccc;
}

.title-page table.students th {
  border-bottom: 1pt solid #000;
  font-weight: bold;
}

.title-page .supervisor-line {
  font-size: 12pt;
  margin-bottom: 8mm;
}

.title-page .dept {
  margin-top: 10mm;
  font-size: 12pt;
  line-height: 1.4;
}

.prelim-wrapper { page: prelim; }
.main-wrapper { page: main; }
.prelim-section { break-after: page; }
.prelim-section:last-child { break-after: auto; }
.main-section { break-after: page; }
.main-section:last-child { break-after: auto; }

h1 {
  font-size: 14pt;
  font-weight: bold;
  text-align: left;
  margin: 0 0 5mm 0;
  page-break-after: avoid;
}

h2 {
  font-size: 12pt;
  font-weight: bold;
  text-align: left;
  margin: 4.5mm 0 2mm 0;
  page-break-after: avoid;
}

h3 {
  font-size: 12pt;
  font-weight: bold;
  text-align: left;
  margin: 3.5mm 0 1.8mm 0;
  page-break-after: avoid;
}

h4 {
  font-size: 12pt;
  font-weight: bold;
  font-style: italic;
  text-align: left;
  margin: 3mm 0 1.5mm 0;
  page-break-after: avoid;
}

p {
  text-align: justify;
  margin: 0 0 3.2mm 0;
}

ul, ol {
  margin: 0 0 3.2mm 0;
  padding-left: 7mm;
  text-align: justify;
}

li {
  margin-bottom: 1.4mm;
}

code {
  font-family: "Liberation Mono", "DejaVu Sans Mono", monospace;
  font-size: 9.8pt;
}

pre.code-block {
  font-family: "Liberation Mono", "DejaVu Sans Mono", monospace;
  font-size: 8.4pt;
  line-height: 1.2;
  background: #f8fafc;
  border: 0.7pt solid #cbd5e1;
  padding: 3mm 3.5mm;
  margin: 3mm 0 4mm 0;
  white-space: pre-wrap;
  word-break: break-word;
}

.boxed-statement {
  border: 1pt solid #000;
  padding: 3.5mm 4.5mm;
  margin: 3.5mm 0;
  break-inside: avoid;
}

.boxed-statement p {
  margin: 0;
}

/* Signatures */
.sig-single {
  margin-top: 28mm;
  width: 52%;
  border-top: 0.8pt solid #000;
  padding-top: 2mm;
  font-size: 11.5pt;
  line-height: 1.45;
}

.sig-grid-4 {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  margin-top: 18mm;
}

.sig-grid-4 .sig-cell {
  width: 45%;
  margin-bottom: 18mm;
  border-top: 0.8pt solid #000;
  padding-top: 2mm;
  font-size: 11pt;
  line-height: 1.35;
}

/* Tables */
.table-caption {
  font-size: 11pt;
  line-height: 1.1;
  text-align: left;
  margin: 4mm 0 1.5mm 0;
  page-break-after: avoid;
}

table.data-table {
  width: 100%;
  border-collapse: collapse;
  margin: 0 0 4.5mm 0;
  font-size: 10pt;
  line-height: 1.12;
}

table.data-table thead {
  display: table-header-group;
}

table.data-table tr {
  break-inside: avoid;
}

table.data-table th, table.data-table td {
  border: 0.7pt solid #222;
  padding: 1.6mm 2mm;
  text-align: left;
  vertical-align: top;
}

table.data-table th {
  font-weight: bold;
  background: #f1f5f9;
}

table.abbr-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 10.5pt;
  line-height: 1.12;
}

table.abbr-table th, table.abbr-table td {
  border-bottom: 0.5pt solid #cbd5e1;
  padding: 1.1mm 2mm;
  text-align: left;
  vertical-align: top;
}

table.abbr-table th {
  border-bottom: 1pt solid #000;
  font-weight: bold;
}

/* Figures */
figure.report-fig {
  margin: 4mm 0 5mm 0;
  padding: 0;
  text-align: center;
  break-inside: avoid;
}

figure.report-fig img {
  max-width: 100%;
  height: auto;
  display: block;
  margin: 0 auto 2mm auto;
}

figure.report-fig figcaption {
  font-size: 10.8pt;
  line-height: 1.12;
  text-align: justify;
  margin-top: 1.5mm;
}

/* Mathematical Equations (Native HTML/CSS typeset — no raster images) */
.eq-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 3mm 0 2.5mm 0;
  break-inside: avoid;
}

.eq-expr {
  flex: 1;
  text-align: center;
  font-family: "Times New Roman", "Liberation Serif", serif;
  font-size: 11.8pt;
  line-height: 1.25;
}

.eq-num {
  width: 16mm;
  text-align: right;
  font-size: 11.5pt;
}

.frac {
  display: inline-block;
  vertical-align: middle;
  text-align: center;
  margin: 0 1mm;
  font-size: 10.5pt;
  line-height: 1.15;
}

.frac .num {
  display: block;
  border-bottom: 0.7pt solid #000;
  padding: 0 1.4mm 0.4mm 1.4mm;
}

.frac .den {
  display: block;
  padding: 0.4mm 1.4mm 0 1.4mm;
}

/* References (IEEE hanging style, single spacing) */
.ref-item {
  display: flex;
  align-items: flex-start;
  font-size: 11pt;
  line-height: 1.1;
  margin-bottom: 2.2mm;
  text-align: justify;
  break-inside: avoid;
}

.ref-num {
  flex: 0 0 10mm;
  font-weight: normal;
}

.ref-body {
  flex: 1;
}

/* Automatic TOC / LoF / LoT with live page numbers */
.toc-list {
  list-style: none;
  padding: 0;
  margin: 0;
  font-size: 11pt;
  line-height: 1.25;
}

.toc-list li {
  margin: 1.2mm 0;
  text-align: left;
}

.toc-list li.toc-h1 {
  font-weight: bold;
  margin-top: 2.4mm;
}

.toc-list li.toc-h2 {
  padding-left: 6mm;
  font-weight: normal;
}

.toc-list a {
  color: #000;
  text-decoration: none;
  display: flex;
  justify-content: space-between;
  gap: 4mm;
}

.toc-list a span {
  flex: 1;
}

.toc-list a.roman::after {
  content: target-counter(attr(href), prelim_page, lower-roman);
  flex: 0 0 auto;
}

.toc-list a.decimal::after {
  content: target-counter(attr(href), main_page, decimal);
  flex: 0 0 auto;
}
"""


def build_title_page() -> str:
    student_rows = "".join(
        f"<tr><td>{html.escape(name)}</td><td>{html.escape(roll)}</td></tr>"
        for name, roll in METADATA["students"]
    )
    logo_html = f'<div class="logo-wrap"><img src="{METADATA["logo_path"]}" alt="NSUT Logo"/></div>'
    return f"""
<section class="title-page">
  <div class="project-title">{html.escape(METADATA["title"])}</div>
  <div class="report-type">{html.escape(METADATA["report_type"])}</div>
  <div class="degree-line">Submitted in partial fulfilment of the requirements for the degree of<br/><strong>{html.escape(METADATA["degree"])}</strong></div>
  {logo_html}
  <div class="block-label">SUBMITTED BY</div>
  <table class="students">
    <thead><tr><th>Student Name</th><th>Roll Number</th></tr></thead>
    <tbody>{student_rows}</tbody>
  </table>
  <div class="block-label">UNDER THE SUPERVISION OF</div>
  <div class="supervisor-line"><strong>{html.escape(METADATA["supervisor"])}</strong></div>
  <div class="dept">
    <strong>{html.escape(METADATA["department"])}</strong><br/>
    {html.escape(METADATA["university"])}<br/>
    {html.escape(METADATA["city"])}<br/><br/>
    {html.escape(METADATA["date"])}
  </div>
</section>
"""


def build_certificate() -> str:
    students_str = ", ".join(f"{n} ({r})" for n, r in METADATA["students"])
    return f"""
<section class="prelim-section">
  <h1 id="certificate">Certificate</h1>
  <p>This is to certify that the project report entitled &ldquo;{html.escape(METADATA["title"])}&rdquo; submitted by {html.escape(students_str)} to the {html.escape(METADATA["department"])}, {html.escape(METADATA["university"])}, {html.escape(METADATA["city"])}, in partial fulfilment of the requirements for {html.escape(METADATA["report_type"])}, is a record of bona fide work carried out under my supervision and guidance. The contents of this report, in full or in parts, have not been submitted to any other institute or university for the award of any degree or diploma.</p>
  <div class="sig-single">
    <strong>Signature of Supervisor</strong><br/>
    {html.escape(METADATA["supervisor"])}<br/>
    {html.escape(METADATA["department"])}<br/>
    {html.escape(METADATA["university"])}<br/>
    Date: ______________________
  </div>
</section>
"""


def build_declaration() -> str:
    sig_blocks = "".join(
        f'<div class="sig-cell"><strong>{html.escape(n)}</strong><br/>Roll No.: {html.escape(r)}<br/>Signature: ________________</div>'
        for n, r in METADATA["students"]
    )
    return f"""
<section class="prelim-section">
  <h1 id="declaration">Candidate&rsquo;s Declaration</h1>
  <p>We hereby declare that the project work presented in this report entitled &ldquo;{html.escape(METADATA["title"])}&rdquo; submitted to the {html.escape(METADATA["department"])}, {html.escape(METADATA["university"])}, {html.escape(METADATA["city"])}, is an authentic record of our own work carried out under the supervision of {html.escape(METADATA["supervisor"])}. All literature sources, datasets, and open-source software tools used in this work have been duly acknowledged and cited. The matter embodied in this report has not been submitted elsewhere for the award of any other degree or diploma.</p>
  <p>Date: ______________________ &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; Place: New Delhi</p>
  <div class="sig-grid-4">{sig_blocks}</div>
</section>
"""


def build_abbreviations() -> str:
    rows = "".join(
        f"<tr><td><strong>{html.escape(abbr)}</strong></td><td>{html.escape(full)}</td></tr>"
        for abbr, full in ABBREVIATIONS
    )
    return (
        '<section class="prelim-section">'
        '<h1 id="list-of-abbreviations">List of Abbreviations</h1>'
        f'<table class="abbr-table"><thead><tr><th style="width:32%">Abbreviation</th><th>Full Form</th></tr></thead><tbody>{rows}</tbody></table>'
        "</section>"
    )


def build() -> str:
    toc_entries: list[tuple[str, str, str, str]] = [
        ("h1", "certificate", "Certificate", "roman"),
        ("h1", "declaration", "Candidate's Declaration", "roman"),
    ]
    fig_entries: list[tuple[str, str]] = []
    tab_entries: list[tuple[str, str]] = []

    ack_html = md_to_html((SECTIONS_DIR / "00_acknowledgement.md").read_text(encoding="utf-8"), toc_entries, fig_entries, tab_entries, "roman")
    abs_html = md_to_html((SECTIONS_DIR / "00_abstract.md").read_text(encoding="utf-8"), toc_entries, fig_entries, tab_entries, "roman")

    toc_entries.extend([
        ("h1", "table-of-contents", "Table of Contents", "roman"),
        ("h1", "list-of-figures", "List of Figures", "roman"),
        ("h1", "list-of-tables", "List of Tables", "roman"),
        ("h1", "list-of-abbreviations", "List of Abbreviations", "roman"),
    ])

    chapter_files = [
        "01_introduction.md",
        "02_literature_review.md",
        "03_problem_statement.md",
        "04_objectives.md",
        "05_study_area_and_data.md",
        "06_methodology.md",
        "07_results_and_discussion.md",
        "08_conclusions_and_future_work.md",
        "09_references.md",
        "10_appendices.md",
    ]

    main_blocks: list[str] = []
    for idx, fname in enumerate(chapter_files):
        text = (SECTIONS_DIR / fname).read_text(encoding="utf-8")
        rendered = md_to_html(text, toc_entries, fig_entries, tab_entries, "decimal")
        main_blocks.append(f'<section class="main-section">\n{rendered}\n</section>')

    toc_lis = "".join(
        f'<li class="toc-{lvl}"><a class="{pstyle}" href="#{sec_id}"><span>{html.escape(title)}</span></a></li>'
        for lvl, sec_id, title, pstyle in toc_entries
    )
    lof_lis = "".join(
        f'<li class="toc-h2" style="padding-left:0"><a class="decimal" href="#{fid}"><span>{html.escape(cap)}</span></a></li>'
        for fid, cap in fig_entries
    )
    lot_lis = "".join(
        f'<li class="toc-h2" style="padding-left:0"><a class="decimal" href="#{tid}"><span>{html.escape(cap)}</span></a></li>'
        for tid, cap in tab_entries
    )

    body = "\n".join([
        build_title_page(),
        '<div class="prelim-wrapper">',
        build_certificate(),
        build_declaration(),
        f'<section class="prelim-section">{ack_html}</section>',
        f'<section class="prelim-section">{abs_html}</section>',
        f'<section class="prelim-section"><h1 id="table-of-contents">Table of Contents</h1><ul class="toc-list">{toc_lis}</ul></section>',
        f'<section class="prelim-section"><h1 id="list-of-figures">List of Figures</h1><ul class="toc-list">{lof_lis}</ul></section>',
        f'<section class="prelim-section"><h1 id="list-of-tables">List of Tables</h1><ul class="toc-list">{lot_lis}</ul></section>',
        build_abbreviations(),
        "</div>",
        '<div class="main-wrapper">',
        *main_blocks,
        "</div>",
    ])

    return f"<!doctype html><html><head><meta charset='utf-8'><title>BharatSpectral BTP-1 Report</title><style>{CSS}</style></head><body>{body}</body></html>"


def main() -> None:
    html_str = build()
    OUT_HTML.write_text(html_str, encoding="utf-8")
    HTML(string=html_str, base_url=str(HERE)).write_pdf(OUT_PDF)
    print(f"Wrote {OUT_PDF.relative_to(HERE.parent)}")


if __name__ == "__main__":
    main()
