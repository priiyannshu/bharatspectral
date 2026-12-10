/**
 * CorridorLayerPill.tsx - Contextual Band Mode Selector, Opacity Scrubber & Dynamic Scientific Colorbars
 */

import React from "react";
import { BandRenderingMode } from "../types/spectroscopy";
import { getColorbarForMode } from "../lib/colorbars";

interface CorridorLayerPillProps {
  visible: boolean;
  bandMode: BandRenderingMode;
  onChangeBandMode: (mode: BandRenderingMode) => void;
  opacity: number;
  onChangeOpacity: (opacity: number) => void;
}

const BAND_MODES: Array<{ id: BandRenderingMode; label: string; keyHint: string; title: string }> = [
  { id: "rgb", label: "RGB", keyHint: "1", title: "True Color (640 / 550 / 460 nm) [1]" },
  { id: "cir", label: "CIR", keyHint: "2", title: "Color Infrared (850 / 640 / 550 nm) [2]" },
  { id: "ndre", label: "NDRE", keyHint: "3", title: "Red-Edge Nitrogen Index [3]" },
  { id: "ndti", label: "NDTI", keyHint: "4", title: "Cellulose / Tillage Residue Index [4]" },
];

export const CorridorLayerPill: React.FC<CorridorLayerPillProps> = ({
  visible,
  bandMode,
  onChangeBandMode,
  opacity,
  onChangeOpacity,
}) => {
  if (!visible) return null;

  const colorbar = getColorbarForMode(bandMode);

  return (
    <div className="absolute top-16 left-4 z-20 flex flex-col items-start gap-1.5 pointer-events-auto animate-subtle-in no-print">
      {/* Row 1: Segmented Band Modes + Compact Opacity Scrubber */}
      <div className="glass-surface h-9 rounded-xl px-1.5 flex items-center gap-2 text-[11px]">
        <div className="flex items-center gap-0.5" role="radiogroup" aria-label="Band rendering mode">
          {BAND_MODES.map((m) => {
            const active = bandMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={active}
                title={m.title}
                onClick={() => onChangeBandMode(m.id)}
                className={`h-6 px-2.5 rounded-lg font-medium tracking-wide transition-all cursor-pointer ${
                  active
                    ? "glass-elevated text-[#f4f4f6] shadow-sm"
                    : "text-[#a1a1aa] hover:text-[#f4f4f6] hover:bg-white/[0.04]"
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>

        <div className="w-px h-4 glass-divider" />

        {/* Compact Opacity Scrubber */}
        <div className="flex items-center gap-2 pr-1.5">
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={opacity}
            onChange={(e) => onChangeOpacity(parseFloat(e.target.value))}
            aria-label="Swath layer opacity"
            className="glass-slider w-16"
          />
          <span className="font-mono text-[10px] text-[#a1a1aa] tabular-nums w-8 text-right">
            {Math.round(opacity * 100)}%
          </span>
        </div>
      </div>

      {/* Row 2: Dynamic Scientific Colorbar Strip (visible only in NDRE / NDTI) */}
      {colorbar && (
        <div className="glass-surface h-7 rounded-lg px-2.5 flex items-center gap-2.5 animate-subtle-in">
          <span
            className="font-mono text-[10px] font-semibold tracking-wider text-[#f4f4f6]"
            title={colorbar.title}
          >
            {colorbar.code}
          </span>

          <div className="flex items-center gap-2">
            <span className="font-mono text-[10px] text-[#a1a1aa] tabular-nums">
              {colorbar.ticks[0].value}
            </span>

            <div className="relative w-32 flex flex-col justify-center">
              <div
                className="h-2 w-full rounded-full border border-white/10"
                style={{ background: colorbar.gradientCss }}
              />
            </div>

            <span className="font-mono text-[10px] text-[#a1a1aa] tabular-nums">
              {colorbar.ticks[colorbar.ticks.length - 1].value}
            </span>
          </div>

          <div className="hidden sm:flex items-center gap-1.5 pl-1 border-l border-white/[0.08] font-mono text-[9px] text-[#71717a] tabular-nums">
            {colorbar.ticks.slice(1, -1).map((t) => (
              <span key={t.value}>· {t.value}</span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
