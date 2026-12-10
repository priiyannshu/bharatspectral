/**
 * colorbars.ts - Exact Scientific Colormap Legends matching src/data_ingestion/cog_builder.py
 */

import { BandRenderingMode } from "../types/spectroscopy";

export interface ScientificColorbarSpec {
  id: "ndre" | "ndti";
  code: string;
  title: string;
  vmin: number;
  vmax: number;
  gradientCss: string;
  ticks: Array<{ value: string; positionPct: number }>;
}

/**
 * Computes piecewise-linear CSS linear-gradient string from normalized [0..1] RGB stops.
 */
function buildGradientCss(stops: Array<[number, [number, number, number]]>): string {
  const parts = stops.map(([pos, [r, g, b]]) => `rgb(${r}, ${g}, ${b}) ${(pos * 100).toFixed(1)}%`);
  return `linear-gradient(90deg, ${parts.join(", ")})`;
}

// Mirrors cog_builder.py NDRE_STOPS (vmin = -0.05, vmax = 0.55)
const NDRE_STOPS: Array<[number, [number, number, number]]> = [
  [0.0, [127, 29, 29]],
  [0.35, [234, 179, 8]],
  [0.65, [34, 197, 94]],
  [1.0, [6, 95, 70]],
];

// Mirrors cog_builder.py NDTI_STOPS (vmin = -0.10, vmax = 0.45)
const NDTI_STOPS: Array<[number, [number, number, number]]> = [
  [0.0, [30, 58, 138]],
  [0.45, [120, 53, 15]],
  [0.75, [245, 158, 11]],
  [1.0, [254, 240, 138]],
];

function posPct(val: number, vmin: number, vmax: number): number {
  return Math.max(0, Math.min(100, ((val - vmin) / (vmax - vmin)) * 100));
}

export const SCIENTIFIC_COLORBARS: Record<"ndre" | "ndti", ScientificColorbarSpec> = {
  ndre: {
    id: "ndre",
    code: "NDRE",
    title: "Canopy Nitrogen / Red-Edge",
    vmin: -0.05,
    vmax: 0.55,
    gradientCss: buildGradientCss(NDRE_STOPS),
    ticks: [
      { value: "0.05", positionPct: posPct(0.05, -0.05, 0.55) },
      { value: "0.20", positionPct: posPct(0.20, -0.05, 0.55) },
      { value: "0.35", positionPct: posPct(0.35, -0.05, 0.55) },
      { value: "0.55", positionPct: posPct(0.55, -0.05, 0.55) },
    ],
  },
  ndti: {
    id: "ndti",
    code: "NDTI",
    title: "Cellulose / Dry Residue",
    vmin: -0.1,
    vmax: 0.45,
    gradientCss: buildGradientCss(NDTI_STOPS),
    ticks: [
      { value: "0.00", positionPct: posPct(0.0, -0.1, 0.45) },
      { value: "0.12", positionPct: posPct(0.12, -0.1, 0.45) },
      { value: "0.24", positionPct: posPct(0.24, -0.1, 0.45) },
      { value: "0.36", positionPct: posPct(0.36, -0.1, 0.45) },
    ],
  },
};

export function getColorbarForMode(mode: BandRenderingMode): ScientificColorbarSpec | null {
  if (mode === "ndre" || mode === "ndti") {
    return SCIENTIFIC_COLORBARS[mode];
  }
  return null;
}
