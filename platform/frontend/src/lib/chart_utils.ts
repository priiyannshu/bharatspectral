/**
 * chart_utils.ts - High-DPI HTML5 Canvas Spectral Curve Renderer
 * Tailored for the compact 404px smoky-neutral glass geo-callout.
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

export const CHART_PADDING = {
  top: 28,
  right: 18,
  bottom: 28,
  left: 40,
};

export const DIAGNOSTIC_PINS = [
  { nm: 680, short: "680", label: "Chl-a (680nm)", color: "#f87171" },
  { nm: 705, short: "705", label: "Red-Edge (705nm)", color: "#34d399" },
  { nm: 970, short: "970", label: "H2O (970nm)", color: "#22d3ee" },
  { nm: 2100, short: "2100", label: "Cellulose (2100nm)", color: "#fbbf24" },
  { nm: 2200, short: "2200", label: "Clay Al-OH (2200nm)", color: "#c084fc" },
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
  ctx.clearRect(0, 0, width, height);

  const padding = CHART_PADDING;
  const plotW = width - padding.left - padding.right;
  const plotH = height - padding.top - padding.bottom;

  if (wavelengths.length === 0 || plotW <= 0 || plotH <= 0) return;

  const minWl = wavelengths[0];
  const maxWl = wavelengths[wavelengths.length - 1];
  const wlSpan = Math.max(1e-6, maxWl - minWl);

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

  // 1. Plot background
  ctx.fillStyle = "rgba(10, 11, 15, 0.72)";
  ctx.fillRect(padding.left, padding.top, plotW, plotH);

  // Horizontal grid lines & Y ticks
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.055)";
  ctx.fillStyle = "#8b8b95";
  ctx.font = '10px "JetBrains Mono", ui-monospace, monospace';
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";

  const yStep = maxY <= 0.6 ? 0.2 : 0.25;
  for (let yVal = 0; yVal <= maxY + 1e-6; yVal += yStep) {
    const yPx = toY(yVal);
    ctx.beginPath();
    ctx.moveTo(padding.left, yPx);
    ctx.lineTo(padding.left + plotW, yPx);
    ctx.stroke();
    ctx.fillText(yVal.toFixed(1), padding.left - 7, yPx);
  }

  // Vertical grid lines & X ticks
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  for (let wl = 500; wl <= 2400; wl += 400) {
    if (wl >= minWl && wl <= maxWl) {
      const xPx = toX(wl);
      ctx.beginPath();
      ctx.moveTo(xPx, padding.top);
      ctx.lineTo(xPx, padding.top + plotH);
      ctx.stroke();
      ctx.fillText(`${wl}`, xPx, padding.top + plotH + 7);
    }
  }

  // 2. Atmospheric Absorption Mask Windows (1350-1450nm, 1800-1950nm)
  for (const [start, end] of maskedWindows) {
    if (end < minWl || start > maxWl) continue;
    const x1 = Math.max(padding.left, toX(start));
    const x2 = Math.min(padding.left + plotW, toX(end));
    const maskW = x2 - x1;

    ctx.fillStyle = "rgba(244, 63, 94, 0.07)";
    ctx.fillRect(x1, padding.top, maskW, plotH);

    ctx.strokeStyle = "rgba(244, 63, 94, 0.22)";
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.strokeRect(x1, padding.top, maskW, plotH);
    ctx.setLineDash([]);

    if (maskW >= 20) {
      ctx.fillStyle = "rgba(251, 113, 133, 0.72)";
      ctx.font = '9.5px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText("H₂O", (x1 + x2) / 2, padding.top + 6);
    }
  }

  // 3. Reference Overlay Curves
  if (options.showReferenceCurves && options.referenceCurves) {
    const refs = [
      { data: options.referenceCurves.healthy, color: "rgba(52, 211, 153, 0.52)" },
      { data: options.referenceCurves.soil, color: "rgba(217, 119, 6, 0.52)" },
      { data: options.referenceCurves.residue, color: "rgba(250, 204, 21, 0.52)" },
    ];
    for (const ref of refs) {
      if (!ref.data || ref.data.length === 0) continue;
      ctx.strokeStyle = ref.color;
      ctx.lineWidth = 1.25;
      ctx.setLineDash([3, 2]);
      strokeMaskedPolyline(ctx, wavelengths, ref.data, maskedWindows, toX, toY);
    }
    ctx.setLineDash([]);
  }

  // 4. Convex Hull Upper Baseline
  if (options.showConvexHull && hullReflectance.length > 0) {
    ctx.strokeStyle = "rgba(250, 204, 21, 0.8)";
    ctx.lineWidth = 1.25;
    ctx.setLineDash([3, 3]);
    strokeMaskedPolyline(ctx, wavelengths, hullReflectance, maskedWindows, toX, toY);
    ctx.setLineDash([]);
  }

  // 5. Continuum Removed Curve
  if (options.showContinuumRemoved && continuumRemoved.length > 0) {
    ctx.strokeStyle = "#34d399";
    ctx.lineWidth = 1.35;
    strokeMaskedPolyline(ctx, wavelengths, continuumRemoved, maskedWindows, toX, toY);
  }

  // 6. Main Surface Reflectance Curve (#00d2ff focal curve)
  ctx.save();
  ctx.strokeStyle = "#00d2ff";
  ctx.lineWidth = 2.1;
  ctx.shadowColor = "rgba(0, 210, 255, 0.42)";
  ctx.shadowBlur = 6;
  strokeMaskedPolyline(ctx, wavelengths, reflectance, maskedWindows, toX, toY);
  ctx.restore();

  // Subtle gradient fill per clean contiguous segment
  const grad = ctx.createLinearGradient(0, padding.top, 0, padding.top + plotH);
  grad.addColorStop(0, "rgba(0, 210, 255, 0.14)");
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

  // 7. 5 Physical Diagnostic Pins (680, 705, 970, 2100, 2200 nm)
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

    ctx.strokeStyle = pin.color;
    ctx.globalAlpha = 0.4;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(x, padding.top);
    ctx.lineTo(x, padding.top + plotH);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    ctx.fillStyle = pin.color;
    ctx.beginPath();
    ctx.arc(x, y, 2.75, 0, 2 * Math.PI);
    ctx.fill();

    if (x - prevLabelX < 32) {
      staggerRow = (staggerRow + 1) % 2;
    } else {
      staggerRow = 0;
    }
    const labelY = staggerRow === 0 ? padding.top - 22 : padding.top - 11;
    const labelX = staggerRow === 1 && x - prevLabelX < 22 ? x + 10 : x;
    prevLabelX = x;

    ctx.font = '9.5px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillStyle = pin.color;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(pin.short, labelX, labelY);
  }

  // 8. Interactive Hover Scrubber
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

      ctx.strokeStyle = maskedHover ? "rgba(248, 113, 113, 0.85)" : "rgba(244, 244, 246, 0.7)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hX, padding.top);
      ctx.lineTo(hX, padding.top + plotH);
      ctx.stroke();

      ctx.fillStyle = maskedHover ? "#f87171" : "#f4f4f6";
      ctx.beginPath();
      ctx.arc(hX, hY, 3.5, 0, 2 * Math.PI);
      ctx.fill();

      const text = maskedHover ? `${hWl.toFixed(0)} nm : MASKED` : `${hWl.toFixed(0)} nm : ${hR.toFixed(3)}`;
      ctx.font = '600 10px "JetBrains Mono", ui-monospace, monospace';
      const metrics = ctx.measureText(text);
      const boxW = metrics.width + 12;
      const boxH = 19;
      let boxX = hX + 8;
      if (boxX + boxW > width - padding.right) {
        boxX = hX - boxW - 8;
      }
      const boxY = Math.max(padding.top + 6, Math.min(padding.top + plotH - boxH - 6, hY - 10));

      ctx.fillStyle = "rgba(18, 19, 23, 0.94)";
      ctx.strokeStyle = maskedHover ? "rgba(248, 113, 113, 0.55)" : "rgba(255, 255, 255, 0.2)";
      ctx.lineWidth = 1;
      ctx.fillRect(boxX, boxY, boxW, boxH);
      ctx.strokeRect(boxX, boxY, boxW, boxH);

      ctx.fillStyle = maskedHover ? "#fca5a5" : "#f4f4f6";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(text, boxX + 6, boxY + boxH / 2);
    }
  }

  // Hairline plot border
  ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
  ctx.lineWidth = 1;
  ctx.strokeRect(padding.left, padding.top, plotW, plotH);
}
