import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  AVIRIS_CORRIDOR_FLY_ZOOM,
  CameraTargetPose,
  computeCorridorCameraPose,
  computeIndiaOverviewPose,
  computeSafeCorridorPadding,
  computeZoomFor30KmScale,
  EMIT_CORRIDOR_MAX_FIT_ZOOM,
  FlightControllerMapLike,
  haversineDistanceKm,
  isCameraAtPose,
  MapFlightController,
  resolveCorridorTarget,
  ZERO_PADDING,
} from "../../frontend/src/lib/camera_choreography";
import type { FlightlineFeature } from "../../frontend/src/types/spectroscopy";

const AVIRIS_VIDARBHA: FlightlineFeature = {
  type: "Feature",
  id: "vidarbha_wardha_cotton",
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [78.55, 20.7],
        [78.65, 20.7],
        [78.65, 20.8],
        [78.55, 20.8],
        [78.55, 20.7],
      ],
    ],
  },
  properties: {
    id: "vidarbha_wardha_cotton",
    name: "Vidarbha Wardha Cotton Corridor",
    sensor: "AVIRIS-NG India",
    platform: "Airborne",
    total_bands: 425,
    gsd_m: 4.8,
    wavelength_range_nm: [380, 2510],
    center: [78.6014, 20.7512],
    bbox: [78.55, 20.7, 78.65, 20.8],
    agro_zone: "Deccan Plateau",
    primary_diagnostic: "Cotton canopy stress",
    file: "cubes/vidarbha.bin",
  },
};

const EMIT_PUNJAB: FlightlineFeature = {
  type: "Feature",
  id: "punjab_ludhiana_emit",
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [75.4, 30.5],
        [76.3, 30.5],
        [76.3, 31.3],
        [75.4, 31.3],
        [75.4, 30.5],
      ],
    ],
  },
  properties: {
    id: "punjab_ludhiana_emit",
    name: "Punjab Ludhiana EMIT L2A Stubble Corridor (285-Band)",
    sensor: "NASA EMIT",
    platform: "ISS",
    total_bands: 285,
    gsd_m: 60,
    wavelength_range_nm: [381, 2493],
    center: [75.85, 30.9],
    bbox: [75.4, 30.5, 76.3, 31.3],
    corridor_bbox: [75.35, 30.45, 76.35, 31.35],
    agro_zone: "Indo-Gangetic Plain",
    primary_diagnostic: "Post-harvest stubble & cellulose",
    file: "cubes/punjab.bin",
  },
};

const EMIT_ANDAMAN: FlightlineFeature = {
  type: "Feature",
  id: "andaman_nicobar_emit",
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [92.3, 11.4],
        [93.1, 11.4],
        [93.1, 12.1],
        [92.3, 12.1],
        [92.3, 11.4],
      ],
    ],
  },
  properties: {
    id: "andaman_nicobar_emit",
    name: "Andaman & Nicobar Islands EMIT L2A Island Corridor (285-Band)",
    sensor: "NASA EMIT",
    platform: "ISS",
    total_bands: 285,
    gsd_m: 60,
    wavelength_range_nm: [381, 2493],
    center: [92.7, 11.75],
    bbox: [92.3, 11.4, 93.1, 12.1],
    corridor_bbox: [92.25, 11.35, 93.15, 12.15],
    agro_zone: "Islands Region",
    primary_diagnostic: "Coastal tropical canopy",
    file: "cubes/andaman.bin",
  },
};

const ALL_CORRIDORS = [AVIRIS_VIDARBHA, EMIT_PUNJAB, EMIT_ANDAMAN];

interface MockCanvas {
  clientWidth: number;
  clientHeight: number;
  addEventListener: (type: string, fn: () => void) => void;
  removeEventListener: (type: string, fn: () => void) => void;
  dispatch: (type: string) => void;
}

function createMockMap(initialPose: CameraTargetPose, opts?: { stallFlyTo?: boolean; viewport?: [number, number] }) {
  const pose = {
    center: [...initialPose.center] as [number, number],
    zoom: initialPose.zoom,
    pitch: initialPose.pitch,
    bearing: initialPose.bearing,
  };
  const listeners = new Map<string, Set<(ev?: any) => void>>();
  const canvasListeners = new Map<string, Set<() => void>>();

  const canvas: MockCanvas = {
    clientWidth: opts?.viewport?.[0] ?? 1280,
    clientHeight: opts?.viewport?.[1] ?? 760,
    addEventListener(type, fn) {
      if (!canvasListeners.has(type)) canvasListeners.set(type, new Set());
      canvasListeners.get(type)!.add(fn);
    },
    removeEventListener(type, fn) {
      canvasListeners.get(type)?.delete(fn);
    },
    dispatch(type) {
      canvasListeners.get(type)?.forEach((fn) => fn());
    },
  };

  const flyCalls: Array<Record<string, unknown>> = [];
  const easeCalls: Array<Record<string, unknown>> = [];
  const jumpCalls: Array<Record<string, unknown>> = [];
  let stopCalls = 0;

  const emit = (type: string, ev?: any) => {
    listeners.get(type)?.forEach((fn) => fn(ev));
  };

  const map: FlightControllerMapLike & {
    emit: (type: string, ev?: any) => void;
    canvas: MockCanvas;
    flyCalls: Array<Record<string, unknown>>;
    easeCalls: Array<Record<string, unknown>>;
    jumpCalls: Array<Record<string, unknown>>;
    getStopCalls: () => number;
    setPoseDirectly: (p: CameraTargetPose) => void;
  } = {
    canvas,
    flyCalls,
    easeCalls,
    jumpCalls,
    getStopCalls: () => stopCalls,
    emit,
    setPoseDirectly(p) {
      pose.center = [p.center[0], p.center[1]];
      pose.zoom = p.zoom;
      pose.pitch = p.pitch;
      pose.bearing = p.bearing;
    },
    getCenter() {
      return { lng: pose.center[0], lat: pose.center[1] };
    },
    getZoom() {
      return pose.zoom;
    },
    getPitch() {
      return pose.pitch;
    },
    getBearing() {
      return pose.bearing;
    },
    getCanvas() {
      return canvas as unknown as HTMLElement;
    },
    stop() {
      stopCalls += 1;
    },
    flyTo(options) {
      flyCalls.push(options);
      if (!opts?.stallFlyTo) {
        // Simulate normal async completion unless test manually drives it
        const c = options.center as [number, number];
        if (c) pose.center = [c[0], c[1]];
        if (typeof options.zoom === "number") pose.zoom = options.zoom;
        if (typeof options.pitch === "number") pose.pitch = options.pitch;
        if (typeof options.bearing === "number") pose.bearing = options.bearing;
      }
    },
    easeTo(options) {
      easeCalls.push(options);
      if (!opts?.stallFlyTo) {
        const c = options.center as [number, number];
        if (c) pose.center = [c[0], c[1]];
        if (typeof options.zoom === "number") pose.zoom = options.zoom;
        if (typeof options.pitch === "number") pose.pitch = options.pitch;
        if (typeof options.bearing === "number") pose.bearing = options.bearing;
      }
    },
    jumpTo(options) {
      jumpCalls.push(options);
      const c = options.center as [number, number];
      if (c) pose.center = [c[0], c[1]];
      if (typeof options.zoom === "number") pose.zoom = options.zoom;
      if (typeof options.pitch === "number") pose.pitch = options.pitch;
      if (typeof options.bearing === "number") pose.bearing = options.bearing;
      emit("moveend");
    },
    on(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    off(type, fn) {
      listeners.get(type)?.delete(fn);
    },
  };

  return map;
}

describe("Deterministic Camera Choreography & Flight Controller", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("Produces safe, positive-area framing across every viewport size and layout (never overflows)", () => {
    const viewports = [
      { width: 375, height: 667 },
      { width: 768, height: 600 },
      { width: 1024, height: 640 },
      { width: 1280, height: 720 },
      { width: 1440, height: 900 },
      { width: 1920, height: 1080 },
    ];
    const layouts = [
      { hasLeftReport: false, hasRightCallout: false },
      { hasLeftReport: false, hasRightCallout: true },
      { hasLeftReport: true, hasRightCallout: true },
    ];

    for (const vp of viewports) {
      for (const layout of layouts) {
        const pad = computeSafeCorridorPadding(vp, layout);
        expect(vp.width - pad.left - pad.right).toBeGreaterThanOrEqual(120);
        expect(vp.height - pad.top - pad.bottom).toBeGreaterThanOrEqual(96);

        for (const fl of ALL_CORRIDORS) {
          const pose = computeCorridorCameraPose(fl, vp, layout);
          expect(Number.isFinite(pose.center[0])).toBe(true);
          expect(Number.isFinite(pose.center[1])).toBe(true);
          expect(Number.isFinite(pose.zoom)).toBe(true);
          expect(pose.zoom).toBeGreaterThanOrEqual(3.5);
          expect(pose.zoom).toBeLessThanOrEqual(18);
          expect(pose.pitch).toBe(0);
          expect(pose.bearing).toBe(0);
        }
      }
    }
  });

  it("Shifts camera center east when right callout is open, and uses 30km scale when left report is open", () => {
    const vp = { width: 1440, height: 900 };

    const avirisNormal = computeCorridorCameraPose(AVIRIS_VIDARBHA, vp, {
      hasLeftReport: false,
      hasRightCallout: true,
    });
    expect(avirisNormal.zoom).toBeCloseTo(AVIRIS_CORRIDOR_FLY_ZOOM, 2);
    // Camera center lies slightly EAST of swath center so swath renders cleanly to the LEFT of the right callout
    expect(avirisNormal.center[0]).toBeGreaterThan(AVIRIS_VIDARBHA.properties.center[0]);

    const emitNormal = computeCorridorCameraPose(EMIT_PUNJAB, vp, {
      hasLeftReport: false,
      hasRightCallout: true,
    });
    expect(emitNormal.zoom).toBeLessThanOrEqual(EMIT_CORRIDOR_MAX_FIT_ZOOM);
    expect(emitNormal.center[0]).toBeGreaterThan(EMIT_PUNJAB.properties.center[0]);

    const emitWithReport = computeCorridorCameraPose(EMIT_PUNJAB, vp, {
      hasLeftReport: true,
      hasRightCallout: true,
    });
    expect(emitWithReport.zoom).toBeCloseTo(computeZoomFor30KmScale(EMIT_PUNJAB.properties.center[1]), 2);
  });

  it("Enforces ZERO_PADDING on every corridor switch so MapLibre tr.padding never accumulates or stalls fitBounds", () => {
    const mockMap = createMockMap(computeIndiaOverviewPose(), { viewport: [1280, 720] });
    const ctrl = new MapFlightController(mockMap);

    // Simulate the exact sequence that used to silently fail:
    // India -> AVIRIS -> Report Open -> EMIT Punjab -> EMIT Andaman -> India
    const vp = ctrl.getViewportSize();
    const p1 = computeCorridorCameraPose(AVIRIS_VIDARBHA, vp, { hasLeftReport: false, hasRightCallout: true });
    ctrl.flyToPose(p1, { kind: "corridor", mode: "fly" });
    mockMap.emit("moveend");

    const pReport = computeCorridorCameraPose(AVIRIS_VIDARBHA, vp, { hasLeftReport: true, hasRightCallout: true });
    ctrl.flyToPose(pReport, { kind: "corridor", mode: "ease", durationMs: 750 });
    mockMap.emit("moveend");

    const pPunjab = computeCorridorCameraPose(EMIT_PUNJAB, vp, { hasLeftReport: false, hasRightCallout: true });
    ctrl.flyToPose(pPunjab, { kind: "corridor", mode: "fly" });
    mockMap.emit("moveend");

    const pAndaman = computeCorridorCameraPose(EMIT_ANDAMAN, vp, { hasLeftReport: false, hasRightCallout: true });
    ctrl.flyToPose(pAndaman, { kind: "corridor", mode: "fly" });
    mockMap.emit("moveend");

    // Verify ZERO_PADDING on every single flyTo/easeTo call
    for (const call of [...mockMap.flyCalls, ...mockMap.easeCalls]) {
      expect(call.padding).toEqual(ZERO_PADDING);
    }

    // Verify camera deterministically arrived at Andaman (not stuck at Vidarbha or Punjab!)
    expect(isCameraAtPose(ctrl.getCurrentPose(), pAndaman)).toBe(true);
    expect(haversineDistanceKm(ctrl.getCurrentPose().center, EMIT_ANDAMAN.properties.center)).toBeLessThan(120);
    expect(mockMap.jumpCalls.length).toBe(0);

    ctrl.dispose();
  });

  it("Watchdog deterministically snaps camera to target if MapLibre flyTo stalls or drops frames", () => {
    const startPose = computeCorridorCameraPose(AVIRIS_VIDARBHA, { width: 1280, height: 760 }, {
      hasLeftReport: false,
      hasRightCallout: true,
    });
    // stallFlyTo: true -> map.flyTo() leaves camera frozen at Vidarbha!
    const mockMap = createMockMap(startPose, { stallFlyTo: true, viewport: [1280, 760] });
    const ctrl = new MapFlightController(mockMap);

    const targetAndaman = computeCorridorCameraPose(EMIT_ANDAMAN, ctrl.getViewportSize(), {
      hasLeftReport: false,
      hasRightCallout: true,
    });
    ctrl.flyToPose(targetAndaman, { kind: "corridor", mode: "fly", durationMs: 1100 });

    // Immediately after flyTo, mock map is still frozen at Vidarbha
    expect(isCameraAtPose(ctrl.getCurrentPose(), targetAndaman)).toBe(false);
    expect(ctrl.isProgrammaticFlightActive()).toBe(true);

    // Advance past duration + watchdog grace -> watchdog detects stall and snaps via jumpTo
    vi.advanceTimersByTime(1800);

    expect(mockMap.jumpCalls.length).toBe(1);
    expect(mockMap.jumpCalls[0].padding).toEqual(ZERO_PADDING);
    expect(isCameraAtPose(ctrl.getCurrentPose(), targetAndaman)).toBe(true);
    expect(ctrl.isProgrammaticFlightActive()).toBe(false);

    ctrl.dispose();
  });

  it("Yields immediately on user pointer/wheel interaction and NEVER fights the user", () => {
    const startPose = computeCorridorCameraPose(AVIRIS_VIDARBHA, { width: 1280, height: 760 }, {
      hasLeftReport: false,
      hasRightCallout: true,
    });
    const mockMap = createMockMap(startPose, { stallFlyTo: true, viewport: [1280, 760] });
    const ctrl = new MapFlightController(mockMap);

    const targetAndaman = computeCorridorCameraPose(EMIT_ANDAMAN, ctrl.getViewportSize(), {
      hasLeftReport: false,
      hasRightCallout: true,
    });
    ctrl.flyToPose(targetAndaman, { kind: "corridor", mode: "fly", durationMs: 1100 });

    // User grabs the map mid-flight
    mockMap.canvas.dispatch("pointerdown");
    expect(ctrl.isProgrammaticFlightActive()).toBe(false);

    // Even after watchdog window elapses, controller must NOT snap back
    vi.advanceTimersByTime(3000);
    expect(mockMap.jumpCalls.length).toBe(0);
    expect(isCameraAtPose(ctrl.getCurrentPose(), startPose)).toBe(true);

    ctrl.dispose();
  });

  it("Composes mid-flight relative 3D adjustments onto the DESTINATION corridor instead of freezing at origin", () => {
    const originVidarbha = computeCorridorCameraPose(AVIRIS_VIDARBHA, { width: 1280, height: 760 }, {
      hasLeftReport: false,
      hasRightCallout: true,
    });
    // Map has not moved off Vidarbha yet while flight to Punjab is in progress
    const mockMap = createMockMap(originVidarbha, { stallFlyTo: true, viewport: [1280, 760] });
    const ctrl = new MapFlightController(mockMap);

    const targetPunjab = computeCorridorCameraPose(EMIT_PUNJAB, ctrl.getViewportSize(), {
      hasLeftReport: false,
      hasRightCallout: true,
    });
    ctrl.flyToPose(targetPunjab, { kind: "corridor", mode: "fly", durationMs: 1200 });

    // Before the flight finishes, a chained tool call requests pitch=40, bearing=30
    const { pose: composedPose } = ctrl.applyRelativeAdjustment({ pitch: 40, bearing: 30 });

    // The composed target must stay at PUNJAB (not Vidarbha!) with pitch=40 and bearing=30
    expect(haversineDistanceKm(composedPose.center, targetPunjab.center)).toBeLessThan(0.1);
    expect(composedPose.pitch).toBe(40);
    expect(composedPose.bearing).toBe(30);

    // Watchdog settles cleanly at Punjab with the 3D tilt/bearing
    vi.advanceTimersByTime(2500);
    expect(isCameraAtPose(ctrl.getCurrentPose(), composedPose)).toBe(true);

    ctrl.dispose();
  });

  it("Resolves corridor targets cleanly across exact IDs, normalized names, state aliases, and India Overview", () => {
    expect(resolveCorridorTarget(ALL_CORRIDORS, "india_overview")).toEqual({
      kind: "india_overview",
    });
    expect(resolveCorridorTarget(ALL_CORRIDORS, "India Overview")).toEqual({
      kind: "india_overview",
    });
    expect(resolveCorridorTarget(ALL_CORRIDORS, "punjab_ludhiana_emit")).toEqual({
      kind: "corridor",
      feature: EMIT_PUNJAB,
    });
    expect(resolveCorridorTarget(ALL_CORRIDORS, "Andaman and Nicobar")).toEqual({
      kind: "corridor",
      feature: EMIT_ANDAMAN,
    });
    expect(resolveCorridorTarget(ALL_CORRIDORS, "Maharashtra")).toEqual({
      kind: "corridor",
      feature: AVIRIS_VIDARBHA,
    });
    expect(resolveCorridorTarget(ALL_CORRIDORS, "NonexistentAtlantis")).toEqual({
      kind: "not_found",
    });
  });
});
