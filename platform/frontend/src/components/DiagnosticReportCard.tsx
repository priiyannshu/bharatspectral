/**
 * DiagnosticReportCard.tsx - Standalone Left-Side & In-Thread Hyperspectral Diagnostic Report Card
 *
 * Modes:
 * - variant="standalone": Fixed left-side smoky-glass card positioned cleanly to the left of the scene
 *   (keeping the scene centered and GeoPixelCallout on the right) with a top-right corner close (×) button.
 * - variant="thread": Compact-framed full report archived inside the expandable Spotlight thread,
 *   retaining Copy Markdown, Download .md, Print PDF, and an optional "Open on Left" action.
 */

import React, { useState } from "react";
import { Check, Copy, Download, FileDown, FileText, PanelLeftOpen, X } from "lucide-react";
import { DiagnosticReportData } from "../types/copilot";
import { ensureRomanScript } from "../lib/hinglish_transliterate";
import {
  copyDiagnosticReportMarkdown,
  downloadDiagnosticReportMarkdown,
  downloadDiagnosticReportPdf,
} from "../lib/pdf_export";
import { formatCorridorName } from "../lib/corridor_names";

interface DiagnosticReportCardProps {
  report: DiagnosticReportData;
  variant?: "standalone" | "thread";
  onClose?: () => void;
  onOpenStandalone?: () => void;
  hasColorbarAbove?: boolean;
}

export const DiagnosticReportCard: React.FC<DiagnosticReportCardProps> = ({
  report,
  variant = "thread",
  onClose,
  onOpenStandalone,
  hasColorbarAbove = false,
}) => {
  const [copied, setCopied] = useState(false);
  const t = report.telemetrySnapshot;
  const isStandalone = variant === "standalone";

  const handleCopyMarkdown = async () => {
    const ok = await copyDiagnosticReportMarkdown(report);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleDownloadMd = () => {
    downloadDiagnosticReportMarkdown(report);
  };

  const handleDownloadPdf = () => {
    downloadDiagnosticReportPdf(report);
  };

  const sub = t?.subpixel_abundances;
  const idx = t?.narrowband_indices;
  const cont = t?.continuum_diagnostics;
  const sam = t?.sam_classification;

  const pGreen = sub ? Math.round(sub.healthy_crop_fraction * 100) : 0;
  const pStressed = sub ? Math.round(sub.stressed_crop_fraction * 100) : 0;
  const pSoil = sub ? Math.round(sub.exposed_soil_fraction * 100) : 0;
  const pResidue = sub ? Math.round(sub.dry_residue_fraction * 100) : 0;
  const pWater = sub ? Math.round(sub.standing_water_fraction * 100) : 0;

  const reportBody = (
    <>
      {/* Executive Summary */}
      <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] border-l-2 border-l-[#00d2ff] px-3 py-2.5">
        <div className="font-mono text-[9.5px] uppercase tracking-wider text-[#00d2ff] mb-1">
          Executive Summary
        </div>
        <p className="text-[11.5px] leading-relaxed text-[#f4f4f6]/92">
          {ensureRomanScript(report.executive_summary)}
        </p>
      </div>

      {/* Quantitative Telemetry Overview (Grounded from Active Pixel) */}
      {t && idx && cont && sub && sam && (
        <div className="rounded-xl bg-white/[0.025] border border-white/[0.07] p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[9.5px] uppercase tracking-wider text-[#a1a1aa]">
              Quantitative Spectroscopy Snapshot
            </span>
            <span className="font-mono text-[9.5px] text-[#71717a] tabular-nums">
              {formatCorridorName(t.coordinates.flightline_name)}
            </span>
          </div>

          {/* 5-Column Narrowband Indices */}
          <div className="grid grid-cols-5 gap-1.5">
            {[
              { label: "NDRE", value: idx.ndre.toFixed(3) },
              { label: "PRI", value: idx.pri.toFixed(3) },
              { label: "WBI", value: idx.wbi.toFixed(3) },
              { label: "NDTI", value: idx.ndti.toFixed(3) },
              { label: "MTCI", value: idx.mtci.toFixed(2) },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-lg bg-white/[0.04] border border-white/[0.07] py-1.5 px-1 text-center"
              >
                <div className="font-mono text-[9px] text-[#71717a]">{item.label}</div>
                <div className="font-mono text-[11.5px] font-semibold text-[#f4f4f6] tabular-nums mt-0.5">
                  {item.value}
                </div>
              </div>
            ))}
          </div>

          {/* FCLS Stacked Abundance Bar + Breakdown */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between font-mono text-[9.5px] text-[#a1a1aa]">
              <span>FCLS Sub-Pixel Mix</span>
              <span className="tabular-nums text-[#71717a]">
                Shade {((sub.shade_fraction || 0) * 100).toFixed(1)}% · RMSE{" "}
                {sub.reconstruction_rmse.toFixed(4)}
              </span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-white/[0.06] overflow-hidden flex border border-white/[0.08]">
              {pGreen > 0 && <div style={{ width: `${pGreen}%` }} className="bg-emerald-500" />}
              {pStressed > 0 && <div style={{ width: `${pStressed}%` }} className="bg-amber-500" />}
              {pSoil > 0 && <div style={{ width: `${pSoil}%` }} className="bg-[#b45309]" />}
              {pResidue > 0 && <div style={{ width: `${pResidue}%` }} className="bg-yellow-400" />}
              {pWater > 0 && <div style={{ width: `${pWater}%` }} className="bg-cyan-500" />}
            </div>
            <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 font-mono text-[9.5px] text-[#a1a1aa] tabular-nums">
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                Healthy {(sub.healthy_crop_fraction * 100).toFixed(1)}%
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                Stressed {(sub.stressed_crop_fraction * 100).toFixed(1)}%
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-[#b45309]" />
                Soil {(sub.exposed_soil_fraction * 100).toFixed(1)}%
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-yellow-400" />
                Residue {(sub.dry_residue_fraction * 100).toFixed(1)}%
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-cyan-500" />
                Water {(sub.standing_water_fraction * 100).toFixed(1)}%
              </span>
            </div>
          </div>

          {/* Continuum Depths & SAM Match Compact Grid */}
          <div className="pt-2 border-t border-white/[0.06] grid grid-cols-2 gap-x-3 gap-y-1 text-[10px]">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[#71717a]">680 nm Chl-a</span>
              <span className="font-mono text-[#e4e4e7] tabular-nums">
                {cont.chlorophyll_depth_680nm.toFixed(3)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-1">
              <span className="text-[#71717a]">Red-Edge</span>
              <span className="font-mono text-[#e4e4e7] tabular-nums">
                {cont.red_edge_inflection_nm.toFixed(1)} nm
              </span>
            </div>
            <div className="flex items-center justify-between gap-1">
              <span className="text-[#71717a]">970 nm H₂O</span>
              <span className="font-mono text-[#e4e4e7] tabular-nums">
                {cont.water_depth_970nm.toFixed(3)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-1">
              <span className="text-[#71717a]">2100 nm Cell.</span>
              <span className="font-mono text-[#e4e4e7] tabular-nums">
                {cont.cellulose_depth_2100nm.toFixed(3)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-1">
              <span className="text-[#71717a]">2200 nm Clay</span>
              <span className="font-mono text-[#e4e4e7] tabular-nums">
                {cont.clay_hydroxyl_depth_2200nm.toFixed(3)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-1">
              <span className="text-[#71717a]">Chl AUC</span>
              <span className="font-mono text-[#e4e4e7] tabular-nums">
                {cont.chlorophyll_auc.toFixed(2)}
              </span>
            </div>
            <div className="col-span-2 pt-1 mt-0.5 border-t border-white/[0.06] flex items-center justify-between gap-2">
              <span className="text-[#71717a] shrink-0">SAM Match</span>
              <span className="font-mono text-[#f4f4f6] truncate tabular-nums text-right">
                {sam.top_match} · {sam.confidence_pct.toFixed(1)}% ({sam.spectral_angle_rad.toFixed(3)} rad)
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Structured Physical & Biochemical Sections */}
      {report.sections && report.sections.length > 0 && (
        <div className="space-y-3">
          {report.sections.map((sec, idxSec) => (
            <div key={idxSec} className="space-y-1.5">
              <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#e4e4e7] flex items-center gap-1.5">
                <span className="w-1 h-1 rounded-full bg-[#00d2ff]" />
                <span>{ensureRomanScript(sec.heading)}</span>
              </div>
              <ul className="space-y-1.5 pl-3.5 list-disc marker:text-[#71717a] text-[11.25px] text-[#d4d4d8] leading-relaxed">
                {(sec.items || []).map((item, j) => (
                  <li key={j}>{ensureRomanScript(item)}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {/* Actionable Recommendations */}
      {report.recommendations && report.recommendations.length > 0 && (
        <div className="rounded-xl bg-[#00d2ff]/[0.05] border border-[#00d2ff]/20 p-3 space-y-1.5">
          <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#00d2ff]">
            Actionable Recommendations
          </div>
          <ul className="space-y-1.5 pl-3.5 list-disc marker:text-[#00d2ff] text-[11.25px] text-[#e4e4e7] leading-relaxed">
            {report.recommendations.map((rec, idxRec) => (
              <li key={idxRec}>{ensureRomanScript(rec)}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );

  const exportBar = (
    <div className="flex items-center justify-between gap-1.5 flex-wrap no-print">
      <div className="flex items-center gap-1.5 flex-wrap">
        <button
          type="button"
          onClick={handleCopyMarkdown}
          className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.09] text-[10.5px] font-medium text-[#f4f4f6] flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          {copied ? (
            <Check className="w-3 h-3 text-emerald-400" />
          ) : (
            <Copy className="w-3 h-3 text-[#a1a1aa]" />
          )}
          <span>{copied ? "Copied" : "Copy Markdown"}</span>
        </button>

        <button
          type="button"
          onClick={handleDownloadMd}
          className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.09] text-[10.5px] font-medium text-[#f4f4f6] flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <Download className="w-3 h-3 text-[#a1a1aa]" />
          <span>Download .md</span>
        </button>

        <button
          type="button"
          onClick={handleDownloadPdf}
          className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.09] text-[10.5px] font-medium text-[#f4f4f6] flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <FileDown className="w-3 h-3 text-[#00d2ff]" />
          <span>Download PDF</span>
        </button>
      </div>

      {!isStandalone && onOpenStandalone && (
        <button
          type="button"
          onClick={onOpenStandalone}
          title="Open standalone report card on the left"
          className="px-2 py-1.5 rounded-lg bg-[#00d2ff]/10 hover:bg-[#00d2ff]/20 border border-[#00d2ff]/25 text-[10px] font-medium text-[#00d2ff] flex items-center gap-1 transition-colors cursor-pointer"
        >
          <PanelLeftOpen className="w-3 h-3" />
          <span>Pin Left</span>
        </button>
      )}
    </div>
  );

  // Standalone Left-Side Floating Report Card
  if (isStandalone) {
    const topPosClass = hasColorbarAbove ? "top-[146px]" : "top-[112px]";
    return (
      <aside
        aria-label="Diagnostic Report"
        className={`printable-report fixed left-4 ${topPosClass} bottom-[60px] z-20 w-[430px] xl:w-[456px] max-w-[calc(100vw-32px)] lg:max-w-[33vw] glass-surface rounded-2xl text-[#f4f4f6] flex flex-col overflow-hidden pointer-events-auto animate-subtle-in select-text`}
      >
        {/* Pinned Header with Top-Right Close Cross (×) */}
        <div className="px-4 pt-3.5 pb-3 border-b border-white/[0.08] flex items-start justify-between gap-2.5 shrink-0">
          <div className="min-w-0 space-y-1.5">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-[#00d2ff] shrink-0" />
              <h3 className="font-semibold text-[13px] text-[#f4f4f6] leading-snug">
                {ensureRomanScript(report.title)}
              </h3>
            </div>
            <div className="flex items-center gap-2 flex-wrap text-[10px] text-[#a1a1aa]">
              <span className="px-2 py-0.5 rounded-md bg-white/[0.07] border border-white/[0.1] text-[#e4e4e7] font-medium">
                {ensureRomanScript(report.context_badge || "Full Hyperspectral Parcel Audit")}
              </span>
              {t && (
                <span className="font-mono tabular-nums text-[#a1a1aa]">
                  {t.coordinates.latitude.toFixed(4)}°N, {t.coordinates.longitude.toFixed(4)}°E ·{" "}
                  {t.sensor.name.replace(" India", "")} ({t.sensor.total_bands}b ·{" "}
                  {t.sensor.ground_sampling_distance_m}m)
                </span>
              )}
            </div>
          </div>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              title="Close report card (stays saved in thread)"
              aria-label="Close report card"
              className="p-1.5 rounded-lg text-[#a1a1aa] hover:text-[#f4f4f6] hover:bg-white/[0.1] transition-colors cursor-pointer shrink-0 no-print"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Scrollable Full Report Content */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3.5 space-y-3.5">
          {reportBody}
        </div>

        {/* Pinned Footer with Copy / Download / Print */}
        <div className="px-4 py-2.5 border-t border-white/[0.08] bg-[#101217]/60 shrink-0 no-print">
          {exportBar}
        </div>
      </aside>
    );
  }

  // In-Thread Archived Report Card
  return (
    <div className="printable-report mt-2 rounded-xl bg-[#101217]/90 border border-white/[0.11] p-3.5 text-[11px] text-[#f4f4f6] space-y-3">
      {/* Report Header */}
      <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-white/[0.08]">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <FileText className="w-3.5 h-3.5 text-[#00d2ff] shrink-0" />
            <h4 className="font-semibold text-[12px] text-[#f4f4f6] leading-snug">
              {ensureRomanScript(report.title)}
            </h4>
          </div>
          <div className="flex items-center gap-2 flex-wrap text-[10px] text-[#a1a1aa]">
            <span className="px-1.5 py-0.5 rounded bg-white/[0.07] border border-white/[0.09] text-[#e4e4e7]">
              {ensureRomanScript(report.context_badge || "Full Hyperspectral Parcel Audit")}
            </span>
            {t && (
              <span className="font-mono tabular-nums text-[#71717a]">
                {t.coordinates.latitude.toFixed(4)}°N, {t.coordinates.longitude.toFixed(4)}°E ·{" "}
                {t.sensor.name.replace(" India", "")} ({t.sensor.total_bands}b)
              </span>
            )}
          </div>
        </div>
      </div>

      {reportBody}

      {/* Export Actions */}
      <div className="pt-2 border-t border-white/[0.08] no-print">{exportBar}</div>
    </div>
  );
};
