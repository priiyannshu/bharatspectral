/**
 * TopCorridorPill.tsx - Slim Top-Left Smoky-Glass Brand, Corridor Switcher & Metadata Popover
 */

import React, { useState, useRef, useEffect, useMemo } from "react";
import { ArrowLeft, ChevronDown, Info, MapPin, Check, Search } from "lucide-react";
import { FlightlineFeature } from "../types/spectroscopy";
import { formatCorridorName } from "../lib/corridor_names";

function formatAcquisitionDate(raw?: string): string | null {
  if (!raw) return null;
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return raw;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(utcDate.getTime())) return raw;
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(utcDate);
}

interface TopCorridorPillProps {
  flightlines: FlightlineFeature[];
  activeFlightlineId: string | null;
  onSelectCorridor: (id: string) => void;
  onReturnToIndia: () => void;
  isInfoOpen?: boolean;
  onSetInfoOpen?: (open: boolean) => void;
}

export const TopCorridorPill: React.FC<TopCorridorPillProps> = ({
  flightlines,
  activeFlightlineId,
  onSelectCorridor,
  onReturnToIndia,
  isInfoOpen: controlledInfoOpen,
  onSetInfoOpen,
}) => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [uncontrolledInfoOpen, setUncontrolledInfoOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const isInfoOpen = controlledInfoOpen !== undefined ? controlledInfoOpen : uncontrolledInfoOpen;
  const setInfoOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === "function" ? next(isInfoOpen) : next;
    if (onSetInfoOpen) {
      onSetInfoOpen(resolved);
    } else {
      setUncontrolledInfoOpen(resolved);
    }
  };

  const activeFl = activeFlightlineId
    ? flightlines.find((f) => f.id === activeFlightlineId) || null
    : null;

  const filteredFlightlines = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return flightlines;
    return flightlines.filter(
      (fl) =>
        fl.id.toLowerCase().includes(q) ||
        fl.properties.name.toLowerCase().includes(q) ||
        fl.properties.agro_zone.toLowerCase().includes(q) ||
        fl.properties.sensor.toLowerCase().includes(q)
    );
  }, [flightlines, searchQuery]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsMenuOpen(false);
        setInfoOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsMenuOpen(false);
        setInfoOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleKey);
    };
  }, [onSetInfoOpen]);

  useEffect(() => {
    if (isMenuOpen) {
      setSearchQuery("");
      window.setTimeout(() => searchInputRef.current?.focus(), 20);
    }
  }, [isMenuOpen]);

  // Auto-close dropdown menu when (i) popover opens externally (e.g., via voice control)
  useEffect(() => {
    if (isInfoOpen) {
      setIsMenuOpen(false);
    }
  }, [isInfoOpen]);

  useEffect(() => {
    if (!activeFlightlineId) {
      setInfoOpen(false);
    }
  }, [activeFlightlineId]);

  const p = activeFl?.properties;

  return (
    <div
      ref={containerRef}
      className="absolute top-4 left-4 z-30 flex flex-col items-start pointer-events-auto no-print"
    >
      {/* Relative anchor wrapper so desktop info popover opens cleanly to the RIGHT with zero overlap */}
      <div className="relative flex items-start">
        {/* Primary h-10 Smoky Glass Pill */}
        <div className="glass-surface h-10 rounded-xl px-3 flex items-center gap-2 text-xs text-[#f4f4f6]">
          {/* Brand */}
          <button
            type="button"
            onClick={onReturnToIndia}
            className="flex items-center gap-2 pr-1 hover:opacity-90 transition-opacity cursor-pointer"
            title="Return to India Overview"
          >
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400" />
            </span>
            <span className="font-semibold tracking-[0.12em] text-[11px] text-[#f4f4f6]">
              BHARATSPECTRAL
            </span>
          </button>

          <div className="w-px h-4 glass-divider" />

          {/* Corridor Selector Trigger */}
          <button
            type="button"
            onClick={() => {
              setIsMenuOpen((prev) => !prev);
              setInfoOpen(false);
            }}
            className="flex items-center gap-1.5 px-2 py-1 rounded-lg hover:bg-white/[0.06] transition-colors cursor-pointer max-w-[210px]"
            aria-expanded={isMenuOpen}
            aria-haspopup="listbox"
          >
            <span
              className={`truncate text-[12px] font-medium ${
                activeFl ? "text-[#f4f4f6]" : "text-[#a1a1aa]"
              }`}
            >
              {activeFl ? formatCorridorName(activeFl.properties.name) : "Select Corridor"}
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-[#a1a1aa] shrink-0 transition-transform duration-150 ${
                isMenuOpen ? "rotate-180" : ""
              }`}
            />
          </button>

          {/* Corridor-Active Chips: ← India and ⓘ */}
          {activeFl && (
            <>
              <div className="w-px h-4 glass-divider" />
              <button
                type="button"
                onClick={() => {
                  setIsMenuOpen(false);
                  setInfoOpen(false);
                  onReturnToIndia();
                }}
                className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] text-[#a1a1aa] hover:text-[#f4f4f6] hover:bg-white/[0.06] transition-colors cursor-pointer whitespace-nowrap"
                title="Back to India Overview"
              >
                <ArrowLeft className="w-3 h-3" />
                <span>India</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setInfoOpen((prev) => !prev);
                  setIsMenuOpen(false);
                }}
                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                  isInfoOpen
                    ? "glass-elevated text-[#f4f4f6]"
                    : "text-[#a1a1aa] hover:text-[#f4f4f6] hover:bg-white/[0.06]"
                }`}
                title="Corridor Sensor Metadata"
                aria-expanded={isInfoOpen}
              >
                <Info className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>

        {/* Corridor Sensor Metadata Popover — anchored cleanly to the RIGHT on desktop so it never collides with CorridorLayerPill */}
        {isInfoOpen && p && (
          <div className="absolute top-12 left-0 sm:top-0 sm:left-full sm:ml-2.5 z-40 w-[300px] bg-[#121317]/95 backdrop-blur-xl border border-white/[0.12] shadow-2xl rounded-xl p-3.5 text-xs space-y-2.5 animate-subtle-in">
            <div className="flex items-start justify-between gap-2 pb-2 border-b border-white/[0.08]">
              <div>
                <div className="font-semibold text-[#f4f4f6] text-[12px] leading-snug">
                  {formatCorridorName(p.name)}
                </div>
                <div className="text-[10px] text-[#a1a1aa] mt-0.5">{p.agro_zone}</div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-y-1.5 gap-x-3 text-[11px]">
              <span className="text-[#71717a]">Sensor</span>
              <span className="font-mono text-[#f4f4f6] text-right">{p.sensor}</span>

              <span className="text-[#71717a]">Platform</span>
              <span className="font-mono text-[#f4f4f6] text-right">{p.platform}</span>

              {formatAcquisitionDate(p.acquisition_date) && (
                <>
                  <span className="text-[#71717a]">Acquisition Date</span>
                  <span className="font-mono text-[#f4f4f6] text-right tabular-nums">
                    {formatAcquisitionDate(p.acquisition_date)}
                  </span>
                </>
              )}

              <span className="text-[#71717a]">GSD Resolution</span>
              <span className="font-mono text-[#f4f4f6] text-right tabular-nums">{p.gsd_m} m</span>

              <span className="text-[#71717a]">Spectral Bands</span>
              <span className="font-mono text-[#f4f4f6] text-right tabular-nums">
                {p.total_bands} bands
              </span>

              <span className="text-[#71717a]">Wavelength Span</span>
              <span className="font-mono text-[#f4f4f6] text-right tabular-nums">
                {Math.round(p.wavelength_range_nm[0])}–{Math.round(p.wavelength_range_nm[1])} nm
              </span>
            </div>

            {p.primary_diagnostic && (
              <div className="pt-2 border-t border-white/[0.08] text-[11px] text-[#a1a1aa] leading-relaxed">
                {p.primary_diagnostic}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Corridor Dropdown Listbox (layered cleanly above CorridorLayerPill at z-40 with quick filter) */}
      {isMenuOpen && (
        <div
          role="listbox"
          className="mt-2 z-40 w-[310px] bg-[#121317]/95 backdrop-blur-xl border border-white/[0.12] shadow-2xl rounded-xl p-1.5 text-xs animate-subtle-in"
        >
          {/* Quick filter input for 43+ corridors */}
          {flightlines.length > 8 && (
            <div className="px-1.5 pb-1.5">
              <div className="flex items-center gap-1.5 px-2.5 h-8 rounded-lg bg-white/[0.05] border border-white/[0.08]">
                <Search className="w-3.5 h-3.5 text-[#71717a] shrink-0" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={`Filter ${flightlines.length} corridors...`}
                  className="w-full bg-transparent text-[11px] text-[#f4f4f6] placeholder-[#71717a] focus:outline-none select-text"
                />
              </div>
            </div>
          )}

          {!searchQuery.trim() && (
            <>
              <button
                type="button"
                role="option"
                aria-selected={activeFlightlineId === null}
                onClick={() => {
                  setIsMenuOpen(false);
                  onReturnToIndia();
                }}
                className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                  activeFlightlineId === null
                    ? "glass-elevated text-[#f4f4f6]"
                    : "text-[#a1a1aa] hover:bg-white/[0.05] hover:text-[#f4f4f6]"
                }`}
              >
                <div className="flex items-center gap-2">
                  <MapPin className="w-3.5 h-3.5 text-[#a1a1aa]" />
                  <div>
                    <div className="font-medium text-[12px]">India Overview</div>
                    <div className="text-[10px] text-[#71717a] font-mono">
                      {flightlines.length} Calibrated Swaths
                    </div>
                  </div>
                </div>
                {activeFlightlineId === null && <Check className="w-3.5 h-3.5 text-[#e4e4e7]" />}
              </button>

              {flightlines.length > 0 && <div className="my-1.5 h-px glass-divider" />}
            </>
          )}

          <div className="space-y-0.5 max-h-[320px] overflow-y-auto">
            {filteredFlightlines.length === 0 ? (
              <div className="px-3 py-4 text-center text-[11px] text-[#71717a]">
                No matching corridors
              </div>
            ) : (
              filteredFlightlines.map((fl) => {
                const isSelected = fl.id === activeFlightlineId;
                return (
                  <button
                    key={fl.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      setIsMenuOpen(false);
                      onSelectCorridor(fl.id);
                    }}
                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                      isSelected
                        ? "glass-elevated text-[#f4f4f6]"
                        : "text-[#f4f4f6]/85 hover:bg-white/[0.05]"
                    }`}
                  >
                    <div className="min-w-0 pr-2">
                      <div className="font-medium text-[12px] truncate">
                        {formatCorridorName(fl.properties.name)}
                      </div>
                      <div className="text-[10px] text-[#71717a] font-mono tabular-nums">
                        {fl.properties.sensor} · {fl.properties.total_bands}b · {fl.properties.gsd_m}m
                      </div>
                    </div>
                    {isSelected && <Check className="w-3.5 h-3.5 text-[#e4e4e7] shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
