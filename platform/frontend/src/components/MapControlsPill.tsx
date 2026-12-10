/**
 * MapControlsPill.tsx - Unified Top-Right Basemap Switch + Custom Zoom & Rotating Compass
 * Replaces MapLibre's default NavigationControl and BasemapToggle with zero collision.
 */

import React, { useEffect, useRef } from "react";
import { Plus, Minus, Compass } from "lucide-react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { BasemapMode } from "../types/spectroscopy";

interface MapControlsPillProps {
  map: MapLibreMap | null;
  basemapMode: BasemapMode;
  onChangeBasemap: (mode: BasemapMode) => void;
  onManualCameraControl?: () => void;
}

export const MapControlsPill: React.FC<MapControlsPillProps> = ({
  map,
  basemapMode,
  onChangeBasemap,
  onManualCameraControl,
}) => {
  const compassIconRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (!map) return;
    const syncBearing = () => {
      if (compassIconRef.current) {
        const bearing = map.getBearing();
        compassIconRef.current.style.transform = `rotate(${-bearing}deg)`;
      }
    };
    syncBearing();
    map.on("rotate", syncBearing);
    map.on("pitch", syncBearing);
    return () => {
      map.off("rotate", syncBearing);
      map.off("pitch", syncBearing);
    };
  }, [map]);

  const handleZoomIn = () => {
    onManualCameraControl?.();
    map?.zoomIn({ duration: 220 });
  };

  const handleZoomOut = () => {
    onManualCameraControl?.();
    map?.zoomOut({ duration: 220 });
  };

  const handleResetNorth = () => {
    onManualCameraControl?.();
    map?.easeTo({ bearing: 0, pitch: 0, duration: 280 });
  };

  return (
    <div className="absolute top-4 right-4 z-20 pointer-events-auto no-print">
      <div className="glass-surface h-10 rounded-xl px-1.5 flex items-center gap-1.5 text-xs">
        {/* Segmented Basemap Switch */}
        <div className="flex items-center gap-0.5" role="radiogroup" aria-label="Basemap mode">
          <button
            type="button"
            role="radio"
            aria-checked={basemapMode === "dark"}
            onClick={() => onChangeBasemap("dark")}
            className={`h-7 px-2.5 rounded-lg text-[11px] font-medium transition-all cursor-pointer ${
              basemapMode === "dark"
                ? "glass-elevated text-[#f4f4f6]"
                : "text-[#a1a1aa] hover:text-[#f4f4f6] hover:bg-white/[0.04]"
            }`}
          >
            Dark
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={basemapMode === "satellite"}
            onClick={() => onChangeBasemap("satellite")}
            className={`h-7 px-2.5 rounded-lg text-[11px] font-medium transition-all cursor-pointer ${
              basemapMode === "satellite"
                ? "glass-elevated text-[#f4f4f6]"
                : "text-[#a1a1aa] hover:text-[#f4f4f6] hover:bg-white/[0.04]"
            }`}
          >
            Sat
          </button>
        </div>

        <div className="w-px h-4 glass-divider" />

        {/* Custom Zoom & Compass Buttons */}
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={handleZoomIn}
            title="Zoom in"
            aria-label="Zoom in"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#a1a1aa] hover:text-[#f4f4f6] hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleZoomOut}
            title="Zoom out"
            aria-label="Zoom out"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#a1a1aa] hover:text-[#f4f4f6] hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleResetNorth}
            title="Reset bearing & pitch to North"
            aria-label="Reset compass"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#a1a1aa] hover:text-[#f4f4f6] hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            <Compass
              ref={compassIconRef}
              className="w-3.5 h-3.5 transition-transform duration-75"
            />
          </button>
        </div>
      </div>
    </div>
  );
};
