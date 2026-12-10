/**
 * camera_choreography.ts - Deterministic WebGIS Camera Solver & Flight Controller
 *
 * Eliminates silent MapLibre GL JS camera failures:
 * 1. Never mutates map.transform.padding (always enforces ZERO_PADDING) so map.fitBounds()
 *    can NEVER double-count padding and silently return undefined on repeated corridor switches.
 * 2. Computes exact Web Mercator { center, zoom, bearing, pitch } targets with viewport-clamped
 *    padding so every viewport size (mobile to 4K) produces a valid, finite camera target.
 * 3. Runs all flights imperatively via MapFlightController with monotonic flight tokens,
 *    in-flight delta composition (so chained pitch/zoom/pan tool calls target the destination
 *    corridor instead of freezing at the old corridor), user-gesture yielding, and a
 *    deterministic arrival watchdog.
 */

import type { Map as MapLibreMap, PaddingOptions } from "maplibre-gl";
import { FlightlineFeature } from "../types/spectroscopy";
import { executePlatformCatalogQuery } from "./catalog_query";

export const INDIA_OVERVIEW_CENTER: [number, number] = [78.96, 21.5];
export const INDIA_OVERVIEW_ZOOM = 4.6;
// MapLibre GL uses 512px world tiles:
// - NASA EMIT wide swaths (60m GSD): zoom 8.0 -> "20 km" ScaleControl
// - AVIRIS-NG airborne strips (4-8m GSD): zoom 12.2 -> "1 km" ScaleControl
export const EMIT_CORRIDOR_FLY_ZOOM = 8.0;
export const EMIT_CORRIDOR_MAX_FIT_ZOOM = 8.05;
export const AVIRIS_CORRIDOR_FLY_ZOOM = 12.2;
export const MIN_MAP_ZOOM = 3.5;
export const MAX_MAP_ZOOM = 18;
export const MAX_MAP_PITCH = 65;

export const ZERO_PADDING: Readonly<Required<PaddingOptions>> = Object.freeze({
  top: 0,
  bottom: 0,
  left: 0,
  right: 0,
});

export interface CameraTargetPose {
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
}

export interface CorridorFlyOverrides {
  zoom?: number;
  zoomDelta?: number;
  pitch?: number;
  pitchDelta?: number;
  bearing?: number;
  bearingDelta?: number;
  resetNorth?: boolean;
  panDirection?: string;
  panDistanceKm?: number;
}

export interface RelativeCameraAdjustment {
  zoom?: number;
  zoomDelta?: number;
  pitch?: number;
  pitchDelta?: number;
  bearing?: number;
  bearingDelta?: number;
  resetNorth?: boolean;
  panDirection?: string;
  panDistanceKm?: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export interface FramingLayoutOptions {
  hasLeftReport: boolean;
  hasRightCallout: boolean;
}

export const COMPASS_BEARING_DEG: Record<string, number> = {
  north: 0,
  northeast: 45,
  east: 90,
  southeast: 135,
  south: 180,
  southwest: 225,
  west: 270,
  northwest: 315,
};

const WORLD_TILE_SIZE = 512;
const MAX_MERCATOR_LAT = 85.05112878;

export function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  if (max < min) return min;
  return Math.max(min, Math.min(max, val));
}

export function normalizeBearing(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const norm = (((deg + 180) % 360) + 360) % 360 - 180;
  return norm === -180 ? 180 : norm;
}

export function shortestBearingDelta(a: number, b: number): number {
  const diff = ((((a - b) % 360) + 540) % 360) - 180;
  return Math.abs(diff);
}

/**
 * Computes the exact MapLibre GL zoom level at a given latitude so the metric
 * ScaleControl (100px maxWidth) cleanly displays "30 km" (maxMeters ~ 38 km,
 * centered safely inside the [30 km, 50 km) rounding bucket).
 */
export function computeZoomFor30KmScale(lat: number): number {
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const targetMetersPerPx = 380;
  return clamp(Math.log2((78271.516964 * cosLat) / targetMetersPerPx), MIN_MAP_ZOOM, MAX_MAP_ZOOM);
}

export function offsetLatLonByKm(
  lat: number,
  lon: number,
  bearingDeg: number,
  distanceKm: number
): [number, number] {
  const earthRadiusKm = 6371.0088;
  const delta = distanceKm / earthRadiusKm;
  const theta = (bearingDeg * Math.PI) / 180;
  const phi1 = (lat * Math.PI) / 180;
  const lambda1 = (lon * Math.PI) / 180;

  const sinPhi2 =
    Math.sin(phi1) * Math.cos(delta) + Math.cos(phi1) * Math.sin(delta) * Math.cos(theta);
  const phi2 = Math.asin(Math.max(-1, Math.min(1, sinPhi2)));
  const lambda2 =
    lambda1 +
    Math.atan2(
      Math.sin(theta) * Math.sin(delta) * Math.cos(phi1),
      Math.cos(delta) - Math.sin(phi1) * Math.sin(phi2)
    );

  const nextLat = Math.max(-84, Math.min(84, (phi2 * 180) / Math.PI));
  const nextLon = ((((lambda2 * 180) / Math.PI) + 540) % 360) - 180;
  return [nextLon, nextLat];
}

export function haversineDistanceKm(a: [number, number], b: [number, number]): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371.0088;
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(Math.max(0, h))));
}

function projectMercator0(lon: number, lat: number): [number, number] {
  const clampedLat = clamp(lat, -MAX_MERCATOR_LAT, MAX_MERCATOR_LAT);
  const x = ((lon + 180) / 360) * WORLD_TILE_SIZE;
  const sinLat = Math.sin((clampedLat * Math.PI) / 180);
  const y =
    (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * WORLD_TILE_SIZE;
  return [x, y];
}

function unprojectMercator0(x: number, y: number): [number, number] {
  const lon = (x / WORLD_TILE_SIZE) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / WORLD_TILE_SIZE;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return [
    ((((lon + 180) % 360) + 360) % 360) - 180,
    clamp(lat, -MAX_MERCATOR_LAT, MAX_MERCATOR_LAT),
  ];
}

function rotatePoint(dx: number, dy: number, deg: number): [number, number] {
  if (deg === 0) return [dx, dy];
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [dx * c - dy * s, dx * s + dy * c];
}

/**
 * Computes safe asymmetric framing margins for desktop/mobile that ALWAYS preserve
 * a positive usable map box (at least 180px wide x 140px tall).
 */
export function computeSafeCorridorPadding(
  viewport: ViewportSize,
  layout: FramingLayoutOptions
): Required<PaddingOptions> {
  const vw = Math.max(320, Math.round(viewport.width || 1440));
  const vh = Math.max(240, Math.round(viewport.height || 900));
  const isDesktop = vw >= 1024;

  let left = isDesktop
    ? layout.hasLeftReport
      ? Math.min(472, Math.round(vw * 0.34))
      : 56
    : 24;
  let right = isDesktop
    ? layout.hasRightCallout
      ? layout.hasLeftReport
        ? Math.min(516, Math.round(vw * 0.36))
        : Math.min(544, Math.round(vw * 0.42))
      : 56
    : 24;
  let top = isDesktop ? 96 : 112;
  let bottom = isDesktop ? (layout.hasLeftReport ? 92 : 108) : 240;

  // Guarantee strictly positive usable map canvas dimensions on every screen size
  const minUsableW = Math.min(200, Math.floor(vw * 0.4));
  const maxHorizPad = Math.max(0, vw - minUsableW);
  if (left + right > maxHorizPad && left + right > 0) {
    const ratio = maxHorizPad / (left + right);
    left = Math.floor(left * ratio);
    right = Math.floor(right * ratio);
  }

  const minUsableH = Math.min(160, Math.floor(vh * 0.4));
  const maxVertPad = Math.max(0, vh - minUsableH);
  if (top + bottom > maxVertPad && top + bottom > 0) {
    const ratio = maxVertPad / (top + bottom);
    top = Math.floor(top * ratio);
    bottom = Math.floor(bottom * ratio);
  }

  return { top, bottom, left, right };
}

function getCorridorBoundsCorners(fl: FlightlineFeature): Array<[number, number]> {
  const b = fl.properties.corridor_bbox || fl.properties.bbox;
  if (b && b.length === 4 && b.every((v) => Number.isFinite(v))) {
    return [
      [b[0], b[1]],
      [b[2], b[1]],
      [b[2], b[3]],
      [b[0], b[3]],
    ];
  }
  const corr = fl.properties.corridor_corners_lonlat || fl.properties.corners_lonlat;
  if (corr && corr.length >= 4) {
    return corr;
  }
  if (fl.properties.center && fl.properties.center.length === 2) {
    return [fl.properties.center];
  }
  return [INDIA_OVERVIEW_CENTER];
}

/**
 * Shifts a geographic focal point so it visually renders centered inside the
 * asymmetric padded box while keeping map.transform.padding strictly ZERO.
 */
function applyVisualPaddingToCenter(
  focalLonLat: [number, number],
  zoom: number,
  bearing: number,
  pad: Required<PaddingOptions>
): [number, number] {
  const offsetX = (pad.left - pad.right) / 2;
  const offsetY = (pad.top - pad.bottom) / 2;
  if (Math.abs(offsetX) < 0.5 && Math.abs(offsetY) < 0.5) {
    return focalLonLat;
  }
  const [rotX, rotY] = rotatePoint(offsetX, offsetY, bearing);
  const scale = Math.pow(2, zoom);
  const [fx, fy] = projectMercator0(focalLonLat[0], focalLonLat[1]);
  return unprojectMercator0(fx - rotX / scale, fy - rotY / scale);
}

/**
 * Pure deterministic solver for the India Overview pose.
 */
export function computeIndiaOverviewPose(): CameraTargetPose {
  return {
    center: [INDIA_OVERVIEW_CENTER[0], INDIA_OVERVIEW_CENTER[1]],
    zoom: INDIA_OVERVIEW_ZOOM,
    pitch: 0,
    bearing: 0,
  };
}

/**
 * Pure deterministic Web Mercator solver for any corridor flight or reframe.
 * Guaranteed to return a finite, valid CameraTargetPose with ZERO reliance on
 * MapLibre's mutable `transform.padding` or `cameraForBounds()`.
 */
export function computeCorridorCameraPose(
  fl: FlightlineFeature,
  viewport: ViewportSize,
  layout: FramingLayoutOptions,
  overrides?: CorridorFlyOverrides
): CameraTargetPose {
  const pad = computeSafeCorridorPadding(viewport, layout);
  const vw = Math.max(320, viewport.width || 1440);
  const vh = Math.max(240, viewport.height || 900);

  let targetPitch = 0;
  let targetBearing = 0;
  if (overrides?.resetNorth) {
    targetPitch = 0;
    targetBearing = 0;
  }
  if (typeof overrides?.pitch === "number" && Number.isFinite(overrides.pitch)) {
    targetPitch = clamp(overrides.pitch, 0, MAX_MAP_PITCH);
  } else if (typeof overrides?.pitchDelta === "number" && Number.isFinite(overrides.pitchDelta)) {
    targetPitch = clamp(targetPitch + overrides.pitchDelta, 0, MAX_MAP_PITCH);
  }
  if (typeof overrides?.bearing === "number" && Number.isFinite(overrides.bearing)) {
    targetBearing = normalizeBearing(overrides.bearing);
  } else if (
    typeof overrides?.bearingDelta === "number" &&
    Number.isFinite(overrides.bearingDelta)
  ) {
    targetBearing = normalizeBearing(targetBearing + overrides.bearingDelta);
  }

  const centerProp =
    fl.properties.center &&
    fl.properties.center.length === 2 &&
    Number.isFinite(fl.properties.center[0]) &&
    Number.isFinite(fl.properties.center[1])
      ? ([fl.properties.center[0], fl.properties.center[1]] as [number, number])
      : null;

  const isAviris = (fl.properties.sensor || "").toLowerCase().includes("aviris");
  const hasExplicitZoom = typeof overrides?.zoom === "number" && Number.isFinite(overrides.zoom);

  let focalLonLat: [number, number];
  let targetZoom: number;

  if (layout.hasLeftReport && centerProp) {
    focalLonLat = centerProp;
    targetZoom = hasExplicitZoom
      ? clamp(overrides!.zoom!, MIN_MAP_ZOOM, MAX_MAP_ZOOM)
      : computeZoomFor30KmScale(centerProp[1]);
  } else if ((isAviris || hasExplicitZoom) && centerProp) {
    focalLonLat = centerProp;
    targetZoom = hasExplicitZoom
      ? clamp(overrides!.zoom!, MIN_MAP_ZOOM, MAX_MAP_ZOOM)
      : isAviris
      ? AVIRIS_CORRIDOR_FLY_ZOOM
      : EMIT_CORRIDOR_FLY_ZOOM;
  } else {
    // Fit corridor bounds cleanly inside the unobstructed viewport box at zoom <= EMIT_CORRIDOR_MAX_FIT_ZOOM
    const corners = getCorridorBoundsCorners(fl);
    if (corners.length >= 2) {
      const proj = corners.map(([lon, lat]) => projectMercator0(lon, lat));
      const rotated = proj.map(([x, y]) => rotatePoint(x, y, -targetBearing));
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const [rx, ry] of rotated) {
        if (rx < minX) minX = rx;
        if (rx > maxX) maxX = rx;
        if (ry < minY) minY = ry;
        if (ry > maxY) maxY = ry;
      }
      const spanX0 = Math.max(maxX - minX, 1e-6);
      const spanY0 = Math.max(maxY - minY, 1e-6);
      const availW = Math.max(120, vw - pad.left - pad.right);
      const availH = Math.max(120, vh - pad.top - pad.bottom);

      const scale = Math.min(availW / spanX0, availH / spanY0);
      targetZoom = clamp(Math.log2(scale), MIN_MAP_ZOOM, EMIT_CORRIDOR_MAX_FIT_ZOOM);

      const midRotX = (minX + maxX) / 2;
      const midRotY = (minY + maxY) / 2;
      const [midX, midY] = rotatePoint(midRotX, midRotY, targetBearing);
      focalLonLat = unprojectMercator0(midX, midY);
    } else {
      focalLonLat = centerProp || corners[0];
      targetZoom = EMIT_CORRIDOR_FLY_ZOOM;
    }
  }

  if (
    !hasExplicitZoom &&
    typeof overrides?.zoomDelta === "number" &&
    Number.isFinite(overrides.zoomDelta) &&
    overrides.zoomDelta !== 0
  ) {
    targetZoom = clamp(targetZoom + overrides.zoomDelta, MIN_MAP_ZOOM, MAX_MAP_ZOOM);
  }

  let cameraCenter = applyVisualPaddingToCenter(focalLonLat, targetZoom, targetBearing, pad);

  // Optional compound compass pan in the same command
  if (overrides?.panDirection && overrides.panDirection in COMPASS_BEARING_DEG) {
    const distKm =
      typeof overrides.panDistanceKm === "number" &&
      Number.isFinite(overrides.panDistanceKm) &&
      overrides.panDistanceKm > 0
        ? overrides.panDistanceKm
        : estimateDefaultPanKm(cameraCenter[1], targetZoom, viewport);
    cameraCenter = offsetLatLonByKm(
      cameraCenter[1],
      cameraCenter[0],
      COMPASS_BEARING_DEG[overrides.panDirection],
      distKm
    );
  }

  return {
    center: cameraCenter,
    zoom: Number(targetZoom.toFixed(4)),
    pitch: Number(targetPitch.toFixed(2)),
    bearing: Number(targetBearing.toFixed(2)),
  };
}

export function estimateDefaultPanKm(
  lat: number,
  zoom: number,
  viewport: ViewportSize
): number {
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const metersPerPx = (78271.516964 * cosLat) / Math.pow(2, zoom);
  const avgPx = ((viewport.width || 1280) + (viewport.height || 800)) / 2;
  const spanKm = (avgPx * metersPerPx) / 1000;
  return clamp(spanKm * 0.35, 0.25, 2500);
}

/**
 * Applies relative/absolute 3D camera adjustments onto a base pose (either the settled
 * map pose OR the active destination pose of an in-flight corridor jump).
 */
export function computeRelativeCameraPose(
  base: CameraTargetPose,
  adj: RelativeCameraAdjustment,
  viewport: ViewportSize
): { pose: CameraTargetPose; pannedKm?: number } {
  let nextCenter: [number, number] = [base.center[0], base.center[1]];
  let nextZoom = base.zoom;
  let nextPitch = base.pitch;
  let nextBearing = normalizeBearing(base.bearing);
  let pannedKm: number | undefined;

  if (typeof adj.zoom === "number" && Number.isFinite(adj.zoom)) {
    nextZoom = clamp(adj.zoom, MIN_MAP_ZOOM, MAX_MAP_ZOOM);
  } else if (typeof adj.zoomDelta === "number" && Number.isFinite(adj.zoomDelta) && adj.zoomDelta !== 0) {
    nextZoom = clamp(base.zoom + adj.zoomDelta, MIN_MAP_ZOOM, MAX_MAP_ZOOM);
  }

  if (adj.resetNorth) {
    nextPitch = 0;
    nextBearing = 0;
  }

  if (typeof adj.pitch === "number" && Number.isFinite(adj.pitch)) {
    nextPitch = clamp(adj.pitch, 0, MAX_MAP_PITCH);
  } else if (typeof adj.pitchDelta === "number" && Number.isFinite(adj.pitchDelta) && adj.pitchDelta !== 0) {
    nextPitch = clamp(nextPitch + adj.pitchDelta, 0, MAX_MAP_PITCH);
  }

  if (typeof adj.bearing === "number" && Number.isFinite(adj.bearing)) {
    nextBearing = normalizeBearing(adj.bearing);
  } else if (
    typeof adj.bearingDelta === "number" &&
    Number.isFinite(adj.bearingDelta) &&
    adj.bearingDelta !== 0
  ) {
    nextBearing = normalizeBearing(nextBearing + adj.bearingDelta);
  }

  const dir = (adj.panDirection || "").toLowerCase().trim();
  if (dir && dir in COMPASS_BEARING_DEG) {
    const distKm =
      typeof adj.panDistanceKm === "number" &&
      Number.isFinite(adj.panDistanceKm) &&
      adj.panDistanceKm > 0
        ? adj.panDistanceKm
        : estimateDefaultPanKm(nextCenter[1], nextZoom, viewport);
    pannedKm = Number(distKm.toFixed(2));
    nextCenter = offsetLatLonByKm(nextCenter[1], nextCenter[0], COMPASS_BEARING_DEG[dir], distKm);
  }

  return {
    pose: {
      center: nextCenter,
      zoom: Number(nextZoom.toFixed(4)),
      pitch: Number(nextPitch.toFixed(2)),
      bearing: Number(nextBearing.toFixed(2)),
    },
    pannedKm,
  };
}

export function computeFlightDurationMs(
  from: CameraTargetPose,
  to: CameraTargetPose,
  mode: "fly" | "ease"
): number {
  const distKm = haversineDistanceKm(from.center, to.center);
  const zoomDiff = Math.abs(from.zoom - to.zoom);
  const angleDiff = Math.abs(from.pitch - to.pitch) + shortestBearingDelta(from.bearing, to.bearing);

  if (distKm < 0.25 && zoomDiff < 0.05 && angleDiff < 1) {
    return 250;
  }
  if (mode === "ease") {
    return Math.round(clamp(550 + distKm * 0.4 + zoomDiff * 80, 500, 950));
  }
  // Smooth, snappy cinematic flight (950ms - 1550ms) across any distance in India
  return Math.round(clamp(920 + Math.log1p(distKm) * 85 + zoomDiff * 45, 950, 1550));
}

export function isCameraAtPose(
  actual: CameraTargetPose,
  target: CameraTargetPose,
  tolerance?: { maxDistanceKm?: number; maxZoomDiff?: number; maxAngleDiff?: number }
): boolean {
  const maxDistKm = tolerance?.maxDistanceKm ?? 1.5;
  const maxZoomDiff = tolerance?.maxZoomDiff ?? 0.2;
  const maxAngleDiff = tolerance?.maxAngleDiff ?? 2.0;

  const distKm = haversineDistanceKm(actual.center, target.center);
  const zoomDiff = Math.abs(actual.zoom - target.zoom);
  const pitchDiff = Math.abs(actual.pitch - target.pitch);
  const bearingDiff = shortestBearingDelta(actual.bearing, target.bearing);

  return (
    distKm <= maxDistKm &&
    zoomDiff <= maxZoomDiff &&
    pitchDiff <= maxAngleDiff &&
    bearingDiff <= maxAngleDiff
  );
}

export type ResolvedNavTarget =
  | { kind: "india_overview" }
  | { kind: "corridor"; feature: FlightlineFeature }
  | { kind: "not_found" };

const INDIA_OVERVIEW_ALIASES = new Set([
  "india_overview",
  "india overview",
  "india",
  "all india",
  "full india",
  "national overview",
  "bharat",
  "pure bharat",
  "overview",
]);

function normalizeSearchString(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[_-]+/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Deterministic corridor resolver for navigateMap({ target }).
 * Supports exact ID, normalized corridor name, token scoring, and State/UT catalog fallback.
 */
export function resolveCorridorTarget(
  features: FlightlineFeature[],
  rawTarget: string
): ResolvedNavTarget {
  const trimmed = rawTarget.trim();
  if (!trimmed) return { kind: "not_found" };

  const qLower = trimmed.toLowerCase();
  const qNorm = normalizeSearchString(trimmed);

  if (INDIA_OVERVIEW_ALIASES.has(qLower) || INDIA_OVERVIEW_ALIASES.has(qNorm)) {
    return { kind: "india_overview" };
  }

  // 1. Exact ID match
  let matched = features.find((f) => f.id.toLowerCase() === qLower);
  if (matched) return { kind: "corridor", feature: matched };

  // 2. Direct substring match on ID or name (raw or punctuation-normalized)
  matched = features.find((f) => {
    const idNorm = normalizeSearchString(f.id);
    const nameNorm = normalizeSearchString(f.properties.name);
    return (
      f.id.toLowerCase().includes(qLower) ||
      f.properties.name.toLowerCase().includes(qLower) ||
      (qNorm.length >= 3 && (idNorm.includes(qNorm) || nameNorm.includes(qNorm)))
    );
  });
  if (matched) return { kind: "corridor", feature: matched };

  // 3. Weighted token scoring across ID, name, and agro_zone
  const tokens = qNorm.split(" ").filter((t) => t.length >= 2);
  let bestScore = 0;
  for (const f of features) {
    const hay = normalizeSearchString(
      `${f.id} ${f.properties.name} ${f.properties.agro_zone}`
    );
    const hayWords = new Set(hay.split(" "));
    let score = 0;
    for (const tok of tokens) {
      if (hayWords.has(tok)) {
        score += tok.length >= 4 ? 3 : 1.5;
      } else if (tok.length >= 4 && hay.includes(tok)) {
        score += 1.5;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      matched = f;
    }
  }
  if (matched && bestScore >= 2) {
    return { kind: "corridor", feature: matched };
  }

  // 4. State / UT catalog lookup fallback
  const stateLookup = executePlatformCatalogQuery(features, {
    query_type: "by_state",
    state: trimmed,
  }) as any;
  if (
    stateLookup.covered &&
    Array.isArray(stateLookup.corridors) &&
    stateLookup.corridors[0]?.id
  ) {
    const byState = features.find((f) => f.id === stateLookup.corridors[0].id);
    if (byState) return { kind: "corridor", feature: byState };
  }

  return { kind: "not_found" };
}

export interface FlightControllerMapLike {
  getCenter(): { lng: number; lat: number };
  getZoom(): number;
  getPitch(): number;
  getBearing(): number;
  getCanvas(): HTMLElement | null;
  stop(): unknown;
  setPadding?(padding: PaddingOptions): unknown;
  flyTo(options: Record<string, unknown>): unknown;
  easeTo(options: Record<string, unknown>): unknown;
  jumpTo(options: Record<string, unknown>): unknown;
  on(type: string, listener: (ev?: any) => void): unknown;
  off(type: string, listener: (ev?: any) => void): unknown;
}

interface ActiveFlightState {
  token: number;
  target: CameraTargetPose;
  kind: "corridor" | "overview" | "relative";
  userInterrupted: boolean;
  watchdogTimer: ReturnType<typeof setTimeout> | null;
}

/**
 * Single authoritative imperative camera flight controller attached to a MapLibreMap.
 *
 * Guarantees:
 * - Always clears map.transform.padding to ZERO_PADDING so padding never accumulates.
 * - Cancels any superseded flight cleanly via monotonic flight tokens.
 * - Composes in-flight relative adjustments onto the active corridor destination target
 *   instead of freezing at the origin corridor.
 * - Immediately yields to physical user mouse/touch/wheel interaction.
 * - Verifies camera arrival on `moveend` and watchdog timeout; deterministically snaps
 *   via `jumpTo` if MapLibre ever stalls or drops frames.
 */
export class MapFlightController {
  private map: FlightControllerMapLike;
  private tokenCounter = 0;
  private activeFlight: ActiveFlightState | null = null;
  private disposed = false;

  private readonly onUserGesture = () => {
    if (this.activeFlight) {
      this.activeFlight.userInterrupted = true;
      this.clearWatchdog(this.activeFlight);
      this.activeFlight = null;
    }
  };

  private readonly onMoveStart = (ev?: any) => {
    if (ev && ev.originalEvent && this.activeFlight) {
      this.activeFlight.userInterrupted = true;
      this.clearWatchdog(this.activeFlight);
      this.activeFlight = null;
    }
  };

  private readonly onMoveEnd = () => {
    const flight = this.activeFlight;
    if (!flight || this.disposed) return;
    if (flight.userInterrupted) {
      this.clearWatchdog(flight);
      this.activeFlight = null;
      return;
    }
    this.verifyAndFinalizeFlight(flight);
  };

  constructor(map: FlightControllerMapLike) {
    this.map = map;
    this.map.on("movestart", this.onMoveStart);
    this.map.on("moveend", this.onMoveEnd);

    const canvas = this.map.getCanvas?.();
    if (canvas && typeof canvas.addEventListener === "function") {
      canvas.addEventListener("pointerdown", this.onUserGesture, { passive: true });
      canvas.addEventListener("wheel", this.onUserGesture, { passive: true });
      canvas.addEventListener("touchstart", this.onUserGesture, { passive: true });
    }
  }

  public getViewportSize(): ViewportSize {
    const canvas = this.map.getCanvas?.();
    const w = canvas?.clientWidth || (typeof window !== "undefined" ? window.innerWidth : 1440);
    const h = canvas?.clientHeight || (typeof window !== "undefined" ? window.innerHeight : 900);
    return { width: Math.max(320, w), height: Math.max(240, h) };
  }

  public getCurrentPose(): CameraTargetPose {
    const c = this.map.getCenter();
    return {
      center: [c.lng, c.lat],
      zoom: this.map.getZoom(),
      pitch: this.map.getPitch(),
      bearing: normalizeBearing(this.map.getBearing()),
    };
  }

  /**
   * Returns the in-flight destination pose if a programmatic flight is underway,
   * otherwise the live settled map pose.
   */
  public getEffectivePose(): CameraTargetPose {
    if (this.activeFlight && !this.activeFlight.userInterrupted) {
      return {
        center: [this.activeFlight.target.center[0], this.activeFlight.target.center[1]],
        zoom: this.activeFlight.target.zoom,
        pitch: this.activeFlight.target.pitch,
        bearing: this.activeFlight.target.bearing,
      };
    }
    return this.getCurrentPose();
  }

  public isProgrammaticFlightActive(): boolean {
    return this.activeFlight !== null && !this.activeFlight.userInterrupted;
  }

  public cancelActiveFlight(): void {
    if (this.activeFlight) {
      this.clearWatchdog(this.activeFlight);
      this.activeFlight = null;
    }
  }

  public flyToPose(
    target: CameraTargetPose,
    options?: {
      kind?: "corridor" | "overview" | "relative";
      mode?: "fly" | "ease";
      durationMs?: number;
    }
  ): CameraTargetPose {
    if (this.disposed) return target;

    const kind = options?.kind ?? "corridor";
    const mode = options?.mode ?? "fly";

    // Supersede any existing flight cleanly BEFORE calling map.stop() so its moveend won't race
    this.cancelActiveFlight();
    const token = ++this.tokenCounter;

    // Stop any running animation cleanly; padding: ZERO_PADDING on flyTo/easeTo keeps tr.padding zero without a 1-frame jump
    this.map.stop();

    const fromPose = this.getCurrentPose();
    const durationMs =
      typeof options?.durationMs === "number" && Number.isFinite(options.durationMs)
        ? Math.max(0, options.durationMs)
        : computeFlightDurationMs(fromPose, target, mode);

    const flight: ActiveFlightState = {
      token,
      target: {
        center: [target.center[0], target.center[1]],
        zoom: target.zoom,
        pitch: target.pitch,
        bearing: normalizeBearing(target.bearing),
      },
      kind,
      userInterrupted: false,
      watchdogTimer: null,
    };
    this.activeFlight = flight;

    // Watchdog guarantees deterministic arrival even if MapLibre drops a frame or stalls
    flight.watchdogTimer = setTimeout(() => {
      if (this.disposed || this.activeFlight !== flight || flight.userInterrupted) return;
      this.verifyAndFinalizeFlight(flight);
    }, durationMs + 650);

    try {
      if (mode === "ease") {
        this.map.easeTo({
          center: flight.target.center,
          zoom: flight.target.zoom,
          pitch: flight.target.pitch,
          bearing: flight.target.bearing,
          padding: ZERO_PADDING,
          duration: durationMs,
          essential: true,
        });
      } else {
        this.map.flyTo({
          center: flight.target.center,
          zoom: flight.target.zoom,
          pitch: flight.target.pitch,
          bearing: flight.target.bearing,
          padding: ZERO_PADDING,
          duration: durationMs,
          curve: 1.35,
          essential: true,
        });
      }
    } catch {
      // Ultimate fallback: snap directly to destination
      if (this.activeFlight === flight) {
        this.snapToTarget(flight);
      }
    }

    return flight.target;
  }

  /**
   * Executes a relative/3D adjustment (pan, zoom, pitch, bearing, reset_north).
   * If a corridor flight is currently mid-air, composes the adjustment onto the
   * corridor DESTINATION pose rather than freezing at the origin corridor!
   */
  public applyRelativeAdjustment(
    adj: RelativeCameraAdjustment
  ): { pose: CameraTargetPose; pannedKm?: number } {
    const viewport = this.getViewportSize();
    const wasMidCorridorFlight =
      this.activeFlight !== null &&
      !this.activeFlight.userInterrupted &&
      (this.activeFlight.kind === "corridor" || this.activeFlight.kind === "overview");

    const basePose = this.getEffectivePose();
    const { pose, pannedKm } = computeRelativeCameraPose(basePose, adj, viewport);

    this.flyToPose(pose, {
      kind: wasMidCorridorFlight ? "corridor" : "relative",
      mode: wasMidCorridorFlight ? "fly" : "ease",
      durationMs: wasMidCorridorFlight ? undefined : 550,
    });

    return { pose, pannedKm };
  }

  private verifyAndFinalizeFlight(flight: ActiveFlightState): void {
    if (this.activeFlight !== flight) return;
    this.clearWatchdog(flight);

    const actual = this.getCurrentPose();
    if (isCameraAtPose(actual, flight.target)) {
      this.activeFlight = null;
      return;
    }

    // Camera stalled, drifted, or was silently clipped — deterministically snap to exact target
    this.snapToTarget(flight);
  }

  private snapToTarget(flight: ActiveFlightState): void {
    // Clear activeFlight before jumpTo so jumpTo's synchronous moveend doesn't recurse
    this.clearWatchdog(flight);
    this.activeFlight = null;
    try {
      this.map.jumpTo({
        center: flight.target.center,
        zoom: flight.target.zoom,
        pitch: flight.target.pitch,
        bearing: flight.target.bearing,
        padding: ZERO_PADDING,
      });
    } catch {
      // ignore if map was already removed
    }
  }

  private clearWatchdog(flight: ActiveFlightState): void {
    if (flight.watchdogTimer !== null) {
      clearTimeout(flight.watchdogTimer);
      flight.watchdogTimer = null;
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.cancelActiveFlight();
    try {
      this.map.off("movestart", this.onMoveStart);
      this.map.off("moveend", this.onMoveEnd);
      const canvas = this.map.getCanvas?.();
      if (canvas && typeof canvas.removeEventListener === "function") {
        canvas.removeEventListener("pointerdown", this.onUserGesture);
        canvas.removeEventListener("wheel", this.onUserGesture);
        canvas.removeEventListener("touchstart", this.onUserGesture);
      }
    } catch {
      // ignore cleanup errors on removed map
    }
  }
}

export function createMapFlightController(map: MapLibreMap): MapFlightController {
  return new MapFlightController(map as unknown as FlightControllerMapLike);
}
