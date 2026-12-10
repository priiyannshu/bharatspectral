/**
 * pdf_export.ts - Zero-Dependency Pure-TypeScript PDF 1.4 Vector Report Generator
 *
 * Directly builds a standards-compliant A4 portrait vector PDF (%PDF-1.4) with exact
 * byte-offset xref table, WinAnsi-safe Roman typography (0% Devanagari), multi-page
 * overflow pagination, 5-column KPI cards, and a vector FCLS stacked abundance bar.
 * Eliminates modal window.print() dialogs that block WebAudio voice playback.
 */

import { DiagnosticReportData } from "../types/copilot";
import { ensureRomanScript } from "./hinglish_transliterate";
import { buildReportMarkdown } from "./report_builder";
import { formatCorridorName } from "./corridor_names";

const PAGE_W = 595.28; // A4 width in pt
const PAGE_H = 841.89; // A4 height in pt
const MARGIN_X = 40;
const MARGIN_TOP = 40;
const MARGIN_BOTTOM = 46;
const CONTENT_W = PAGE_W - MARGIN_X * 2;

type PdfFontId = "F1" | "F2" | "F3" | "F4";

function rgb(r: number, g: number, b: number): string {
  return `${(r / 255).toFixed(3)} ${(g / 255).toFixed(3)} ${(b / 255).toFixed(3)}`;
}

function fmt(n: number): string {
  return Number(n.toFixed(2)).toString();
}

/**
 * Normalizes any string to pure ASCII/WinAnsi Roman text safe for PDF Type1 Standard 14 fonts.
 */
export function sanitizePdfRomanText(raw: string): string {
  const roman = ensureRomanScript(String(raw ?? ""));
  return roman
    .replace(/[\u2018\u2019\u201A]/g, "'")
    .replace(/[\u201C\u201D\u201E]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/\u00B7/g, " | ")
    .replace(/\u2022/g, "-")
    .replace(/\u00B0/g, " deg ")
    .replace(/\u2082/g, "2")
    .replace(/\u03A3/g, "Sum")
    .replace(/\u2265/g, ">=")
    .replace(/\u2264/g, "<=")
    .replace(/\u2192/g, "->")
    .replace(/\u00D7/g, "x")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapePdfString(text: string): string {
  return sanitizePdfRomanText(text)
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function estimateCharWidth(ch: string, font: PdfFontId, fontSize: number): number {
  if (font === "F3" || font === "F4") {
    return fontSize * 0.6;
  }
  const narrow = "ilIjtfr1|.,:;!'`()[] ";
  const wide = "MWQO@%#&";
  let factor = font === "F2" ? 0.56 : 0.52;
  if (narrow.includes(ch)) factor = font === "F2" ? 0.3 : 0.28;
  else if (wide.includes(ch)) factor = font === "F2" ? 0.8 : 0.76;
  else if (ch >= "A" && ch <= "Z") factor = font === "F2" ? 0.66 : 0.63;
  return fontSize * factor;
}

function estimateTextWidth(text: string, font: PdfFontId, fontSize: number): number {
  const clean = sanitizePdfRomanText(text);
  let w = 0;
  for (let i = 0; i < clean.length; i++) {
    w += estimateCharWidth(clean[i], font, fontSize);
  }
  return w;
}

function wrapText(text: string, font: PdfFontId, fontSize: number, maxWidth: number): string[] {
  const clean = sanitizePdfRomanText(text);
  if (!clean) return [];
  const words = clean.split(" ");
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (estimateTextWidth(candidate, font, fontSize) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      // Break ultra-long unspaced tokens if needed
      if (estimateTextWidth(word, font, fontSize) > maxWidth) {
        let slice = "";
        for (let i = 0; i < word.length; i++) {
          if (estimateTextWidth(slice + word[i], font, fontSize) > maxWidth && slice) {
            lines.push(slice);
            slice = word[i];
          } else {
            slice += word[i];
          }
        }
        current = slice;
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Vector canvas builder managing multiple A4 pages with top-down coordinates (y = 0 at top).
 */
class VectorPdfBuilder {
  private pages: string[][] = [];
  private currentOps: string[] = [];
  private cursorY = MARGIN_TOP;
  private reportTitleShort: string;
  private timestampStr: string;

  constructor(reportTitle: string, generatedAt?: number) {
    this.reportTitleShort = sanitizePdfRomanText(reportTitle).slice(0, 74);
    const dt = new Date(generatedAt || Date.now());
    this.timestampStr = sanitizePdfRomanText(dt.toISOString().replace("T", " ").slice(0, 16) + " UTC");
    this.startFirstPage();
  }

  private toPdfY(topY: number): number {
    return PAGE_H - topY;
  }

  private startFirstPage(): void {
    this.currentOps = [];
    this.pages.push(this.currentOps);
    this.cursorY = MARGIN_TOP;
  }

  public newPage(): void {
    this.currentOps = [];
    this.pages.push(this.currentOps);
    // Compact continuation header on pages 2+
    this.fillRect(0, 0, PAGE_W, 30, [11, 18, 32]);
    this.fillRect(0, 30, PAGE_W, 2, [0, 210, 255]);
    this.drawText("BHARATSPECTRAL | DIAGNOSTIC REPORT (CONT.)", MARGIN_X, 19, "F2", 7.5, [125, 211, 252]);
    this.drawTextRight(this.reportTitleShort, PAGE_W - MARGIN_X, 19, "F1", 7.5, [203, 213, 225]);
    this.cursorY = 48;
  }

  public getY(): number {
    return this.cursorY;
  }

  public setY(y: number): void {
    this.cursorY = y;
  }

  public advanceY(delta: number): void {
    this.cursorY += delta;
  }

  public ensureSpace(neededHeight: number): void {
    if (this.cursorY + neededHeight > PAGE_H - MARGIN_BOTTOM) {
      this.newPage();
    }
  }

  public fillRect(x: number, topY: number, w: number, h: number, color: [number, number, number]): void {
    const py = this.toPdfY(topY + h);
    this.currentOps.push(`q ${rgb(color[0], color[1], color[2])} rg ${fmt(x)} ${fmt(py)} ${fmt(w)} ${fmt(h)} re f Q`);
  }

  public strokeRect(
    x: number,
    topY: number,
    w: number,
    h: number,
    color: [number, number, number],
    lineWidth = 0.75
  ): void {
    const py = this.toPdfY(topY + h);
    this.currentOps.push(
      `q ${fmt(lineWidth)} w ${rgb(color[0], color[1], color[2])} RG ${fmt(x)} ${fmt(py)} ${fmt(w)} ${fmt(h)} re S Q`
    );
  }

  public drawRoundedRect(
    x: number,
    topY: number,
    w: number,
    h: number,
    r: number,
    fillColor?: [number, number, number],
    strokeColor?: [number, number, number],
    lineWidth = 0.75
  ): void {
    const rr = Math.min(r, w / 2, h / 2);
    const k = 0.55228475 * rr;
    const x0 = x;
    const x1 = x + w;
    const y0 = this.toPdfY(topY + h); // bottom in PDF coords
    const y1 = this.toPdfY(topY); // top in PDF coords

    const path = [
      `${fmt(x0 + rr)} ${fmt(y0)} m`,
      `${fmt(x1 - rr)} ${fmt(y0)} l`,
      `${fmt(x1 - rr + k)} ${fmt(y0)} ${fmt(x1)} ${fmt(y0 + rr - k)} ${fmt(x1)} ${fmt(y0 + rr)} c`,
      `${fmt(x1)} ${fmt(y1 - rr)} l`,
      `${fmt(x1)} ${fmt(y1 - rr + k)} ${fmt(x1 - rr + k)} ${fmt(y1)} ${fmt(x1 - rr)} ${fmt(y1)} c`,
      `${fmt(x0 + rr)} ${fmt(y1)} l`,
      `${fmt(x0 + rr - k)} ${fmt(y1)} ${fmt(x0)} ${fmt(y1 - rr + k)} ${fmt(x0)} ${fmt(y1 - rr)} c`,
      `${fmt(x0)} ${fmt(y0 + rr)} l`,
      `${fmt(x0)} ${fmt(y0 + rr - k)} ${fmt(x0 + rr - k)} ${fmt(y0)} ${fmt(x0 + rr)} ${fmt(y0)} c`,
      "h",
    ].join(" ");

    const cmds: string[] = ["q"];
    if (fillColor) cmds.push(`${rgb(fillColor[0], fillColor[1], fillColor[2])} rg`);
    if (strokeColor) {
      cmds.push(`${fmt(lineWidth)} w ${rgb(strokeColor[0], strokeColor[1], strokeColor[2])} RG`);
    }
    cmds.push(path);
    if (fillColor && strokeColor) cmds.push("B");
    else if (fillColor) cmds.push("f");
    else if (strokeColor) cmds.push("S");
    cmds.push("Q");
    this.currentOps.push(cmds.join(" "));
  }

  public drawLine(
    x1: number,
    topY1: number,
    x2: number,
    topY2: number,
    color: [number, number, number],
    lineWidth = 0.6
  ): void {
    this.currentOps.push(
      `q ${fmt(lineWidth)} w ${rgb(color[0], color[1], color[2])} RG ${fmt(x1)} ${fmt(
        this.toPdfY(topY1)
      )} m ${fmt(x2)} ${fmt(this.toPdfY(topY2))} l S Q`
    );
  }

  public drawCircle(
    cx: number,
    topCy: number,
    r: number,
    color: [number, number, number]
  ): void {
    const cy = this.toPdfY(topCy);
    const k = 0.55228475 * r;
    const ops = [
      `q ${rgb(color[0], color[1], color[2])} rg`,
      `${fmt(cx + r)} ${fmt(cy)} m`,
      `${fmt(cx + r)} ${fmt(cy + k)} ${fmt(cx + k)} ${fmt(cy + r)} ${fmt(cx)} ${fmt(cy + r)} c`,
      `${fmt(cx - k)} ${fmt(cy + r)} ${fmt(cx - r)} ${fmt(cy + k)} ${fmt(cx - r)} ${fmt(cy)} c`,
      `${fmt(cx - r)} ${fmt(cy - k)} ${fmt(cx - k)} ${fmt(cy - r)} ${fmt(cx)} ${fmt(cy - r)} c`,
      `${fmt(cx + k)} ${fmt(cy - r)} ${fmt(cx + r)} ${fmt(cy - k)} ${fmt(cx + r)} ${fmt(cy)} c`,
      "f Q",
    ].join(" ");
    this.currentOps.push(ops);
  }

  public drawText(
    text: string,
    x: number,
    baselineTopY: number,
    font: PdfFontId,
    fontSize: number,
    color: [number, number, number]
  ): void {
    const escaped = escapePdfString(text);
    if (!escaped) return;
    this.currentOps.push(
      `BT /${font} ${fmt(fontSize)} Tf ${rgb(color[0], color[1], color[2])} rg 1 0 0 1 ${fmt(x)} ${fmt(
        this.toPdfY(baselineTopY)
      )} Tm (${escaped}) Tj ET`
    );
  }

  public drawTextCenter(
    text: string,
    centerX: number,
    baselineTopY: number,
    font: PdfFontId,
    fontSize: number,
    color: [number, number, number]
  ): void {
    const w = estimateTextWidth(text, font, fontSize);
    this.drawText(text, centerX - w / 2, baselineTopY, font, fontSize, color);
  }

  public drawTextRight(
    text: string,
    rightX: number,
    baselineTopY: number,
    font: PdfFontId,
    fontSize: number,
    color: [number, number, number]
  ): void {
    const w = estimateTextWidth(text, font, fontSize);
    this.drawText(text, rightX - w, baselineTopY, font, fontSize, color);
  }

  public finalizeBytes(): Uint8Array {
    const totalPages = this.pages.length;

    // Append crisp footers to every page
    for (let i = 0; i < totalPages; i++) {
      this.currentOps = this.pages[i];
      const footerY = PAGE_H - 28;
      this.drawLine(MARGIN_X, footerY - 10, PAGE_W - MARGIN_X, footerY - 10, [226, 232, 240], 0.6);
      this.drawText(
        "BharatSpectral WebGIS | Grounded Hyperspectral Diagnostic Report",
        MARGIN_X,
        footerY,
        "F1",
        7.5,
        [100, 116, 139]
      );
      this.drawTextRight(
        `${this.timestampStr}  |  Page ${i + 1} of ${totalPages}`,
        PAGE_W - MARGIN_X,
        footerY,
        "F3",
        7.5,
        [100, 116, 139]
      );
    }

    // Object numbering:
    // 1: Catalog
    // 2: Pages
    // 3..6: Fonts (F1 Helvetica, F2 Helvetica-Bold, F3 Courier, F4 Courier-Bold)
    // 7..: For each page: content stream obj, then page obj
    const objects: string[] = [];
    const pageObjNums: number[] = [];

    objects.push(""); // 1: Catalog placeholder
    objects.push(""); // 2: Pages placeholder
    objects.push(
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
    );
    objects.push(
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"
    );
    objects.push(
      "<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>"
    );
    objects.push(
      "<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>"
    );

    const encoder = new TextEncoder();

    for (const ops of this.pages) {
      const streamBody = ops.join("\n");
      const streamByteLen = encoder.encode(streamBody).length;
      const contentObjNum = objects.length + 1;
      objects.push(`<< /Length ${streamByteLen} >>\nstream\n${streamBody}\nendstream`);

      const pageObjNum = objects.length + 1;
      pageObjNums.push(pageObjNum);
      objects.push(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmt(PAGE_W)} ${fmt(
          PAGE_H
        )}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R /F4 6 0 R >> >> /Contents ${contentObjNum} 0 R >>`
      );
    }

    objects[0] = "<< /Type /Catalog /Pages 2 0 R >>";
    objects[1] = `<< /Type /Pages /Kids [${pageObjNums
      .map((n) => `${n} 0 R`)
      .join(" ")}] /Count ${pageObjNums.length} >>`;

    // Assemble PDF bytes with exact UTF-8 byte offsets for xref
    const chunks: Uint8Array[] = [];
    let byteOffset = 0;
    const pushStr = (s: string) => {
      const b = encoder.encode(s);
      chunks.push(b);
      byteOffset += b.length;
    };

    pushStr("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");

    const offsets: number[] = [0]; // index 0 = free entry
    for (let i = 0; i < objects.length; i++) {
      offsets.push(byteOffset);
      pushStr(`${i + 1} 0 obj\n${objects[i]}\nendobj\n`);
    }

    const xrefOffset = byteOffset;
    pushStr(`xref\n0 ${objects.length + 1}\n`);
    pushStr("0000000000 65535 f \n");
    for (let i = 1; i < offsets.length; i++) {
      pushStr(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
    }

    pushStr(
      `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
    );

    const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (const c of chunks) {
      out.set(c, pos);
      pos += c.length;
    }
    return out;
  }
}

/**
 * Generates a complete, vector-drawn PDF 1.4 diagnostic report as Uint8Array.
 * Pure TypeScript, zero external dependencies, deterministic & unit-testable in Node/Vitest.
 */
export function buildDiagnosticReportPdfBytes(report: DiagnosticReportData): Uint8Array {
  const t = report.telemetrySnapshot;
  const title = sanitizePdfRomanText(report.title || "BharatSpectral Diagnostic Report");
  const badge = sanitizePdfRomanText(report.context_badge || "Full Hyperspectral Parcel Audit");
  const summary = sanitizePdfRomanText(report.executive_summary || "");

  const pdf = new VectorPdfBuilder(title, report.generatedAt);

  // 1. Dark-Navy / Cyan Brand Header Banner
  const titleLines = wrapText(title, "F2", 15, CONTENT_W - 10).slice(0, 2);
  const hasMeta = Boolean(t);
  const bannerH = 54 + titleLines.length * 18 + (hasMeta ? 24 : 8);

  pdf.fillRect(0, 0, PAGE_W, bannerH, [11, 18, 32]);
  pdf.fillRect(0, bannerH, PAGE_W, 3, [0, 210, 255]);

  pdf.drawText(
    "BHARATSPECTRAL  |  HYPERSPECTRAL DIAGNOSTIC INTELLIGENCE",
    MARGIN_X,
    24,
    "F2",
    8,
    [0, 210, 255]
  );

  // Context Badge Pill (top-right inside banner)
  const badgeW = Math.min(210, estimateTextWidth(badge, "F2", 7.5) + 16);
  pdf.drawRoundedRect(
    PAGE_W - MARGIN_X - badgeW,
    13,
    badgeW,
    16,
    4,
    [22, 34, 56],
    [0, 210, 255],
    0.6
  );
  pdf.drawTextCenter(badge, PAGE_W - MARGIN_X - badgeW / 2, 23.5, "F2", 7.5, [224, 247, 255]);

  let titleY = 44;
  for (const tl of titleLines) {
    pdf.drawText(tl, MARGIN_X, titleY, "F2", 15, [248, 250, 252]);
    titleY += 18;
  }

  if (t) {
    const parcelStr = sanitizePdfRomanText(
      `${formatCorridorName(t.coordinates.flightline_name)} (${t.coordinates.agro_ecological_zone})`
    );
    const coordsStr = `${Math.abs(t.coordinates.latitude).toFixed(4)} deg ${
      t.coordinates.latitude >= 0 ? "N" : "S"
    }, ${Math.abs(t.coordinates.longitude).toFixed(4)} deg ${
      t.coordinates.longitude >= 0 ? "E" : "W"
    }`;
    const sensorStr = sanitizePdfRomanText(
      `${t.sensor.name} | ${t.sensor.valid_bands_used || t.sensor.total_bands}/${
        t.sensor.total_bands
      } valid bands | ${t.sensor.ground_sampling_distance_m}m GSD`
    );
    pdf.drawText(`${parcelStr}  |  ${coordsStr}`, MARGIN_X, titleY + 3, "F1", 8.5, [203, 213, 225]);
    pdf.drawText(sensorStr, MARGIN_X, titleY + 15, "F3", 7.8, [148, 163, 184]);
  }

  pdf.setY(bannerH + 18);

  // 2. Left-Accented Executive Summary Callout Box
  if (summary) {
    const sumLines = wrapText(summary, "F1", 9.5, CONTENT_W - 26);
    const boxH = 26 + sumLines.length * 13.5;
    pdf.ensureSpace(boxH + 10);
    const topY = pdf.getY();

    pdf.drawRoundedRect(MARGIN_X, topY, CONTENT_W, boxH, 5, [244, 248, 252], [203, 213, 225], 0.6);
    pdf.fillRect(MARGIN_X, topY, 3.5, boxH, [2, 132, 199]);
    pdf.drawText("EXECUTIVE SUMMARY", MARGIN_X + 12, topY + 14, "F2", 8, [2, 132, 199]);

    let ly = topY + 28;
    for (const line of sumLines) {
      pdf.drawText(line, MARGIN_X + 12, ly, "F1", 9.5, [30, 41, 59]);
      ly += 13.5;
    }
    pdf.setY(topY + boxH + 14);
  }

  // 3. Quantitative Spectroscopy Snapshot (KPI Row + Vector FCLS Bar + Continuum Table + SAM)
  if (t) {
    const idx = t.narrowband_indices;
    const cont = t.continuum_diagnostics;
    const sub = t.subpixel_abundances;
    const sam = t.sam_classification;

    // 3a. 5-Column Narrowband Indices KPI Row
    pdf.ensureSpace(58);
    const kpiTop = pdf.getY();
    pdf.drawText("NARROWBAND SPECTRAL INDICES", MARGIN_X, kpiTop + 9, "F2", 8, [71, 85, 105]);

    const kpis = [
      { label: "NDRE", value: idx.ndre.toFixed(3), sub: "Nitrogen" },
      { label: "PRI", value: idx.pri.toFixed(3), sub: "Light Stress" },
      { label: "WBI", value: idx.wbi.toFixed(3), sub: "Hydration" },
      { label: "NDTI", value: idx.ndti.toFixed(3), sub: "Residue" },
      { label: "MTCI", value: idx.mtci.toFixed(2), sub: "Chl Slope" },
    ];
    const gap = 8;
    const cardW = (CONTENT_W - gap * 4) / 5;
    const cardY = kpiTop + 14;
    const cardH = 40;

    for (let i = 0; i < kpis.length; i++) {
      const cx = MARGIN_X + i * (cardW + gap);
      pdf.drawRoundedRect(cx, cardY, cardW, cardH, 5, [248, 250, 252], [203, 213, 225], 0.65);
      pdf.drawTextCenter(kpis[i].label, cx + cardW / 2, cardY + 12, "F4", 7.5, [100, 116, 139]);
      pdf.drawTextCenter(kpis[i].value, cx + cardW / 2, cardY + 26, "F4", 12, [15, 23, 42]);
      pdf.drawTextCenter(kpis[i].sub, cx + cardW / 2, cardY + 35.5, "F1", 6.8, [100, 116, 139]);
    }
    pdf.setY(cardY + cardH + 14);

    // 3b. Vector FCLS Sub-Pixel Stacked Color Bar
    pdf.ensureSpace(54);
    const fclsTop = pdf.getY();
    pdf.drawText("FCLS SUB-PIXEL FRACTIONAL ABUNDANCE", MARGIN_X, fclsTop + 9, "F2", 8, [71, 85, 105]);
    pdf.drawTextRight(
      `Shade: ${((sub.shade_fraction || 0) * 100).toFixed(1)}%  |  RMSE: ${sub.reconstruction_rmse.toFixed(4)}`,
      PAGE_W - MARGIN_X,
      fclsTop + 9,
      "F3",
      7.8,
      [71, 85, 105]
    );

    const barY = fclsTop + 15;
    const barH = 11;
    pdf.drawRoundedRect(MARGIN_X, barY, CONTENT_W, barH, 3, [226, 232, 240]);

    const segments: Array<{ label: string; frac: number; color: [number, number, number] }> = [
      { label: "Healthy", frac: Math.max(0, sub.healthy_crop_fraction), color: [16, 185, 129] },
      { label: "Stressed", frac: Math.max(0, sub.stressed_crop_fraction), color: [245, 158, 11] },
      { label: "Soil", frac: Math.max(0, sub.exposed_soil_fraction), color: [180, 83, 9] },
      { label: "Residue", frac: Math.max(0, sub.dry_residue_fraction), color: [234, 179, 8] },
      { label: "Water", frac: Math.max(0, sub.standing_water_fraction), color: [6, 182, 212] },
    ];
    const sumFrac = segments.reduce((a, s) => a + s.frac, 0) || 1;
    let segX = MARGIN_X;
    for (const seg of segments) {
      const segW = (seg.frac / sumFrac) * CONTENT_W;
      if (segW > 0.5) {
        pdf.fillRect(segX, barY, segW, barH, seg.color);
        segX += segW;
      }
    }
    pdf.strokeRect(MARGIN_X, barY, CONTENT_W, barH, [148, 163, 184], 0.5);

    // Legend row
    const legendY = barY + barH + 12;
    let legX = MARGIN_X;
    for (const seg of segments) {
      const pct = `${seg.label} ${(seg.frac * 100).toFixed(1)}%`;
      pdf.drawCircle(legX + 3, legendY - 2.5, 2.8, seg.color);
      pdf.drawText(pct, legX + 9, legendY, "F3", 7.8, [51, 65, 85]);
      legX += estimateTextWidth(pct, "F3", 7.8) + 20;
    }
    pdf.setY(legendY + 12);

    // 3c. Continuum Absorption Depths & SAM Classification Table
    const rows: Array<[string, string, string, string]> = [
      [
        "680 nm Chl-a Depth",
        `${cont.chlorophyll_depth_680nm.toFixed(3)} (AUC ${cont.chlorophyll_auc.toFixed(2)})`,
        "Red-Edge Inflection",
        `${cont.red_edge_inflection_nm.toFixed(1)} nm (${cont.red_edge_shift_nm >= 0 ? "+" : ""}${cont.red_edge_shift_nm.toFixed(1)} nm)`,
      ],
      [
        "970 nm H2O Depth",
        cont.water_depth_970nm.toFixed(3),
        "2100 nm Cellulose",
        cont.cellulose_depth_2100nm.toFixed(3),
      ],
      [
        "2200 nm Clay Al-OH",
        cont.clay_hydroxyl_depth_2200nm.toFixed(3),
        "SAM Confidence",
        `${sam.confidence_pct.toFixed(1)}% (${sam.spectral_angle_rad.toFixed(3)} rad)`,
      ],
    ];

    const rowH = 18;
    const tableH = rowH * (rows.length + 1);
    pdf.ensureSpace(tableH + 12);
    const tblTop = pdf.getY();
    const halfW = CONTENT_W / 2;
    const lblW = 104;

    for (let r = 0; r < rows.length; r++) {
      const ry = tblTop + r * rowH;
      const [l1, v1, l2, v2] = rows[r];
      pdf.fillRect(MARGIN_X, ry, lblW, rowH, [241, 245, 249]);
      pdf.fillRect(MARGIN_X + halfW, ry, lblW, rowH, [241, 245, 249]);
      pdf.strokeRect(MARGIN_X, ry, CONTENT_W, rowH, [203, 213, 225], 0.5);
      pdf.drawLine(MARGIN_X + lblW, ry, MARGIN_X + lblW, ry + rowH, [203, 213, 225], 0.5);
      pdf.drawLine(MARGIN_X + halfW, ry, MARGIN_X + halfW, ry + rowH, [203, 213, 225], 0.5);
      pdf.drawLine(
        MARGIN_X + halfW + lblW,
        ry,
        MARGIN_X + halfW + lblW,
        ry + rowH,
        [203, 213, 225],
        0.5
      );
      pdf.drawText(l1, MARGIN_X + 6, ry + 12, "F2", 7.8, [51, 65, 85]);
      pdf.drawText(v1, MARGIN_X + lblW + 6, ry + 12, "F3", 7.8, [15, 23, 42]);
      pdf.drawText(l2, MARGIN_X + halfW + 6, ry + 12, "F2", 7.8, [51, 65, 85]);
      pdf.drawText(v2, MARGIN_X + halfW + lblW + 6, ry + 12, "F3", 7.8, [15, 23, 42]);
    }

    // SAM Top Match full-width row
    const samRowY = tblTop + rows.length * rowH;
    pdf.fillRect(MARGIN_X, samRowY, lblW, rowH, [241, 245, 249]);
    pdf.strokeRect(MARGIN_X, samRowY, CONTENT_W, rowH, [203, 213, 225], 0.5);
    pdf.drawLine(MARGIN_X + lblW, samRowY, MARGIN_X + lblW, samRowY + rowH, [203, 213, 225], 0.5);
    pdf.drawText("SAM Top Match", MARGIN_X + 6, samRowY + 12, "F2", 7.8, [51, 65, 85]);
    pdf.drawText(
      sanitizePdfRomanText(sam.top_match).slice(0, 74),
      MARGIN_X + lblW + 6,
      samRowY + 12,
      "F4",
      8,
      [15, 23, 42]
    );

    pdf.setY(tblTop + tableH + 16);
  }

  // 4. Structured Diagnostic Sections
  for (const sec of report.sections || []) {
    const heading = sanitizePdfRomanText(sec.heading || "").toUpperCase();
    const items = (sec.items || []).map((it) => sanitizePdfRomanText(it)).filter(Boolean);
    if (!heading && items.length === 0) continue;

    // Ensure at least heading + first bullet stay together
    const firstLines = items.length > 0 ? wrapText(items[0], "F1", 9, CONTENT_W - 14) : [];
    pdf.ensureSpace(24 + firstLines.length * 12.5);

    const headY = pdf.getY();
    pdf.drawCircle(MARGIN_X + 3, headY + 6, 2.3, [2, 132, 199]);
    pdf.drawText(heading, MARGIN_X + 10, headY + 9, "F2", 9, [15, 23, 42]);
    pdf.drawLine(MARGIN_X, headY + 13, PAGE_W - MARGIN_X, headY + 13, [226, 232, 240], 0.6);
    pdf.setY(headY + 23);

    for (const item of items) {
      const wrapped = wrapText(item, "F1", 9, CONTENT_W - 14);
      const itemH = wrapped.length * 12.5 + 4;
      pdf.ensureSpace(itemH);
      let iy = pdf.getY();
      pdf.drawCircle(MARGIN_X + 4.5, iy - 3, 1.5, [100, 116, 139]);
      for (const wl of wrapped) {
        pdf.drawText(wl, MARGIN_X + 12, iy, "F1", 9, [30, 41, 59]);
        iy += 12.5;
      }
      pdf.setY(iy + 2);
    }
    pdf.advanceY(8);
  }

  // 5. Actionable Recommendations Callout Card
  const recs = (report.recommendations || []).map((r) => sanitizePdfRomanText(r)).filter(Boolean);
  if (recs.length > 0) {
    const wrappedRecs = recs.map((r) => wrapText(r, "F1", 9, CONTENT_W - 28));
    const totalLines = wrappedRecs.reduce((acc, ls) => acc + ls.length, 0);
    const estBoxH = 28 + totalLines * 12.5 + recs.length * 4;

    if (estBoxH <= PAGE_H - MARGIN_BOTTOM - 64) {
      pdf.ensureSpace(estBoxH + 8);
      const rTop = pdf.getY();
      pdf.drawRoundedRect(
        MARGIN_X,
        rTop,
        CONTENT_W,
        estBoxH,
        5,
        [240, 249, 255],
        [125, 211, 252],
        0.75
      );
      pdf.drawText("ACTIONABLE RECOMMENDATIONS", MARGIN_X + 12, rTop + 15, "F2", 8.5, [3, 105, 161]);
      let ry = rTop + 29;
      for (let i = 0; i < wrappedRecs.length; i++) {
        pdf.drawText(`${i + 1}.`, MARGIN_X + 12, ry, "F2", 8.5, [3, 105, 161]);
        for (const wl of wrappedRecs[i]) {
          pdf.drawText(wl, MARGIN_X + 24, ry, "F1", 9, [15, 23, 42]);
          ry += 12.5;
        }
        ry += 4;
      }
      pdf.setY(rTop + estBoxH + 10);
    } else {
      // Multi-page recommendations fallback
      pdf.ensureSpace(36);
      const rTop = pdf.getY();
      pdf.drawText("ACTIONABLE RECOMMENDATIONS", MARGIN_X, rTop + 10, "F2", 9, [3, 105, 161]);
      pdf.drawLine(MARGIN_X, rTop + 14, PAGE_W - MARGIN_X, rTop + 14, [125, 211, 252], 0.8);
      pdf.setY(rTop + 25);
      for (let i = 0; i < wrappedRecs.length; i++) {
        const blockH = wrappedRecs[i].length * 12.5 + 5;
        pdf.ensureSpace(blockH);
        let ry = pdf.getY();
        pdf.drawText(`${i + 1}.`, MARGIN_X + 4, ry, "F2", 8.5, [3, 105, 161]);
        for (const wl of wrappedRecs[i]) {
          pdf.drawText(wl, MARGIN_X + 18, ry, "F1", 9, [15, 23, 42]);
          ry += 12.5;
        }
        pdf.setY(ry + 4);
      }
    }
  }

  return pdf.finalizeBytes();
}

export function getDiagnosticReportFilename(
  report: DiagnosticReportData,
  ext: "pdf" | "md"
): string {
  const rawSlug =
    report.telemetrySnapshot?.coordinates.flightline_id ||
    report.title ||
    "bharatspectral-parcel";
  const slug = sanitizePdfRomanText(rawSlug)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64) || "bharatspectral-parcel";
  return `${slug}-diagnostic-report.${ext}`;
}

export function downloadDiagnosticReportPdf(report: DiagnosticReportData): string {
  const bytes = buildDiagnosticReportPdfBytes(report);
  const filename = getDiagnosticReportFilename(report, "pdf");
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return filename;
}

export function downloadDiagnosticReportMarkdown(report: DiagnosticReportData): string {
  const md = buildReportMarkdown(report);
  const filename = getDiagnosticReportFilename(report, "md");
  const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return filename;
}

export async function copyDiagnosticReportMarkdown(report: DiagnosticReportData): Promise<boolean> {
  const md = buildReportMarkdown(report);
  try {
    await navigator.clipboard.writeText(md);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = md;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      return true;
    } catch {
      return false;
    }
  }
}
