#!/usr/bin/env python3
"""Build the clean BTP-1 Report PDF from report/sections/*.md.

Follows Dr. Navdeep Agrawal's NSUT BTP-1 formatting guidelines:
- A4 portrait; Margins: Left 1.25 in, Right/Top/Bottom 1 in
- Times New Roman (Liberation Serif fallback), 12 pt justified body, 1.15 spacing
- 14 pt bold left-aligned chapter headings; 12 pt bold left-aligned subsections
- Preliminary pages numbered in lower-roman (i, ii, iii...); main report in Arabic (1, 2, 3...)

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
    "supervisor": "[Supervisor Name, Designation]",
    "students": [
        ("[Student Name 1]", "[Roll Number 1]"),
        ("[Student Name 2]", "[Roll Number 2]"),
    ],
}


def slugify(text: str) -> str:
    s = re.sub(r"[^a-zA-Z0-9]+", "-", text.strip().lower()).strip("-")
    return s or "sec"


def format_inline(text: str) -> str:
    text = html.escape(text, quote=False)
    text = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", text)
    text = re.sub(r"\*(.+?)\*", r"<em>\1</em>", text)
    text = re.sub(r"`(.+?)`", r"<code>\1</code>", text)
    return text


def md_to_html(md_text: str, toc_entries: list[tuple[str, str, str, str]], page_style: str) -> str:
    """Minimal zero-dependency Markdown -> HTML converter for report chapters."""
    lines = md_text.splitlines()
    out: list[str] = []
    para_buf: list[str] = []
    list_type: str | None = None
    bq_buf: list[str] = []
    table_buf: list[list[str]] = []

    def flush_para() -> None:
        if para_buf:
            out.append(f"<p>{format_inline(' '.join(para_buf))}</p>")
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

        if line.strip() == "":
            flush_all()
            continue

        # Raw HTML block passthrough (e.g. figures, equations)
        if line.lstrip().startswith("<") and line.rstrip().endswith(">"):
            flush_all()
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
  @bottom-center {
    content: counter(page, lower-roman);
    font-family: "Times New Roman", "Liberation Serif", serif;
    font-size: 11pt;
  }
}

@page main {
  @bottom-center {
    content: counter(page, decimal);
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
  page-break-after: always;
}

.title-page .project-title {
  font-size: 16pt;
  font-weight: bold;
  margin-top: 12mm;
  margin-bottom: 10mm;
  line-height: 1.3;
}

.title-page .report-type {
  font-size: 13pt;
  font-weight: bold;
  margin-bottom: 4mm;
}

.title-page .degree-line {
  font-size: 12pt;
  margin-bottom: 14mm;
}

.title-page .logo-box {
  width: 34mm;
  height: 34mm;
  border: 1px solid #666;
  margin: 0 auto 14mm auto;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 10pt;
  color: #444;
}

.title-page .block-label {
  font-size: 11pt;
  font-weight: bold;
  letter-spacing: 0.5px;
  margin-top: 6mm;
  margin-bottom: 3mm;
}

.title-page table.students {
  margin: 0 auto 10mm auto;
  border-collapse: collapse;
  width: 75%;
  font-size: 12pt;
}

.title-page table.students td, .title-page table.students th {
  padding: 2mm 4mm;
  text-align: center;
}

.title-page .dept {
  margin-top: 16mm;
  font-size: 12pt;
  line-height: 1.4;
}

.prelim-wrapper {
  page: prelim;
}

.main-wrapper {
  page: main;
}

.reset-page {
  counter-reset: page 1;
}

.prelim-section {
  break-after: page;
}

.main-section {
  break-after: page;
}

h1 {
  font-size: 14pt;
  font-weight: bold;
  text-align: left;
  margin: 0 0 6mm 0;
  page-break-after: avoid;
}

h2 {
  font-size: 12pt;
  font-weight: bold;
  text-align: left;
  margin: 5mm 0 2.5mm 0;
  page-break-after: avoid;
}

h3 {
  font-size: 12pt;
  font-weight: bold;
  text-align: left;
  margin: 4mm 0 2mm 0;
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
  margin: 0 0 3.5mm 0;
}

ul, ol {
  margin: 0 0 3.5mm 0;
  padding-left: 7mm;
  text-align: justify;
}

li {
  margin-bottom: 1.5mm;
}

.boxed-statement {
  border: 1px solid #000;
  padding: 4mm 5mm;
  margin: 4mm 0;
}

.boxed-statement p {
  margin: 0;
}

.sig-grid {
  display: flex;
  justify-content: space-between;
  margin-top: 24mm;
}

.sig-grid div {
  width: 44%;
  border-top: 1px solid #000;
  padding-top: 2mm;
  font-size: 11pt;
}

table.data-table {
  width: 100%;
  border-collapse: collapse;
  margin: 4mm 0 5mm 0;
  font-size: 11pt;
}

table.data-table th, table.data-table td {
  border: 1px solid #000;
  padding: 2mm 2.5mm;
  text-align: left;
  vertical-align: top;
}

table.data-table th {
  font-weight: bold;
}

/* Automatic Table of Contents with live page numbers */
.toc-list {
  list-style: none;
  padding: 0;
  margin: 0;
}

.toc-list li {
  margin: 1.2mm 0;
  text-align: left;
}

.toc-list li.toc-h1 {
  font-weight: bold;
  margin-top: 2.5mm;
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
}

.toc-list a.roman::after {
  content: target-counter(attr(href), page, lower-roman);
}

.toc-list a.decimal::after {
  content: target-counter(attr(href), page, decimal);
}
"""


def build_title_page() -> str:
    student_rows = "".join(
        f"<tr><td>{html.escape(name)}</td><td>{html.escape(roll)}</td></tr>"
        for name, roll in METADATA["students"]
    )
    return f"""
<section class="title-page">
  <div class="project-title">{html.escape(METADATA["title"])}</div>
  <div class="report-type">{html.escape(METADATA["report_type"])}</div>
  <div class="degree-line">Submitted in partial fulfilment of the requirements for the degree of<br/><strong>{html.escape(METADATA["degree"])}</strong></div>
  <div class="logo-box">NSUT Logo</div>
  <div class="block-label">SUBMITTED BY</div>
  <table class="students">
    <thead><tr><th>Name</th><th>Roll Number</th></tr></thead>
    <tbody>{student_rows}</tbody>
  </table>
  <div class="block-label">UNDER THE SUPERVISION OF</div>
  <div>{html.escape(METADATA["supervisor"])}</div>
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
  <h1 id="certificate" class="reset-page">Certificate</h1>
  <p>This is to certify that the project report entitled &ldquo;{html.escape(METADATA["title"])}&rdquo; submitted by {html.escape(students_str)} to the {html.escape(METADATA["department"])}, {html.escape(METADATA["university"])}, {html.escape(METADATA["city"])}, as part of {html.escape(METADATA["report_type"])} is a record of bona fide work carried out under my supervision. The contents of this report have not been submitted elsewhere for the award of any degree.</p>
  <div class="sig-grid">
    <div>Signature of Supervisor<br/>{html.escape(METADATA["supervisor"])}<br/>Date:</div>
    <div>Signature of Co-Supervisor (if any)<br/>Name, Designation<br/>Date:</div>
  </div>
</section>
"""


def build_declaration() -> str:
    sig_blocks = "".join(
        f"<div>{html.escape(n)}<br/>{html.escape(r)}<br/>Signature:</div>"
        for n, r in METADATA["students"]
    )
    return f"""
<section class="prelim-section">
  <h1 id="declaration">Candidate&rsquo;s Declaration</h1>
  <p>We hereby declare that the work presented in this report entitled &ldquo;{html.escape(METADATA["title"])}&rdquo; is our own work carried out under the supervision of {html.escape(METADATA["supervisor"])}, that all sources used have been acknowledged and cited, and that it has not been submitted elsewhere for any degree or diploma.</p>
  <div class="sig-grid">{sig_blocks}</div>
</section>
"""


def build() -> str:
    toc_entries: list[tuple[str, str, str, str]] = [
        ("h1", "certificate", "Certificate", "roman"),
        ("h1", "declaration", "Candidate's Declaration", "roman"),
    ]

    ack_html = md_to_html((SECTIONS_DIR / "00_acknowledgement.md").read_text(encoding="utf-8"), toc_entries, "roman")
    abs_html = md_to_html((SECTIONS_DIR / "00_abstract.md").read_text(encoding="utf-8"), toc_entries, "roman")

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
        rendered = md_to_html(text, toc_entries, "decimal")
        cls = "main-section reset-page" if idx == 0 else "main-section"
        main_blocks.append(f'<section class="{cls}">\n{rendered}\n</section>')

    toc_lis = "".join(
        f'<li class="toc-{lvl}"><a class="{pstyle}" href="#{sec_id}"><span>{html.escape(title)}</span></a></li>'
        for lvl, sec_id, title, pstyle in toc_entries
    )

    body = "\n".join([
        build_title_page(),
        '<div class="prelim-wrapper">',
        build_certificate(),
        build_declaration(),
        f'<section class="prelim-section">{ack_html}</section>',
        f'<section class="prelim-section">{abs_html}</section>',
        f'<section class="prelim-section"><h1 id="table-of-contents">Table of Contents</h1><ul class="toc-list">{toc_lis}</ul></section>',
        '<section class="prelim-section"><h1 id="list-of-figures">List of Figures</h1></section>',
        '<section class="prelim-section"><h1 id="list-of-tables">List of Tables</h1></section>',
        '<section class="prelim-section"><h1 id="list-of-abbreviations">List of Abbreviations</h1></section>',
        '</div>',
        '<div class="main-wrapper">',
        *main_blocks,
        '</div>',
    ])

    return f"<!doctype html><html><head><meta charset='utf-8'><title>BTP-1 Report</title><style>{CSS}</style></head><body>{body}</body></html>"


def main() -> None:
    html_str = build()
    OUT_HTML.write_text(html_str, encoding="utf-8")
    HTML(string=html_str, base_url=str(HERE)).write_pdf(OUT_PDF)
    print(f"Wrote {OUT_PDF.relative_to(HERE.parent)}")


if __name__ == "__main__":
    main()
