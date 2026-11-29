/**
 * unmixing.ts - Fully Constrained Linear Spectral Unmixing (FCLS)
 * Solves convex quadratic programming subject to Non-Negativity (ANC)
 * and Sum-to-One (ASC) constraints via Projected Gradient Descent on the Simplex.
 */

import { SubpixelAbundances } from "../types";

/**
 * Projects an arbitrary vector onto the probability simplex:
 * Delta = { x in R^p | x >= 0 and sum(x) = 1 }
 * Exact O(p log p) algorithm by Wang & Carreira-Perpinan.
 */
export function projectOntoSimplex(v: number[]): number[] {
  const p = v.length;
  if (p === 0) return [];
  if (p === 1) return [1.0];

  const u = [...v].sort((a, b) => b - a);
  let cumulativeSum = 0;
  let rho = 0;

  for (let j = 0; j < p; j++) {
    cumulativeSum += u[j];
    const condition = u[j] - (cumulativeSum - 1.0) / (j + 1);
    if (condition > 0) {
      rho = j;
    }
  }

  let finalSum = 0;
  for (let j = 0; j <= rho; j++) {
    finalSum += u[j];
  }

  const theta = (finalSum - 1.0) / (rho + 1);
  const projected = v.map((val) => Math.max(0.0, val - theta));

  // Normalize for slight floating point precision artifacts
  const sumProj = projected.reduce((acc, val) => acc + val, 0);
  return sumProj > 0 ? projected.map((val) => val / sumProj) : v.map(() => 1 / p);
}

export interface EndmemberMatrix {
  labels: string[];
  keys: string[];
  matrix: number[][]; // [num_bands][num_endmembers]
}

export const SHADE_ENDMEMBER_ID = "photometric_shade";
export const SHADE_REFLECTANCE = 0.01;

const BUCKET_KEYWORDS: Array<[string, string[]]> = [
  ["shade", ["photometric_shade", "shade", "shadow"]],
  ["standing_water", ["standing_water", "water", "wetland", "flooded", "pond", "river", "lake", "reservoir"]],
  ["dry_residue", ["dry_crop_residue", "residue", "stubble", "straw", "litter", "cellulose", "lignin", "triticum", "oryza", "dry_grass"]],
  ["exposed_soil", ["black_cotton_soil", "soil", "vertisol", "regur", "clay", "smectite", "kaolinite", "montmorillonite", "quartz", "calcite", "sand", "loam", "bare", "mineral"]],
  ["stressed_crop", ["stressed_crop", "stressed", "chlorotic", "senesc", "glycine", "blight", "wilt"]],
  ["healthy_crop", ["green_healthy_canopy", "healthy", "green", "canopy", "gossypium", "paddy", "vegetation", "leaf", "crop"]],
];

export function classifyEndmemberBucket(
  key: string,
  label?: string,
  category?: string
): string | null {
  const valid = new Set(["healthy_crop", "stressed_crop", "exposed_soil", "dry_residue", "standing_water", "shade"]);
  if (category && valid.has(category)) return category;
  const haystack = `${key} ${label || ""}`.toLowerCase();
  for (const [bucket, tokens] of BUCKET_KEYWORDS) {
    if (tokens.some((t) => haystack.includes(t))) {
      return bucket;
    }
  }
  return null;
}

function solveLinearSystem(A: number[][], rhs: number[]): number[] {
  const n = rhs.length;
  const M = A.map((row, i) => [...row, rhs[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const cand = Math.abs(M[r][col]);
      if (cand > maxAbs) {
        maxAbs = cand;
        pivotRow = r;
      }
    }
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }
    const diag = Math.abs(M[col][col]) < 1e-14 ? (M[col][col] >= 0 ? 1e-14 : -1e-14) : M[col][col];
    for (let r = col + 1; r < n; r++) {
      const factor = M[r][col] / diag;
      if (factor === 0) continue;
      for (let c = col; c <= n; c++) {
        M[r][c] -= factor * M[col][c];
      }
    }
  }

  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let c = r + 1; c < n; c++) {
      s -= M[r][c] * x[c];
    }
    const diag = Math.abs(M[r][r]) < 1e-14 ? 1e-14 : M[r][r];
    x[r] = s / diag;
  }
  return x;
}

function powerIterationMaxEigenvalue(M: number[][]): number {
  const p = M.length;
  if (p === 0) return 1.0;
  let v = new Array<number>(p).fill(1.0 / Math.sqrt(p));
  let lambda = 1.0;
  for (let it = 0; it < 20; it++) {
    const w = new Array<number>(p).fill(0);
    for (let i = 0; i < p; i++) {
      let s = 0;
      for (let j = 0; j < p; j++) s += M[i][j] * v[j];
      w[i] = s;
    }
    let norm = 0;
    for (let i = 0; i < p; i++) norm += w[i] * w[i];
    norm = Math.sqrt(norm);
    if (norm < 1e-12) break;
    lambda = norm;
    for (let i = 0; i < p; i++) v[i] = w[i] / norm;
  }
  return Math.max(1e-4, lambda);
}

/**
 * Exact Active-Set Simplex QP solver for FCLS unmixing (eliminates PGD drift on ill-conditioned libraries).
 */
function solveFCLSActiveSetCore(M: number[][], bVec: number[]): number[] {
  const p = M.length;
  if (p === 0) return [];
  if (p === 1) return [1.0];

  if (p > 20) {
    // Accelerated FISTA with exact Lipschitz step size via power iteration
    const L = powerIterationMaxEigenvalue(M);
    const stepSize = 1.0 / L;
    let alpha = new Array<number>(p).fill(1.0 / p);
    let yAcc = [...alpha];
    let t = 1.0;
    for (let iter = 0; iter < 350; iter++) {
      const grad = new Array<number>(p).fill(0);
      for (let i = 0; i < p; i++) {
        let sum = 0;
        for (let j = 0; j < p; j++) sum += M[i][j] * yAcc[j];
        grad[i] = sum - bVec[i];
      }
      const nextAlpha = projectOntoSimplex(yAcc.map((a, i) => a - stepSize * grad[i]));
      let maxDiff = 0;
      for (let i = 0; i < p; i++) {
        const d = Math.abs(nextAlpha[i] - alpha[i]);
        if (d > maxDiff) maxDiff = d;
      }
      if (maxDiff < 1e-7) {
        alpha = nextAlpha;
        break;
      }
      const tNext = 0.5 * (1.0 + Math.sqrt(1.0 + 4.0 * t * t));
      const mom = (t - 1.0) / tNext;
      yAcc = nextAlpha.map((v, i) => v + mom * (v - alpha[i]));
      alpha = nextAlpha;
      t = tNext;
    }
    return projectOntoSimplex(alpha);
  }

  let k0 = 0;
  let bestObj = Infinity;
  for (let i = 0; i < p; i++) {
    const obj = 0.5 * M[i][i] - bVec[i];
    if (obj < bestObj) {
      bestObj = obj;
      k0 = i;
    }
  }

  const alpha = new Array<number>(p).fill(0);
  alpha[k0] = 1.0;
  const free: number[] = [k0];
  const freeSet = new Set<number>([k0]);
  const maxPivots = Math.max(24, 5 * p);

  for (let pivot = 0; pivot < maxPivots; pivot++) {
    const m = free.length;
    let alphaF: number[];
    if (m === 1) {
      alphaF = [1.0];
    } else {
      const K: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(m + 1).fill(0));
      const rhs = new Array<number>(m + 1).fill(0);
      for (let r = 0; r < m; r++) {
        const gi = free[r];
        for (let c = 0; c < m; c++) {
          K[r][c] = M[gi][free[c]] + (r === c ? 1e-12 : 0.0);
        }
        K[r][m] = 1.0;
        K[m][r] = 1.0;
        rhs[r] = bVec[gi];
      }
      rhs[m] = 1.0;
      const sol = solveLinearSystem(K, rhs);
      alphaF = sol.slice(0, m);
    }

    let minPos = 0;
    for (let pos = 1; pos < m; pos++) {
      if (alphaF[pos] < alphaF[minPos]) minPos = pos;
    }

    if (alphaF[minPos] < -1e-11) {
      let bestGamma = 1.0;
      let dropPos = minPos;
      for (let pos = 0; pos < m; pos++) {
        if (alphaF[pos] < 0.0) {
          const gi = free[pos];
          const denom = alpha[gi] - alphaF[pos];
          const gamma = denom > 1e-15 ? alpha[gi] / denom : 0.0;
          if (gamma < bestGamma) {
            bestGamma = gamma;
            dropPos = pos;
          }
        }
      }
      bestGamma = Math.max(0.0, Math.min(1.0, bestGamma));
      for (let pos = 0; pos < m; pos++) {
        const gi = free[pos];
        alpha[gi] = alpha[gi] + bestGamma * (alphaF[pos] - alpha[gi]);
      }
      const dropVar = free.splice(dropPos, 1)[0];
      alpha[dropVar] = 0.0;
      freeSet.delete(dropVar);
      continue;
    }

    alpha.fill(0.0);
    for (let pos = 0; pos < m; pos++) {
      alpha[free[pos]] = Math.max(0.0, alphaF[pos]);
    }

    const grad = new Array<number>(p).fill(0);
    for (let i = 0; i < p; i++) {
      let sum = 0;
      for (let j = 0; j < p; j++) sum += M[i][j] * alpha[j];
      grad[i] = sum - bVec[i];
    }
    let lam = 0;
    for (const gi of free) lam += grad[gi];
    lam /= free.length;

    let bestEnter = -1;
    let bestG = -1e-11;
    for (let i = 0; i < p; i++) {
      if (!freeSet.has(i)) {
        const g = grad[i] - lam;
        if (g < bestG) {
          bestG = g;
          bestEnter = i;
        }
      }
    }
    if (bestEnter === -1) {
      break;
    }
    free.push(bestEnter);
    freeSet.add(bestEnter);
  }

  return projectOntoSimplex(alpha);
}

/**
 * Computes FCLS subpixel fractional abundances using exact active-set simplex QP.
 */
export function solveFCLS(
  pixelReflectance: number[],
  endmembers: { [key: string]: number[] },
  validBandIndices?: number[],
  _maxIterations = 300
): { abundances: { [key: string]: number }; rmse: number } {
  const keys = Object.keys(endmembers);
  const p = keys.length;
  const bands = validBandIndices || pixelReflectance.map((_, i) => i);
  const B = bands.length;

  if (p === 0 || B === 0) {
    return { abundances: {}, rmse: 0 };
  }

  const E: number[][] = []; // [B][p]
  for (let b = 0; b < B; b++) {
    const bandIdx = bands[b];
    const row = new Array<number>(p);
    for (let j = 0; j < p; j++) {
      row[j] = endmembers[keys[j]][bandIdx] || 0.0;
    }
    E.push(row);
  }

  const y: number[] = bands.map((b) => pixelReflectance[b]);

  // b_vec = E^T * y (size p)
  const bVec = new Array<number>(p).fill(0);
  for (let j = 0; j < p; j++) {
    let sum = 0;
    for (let b = 0; b < B; b++) {
      sum += E[b][j] * y[b];
    }
    bVec[j] = sum;
  }

  // M = E^T * E (size p x p)
  const M: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  for (let i = 0; i < p; i++) {
    for (let j = i; j < p; j++) {
      let sum = 0;
      for (let b = 0; b < B; b++) {
        sum += E[b][i] * E[b][j];
      }
      M[i][j] = sum;
      M[j][i] = sum;
    }
  }

  const alpha = solveFCLSActiveSetCore(M, bVec);

  // Calculate reconstruction RMSE
  let sse = 0;
  for (let b = 0; b < B; b++) {
    let reconstructed = 0;
    for (let j = 0; j < p; j++) {
      reconstructed += E[b][j] * alpha[j];
    }
    const err = y[b] - reconstructed;
    sse += err * err;
  }
  const rmse = Math.sqrt(sse / B);

  const abundanceMap: { [key: string]: number } = {};
  for (let j = 0; j < p; j++) {
    abundanceMap[keys[j]] = Math.round(alpha[j] * 1000) / 1000;
  }

  return {
    abundances: abundanceMap,
    rmse: Math.round(rmse * 10000) / 10000,
  };
}

/**
 * Standard unmixing mapper supporting arbitrary regional/VCA endmembers
 * and photometric shade normalization (prevents shadowed canopy -> water collapse).
 */
export function computeSubpixelAbundances(
  pixelReflectance: number[],
  referenceEndmembers: { [key: string]: number[] },
  validBandIndices?: number[],
  endmemberMetadata?: Record<string, { label?: string; category?: string }>,
  includeShade = true
): SubpixelAbundances {
  const emInput: { [key: string]: number[] } = { ...referenceEndmembers };
  const keys = Object.keys(emInput);
  const hasShade = keys.some(
    (k) => classifyEndmemberBucket(k, endmemberMetadata?.[k]?.label, endmemberMetadata?.[k]?.category) === "shade"
  );
  if (includeShade && keys.length > 0 && !hasShade) {
    emInput[SHADE_ENDMEMBER_ID] = new Array<number>(pixelReflectance.length).fill(SHADE_REFLECTANCE);
  }

  const result = solveFCLS(pixelReflectance, emInput, validBandIndices);
  const a = result.abundances;

  const buckets: Record<string, number> = {
    healthy_crop: 0.0,
    stressed_crop: 0.0,
    exposed_soil: 0.0,
    dry_residue: 0.0,
    standing_water: 0.0,
  };
  let shadeFrac = 0.0;
  let unmatched = 0.0;

  for (const [k, frac] of Object.entries(a)) {
    const meta = endmemberMetadata?.[k];
    const bucket = classifyEndmemberBucket(k, meta?.label, meta?.category);
    if (bucket === "shade") {
      shadeFrac += frac;
    } else if (bucket && bucket in buckets) {
      buckets[bucket] += frac;
    } else {
      unmatched += frac;
    }
  }
  if (unmatched > 0) {
    buckets.exposed_soil += unmatched;
  }

  const nonShadeTotal =
    buckets.healthy_crop +
    buckets.stressed_crop +
    buckets.exposed_soil +
    buckets.dry_residue +
    buckets.standing_water;
  if (includeShade && shadeFrac > 0 && nonShadeTotal > 1e-6) {
    const scale = 1.0 / nonShadeTotal;
    for (const key of Object.keys(buckets)) {
      buckets[key] *= scale;
    }
  }

  return {
    healthy_crop_fraction: Math.round(buckets.healthy_crop * 1000) / 1000,
    stressed_crop_fraction: Math.round(buckets.stressed_crop * 1000) / 1000,
    exposed_soil_fraction: Math.round(buckets.exposed_soil * 1000) / 1000,
    dry_residue_fraction: Math.round(buckets.dry_residue * 1000) / 1000,
    standing_water_fraction: Math.round(buckets.standing_water * 1000) / 1000,
    shade_fraction: Math.round(shadeFrac * 1000) / 1000,
    reconstruction_rmse: result.rmse,
    endmember_fractions: a,
  };
}
