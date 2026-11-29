/**
 * App.tsx - Master Remote Sensing Workstation Layout
 */

import React, { useState, useEffect, useRef, useCallback } from "react";
import { ChevronDown, ChevronUp, Loader2 } from "lucide-react";
import {
  BandRenderingMode,
  BasemapMode,
  DiagnosticPayload,
  FlightlinesManifest,
} from "./types/spectroscopy";
import { ApiHttpError, fetchFlightlines, fetchSpectrum } from "./lib/api";
import { MapCanvas } from "./components/MapCanvas";
import { BasemapToggle } from "./components/BasemapToggle";
import { FlightlineDock } from "./components/FlightlineDock";
import { SpectralCurveDock } from "./components/SpectralCurveDock";
import { TelemetryHUD } from "./components/TelemetryHUD";
import { CopilotDrawer } from "./components/CopilotDrawer";

export const App: React.FC = () => {
  const [manifest, setManifest] = useState<FlightlinesManifest | null>(null);
  const [selectedFlightlineId, setSelectedFlightlineId] = useState<string>("vidarbha_wardha_cotton");
  const [selectedCoord, setSelectedCoord] = useState<{ lat: number; lon: number } | null>(null);
  const [payload, setPayload] = useState<DiagnosticPayload | null>(null);
  const [isLoadingSpectrum, setIsLoadingSpectrum] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  // Map display settings
  const [basemapMode, setBasemapMode] = useState<BasemapMode>("dark");
  const [bandMode, setBandMode] = useState<BandRenderingMode>("rgb");
  const [opacity, setOpacity] = useState<number>(0.85);

  // UI Docks & Drawer
  const [isCopilotOpen, setIsCopilotOpen] = useState(false);
  const [isBottomDockExpanded, setIsBottomDockExpanded] = useState(true);
  const [centerTrigger, setCenterTrigger] = useState(0);

  const spectrumAbortRef = useRef<AbortController | null>(null);

  const loadSpectrum = useCallback(async (flId: string, lat?: number, lon?: number) => {
    if (spectrumAbortRef.current) {
      spectrumAbortRef.current.abort();
    }
    const controller = new AbortController();
    spectrumAbortRef.current = controller;

    setIsLoadingSpectrum(true);
    setStatusError(null);
    try {
      const data = await fetchSpectrum(flId, lat, lon, controller.signal);
      if (spectrumAbortRef.current !== controller) return;
      setPayload(data);
      setSelectedCoord({ lat: data.coordinates.latitude, lon: data.coordinates.longitude });
    } catch (err: any) {
      if (err?.name === "AbortError" || spectrumAbortRef.current !== controller) {
        return;
      }
      console.error("Spectrum fetch error:", err);
      if (err instanceof ApiHttpError && err.status === 422) {
        setPayload(null);
      }
      setStatusError(err?.message || "Failed to extract pixel spectrum.");
    } finally {
      if (spectrumAbortRef.current === controller) {
        setIsLoadingSpectrum(false);
      }
    }
  }, []);

  // Load Flightlines Manifest on Mount
  useEffect(() => {
    const controller = new AbortController();
    fetchFlightlines(controller.signal)
      .then((m) => {
        setManifest(m);
        if (m.features.length > 0) {
          const first = m.features[0];
          setSelectedFlightlineId(first.id);
          const center = first.properties.center;
          const initialCoord = { lat: center[1], lon: center[0] };
          setSelectedCoord(initialCoord);
          loadSpectrum(first.id, initialCoord.lat, initialCoord.lon);
        }
      })
      .catch((err) => {
        if (err?.name === "AbortError") return;
        console.error("Manifest load error:", err);
        setStatusError(err?.message || "Failed to load flightlines manifest.");
      });

    return () => {
      controller.abort();
      if (spectrumAbortRef.current) {
        spectrumAbortRef.current.abort();
      }
    };
  }, [loadSpectrum]);

  const handleSelectFlightline = useCallback(
    (id: string) => {
      setSelectedFlightlineId(id);
      setPayload(null);
      setStatusError(null);
      const fl = manifest?.features.find((f) => f.id === id);
      if (fl) {
        const center = fl.properties.center;
        const coord = { lat: center[1], lon: center[0] };
        setSelectedCoord(coord);
        loadSpectrum(id, coord.lat, coord.lon);
      } else {
        loadSpectrum(id);
      }
    },
    [manifest, loadSpectrum]
  );

  const handleSelectPixel = useCallback(
    (lat: number, lon: number, flightlineId: string) => {
      if (flightlineId !== selectedFlightlineId) {
        setSelectedFlightlineId(flightlineId);
        setPayload(null);
      }
      setSelectedCoord({ lat, lon });
      loadSpectrum(flightlineId, lat, lon);
    },
    [selectedFlightlineId, loadSpectrum]
  );

  const handleFlyToCorridor = useCallback(() => {
    setCenterTrigger((c) => c + 1);
    const fl = manifest?.features.find((f) => f.id === selectedFlightlineId);
    if (fl && fl.properties.center) {
      const center = fl.properties.center;
      const coord = { lat: center[1], lon: center[0] };
      setSelectedCoord(coord);
      loadSpectrum(selectedFlightlineId, coord.lat, coord.lon);
    }
  }, [manifest, selectedFlightlineId, loadSpectrum]);

  // Keyboard Shortcuts (1-4 for band modes outside text inputs, ESC for drawer)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsCopilotOpen(false);
        return;
      }
      const target = e.target as HTMLElement | null;
      const tagName = target?.tagName;
      if (
        tagName === "INPUT" ||
        tagName === "TEXTAREA" ||
        tagName === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }

      if (e.key === "1") {
        setBandMode("rgb");
      } else if (e.key === "2") {
        setBandMode("cir");
      } else if (e.key === "3") {
        setBandMode("ndre");
      } else if (e.key === "4") {
        setBandMode("ndti");
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#080b0f] font-sans">
      {/* 100% Viewport Map Canvas */}
      <MapCanvas
        manifest={manifest}
        selectedFlightlineId={selectedFlightlineId}
        selectedCoord={selectedCoord}
        onSelectPixel={handleSelectPixel}
        basemapMode={basemapMode}
        bandMode={bandMode}
        opacity={opacity}
        centerTrigger={centerTrigger}
      />

      {/* Top Right Basemap Toggle */}
      <BasemapToggle currentBasemap={basemapMode} onChangeBasemap={setBasemapMode} />

      {/* Top Left Floating Flightline Dock */}
      <FlightlineDock
        flightlines={manifest?.features || []}
        selectedId={selectedFlightlineId}
        onSelectFlightline={handleSelectFlightline}
        bandMode={bandMode}
        onChangeBandMode={setBandMode}
        opacity={opacity}
        onChangeOpacity={setOpacity}
        onFlyToCorridor={handleFlyToCorridor}
        currentCoord={selectedCoord}
      />

      {/* Floating Bottom-Right Spectroscopy Dock */}
      <div className="absolute bottom-4 right-4 z-20 w-[640px] max-w-[calc(100vw-32px)] flex flex-col space-y-2 pointer-events-auto">
        {/* Toggle Collapse Bar */}
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-2">
            {isLoadingSpectrum && (
              <span className="flex items-center space-x-1.5 px-2.5 py-1 rounded bg-[#0d1117]/90 text-[#00d2ff] border border-[#253041] text-[10px] font-mono">
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>Extracting Pixel Spectrum...</span>
              </span>
            )}
            {statusError && !isLoadingSpectrum && (
              <span className="px-2.5 py-1 rounded bg-rose-950/90 text-rose-300 border border-rose-700 text-[10px] font-mono">
                {statusError}
              </span>
            )}
          </div>

          <button
            onClick={() => setIsBottomDockExpanded((prev) => !prev)}
            className="flex items-center space-x-1.5 px-3 py-1 rounded-md bg-[#0d1117]/90 text-slate-400 hover:text-white border border-[#253041] text-[11px] font-mono backdrop-blur transition-all"
          >
            {isBottomDockExpanded ? (
              <>
                <span>Collapse Spectroscopy HUD</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </>
            ) : (
              <>
                <span>Expand Spectroscopy HUD</span>
                <ChevronUp className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        </div>

        {isBottomDockExpanded && (
          <div className="space-y-3 animate-in fade-in duration-200">
            {/* Hyperspectral Curve Visualizer */}
            <SpectralCurveDock
              curveData={payload ? payload.spectral_curve : null}
              sensorName={payload?.sensor.name}
              totalBands={payload?.sensor.total_bands}
            />

            {/* Numerical Telemetry HUD */}
            <TelemetryHUD payload={payload} onOpenCopilot={() => setIsCopilotOpen(true)} />
          </div>
        )}
      </div>

      {/* On-Demand Remote Sensing Specialist Drawer */}
      <CopilotDrawer
        isOpen={isCopilotOpen}
        onClose={() => setIsCopilotOpen(false)}
        telemetry={payload}
      />
    </div>
  );
};
export default App;
