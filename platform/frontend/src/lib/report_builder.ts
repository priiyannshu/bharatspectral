/**
 * report_builder.ts - Diagnostic Report Normalization, Physics Enrichment, Markdown & Isolated PDF Print
 *
 * Guarantees that every rendered Diagnostic Report is genuinely substantive, grounded in live
 * pixel telemetry (never a thin "Uninitialized Parcel Audit" stub when telemetry is present),
 * and cleanly exportable via Copy Markdown, Download .md, or isolated single-report Print PDF.
 */

import { DiagnosticPayload } from "../types/spectroscopy";
import { DiagnosticReportData, DiagnosticReportSection } from "../types/copilot";
import { ensureRomanScript } from "./hinglish_transliterate";
import { formatCorridorName } from "./corridor_names";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isThinOrPlaceholderReport(
  title: string,
  badge: string,
  summary: string,
  sections: DiagnosticReportSection[]
): boolean {
  const combined = `${title} ${badge} ${summary} ${sections
    .map((s) => `${s.heading} ${(s.items || []).join(" ")}`)
    .join(" ")}`.toLowerCase();

  const looksUninitialized =
    combined.includes("uninitialized") ||
    combined.includes("awaiting pixel extraction") ||
    combined.includes("telemetry is uninitialized") ||
    combined.includes("no parcel selected") ||
    combined.includes("no telemetry");

  if (looksUninitialized) return true;

  const totalItems = sections.reduce(
    (acc, sec) => acc + (Array.isArray(sec.items) ? sec.items.filter((i) => String(i).trim().length > 0).length : 0),
    0
  );

  // Consider thin if fewer than 3 sections or fewer than 5 total bullet points
  return sections.length < 3 || totalItems < 5 || summary.trim().length < 90;
}

function buildGroundedSectionsFromTelemetry(t: DiagnosticPayload): DiagnosticReportSection[] {
  const idx = t.narrowband_indices;
  const cont = t.continuum_diagnostics;
  const sub = t.subpixel_abundances;
  const sam = t.sam_classification;

  const healthyPct = (sub.healthy_crop_fraction * 100).toFixed(1);
  const stressedPct = (sub.stressed_crop_fraction * 100).toFixed(1);
  const soilPct = (sub.exposed_soil_fraction * 100).toFixed(1);
  const residuePct = (sub.dry_residue_fraction * 100).toFixed(1);
  const waterPct = (sub.standing_water_fraction * 100).toFixed(1);
  const shadePct = ((sub.shade_fraction || 0) * 100).toFixed(1);

  const nStatus =
    idx.ndre >= 0.28
      ? "adequate canopy nitrogen (>= 0.28)"
      : idx.ndre >= 0.15
      ? "moderate / borderline canopy nitrogen (0.15–0.28)"
      : "low green chlorophyll / nitrogen deficit regime (< 0.15)";

  const priStatus =
    idx.pri < -0.05
      ? "elevated xanthophyll light/thermal stress (< -0.05)"
      : idx.pri < 0
      ? "mild photosynthetic downregulation (-0.05 to 0.00)"
      : "efficient photochemical light-use efficiency (>= 0.00)";

  const waterStatus =
    idx.wbi < 0.94
      ? "moisture deficit / canopy dehydration signal (< 0.94)"
      : idx.wbi <= 1.06
      ? "balanced canopy-surface hydration regime (0.94–1.06)"
      : "well-hydrated / high liquid-water retention (> 1.06)";

  const rmseStatus =
    sub.reconstruction_rmse < 0.02
      ? "tight linear unmixing fit (< 0.02)"
      : sub.reconstruction_rmse < 0.045
      ? "moderate nonlinear scattering residual (0.02–0.045)"
      : "elevated nonlinear/topographic residual (>= 0.045)";

  const clayStrength =
    cont.clay_hydroxyl_depth_2200nm > 0.35
      ? "strong"
      : cont.clay_hydroxyl_depth_2200nm >= 0.1
      ? "moderate"
      : "weak";

  const cellStrength =
    cont.cellulose_depth_2100nm > 0.35
      ? "strong"
      : cont.cellulose_depth_2100nm >= 0.1
      ? "moderate"
      : "weak";

  const topCandidates =
    sam.candidates && sam.candidates.length > 0
      ? sam.candidates
          .slice(0, 3)
          .map((c) => `${c.label} (${c.confidence_pct.toFixed(1)}%, ${c.spectral_angle_rad.toFixed(3)} rad)`)
          .join("; ")
      : `${sam.top_match} (${sam.confidence_pct.toFixed(1)}%, ${sam.spectral_angle_rad.toFixed(3)} rad)`;

  return [
    {
      heading: "Canopy Vigor, Chlorophyll & Red-Edge Diagnostics",
      items: [
        `NDRE measures ${idx.ndre.toFixed(3)}, indicating ${nStatus}, while MTCI is ${idx.mtci.toFixed(2)} across the red-edge chlorophyll gradient.`,
        `PRI is ${idx.pri.toFixed(3)}, reflecting ${priStatus} in the 531/570 nm xanthophyll region.`,
        `680 nm Chlorophyll-a continuum absorption depth is ${cont.chlorophyll_depth_680nm.toFixed(3)} (integrated AUC ${cont.chlorophyll_auc.toFixed(2)}).`,
        `Red-Edge inflection occurs at ${cont.red_edge_inflection_nm.toFixed(1)} nm (${cont.red_edge_shift_nm >= 0 ? "+" : ""}${cont.red_edge_shift_nm.toFixed(1)} nm shift from baseline), tracking chlorophyll concentration and leaf cellular scattering.`,
      ],
    },
    {
      heading: "Moisture Regime & 970 nm Hydration",
      items: [
        `Water Band Index (WBI = R900/R970) records ${idx.wbi.toFixed(3)}, consistent with a ${waterStatus}.`,
        `970 nm liquid-water continuum absorption depth is ${cont.water_depth_970nm.toFixed(3)} (0.03–0.15 represents physically normal foliar water absorption depth).`,
        `Standing surface water fraction resolves to ${waterPct}%, cleanly separated from ${shadePct}% photometric canopy/topographic shade.`,
      ],
    },
    {
      heading: "SWIR Soil Mineralogy & Surface Residue",
      items: [
        `2100 nm cellulose/lignin absorption depth is ${cont.cellulose_depth_2100nm.toFixed(3)} (${cellStrength}) paired with NDTI ${idx.ndti.toFixed(3)}, quantifying dry non-photosynthetic residue at ${residuePct}%.`,
        `2200 nm Al-OH clay hydroxyl depth measures ${cont.clay_hydroxyl_depth_2200nm.toFixed(3)} (${clayStrength}), characterizing clay mineral absorption across ${soilPct}% exposed soil.`,
        `Combined SWIR indicators ${
          sub.dry_residue_fraction > 0.25 || idx.ndti > 0.18
            ? "confirm elevated dry residue/lignocellulose surface cover"
            : sub.exposed_soil_fraction > 0.3
            ? "highlight prominent bare mineral soil exposure relative to active green canopy"
            : "show balanced soil and residue exposure within seasonal norms"
        }.`,
      ],
    },
    {
      heading: "Sub-Pixel FCLS Unmixing & SAM Identification",
      items: [
        `FCLS material apportionment (100% sum): Healthy Canopy ${healthyPct}%, Stressed Canopy ${stressedPct}%, Exposed Soil ${soilPct}%, Dry Residue ${residuePct}%, Standing Water ${waterPct}%.`,
        `Photometric shade is ${shadePct}% with FCLS linear reconstruction RMSE of ${sub.reconstruction_rmse.toFixed(4)} (${rmseStatus}).`,
        `Spectral Angle Mapper (SAM) top library matches: ${topCandidates}.`,
        `Sensor acquisition: ${t.sensor.name} (${t.sensor.valid_bands_used || t.sensor.total_bands}/${t.sensor.total_bands} valid bands, ${t.sensor.ground_sampling_distance_m}m GSD) in ${t.coordinates.agro_ecological_zone}.`,
      ],
    },
  ];
}

function buildGroundedRecommendationsFromTelemetry(t: DiagnosticPayload): string[] {
  const idx = t.narrowband_indices;
  const sub = t.subpixel_abundances;
  const recs: string[] = [];

  if (idx.ndre >= 0.28) {
    recs.push(
      `Canopy nitrogen is adequate (NDRE ${idx.ndre.toFixed(3)} >= 0.28); maintain current nutrient and irrigation scheduling while monitoring red-edge inflection (${t.continuum_diagnostics.red_edge_inflection_nm.toFixed(1)} nm) for seasonal drift.`
    );
  } else if (idx.ndre >= 0.15) {
    recs.push(
      `Moderate nitrogen/chlorophyll regime (NDRE ${idx.ndre.toFixed(3)}); inspect field chlorophyll status and evaluate split nitrogen top-dressing if the parcel is in active vegetative growth.`
    );
  } else {
    recs.push(
      `Low green chlorophyll signal (NDRE ${idx.ndre.toFixed(3)} < 0.15); verify whether the parcel is fallow, sparse alpine/arid terrain, or acutely nitrogen-deficient before applying inputs.`
    );
  }

  if (idx.wbi < 0.95) {
    recs.push(
      `WBI (${idx.wbi.toFixed(3)}) indicates canopy moisture stress; verify root-zone soil water content and prioritize supplemental irrigation.`
    );
  } else {
    recs.push(
      `Hydration metrics (WBI ${idx.wbi.toFixed(3)}, 970 nm depth ${t.continuum_diagnostics.water_depth_970nm.toFixed(3)}) indicate stable surface/foliar water balance; schedule routine 7–10 day re-checks.`
    );
  }

  if (sub.dry_residue_fraction > 0.25 || idx.ndti > 0.18) {
    recs.push(
      `Elevated dry residue/cellulose signature (NDTI ${idx.ndti.toFixed(3)}, 2100 nm depth ${t.continuum_diagnostics.cellulose_depth_2100nm.toFixed(3)}); prioritize in-situ mulching or mechanical incorporation rather than open burning.`
    );
  } else if (sub.exposed_soil_fraction > 0.3) {
    recs.push(
      `Prominent exposed soil (${(sub.exposed_soil_fraction * 100).toFixed(1)}%, 2200 nm clay depth ${t.continuum_diagnostics.clay_hydroxyl_depth_2200nm.toFixed(3)}); assess surface cover, erosion protection, or mineral mapping across adjacent pixels.`
    );
  } else {
    recs.push(
      `Surface residue (${(sub.dry_residue_fraction * 100).toFixed(1)}%) and bare soil (${(sub.exposed_soil_fraction * 100).toFixed(1)}%) are within normal bounds; switch to NDRE and NDTI layers to audit spatial gradients.`
    );
  }

  recs.push(
    `Sample 2–3 neighboring pixels across ${formatCorridorName(t.coordinates.flightline_name)} to distinguish parcel-scale anomalies from corridor-wide agro-ecological trends.`
  );

  return recs;
}

/**
 * Normalizes a renderDiagnosticReport tool payload and guarantees a rich, telemetry-grounded report.
 */
export function buildEnrichedDiagnosticReport(
  rawArgs: Record<string, unknown>,
  telemetry: DiagnosticPayload | null
): DiagnosticReportData {
  const rawTitle = ensureRomanScript(String(rawArgs.title || "").trim());
  const rawBadge = ensureRomanScript(String(rawArgs.context_badge || "").trim());
  const rawSummary = ensureRomanScript(String(rawArgs.executive_summary || "").trim());
  const rawSections: DiagnosticReportSection[] = Array.isArray(rawArgs.sections)
    ? (rawArgs.sections as any[])
        .filter((s) => s && typeof s === "object" && (s.heading || Array.isArray(s.items)))
        .map((s) => ({
          heading: ensureRomanScript(String(s.heading || "Diagnostic Findings")),
          items: Array.isArray(s.items)
            ? s.items.map((it: any) => ensureRomanScript(String(it || "").trim())).filter(Boolean)
            : [],
        }))
        .filter((s) => s.items.length > 0)
    : [];
  const rawRecs: string[] = Array.isArray(rawArgs.recommendations)
    ? (rawArgs.recommendations as any[])
        .map((r) => ensureRomanScript(String(r || "").trim()))
        .filter(Boolean)
    : [];

  const id = `rep-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const generatedAt = Date.now();

  if (!telemetry) {
    return {
      id,
      title: rawTitle || "Hyperspectral Diagnostic Report",
      context_badge: rawBadge || "Physical Parcel Diagnostic",
      executive_summary:
        rawSummary ||
        "No calibrated pixel telemetry was active at report generation time. Select any pixel inside a calibrated swath to generate a full biochemical diagnostic audit.",
      sections: rawSections,
      recommendations: rawRecs,
      telemetrySnapshot: null,
      generatedAt,
    };
  }

  const thinOrBad = isThinOrPlaceholderReport(rawTitle, rawBadge, rawSummary, rawSections);
  const corridorShort = formatCorridorName(telemetry.coordinates.flightline_name);
  const idx = telemetry.narrowband_indices;
  const sub = telemetry.subpixel_abundances;
  const sam = telemetry.sam_classification;

  if (thinOrBad) {
    const groundedSummary = `Calibrated ${telemetry.sensor.name} reflectance (${
      telemetry.sensor.valid_bands_used || telemetry.sensor.total_bands
    }/${telemetry.sensor.total_bands} valid bands, ${telemetry.sensor.ground_sampling_distance_m}m GSD) at ${telemetry.coordinates.latitude.toFixed(
      4
    )}°N, ${telemetry.coordinates.longitude.toFixed(4)}°E in ${corridorShort} (${
      telemetry.coordinates.agro_ecological_zone
    }) records NDRE ${idx.ndre.toFixed(3)}, PRI ${idx.pri.toFixed(3)}, WBI ${idx.wbi.toFixed(
      3
    )}, and NDTI ${idx.ndti.toFixed(3)}. FCLS sub-pixel unmixing resolves ${(
      sub.healthy_crop_fraction * 100
    ).toFixed(1)}% healthy canopy, ${(sub.stressed_crop_fraction * 100).toFixed(1)}% stressed canopy, ${(
      sub.exposed_soil_fraction * 100
    ).toFixed(1)}% exposed soil, ${(sub.dry_residue_fraction * 100).toFixed(
      1
    )}% dry residue, and ${(sub.standing_water_fraction * 100).toFixed(1)}% standing water with ${(
      (sub.shade_fraction || 0) * 100
    ).toFixed(1)}% shade (RMSE ${sub.reconstruction_rmse.toFixed(4)}). Top Spectral Angle Mapper match is "${
      sam.top_match
    }" (${sam.confidence_pct.toFixed(1)}% confidence, ${sam.spectral_angle_rad.toFixed(3)} rad).`;

    return {
      id,
      title:
        rawTitle && !rawTitle.toLowerCase().includes("uninitialized")
          ? rawTitle
          : `${corridorShort} — Hyperspectral Diagnostic Report`,
      context_badge:
        rawBadge && !rawBadge.toLowerCase().includes("uninitialized")
          ? rawBadge
          : "Full Hyperspectral Parcel Audit",
      executive_summary: groundedSummary,
      sections: buildGroundedSectionsFromTelemetry(telemetry),
      recommendations:
        rawRecs.length >= 3 && !rawRecs.join(" ").toLowerCase().includes("inspect tool")
          ? rawRecs
          : buildGroundedRecommendationsFromTelemetry(telemetry),
      telemetrySnapshot: telemetry,
      generatedAt,
    };
  }

  return {
    id,
    title: rawTitle || `${corridorShort} — Hyperspectral Diagnostic Report`,
    context_badge: rawBadge || "Full Hyperspectral Parcel Audit",
    executive_summary: rawSummary,
    sections: rawSections,
    recommendations: rawRecs.length > 0 ? rawRecs : buildGroundedRecommendationsFromTelemetry(telemetry),
    telemetrySnapshot: telemetry,
    generatedAt,
  };
}

export function buildReportMarkdown(report: DiagnosticReportData): string {
  const t = report.telemetrySnapshot;
  const lines: string[] = [];
  lines.push(`# ${ensureRomanScript(report.title)}`);
  lines.push(`**Diagnostic Type:** ${ensureRomanScript(report.context_badge)}`);
  if (t) {
    lines.push(
      `**Parcel:** ${t.coordinates.flightline_name} (${t.coordinates.agro_ecological_zone})`
    );
    lines.push(
      `**Coordinates:** ${t.coordinates.latitude.toFixed(4)}°N, ${t.coordinates.longitude.toFixed(4)}°E`
    );
    lines.push(
      `**Sensor:** ${t.sensor.name} · ${t.sensor.valid_bands_used || t.sensor.total_bands}/${
        t.sensor.total_bands
      } valid bands · ${t.sensor.ground_sampling_distance_m}m GSD`
    );
  }
  lines.push("");
  lines.push("## Executive Summary");
  lines.push(ensureRomanScript(report.executive_summary));
  lines.push("");

  if (t) {
    const idx = t.narrowband_indices;
    const cont = t.continuum_diagnostics;
    const sub = t.subpixel_abundances;
    const sam = t.sam_classification;

    lines.push("## Quantitative Telemetry Snapshot");
    lines.push("| Metric | Value |");
    lines.push("| --- | --- |");
    lines.push(`| NDRE (Nitrogen / Red-Edge) | ${idx.ndre.toFixed(3)} |`);
    lines.push(`| PRI (Photochemical Efficiency) | ${idx.pri.toFixed(3)} |`);
    lines.push(`| WBI (Water Band Index) | ${idx.wbi.toFixed(3)} |`);
    lines.push(`| NDTI (Dry Residue / Tillage) | ${idx.ndti.toFixed(3)} |`);
    lines.push(`| MTCI (Terrestrial Chlorophyll) | ${idx.mtci.toFixed(2)} |`);
    lines.push(
      `| 680 nm Chl-a Continuum Depth | ${cont.chlorophyll_depth_680nm.toFixed(3)} (AUC ${cont.chlorophyll_auc.toFixed(2)}) |`
    );
    lines.push(
      `| Red-Edge Inflection | ${cont.red_edge_inflection_nm.toFixed(1)} nm (${
        cont.red_edge_shift_nm >= 0 ? "+" : ""
      }${cont.red_edge_shift_nm.toFixed(1)} nm) |`
    );
    lines.push(`| 970 nm H2O Continuum Depth | ${cont.water_depth_970nm.toFixed(3)} |`);
    lines.push(`| 2100 nm Cellulose Depth | ${cont.cellulose_depth_2100nm.toFixed(3)} |`);
    lines.push(`| 2200 nm Al-OH Clay Depth | ${cont.clay_hydroxyl_depth_2200nm.toFixed(3)} |`);
    lines.push(
      `| FCLS Sub-Pixel Mix | Healthy ${(sub.healthy_crop_fraction * 100).toFixed(1)}% · Stressed ${(
        sub.stressed_crop_fraction * 100
      ).toFixed(1)}% · Soil ${(sub.exposed_soil_fraction * 100).toFixed(1)}% · Residue ${(
        sub.dry_residue_fraction * 100
      ).toFixed(1)}% · Water ${(sub.standing_water_fraction * 100).toFixed(1)}% · Shade ${(
        (sub.shade_fraction || 0) * 100
      ).toFixed(1)}% |`
    );
    lines.push(`| FCLS Residual RMSE | ${sub.reconstruction_rmse.toFixed(4)} |`);
    lines.push(
      `| SAM Top Match | ${sam.top_match} (${sam.confidence_pct.toFixed(1)}%, ${sam.spectral_angle_rad.toFixed(3)} rad) |`
    );
    lines.push("");
  }

  for (const sec of report.sections || []) {
    lines.push(`## ${ensureRomanScript(sec.heading)}`);
    for (const item of sec.items || []) {
      lines.push(`- ${ensureRomanScript(item)}`);
    }
    lines.push("");
  }

  if (report.recommendations && report.recommendations.length > 0) {
    lines.push("## Actionable Recommendations");
    for (const rec of report.recommendations) {
      lines.push(`- ${ensureRomanScript(rec)}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

/**
 * Prints ONLY this single report cleanly via a hidden offscreen iframe (zero map/UI artifacts).
 */
export function printDiagnosticReport(report: DiagnosticReportData): void {
  const t = report.telemetrySnapshot;
  const title = escapeHtml(ensureRomanScript(report.title));
  const badge = escapeHtml(ensureRomanScript(report.context_badge || "Full Hyperspectral Parcel Audit"));
  const summary = escapeHtml(ensureRomanScript(report.executive_summary));

  const metaHtml = t
    ? `<div class="meta">
        <span><strong>Parcel:</strong> ${escapeHtml(t.coordinates.flightline_name)} (${escapeHtml(
        t.coordinates.agro_ecological_zone
      )})</span>
        <span><strong>Coords:</strong> ${t.coordinates.latitude.toFixed(4)}°N, ${t.coordinates.longitude.toFixed(
        4
      )}°E</span>
        <span><strong>Sensor:</strong> ${escapeHtml(t.sensor.name)} · ${
        t.sensor.valid_bands_used || t.sensor.total_bands
      }/${t.sensor.total_bands} bands · ${t.sensor.ground_sampling_distance_m}m GSD</span>
      </div>`
    : "";

  const telemetryHtml = t
    ? `<div class="telemetry-grid">
        <div class="kpi"><div class="kpi-l">NDRE</div><div class="kpi-v">${t.narrowband_indices.ndre.toFixed(
          3
        )}</div></div>
        <div class="kpi"><div class="kpi-l">PRI</div><div class="kpi-v">${t.narrowband_indices.pri.toFixed(
          3
        )}</div></div>
        <div class="kpi"><div class="kpi-l">WBI</div><div class="kpi-v">${t.narrowband_indices.wbi.toFixed(
          3
        )}</div></div>
        <div class="kpi"><div class="kpi-l">NDTI</div><div class="kpi-v">${t.narrowband_indices.ndti.toFixed(
          3
        )}</div></div>
        <div class="kpi"><div class="kpi-l">MTCI</div><div class="kpi-v">${t.narrowband_indices.mtci.toFixed(
          2
        )}</div></div>
      </div>
      <table>
        <tbody>
          <tr><td>680 nm Chl-a Depth</td><td>${t.continuum_diagnostics.chlorophyll_depth_680nm.toFixed(
            3
          )} (AUC ${t.continuum_diagnostics.chlorophyll_auc.toFixed(
        2
      )})</td><td>Red-Edge Inflection</td><td>${t.continuum_diagnostics.red_edge_inflection_nm.toFixed(
        1
      )} nm (${t.continuum_diagnostics.red_edge_shift_nm >= 0 ? "+" : ""}${t.continuum_diagnostics.red_edge_shift_nm.toFixed(
        1
      )} nm)</td></tr>
          <tr><td>970 nm H2O Depth</td><td>${t.continuum_diagnostics.water_depth_970nm.toFixed(
            3
          )}</td><td>2100 nm Cellulose / 2200 nm Clay</td><td>${t.continuum_diagnostics.cellulose_depth_2100nm.toFixed(
        3
      )} / ${t.continuum_diagnostics.clay_hydroxyl_depth_2200nm.toFixed(3)}</td></tr>
          <tr><td>FCLS Sub-Pixel Mix</td><td colspan="3">Healthy ${(
            t.subpixel_abundances.healthy_crop_fraction * 100
          ).toFixed(1)}% · Stressed ${(t.subpixel_abundances.stressed_crop_fraction * 100).toFixed(
        1
      )}% · Soil ${(t.subpixel_abundances.exposed_soil_fraction * 100).toFixed(1)}% · Residue ${(
        t.subpixel_abundances.dry_residue_fraction * 100
      ).toFixed(1)}% · Water ${(t.subpixel_abundances.standing_water_fraction * 100).toFixed(
        1
      )}% · Shade ${((t.subpixel_abundances.shade_fraction || 0) * 100).toFixed(
        1
      )}% · RMSE ${t.subpixel_abundances.reconstruction_rmse.toFixed(4)}</td></tr>
          <tr><td>SAM Top Match</td><td colspan="3">${escapeHtml(
            t.sam_classification.top_match
          )} (${t.sam_classification.confidence_pct.toFixed(
        1
      )}% · ${t.sam_classification.spectral_angle_rad.toFixed(3)} rad)</td></tr>
        </tbody>
      </table>`
    : "";

  const sectionsHtml = (report.sections || [])
    .map(
      (sec) => `<section>
        <h2>${escapeHtml(ensureRomanScript(sec.heading))}</h2>
        <ul>${(sec.items || [])
          .map((item) => `<li>${escapeHtml(ensureRomanScript(item))}</li>`)
          .join("")}</ul>
      </section>`
    )
    .join("");

  const recsHtml =
    report.recommendations && report.recommendations.length > 0
      ? `<section class="recs">
          <h2>Actionable Recommendations</h2>
          <ul>${report.recommendations
            .map((r) => `<li>${escapeHtml(ensureRomanScript(r))}</li>`)
            .join("")}</ul>
        </section>`
      : "";

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>${title}</title>
<style>
  @page { margin: 16mm; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif; color: #111827; font-size: 11px; line-height: 1.5; margin: 0; }
  header { border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 14px; }
  .brand { font-size: 9px; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; color: #0284c7; }
  h1 { font-size: 17px; margin: 4px 0 6px; color: #0f172a; }
  .badge { display: inline-block; font-size: 9.5px; font-weight: 600; background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 4px; padding: 2px 7px; color: #334155; }
  .meta { margin-top: 8px; display: flex; flex-wrap: wrap; gap: 8px 18px; font-size: 10px; color: #475569; }
  .summary { background: #f8fafc; border-left: 3px solid #0284c7; padding: 9px 12px; margin: 12px 0; font-size: 11.2px; }
  .telemetry-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin: 12px 0; }
  .kpi { border: 1px solid #e2e8f0; border-radius: 6px; padding: 6px 8px; text-align: center; }
  .kpi-l { font-size: 9px; color: #64748b; font-family: ui-monospace, monospace; }
  .kpi-v { font-size: 13px; font-weight: 700; color: #0f172a; font-family: ui-monospace, monospace; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; margin: 10px 0 14px; font-size: 10px; }
  td { border: 1px solid #e2e8f0; padding: 5px 8px; }
  td:nth-child(odd) { font-weight: 600; color: #334155; background: #f8fafc; width: 22%; }
  section { margin-bottom: 12px; page-break-inside: avoid; }
  h2 { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: #0f172a; border-bottom: 1px solid #e2e8f0; padding-bottom: 3px; margin: 0 0 6px; }
  ul { margin: 0; padding-left: 16px; }
  li { margin-bottom: 4px; color: #1f2937; }
  .recs { background: #f0f9ff; border: 1px solid #bae6fd; border-radius: 6px; padding: 9px 12px; }
  .recs h2 { border-bottom-color: #bae6fd; color: #0369a1; }
  footer { margin-top: 16px; padding-top: 8px; border-top: 1px solid #e2e8f0; font-size: 9px; color: #64748b; display: flex; justify-content: space-between; }
</style>
</head>
<body>
  <header>
    <div class="brand">BharatSpectral · Hyperspectral Diagnostic Intelligence</div>
    <h1>${title}</h1>
    <span class="badge">${badge}</span>
    ${metaHtml}
  </header>
  <div class="summary">${summary}</div>
  ${telemetryHtml}
  ${sectionsHtml}
  ${recsHtml}
  <footer>
    <span>Generated by BharatSpectral WebGIS</span>
    <span>${new Date(report.generatedAt || Date.now()).toLocaleString()}</span>
  </footer>
</body>
</html>`;

  try {
    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc || !iframe.contentWindow) {
      document.body.removeChild(iframe);
      window.print();
      return;
    }

    doc.open();
    doc.write(html);
    doc.close();

    window.setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        window.setTimeout(() => {
          if (iframe.parentNode) {
            iframe.parentNode.removeChild(iframe);
          }
        }, 1200);
      }
    }, 120);
  } catch {
    window.print();
  }
}
