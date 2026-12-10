/**
 * SpectralCanvas.tsx - High-DPI Interactive Reflectance Canvas + Sleek Pill Toggles
 */

import React, { useRef, useEffect, useState, useCallback } from "react";
import { SpectralCurvePayload } from "../types/spectroscopy";
import { CHART_PADDING, renderSpectralChart } from "../lib/chart_utils";

export interface SpectralOverlayState {
  hull: boolean;
  continuum: boolean;
  refs: boolean;
}

interface SpectralCanvasProps {
  curveData: SpectralCurvePayload;
  overlays: SpectralOverlayState;
  onToggleOverlay: (key: keyof SpectralOverlayState) => void;
}

export const SpectralCanvas: React.FC<SpectralCanvasProps> = ({
  curveData,
  overlays,
  onToggleOverlay,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hoverWavelength, setHoverWavelength] = useState<number | null>(null);

  const drawChart = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    renderSpectralChart(
      ctx,
      rect.width,
      rect.height,
      curveData.wavelengths,
      curveData.reflectance,
      curveData.hull_reflectance,
      curveData.continuum_removed,
      curveData.masked_windows || [],
      {
        showConvexHull: overlays.hull,
        showContinuumRemoved: overlays.continuum,
        showReferenceCurves: overlays.refs,
        hoverWavelength,
        referenceCurves: curveData.reference_curves,
      }
    );
  }, [curveData, overlays, hoverWavelength]);

  useEffect(() => {
    drawChart();
  }, [drawChart]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      drawChart();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [drawChart]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || curveData.wavelengths.length === 0) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const plotW = rect.width - CHART_PADDING.left - CHART_PADDING.right;

    if (plotW > 0 && x >= CHART_PADDING.left && x <= CHART_PADDING.left + plotW) {
      const minWl = curveData.wavelengths[0];
      const maxWl = curveData.wavelengths[curveData.wavelengths.length - 1];
      const wl = minWl + ((x - CHART_PADDING.left) / plotW) * (maxWl - minWl);
      setHoverWavelength(wl);
    } else {
      setHoverWavelength(null);
    }
  };

  const handleMouseLeave = () => {
    setHoverWavelength(null);
  };

  return (
    <div className="flex flex-col gap-2.5">
      {/* Generous High-DPI Reflectance Canvas */}
      <div
        ref={containerRef}
        className="relative w-full h-[256px] sm:h-[312px] rounded-xl border border-white/[0.07] bg-[#0a0b0f]/80 overflow-hidden"
      >
        <canvas
          ref={canvasRef}
          onMouseMove={handleMouseMove}
          onMouseLeave={handleMouseLeave}
          className="w-full h-full cursor-crosshair block"
        />
      </div>

      {/* Sleek Pill Overlay Toggles */}
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <button
            type="button"
            onClick={() => onToggleOverlay("hull")}
            aria-pressed={overlays.hull}
            className={`px-3 py-1 rounded-full text-[11px] font-medium tracking-wide transition-all cursor-pointer border flex items-center gap-1.5 ${
              overlays.hull
                ? "bg-white/[0.11] text-[#f4f4f6] border-white/20"
                : "bg-transparent text-[#71717a] border-white/[0.08] hover:text-[#a1a1aa]"
            }`}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-yellow-400" />
            <span>Hull (Rc)</span>
          </button>

          <button
            type="button"
            onClick={() => onToggleOverlay("continuum")}
            aria-pressed={overlays.continuum}
            className={`px-3 py-1 rounded-full text-[11px] font-medium tracking-wide transition-all cursor-pointer border flex items-center gap-1.5 ${
              overlays.continuum
                ? "bg-white/[0.11] text-[#f4f4f6] border-white/20"
                : "bg-transparent text-[#71717a] border-white/[0.08] hover:text-[#a1a1aa]"
            }`}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            <span>Continuum (R&apos;)</span>
          </button>

          <button
            type="button"
            onClick={() => onToggleOverlay("refs")}
            aria-pressed={overlays.refs}
            className={`px-3 py-1 rounded-full text-[11px] font-medium tracking-wide transition-all cursor-pointer border flex items-center gap-1.5 ${
              overlays.refs
                ? "bg-white/[0.11] text-[#f4f4f6] border-white/20"
                : "bg-transparent text-[#71717a] border-white/[0.08] hover:text-[#a1a1aa]"
            }`}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-[#a1a1aa]" />
            <span>Ref Curves</span>
          </button>
        </div>

        <span className="font-mono text-[10px] text-[#71717a] tabular-nums shrink-0">nm</span>
      </div>
    </div>
  );
};
