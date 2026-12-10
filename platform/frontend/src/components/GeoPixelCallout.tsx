/**
 * GeoPixelCallout.tsx - Geo-Tethered 3-Tab Scientific Callout
 * Anchors cleanly to the RIGHT of the active hyperspectral swath on desktop with a
 * 60fps SVG geo-tether leader line back to the cyan parcel reticle, keeping the entire
 * scene imagery completely unobstructed.
 */

import React, { useEffect, useRef, useState } from "react";
import { Loader2, X } from "lucide-react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { DiagnosticPayload, FlightlineFeature } from "../types/spectroscopy";
import { SpectralCanvas, SpectralOverlayState } from "./SpectralCanvas";
import { formatCorridorName } from "../lib/corridor_names";

export type CalloutTab = "spectrum" | "mix" | "indices";

interface GeoPixelCalloutProps {
  map: MapLibreMap | null;
  activeFlightline: FlightlineFeature | null;
  coord: { lat: number; lon: number } | null;
  payload: DiagnosticPayload | null;
  isLoading: boolean;
  isVisible?: boolean;
  activeTab: CalloutTab;
  onTabChange: (tab: CalloutTab) => void;
  overlays: SpectralOverlayState;
  onToggleOverlay: (key: keyof SpectralOverlayState) => void;
  onClose: () => void;
  autoEaseOnSelect?: boolean;
  isProgrammaticFlightActive?: () => boolean;
  hasLeftReport?: boolean;
}

type Placement = "right_of_scene" | "above" | "below" | "right" | "left";

const CALLOUT_MAX_WIDTH = 620;
const CALLOUT_MIN_DESKTOP_WIDTH = 500;
const CALLOUT_EST_HEIGHT = 478;
const STEM_GAP = 16;
const SWATH_CLEARANCE_GAP = 26;
const SAFE_PAD = { top: 96, right: 24, bottom: 96, left: 24 };

function computeCalloutWidth(vw: number, hasLeftReport: boolean): number {
  if (vw < 768) return Math.max(320, vw - 24);
  const leftGuard = hasLeftReport && vw >= 1024 ? Math.min(460, vw * 0.34) + 32 : 0;
  const maxAvailable = vw - SAFE_PAD.left - SAFE_PAD.right - leftGuard;
  const preferred = vw >= 1440 ? CALLOUT_MAX_WIDTH : Math.round(vw * 0.44);
  return Math.round(clamp(preferred, Math.min(CALLOUT_MIN_DESKTOP_WIDTH, maxAvailable), Math.min(CALLOUT_MAX_WIDTH, maxAvailable)));
}

function computeHamiltonPercentages(values: number[]): number[] {
  const sum = values.reduce((a, b) => a + b, 0);
  if (sum <= 1e-6) return values.map(() => 0);
  const exact = values.map((v) => (v / sum) * 100);
  const floors = exact.map((v) => Math.floor(v));
  const remainder = 100 - floors.reduce((a, b) => a + b, 0);
  const order = exact
    .map((v, idx) => ({ idx, frac: v - floors[idx] }))
    .sort((a, b) => b.frac - a.frac);
  for (let i = 0; i < remainder; i++) {
    floors[order[i % order.length].idx] += 1;
  }
  return floors;
}

function clamp(val: number, lo: number, hi: number): number {
  if (hi < lo) return lo;
  return Math.max(lo, Math.min(hi, val));
}

function getSwathCorners(fl: FlightlineFeature | null): Array<[number, number]> {
  if (!fl) return [];
  const corr = fl.properties.corridor_corners_lonlat;
  if (corr && corr.length >= 4) return corr;
  const c = fl.properties.corners_lonlat;
  if (c && c.length >= 4) return c;
  const b = fl.properties.corridor_bbox || fl.properties.bbox;
  if (b && b.length === 4) {
    return [
      [b[0], b[1]],
      [b[2], b[1]],
      [b[2], b[3]],
      [b[0], b[3]],
    ];
  }
  return [];
}

export const GeoPixelCallout: React.FC<GeoPixelCalloutProps> = ({
  map,
  activeFlightline,
  coord,
  payload,
  isLoading,
  isVisible = true,
  activeTab,
  onTabChange,
  overlays,
  onToggleOverlay,
  onClose,
  autoEaseOnSelect = true,
  isProgrammaticFlightActive,
  hasLeftReport = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stemRef = useRef<HTMLDivElement | null>(null);
  const tetherSvgRef = useRef<SVGSVGElement | null>(null);
  const tetherPathRef = useRef<SVGPathElement | null>(null);
  const tetherDotRef = useRef<SVGCircleElement | null>(null);

  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth < 768 : false
  );
  const [calloutWidth, setCalloutWidth] = useState<number>(() =>
    typeof window !== "undefined" ? computeCalloutWidth(window.innerWidth, hasLeftReport) : CALLOUT_MAX_WIDTH
  );

  useEffect(() => {
    const onResize = () => {
      setIsMobile(window.innerWidth < 768);
      setCalloutWidth(computeCalloutWidth(window.innerWidth, hasLeftReport));
    };
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [hasLeftReport]);

  // Gentle single camera ease on manual parcel click if near safe margin edges
  // Strictly blocked while any programmatic corridor flight is in progress so panBy NEVER cancels flyTo
  useEffect(() => {
    if (!map || !coord || !isVisible || isMobile || !autoEaseOnSelect) return;
    if (isProgrammaticFlightActive?.() || map.isMoving()) return;
    const pt = map.project([coord.lon, coord.lat]);
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const leftGuard = hasLeftReport && vw >= 1024 ? Math.min(460, vw * 0.34) : 0;
    const minSafeX = SAFE_PAD.left + leftGuard + 80;
    const maxSafeX = vw - SAFE_PAD.right - 80;
    const minSafeY = SAFE_PAD.top + 40;
    const maxSafeY = vh - SAFE_PAD.bottom - 40;

    let panX = 0;
    let panY = 0;

    if (pt.x < minSafeX) {
      panX = pt.x - minSafeX;
    } else if (pt.x > maxSafeX) {
      panX = pt.x - maxSafeX;
    }

    if (pt.y < minSafeY) {
      panY = pt.y - minSafeY;
    } else if (pt.y > maxSafeY) {
      panY = pt.y - maxSafeY;
    }

    if (Math.abs(panX) > 4 || Math.abs(panY) > 4) {
      map.panBy([panX, panY], { duration: 280 });
    }
  }, [map, coord?.lat, coord?.lon, isMobile, autoEaseOnSelect, hasLeftReport]);

  // 60fps direct-DOM coordinate projection: anchors to the RIGHT of the full swath on desktop
  useEffect(() => {
    if (!map || !coord || !isVisible || isMobile) return;

    const corners = getSwathCorners(activeFlightline);

    const updatePosition = () => {
      const el = containerRef.current;
      const stem = stemRef.current;
      const svg = tetherSvgRef.current;
      const path = tetherPathRef.current;
      const dot = tetherDotRef.current;
      if (!el) return;

      const pt = map.project([coord.lon, coord.lat]);
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const boxW = el.offsetWidth || calloutWidth;
      const boxH = el.offsetHeight || CALLOUT_EST_HEIGHT;

      // Project active corridor corners to find the swath's rightmost screen X
      let swathRightX = pt.x;
      if (corners.length >= 4) {
        let maxX = -Infinity;
        for (const [lon, lat] of corners) {
          const cp = map.project([lon, lat]);
          if (cp.x > maxX) maxX = cp.x;
        }
        if (Number.isFinite(maxX)) {
          swathRightX = maxX;
        }
      }

      const desiredRightOfSceneX = Math.max(pt.x + 32, swathRightX + SWATH_CLEARANCE_GAP);
      const fitsRightOfScene =
        vw >= 1024 && desiredRightOfSceneX + boxW <= vw - SAFE_PAD.right;

      const spaceAbove = pt.y - SAFE_PAD.top;
      const spaceBelow = vh - SAFE_PAD.bottom - pt.y;
      const spaceRight = vw - SAFE_PAD.right - pt.x;
      const spaceLeft = pt.x - SAFE_PAD.left;

      let placement: Placement = "right_of_scene";
      if (hasLeftReport && vw >= 1024) {
        // When a standalone diagnostic report card is docked on the left, ALWAYS keep
        // the pixel callout cleanly anchored on the right side so the scene stays centered.
        placement = "right_of_scene";
      } else if (fitsRightOfScene) {
        placement = "right_of_scene";
      } else if (pt.x <= vw * 0.55 && spaceRight >= boxW + STEM_GAP) {
        placement = "right";
      } else if (spaceLeft >= boxW + STEM_GAP) {
        placement = "left";
      } else if (spaceAbove >= boxH + STEM_GAP) {
        placement = "above";
      } else if (spaceBelow >= boxH + STEM_GAP) {
        placement = "below";
      } else {
        placement = spaceRight >= spaceLeft ? "right" : "left";
      }

      let x = 0;
      let y = 0;

      if (placement === "right_of_scene") {
        const minRightX =
          hasLeftReport && vw >= 1024
            ? Math.max(SAFE_PAD.left, vw - SAFE_PAD.right - boxW)
            : SAFE_PAD.left;
        x = clamp(desiredRightOfSceneX, minRightX, vw - SAFE_PAD.right - boxW);
        y = clamp(pt.y - boxH / 2, SAFE_PAD.top, vh - SAFE_PAD.bottom - boxH);
      } else if (placement === "right") {
        x = clamp(pt.x + STEM_GAP, SAFE_PAD.left, vw - SAFE_PAD.right - boxW);
        y = clamp(pt.y - boxH / 2, SAFE_PAD.top, vh - SAFE_PAD.bottom - boxH);
      } else if (placement === "left") {
        x = clamp(pt.x - boxW - STEM_GAP, SAFE_PAD.left, vw - SAFE_PAD.right - boxW);
        y = clamp(pt.y - boxH / 2, SAFE_PAD.top, vh - SAFE_PAD.bottom - boxH);
      } else if (placement === "above") {
        x = clamp(pt.x - boxW / 2, SAFE_PAD.left, vw - SAFE_PAD.right - boxW);
        y = clamp(pt.y - boxH - STEM_GAP, SAFE_PAD.top, vh - SAFE_PAD.bottom - boxH);
      } else {
        x = clamp(pt.x - boxW / 2, SAFE_PAD.left, vw - SAFE_PAD.right - boxW);
        y = clamp(pt.y + STEM_GAP, SAFE_PAD.top, vh - SAFE_PAD.bottom - boxH);
      }

      const offscreen = pt.x < -120 || pt.x > vw + 120 || pt.y < -120 || pt.y > vh + 120;
      el.style.opacity = offscreen ? "0" : "1";
      el.style.pointerEvents = offscreen ? "none" : "auto";
      el.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;

      // Render SVG geo-tether leader line when anchored cleanly to the right of the swath
      const useLeaderLine = placement === "right_of_scene" && !offscreen && x - pt.x > 22;

      if (svg && path && dot) {
        if (useLeaderLine) {
          const anchorY = clamp(pt.y, y + 28, y + boxH - 28);
          const midX = x - 18;
          svg.style.opacity = "1";
          path.setAttribute(
            "d",
            `M ${pt.x.toFixed(1)} ${pt.y.toFixed(1)} L ${midX.toFixed(1)} ${anchorY.toFixed(1)} L ${x.toFixed(
              1
            )} ${anchorY.toFixed(1)}`
          );
          dot.setAttribute("cx", x.toFixed(1));
          dot.setAttribute("cy", anchorY.toFixed(1));
        } else {
          svg.style.opacity = "0";
        }
      }

      if (stem) {
        if (useLeaderLine) {
          stem.style.display = "none";
        } else {
          stem.style.display = "block";
          const stemSize = 10;
          const half = stemSize / 2;
          stem.style.borderTopWidth = "0px";
          stem.style.borderRightWidth = "0px";
          stem.style.borderBottomWidth = "0px";
          stem.style.borderLeftWidth = "0px";

          if (placement === "above") {
            const sx = clamp(pt.x - x - half, 20, boxW - 20 - stemSize);
            stem.style.left = `${Math.round(sx)}px`;
            stem.style.top = `${boxH - half}px`;
            stem.style.borderRightWidth = "1px";
            stem.style.borderBottomWidth = "1px";
          } else if (placement === "below") {
            const sx = clamp(pt.x - x - half, 20, boxW - 20 - stemSize);
            stem.style.left = `${Math.round(sx)}px`;
            stem.style.top = `${-half}px`;
            stem.style.borderTopWidth = "1px";
            stem.style.borderLeftWidth = "1px";
          } else if (placement === "right" || placement === "right_of_scene") {
            const sy = clamp(pt.y - y - half, 20, boxH - 20 - stemSize);
            stem.style.left = `${-half}px`;
            stem.style.top = `${Math.round(sy)}px`;
            stem.style.borderBottomWidth = "1px";
            stem.style.borderLeftWidth = "1px";
          } else {
            const sy = clamp(pt.y - y - half, 20, boxH - 20 - stemSize);
            stem.style.left = `${boxW - half}px`;
            stem.style.top = `${Math.round(sy)}px`;
            stem.style.borderTopWidth = "1px";
            stem.style.borderRightWidth = "1px";
          }
        }
      }
    };

    updatePosition();
    map.on("move", updatePosition);
    map.on("zoom", updatePosition);
    map.on("rotate", updatePosition);
    map.on("pitch", updatePosition);
    map.on("resize", updatePosition);

    return () => {
      map.off("move", updatePosition);
      map.off("zoom", updatePosition);
      map.off("rotate", updatePosition);
      map.off("pitch", updatePosition);
      map.off("resize", updatePosition);
    };
  }, [map, activeFlightline, coord, isVisible, isMobile, activeTab, payload, hasLeftReport, calloutWidth]);

  if (!coord || !isVisible) return null;

  const latLabel = `${Math.abs(coord.lat).toFixed(4)}°${coord.lat >= 0 ? "N" : "S"}`;
  const lonLabel = `${Math.abs(coord.lon).toFixed(4)}°${coord.lon >= 0 ? "E" : "W"}`;

  const flightlineShort = payload?.coordinates.flightline_name
    ? formatCorridorName(payload.coordinates.flightline_name)
    : activeFlightline
    ? formatCorridorName(activeFlightline.properties.name)
    : "Calibrated Parcel";

  const sensorShort = payload
    ? `${payload.sensor.name.replace(" India", "")} · ${payload.sensor.total_bands}b · ${payload.sensor.ground_sampling_distance_m}m`
    : "Loading sensor...";

  const sub = payload?.subpixel_abundances;
  const sam = payload?.sam_classification;
  const idx = payload?.narrowband_indices;
  const cont = payload?.continuum_diagnostics;

  const [pGreen, pStressed, pSoil, pResidue, pWater] = sub
    ? computeHamiltonPercentages([
        sub.healthy_crop_fraction,
        sub.stressed_crop_fraction,
        sub.exposed_soil_fraction,
        sub.dry_residue_fraction,
        sub.standing_water_fraction,
      ])
    : [0, 0, 0, 0, 0];

  const pShadePct = sub?.shade_fraction !== undefined ? (sub.shade_fraction * 100).toFixed(1) : "0.0";

  const cardInner = (
    <div className="glass-surface rounded-2xl text-[#f4f4f6] overflow-hidden relative">
      {/* Header: Title • Coords • Sensor Pill • Close */}
      <div className="px-5 pt-4 pb-3 flex items-start justify-between gap-2 border-b border-white/[0.08]">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-[#f4f4f6] truncate">
            <span className="truncate">{flightlineShort}</span>
            <span className="text-[#71717a]">•</span>
            <span className="font-mono text-[12px] font-normal text-[#a1a1aa] tabular-nums shrink-0">
              {latLabel}, {lonLabel}
            </span>
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-[#71717a] tabular-nums">
            {sensorShort}
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          title="Close inspector (Esc)"
          aria-label="Close pixel inspector"
          className="p-1.5 rounded-lg text-[#71717a] hover:text-[#f4f4f6] hover:bg-white/[0.08] transition-colors cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Segmented 3-Tab Bar */}
      <div className="px-5 pt-3 pb-1.5">
        <div
          className="grid grid-cols-3 p-0.5 rounded-lg bg-white/[0.04] border border-white/[0.06] text-[12.5px]"
          role="tablist"
        >
          {(
            [
              { id: "spectrum", label: "Spectrum" },
              { id: "mix", label: "Sub-Pixel Mix" },
              { id: "indices", label: "Indices & Absorption" },
            ] as Array<{ id: CalloutTab; label: string }>
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onTabChange(tab.id)}
                className={`py-1.5 px-2.5 rounded-md font-medium truncate transition-all cursor-pointer ${
                  active
                    ? "glass-elevated text-[#f4f4f6] shadow-sm"
                    : "text-[#a1a1aa] hover:text-[#f4f4f6]"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Generous Scientific Body (auto-grows cleanly, never clips bottom chips) */}
      <div className="px-5 pt-3 pb-4 min-h-[368px] flex flex-col justify-between">
        {isLoading && !payload ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-2 text-[#a1a1aa] font-mono text-xs">
            <Loader2 className="w-4 h-4 animate-spin text-[#00d2ff]" />
            <span>Extracting pixel spectrum...</span>
          </div>
        ) : !payload ? (
          <div className="flex-1 flex items-center justify-center text-[#71717a] text-xs">
            No calibrated reflectance at this coordinate.
          </div>
        ) : activeTab === "spectrum" ? (
          <div className="relative flex-1 flex flex-col justify-center">
            <SpectralCanvas
              curveData={payload.spectral_curve}
              overlays={overlays}
              onToggleOverlay={onToggleOverlay}
            />
            {isLoading && (
              <div className="absolute top-2 right-2 glass-surface rounded-md px-2 py-0.5 flex items-center gap-1.5 text-[10px] font-mono text-[#a1a1aa]">
                <Loader2 className="w-3 h-3 animate-spin text-[#00d2ff]" />
                <span>Updating</span>
              </div>
            )}
          </div>
        ) : activeTab === "mix" && sub && sam ? (
          <div className="flex-1 flex flex-col justify-between text-xs">
            {/* Stacked 100% Hamilton Apportionment Bar */}
            <div className="space-y-2">
              <div className="flex items-center justify-between font-mono text-[11px] text-[#a1a1aa]">
                <span>FCLS Material Fractions</span>
                <span className="tabular-nums text-[#71717a]">Σ = 100%</span>
              </div>
              <div className="w-full h-3.5 rounded-full bg-white/[0.06] overflow-hidden flex border border-white/[0.08]">
                {pGreen > 0 && <div style={{ width: `${pGreen}%` }} className="bg-emerald-500" />}
                {pStressed > 0 && <div style={{ width: `${pStressed}%` }} className="bg-amber-500" />}
                {pSoil > 0 && <div style={{ width: `${pSoil}%` }} className="bg-[#b45309]" />}
                {pResidue > 0 && <div style={{ width: `${pResidue}%` }} className="bg-yellow-400" />}
                {pWater > 0 && <div style={{ width: `${pWater}%` }} className="bg-cyan-500" />}
              </div>
            </div>

            {/* Clean 2-Column Raw Numerical Table */}
            <div className="grid grid-cols-2 gap-x-6 gap-y-2.5 py-3 font-mono text-[12.5px] tabular-nums">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[#a1a1aa] font-sans">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                  Healthy Canopy
                </span>
                <span className="text-[#f4f4f6]">{(sub.healthy_crop_fraction * 100).toFixed(1)}%</span>
              </div>

              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[#a1a1aa] font-sans">
                  <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                  Stressed Canopy
                </span>
                <span className="text-[#f4f4f6]">{(sub.stressed_crop_fraction * 100).toFixed(1)}%</span>
              </div>

              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[#a1a1aa] font-sans">
                  <span className="w-2 h-2 rounded-full bg-[#b45309] shrink-0" />
                  Exposed Soil
                </span>
                <span className="text-[#f4f4f6]">{(sub.exposed_soil_fraction * 100).toFixed(1)}%</span>
              </div>

              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[#a1a1aa] font-sans">
                  <span className="w-2 h-2 rounded-full bg-yellow-400 shrink-0" />
                  Dry Residue
                </span>
                <span className="text-[#f4f4f6]">{(sub.dry_residue_fraction * 100).toFixed(1)}%</span>
              </div>

              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[#a1a1aa] font-sans">
                  <span className="w-2 h-2 rounded-full bg-cyan-500 shrink-0" />
                  Standing Water
                </span>
                <span className="text-[#f4f4f6]">{(sub.standing_water_fraction * 100).toFixed(1)}%</span>
              </div>

              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[#a1a1aa] font-sans">
                  <span className="w-2 h-2 rounded-full bg-zinc-500 shrink-0" />
                  Photometric Shade
                </span>
                <span className="text-[#f4f4f6]">{pShadePct}%</span>
              </div>

              <div className="col-span-2 flex items-center justify-between pt-1.5 border-t border-white/[0.06]">
                <span className="text-[#71717a] font-sans">FCLS Residual RMSE</span>
                <span className="text-[#f4f4f6]">{sub.reconstruction_rmse.toFixed(4)}</span>
              </div>
            </div>

            {/* SAM Top Match Footer */}
            <div className="pt-2.5 border-t border-white/[0.08] flex items-center justify-between gap-2 text-[11.5px]">
              <span className="text-[#71717a] shrink-0">SAM Match</span>
              <span className="font-mono text-[#f4f4f6] truncate tabular-nums text-right">
                {sam.top_match} · {sam.confidence_pct.toFixed(1)}% · {sam.spectral_angle_rad.toFixed(3)} rad
              </span>
            </div>
          </div>
        ) : activeTab === "indices" && idx && cont ? (
          <div className="flex-1 flex flex-col justify-between">
            {/* 5-Column Narrowband Indices Compact Row */}
            <div className="grid grid-cols-5 gap-2.5">
              {[
                { label: "NDRE", value: idx.ndre.toFixed(3) },
                { label: "PRI", value: idx.pri.toFixed(3) },
                { label: "WBI", value: idx.wbi.toFixed(3) },
                { label: "NDTI", value: idx.ndti.toFixed(3) },
                { label: "MTCI", value: idx.mtci.toFixed(2) },
              ].map((item) => (
                <div
                  key={item.label}
                  className="rounded-xl bg-white/[0.04] border border-white/[0.07] py-3 px-2 text-center"
                >
                  <div className="font-mono text-[10.5px] text-[#71717a] tracking-wider">{item.label}</div>
                  <div className="font-mono text-[14.5px] font-semibold text-[#f4f4f6] tabular-nums mt-1">
                    {item.value}
                  </div>
                </div>
              ))}
            </div>

            {/* 5 Continuum Absorption Depth Key-Value Rows */}
            <div className="pt-3.5 border-t border-white/[0.08] space-y-2.5 text-[12.5px]">
              <div className="flex items-center justify-between">
                <span className="text-[#a1a1aa]">680 nm Chl-a Depth</span>
                <span className="font-mono text-[#f4f4f6] tabular-nums">
                  {cont.chlorophyll_depth_680nm.toFixed(3)}{" "}
                  <span className="text-[#71717a]">(AUC {cont.chlorophyll_auc.toFixed(2)})</span>
                </span>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-[#a1a1aa]">Red-Edge Inflection</span>
                <span className="font-mono text-[#f4f4f6] tabular-nums">
                  {cont.red_edge_inflection_nm.toFixed(1)} nm{" "}
                  <span className="text-[#71717a]">
                    ({cont.red_edge_shift_nm >= 0 ? "+" : ""}
                    {cont.red_edge_shift_nm.toFixed(1)} nm)
                  </span>
                </span>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-[#a1a1aa]">970 nm H₂O Depth</span>
                <span className="font-mono text-[#f4f4f6] tabular-nums">
                  {cont.water_depth_970nm.toFixed(3)}
                </span>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-[#a1a1aa]">2100 nm Cellulose Depth</span>
                <span className="font-mono text-[#f4f4f6] tabular-nums">
                  {cont.cellulose_depth_2100nm.toFixed(3)}
                </span>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-[#a1a1aa]">2200 nm Al-OH Clay Depth</span>
                <span className="font-mono text-[#f4f4f6] tabular-nums">
                  {cont.clay_hydroxyl_depth_2200nm.toFixed(3)}
                </span>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );

  // Mobile (<768px) docked bottom card above Spotlight bar
  if (isMobile) {
    return (
      <div className="fixed left-3 right-3 bottom-[80px] z-20 max-h-[60vh] overflow-y-auto pointer-events-auto animate-subtle-in no-print">
        {cardInner}
      </div>
    );
  }

  return (
    <>
      {/* 60fps SVG Geo-Tether Leader Line from Cyan Reticle -> Right-of-Scene Callout */}
      <svg
        ref={tetherSvgRef}
        className="fixed inset-0 w-full h-full z-15 pointer-events-none no-print"
        style={{ opacity: 0 }}
      >
        <path
          ref={tetherPathRef}
          fill="none"
          stroke="rgba(0, 210, 255, 0.55)"
          strokeWidth="1.35"
          strokeDasharray="3 3"
        />
        <circle ref={tetherDotRef} r="3" fill="#00d2ff" />
      </svg>

      {/* Desktop Geo-Tethered Callout Card */}
      <div
        ref={containerRef}
        style={{ width: `${calloutWidth}px`, willChange: "transform" }}
        className="fixed top-0 left-0 z-20 pointer-events-auto no-print"
      >
        {cardInner}
        <div
          ref={stemRef}
          className="callout-stem absolute w-[10px] h-[10px] rotate-45 pointer-events-none"
          style={{ borderStyle: "solid" }}
        />
      </div>
    </>
  );
};
