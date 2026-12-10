/**
 * App.tsx - BharatSpectral Minimalist WebGIS & Gemini Live Voice Workstation
 *
 * Orchestrates:
 * 1. India Overview -> Corridor Fly-In (zero auto-sample) -> Geo-Tethered Parcel Inspection
 * 2. Bidirectional WebGIS tool-calling bridge (navigateMap, setMapLayer, inspectLocation, renderDiagnosticReport)
 * 3. Non-intrusive smoky-glass toast notifications & auto-collapsing Spotlight thread
 */

import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import {
  BandRenderingMode,
  BasemapMode,
  DiagnosticPayload,
  FlightlineFeature,
  FlightlinesManifest,
} from "./types/spectroscopy";
import {
  CameraPoseSnapshot,
  CopilotStatus,
  DiagnosticReportData,
  MapContextSnapshot,
  WebGISToolCall,
} from "./types/copilot";
import { ApiHttpError, fetchCopilotStatus, fetchFlightlines, fetchSpectrum } from "./lib/api";
import { executePlatformCatalogQuery } from "./lib/catalog_query";
import { buildEnrichedDiagnosticReport } from "./lib/report_builder";
import {
  copyDiagnosticReportMarkdown,
  downloadDiagnosticReportMarkdown,
  downloadDiagnosticReportPdf,
} from "./lib/pdf_export";
import {
  CameraTargetPose,
  computeCorridorCameraPose,
  computeIndiaOverviewPose,
  CorridorFlyOverrides,
  createMapFlightController,
  FramingLayoutOptions,
  INDIA_OVERVIEW_ZOOM,
  MapFlightController,
  normalizeBearing,
  resolveCorridorTarget,
} from "./lib/camera_choreography";
import { MapCanvas } from "./components/MapCanvas";
import { TopCorridorPill } from "./components/TopCorridorPill";
import { CorridorLayerPill } from "./components/CorridorLayerPill";
import { MapControlsPill } from "./components/MapControlsPill";
import { CalloutTab, GeoPixelCallout } from "./components/GeoPixelCallout";
import { SpectralOverlayState } from "./components/SpectralCanvas";
import { SpotlightCopilot, SpotlightCopilotActions } from "./components/SpotlightCopilot";
import { DiagnosticReportCard } from "./components/DiagnosticReportCard";

export const App: React.FC = () => {
  const [manifest, setManifest] = useState<FlightlinesManifest | null>(null);
  const [mapInstance, setMapInstance] = useState<MapLibreMap | null>(null);

  // Spatial choreography state: launches at India Overview (activeFlightlineId = null, selectedCoord = null)
  const [activeFlightlineId, setActiveFlightlineId] = useState<string | null>(null);
  const [selectedCoord, setSelectedCoord] = useState<{ lat: number; lon: number } | null>(null);
  const [payload, setPayload] = useState<DiagnosticPayload | null>(null);
  const [isLoadingSpectrum, setIsLoadingSpectrum] = useState(false);

  // Map display settings (color composite is tracked per corridor so toggling affects only the active corridor)
  const [basemapMode, setBasemapMode] = useState<BasemapMode>("dark");
  const [corridorBandModes, setCorridorBandModes] = useState<Record<string, BandRenderingMode>>({});
  const [opacity, setOpacity] = useState<number>(0.85);

  const activeBandMode: BandRenderingMode = activeFlightlineId
    ? corridorBandModes[activeFlightlineId] ?? "rgb"
    : "rgb";

  const handleChangeBandMode = useCallback((mode: BandRenderingMode) => {
    const flId = activeFlightlineIdRef.current;
    if (!flId) return;
    setCorridorBandModes((prev) => {
      if ((prev[flId] ?? "rgb") === mode) return prev;
      if (mode === "rgb") {
        const next = { ...prev };
        delete next[flId];
        return next;
      }
      return { ...prev, [flId]: mode };
    });
  }, []);

  // Geo-callout state (controlled so Copilot tools can switch tabs & overlays)
  const [isCalloutVisible, setIsCalloutVisible] = useState<boolean>(true);
  const [calloutTab, setCalloutTab] = useState<CalloutTab>("spectrum");
  const [calloutAutoEase, setCalloutAutoEase] = useState<boolean>(false);
  const [overlays, setOverlays] = useState<SpectralOverlayState>({
    hull: true,
    continuum: false,
    refs: false,
  });

  // Workspace chrome & camera telemetry state
  const [isSensorInfoOpen, setIsSensorInfoOpen] = useState<boolean>(false);
  const [isAudioMuted, setIsAudioMuted] = useState<boolean>(false);
  const [cameraPose, setCameraPose] = useState<CameraPoseSnapshot>({
    zoom: INDIA_OVERVIEW_ZOOM,
    pitch: 0,
    bearing: 0,
  });

  // Spotlight Copilot state
  const [copilotStatus, setCopilotStatus] = useState<CopilotStatus>({
    liveVoiceConfigured: false,
    textEngine: "workers-ai",
  });
  const [isThreadExpanded, setIsThreadExpanded] = useState(false);

  // Standalone Left-Side Diagnostic Report Card (closable via × while staying archived in thread)
  const [activeStandaloneReport, setActiveStandaloneReport] = useState<DiagnosticReportData | null>(
    null
  );
  const [hasArchivedCorridorReport, setHasArchivedCorridorReport] = useState<boolean>(false);

  // Non-intrusive smoky-glass toast
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const spectrumAbortRef = useRef<AbortController | null>(null);
  const flightControllerRef = useRef<MapFlightController | null>(null);
  const pendingFlightRef = useRef<(() => void) | null>(null);
  const reframeRafRef = useRef<number | null>(null);
  const latestCorridorReportRef = useRef<DiagnosticReportData | null>(null);
  const copilotActionsRef = useRef<SpotlightCopilotActions | null>(null);

  // Refs for async tool-call bridge
  const manifestRef = useRef(manifest);
  manifestRef.current = manifest;

  const activeFlightlineIdRef = useRef(activeFlightlineId);
  activeFlightlineIdRef.current = activeFlightlineId;

  const selectedCoordRef = useRef(selectedCoord);
  selectedCoordRef.current = selectedCoord;

  const payloadRef = useRef(payload);
  payloadRef.current = payload;

  const isCalloutVisibleRef = useRef(isCalloutVisible);
  isCalloutVisibleRef.current = isCalloutVisible;

  const activeStandaloneReportRef = useRef(activeStandaloneReport);
  activeStandaloneReportRef.current = activeStandaloneReport;

  const isSensorInfoOpenRef = useRef(isSensorInfoOpen);
  isSensorInfoOpenRef.current = isSensorInfoOpen;

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 3400);
  }, []);

  // Load manifest & copilot status on mount (zero auto-fly, zero auto-sample!)
  useEffect(() => {
    const controller = new AbortController();

    fetchFlightlines(controller.signal)
      .then((m) => setManifest(m))
      .catch((err) => {
        if (err?.name === "AbortError") return;
        console.error("Manifest load error:", err);
        showToast("Unable to load hyperspectral flightlines manifest.");
      });

    fetchCopilotStatus(controller.signal)
      .then((s) => setCopilotStatus(s))
      .catch(() => {});

    return () => {
      controller.abort();
      spectrumAbortRef.current?.abort();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, [showToast]);

  // Attach deterministic imperative MapFlightController & track settled camera pose
  useEffect(() => {
    if (!mapInstance) {
      flightControllerRef.current?.dispose();
      flightControllerRef.current = null;
      return;
    }

    const controller = createMapFlightController(mapInstance);
    flightControllerRef.current = controller;

    if (pendingFlightRef.current) {
      const queued = pendingFlightRef.current;
      pendingFlightRef.current = null;
      queued();
    }

    const syncPose = () => {
      setCameraPose({
        zoom: Number(mapInstance.getZoom().toFixed(2)),
        pitch: Number(mapInstance.getPitch().toFixed(1)),
        bearing: Number(normalizeBearing(mapInstance.getBearing()).toFixed(1)),
      });
    };
    syncPose();
    mapInstance.on("moveend", syncPose);
    return () => {
      mapInstance.off("moveend", syncPose);
      if (reframeRafRef.current !== null) {
        window.cancelAnimationFrame(reframeRafRef.current);
        reframeRafRef.current = null;
      }
      controller.dispose();
      if (flightControllerRef.current === controller) {
        flightControllerRef.current = null;
      }
    };
  }, [mapInstance]);

  const cancelPendingReframe = useCallback(() => {
    if (reframeRafRef.current !== null) {
      window.cancelAnimationFrame(reframeRafRef.current);
      reframeRafRef.current = null;
    }
  }, []);

  const isProgrammaticFlightActive = useCallback(() => {
    return flightControllerRef.current?.isProgrammaticFlightActive() ?? false;
  }, []);

  const flyToCorridor = useCallback(
    (
      fl: FlightlineFeature,
      opts?: {
        layout?: FramingLayoutOptions;
        overrides?: CorridorFlyOverrides;
        mode?: "fly" | "ease";
        durationMs?: number;
      }
    ): CameraTargetPose => {
      cancelPendingReframe();
      const layout: FramingLayoutOptions = opts?.layout ?? {
        hasLeftReport: false,
        hasRightCallout: true,
      };
      const execute = (ctrl: MapFlightController): CameraTargetPose => {
        const pose = computeCorridorCameraPose(
          fl,
          ctrl.getViewportSize(),
          layout,
          opts?.overrides
        );
        return ctrl.flyToPose(pose, {
          kind: "corridor",
          mode: opts?.mode ?? "fly",
          durationMs: opts?.durationMs,
        });
      };

      const ctrl = flightControllerRef.current;
      if (ctrl) {
        pendingFlightRef.current = null;
        return execute(ctrl);
      }

      // Map not mounted yet: compute fallback pose & queue flight to fire immediately on mount
      const fallbackViewport = {
        width: typeof window !== "undefined" ? window.innerWidth : 1440,
        height: typeof window !== "undefined" ? window.innerHeight : 900,
      };
      const fallbackPose = computeCorridorCameraPose(
        fl,
        fallbackViewport,
        layout,
        opts?.overrides
      );
      pendingFlightRef.current = () => {
        if (flightControllerRef.current) {
          execute(flightControllerRef.current);
        }
      };
      return fallbackPose;
    },
    [cancelPendingReframe]
  );

  const flyToIndiaOverview = useCallback((): CameraTargetPose => {
    cancelPendingReframe();
    const target = computeIndiaOverviewPose();
    const ctrl = flightControllerRef.current;
    if (ctrl) {
      pendingFlightRef.current = null;
      return ctrl.flyToPose(target, { kind: "overview", mode: "fly" });
    }
    pendingFlightRef.current = () => {
      flightControllerRef.current?.flyToPose(target, { kind: "overview", mode: "fly" });
    };
    return target;
  }, [cancelPendingReframe]);

  const loadSpectrum = useCallback(
    async (
      flId: string,
      lat?: number,
      lon?: number,
      opts?: { silentOn422?: boolean }
    ): Promise<DiagnosticPayload | null> => {
      spectrumAbortRef.current?.abort();
      const controller = new AbortController();
      spectrumAbortRef.current = controller;

      setIsLoadingSpectrum(true);
      try {
        const data = await fetchSpectrum(flId, lat, lon, controller.signal);
        if (spectrumAbortRef.current !== controller) return null;
        payloadRef.current = data;
        setPayload(data);
        setSelectedCoord({ lat: data.coordinates.latitude, lon: data.coordinates.longitude });
        return data;
      } catch (err: any) {
        if (err?.name === "AbortError" || spectrumAbortRef.current !== controller) {
          return null;
        }
        if (err instanceof ApiHttpError && err.status === 422) {
          // If auto-sampling a corridor center hit a nodata margin, retry with Worker's default valid center
          if (opts?.silentOn422 && lat !== undefined && lon !== undefined) {
            try {
              const fallbackData = await fetchSpectrum(flId, undefined, undefined, controller.signal);
              if (spectrumAbortRef.current !== controller) return null;
              payloadRef.current = fallbackData;
              setPayload(fallbackData);
              setSelectedCoord({
                lat: fallbackData.coordinates.latitude,
                lon: fallbackData.coordinates.longitude,
              });
              return fallbackData;
            } catch {
              // ignore fallback failure
            }
          }
          payloadRef.current = null;
          setSelectedCoord(null);
          setPayload(null);
          if (!opts?.silentOn422) {
            showToast("Outside calibrated HSI swath");
          }
        } else {
          showToast(err?.message || "Failed to extract pixel spectrum");
        }
        return null;
      } finally {
        if (spectrumAbortRef.current === controller) {
          setIsLoadingSpectrum(false);
        }
      }
    },
    [showToast]
  );

  // Corridor Fly-In: deterministically frames full swath (pitch=0, bearing=0) with strict single-corridor isolation
  const handleSelectCorridor = useCallback(
    (id: string) => {
      cancelPendingReframe();
      spectrumAbortRef.current?.abort();
      activeFlightlineIdRef.current = id;
      payloadRef.current = null;
      latestCorridorReportRef.current = null;
      activeStandaloneReportRef.current = null;
      isCalloutVisibleRef.current = true;
      setHasArchivedCorridorReport(false);
      setActiveStandaloneReport(null);
      setIsCalloutVisible(true);
      setActiveFlightlineId(id);
      setPayload(null);
      setCalloutAutoEase(false);

      const fl = manifestRef.current?.features.find((f) => f.id === id);
      if (fl) {
        flyToCorridor(fl, {
          layout: { hasLeftReport: false, hasRightCallout: true },
          mode: "fly",
        });
      }

      if (fl?.properties.center) {
        const [lon, lat] = fl.properties.center;
        selectedCoordRef.current = { lat, lon };
        setSelectedCoord({ lat, lon });
        void loadSpectrum(id, lat, lon, { silentOn422: true });
      } else {
        selectedCoordRef.current = null;
        setSelectedCoord(null);
        void loadSpectrum(id, undefined, undefined, { silentOn422: true });
      }
    },
    [cancelPendingReframe, flyToCorridor, loadSpectrum]
  );

  // Return to full India overview
  const handleReturnToIndia = useCallback(() => {
    cancelPendingReframe();
    spectrumAbortRef.current?.abort();
    activeFlightlineIdRef.current = null;
    selectedCoordRef.current = null;
    payloadRef.current = null;
    latestCorridorReportRef.current = null;
    activeStandaloneReportRef.current = null;
    setHasArchivedCorridorReport(false);
    setActiveFlightlineId(null);
    setSelectedCoord(null);
    setPayload(null);
    setIsSensorInfoOpen(false);
    setActiveStandaloneReport(null);
    setIsLoadingSpectrum(false);
    flyToIndiaOverview();
  }, [cancelPendingReframe, flyToIndiaOverview]);

  // Parcel Inspection (click-only off-center picking; opens callout & collapses thread without killing audio)
  const handleSelectPixel = useCallback(
    (lat: number, lon: number, flightlineId: string) => {
      const prevFlId = activeFlightlineIdRef.current;
      setIsThreadExpanded(false);
      isCalloutVisibleRef.current = true;
      setIsCalloutVisible(true);

      if (flightlineId !== prevFlId) {
        activeFlightlineIdRef.current = flightlineId;
        latestCorridorReportRef.current = null;
        activeStandaloneReportRef.current = null;
        setHasArchivedCorridorReport(false);
        setActiveStandaloneReport(null);
        setActiveFlightlineId(flightlineId);
        setPayload(null);
        // When entering a corridor directly from India Overview, fly smoothly to frame it
        if (prevFlId === null) {
          setCalloutAutoEase(false);
          const fl = manifestRef.current?.features.find((f) => f.id === flightlineId);
          if (fl) {
            flyToCorridor(fl, {
              layout: { hasLeftReport: false, hasRightCallout: true },
              mode: "fly",
            });
          }
        } else {
          setCalloutAutoEase(true);
        }
      } else {
        setCalloutAutoEase(true);
      }

      selectedCoordRef.current = { lat, lon };
      setSelectedCoord({ lat, lon });
      void loadSpectrum(flightlineId, lat, lon);
    },
    [flyToCorridor, loadSpectrum]
  );

  // Visually hide callout while keeping active corridor telemetry alive in memory for voice grounding
  const handleCloseCallout = useCallback(() => {
    isCalloutVisibleRef.current = false;
    setIsCalloutVisible(false);
  }, []);

  /**
   * Dynamically re-frames the active corridor swath based on currently open left/right panels.
   * Uses the deterministic Web Mercator solver with ZERO map.transform.padding mutation.
   */
  const reframeActiveCorridor = useCallback(
    (opts?: {
      hasLeftReport?: boolean;
      hasRightCallout?: boolean;
      pitch?: number;
      bearing?: number;
      zoom?: number;
    }) => {
      const curManifest = manifestRef.current;
      const flId = activeFlightlineIdRef.current;
      const activeFl = flId ? curManifest?.features.find((f) => f.id === flId) || null : null;
      if (!activeFl) return;

      const hasLeft =
        opts?.hasLeftReport !== undefined
          ? opts.hasLeftReport
          : activeStandaloneReportRef.current !== null;
      const hasRight =
        opts?.hasRightCallout !== undefined
          ? opts.hasRightCallout
          : isCalloutVisibleRef.current && selectedCoordRef.current !== null;

      flyToCorridor(activeFl, {
        layout: { hasLeftReport: hasLeft, hasRightCallout: hasRight },
        overrides: {
          pitch: opts?.pitch ?? 0,
          bearing: opts?.bearing ?? 0,
          zoom: opts?.zoom,
        },
        mode: "ease",
        durationMs: 750,
      });
    },
    [flyToCorridor]
  );

  const handleOpenDiagnosticReport = useCallback(
    (report: DiagnosticReportData) => {
      latestCorridorReportRef.current = report;
      activeStandaloneReportRef.current = report;
      setHasArchivedCorridorReport(true);
      setActiveStandaloneReport(report);
      // Tracked rAF so a subsequent corridor flight cancels it cleanly
      cancelPendingReframe();
      reframeRafRef.current = window.requestAnimationFrame(() => {
        reframeRafRef.current = null;
        reframeActiveCorridor({ hasLeftReport: true });
      });
    },
    [cancelPendingReframe, reframeActiveCorridor]
  );

  // Dismiss left standalone report card AND auto-recenter the active swath cleanly
  const handleCloseStandaloneReport = useCallback(() => {
    activeStandaloneReportRef.current = null;
    setActiveStandaloneReport(null);
    cancelPendingReframe();
    if (activeFlightlineIdRef.current) {
      reframeRafRef.current = window.requestAnimationFrame(() => {
        reframeRafRef.current = null;
        reframeActiveCorridor({ hasLeftReport: false });
      });
    }
  }, [cancelPendingReframe, reframeActiveCorridor]);

  // Ensures real live telemetry is loaded before constructing a report if a corridor is active
  const ensureTelemetryForReport = useCallback(async (): Promise<DiagnosticPayload | null> => {
    if (payloadRef.current) return payloadRef.current;
    const flId = activeFlightlineIdRef.current;
    if (!flId) return null;
    const coord = selectedCoordRef.current;
    const fresh = await loadSpectrum(flId, coord?.lat, coord?.lon, { silentOn422: true });
    return fresh || payloadRef.current;
  }, [loadSpectrum]);

  const handleToggleOverlay = useCallback((key: keyof SpectralOverlayState) => {
    setOverlays((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  // Keyboard shortcuts: 1-4 for band modes (when corridor active), Esc closes popovers/panels/callout
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (isThreadExpanded) {
          setIsThreadExpanded(false);
        } else if (isSensorInfoOpen) {
          setIsSensorInfoOpen(false);
        } else if (activeStandaloneReport) {
          handleCloseStandaloneReport();
        } else if (isCalloutVisible && selectedCoord) {
          handleCloseCallout();
        }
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

      if (activeFlightlineIdRef.current !== null) {
        if (e.key === "1") handleChangeBandMode("rgb");
        else if (e.key === "2") handleChangeBandMode("cir");
        else if (e.key === "3") handleChangeBandMode("ndre");
        else if (e.key === "4") handleChangeBandMode("ndti");
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    selectedCoord,
    isCalloutVisible,
    isSensorInfoOpen,
    isThreadExpanded,
    activeStandaloneReport,
    handleChangeBandMode,
    handleCloseCallout,
    handleCloseStandaloneReport,
  ]);

  // Bidirectional WebGIS Tool Execution Bridge (shared by Gemini Live WS & REST SSE)
  const handleExecuteToolCall = useCallback(
    async (call: WebGISToolCall): Promise<Record<string, unknown>> => {
      const curManifest = manifestRef.current;

      if (call.name === "queryPlatformCatalog") {
        return executePlatformCatalogQuery(curManifest?.features || [], call.args);
      }

      if (call.name === "navigateMap") {
        const rawTarget = typeof call.args.target === "string" ? call.args.target.trim() : "";
        const zoomAbs =
          typeof call.args.zoom === "number" && Number.isFinite(call.args.zoom)
            ? Math.max(3.5, Math.min(18, call.args.zoom))
            : undefined;
        const zoomDelta =
          typeof call.args.zoom_delta === "number" && Number.isFinite(call.args.zoom_delta)
            ? call.args.zoom_delta
            : undefined;
        const pitchAbs =
          typeof call.args.pitch === "number" && Number.isFinite(call.args.pitch)
            ? Math.max(0, Math.min(65, call.args.pitch))
            : undefined;
        const pitchDelta =
          typeof call.args.pitch_delta === "number" && Number.isFinite(call.args.pitch_delta)
            ? call.args.pitch_delta
            : undefined;
        const bearingAbs =
          typeof call.args.bearing === "number" && Number.isFinite(call.args.bearing)
            ? normalizeBearing(call.args.bearing)
            : undefined;
        const bearingDelta =
          typeof call.args.bearing_delta === "number" && Number.isFinite(call.args.bearing_delta)
            ? call.args.bearing_delta
            : undefined;
        const panDirection =
          typeof call.args.pan_direction === "string"
            ? call.args.pan_direction.toLowerCase().trim()
            : "";
        const panDistanceKm =
          typeof call.args.pan_distance_km === "number" &&
          Number.isFinite(call.args.pan_distance_km) &&
          call.args.pan_distance_km > 0
            ? call.args.pan_distance_km
            : undefined;
        const resetNorth = call.args.reset_north === true;
        const recenterSwath = call.args.recenter_swath === true;

        // A. Flight to India Overview or a target Corridor (imperative & deterministically verified)
        if (rawTarget) {
          const features = curManifest?.features || [];
          const resolved = resolveCorridorTarget(features, rawTarget);

          if (resolved.kind === "india_overview") {
            handleReturnToIndia();
            const overview = computeIndiaOverviewPose();
            return {
              ok: true,
              flight_dispatched: true,
              viewState: "india_overview",
              center: overview.center,
              zoom: overview.zoom,
              pitch: 0,
              bearing: 0,
            };
          }

          if (resolved.kind === "not_found") {
            return {
              ok: false,
              error: `No corridor directly matched '${rawTarget}'. Call queryPlatformCatalog to check archived state/UT coverage and nearest corridors.`,
            };
          }

          const matched = resolved.feature;

          // Strict single-corridor isolation & immediate imperative camera flight
          cancelPendingReframe();
          spectrumAbortRef.current?.abort();
          activeFlightlineIdRef.current = matched.id;
          payloadRef.current = null;
          latestCorridorReportRef.current = null;
          activeStandaloneReportRef.current = null;
          isCalloutVisibleRef.current = true;
          setHasArchivedCorridorReport(false);
          setActiveStandaloneReport(null);
          setIsCalloutVisible(true);
          setActiveFlightlineId(matched.id);
          setPayload(null);
          setCalloutAutoEase(false);

          const targetPose = flyToCorridor(matched, {
            layout: { hasLeftReport: false, hasRightCallout: true },
            overrides: {
              zoom: zoomAbs,
              zoomDelta,
              pitch: pitchAbs,
              pitchDelta,
              bearing: bearingAbs,
              bearingDelta,
              resetNorth,
              panDirection: panDirection || undefined,
              panDistanceKm,
            },
            mode: "fly",
          });

          const [lon, lat] = matched.properties.center;
          selectedCoordRef.current = { lat, lon };
          setSelectedCoord({ lat, lon });
          const fresh = await loadSpectrum(matched.id, lat, lon, { silentOn422: true });

          return {
            ok: true,
            flight_dispatched: true,
            viewState: "corridor_active",
            flightline_id: matched.id,
            flightline_name: matched.properties.name,
            sensor: fresh?.sensor || matched.properties.sensor,
            center: matched.properties.center,
            camera_target: {
              center: [
                Number(targetPose.center[0].toFixed(4)),
                Number(targetPose.center[1].toFixed(4)),
              ],
              zoom: Number(targetPose.zoom.toFixed(2)),
              pitch: Number(targetPose.pitch.toFixed(1)),
              bearing: Number(targetPose.bearing.toFixed(1)),
            },
            pitch: Number(targetPose.pitch.toFixed(1)),
            bearing: Number(targetPose.bearing.toFixed(1)),
            telemetry_loaded: Boolean(fresh),
            coordinates: fresh?.coordinates,
            narrowband_indices: fresh?.narrowband_indices,
            continuum_diagnostics: fresh?.continuum_diagnostics,
            subpixel_abundances: fresh?.subpixel_abundances,
            sam_classification: fresh?.sam_classification,
          };
        }

        // B. Re-center active corridor swath cleanly with dynamic left/right panel padding
        if (recenterSwath) {
          if (!activeFlightlineIdRef.current) {
            handleReturnToIndia();
            return { ok: true, flight_dispatched: true, viewState: "india_overview", recentered: true };
          }
          reframeActiveCorridor({
            pitch: pitchAbs ?? 0,
            bearing: bearingAbs ?? 0,
            zoom: zoomAbs,
          });
          return {
            ok: true,
            flight_dispatched: true,
            recentered: true,
            flightline_id: activeFlightlineIdRef.current,
            pitch: pitchAbs ?? 0,
            bearing: bearingAbs ?? 0,
          };
        }

        // C. In-place Unbounded 3D Camera Choreography (composes onto destination pose if a flight is active!)
        const ctrl = flightControllerRef.current;
        if (!ctrl) {
          return { ok: false, error: "Map not ready." };
        }

        const { pose: nextPose, pannedKm } = ctrl.applyRelativeAdjustment({
          zoom: zoomAbs,
          zoomDelta,
          pitch: pitchAbs,
          pitchDelta,
          bearing: bearingAbs,
          bearingDelta,
          resetNorth,
          panDirection: panDirection || undefined,
          panDistanceKm,
        });

        return {
          ok: true,
          flight_dispatched: true,
          center: [
            Number(nextPose.center[0].toFixed(4)),
            Number(nextPose.center[1].toFixed(4)),
          ],
          zoom: Number(nextPose.zoom.toFixed(2)),
          pitch: Number(nextPose.pitch.toFixed(1)),
          bearing: Number(nextPose.bearing.toFixed(1)),
          ...(pannedKm !== undefined ? { pan_direction: panDirection, pan_distance_km: pannedKm } : {}),
        };
      }

      if (call.name === "setMapLayer") {
        const bm = call.args.band_mode;
        let bandModeRequiresCorridor = false;
        if (bm === "rgb" || bm === "cir" || bm === "ndre" || bm === "ndti") {
          if (activeFlightlineIdRef.current) {
            handleChangeBandMode(bm);
          } else {
            bandModeRequiresCorridor = true;
          }
        }
        const op = Number(call.args.opacity);
        if (Number.isFinite(op)) {
          setOpacity(Math.max(0, Math.min(1, op)));
        }
        const base = call.args.basemap;
        if (base === "dark" || base === "satellite") {
          setBasemapMode(base);
        }
        return {
          ok: true,
          applied: call.args,
          ...(activeFlightlineIdRef.current ? { flightline_id: activeFlightlineIdRef.current } : {}),
          ...(bandModeRequiresCorridor
            ? { note: "No active corridor selected; band_mode applies only to the active corridor." }
            : {}),
        };
      }

      if (call.name === "inspectLocation") {
        setIsCalloutVisible(true);

        const tab = call.args.active_tab;
        if (tab === "spectrum" || tab === "mix" || tab === "indices") {
          setCalloutTab(tab);
        }

        if (call.args.overlays && typeof call.args.overlays === "object") {
          const ov = call.args.overlays as Partial<SpectralOverlayState>;
          setOverlays((prev) => ({
            hull: typeof ov.hull === "boolean" ? ov.hull : prev.hull,
            continuum: typeof ov.continuum === "boolean" ? ov.continuum : prev.continuum,
            refs: typeof ov.refs === "boolean" ? ov.refs : prev.refs,
          }));
        }

        const explicitLat = typeof call.args.lat === "number" ? call.args.lat : undefined;
        const explicitLon = typeof call.args.lon === "number" ? call.args.lon : undefined;
        const wantsCorridorCenter = call.args.use_corridor_center === true;

        // Non-destructive 0ms fast path: preserve currently sampled parcel (including user-clicked off-center parcels)
        if (
          explicitLat === undefined &&
          explicitLon === undefined &&
          !wantsCorridorCenter &&
          payloadRef.current
        ) {
          const cur = payloadRef.current;
          return {
            ok: true,
            non_destructive: true,
            active_tab: tab || "unchanged",
            coordinates: cur.coordinates,
            sensor: cur.sensor,
            narrowband_indices: cur.narrowband_indices,
            continuum_diagnostics: cur.continuum_diagnostics,
            subpixel_abundances: cur.subpixel_abundances,
            sam_classification: cur.sam_classification,
          };
        }

        const flId =
          activeFlightlineIdRef.current || curManifest?.features[0]?.id || "vidarbha_wardha_cotton";
        const fl = curManifest?.features.find((f) => f.id === flId);

        let lat = explicitLat;
        let lon = explicitLon;
        if ((wantsCorridorCenter || (lat === undefined && lon === undefined)) && fl) {
          lon = fl.properties.center[0];
          lat = fl.properties.center[1];
        }

        setCalloutAutoEase(false);
        if (activeFlightlineIdRef.current !== flId) {
          activeFlightlineIdRef.current = flId;
          setActiveFlightlineId(flId);
          if (fl) {
            flyToCorridor(fl, {
              layout: { hasLeftReport: false, hasRightCallout: true },
              mode: "fly",
            });
          }
        }

        if (lat !== undefined && lon !== undefined) {
          selectedCoordRef.current = { lat, lon };
          setSelectedCoord({ lat, lon });
        }

        const fresh = await loadSpectrum(flId, lat, lon, {
          silentOn422: wantsCorridorCenter || (explicitLat === undefined && explicitLon === undefined),
        });
        if (!fresh) {
          return { ok: false, error: "Selected coordinate is outside calibrated HSI swath." };
        }
        return {
          ok: true,
          coordinates: fresh.coordinates,
          sensor: fresh.sensor,
          narrowband_indices: fresh.narrowband_indices,
          continuum_diagnostics: fresh.continuum_diagnostics,
          subpixel_abundances: fresh.subpixel_abundances,
          sam_classification: fresh.sam_classification,
        };
      }

      if (call.name === "controlWorkspace") {
        const applied: Record<string, unknown> = {};

        const sensorInfoAction = call.args.sensor_info_popover;
        if (
          sensorInfoAction === "open" ||
          sensorInfoAction === "close" ||
          sensorInfoAction === "toggle"
        ) {
          if (sensorInfoAction === "close") {
            setIsSensorInfoOpen(false);
            applied.sensor_info_popover = "closed";
          } else if (!activeFlightlineIdRef.current) {
            applied.sensor_info_popover = "unavailable_in_india_overview";
          } else {
            const next = sensorInfoAction === "toggle" ? !isSensorInfoOpenRef.current : true;
            setIsSensorInfoOpen(next);
            applied.sensor_info_popover = next ? "open" : "closed";
          }
        }

        const calloutAction = call.args.pixel_callout;
        if (calloutAction === "close") {
          setIsCalloutVisible(false);
          applied.pixel_callout = "hidden_telemetry_retained";
        } else if (calloutAction === "open") {
          setIsCalloutVisible(true);
          if (!payloadRef.current && activeFlightlineIdRef.current) {
            const fl = curManifest?.features.find((f) => f.id === activeFlightlineIdRef.current);
            const c = fl?.properties.center;
            await loadSpectrum(
              activeFlightlineIdRef.current,
              c ? c[1] : undefined,
              c ? c[0] : undefined,
              { silentOn422: true }
            );
          }
          applied.pixel_callout = "open";
        }

        const reportAction = call.args.diagnostic_report_panel;
        if (reportAction === "close") {
          handleCloseStandaloneReport();
          applied.diagnostic_report_panel = "closed_and_swath_recentered";
        } else if (reportAction === "open") {
          if (latestCorridorReportRef.current) {
            handleOpenDiagnosticReport(latestCorridorReportRef.current);
            applied.diagnostic_report_panel = "open";
          } else {
            applied.diagnostic_report_panel = "no_archived_report_for_active_corridor";
          }
        }

        const threadAction = call.args.chat_thread;
        if (threadAction === "expand") {
          setIsThreadExpanded(true);
          applied.chat_thread = "expanded";
        } else if (threadAction === "collapse") {
          setIsThreadExpanded(false);
          applied.chat_thread = "collapsed";
        } else if (threadAction === "clear") {
          copilotActionsRef.current?.clearThread();
          applied.chat_thread = "cleared";
        } else if (threadAction === "dismiss_bubble") {
          copilotActionsRef.current?.dismissBubble();
          applied.chat_thread = "bubble_dismissed";
        }

        const audioAction = call.args.voice_audio;
        if (audioAction === "mute") {
          setIsAudioMuted(true);
          copilotActionsRef.current?.setMuted(true);
          applied.voice_audio = "muted";
        } else if (audioAction === "unmute") {
          setIsAudioMuted(false);
          copilotActionsRef.current?.setMuted(false);
          applied.voice_audio = "unmuted";
        }

        return { ok: true, applied };
      }

      if (call.name === "exportDiagnosticReport") {
        const format =
          call.args.format === "markdown" || call.args.format === "copy_markdown"
            ? call.args.format
            : "pdf";

        let report = latestCorridorReportRef.current;
        if (!report) {
          const liveTelemetry = await ensureTelemetryForReport();
          if (!liveTelemetry) {
            return {
              ok: false,
              error: "No active corridor telemetry available. Fly to a corridor before exporting a report.",
            };
          }
          report = buildEnrichedDiagnosticReport({}, liveTelemetry);
          copilotActionsRef.current?.archiveReport(report);
          handleOpenDiagnosticReport(report);
        }

        if (format === "pdf") {
          const filename = downloadDiagnosticReportPdf(report);
          showToast(`Downloaded ${filename}`);
          return { ok: true, format: "pdf", filename };
        }
        if (format === "markdown") {
          const filename = downloadDiagnosticReportMarkdown(report);
          showToast(`Downloaded ${filename}`);
          return { ok: true, format: "markdown", filename };
        }
        const copied = await copyDiagnosticReportMarkdown(report);
        showToast(
          copied ? "Copied diagnostic report Markdown" : "Unable to access clipboard"
        );
        return { ok: copied, format: "copy_markdown", copied };
      }

      return { ok: true };
    },
    [
      cancelPendingReframe,
      ensureTelemetryForReport,
      flyToCorridor,
      handleChangeBandMode,
      handleCloseStandaloneReport,
      handleOpenDiagnosticReport,
      handleReturnToIndia,
      loadSpectrum,
      reframeActiveCorridor,
      showToast,
    ]
  );

  // Live map context snapshot for Spotlight Copilot (includes camera pose & UI chrome state)
  const mapContext: MapContextSnapshot = useMemo(() => {
    const activeFl = activeFlightlineId
      ? manifest?.features.find((f) => f.id === activeFlightlineId) || null
      : null;
    return {
      viewState: activeFlightlineId ? "corridor_active" : "india_overview",
      activeFlightlineId,
      activeFlightlineName: activeFl?.properties.name || null,
      bandMode: activeBandMode,
      basemap: basemapMode,
      opacity,
      camera: cameraPose,
      ui: {
        calloutVisible: isCalloutVisible && selectedCoord !== null,
        calloutTab,
        overlays,
        sensorInfoOpen: isSensorInfoOpen,
        leftReportOpen: activeStandaloneReport !== null,
        hasArchivedReport: hasArchivedCorridorReport,
        threadExpanded: isThreadExpanded,
        audioMuted: isAudioMuted,
      },
      availableCorridors: manifest?.features.map((f) => ({
        id: f.id,
        name: f.properties.name,
        sensor: f.properties.sensor,
        agro_zone: f.properties.agro_zone,
      })),
    };
  }, [
    activeFlightlineId,
    manifest,
    activeBandMode,
    basemapMode,
    opacity,
    cameraPose,
    isCalloutVisible,
    selectedCoord,
    calloutTab,
    overlays,
    isSensorInfoOpen,
    activeStandaloneReport,
    hasArchivedCorridorReport,
    isThreadExpanded,
    isAudioMuted,
  ]);

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#08090c] font-sans">
      {/* 100% Open-Canvas MapLibre GL Engine */}
      <MapCanvas
        manifest={manifest}
        activeFlightlineId={activeFlightlineId}
        selectedCoord={selectedCoord}
        onSelectCorridor={handleSelectCorridor}
        onSelectPixel={handleSelectPixel}
        onMapClick={() => setIsThreadExpanded(false)}
        onOutsideSwathClick={() => showToast("Outside calibrated HSI swath")}
        onMapReady={setMapInstance}
        basemapMode={basemapMode}
        corridorBandModes={corridorBandModes}
        opacity={opacity}
      />

      {/* Top-Left Brand + Corridor Switcher Pill */}
      <TopCorridorPill
        flightlines={manifest?.features || []}
        activeFlightlineId={activeFlightlineId}
        onSelectCorridor={handleSelectCorridor}
        onReturnToIndia={handleReturnToIndia}
        isInfoOpen={isSensorInfoOpen}
        onSetInfoOpen={setIsSensorInfoOpen}
      />

      {/* Contextual Corridor Band Mode + Opacity + NDRE/NDTI Colorbar Pill */}
      <CorridorLayerPill
        visible={activeFlightlineId !== null}
        bandMode={activeBandMode}
        onChangeBandMode={handleChangeBandMode}
        opacity={opacity}
        onChangeOpacity={setOpacity}
      />

      {/* Top-Right Unified Basemap Switch + Custom Zoom & Compass Pill */}
      <MapControlsPill
        map={mapInstance}
        basemapMode={basemapMode}
        onChangeBasemap={setBasemapMode}
        onManualCameraControl={() => flightControllerRef.current?.cancelActiveFlight()}
      />

      {/* Standalone Left-Side Diagnostic Report Card (keeps scene centered & callout on right) */}
      {activeStandaloneReport && (
        <DiagnosticReportCard
          report={activeStandaloneReport}
          variant="standalone"
          hasColorbarAbove={
            activeFlightlineId !== null && (activeBandMode === "ndre" || activeBandMode === "ndti")
          }
          onClose={handleCloseStandaloneReport}
        />
      )}

      {/* Geo-Tethered 3-Tab Scientific Callout (anchored cleanly to the right of the active swath) */}
      <GeoPixelCallout
        map={mapInstance}
        activeFlightline={
          activeFlightlineId
            ? manifest?.features.find((f) => f.id === activeFlightlineId) || null
            : null
        }
        coord={selectedCoord}
        payload={payload}
        isLoading={isLoadingSpectrum}
        isVisible={isCalloutVisible}
        activeTab={calloutTab}
        onTabChange={setCalloutTab}
        overlays={overlays}
        onToggleOverlay={handleToggleOverlay}
        onClose={handleCloseCallout}
        autoEaseOnSelect={calloutAutoEase}
        isProgrammaticFlightActive={isProgrammaticFlightActive}
        hasLeftReport={activeStandaloneReport !== null}
      />

      {/* Non-Intrusive Smoky-Glass Toast */}
      {toastMessage && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-40 pointer-events-none animate-subtle-in no-print">
          <div className="glass-surface rounded-full px-4 py-1.5 text-[11px] font-medium text-[#f4f4f6] tracking-wide">
            {toastMessage}
          </div>
        </div>
      )}

      {/* Bottom-Center Spotlight Voice & Multi-Turn Chat Bar */}
      <SpotlightCopilot
        copilotStatus={copilotStatus}
        mapContext={mapContext}
        telemetry={payload}
        selectedCoord={selectedCoord}
        isThreadExpanded={isThreadExpanded}
        onSetThreadExpanded={setIsThreadExpanded}
        isMuted={isAudioMuted}
        onSetMuted={setIsAudioMuted}
        actionsRef={copilotActionsRef}
        onExecuteToolCall={handleExecuteToolCall}
        onOpenDiagnosticReport={handleOpenDiagnosticReport}
        onEnsureTelemetryForReport={ensureTelemetryForReport}
        onNotifyToast={showToast}
      />
    </div>
  );
};

export default App;
