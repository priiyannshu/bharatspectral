/**
 * chart_utils.ts - Ultra-Smooth HTML5 Canvas Spectral Curve Renderer
 */

export interface ChartRenderOptions {
  showConvexHull?: boolean;
  showContinuumRemoved?: boolean;
  showReferenceCurves?: boolean;
  hoverWavelength?: number | null;
  referenceCurves?: {
    healthy?: number[];
    soil?: number[];
    residue?: number[];
  };
}

export const DIAGNOSTIC_PINS = [
  { nm: 680, label: "Chl-a (680nm)", color: "#ef4444" },
  { nm: 705, label: "Red-Edge (705nm)", color: "#10b981" },
  { nm: 970, label: "H2O (970nm)", color: "#06b6d4" },
  { nm: 2100, label: "Cellulose (2100nm)", color: "#f59e0b" },
  { nm: 2200, label: "Clay Al-OH (2200nm)", color: "#a855f7" },
];

export function isWavelengthMasked(wl: number, maskedWindows: Array<[number, number]>): boolean {
  for (let i = 0; i < maskedWindows.length; i++) {
    const [start, end] = maskedWindows[i];
    if (wl >= start && wl <= end) {
      return true;
    }
  }
  return false;
}

function strokeMaskedPolyline(
  ctx: CanvasRenderingContext2D,
  wavelengths: number[],
  values: number[],
  maskedWindows: Array<[number, number]>,
  toX: (wl: number) => number,
  toY: (val: number) => number
) {
  const len = Math.min(wavelengths.length, values.length);
  ctx.beginPath();
  let penDown = false;
  for (let i = 0; i < len; i++) {
    const wl = wavelengths[i];
    const v = values[i];
    if (isWavelengthMasked(wl, maskedWindows) || !Number.isFinite(v)) {
      penDown = false;
      continue;
    }
    const x = toX(wl);
    const y = toY(v);
    if (!penDown) {
      ctx.moveTo(x, y);
      penDown = true;
    } else {
      ctx.lineTo(x, y);
    }
  }
  ctx.stroke();
}

export function renderSpectralChart(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  wavelengths: number[],
  reflectance: number[],
  hullReflectance: number[],
  continuumRemoved: number[],
  maskedWindows: Array<[number, number]>,
  options: ChartRenderOptions = {}
) {
  // Clear canvas
  ctx.clearRect(0, 0, width, height);

  const padding = { top: 26, right: 30, bottom: 42, left: 52 };
  const plotW = width - padding.left - padding.right;
  const plotH = height - padding.top - padding.bottom;

  if (wavelengths.length === 0 || plotW <= 0 || plotH <= 0) return;

  const minWl = wavelengths[0];
  const maxWl = wavelengths[wavelengths.length - 1];
  const wlSpan = Math.max(1e-6, maxWl - minWl);

  // Auto-scale max Y based ONLY on clean (non-masked) finite bands
  let maxY = 0.6;
  for (let i = 0; i < reflectance.length; i++) {
    if (isWavelengthMasked(wavelengths[i], maskedWindows)) continue;
    const val = reflectance[i];
    if (Number.isFinite(val) && val > maxY) {
      maxY = Math.min(1.2, Math.ceil(val * 10) / 10);
    }
  }
  if (options.showContinuumRemoved) {
    maxY = Math.max(maxY, 1.05);
  }

  const toX = (wl: number) => padding.left + ((wl - minWl) / wlSpan) * plotW;
  const toY = (r: number) => padding.top + plotH - (r / maxY) * plotH;

  // 1. Grid Background & Axes
  ctx.fillStyle = "#0c1017";
  ctx.fillRect(padding.left, padding.top, plotW, plotH);

  // Horizontal Grid Lines & Y-ticks
  ctx.lineWidth = 1;
  ctx.strokeStyle = "#1b2432";
  ctx.fillStyle = "#64748b";
  ctx.font = "10px monospace";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";

  const yStep = maxY <= 0.6 ? 0.1 : 0.2;
  for (let yVal = 0; yVal <= maxY + 1e-6; yVal += yStep) {
    const yPx = toY(yVal);
    ctx.beginPath();
    ctx.moveTo(padding.left, yPx);
    ctx.lineTo(padding.left + plotW, yPx);
    ctx.stroke();
    ctx.fillText(yVal.toFixed(1), padding.left - 8, yPx);
  }

  // Vertical Grid Lines & X-ticks (Wavelengths)
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  for (let wl = 500; wl <= 2400; wl += 300) {
    if (wl >= minWl && wl <= maxWl) {
      const xPx = toX(wl);
      ctx.beginPath();
      ctx.moveTo(xPx, padding.top);
      ctx.lineTo(xPx, padding.top + plotH);
      ctx.stroke();
      ctx.fillText(`${wl} nm`, xPx, padding.top + plotH + 8);
    }
  }

  // 2. Atmospheric Absorption Mask Windows (Shaded Hatching)
  for (const [start, end] of maskedWindows) {
    if (end < minWl || start > maxWl) continue;
    const x1 = Math.max(padding.left, toX(start));
    const x2 = Math.min(padding.left + plotW, toX(end));
    const maskW = x2 - x1;

    ctx.fillStyle = "rgba(239, 68, 68, 0.08)";
    ctx.fillRect(x1, padding.top, maskW, plotH);

    ctx.strokeStyle = "rgba(239, 68, 68, 0.25)";
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.strokeRect(x1, padding.top, maskW, plotH);
    ctx.setLineDash([]);

    ctx.fillStyle = "rgba(239, 68, 68, 0.65)";
    ctx.font = "9px monospace";
    ctx.textAlign = "center";
    ctx.fillText("H2O Mask", (x1 + x2) / 2, padding.top + 8);
  }

  // 3. Reference Overlay Curves (broken across H2O windows)
  if (options.showReferenceCurves && options.referenceCurves) {
    const refs = [
      { data: options.referenceCurves.healthy, color: "rgba(34, 197, 94, 0.45)" },
      { data: options.referenceCurves.soil, color: "rgba(217, 119, 6, 0.45)" },
      { data: options.referenceCurves.residue, color: "rgba(234, 179, 8, 0.45)" },
    ];

    for (const ref of refs) {
      if (!ref.data || ref.data.length === 0) continue;
      ctx.strokeStyle = ref.color;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 2]);
      strokeMaskedPolyline(ctx, wavelengths, ref.data, maskedWindows, toX, toY);
    }
    ctx.setLineDash([]);
  }

  // 4. Convex Hull Upper Baseline (broken across H2O windows)
  if (options.showConvexHull && hullReflectance.length > 0) {
    ctx.strokeStyle = "#eab308";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    strokeMaskedPolyline(ctx, wavelengths, hullReflectance, maskedWindows, toX, toY);
    ctx.setLineDash([]);
  }

  // 5. Continuum Removed Curve (broken across H2O windows)
  if (options.showContinuumRemoved && continuumRemoved.length > 0) {
    ctx.strokeStyle = "#10b981";
    ctx.lineWidth = 1.5;
    strokeMaskedPolyline(ctx, wavelengths, continuumRemoved, maskedWindows, toX, toY);
  }

  // 6. Main Surface Reflectance Curve (Cyan Glow, broken cleanly across H2O windows)
  ctx.save();
  ctx.strokeStyle = "#00d2ff";
  ctx.lineWidth = 2.2;
  ctx.shadowColor = "rgba(0, 210, 255, 0.5)";
  ctx.shadowBlur = 8;
  strokeMaskedPolyline(ctx, wavelengths, reflectance, maskedWindows, toX, toY);
  ctx.restore();

  // Gradient fill per clean contiguous segment between H2O windows
  const grad = ctx.createLinearGradient(0, padding.top, 0, padding.top + plotH);
  grad.addColorStop(0, "rgba(0, 210, 255, 0.15)");
  grad.addColorStop(1, "rgba(0, 210, 255, 0.0)");
  ctx.fillStyle = grad;

  let segStartIdx = -1;
  const flushSegment = (endIdx: number) => {
    if (segStartIdx < 0 || endIdx < segStartIdx) return;
    ctx.beginPath();
    ctx.moveTo(toX(wavelengths[segStartIdx]), padding.top + plotH);
    for (let k = segStartIdx; k <= endIdx; k++) {
      ctx.lineTo(toX(wavelengths[k]), toY(reflectance[k]));
    }
    ctx.lineTo(toX(wavelengths[endIdx]), padding.top + plotH);
    ctx.closePath();
    ctx.fill();
    segStartIdx = -1;
  };

  for (let i = 0; i < wavelengths.length; i++) {
    const valid = !isWavelengthMasked(wavelengths[i], maskedWindows) && Number.isFinite(reflectance[i]);
    if (valid) {
      if (segStartIdx < 0) segStartIdx = i;
    } else {
      flushSegment(i - 1);
    }
  }
  flushSegment(wavelengths.length - 1);

  // 7. Diagnostic Feature Pins (with collision staggering for 680 & 705 nm)
  let prevLabelX = -Infinity;
  let staggerRow = 0;
  for (const pin of DIAGNOSTIC_PINS) {
    if (pin.nm < minWl || pin.nm > maxWl) continue;
    const x = toX(pin.nm);

    let closestR = reflectance[0];
    let minD = Infinity;
    for (let i = 0; i < wavelengths.length; i++) {
      if (isWavelengthMasked(wavelengths[i], maskedWindows)) continue;
      const d = Math.abs(wavelengths[i] - pin.nm);
      if (d < minD) {
        minD = d;
        closestR = reflectance[i];
      }
    }
    const y = toY(closestR);

    // Vertical dashed marker line
    ctx.strokeStyle = pin.color;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(x, padding.top);
    ctx.lineTo(x, padding.top + plotH);
    ctx.stroke();
    ctx.setLineDash([]);

    // Circle point
    ctx.fillStyle = pin.color;
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, 2 * Math.PI);
    ctx.fill();

    // Text Badge with horizontal/vertical de-collision
    if (x - prevLabelX < 28) {
      staggerRow = (staggerRow + 1) % 2;
    } else {
      staggerRow = 0;
    }
    const labelY = staggerRow === 0 ? padding.top - 15 : padding.top - 6;
    const labelX = staggerRow === 1 && x - prevLabelX < 22 ? x + 8 : x;
    prevLabelX = x;

    ctx.font = "9px monospace";
    ctx.fillStyle = pin.color;
    ctx.textAlign = "center";
    ctx.fillText(`${pin.nm}`, labelX, labelY);
  }

  // 8. Interactive Hover Scrubber (explicitly flags masked H2O/CO2 windows)
  if (options.hoverWavelength !== undefined && options.hoverWavelength !== null) {
    const hWl = options.hoverWavelength;
    if (hWl >= minWl && hWl <= maxWl) {
      const hX = toX(hWl);
      const maskedHover = isWavelengthMasked(hWl, maskedWindows);

      let hR = reflectance[0];
      if (!maskedHover) {
        let minDiff = Infinity;
        for (let i = 0; i < wavelengths.length; i++) {
          if (isWavelengthMasked(wavelengths[i], maskedWindows)) continue;
          const d = Math.abs(wavelengths[i] - hWl);
          if (d < minDiff) {
            minDiff = d;
            hR = reflectance[i];
          }
        }
      }
      const hY = maskedHover ? padding.top + plotH * 0.5 : toY(hR);

      // Scrubber line
      ctx.strokeStyle = maskedHover ? "#f87171" : "#ffffff";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hX, padding.top);
      ctx.lineTo(hX, padding.top + plotH);
      ctx.stroke();

      // Scrubber point
      ctx.fillStyle = maskedHover ? "#ef4444" : "#ffffff";
      ctx.beginPath();
      ctx.arc(hX, hY, 5, 0, 2 * Math.PI);
      ctx.fill();

      // Tooltip box
      const text = maskedHover ? `${hWl.toFixed(1)} nm : MASKED` : `${hWl.toFixed(1)} nm : ${hR.toFixed(3)}`;
      ctx.font = "bold 11px monospace";
      const metrics = ctx.measureText(text);
      const boxW = metrics.width + 16;
      const boxH = 22;
      let boxX = hX + 10;
      if (boxX + boxW > width - padding.right) {
        boxX = hX - boxW - 10;
      }
      const boxY = Math.max(padding.top + 10, Math.min(padding.top + plotH - boxH - 10, hY - 10));

      ctx.fillStyle = "rgba(15, 23, 42, 0.95)";
      ctx.strokeStyle = maskedHover ? "#ef4444" : "#38bdf8";
      ctx.lineWidth = 1;
      ctx.fillRect(boxX, boxY, boxW, boxH);
      ctx.strokeRect(boxX, boxY, boxW, boxH);

      ctx.fillStyle = maskedHover ? "#fca5a5" : "#38bdf8";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(text, boxX + 8, boxY + boxH / 2);
    }
  }

  // Plot Border
  ctx.strokeStyle = "#253041";
  ctx.lineWidth = 1;
  ctx.strokeRect(padding.left, padding.top, plotW, plotH);
}
