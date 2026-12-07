#!/usr/bin/env python3
"""Build the printable BTP-1 report-writing workbook (Draft I, handwritten).

The workbook holds the report's structure, formatting rules, guidance, prompts
and ruled writing space. It deliberately holds NO report prose: every
sentence of the report is written by the student.

Usage:
    python3 report/workbook/build_workbook.py
Output:
    report/workbook/BTP1_Report_Workbook_Draft1.pdf  (A4, print at 100%)
"""
from __future__ import annotations

import math
from pathlib import Path

from weasyprint import HTML

HERE = Path(__file__).resolve().parent
OUT_PDF = HERE / "BTP1_Report_Workbook_Draft1.pdf"
OUT_HTML = HERE / "BTP1_Report_Workbook_Draft1.html"

WORDS_PER_LINE = 10   # typical handwriting on a 159 mm line at 8 mm ruling
SLACK = 1.10          # 10 % extra lines for crossings-out


# --------------------------------------------------------------------------
# Building blocks
# --------------------------------------------------------------------------
def n_lines(words: int) -> int:
    return max(2, math.ceil(words * SLACK / WORDS_PER_LINE))


def ruled(n: int, cls: str = "") -> str:
    return f'<div class="ruled {cls}">' + '<div class="l"></div>' * n + "</div>"


def cb(label: str = "") -> str:
    return f'<span class="cb"></span>{label}'


def official(text: str) -> str:
    return (
        '<div class="official"><span class="tag">OFFICIAL REQUIREMENT</span> '
        f"<em>&ldquo;{text}&rdquo;</em> &mdash; Dr. Navdeep Agrawal&rsquo;s guidelines</div>"
    )


def target(minimum: int, tgt: int, fmt: str, pages: str, hard: int | None = None) -> str:
    hard_txt = f'<span class="hard">HARD LIMIT {hard} words</span>' if hard else ""
    return (
        '<div class="target">'
        f'<div><span class="tag">TARGET</span> <b>{minimum}&ndash;{tgt} words</b> {hard_txt}'
        f'<span class="pages">&asymp; {pages} typed pages</span></div>'
        f'<div><span class="tag">FORMAT</span> {fmt}</div>'
        "</div>"
    )


def talk(questions: list[str], note_lines: int = 7) -> str:
    qs = "".join(f"<li>{q}</li>" for q in questions)
    return (
        '<div class="talk"><div class="boxhead">TALK IT THROUGH &mdash; discuss these with the AI '
        "tutor <u>before</u> writing</div>"
        f"<ol>{qs}</ol>"
        '<div class="mini">Conversation notes (your shorthand only):</div>'
        f"{ruled(note_lines, 'notes')}</div>"
    )


def anchors(items: list[str], title: str = "ANCHORS &mdash; facts, numbers, keywords &amp; repo pointers (raw material, <u>not</u> sentences)") -> str:
    lis = "".join(f"<li>{i}</li>" for i in items)
    return f'<div class="anchors"><div class="boxhead">{title}</div><ul>{lis}</ul></div>'


def watch(items: list[str]) -> str:
    lis = "".join(f"<li>{i}</li>" for i in items)
    return f'<div class="watch"><div class="boxhead">WATCH OUT</div><ul>{lis}</ul></div>'


def sub(num: str, title: str, words: int, aim: str, plan: list[str] | None = None,
        lines: int | None = None, fmt: str = "Prose, justified") -> str:
    plan_html = ""
    if plan:
        plan_html = '<div class="plan"><b>Paragraph plan:</b> ' + " &nbsp;".join(
            f'<span class="p">&para;{i + 1}</span> {p}' for i, p in enumerate(plan)) + "</div>"
    n = lines if lines is not None else n_lines(words)
    return (
        f'<h3 class="sub">{num}&nbsp;&nbsp;{title}</h3>'
        f'<div class="subguide"><span class="w">~{words} words &middot; {n} lines</span> '
        f'<span class="f">{fmt}</span><div class="aim"><b>Aim:</b> {aim}</div>{plan_html}</div>'
        f"{ruled(n)}"
    )


def figure(num: str, what: str, height_mm: int = 62, source_hint: str = "") -> str:
    src = f" &middot; Source hint: {source_hint}" if source_hint else ""
    return (
        '<div class="figwrap">'
        f'<div class="fig" style="height:{height_mm}mm"><div class="figwhat">FIGURE SLOT &mdash; '
        f"sketch it roughly, or note which file/screenshot goes here<br/><span>{what}{src}</span></div></div>"
        f'<div class="figcap"><b>Figure {num}:</b> <span class="blank"></span></div>'
        '<div class="figsrc">Source (if not your own): <span class="blank short"></span> '
        '<span class="rule">&larr; captions go BELOW figures</span></div></div>'
    )


def table(num: str, what: str, headers: list[str], rows: int = 5) -> str:
    th = "".join(f"<th>{h}</th>" for h in headers)
    tr = ("<tr>" + "<td></td>" * len(headers) + "</tr>") * rows
    return (
        '<div class="tabwrap">'
        f'<div class="tabcap"><b>Table {num}:</b> <span class="blank"></span> '
        '<span class="rule">&larr; captions go ABOVE tables</span></div>'
        f'<div class="tabwhat">{what}</div>'
        f'<table class="grid"><thead><tr>{th}</tr></thead><tbody>{tr}</tbody></table></div>'
    )


def equation(num: str, what: str, symbols: str) -> str:
    return (
        '<div class="eq"><div class="eqbody"><div class="eqwhat">EQUATION SLOT &mdash; '
        f"{what}</div></div><div class=\"eqnum\">({num})</div></div>"
        f'<div class="eqwhere"><b>where</b> (define every symbol; hint: {symbols}):</div>'
        f"{ruled(3, 'tight')}"
    )


def closer(section: str, target_words: str) -> str:
    return (
        '<div class="closer">'
        f'<div class="row"><b>End of {section}</b> &nbsp;&middot;&nbsp; Word tally: '
        f'<span class="blank tiny"></span> / {target_words}</div>'
        f'<div class="row">{cb(" Discussed")} {cb(" Drafted by hand")} {cb(" Recited")} '
        f'{cb(" Typed (Word)")} {cb(" Figures/tables made")} {cb(" Reviewed")}</div>'
        '<div class="mini">Questions to bring back to the tutor:</div>'
        f"{ruled(3, 'notes')}</div>"
    )


def chapter(num: str, title: str) -> str:
    return (
        f'<h2 class="chap" id="ch{num}"><span class="cnum">CHAPTER {num}</span>'
        f'<span class="ctitle">{title}</span></h2>'
    )


def wb_page(title: str, body: str) -> str:
    return (
        f'<section class="wbpage"><div class="wbtag">WORKBOOK PAGE &mdash; NOT PART OF THE REPORT</div>'
        f'<h2 class="wbtitle">{title}</h2>{body}</section>'
    )


def prelim(title: str, body: str, note: str = "") -> str:
    n = f'<div class="prelimnote">{note}</div>' if note else ""
    return f'<section class="prelim"><h2 class="ptitle">{title}</h2>{n}{body}</section>'


# --------------------------------------------------------------------------
# CSS
# --------------------------------------------------------------------------
CSS = r"""
@page {
  size: A4 portrait;
  margin: 1in 1in 1in 1.25in;   /* mirrors the official report margins */
  @top-left  { content: string(chapnum) string(chap); font: 8pt "Liberation Sans", "DejaVu Sans"; color:#777; }
  @top-right { content: "BTP-1 Report \2022  Draft I (handwritten)"; font: 8pt "Liberation Sans","DejaVu Sans"; color:#777; }
  @bottom-center { content: "workbook p. " counter(page); font: 8pt "Liberation Sans","DejaVu Sans"; color:#777; }
}
@page cover { @top-left{content:none} @top-right{content:none} @bottom-center{content:none} }
html { font-family: "Liberation Sans", "DejaVu Sans", sans-serif; font-size: 9.5pt; color:#222; }
body { margin:0; }
section { break-before: page; }
.cover { page: cover; break-before: auto; }

.tabwrap, .figwrap { break-inside: avoid; }
h2.chap .cnum { string-set: chapnum content() "  \2014  "; }
h2.chap .ctitle { string-set: chap content(); }
h2.chap { break-before: page; margin:0 0 4mm 0; padding: 0 0 2mm 0;
  border-bottom: 1.6pt solid #222; font-family:"Times New Roman","Liberation Serif",serif; }
h2.chap .cnum { display:block; font-size: 10pt; letter-spacing: 2pt; color:#555; font-family:"Liberation Sans","DejaVu Sans"; }
h2.chap .ctitle { display:block; font-size: 20pt; font-weight:bold; }
h2.wbtitle, h2.ptitle { string-set: chap content(), chapnum ""; font-family:"Times New Roman","Liberation Serif",serif; font-size: 17pt; margin: 1mm 0 3mm 0; }
.wbtag { font-size:7.5pt; letter-spacing:1.5pt; color:#fff; background:#555; display:inline-block; padding:0.6mm 2mm; }
.prelimnote { font-size:8.5pt; color:#444; border-left:2.5pt solid #999; padding:1mm 3mm; margin-bottom:3mm; background:#f3f3f3; }

h3.sub { font-family:"Times New Roman","Liberation Serif",serif; font-size: 13pt; margin: 5mm 0 1mm 0; break-after: avoid; }
h4 { font-family:"Times New Roman","Liberation Serif",serif; font-size: 11.5pt; margin: 3mm 0 1mm 0; break-after: avoid; }
.subguide { font-size: 8.5pt; color:#333; background:#f2f2f2; border-left: 2.5pt solid #888; padding: 1.2mm 2.5mm; margin-bottom: 1mm; break-after: avoid; break-inside: avoid; }
.subguide .w { font-weight:bold; margin-right: 3mm; }
.subguide .f { color:#555; font-style: italic; }
.subguide .aim, .subguide .plan { margin-top: 0.8mm; }
.subguide .p { font-weight: bold; }

.tag { font-size: 7pt; letter-spacing: 1pt; font-weight: bold; color:#fff; background:#333; padding: 0.3mm 1.5mm; margin-right: 1.5mm; }
.official { font-size: 9pt; border: 0.8pt solid #333; padding: 2mm 3mm; margin-bottom: 2mm; break-inside: avoid; }
.target { font-size: 9pt; border: 0.8pt solid #333; border-top: none; padding: 2mm 3mm; margin: -2mm 0 3mm 0; break-inside: avoid; }
.target div { margin: 0.6mm 0; }
.target .hard { color:#fff; background:#000; font-weight:bold; font-size:7.5pt; padding:0.3mm 1.5mm; margin-left: 2mm; }
.target .pages { float:right; color:#555; }

.boxhead { font-size: 7.8pt; font-weight: bold; letter-spacing: 0.8pt; margin-bottom: 1mm; }
.talk { border: 0.8pt dashed #444; padding: 2mm 3mm; margin: 2mm 0 3mm 0; }
.talk ol { margin: 0 0 1mm 0; padding-left: 5mm; }
.talk li { margin: 0.6mm 0; }
.anchors { background: #f4f4f4; border: 0.5pt solid #bbb; padding: 2mm 3mm; margin: 2mm 0 3mm 0; font-size: 8.6pt; }
.anchors ul, .watch ul { margin: 0; padding-left: 4.5mm; }
.anchors li, .watch li { margin: 0.5mm 0; }
.watch { border-left: 3pt solid #000; padding: 1.5mm 3mm; margin: 2mm 0 3mm 0; font-size: 8.6pt; break-inside: avoid; }
.mini { font-size: 7.8pt; color: #555; margin-top: 1mm; }
code, .code { font-family: "DejaVu Sans Mono", "Liberation Mono", monospace; font-size: 7.8pt; }

/* ruled writing lines: 8 mm ruling + 12 mm left margin line for [C]/[F]/★ markers */
.ruled { margin: 0 0 2mm 0; }
.ruled .l { height: 8mm; border-bottom: 0.45pt solid #8a8a8a;
  background-image: linear-gradient(to right, transparent 11.6mm, #c9c9c9 11.6mm, #c9c9c9 11.9mm, transparent 11.9mm); }
.ruled.notes .l, .ruled.tight .l { height: 6.5mm; border-bottom: 0.4pt dotted #999; background-image:none; }

.fig { border: 0.8pt dashed #555; margin: 3mm 0 1mm 0; position: relative; break-inside: avoid; }
.figwhat { font-size: 7.8pt; color:#666; padding: 1.5mm 2.5mm; }
.figwhat span { color:#333; font-size: 8.3pt; }
.figcap, .figsrc, .tabcap { font-size: 9pt; margin: 1mm 0; break-before: avoid; }
.figsrc { font-size: 8pt; color:#555; margin-bottom: 3mm; }
.tabcap { margin-top: 3mm; break-after: avoid; }
.tabwhat { font-size: 7.8pt; color: #555; margin-bottom: 1mm; break-after: avoid; }
.rule { font-size: 7pt; color: #777; margin-left: 2mm; }
.blank { display:inline-block; border-bottom: 0.6pt solid #333; width: 115mm; height: 4mm; vertical-align: bottom; }
.blank.short { width: 70mm; } .blank.tiny { width: 18mm; } .blank.mid { width: 50mm; }
table.grid { width: 100%; border-collapse: collapse; margin-bottom: 3mm; font-size: 7.6pt; }
table.grid th { border: 0.6pt solid #333; background:#e8e8e8; padding: 1mm; text-align:left; vertical-align: bottom; }
table.grid td { border: 0.6pt solid #333; height: 9mm; }
table.info { width:100%; border-collapse: collapse; font-size: 8.6pt; margin: 2mm 0 3mm 0; }
table.info th, table.info td { border: 0.5pt solid #777; padding: 1.2mm 1.8mm; text-align:left; vertical-align: top; }
table.info th { background:#e8e8e8; }
table.info td.c { text-align:center; }

.eq { display: flex; border: 0.8pt dashed #555; height: 16mm; margin: 3mm 0 1mm 0; break-inside: avoid; }
.eqbody { flex: 1; } .eqwhat { font-size: 7.8pt; color:#555; padding: 1mm 2mm; }
.eqnum { width: 16mm; align-self: center; text-align: right; padding-right: 2mm; font-family: "Liberation Serif"; font-size: 11pt; }
.eqwhere { font-size: 8.3pt; margin-top: 1mm; break-after: avoid; }

.closer { border-top: 1.2pt solid #222; margin-top: 5mm; padding-top: 2mm; font-size: 8.6pt; break-inside: avoid; }
.closer .row { margin: 1mm 0; }
.cb { display:inline-block; width: 3.2mm; height: 3.2mm; border: 0.7pt solid #222; vertical-align: -0.5mm; margin: 0 0.8mm 0 2.5mm; }

/* cover */
.cover h1 { font-family:"Times New Roman","Liberation Serif",serif; font-size: 28pt; margin: 18mm 0 2mm 0; line-height: 1.1; }
.cover .kicker { letter-spacing: 3pt; font-size: 9pt; color:#555; }
.cover .subt { font-size: 13pt; margin-bottom: 10mm; }
.cover .box { border: 1pt solid #222; padding: 4mm 5mm; margin: 4mm 0; font-size: 10pt; }
.cover .fill { margin: 3mm 0; }

/* prelim templates */
.tp { text-align: center; font-family:"Times New Roman","Liberation Serif",serif; font-size: 11pt; }
.tp .logo { width: 32mm; height: 32mm; border: 0.8pt dashed #555; margin: 3mm auto; font-family:"Liberation Sans"; font-size: 7.5pt; color:#666; display:flex; align-items:center; justify-content:center; }
.tp .t { border-bottom: 0.6pt solid #333; height: 8mm; margin: 0 8mm; }
.tp .lbl { font-family:"Liberation Sans"; font-size:7.5pt; color:#666; margin: 0.5mm 0 3mm 0; }
.tp table { margin: 2mm auto; border-collapse: collapse; width: 85%; font-size: 10pt; }
.tp td, .tp th { border-bottom: 0.6pt solid #333; height: 7.5mm; text-align:left; padding: 0 2mm; }
.fillin { font-family:"Times New Roman","Liberation Serif",serif; font-size: 12pt; line-height: 2.3; text-align: justify; }
.fillin .b { display:inline-block; border-bottom: 0.6pt solid #333; width: 45mm; height: 5mm; }
.fillin .bl { display:inline-block; border-bottom: 0.6pt solid #333; width: 120mm; height: 5mm; }
.sig { display:flex; justify-content: space-between; margin-top: 16mm; font-size: 9pt; }
.sig div { width: 45%; border-top: 0.6pt solid #333; padding-top: 1mm; }
.toc { font-family:"Times New Roman","Liberation Serif",serif; font-size: 10.5pt; }
.toc .r { display:flex; margin: 1.2mm 0; }
.toc .r .t { flex: 0 0 auto; } .toc .r .d { flex: 1; border-bottom: 0.6pt dotted #777; margin: 0 1.5mm 1.2mm 1.5mm; }
.toc .r .pg { width: 12mm; border-bottom: 0.6pt solid #333; }
.toc .r.ch { font-weight: bold; margin-top: 2.5mm; } .toc .r.s { padding-left: 7mm; }
.slot { border: 0.7pt solid #333; padding: 1.5mm 3mm 0 3mm; margin: 2.5mm 0; break-inside: avoid; }
.slot .sh { font-size: 8.6pt; font-weight: bold; }
.slot .sh span { font-weight: normal; color:#555; }
.legend td:first-child { font-family:"DejaVu Sans Mono"; font-weight:bold; width: 30mm; }
.big { font-size: 10pt; }
ol.steps > li { margin: 2mm 0; }
.two { display:flex; gap: 5mm; } .two > div { flex:1; }
"""


# --------------------------------------------------------------------------
# Content
# --------------------------------------------------------------------------
def build() -> str:
    P: list[str] = []

    # ---------------- WORKBOOK FRONT ----------------
    P.append(f"""
<section class="cover">
  <div class="kicker">DEPARTMENT OF GEOINFORMATICS &middot; NSUT (WEST CAMPUS) &middot; BTP-1 END-TERM EVALUATION</div>
  <h1>Project Report<br/>Writing Workbook</h1>
  <div class="subt">Draft I &mdash; to be written by hand, section by section</div>
  <div class="box">
    <b>Working title (edit it if you want):</b><br/>
    BharatSpectral: Democratized Spectral Intelligence for Indian Earth Observation through
    Physics-Informed Foundation Modeling and Public Geospatial Infrastructure
    <div class="fill">Final title: <span class="blank"></span></div>
  </div>
  <div class="box">
    <div class="fill">Written by: <span class="blank"></span></div>
    <div class="fill">Supervisor(s): <span class="blank"></span></div>
    <div class="fill">Started on: <span class="blank mid"></span> &nbsp; Draft I finished on: <span class="blank tiny"></span></div>
  </div>
  <div class="box big">
    <b>What this book is.</b> It holds the whole <i>structure</i> of your report: every required section in
    the order your professor asked for, the formatting rules, word targets, questions to discuss with your AI
    tutor, raw facts from your own repository, and empty ruled space where <b>your</b> words go.<br/><br/>
    <b>What this book is not.</b> It has no report prose in it. Hints are written as fragments, questions and
    pointers on purpose. Every sentence in the report is yours.
  </div>
  <div class="box">
    <b>Evaluation:</b> 10 &amp; 11 December 2026 (exact slot to be announced) &nbsp;&middot;&nbsp;
    <b>Print:</b> A4, double-sided, <u>100 % / &ldquo;Actual size&rdquo;</u> (not &ldquo;Fit to page&rdquo;), so the
    ruled area matches the official report margins.
  </div>
</section>
""")

    P.append(wb_page("How to use this workbook", f"""
<p class="big">Work through one section at a time with the same four-step loop:</p>
<ol class="steps big">
 <li><b>TALK.</b> Open the section and go through its <i>Talk it through</i> questions with your AI tutor.
 Ask &ldquo;why&rdquo; until you could explain it to a classmate. Jot shorthand in the notes lines only, not full sentences.</li>
 <li><b>WRITE.</b> Close the chat. Write the section by hand in the ruled space, in your own words. Use the
 <i>Paragraph plan</i> as a skeleton and the <i>Anchors</i> as raw material. One ruled line holds about
 {WORDS_PER_LINE} handwritten words, so the number of lines given is roughly the word target.</li>
 <li><b>RECITE.</b> Read the section aloud to the tutor word for word, markers included (see the legend on the
 next page). The tutor <u>transcribes</u> it into a Word document and does not rewrite it.</li>
 <li><b>TWEAK.</b> Edit together on screen: Times New Roman, heading styles, equations in Equation Editor,
 figure numbering, IEEE citations. You approve every wording change. Your voice stays.</li>
</ol>
<h3 class="sub">What is on every section page</h3>
<table class="info">
<tr><th style="width:38mm">Box</th><th>What it means</th></tr>
<tr><td><span class="tag">OFFICIAL REQUIREMENT</span></td><td>Your professor&rsquo;s own words for this section, quoted from the guidelines email.</td></tr>
<tr><td><span class="tag">TARGET</span> / <span class="tag">FORMAT</span></td><td>A word range (minimum&ndash;target; a hard limit where the professor set one), the expected form (prose, list, table) and roughly how many typed pages it becomes.</td></tr>
<tr><td>Talk it through (dashed)</td><td>Questions for your conversation with the tutor. If you can answer them, you can write the section.</td></tr>
<tr><td>Anchors (grey)</td><td>Facts, numbers, file paths and keywords from your repository. <b>Check every number</b> before you use it.</td></tr>
<tr><td>Watch out (black bar)</td><td>Common mistakes examiners notice.</td></tr>
<tr><td>Grey strip above lines</td><td>Subsection word target, aim, and a paragraph plan (&para;1, &para;2&hellip;).</td></tr>
<tr><td>Dashed boxes</td><td>Figure / table / equation slots, already numbered in report order.</td></tr>
<tr><td>End-of-section bar</td><td>Word tally, progress checkboxes, and questions to bring back.</td></tr>
</table>
<h3 class="sub">Practical tips</h3>
<ul class="big">
 <li><b>Run out of lines?</b> Use a loose sheet labelled with the subsection (e.g. &ldquo;6.3 &ndash; b&rdquo;) and staple it in.</li>
 <li><b>Write with a pen and leave gaps.</b> Cross out freely; a messy Draft I is normal.</li>
 <li><b>Suggested writing order</b> (it is not the reading order): Ch 5 &rarr; 6 &rarr; 7 (what you did) &rarr; 3 &rarr; 4 &rarr; 1 &rarr; 2 &rarr; 8 &rarr; Abstract last.</li>
 <li><b>Abbreviations:</b> spell each one out the first time, with the short form in brackets, then fill it into the List of Abbreviations.</li>
</ul>
"""))

    P.append(wb_page("Margin markers for writing and reciting", """
<p class="big">Write these in the narrow left margin of the ruled lines, or inline. When reciting, say them out loud
(e.g. &ldquo;cite Hong twenty-twenty-four&rdquo;) so the transcript keeps them.</p>
<table class="info legend big">
<tr><th>Marker</th><th>Meaning</th><th>Say it as</th></tr>
<tr><td>[C: Hong 2024]</td><td>A citation goes here. Author + year is enough while drafting; it becomes IEEE [n] when typed.</td><td>&ldquo;cite Hong 2024&rdquo;</td></tr>
<tr><td>[C?]</td><td>This claim needs a source; I haven&rsquo;t found it yet.</td><td>&ldquo;citation needed&rdquo;</td></tr>
<tr><td>[F 6.1]</td><td>Refers to Figure 6.1 (every figure must be referred to in the text).</td><td>&ldquo;figure six point one&rdquo;</td></tr>
<tr><td>[T 5.2]</td><td>Refers to Table 5.2.</td><td>&ldquo;table five point two&rdquo;</td></tr>
<tr><td>[E 6.4]</td><td>Refers to Equation (6.4).</td><td>&ldquo;equation six point four&rdquo;</td></tr>
<tr><td>&para;</td><td>Start a new paragraph.</td><td>&ldquo;new paragraph&rdquo;</td></tr>
<tr><td>&#9733;</td><td>I&rsquo;m not sure about this sentence; revisit it in the tweak stage.</td><td>&ldquo;star&rdquo;</td></tr>
<tr><td>&lang; ? &rang;</td><td>A number or fact still to be checked (date, band count, metric).</td><td>&ldquo;verify&rdquo;</td></tr>
<tr><td>&bull; / 1. 2. 3.</td><td>This part is a bulleted or numbered list.</td><td>&ldquo;bullet&rdquo; / &ldquo;item one&rdquo;</td></tr>
<tr><td>{ abbrev }</td><td>First use of an abbreviation; add it to the abbreviations list.</td><td>&ldquo;abbreviation&rdquo;</td></tr>
</table>
<h3 class="sub">Equations when reciting</h3>
<p class="big">Read equations slowly, term by term (&ldquo;theta equals arc-cos of, open bracket, t dot r, over,
norm t times norm r&rdquo;). In the tweak stage they are typed with <b>Word&rsquo;s Equation Editor</b>; the guidelines
do not allow images or screenshots of equations. Every symbol must be defined after &ldquo;where&rdquo;.</p>
"""))

    P.append(wb_page("Formatting rules for the final typed report", """
<p>From Dr. Agrawal&rsquo;s guidelines. You don&rsquo;t need these while handwriting. They are applied in the
<b>tweak</b> stage. Tick each one off on the final Word file.</p>
<table class="info">
<tr><th style="width:40mm">Item</th><th>Rule</th><th style="width:12mm">Done</th></tr>
<tr><td>Page</td><td>A4 (210 &times; 297 mm), portrait</td><td class="c"><span class="cb"></span></td></tr>
<tr><td>Font</td><td>Times New Roman throughout</td><td class="c"><span class="cb"></span></td></tr>
<tr><td>Sizes</td><td>Body 12 pt &middot; chapter/section headings 14 pt <b>bold</b> &middot; subsection headings 12 pt <b>bold</b></td><td class="c"><span class="cb"></span></td></tr>
<tr><td>Line spacing</td><td>1.15 for body; single allowed for references, captions, long tables</td><td class="c"><span class="cb"></span></td></tr>
<tr><td>Alignment</td><td>Body justified; headings left-aligned</td><td class="c"><span class="cb"></span></td></tr>
<tr><td>Margins</td><td>Left 1.25&Prime; &middot; Right 1&Prime; &middot; Top 1&Prime; &middot; Bottom 1&Prime;</td><td class="c"><span class="cb"></span></td></tr>
<tr><td>Page numbers</td><td>Bottom centre or bottom right &middot; prelim pages i, ii, iii&hellip; &middot; main report 1, 2, 3&hellip;</td><td class="c"><span class="cb"></span></td></tr>
<tr><td>Figures</td><td>Numbered in sequence, caption <b>below</b>, referred to in text, source acknowledged</td><td class="c"><span class="cb"></span></td></tr>
<tr><td>Tables</td><td>Numbered in sequence, caption <b>above</b>, referred to in text, source acknowledged</td><td class="c"><span class="cb"></span></td></tr>
<tr><td>Citations</td><td>One consistent style (this workbook assumes <b>IEEE</b> numbered [1]); every citation in the list and every list entry cited</td><td class="c"><span class="cb"></span></td></tr>
<tr><td>Equations</td><td>MathType or Word Equation Editor only (no images), numbered, all symbols defined</td><td class="c"><span class="cb"></span></td></tr>
<tr><td>General</td><td>Consistent headings, spacing and numbering; no decorative elements</td><td class="c"><span class="cb"></span></td></tr>
<tr><td>Abstract</td><td>&le; 250 words</td><td class="c"><span class="cb"></span></td></tr>
<tr><td>Conclusions &amp; Future Work</td><td>&le; 300 words</td><td class="c"><span class="cb"></span></td></tr>
</table>
<h3 class="sub">Submission checklist</h3>
<table class="info">
<tr><td>One <b>spiral-bound</b> copy, <b>signed by supervisor(s)</b>, for the evaluation committee</td><td class="c" style="width:12mm"><span class="cb"></span></td></tr>
<tr><td><b>Signed PDF</b> uploaded to the designated Google Drive folder</td><td class="c"><span class="cb"></span></td></tr>
<tr><td><b>Plagiarism / similarity report</b>, signed by supervisor(s), submitted with the report</td><td class="c"><span class="cb"></span></td></tr>
<tr><td>Title page has: title, supervisor name(s), student names + roll numbers, department, university, <b>NSUT logo</b></td><td class="c"><span class="cb"></span></td></tr>
<tr><td>Supervisor signature appointment booked: <span class="blank mid"></span></td><td class="c"><span class="cb"></span></td></tr>
</table>
"""))

    P.append(wb_page("Honest-use rules for this workbook", """
<p class="big">You chose to write this report yourself. These rules keep it that way, and keep it safe under the
plagiarism and AI-use policy.</p>
<ol class="steps big">
 <li><b>Fragments are not sentences.</b> Anchors are facts and keywords. Don&rsquo;t string them into a sentence and call
 it done. Explain the idea the way you understood it in the conversation.</li>
 <li><b>Read before you cite.</b> Every &ldquo;reference lead&rdquo; in this book is marked <i>verify</i>. Open the paper or
 DOI yourself, at least the abstract and figures, before citing it. Never cite a paper you haven&rsquo;t seen.</li>
 <li><b>Ideas from papers get a citation, even when paraphrased.</b> Paraphrasing without a citation is still plagiarism.</li>
 <li><b>Numbers need a trail.</b> Only report a number you can trace to a file, log, or test run, and say what it was
 measured on: <i>real data</i>, <i>synthetic / seed data</i>, or a <i>projection</i>. Some values in
 <code>outputs/tables/</code> (e.g. the cross-scene benchmark) must have their provenance confirmed with the tutor
 before you quote them.</li>
 <li><b>Transcription is not authorship.</b> When you recite, the tutor types what you said. Grammar and format fixes
 in the tweak stage are shown to you and accepted or rejected by you.</li>
 <li><b>Disclose if required.</b> Check whether the department wants a statement on AI assistance. If it does, write
 a short, honest one yourself (e.g. that AI was used for tutoring, structure and transcription) in the Declaration or
 Acknowledgement.</li>
 <li><b>Run the similarity check early</b> (as soon as the Word draft exists), not the night before submission.</li>
</ol>
"""))

    # Budget / tracker
    budget = [
        ("Prelims", "Title, Certificate, Declaration, Ack.", "&mdash;", "&mdash;", "&mdash;"),
        ("Abstract", "Problem, objectives, method, progress, findings", "180", "230", "250"),
        ("1 Introduction", "Background, context, significance, scope", "800", "1000", "&mdash;"),
        ("2 Literature Review", "Studies, approaches, research gaps", "1300", "1700", "&mdash;"),
        ("3 Problem Statement", "Problem + significance", "300", "450", "&mdash;"),
        ("4 Objectives", "Aim + specific objectives", "150", "300", "&mdash;"),
        ("5 Study Area &amp; Data", "Area, datasets, sources, limitations", "700", "1000", "&mdash;"),
        ("6 Methodology", "Approach, tools, workflow, procedures", "1400", "1900", "&mdash;"),
        ("7 Progress (Results &amp; Discussion)", "Work done, results, validation", "1100", "1500", "&mdash;"),
        ("8 Conclusions &amp; Future Work", "Findings, limitations, next steps", "250", "290", "300"),
        ("References", "IEEE, ~25&ndash;35 entries", "&mdash;", "&mdash;", "&mdash;"),
        ("Appendices", "Code, API, extra figures", "&mdash;", "&mdash;", "&mdash;"),
    ]
    rows = "".join(
        f"<tr><td><b>{a}</b></td><td>{b}</td><td class='c'>{c}</td><td class='c'>{d}</td><td class='c'>{e}</td>"
        + "".join("<td class='c'><span class='cb'></span></td>" for _ in range(5)) + "</tr>"
        for a, b, c, d, e in budget)
    P.append(wb_page("Word budget &amp; progress tracker", f"""
<p>Total handwritten target is about <b>6,200 (minimum) to 8,400 (target) words</b>, which becomes roughly 28&ndash;38 typed pages
with figures and tables. If time runs short, write the <b>minimum</b> everywhere first, then expand Chapters 6 and 7.</p>
<table class="info">
<tr><th>Section</th><th>Must cover</th><th>Min</th><th>Target</th><th>Max</th><th>Talk</th><th>Write</th><th>Recite</th><th>Typed</th><th>Final</th></tr>
{rows}
</table>
<h3 class="sub">A possible schedule (evaluation 10&ndash;11 Dec)</h3>
<table class="info">
<tr><th style="width:30mm">When</th><th>Do</th><th style="width:12mm">Done</th></tr>
<tr><td>Tue 8 Dec, morning</td><td>Ch 5 Study Area &amp; Data &middot; Ch 6 Methodology (talk + write)</td><td class="c"><span class="cb"></span></td></tr>
<tr><td>Tue 8 Dec, afternoon</td><td>Ch 7 Progress &middot; confirm provenance of every number &middot; capture screenshots/figures</td><td class="c"><span class="cb"></span></td></tr>
<tr><td>Tue 8 Dec, evening</td><td>Ch 3 Problem &middot; Ch 4 Objectives &middot; recite Ch 5&ndash;7</td><td class="c"><span class="cb"></span></td></tr>
<tr><td>Wed 9 Dec, morning</td><td>Ch 1 Introduction &middot; Ch 2 Literature Review &middot; verify reference leads</td><td class="c"><span class="cb"></span></td></tr>
<tr><td>Wed 9 Dec, afternoon</td><td>Ch 8 + Abstract (last) &middot; prelims &middot; recite the rest &middot; Word formatting</td><td class="c"><span class="cb"></span></td></tr>
<tr><td>Wed 9 Dec, evening</td><td>Similarity check &middot; supervisor signature &middot; final PDF</td><td class="c"><span class="cb"></span></td></tr>
<tr><td>Thu 10 Dec</td><td>Spiral binding &middot; upload signed PDF + plagiarism report to Drive</td><td class="c"><span class="cb"></span></td></tr>
</table>
"""))

    # ---------------- PRELIMINARY PAGES ----------------
    P.append(prelim("Title Page (template)", """
<div class="tp">
  <div class="t"></div><div class="lbl">PROJECT TITLE (line 1)</div>
  <div class="t"></div><div class="lbl">PROJECT TITLE (line 2, if needed)</div>
  <div class="lbl" style="margin-top:4mm">Report type, e.g. &ldquo;Project-I (BTP-1) Report&rdquo;, and a degree line &ldquo;submitted in partial fulfilment of the requirements for the degree of&hellip;&rdquo;: confirm the exact wording with your department/seniors</div>
  <div class="t"></div><div class="lbl">REPORT TYPE / DEGREE LINE</div>
  <div class="logo">NSUT LOGO<br/>(official, high-res)</div>
  <div class="lbl">SUBMITTED BY</div>
  <table><tr><th>Name</th><th style="width:40%">Roll Number</th></tr>
  <tr><td></td><td></td></tr><tr><td></td><td></td></tr><tr><td></td><td></td></tr><tr><td></td><td></td></tr></table>
  <div class="lbl" style="margin-top:4mm">UNDER THE SUPERVISION OF</div>
  <div class="t"></div><div class="lbl">Supervisor name(s), designation</div>
  <div style="margin-top:5mm"><b>Department of Geoinformatics</b><br/>Netaji Subhas University of Technology (West Campus)<br/>New Delhi</div>
  <div class="t" style="margin:4mm 50mm 0 50mm"></div><div class="lbl">Month, Year</div>
</div>
""", note="Required by the guidelines: project title, supervisor name(s), student name(s) &amp; roll number(s), department and university name, NSUT logo. Typed: everything centred; title ~16&ndash;18 pt bold is common. No page number on this page."))

    P.append(prelim("Certificate (fill-in template)", """
<div class="fillin">
This is to certify that the project report entitled &ldquo;<span class="bl"></span>&rdquo;
submitted by <span class="b"></span> (Roll No. <span class="b"></span>),
<span class="b"></span> (Roll No. <span class="b"></span>) &hellip;
to the Department of Geoinformatics, Netaji Subhas University of Technology (West Campus), New Delhi, as part of
<span class="b"></span> is a record of bona fide work carried out under my/our supervision.
The contents of this report have not been submitted elsewhere for the award of any degree.
</div>
<div class="sig"><div>Signature of Supervisor<br/>Name, Designation<br/>Date:</div><div>Signature of Co-Supervisor (if any)<br/>Name, Designation<br/>Date:</div></div>
""", note="Not explicitly listed in the guidelines, but the report must be <b>signed by the supervisor(s)</b>, and a certificate page is the usual place for that. If your department has fixed wording, use theirs instead. This is standard boilerplate, not your project prose."))

    P.append(prelim("Candidate&rsquo;s Declaration (fill-in template)", f"""
<div class="fillin">
I/We hereby declare that the work presented in this report entitled &ldquo;<span class="bl"></span>&rdquo;
is my/our own work carried out under the supervision of <span class="b"></span>, that all sources used have been
acknowledged and cited, and that it has not been submitted elsewhere for any degree or diploma.
</div>
<div class="slot"><div class="sh">Optional: AI-assistance statement <span>(only if the department requires it, written in your own words, 1&ndash;3 sentences)</span></div>{ruled(4)}</div>
<div class="sig"><div>Student 1: Name, Roll No., Signature</div><div>Student 2: Name, Roll No., Signature</div></div>
<div class="sig"><div>Student 3: Name, Roll No., Signature</div><div>Date / Place</div></div>
""", note="Optional but common. Keep it short."))

    P.append(prelim("Acknowledgement", f"""
<div class="subguide"><span class="w">~100&ndash;150 words &middot; one or two paragraphs &middot; first person, sincere, specific</span>
<div class="aim"><b>Who to consider:</b> supervisor(s) &middot; HOD &amp; Department of Geoinformatics &middot; data providers
(NASA JPL &amp; ISRO SAC for the AVIRIS-NG India campaign, NASA ORNL DAAC / LP DAAC for data distribution, NASA EMIT team)
&middot; compute access (e.g. AIRAWAT, if used) &middot; peers, family.</div></div>
{ruled(16)}
""", note="Optional. Fine to write it last."))

    P.append(prelim("Abstract", f"""
{official("Abstract (maximum 250 words): Brief summary of the problem, objectives, methodology, progress made, and key findings.")}
{target(180, 230, "ONE paragraph in the final report &middot; no citations, figures or undefined abbreviations &middot; past tense for work done, present tense for findings &middot; <b>write it LAST</b>", "&frac34;&ndash;1", hard=250)}
<p>Draft each of the five parts below on its own, then join them into one paragraph when reciting.</p>
<div class="slot"><div class="sh">&#9312; Problem <span>(~40&ndash;50 words): what gap exists and for whom?</span></div>{ruled(5)}</div>
<div class="slot"><div class="sh">&#9313; Objectives <span>(~30&ndash;40 words): what did the project set out to do?</span></div>{ruled(4)}</div>
<div class="slot"><div class="sh">&#9314; Methodology <span>(~50&ndash;60 words): data, methods, platform, in one sweep</span></div>{ruled(6)}</div>
<div class="slot"><div class="sh">&#9315; Progress made <span>(~40&ndash;50 words): what exists and works now?</span></div>{ruled(5)}</div>
<div class="slot"><div class="sh">&#9316; Key findings &amp; significance <span>(~30&ndash;40 words): 1&ndash;2 concrete results, why they matter</span></div>{ruled(4)}</div>
<div class="slot"><div class="sh">Keywords <span>(4&ndash;6, comma-separated)</span></div>{ruled(1)}</div>
<div class="closer"><div class="row"><b>Word tally:</b> &#9312; ___ + &#9313; ___ + &#9314; ___ + &#9315; ___ + &#9316; ___ = <b>_____ / 250 max</b></div>
<div class="row">{cb(" Drafted")} {cb(" Recited")} {cb(" Typed")} {cb(" Under 250")}</div></div>
"""))

    # TOC
    toc_items = [
        ("p", "Certificate", ""), ("p", "Declaration", ""), ("p", "Acknowledgement", ""), ("p", "Abstract", ""),
        ("p", "Table of Contents", ""), ("p", "List of Figures", ""), ("p", "List of Tables", ""), ("p", "List of Abbreviations", ""),
        ("c", "1&nbsp; Introduction", ""), ("s", "1.1 Background", ""), ("s", "1.2 Context: Indian Agriculture and Earth Observation", ""),
        ("s", "1.3 Significance", ""), ("s", "1.4 Scope of the Project", ""), ("s", "1.5 Organisation of the Report", ""),
        ("c", "2&nbsp; Literature Review", ""), ("s", "2.1 Hyperspectral Remote Sensing Fundamentals", ""), ("s", "2.2 Physics-Based Spectroscopic Analysis", ""),
        ("s", "2.3 Machine and Deep Learning for Hyperspectral Classification", ""), ("s", "2.4 Self-Supervised Learning and Foundation Models", ""),
        ("s", "2.5 Cloud-Native WebGIS and Geospatial Public Infrastructure", ""), ("s", "2.6 Research Gaps", ""),
        ("c", "3&nbsp; Problem Statement", ""), ("c", "4&nbsp; Objectives", ""),
        ("c", "5&nbsp; Study Area and Data Description", ""), ("s", "5.1 Study Area", ""), ("s", "5.2 Datasets", ""), ("s", "5.3 Ancillary Data", ""), ("s", "5.4 Data Characteristics and Limitations", ""),
        ("c", "6&nbsp; Methodology", ""), ("s", "6.1 Overall Workflow", ""), ("s", "6.2 Data Acquisition and Preprocessing", ""), ("s", "6.3 Deterministic Spectroscopy Engine", ""),
        ("s", "6.4 Platform Architecture", ""), ("s", "6.5 Proposed Foundation Model: BharatSpectral-MAE", ""), ("s", "6.6 Validation and Evaluation Metrics", ""), ("s", "6.7 Tools and Software", ""),
        ("c", "7&nbsp; Progress Made So Far: Results and Discussion", ""), ("s", "7.1 Summary of Work Completed", ""), ("s", "7.2 Data Pipeline Outputs", ""),
        ("s", "7.3 Spectroscopy Engine Verification", ""), ("s", "7.4 WebGIS Platform Deployment", ""), ("s", "7.5 Baseline Limitations and Domain Shift", ""),
        ("s", "7.6 Foundation Model Prototype Status", ""), ("s", "7.7 Discussion", ""),
        ("c", "8&nbsp; Conclusions and Future Work", ""), ("c", "References", ""), ("c", "Appendices", ""),
    ]
    toc_html = "".join(
        f'<div class="r {"ch" if k == "c" else ("s" if k == "s" else "")}"><span class="t">{t}</span><span class="d"></span><span class="pg"></span></div>'
        for k, t, _ in toc_items)
    P.append(prelim("Table of Contents (skeleton)", f'<div class="toc">{toc_html}</div>',
                    note="This is the planned structure of the report; renumber it if you add or drop subsections. In Word, build the real TOC automatically from heading styles (References &rarr; Table of Contents). Fill page numbers only at the very end. Prelim pages use i, ii, iii&hellip;"))

    figs = [("1.1", "optional: one pixel, multispectral vs hyperspectral"), ("5.1", "study area location map"),
            ("6.1", "end-to-end workflow flowchart"), ("6.2", "platform system architecture"), ("6.3", "optional: BharatSpectral-MAE architecture sketch"),
            ("7.1", "sample corridor overlays (RGB / CIR / NDRE)"), ("7.2", "example spectrum: raw vs continuum-removed"),
            ("7.3", "WebGIS workstation screenshot"), ("7.4", "optional: cross-scene accuracy chart"), ("", ""), ("", "")]
    tabs = [("2.1", "summary of reviewed approaches"), ("4.1", "objectives &harr; methodology &harr; results map"),
            ("5.1", "study corridors"), ("5.2", "sensor characteristics"), ("6.1", "seven proposed innovations"),
            ("6.2", "tools and software"), ("7.1", "objective-wise status"), ("7.2", "test &amp; latency summary"),
            ("7.3", "optional: cross-scene results"), ("", ""), ("", "")]

    def lot(items, kind):
        r = "".join(f"<tr><td class='c'>{n}</td><td><span style='color:#999'>{h}</span></td><td></td></tr>" for n, h in items)
        return f"<table class='info'><tr><th style='width:16mm'>{kind}</th><th>Caption (copy from your caption line; planned content in grey)</th><th style='width:14mm'>Page</th></tr>{r}</table>"

    P.append(prelim("List of Figures &amp; List of Tables (skeleton)",
                    "<h3 class='sub'>List of Figures</h3>" + lot(figs, "Figure") + "<h3 class='sub'>List of Tables</h3>" + lot(tabs, "Table"),
                    note="Generated automatically in Word if you insert captions with References &rarr; Insert Caption. Numbering is chapter-wise (Figure 6.2 = second figure of Chapter 6)."))

    abbr = ["AAM", "AVIRIS-NG", "BIP", "BOA", "CMR", "COG", "CRS", "DAAC", "DPI", "DSSI", "ECSA", "EMIT", "EO", "FASU",
            "FCLS", "GSD", "HSI", "HysIS", "LoRA", "MAE", "NDRE", "NDVI", "NIR", "OA", "ONNX", "Ph-LoRA", "R2", "RNRL",
            "SAM", "SHT", "SSI", "SSPE", "SWIR", "VCA", "VNIR", "ViT", "WebGIS", ""]
    half = (len(abbr) + 1) // 2
    def abbr_tab(lst):
        return "<table class='info'><tr><th style='width:24mm'>Short form</th><th>Full form (you fill this)</th></tr>" + "".join(
            f"<tr><td><b>{a}</b></td><td style='height:6.2mm'></td></tr>" for a in lst) + "</table>"
    P.append(prelim("List of Abbreviations (fill the full forms)",
                    f"<div class='two'><div>{abbr_tab(abbr[:half])}</div><div>{abbr_tab(abbr[half:] + ['', ''])}</div></div>",
                    note="Fill in the full forms yourself; it doubles as revision. Drop any you never use and add new ones. Keep alphabetical order."))

    # ---------------- CHAPTER 1 ----------------
    c1 = [chapter("1", "Introduction"),
          official("Introduction: Background, context, significance, and scope of the project."),
          target(800, 1000, "Prose, justified &middot; light citations (heavy comparison belongs in Ch 2) &middot; general &rarr; specific (funnel)", "2&frac12;&ndash;3"),
          talk([
              "Explain hyperspectral imaging in one breath to a non-specialist. How is it different from what Sentinel-2 or Landsat gives you?",
              "What is &ldquo;biophysical&rdquo; vs &ldquo;biochemical&rdquo; information, and which absorption features make the second possible?",
              "Why do Indian smallholder landscapes need <i>sub-pixel</i> information? (farm size, intercropping, three seasons)",
              "What does Digital Public Infrastructure mean, and why does a <i>free, browser-based</i> tool matter for who can use HSI?",
              "What is the &ldquo;platform-first&rdquo; idea, and why build the WebGIS before the neural model?",
              "What is in scope for BTP-1, what is planned for BTP-2, and what is explicitly out of scope?"]),
          anchors([
              "multispectral &asymp; 10&ndash;13 broad bands vs hyperspectral &asymp; 200&ndash;425 contiguous narrow bands over &asymp; 380&ndash;2500 nm",
              "red-edge &asymp; 700&ndash;750 nm (chlorophyll / N) &middot; SWIR &asymp; 2100&ndash;2300 nm (cellulose, clay minerals) &middot; water windows 1350&ndash;1450, 1800&ndash;1950 nm",
              "average operational holding &asymp; 1.08 ha &lang;verify: Agricultural Census 2015&ndash;16&rang; &middot; Kharif (Jun&ndash;Oct), Rabi (Oct&ndash;Mar), Zaid (Mar&ndash;Jun)",
              "sensors: AVIRIS-NG India (airborne, 425 bands, 4&ndash;8 m) &middot; NASA EMIT (ISS, 285 bands, 60 m) &middot; ISRO HysIS (spaceborne, ~30 m) &lang;verify band counts&rang;",
              "repo: <code>docs/VISION.md</code>, <code>docs/project_synopsis.md</code>, <code>AGENTS.md</code> &sect;1 (platform-first), live site <code>bharatspectral.pages.dev</code>"]),
          watch([
              "<b>Indian Pines is in Indiana, USA (1992).</b> Never imply it shows Indian landscapes.",
              "Avoid unsupported superlatives (&ldquo;first ever&rdquo;, &ldquo;revolutionary&rdquo;) unless Ch 2 demonstrates the gap with citations.",
              "Don&rsquo;t put results here. The Introduction promises, Chapter 7 delivers."]),
          sub("1.1", "Background", 300, "Set the scene from remote sensing in agriculture down to hyperspectral sensing.",
              ["satellite RS in agriculture &amp; what multispectral can/can&rsquo;t tell", "what contiguous narrow bands add (absorption features)",
               "why HSI remains hard to use (data volume, expertise, desktop tools)"]),
          figure("1.1", "Optional conceptual figure: the same pixel&rsquo;s spectrum sampled by a multispectral vs a hyperspectral sensor", 50,
                 "your own sketch, or one of your platform&rsquo;s spectral curves"),
          sub("1.2", "Context: Indian Agriculture and Earth Observation", 250, "Narrow to India: the landscape and the data and platform ecosystem.",
              ["smallholder fragmentation, intercropping, seasons", "Indian HSI data (AVIRIS-NG India campaign, HysIS, EMIT) &amp; current national platforms"]),
          sub("1.3", "Significance", 200, "Who benefits and what concretely changes if this works.",
              ["users (extension workers, block officers, researchers, agencies) &amp; decisions they could make", "why open / zero-cost delivery matters"]),
          sub("1.4", "Scope of the Project", 170, "Draw clear boundaries.", None,
              fmt="One lead-in sentence, then three short bulleted groups: <b>In scope (BTP-1)</b> &middot; <b>Planned (BTP-2)</b> &middot; <b>Out of scope</b>"),
          sub("1.5", "Organisation of the Report", 80, "One sentence per chapter, chapters 2&ndash;8.", None, fmt="One short paragraph"),
          closer("Chapter 1", "1000")]
    P.append("".join(c1))

    # ---------------- CHAPTER 2 ----------------
    c2 = [chapter("2", "Literature Review"),
          official("Literature Review: Review of relevant studies, existing approaches, and identification of research gaps."),
          target(1300, 1700, "Thematic prose (organise by idea, not paper-by-paper) &middot; nearly every paragraph cites &middot; compare &amp; critique, don&rsquo;t just summarise &middot; ends in numbered gaps &middot; ~15&ndash;25 sources", "4&ndash;5"),
          talk([
              "For each theme below: what is the core idea, who introduced it, and what is its limitation <i>for our problem</i>?",
              "Why are physics-based tools (continuum removal, SAM, linear unmixing) still used, and where exactly do they break (magnitude invariance, linear-mixing assumption, endmember variability)?",
              "What did MAE, SatMAE and Scale-MAE change? What makes a model a &ldquo;foundation model&rdquo;?",
              "What do benchmark datasets (Indian Pines, Pavia, Salinas, WHU-Hi) look like, and how could that bias a model?",
              "Why can&rsquo;t Bhuvan, VEDAS/AVHYAS, Bhoonidhi, Google Earth Engine or Pixxel already do what we propose?",
              "For each gap you claim: which papers <i>demonstrate</i> that it is a gap?"], 8),
          anchors([
              "AVIRIS-NG India campaign overview &mdash; Bhattacharya et al., <i>Current Science</i>, 2019 &middot; EMIT mission &mdash; Green et al. &middot; PROSPECT+SAIL &mdash; Jacquemoud et al., <i>RSE</i>, 2009",
              "Continuum removal &mdash; Clark &amp; Roush, <i>JGR</i>, 1984 &middot; SAM &mdash; Kruse et al., <i>RSE</i>, 1993 &middot; VCA &mdash; Nascimento &amp; Bioucas-Dias, <i>IEEE TGRS</i>, 2005 &middot; FCLS &mdash; Heinz &amp; Chang, <i>IEEE TGRS</i>, 2001 &middot; unmixing overview &mdash; Bioucas-Dias et al., <i>IEEE JSTARS</i>, 2012",
              "3D-CNN &mdash; Hamida et al., <i>IEEE TGRS</i>, 2018 &middot; HybridSN &mdash; Roy et al., <i>IEEE GRSL</i>, 2020",
              "MAE &mdash; He et al., CVPR 2022 &middot; SatMAE &mdash; Cong et al., NeurIPS 2022 &middot; Scale-MAE &mdash; Reed et al., ICCV 2023 &middot; SpectralGPT &mdash; Hong et al., <i>IEEE TPAMI</i>, 2024 &middot; SS-MAE &mdash; Lin et al., <i>IEEE TGRS</i> &middot; HyperSIGMA &mdash; Wang et al. &middot; LoRA &mdash; Hu et al., ICLR 2022",
              "Cloud-native geospatial: COG (OGC standard), Zarr, HTTP range requests, serverless/edge compute &middot; platforms table in <code>docs/project_synopsis.md</code>",
              "All of the above are <b>leads</b> (author/venue/year from memory and project docs). <b>Verify every one</b> before citing; see the reading guide <code>narratives/06_literature_references_and_reading_guide.md</code>"],
              "ANCHORS &mdash; reference leads to verify (log each in the References Log)"),
          watch([
              "A list of &ldquo;X did Y. Z did W.&rdquo; is a bibliography, not a review. Group, compare, critique.",
              "Each gap in 2.6 must trace back to something you reviewed in 2.1&ndash;2.5.",
              "Don&rsquo;t cite papers you haven&rsquo;t opened. Examiners ask &ldquo;what did this paper do?&rdquo;"]),
          sub("2.1", "Hyperspectral Remote Sensing Fundamentals", 250, "Give the reader the physics vocabulary used in the rest of the report.",
              ["reflectance, absorption features, atmospheric windows", "airborne vs spaceborne sensors, trade-offs (GSD vs coverage vs SNR)"]),
          sub("2.2", "Physics-Based Spectroscopic Analysis", 300, "Review the classical toolkit your platform implements, with strengths and failure modes.",
              ["indices &amp; continuum removal", "SAM &amp; endmember extraction (VCA)", "linear unmixing (FCLS) and its assumptions"]),
          sub("2.3", "Machine and Deep Learning for Hyperspectral Classification", 300, "From SVM/RF to spectral-spatial CNNs and transformers, and the domain-shift problem.",
              ["classical ML baselines", "3D-CNN / HybridSN / spectral transformers", "cross-scene transfer &amp; benchmark bias"]),
          sub("2.4", "Self-Supervised Learning and Foundation Models", 350, "Explain masked-autoencoder pre-training and the current HSI foundation models.",
              ["MAE idea", "remote-sensing variants (SatMAE, Scale-MAE)", "HSI foundation models (SpectralGPT, SS-MAE, HyperSIGMA) &amp; PEFT/LoRA", "what they were trained on &amp; what they miss"]),
          sub("2.5", "Cloud-Native WebGIS and Geospatial Public Infrastructure", 250, "Review how large rasters are served on the web and what exists in India.",
              ["COG/Zarr, tiling, range requests, serverless compute", "Indian &amp; commercial platforms and what each lacks for HSI"]),
          table("2.1", "Summary of reviewed approaches: pick ~8 key studies across 2.2&ndash;2.5", ["#", "Study (author, year)", "Data / region", "Method", "Key result", "Limitation for Indian smallholder use"], 8),
          '<h3 class="sub">2.6&nbsp;&nbsp;Research Gaps</h3>'
          '<div class="subguide"><span class="w">~250 words</span> <span class="f">One lead-in sentence, then numbered gaps G1&ndash;G4, each 2&ndash;3 sentences and each pointing back to evidence above</span></div>',
          "".join(f'<div class="slot"><div class="sh">{g} <span>&mdash; {h}</span></div>{ruled(5)}</div>' for g, h in [
              ("Lead-in", "one sentence introducing the gaps"),
              ("G1", "data / benchmark gap (what Indian labelled HSI data exists?)"),
              ("G2", "model / domain-shift gap (what were models trained on?)"),
              ("G3", "physics gap (what do models ignore: atmosphere, low reflectance, mixing?)"),
              ("G4", "access / delivery gap (who can actually use HSI today?)")]),
          closer("Chapter 2", "1700")]
    P.append("".join(c2))

    # ---------------- CHAPTER 3 ----------------
    c3 = [chapter("3", "Problem Statement"),
          official("Problem Statement: Clear description of the problem being addressed and its significance."),
          target(300, 450, "Prose + one boxed formal statement (&le; 80 words) &middot; specific, evidence-backed, no solutions in detail", "1"),
          talk([
              "Say the problem in one sentence with no jargon. Now say it with jargon.",
              "Is it one problem or two (science + delivery)? How are they connected?",
              "What evidence (a number, a citation, your own result) proves the problem exists?",
              "Who loses if nobody solves it, and what do they do today instead?"]),
          anchors([
              "model side: benchmark bias (Western monoculture scenes), sub-pixel mixing at 30&ndash;60 m, intercropping, seasonal drift, multi-sensor heterogeneity",
              "delivery side: scene size &asymp; 2&ndash;10 GB, cloud egress cost, inference compute; HSI tools are mostly desktop / commercial",
              "repo: <code>docs/project_synopsis.md</code> (Problem Statements 1 &amp; 2), <code>docs/midterm_defense_grounding_and_gis_analysis.md</code>"]),
          sub("3.1", "Problem Description", 250, "Describe what is broken, for whom, and why existing approaches don&rsquo;t fix it.",
              ["the analysis/model problem", "the access/delivery problem and how the two compound"]),
          sub("3.2", "Significance of the Problem", 120, "Why it is worth solving now: scale, cost, national relevance."),
          '<h3 class="sub">3.3&nbsp;&nbsp;Formal Problem Statement</h3>'
          '<div class="subguide"><span class="w">&le; 80 words &middot; boxed in the final report</span> <span class="f">Structure to follow (fill with your own words): '
          '<b>Given</b> [context] &rarr; <b>current approaches</b> [fail because cause] &rarr; <b>this project</b> [response] &rarr; <b>judged by</b> [criterion]</span></div>',
          f'<div class="slot">{ruled(9)}</div>',
          closer("Chapter 3", "450")]
    P.append("".join(c3))

    # ---------------- CHAPTER 4 ----------------
    obj_slots = "".join(
        f'<div class="slot"><div class="sh">O{i} <span>&mdash; start with an action verb (&ldquo;To &hellip;&rdquo;)</span></div>{ruled(3)}'
        f'<div class="mini" style="margin-bottom:1.5mm">Measured by / deliverable: <span class="blank short"></span> &nbsp; Phase: {cb(" BTP-1")} {cb(" BTP-2")} &nbsp; Status: <span class="blank tiny"></span></div></div>'
        for i in range(1, 7))
    c4 = [chapter("4", "Objectives"),
          official("Objectives: Clearly defined and specific objectives of the project."),
          target(150, 300, "One-sentence <b>aim</b> + a <b>numbered list</b> of 4&ndash;6 specific, measurable objectives &middot; mark BTP-1 vs BTP-2 honestly", "&frac12;&ndash;1"),
          talk([
              "Which objectives were achieved this semester, and which belong to next semester?",
              "How will each objective be measured: metric, test, or deliverable?",
              "Do the objectives map one-to-one onto Methodology subsections and Results subsections? (They should; see Table 4.1.)",
              "Are any objectives too big for a BTP? Should some be merged or trimmed?"], 5),
          anchors([
              "synopsis research objectives: RO1 data &amp; benchmark &middot; RO2 SOTA failure documentation &middot; RO3 architecture &amp; pre-training &middot; RO4 evaluation &amp; ablation",
              "synopsis engineering objectives: EO1 platform &middot; EO2 distillation for web &middot; EO3 compute &amp; data infra &middot; EO4 validation &amp; cost benchmark",
              "suggestion: merge into ~6 for this report (e.g. data pipeline &middot; physical engine &middot; WebGIS/SSI platform &middot; baseline audit &middot; foundation model &middot; distil &amp; integrate)",
              "verb bank: acquire, preprocess, develop, implement, deploy, evaluate, benchmark, quantify, design, distil, integrate"]),
          '<h3 class="sub">4.1&nbsp;&nbsp;Aim</h3><div class="subguide"><span class="w">1 sentence, ~25&ndash;35 words</span> <span class="f">the single overarching purpose</span></div>',
          ruled(4),
          '<h3 class="sub">4.2&nbsp;&nbsp;Specific Objectives</h3>',
          obj_slots,
          table("4.1", "Traceability: makes the report feel coherent to examiners", ["Objective", "Methodology section", "Results section", "Status"], 6),
          closer("Chapter 4", "300")]
    P.append("".join(c4))

    # ---------------- CHAPTER 5 ----------------
    c5 = [chapter("5", "Study Area and Data Description"),
          official("Study Area and Data Description (where applicable): Details of the study area, datasets, sources, characteristics, and limitations."),
          target(700, 1000, "Prose + location map + two tables &middot; precise, factual, cited (data providers <u>must</u> be cited)", "3&ndash;4"),
          talk([
              "Why these four corridors? What agro-ecological contrast does each bring (crop system, soil, water, residue)?",
              "What is physically inside an AVIRIS-NG L2 reflectance file (format, bands, units, bad-band list)? And inside an EMIT L2A NetCDF?",
              "When was each flightline/granule acquired, and in which crop season? Does that matter for interpretation?",
              "Why is Indian Pines used at all, and how do you describe its role honestly?",
              "What are the real limitations: single date, clouds, no field ground truth, noisy bands, licensing, size?"]),
          anchors([
              "AVIRIS-NG corridors: <code>gujarat_anand_canopy</code> &middot; <code>punjab_ludhiana_residue</code> &middot; <code>vidarbha_wardha_cotton</code> &middot; <code>godavari_delta_wetland</code>",
              "EMIT L2A corridors: <code>gujarat_anand_emit</code> (&asymp; 5 % cloud) &middot; <code>punjab_ludhiana_emit</code> (&asymp; 0 % cloud), crops of 512 &times; 512 &times; 285",
              "4 AVIRIS-NG L2 granules &asymp; 42.35 GB, found via NASA CMR collection <code>C2659129205-ORNL_CLOUD</code> &middot; R2 holds 68 artifacts &asymp; 2.93 GiB",
              "boundaries <code>data/geo/india.geojson</code>, <code>states.geojson</code> &middot; endmembers <code>data/processed/spectral_libraries/endmembers_india.json</code> &middot; footprints <code>flightlines_manifest.geojson</code>",
              "acquisition dates, bbox and pixel size per corridor: read from each <code>.meta.json</code> on s1 &lang;fetch with tutor&rang; &middot; runbook <code>docs/s1_real_data_runbook.md</code>",
              "Indian Pines = 145 &times; 145 px, 220 bands, AVIRIS (1992), Indiana, USA: a <b>transfer-audit</b> dataset only"]),
          watch([
              "Every dataset needs: provider, product level, access route, and a citation/acknowledgement.",
              "Maps need a north arrow, scale bar, legend, CRS and data source. Examiners in Geoinformatics will check."]),
          sub("5.1", "Study Area", 300, "Introduce the four corridors and why each was chosen.",
              ["overview: where they are and the diversity they cover", "one or two sentences per corridor: crop system, season, the diagnostic question it tests"]),
          figure("5.1", "Location map: corridor footprints over India state boundaries (QGIS: flightlines_manifest.geojson + states.geojson; north arrow, scale bar, legend, graticule)", 70),
          table("5.1", "Study corridors", ["Corridor", "State", "Agro-ecological setting", "Dominant cover", "Sensor(s)", "Acq. date", "Extent / area"], 6),
          sub("5.2", "Datasets", 350, "Describe each sensor/dataset and its role in the project.",
              ["AVIRIS-NG India (primary, airborne)", "NASA EMIT L2A (spaceborne transfer)", "ISRO HysIS (planned) &middot; Indian Pines (audit only)"]),
          table("5.2", "Sensor characteristics", ["Sensor", "Platform", "Range (nm)", "No. of bands", "Sampling (nm)", "GSD (m)", "Product level", "Source / access"], 4),
          sub("5.3", "Ancillary Data", 120, "Boundaries, spectral libraries / endmembers, reference curves: what and from where."),
          sub("5.4", "Data Characteristics and Limitations", 200, "State honestly what the data can&rsquo;t support.", None,
              fmt="Short lead-in + bullets: bad/water-vapour bands &middot; cloud &middot; single-date &middot; no field ground truth &middot; size &middot; licensing"),
          closer("Chapter 5", "1000")]
    P.append("".join(c5))

    # ---------------- CHAPTER 6 ----------------
    c6 = [chapter("6", "Methodology"),
          official("Methodology: Description of the approach, tools, techniques, workflow, and analytical procedures adopted or proposed."),
          target(1400, 1900, "Prose + workflow &amp; architecture figures + numbered equations (6.1)&hellip; + tables &middot; clearly label <b>adopted (done)</b> vs <b>proposed (BTP-2)</b> &middot; enough detail to reproduce", "5&ndash;7"),
          talk([
              "Walk the full path from a NASA granule to a curve on the website: every hop, file format and service.",
              "For each algorithm: input, output, physical assumption, failure mode?",
              "Why Cloudflare R2 + Workers instead of GeoServer on a VM? What is an HTTP Range request and why does it matter for a 2 GB cube?",
              "What is a COG pyramid, and why EPSG:3857 and zoom levels 10&ndash;15?",
              "Which of the seven innovations exist as prototype code, and which are only designed?",
              "How is each component validated: unit tests, latency, accuracy metrics?"], 8),
          anchors([
              "ingestion: <code>src/data_ingestion/</code>: CMR search &rarr; Earthdata auth &rarr; SHA-256 check &rarr; ENVI .hdr/.bin <code>memmap</code> &rarr; bad-band mask &rarr; crop scoring &rarr; uint16 BIP &rarr; PNG overlays &rarr; COG pyramid (EPSG:3857, z 10&ndash;15 AVIRIS-NG, z 8&ndash;12 EMIT) &rarr; R2 upload",
              "engine: <code>src/gis_spectroscopy/</code>: indices (NDRE, PRI, WBI, NDTI, MTCI, NDVI, CAI) &middot; continuum removal (upper convex hull) &middot; SAM &middot; VCA &middot; FCLS + photometric shade &middot; <code>pipeline.py</code>",
              "platform: <code>platform/worker/</code> (TypeScript port of the engine, R2 range reader, COG tile decoder, endpoints) &middot; <code>platform/frontend/</code> (React + MapLibre GL, spectral curve dock, copilot drawer)",
              "model: <code>src/bharatspectral_mae/</code>: SHT, SSPE, AAM, ECSA, RNRL, Ph-LoRA, FASU + <code>EdgeStudentUnmixer</code>; ONNX export; AIRAWAT notebook/Slurm scripts",
              "index band centres: check exact wavelengths in <code>src/gis_spectroscopy/indices.py</code> before writing equations"]),
          watch([
              "Methodology is not a code tour. Explain <i>what and why</i>; file names belong in an appendix.",
              "Define every equation symbol. Write formulas from the original papers, not from memory.",
              "Don&rsquo;t present proposed (BTP-2) work in past tense."]),
          sub("6.1", "Overall Workflow", 200, "Give the bird&rsquo;s-eye view that the rest of the chapter zooms into; refer to Figure 6.1."),
          figure("6.1", "End-to-end workflow: acquisition &rarr; preprocessing &rarr; spectroscopy engine &rarr; COG/R2 &rarr; Worker API &rarr; WebGIS; dashed branch: BharatSpectral-MAE &rarr; ONNX &rarr; WebGIS", 75),
          sub("6.2", "Data Acquisition and Preprocessing", 300, "Explain how raw granules become web-ready cubes, overlays and tiles.",
              ["discovery, download &amp; integrity checks", "reading, bad-band removal, cropping, quantisation", "overlays &amp; COG pyramids, storage layout in R2"]),
          '<h3 class="sub">6.3&nbsp;&nbsp;Deterministic Spectroscopy Engine</h3>'
          '<div class="subguide"><span class="w">~450 words across 6.3.1&ndash;6.3.4</span> <span class="f">each part: purpose &rarr; equation &rarr; symbols &rarr; assumption / limitation</span></div>',
          '<h4>6.3.1&nbsp; Narrowband Vegetation Indices</h4>', ruled(n_lines(90)),
          equation("6.1", "a red-edge index such as NDRE (normalised difference of NIR and red-edge reflectance)", "R<sub>NIR</sub>, R<sub>RE</sub>, band centres in nm"),
          '<h4>6.3.2&nbsp; Continuum Removal and Absorption Depth</h4>', ruled(n_lines(110)),
          equation("6.2", "continuum-removed reflectance (reflectance divided by its upper convex-hull continuum)", "R(&lambda;), R<sub>c</sub>(&lambda;), &lambda;"),
          equation("6.3", "band depth at an absorption centre", "D, R<sub>cr</sub> at the band centre"),
          '<h4>6.3.3&nbsp; Spectral Angle Mapper</h4>', ruled(n_lines(90)),
          equation("6.4", "spectral angle between a pixel spectrum and a reference spectrum", "&theta;, t, r, number of bands n"),
          '<h4>6.3.4&nbsp; Endmember Extraction (VCA) and Fully Constrained Linear Unmixing</h4>', ruled(n_lines(160)),
          equation("6.5", "linear mixing model with non-negativity and sum-to-one constraints", "x, M (endmember matrix), a (abundances), n (noise), p"),
          sub("6.4", "Platform Architecture", 350, "Describe the serverless WebGIS: components, data flow, why each choice.",
              ["storage (R2) and why zero-egress matters", "edge API (Worker) &amp; range reads / tile decoding", "frontend (MapLibre, spectral dock) &amp; copilot"]),
          figure("6.2", "System architecture: Browser (MapLibre) &harr; Cloudflare Pages &harr; Worker API &harr; R2 bucket; Workers AI copilot", 70),
          sub("6.5", "Proposed Foundation Model: BharatSpectral-MAE", 350, "Explain the MAE idea and the seven innovations, and be clear about what is prototyped vs pending.",
              ["masked-autoencoder pre-training in one paragraph", "the innovations, briefly, referring to Table 6.1", "distillation to a small ONNX student for the browser"]),
          table("6.1", "Seven proposed innovations", ["ID", "Name", "Problem it addresses", "Status (designed / prototyped / trained)"], 7),
          sub("6.6", "Validation and Evaluation Metrics", 200, "How each part is verified: software tests, latency, and accuracy metrics."),
          equation("6.6", "Overall Accuracy", "correctly classified samples, total samples"),
          equation("6.7", "Cohen&rsquo;s kappa coefficient", "p<sub>o</sub>, p<sub>e</sub>"),
          equation("6.8", "abundance RMSE for unmixing", "true and estimated abundances, number of pixels/endmembers"),
          '<h3 class="sub">6.7&nbsp;&nbsp;Tools and Software</h3>'
          '<div class="subguide"><span class="w">table only + one introducing sentence</span></div>', ruled(2),
          table("6.2", "Tools and software", ["Category", "Tool / library", "Version", "Purpose in project"], 8),
          closer("Chapter 6", "1900")]
    P.append("".join(c6))

    # ---------------- CHAPTER 7 ----------------
    c7 = [chapter("7", "Progress Made So Far: Results and Discussion"),
          official("Progress Made So Far (Results and Discussion): Description of work completed, results obtained, and their interpretation, including validation or performance assessment, wherever applicable."),
          target(1100, 1500, "Results (what you got, shown in figures/tables) then Discussion (what it means) &middot; past tense &middot; every figure/table referred to &middot; honest status", "4&ndash;6"),
          talk([
              "What works end-to-end today? Could you demo it live from the URL during the evaluation?",
              "For each number: measured from what, on which machine, on real or synthetic data?",
              "What broke along the way and how did you fix it? (e.g. engine latency improvement, Worker bundle size)",
              "What does the cross-scene result mean, and how reliable is it? What is its provenance?",
              "Compared with your objectives (Table 4.1), what is done, partial, pending?",
              "What are the honest limitations of the current platform?"], 8),
          anchors([
              "Python engine: 43/43 pytest pass on Raspberry Pi 5 &middot; single-pixel latency 1.66 ms/px after caching (was 5.73 ms/px on Pi 5; 11.24 ms/px on Termux) &lang;verify in logs&rang;",
              "Worker: 21/21 Vitest &middot; upload &asymp; 104 KiB (&asymp; 27 KiB gzip) &middot; endpoints <code>/api/flightlines</code>, <code>/api/spectrum</code>, <code>/api/overlay</code>, <code>/api/tiles</code>, <code>/api/copilot/chat</code>",
              "R2: 68 artifacts &asymp; 2.93 GiB incl. 24 COGs, 6 cubes &middot; live: <code>bharatspectral.pages.dev</code>",
              "Model prototype: 7 innovations in code, 5/5 tests &middot; Pi 5: nano &asymp; 111 samples/s; ONNX &asymp; 0.13 MB @ &asymp; 0.08 ms/px &middot; GPU pre-training on AIRAWAT <b>pending</b>",
              "figures: <code>outputs/figures/</code>: domain_shift_collapse, gis_linear_unmixing_residuals, sam_magnitude_confusion, spatial_patch_fragmentation, path_b_scaling_and_cost",
              "&#9888; <code>outputs/tables/cross_scene_evaluation.json</code> &amp; <code>gis_vs_ai_summary.json</code> (e.g. HybridSN OA 92.4 &rarr; 55.1; FCLS boundary RMSE 0.28 vs homogeneous 0.004): <b>confirm with the tutor whether these come from real runs, synthetic set-ups or illustrative values before using them, and label them accordingly</b>"]),
          watch([
              "Results without interpretation are a lab log; interpretation without numbers is opinion. Pair them.",
              "&ldquo;Tests pass&rdquo; is verification of software, not validation of science. Say which one you mean.",
              "Never let a projected or illustrative number read like a measured one."]),
          sub("7.1", "Summary of Work Completed", 150, "Orient the reader: overall status against objectives; refer to Table 7.1."),
          table("7.1", "Objective-wise status", ["Objective", "Work done", "Status (done / partial / pending)", "Evidence (fig / table / test)"], 6),
          sub("7.2", "Data Pipeline Outputs", 200, "What the ingestion produced: corridors, cubes, overlays, tiles; refer to Figure 7.1."),
          figure("7.1", "Sample overlays for one corridor: RGB, CIR, NDRE (from the R2 overlays / WebGIS)", 62),
          sub("7.3", "Spectroscopy Engine Verification", 250, "Show the engine works and is fast enough; interpret an example spectrum.",
              ["what was tested and how", "latency result &amp; what made it faster", "example pixel: what the absorption features say"]),
          figure("7.2", "Example pixel spectrum: raw reflectance vs continuum-removed, with water-vapour windows masked", 60),
          table("7.2", "Test and latency summary", ["Component", "Tests passed", "Platform", "Latency / size", "Notes"], 4),
          sub("7.4", "WebGIS Platform Deployment", 250, "Describe the live platform as a user experiences it; refer to the screenshot.",
              ["what a user can do (click &rarr; spectrum, overlays, copilot)", "deployment &amp; performance observations"]),
          figure("7.3", "Screenshot of the WebGIS workstation: map, corridor selector, spectral curve dock", 70),
          sub("7.5", "Baseline Limitations and Domain Shift", 250, "Show where physical baselines and Western-trained models struggle. Only use numbers whose provenance is confirmed.",
              ["linear unmixing / SAM limitations seen", "cross-scene transfer result (if confirmed) and its caveats"]),
          figure("7.4", "Optional: cross-scene accuracy chart (only if provenance confirmed)", 55),
          sub("7.6", "Foundation Model Prototype Status", 150, "What exists in code, what was measured on CPU, what awaits GPU."),
          sub("7.7", "Discussion", 250, "Step back: what do the results mean against your objectives and the literature, and what are the limitations?",
              ["interpretation &amp; comparison with Ch 2", "limitations &amp; threats to validity"]),
          closer("Chapter 7", "1500")]
    P.append("".join(c7))

    # ---------------- CHAPTER 8 ----------------
    c8 = [chapter("8", "Conclusions and Future Work"),
          official("Conclusions and Future Work (maximum 300 words): Summary of key findings and progress achieved, limitations, remaining tasks, and proposed future work."),
          target(250, 290, "Prose (future work may be a short list) &middot; no new results, no figures &middot; citations normally not needed", "&frac34;&ndash;1", hard=300),
          talk([
              "If the panel remembers only three things from your report, what should they be?",
              "What can&rsquo;t the current system do yet, and why?",
              "What exactly will BTP-2 deliver, and in what order?"], 5),
          anchors([
              "pending: real BharatHSI-Bench-Mini patches &middot; AIRAWAT pre-training + ablations &middot; &lt; 15 MB ONNX student into WebGIS (onnxruntime-web) &middot; HysIS ingestion &middot; more EMIT corridors &middot; ground truth (e.g. Soil Health Card pairing)",
              "repo: <code>checklist.md</code> (open items), <code>docs/path_b_prototype_and_webgis_patch.md</code>"]),
          '<h3 class="sub">8.1&nbsp;&nbsp;Conclusions</h3><div class="subguide"><span class="w">~110 words</span> <span class="f">key findings &amp; progress achieved</span></div>', ruled(12),
          '<h3 class="sub">8.2&nbsp;&nbsp;Limitations</h3><div class="subguide"><span class="w">~60 words</span></div>', ruled(7),
          '<h3 class="sub">8.3&nbsp;&nbsp;Remaining Tasks and Future Work</h3><div class="subguide"><span class="w">~120 words</span> <span class="f">may be 3&ndash;5 bullets, ideally in BTP-2 order</span></div>', ruled(13),
          '<div class="closer"><div class="row"><b>Word tally:</b> 8.1 ___ + 8.2 ___ + 8.3 ___ = <b>_____ / 300 max</b></div>'
          f'<div class="row">{cb(" Discussed")} {cb(" Drafted")} {cb(" Recited")} {cb(" Typed")} {cb(" Under 300")}</div></div>']
    P.append("".join(c8))

    # ---------------- REFERENCES ----------------
    log_rows = "".join("<tr>" + "<td></td>" * 6 + "</tr>" for _ in range(30))
    P.append(chapter("R", "References") + official("References: Complete bibliographic details of all sources cited in the report, following a consistent referencing style.") + f"""
<div class="target"><div><span class="tag">FORMAT</span> IEEE numbered &middot; numbered in order of <b>first citation</b> in the text &middot; cite as [1], [2]&ndash;[4] &middot; single spacing allowed &middot; every cited source listed and every listed source cited</div></div>
<h3 class="sub">IEEE patterns (structure only, fill with real details)</h3>
<table class="info">
<tr><th style="width:26mm">Type</th><th>Pattern</th></tr>
<tr><td>Journal</td><td>[n] A. Author, B. Author, and C. Author, &ldquo;Title of article,&rdquo; <i>Abbrev. Journal</i>, vol. x, no. x, pp. xx&ndash;xx, Mon. Year, doi: &hellip;</td></tr>
<tr><td>Conference</td><td>[n] A. Author, &ldquo;Title of paper,&rdquo; in <i>Proc. Conference Name</i>, City, Country, Year, pp. xx&ndash;xx.</td></tr>
<tr><td>Dataset</td><td>[n] Organisation, &ldquo;Dataset title,&rdquo; Distributor, Year. doi/URL (accessed Mon. DD, YYYY).</td></tr>
<tr><td>Website / docs</td><td>[n] Organisation. &ldquo;Page title.&rdquo; Site name. URL (accessed Mon. DD, YYYY).</td></tr>
<tr><td>Software</td><td>[n] Author/Org., <i>Software name</i>, version x.y, Year. [Online]. Available: URL</td></tr>
</table>
<div class="watch"><div class="boxhead">TIP</div><ul><li>Use <b>Zotero</b> (free) + its Word plug-in with the IEEE style. It numbers, orders and formats automatically, and the data-provider DOIs import with one click.</li>
<li>Datasets must be cited too: AVIRIS-NG L2 (ORNL DAAC) and EMIT L2A (LP DAAC) each publish a recommended citation on their landing page.</li></ul></div>
<h3 class="sub">References Log: record every source as you read it</h3>
<table class="grid"><thead><tr><th style="width:7mm">#</th><th>First author, year</th><th>Short title</th><th>Venue / DOI</th><th style="width:16mm">Cited in &sect;</th><th style="width:14mm">Read &amp; verified</th></tr></thead><tbody>{log_rows}</tbody></table>
""")

    # ---------------- APPENDICES ----------------
    apps = [("A", "Source Code Repository Structure", "table: module/folder &rarr; purpose (we can generate this digitally from the repo; nothing to handwrite but the intro)"),
            ("B", "Worker API Endpoints", "table: endpoint &middot; method &middot; parameters &middot; returns"),
            ("C", "Additional Figures", "overlays/spectra for the remaining corridors"),
            ("D", "Test Suite Summary", "test files, counts, platform, date run")]
    app_html = "".join(f'<div class="slot"><div class="sh">Appendix {a}: {t} <span>&mdash; {h}</span></div>'
                       f'<div class="mini">Intro sentence(s), if any:</div>{ruled(3)}</div>' for a, t, h in apps)
    P.append(chapter("A", "Appendices") + official("Appendices (where applicable): Supplementary material, additional results, code details, questionnaires, etc.") +
             '<div class="target"><div><span class="tag">FORMAT</span> Each appendix starts on a new page, lettered A, B, C&hellip; and referred to from the main text (&ldquo;see Appendix B&rdquo;). Figures/tables inside are numbered A.1, B.1&hellip;</div></div>' + app_html)

    # ---------------- PARKING LOT ----------------
    P.append(wb_page("Questions parking lot", f"<p>Anything you want to ask the tutor, at any point. Tick when resolved.</p>{ruled(26, 'notes')}"))
    rec_rows = "".join(f"<tr><td>{s}</td>" + "<td></td>" + "".join("<td class='c'><span class='cb'></span></td>" for _ in range(3)) + "</tr>"
                       for s in ["Abstract", "Ch 1", "Ch 2", "Ch 3", "Ch 4", "Ch 5", "Ch 6", "Ch 7", "Ch 8", "Acknowledgement", "Declaration (AI statement)", "Appendix intros"])
    P.append(wb_page("Recitation log", f"""
<p>Track what has moved from paper to the Word file.</p>
<table class="info"><tr><th>Section</th><th style="width:28mm">Date recited</th><th style="width:16mm">Typed</th><th style="width:20mm">You reviewed the transcript</th><th style="width:16mm">Final</th></tr>{rec_rows}</table>
"""))

    body = "\n".join(P)
    return f"<!doctype html><html><head><meta charset='utf-8'><title>BTP-1 Report Workbook: Draft I</title><style>{CSS}</style></head><body>{body}</body></html>"


def main() -> None:
    html = build()
    OUT_HTML.write_text(html, encoding="utf-8")
    HTML(string=html, base_url=str(HERE)).write_pdf(OUT_PDF)
    print(f"wrote {OUT_PDF.relative_to(HERE.parents[1])}")


if __name__ == "__main__":
    main()
