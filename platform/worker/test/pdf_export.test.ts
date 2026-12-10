import { describe, it, expect } from "vitest";
import {
  buildDiagnosticReportPdfBytes,
  getDiagnosticReportFilename,
} from "../../frontend/src/lib/pdf_export";
import type { DiagnosticReportData } from "../../frontend/src/types/copilot";

const SAMPLE_REPORT: DiagnosticReportData = {
  id: "rep-1",
  title: "Vidarbha Wardha Cotton — Hyperspectral Diagnostic Report",
  context_badge: "Full Hyperspectral Parcel Audit",
  executive_summary:
    "Calibrated AVIRIS-NG India reflectance (360/425 valid bands at 4.8m GSD) sampled at 20.7512°N, 78.6014°E in the Deccan Plateau records NDRE 0.220 (moderate nitrogen), PRI -0.030, and WBI 0.990. FCLS resolves 52.0% healthy canopy, 18.0% stressed canopy, 14.0% exposed soil, and 16.0% dry residue with 12.0% photometric shade (RMSE 0.0090).",
  sections: [
    {
      heading: "Canopy Vigor, Chlorophyll & Red-Edge Diagnostics",
      items: [
        "NDRE measures 0.220, indicating moderate canopy nitrogen, paired with MTCI 1.40 across the red-edge chlorophyll gradient.",
        "PRI is -0.030, reflecting mild photosynthetic downregulation in the 531/570 nm xanthophyll bands.",
        "680 nm Chlorophyll-a continuum depth measures 0.410 (AUC 15.10) with Red-Edge inflection at 718.2 nm (-1.8 nm shift).",
      ],
    },
    {
      heading: "Moisture Regime & 970 nm Hydration",
      items: [
        "Water Band Index (WBI = R900/R970) is 0.990, consistent with balanced canopy hydration.",
        "970 nm liquid-water continuum depth is 0.080, within normal foliar hydration bounds.",
        "Standing surface water resolves at 0.0%, decoupled cleanly from 12.0% topographic/canopy shade.",
      ],
    },
    {
      heading: "SWIR Soil Mineralogy & Surface Residue",
      items: [
        "2100 nm cellulose/lignin absorption depth is 0.160 alongside NDTI 0.210, quantifying 16.0% dry crop residue.",
        "2200 nm Al-OH clay hydroxyl depth measures 0.190, characterizing Vertisol smectite exposure across 14.0% bare soil.",
        "Combined SWIR absorption features confirm moderate soil-residue balance.",
      ],
    },
    {
      heading: "Sub-Pixel FCLS Mixture & SAM Library Identification",
      items: [
        "FCLS fractions sum to 100%: Healthy 52.0%, Stressed 18.0%, Soil 14.0%, Residue 16.0%, Water 0.0%.",
        "Photometric shade accounts for 12.0% with linear unmixing residual RMSE of 0.0090 (tight linear fit).",
        "Spectral Angle Mapper identifies Gossypium hirsutum (Cotton Canopy) at 95.8% confidence (0.052 rad).",
      ],
    },
    {
      heading: "Sensor Fidelity & Agro-Ecological Context (Devanagari Guard: खेत की रिपोर्ट)",
      items: [
        "AVIRIS-NG airborne swath provides 4.8m ground sampling distance across 380-2510 nm with H2O windows masked.",
        "Deccan Plateau Vertisol corridor exhibits characteristic clay hydroxyl absorption near 2200 nm.",
        "Repeat multi-parcel sampling across the swath separates local irrigation anomalies from regional stress trends.",
        "Long paragraph pagination verification: " +
          "Calibrated bottom-of-atmosphere reflectance spectra across VNIR and SWIR diagnostic absorption bands enable deterministic continuum removal, linear spectral unmixing, and non-invasive agronomic field advisory without modal print interruption. ".repeat(
            6
          ),
      ],
    },
  ],
  recommendations: [
    "Apply targeted split nitrogen top-dressing within 48-72 hours where NDRE falls below 0.28.",
    "Maintain current irrigation cadence and re-verify WBI and 970 nm absorption depth in 7 days.",
    "Retain dry crop residue as in-situ mulch rather than open burning to preserve soil moisture.",
    "Cross-check 2-3 adjacent parcels in NDRE and NDTI band modes to verify corridor-wide spatial uniformity.",
  ],
  telemetrySnapshot: {
    sensor: {
      name: "AVIRIS-NG India",
      platform: "Airborne",
      total_bands: 425,
      valid_bands_used: 360,
      wavelength_range_nm: [380, 2510],
      ground_sampling_distance_m: 4.8,
    },
    coordinates: {
      latitude: 20.7512,
      longitude: 78.6014,
      agro_ecological_zone: "Deccan Plateau",
      flightline_id: "vidarbha_wardha_cotton",
      flightline_name: "Vidarbha Wardha Cotton",
    },
    spectral_curve: {
      wavelengths: [400, 680, 790],
      reflectance: [0.05, 0.04, 0.45],
      hull_reflectance: [0.05, 0.24, 0.45],
      continuum_removed: [1.0, 0.17, 1.0],
      masked_windows: [[1350, 1450]],
    },
    narrowband_indices: { ndre: 0.22, pri: -0.03, wbi: 0.99, ndti: 0.21, mtci: 1.4 },
    continuum_diagnostics: {
      chlorophyll_depth_680nm: 0.41,
      chlorophyll_auc: 15.1,
      red_edge_inflection_nm: 718.2,
      red_edge_shift_nm: -1.8,
      cellulose_depth_2100nm: 0.16,
      clay_hydroxyl_depth_2200nm: 0.19,
      water_depth_970nm: 0.08,
    },
    subpixel_abundances: {
      healthy_crop_fraction: 0.52,
      stressed_crop_fraction: 0.18,
      exposed_soil_fraction: 0.14,
      dry_residue_fraction: 0.16,
      standing_water_fraction: 0.0,
      shade_fraction: 0.12,
      reconstruction_rmse: 0.009,
    },
    sam_classification: {
      top_match: "Gossypium hirsutum (Cotton Canopy)",
      spectral_angle_rad: 0.052,
      confidence_pct: 95.8,
      candidates: [],
    },
  },
  generatedAt: Date.UTC(2026, 11, 9, 7, 30, 0),
};

describe("Zero-Dependency Vector PDF 1.4 Report Generator", () => {
  it("Outputs a standards-compliant %PDF-1.4 document with valid xref offsets, multi-page pagination, and 0% Devanagari", () => {
    const bytes = buildDiagnosticReportPdfBytes(SAMPLE_REPORT);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.length).toBeGreaterThan(2500);

    const text = new TextDecoder("latin1").decode(bytes);
    expect(text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);

    // Zero Devanagari characters anywhere in PDF output (transliterated to Roman script)
    expect(/[\u0900-\u097F]/.test(text)).toBe(false);
    expect(text).toContain("KHET KI REPORT");

    // Verify exact startxref byte offset points directly at "xref\n"
    const startXrefMatch = text.match(/startxref\n(\d+)\n%%EOF/);
    expect(startXrefMatch).not.toBeNull();
    const xrefOffset = Number(startXrefMatch![1]);
    const sliceAtXref = new TextDecoder("latin1").decode(bytes.slice(xrefOffset, xrefOffset + 5));
    expect(sliceAtXref).toBe("xref\n");

    // Verify every object entry in xref points to "<objNum> 0 obj"
    const xrefSection = text.slice(xrefOffset, text.indexOf("trailer\n", xrefOffset));
    const entryLines = xrefSection
      .split("\n")
      .slice(2)
      .filter((l) => l.endsWith(" n "));
    expect(entryLines.length).toBeGreaterThanOrEqual(8);
    entryLines.forEach((line, idx) => {
      const objOffset = Number(line.slice(0, 10));
      const expectedPrefix = `${idx + 1} 0 obj`;
      const actualPrefix = new TextDecoder("latin1").decode(
        bytes.slice(objOffset, objOffset + expectedPrefix.length)
      );
      expect(actualPrefix).toBe(expectedPrefix);
    });

    // Multi-page pagination check on long 5-section report
    const countMatch = text.match(/\/Type \/Pages \/Kids \[([^\]]+)\] \/Count (\d+)/);
    expect(countMatch).not.toBeNull();
    const pageCount = Number(countMatch![2]);
    expect(pageCount).toBeGreaterThanOrEqual(2);
    expect(text).toContain(`Page 1 of ${pageCount}`);
    expect(text).toContain(`Page ${pageCount} of ${pageCount}`);
  });

  it("Generates clean corridor-slug filenames for .pdf and .md downloads", () => {
    expect(getDiagnosticReportFilename(SAMPLE_REPORT, "pdf")).toBe(
      "vidarbha_wardha_cotton-diagnostic-report.pdf"
    );
    expect(getDiagnosticReportFilename(SAMPLE_REPORT, "md")).toBe(
      "vidarbha_wardha_cotton-diagnostic-report.md"
    );
  });
});
