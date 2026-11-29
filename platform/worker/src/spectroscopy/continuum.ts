/**
 * continuum.ts - Upper Convex Hull & Diagnostic Absorption Depth Analysis
 * Isolates diagnostic absorption features (Chlorophyll, Red-Edge, Cellulose, Clay minerals).
 */

import { ContinuumDiagnostics } from "../types";
import { getReflectanceAt } from "./indices";
import { isBandMasked } from "./masking";

export interface ContinuumRemovalResult {
  hull_reflectance: number[];
  continuum_removed: number[];
  diagnostics: ContinuumDiagnostics;
}

interface Point {
  x: number;
  y: number;
  idx: number;
}

/**
 * Computes 2D upper convex hull for monotonic x coordinates (Monotone Chain).
 * Optional indices subset restricts hull vertices to clean (unmasked) bands.
 */
export function computeUpperConvexHull(x: number[], y: number[], validIndices?: number[]): Point[] {
  const n = x.length;
  if (n === 0) return [];
  if (n === 1) return [{ x: x[0], y: y[0], idx: 0 }];

  const indices =
    validIndices && validIndices.length >= 2
      ? validIndices
      : x.map((_, i) => i).filter((i) => !isBandMasked(x[i]) && Number.isFinite(y[i]));

  const activeIndices = indices.length >= 2 ? indices : x.map((_, i) => i);

  const hull: Point[] = [];
  for (let k = 0; k < activeIndices.length; k++) {
    const i = activeIndices[k];
    const p: Point = { x: x[i], y: y[i], idx: i };
    while (hull.length >= 2) {
      const p1 = hull[hull.length - 2];
      const p2 = hull[hull.length - 1];
      // Cross product (p2.x - p1.x)*(p.y - p1.y) - (p2.y - p1.y)*(p.x - p1.x)
      // If cross >= 0, point p2 creates an inward concavity from above -> remove it
      const cross = (p2.x - p1.x) * (p.y - p1.y) - (p2.y - p1.y) * (p.x - p1.x);
      if (cross >= 0) {
        hull.pop();
      } else {
        break;
      }
    }
    hull.push(p);
  }

  return hull;
}

function interpLinear1D(x: number[], y: number[], targetX: number): number {
  const n = x.length;
  if (n === 0) return 0.0;
  if (targetX <= x[0]) return y[0];
  if (targetX >= x[n - 1]) return y[n - 1];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (x[mid] <= targetX) lo = mid;
    else hi = mid;
  }
  const dx = x[hi] - x[lo];
  if (Math.abs(dx) < 1e-7) return y[lo];
  const t = (targetX - x[lo]) / dx;
  return y[lo] + t * (y[hi] - y[lo]);
}

function computeChlorophyllAuc(
  wavelengths: number[],
  rawCr: number[],
  lowNm = 650.0,
  highNm = 700.0
): number {
  const n = wavelengths.length;
  if (n < 2 || wavelengths[n - 1] <= lowNm || wavelengths[0] >= highNm) {
    return 0.0;
  }
  const depths = rawCr.map((c) => Math.max(0.0, Math.min(1.0, 1.0 - c)));
  const wPts: number[] = [];
  const dPts: number[] = [];

  if (wavelengths[0] <= lowNm) {
    wPts.push(lowNm);
    dPts.push(interpLinear1D(wavelengths, depths, lowNm));
  }
  for (let i = 0; i < n; i++) {
    if (wavelengths[i] > lowNm && wavelengths[i] < highNm) {
      wPts.push(wavelengths[i]);
      dPts.push(depths[i]);
    }
  }
  if (wavelengths[n - 1] >= highNm) {
    wPts.push(highNm);
    dPts.push(interpLinear1D(wavelengths, depths, highNm));
  }

  let auc = 0.0;
  for (let k = 0; k < wPts.length - 1; k++) {
    auc += 0.5 * (dPts[k] + dPts[k + 1]) * (wPts[k + 1] - wPts[k]);
  }
  return auc;
}

/**
 * Evaluates continuum removal and calculates diagnostic parameters (matching Python engine).
 */
export function computeContinuumRemoval(
  wavelengths: number[],
  reflectance: number[],
  validBandIndices?: number[],
  rawReflectance?: number[]
): ContinuumRemovalResult {
  const n = wavelengths.length;
  const rawArr = rawReflectance || reflectance;
  const baseValidSet = new Set(
    validBandIndices && validBandIndices.length >= 2
      ? validBandIndices
      : wavelengths.map((_, i) => i).filter((i) => !isBandMasked(wavelengths[i]))
  );
  const cleanMask = wavelengths.map(
    (_, i) => baseValidSet.has(i) && Number.isFinite(rawArr[i]) && rawArr[i] >= 0.0 && rawArr[i] <= 1.0
  );
  let activeIndices = wavelengths.map((_, i) => i).filter((i) => cleanMask[i]);
  if (activeIndices.length < 2) {
    activeIndices = wavelengths.map((_, i) => i).filter((i) => Number.isFinite(reflectance[i]));
  }

  const hullVertices = computeUpperConvexHull(wavelengths, reflectance, activeIndices);
  const rawHull = new Array<number>(n);
  const rawCr = new Array<number>(n);

  let vIdx = 0;
  const lastH = hullVertices.length - 1;
  for (let i = 0; i < n; i++) {
    const wl = wavelengths[i];
    let baseline: number;

    if (hullVertices.length === 0) {
      baseline = Math.max(0.0, reflectance[i]);
    } else if (wl <= hullVertices[0].x) {
      baseline = hullVertices[0].y;
    } else if (wl >= hullVertices[lastH].x) {
      baseline = hullVertices[lastH].y;
    } else {
      while (vIdx < lastH - 1 && wl > hullVertices[vIdx + 1].x) {
        vIdx++;
      }
      const pA = hullVertices[vIdx];
      const pB = hullVertices[Math.min(vIdx + 1, lastH)];
      const dx = pB.x - pA.x;
      baseline = dx > 1e-9 ? pA.y + ((pB.y - pA.y) / dx) * (wl - pA.x) : pA.y;
    }

    if (cleanMask[i]) {
      baseline = Math.max(baseline, reflectance[i]);
    }
    rawHull[i] = baseline;
    const cr = baseline > 5e-3 ? reflectance[i] / baseline : 1.0;
    rawCr[i] = Math.min(1.0, Math.max(0.0, cr));
  }

  // 1. Diagnostic Absorption Depths computed on unrounded hull/reflectance
  const crAt = (targetNm: number) => {
    const r = getReflectanceAt(wavelengths, reflectance, targetNm);
    const h = getReflectanceAt(wavelengths, rawHull, targetNm);
    return h > 5e-3 ? Math.min(1.0, Math.max(0.0, r / h)) : 1.0;
  };

  const chlDepth = Math.max(0.0, 1.0 - crAt(680.0));
  const waterDepth = Math.max(0.0, 1.0 - crAt(970.0));
  const celluloseDepth = Math.max(0.0, 1.0 - crAt(2100.0));
  const clayDepth = Math.max(0.0, 1.0 - crAt(2200.0));

  // 2. Area Under Curve (AUC) strictly bounded to [650, 700] nm
  const chlAuc = computeChlorophyllAuc(wavelengths, rawCr, 650.0, 700.0);

  // 3. Red-Edge Inflection Point lambda_re (3-point binomial smoothed derivative in 700-745 nm)
  const reRegionWls = wavelengths.filter((wl) => wl >= 690.0 && wl <= 755.0);
  let rEval = reflectance;
  if (reRegionWls.length >= 5) {
    const diffs: number[] = [];
    for (let k = 1; k < reRegionWls.length; k++) diffs.push(reRegionWls[k] - reRegionWls[k - 1]);
    diffs.sort((a, b) => a - b);
    const medianStep = diffs[Math.floor(diffs.length / 2)];
    if (medianStep <= 15.0) {
      const rSmooth = [...reflectance];
      for (let i = 1; i < n - 1; i++) {
        if (wavelengths[i] >= 685.0 && wavelengths[i] <= 760.0) {
          if (
            i >= 2 &&
            i <= n - 3 &&
            cleanMask[i - 2] &&
            cleanMask[i - 1] &&
            cleanMask[i] &&
            cleanMask[i + 1] &&
            cleanMask[i + 2]
          ) {
            rSmooth[i] =
              (reflectance[i - 2] +
                2.0 * reflectance[i - 1] +
                3.0 * reflectance[i] +
                2.0 * reflectance[i + 1] +
                reflectance[i + 2]) /
              9.0;
          } else if (cleanMask[i - 1] && cleanMask[i] && cleanMask[i + 1]) {
            rSmooth[i] = 0.25 * reflectance[i - 1] + 0.5 * reflectance[i] + 0.25 * reflectance[i + 1];
          }
        }
      }
      rEval = rSmooth;
    }
  }

  let maxSlope = -Infinity;
  let reInflection = 718.0;
  for (let i = 1; i < n - 1; i++) {
    const wl = wavelengths[i];
    if (wl >= 700.0 && wl <= 745.0 && cleanMask[i - 1] && cleanMask[i] && cleanMask[i + 1]) {
      const dw = wavelengths[i + 1] - wavelengths[i - 1];
      if (dw > 1e-7) {
        const slope = (rEval[i + 1] - rEval[i - 1]) / dw;
        if (slope > maxSlope) {
          maxSlope = slope;
          reInflection = wl;
        }
      }
    }
  }
  if (maxSlope <= 0) {
    reInflection = 720.0;
  }

  const redEdgeShift = reInflection - 720.0;

  return {
    hull_reflectance: rawHull.map((v) => Math.round(v * 10000) / 10000),
    continuum_removed: rawCr.map((v) => Math.round(v * 10000) / 10000),
    diagnostics: {
      chlorophyll_depth_680nm: Math.round(chlDepth * 1000) / 1000,
      chlorophyll_auc: Math.round(chlAuc * 100) / 100,
      red_edge_inflection_nm: Math.round(reInflection * 10) / 10,
      red_edge_shift_nm: Math.round(redEdgeShift * 10) / 10,
      cellulose_depth_2100nm: Math.round(celluloseDepth * 1000) / 1000,
      clay_hydroxyl_depth_2200nm: Math.round(clayDepth * 1000) / 1000,
      water_depth_970nm: Math.round(waterDepth * 1000) / 1000,
    },
  };
}
