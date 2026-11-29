/**
 * r2_cube_reader.ts - High-Performance R2 Storage & HTTP Range Cube Slicer
 *
 * Dual-mode storage reader:
 * 1. Production Real Data: Reads compact `<id>.meta.json` + O(1) HTTP Range slices
 *    from `<id>.bip.u16` (uint16 BIP binary cubes) stored in Cloudflare R2.
 *    Keeps Worker isolate memory under a few MB even for gigabyte flightlines.
 * 2. Local / Seed Fallback (when bundled for tests/dev): Falls back to seed JSON cubes
 *    when real R2 binary artifacts are not configured.
 */

import { WorkerEnv } from "../types";
import { getSeedEndmembers, getSeedFlightlineCube, getSeedManifest } from "@seed-fallback";

const CACHE_TTL_MS = 60_000;
const LOCAL_CACHE_SCOPE = {};
const scopedCaches = new WeakMap<object, Map<string, { value: any; expiresAt: number; etag?: string }>>();

function getScopeCache(env?: WorkerEnv): Map<string, { value: any; expiresAt: number; etag?: string }> {
  const scopeKey: object = (env?.CUBES_BUCKET as unknown as object) || LOCAL_CACHE_SCOPE;
  let m = scopedCaches.get(scopeKey);
  if (!m) {
    m = new Map();
    scopedCaches.set(scopeKey, m);
  }
  return m;
}

function getCached<T>(env: WorkerEnv | undefined, key: string): T | undefined {
  const m = getScopeCache(env);
  const entry = m.get(key);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    m.delete(key);
    return undefined;
  }
  return entry.value as T;
}

function setCached<T>(env: WorkerEnv | undefined, key: string, value: T, etag?: string): void {
  getScopeCache(env).set(key, {
    value,
    expiresAt: Date.now() + CACHE_TTL_MS,
    etag,
  });
}

export interface BinaryCubeMeta {
  id: string;
  name: string;
  sensor: string;
  platform: string;
  rows: number;
  cols: number;
  total_bands: number;
  gsd_m: number;
  wavelengths: number[];
  valid_band_indices?: number[];
  bbox: [number, number, number, number];
  center: [number, number];
  agro_zone: string;
  file: string;
  scale_factor: number;
  nodata_uint16: number;
  crop_window?: [number, number, number, number];
  geo_transform?: [number, number, number, number, number, number];
  cogs?: Record<string, string>;
  map_info?: {
    projection?: string;
    ref_pixel_x: number;
    ref_pixel_y: number;
    easting: number;
    northing: number;
    pixel_size_x: number;
    pixel_size_y: number;
    utm_zone?: number;
    hemisphere?: string;
    rotation_deg?: number;
  };
}

export interface ResolvedPixelResult {
  sensor: string;
  platform: string;
  total_bands: number;
  gsd_m: number;
  agro_zone: string;
  flightline_id: string;
  flightline_name: string;
  wavelengths: number[];
  valid_band_indices?: number[];
  reflectance: number[];
  raw_reflectance?: number[];
  lat: number;
  lon: number;
  isNodata?: boolean;
}

export interface NormalizedEndmembersPayload {
  wavelengths?: number[];
  endmembers: Record<string, { label: string; category?: string; reflectance: number[] }>;
}

/**
 * Converts WGS-84 (lat, lon) in degrees to UTM (easting, northing).
 */
export function latlonToUtm(
  latDeg: number,
  lonDeg: number,
  zone: number,
  northern = true
): { easting: number; northing: number } {
  const a = 6378137.0;
  const f = 1.0 / 298.257223563;
  const e2 = f * (2.0 - f);
  const ep2 = e2 / (1.0 - e2);
  const k0 = 0.9996;

  const lat = (latDeg * Math.PI) / 180.0;
  const lon = (lonDeg * Math.PI) / 180.0;
  const lon0 = (((zone - 1) * 6.0 - 180.0 + 3.0) * Math.PI) / 180.0;

  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const tanLat = Math.tan(lat);

  const N = a / Math.sqrt(1.0 - e2 * sinLat * sinLat);
  const T = tanLat * tanLat;
  const C = ep2 * cosLat * cosLat;
  const A = cosLat * (lon - lon0);

  const e4 = e2 * e2;
  const e6 = e4 * e2;
  const M =
    a *
    ((1.0 - e2 / 4.0 - (3.0 * e4) / 64.0 - (5.0 * e6) / 256.0) * lat -
      ((3.0 * e2) / 8.0 + (3.0 * e4) / 32.0 + (45.0 * e6) / 1024.0) * Math.sin(2.0 * lat) +
      ((15.0 * e4) / 256.0 + (45.0 * e6) / 1024.0) * Math.sin(4.0 * lat) -
      ((35.0 * e6) / 3072.0) * Math.sin(6.0 * lat));

  const easting =
    k0 *
      N *
      (A +
        ((1.0 - T + C) * Math.pow(A, 3)) / 6.0 +
        ((5.0 - 18.0 * T + T * T + 72.0 * C - 58.0 * ep2) * Math.pow(A, 5)) / 120.0) +
    500000.0;

  let northing =
    k0 *
    (M +
      N *
        tanLat *
        ((A * A) / 2.0 +
          ((5.0 - T + 9.0 * C + 4.0 * C * C) * Math.pow(A, 4)) / 24.0 +
          ((61.0 - 58.0 * T + T * T + 600.0 * C - 330.0 * ep2) * Math.pow(A, 6)) / 720.0));

  if (!northern) {
    northing += 10000000.0;
  }

  return { easting, northing };
}

/**
 * Maps (lat, lon) to local (row, col) inside a cropped ENVI (UTM or Geographic Lat/Lon) binary cube.
 */
export function latlonToCropPixel(
  meta: BinaryCubeMeta,
  lat: number,
  lon: number
): { row: number; col: number; inBounds: boolean } {
  if (Array.isArray(meta.geo_transform) && meta.geo_transform.length === 6) {
    const [lon0, a, b, lat0, d, e] = meta.geo_transform;
    const det = a * e - b * d;
    if (Number.isFinite(det) && Math.abs(det) > 1e-18) {
      const dlon = lon - lon0;
      const dlat = lat - lat0;
      const col = Math.floor((e * dlon - b * dlat) / det);
      const row = Math.floor((-d * dlon + a * dlat) / det);
      const inBounds = row >= 0 && row < meta.rows && col >= 0 && col < meta.cols;
      return {
        row: Math.max(0, Math.min(meta.rows - 1, row)),
        col: Math.max(0, Math.min(meta.cols - 1, col)),
        inBounds,
      };
    }
  }

  const mi = meta.map_info;
  if (
    mi &&
    Number.isFinite(mi.easting) &&
    Number.isFinite(mi.northing) &&
    Number.isFinite(mi.pixel_size_x) &&
    Number.isFinite(mi.pixel_size_y) &&
    Math.abs(mi.pixel_size_x) > 0 &&
    Math.abs(mi.pixel_size_y) > 0
  ) {
    let xCoord: number;
    let yCoord: number;

    if (mi.projection?.toUpperCase() === "UTM" && mi.utm_zone) {
      const northern = !String(mi.hemisphere || "N").toUpperCase().startsWith("S");
      const utm = latlonToUtm(lat, lon, mi.utm_zone, northern);
      xCoord = utm.easting;
      yCoord = utm.northing;
    } else {
      // Geographic Lat/Lon: easting = lon, northing = lat
      xCoord = lon;
      yCoord = lat;
    }

    const pxX = Math.abs(mi.pixel_size_x);
    const pxY = Math.abs(mi.pixel_size_y);
    const theta = ((mi.rotation_deg || 0.0) * Math.PI) / 180.0;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    const de = xCoord - mi.easting;
    const dn = yCoord - mi.northing;
    const dx = (de * cosT + dn * sinT) / pxX;
    const dy = (de * sinT - dn * cosT) / pxY;

    const globalCol = Math.floor(dx + mi.ref_pixel_x - 1.0);
    const globalRow = Math.floor(dy + mi.ref_pixel_y - 1.0);

    const r0 = meta.crop_window ? meta.crop_window[0] : 0;
    const c0 = meta.crop_window ? meta.crop_window[2] : 0;
    const row = globalRow - r0;
    const col = globalCol - c0;

    const inBounds = row >= 0 && row < meta.rows && col >= 0 && col < meta.cols;
    return {
      row: Math.max(0, Math.min(meta.rows - 1, row)),
      col: Math.max(0, Math.min(meta.cols - 1, col)),
      inBounds,
    };
  }

  // Fallback linear mapping from bbox
  const [minLon, minLat, maxLon, maxLat] = meta.bbox;
  const u = (maxLat - lat) / Math.max(1e-7, maxLat - minLat);
  const v = (lon - minLon) / Math.max(1e-7, maxLon - minLon);
  const row = Math.round(u * (meta.rows - 1));
  const col = Math.round(v * (meta.cols - 1));
  const inBounds = row >= 0 && row < meta.rows && col >= 0 && col < meta.cols;
  return {
    row: Math.max(0, Math.min(meta.rows - 1, row)),
    col: Math.max(0, Math.min(meta.cols - 1, col)),
    inBounds,
  };
}

/**
 * Loads flightlines manifest from R2 (with TTL caching) or fallback seed.
 */
export async function getFlightlinesManifest(env?: WorkerEnv): Promise<any> {
  const cacheKey = "manifest";
  const cached = getCached<any>(env, cacheKey);
  if (cached) return cached;

  if (env?.CUBES_BUCKET) {
    try {
      const obj = await env.CUBES_BUCKET.get("metadata/flightlines_manifest.geojson");
      if (obj) {
        const parsed = JSON.parse(await obj.text());
        setCached(env, cacheKey, parsed, (obj as any).etag);
        return parsed;
      }
    } catch (err) {
      console.warn("R2 manifest fetch fallback:", err);
    }
  }

  const seed = getSeedManifest();
  if (seed) {
    setCached(env, cacheKey, seed);
    return seed;
  }

  return { type: "FeatureCollection", total_flightlines: 0, features: [] };
}

function normalizeEndmemberPayload(raw: any): NormalizedEndmembersPayload {
  const endmembers: Record<string, { label: string; category?: string; reflectance: number[] }> = {};
  const ems = raw?.endmembers;
  if (Array.isArray(ems)) {
    for (let i = 0; i < ems.length; i++) {
      const item = ems[i];
      const id = item.id || `vca_${item.endmember_index ?? i}`;
      const label = item.label || item.top_match || id;
      if (Array.isArray(item.reflectance)) {
        endmembers[id] = { label, category: item.category, reflectance: item.reflectance };
      }
    }
  } else if (ems && typeof ems === "object") {
    for (const [k, v] of Object.entries<any>(ems)) {
      if (Array.isArray(v?.reflectance)) {
        endmembers[k] = {
          label: v.label || k,
          category: v.category,
          reflectance: v.reflectance,
        };
      }
    }
  }
  return {
    wavelengths: Array.isArray(raw?.wavelengths) ? raw.wavelengths : undefined,
    endmembers,
  };
}

/**
 * Loads reference endmembers library from R2 (with TTL caching) or fallback seed.
 */
export async function getReferenceEndmembers(env?: WorkerEnv): Promise<NormalizedEndmembersPayload> {
  const cacheKey = "endmembers:global";
  const cached = getCached<NormalizedEndmembersPayload>(env, cacheKey);
  if (cached) return cached;

  if (env?.CUBES_BUCKET) {
    try {
      const obj = await env.CUBES_BUCKET.get("metadata/endmembers_india.json");
      if (obj) {
        const parsed = normalizeEndmemberPayload(JSON.parse(await obj.text()));
        setCached(env, cacheKey, parsed, (obj as any).etag);
        return parsed;
      }
    } catch (err) {
      console.warn("R2 endmembers fetch fallback:", err);
    }
  }

  const seed = getSeedEndmembers();
  if (seed) {
    const normalized = normalizeEndmemberPayload(seed);
    setCached(env, cacheKey, normalized);
    return normalized;
  }

  return { endmembers: {} };
}

/**
 * Loads scene-specific VCA endmembers for a flightline if present in R2, falling back to global library.
 */
export async function getEndmembersForFlightline(
  flightlineId: string,
  env?: WorkerEnv
): Promise<NormalizedEndmembersPayload> {
  if (env?.CUBES_BUCKET) {
    const cacheKey = `endmembers:${flightlineId}`;
    const cached = getCached<NormalizedEndmembersPayload>(env, cacheKey);
    if (cached) return cached;

    try {
      const vcaObj = await env.CUBES_BUCKET.get(`flightlines/${flightlineId}.vca_endmembers.json`);
      if (vcaObj) {
        const normalized = normalizeEndmemberPayload(JSON.parse(await vcaObj.text()));
        if (Object.keys(normalized.endmembers).length > 0) {
          setCached(env, cacheKey, normalized, (vcaObj as any).etag);
          return normalized;
        }
      }
    } catch (err) {
      console.warn(`R2 VCA endmember fetch fallback for ${flightlineId}:`, err);
    }
  }
  return getReferenceEndmembers(env);
}

/**
 * Loads lightweight binary cube metadata (`<id>.meta.json`) from R2 with TTL caching.
 */
export async function getBinaryCubeMeta(flightlineId: string, env?: WorkerEnv): Promise<BinaryCubeMeta | null> {
  const cacheKey = `meta:${flightlineId}`;
  const cached = getCached<BinaryCubeMeta>(env, cacheKey);
  if (cached) return cached;

  if (env?.CUBES_BUCKET) {
    try {
      const obj = await env.CUBES_BUCKET.get(`flightlines/${flightlineId}.meta.json`);
      if (obj) {
        const parsed = JSON.parse(await obj.text()) as BinaryCubeMeta;
        if (
          !Number.isFinite(parsed.rows) ||
          !Number.isFinite(parsed.cols) ||
          !Number.isFinite(parsed.total_bands) ||
          parsed.rows <= 0 ||
          parsed.cols <= 0 ||
          parsed.total_bands <= 0 ||
          !Array.isArray(parsed.wavelengths) ||
          parsed.wavelengths.length !== parsed.total_bands
        ) {
          throw new Error(`Invalid BinaryCubeMeta dimensions for ${flightlineId}`);
        }
        setCached(env, cacheKey, parsed, (obj as any).etag);
        return parsed;
      }
    } catch (err) {
      console.warn(`R2 meta fetch fallback for ${flightlineId}:`, err);
    }
  }

  return null;
}

/**
 * Loads legacy JSON flightline cube by ID from R2 or fallback seed.
 */
export async function getFlightlineCube(flightlineId: string, env?: WorkerEnv): Promise<any | null> {
  const cacheKey = `cube:${flightlineId}`;
  const cached = getCached<any>(env, cacheKey);
  if (cached) return cached;

  if (env?.CUBES_BUCKET) {
    try {
      const obj = await env.CUBES_BUCKET.get(`flightlines/${flightlineId}.json`);
      if (obj) {
        const parsed = JSON.parse(await obj.text());
        setCached(env, cacheKey, parsed, (obj as any).etag);
        return parsed;
      }
    } catch (err) {
      console.warn(`R2 cube fetch fallback for ${flightlineId}:`, err);
    }
  }

  const seed = getSeedFlightlineCube(flightlineId);
  if (seed) {
    setCached(env, cacheKey, seed);
    return seed;
  }

  return null;
}

/**
 * Resolves a single pixel spectrum using O(1) R2 HTTP Range requests for real `.bip.u16`
 * cubes, or falls back seamlessly to legacy JSON cubes.
 */
export async function resolvePixelSpectrum(
  flightlineId: string,
  lat: number | null,
  lon: number | null,
  env?: WorkerEnv
): Promise<ResolvedPixelResult | null> {
  // 1. Prefer O(1) HTTP Range slicing on real uint16 BIP cubes in R2
  const meta = await getBinaryCubeMeta(flightlineId, env);
  if (meta && env?.CUBES_BUCKET) {
    const reqLat = lat !== null ? lat : meta.center[1];
    const reqLon = lon !== null ? lon : meta.center[0];
    const { row, col, inBounds } = latlonToCropPixel(meta, reqLat, reqLon);

    if (lat !== null && lon !== null && !inBounds) {
      return {
        sensor: meta.sensor,
        platform: meta.platform,
        total_bands: meta.total_bands,
        gsd_m: meta.gsd_m,
        agro_zone: meta.agro_zone,
        flightline_id: meta.id,
        flightline_name: meta.name,
        wavelengths: meta.wavelengths,
        valid_band_indices: meta.valid_band_indices,
        reflectance: [],
        lat: reqLat,
        lon: reqLon,
        isNodata: true,
      };
    }

    const bands = meta.total_bands;
    const byteLength = bands * 2;
    const byteOffset = (row * meta.cols + col) * byteLength;
    const bipKey = meta.file || `flightlines/${flightlineId}.bip.u16`;

    const sliceObj = await env.CUBES_BUCKET.get(bipKey, {
      range: { offset: byteOffset, length: byteLength },
    });
    if (!sliceObj) {
      return null;
    }

    const buf = await sliceObj.arrayBuffer();
    if (buf.byteLength < byteLength) {
      throw new Error(`Incomplete R2 Range slice: expected ${byteLength} bytes, got ${buf.byteLength}`);
    }

    const view = new DataView(buf);
    const scale = meta.scale_factor || 10000.0;
    const nodataU16 = meta.nodata_uint16 ?? 65535;

    // Multi-band nodata check across clean bands
    const checkBandPool =
      meta.valid_band_indices && meta.valid_band_indices.length > 0
        ? meta.valid_band_indices
        : Array.from({ length: bands }, (_, i) => i);
    const probeIndices = [0.1, 0.3, 0.5, 0.7, 0.9].map(
      (f) => checkBandPool[Math.min(checkBandPool.length - 1, Math.floor(f * (checkBandPool.length - 1)))]
    );
    const isPixelNodata = probeIndices.some((bIdx) => view.getUint16(bIdx * 2, true) === nodataU16);
    if (isPixelNodata) {
      return {
        sensor: meta.sensor,
        platform: meta.platform,
        total_bands: meta.total_bands,
        gsd_m: meta.gsd_m,
        agro_zone: meta.agro_zone,
        flightline_id: meta.id,
        flightline_name: meta.name,
        wavelengths: meta.wavelengths,
        valid_band_indices: meta.valid_band_indices,
        reflectance: [],
        lat: reqLat,
        lon: reqLon,
        isNodata: true,
      };
    }

    const reflectance = new Array<number>(bands);
    const rawReflectance = new Array<number>(bands);
    for (let b = 0; b < bands; b++) {
      const raw = view.getUint16(b * 2, true);
      if (raw === nodataU16) {
        rawReflectance[b] = NaN;
        reflectance[b] = 0.0;
      } else {
        const val = Math.round((raw / scale) * 10000) / 10000;
        rawReflectance[b] = val;
        reflectance[b] = val;
      }
    }

    return {
      sensor: meta.sensor,
      platform: meta.platform,
      total_bands: meta.total_bands,
      gsd_m: meta.gsd_m,
      agro_zone: meta.agro_zone,
      flightline_id: meta.id,
      flightline_name: meta.name,
      wavelengths: meta.wavelengths,
      valid_band_indices: meta.valid_band_indices,
      reflectance,
      raw_reflectance: rawReflectance,
      lat: reqLat,
      lon: reqLon,
      isNodata: false,
    };
  }

  // 2. Fallback: Legacy JSON seed flightline cube
  const cube = await getFlightlineCube(flightlineId, env);
  if (!cube) {
    return null;
  }

  const reqLat = lat !== null ? lat : cube.center[1];
  const reqLon = lon !== null ? lon : cube.center[0];
  const pixel = findNearestPixel(cube, reqLat, reqLon);
  if (!pixel) {
    return null;
  }

  return {
    sensor: cube.sensor,
    platform: cube.platform,
    total_bands: cube.total_bands,
    gsd_m: cube.gsd_m,
    agro_zone: cube.agro_zone,
    flightline_id: cube.id,
    flightline_name: cube.name,
    wavelengths: cube.wavelengths,
    reflectance: pixel.reflectance,
    raw_reflectance: pixel.reflectance,
    lat: pixel.lat,
    lon: pixel.lon,
    isNodata: false,
  };
}

/**
 * Fetches an R2 overlay object for streaming directly to the client.
 */
export async function getOverlayObject(
  flightlineId: string,
  mode: string,
  env?: WorkerEnv
): Promise<R2ObjectBody | null> {
  if (!env?.CUBES_BUCKET) return null;
  const allowed = new Set(["rgb", "cir", "ndre", "ndti"]);
  if (!allowed.has(mode)) return null;

  return await env.CUBES_BUCKET.get(`overlays/${flightlineId}/${mode}.png`);
}

/**
 * Fetches a pre-rendered PNG overlay (rgb, cir, ndre, ndti) as ArrayBuffer from R2.
 */
export async function getOverlayPng(
  flightlineId: string,
  mode: string,
  env?: WorkerEnv
): Promise<ArrayBuffer | null> {
  const obj = await getOverlayObject(flightlineId, mode, env);
  if (!obj) return null;
  return await obj.arrayBuffer();
}

/**
 * Finds the nearest spatial pixel parcel in a legacy JSON flightline cube for given (lat, lon).
 */
export function findNearestPixel(cube: any, lat: number, lon: number): any {
  const pixels = cube.pixels;
  if (!pixels || pixels.length === 0) return null;

  let nearest = pixels[0];
  let minDist2 = Infinity;

  for (let i = 0; i < pixels.length; i++) {
    const p = pixels[i];
    const dLat = p.lat - lat;
    const dLon = p.lon - lon;
    const dist2 = dLat * dLat + dLon * dLon;
    if (dist2 < minDist2) {
      minDist2 = dist2;
      nearest = p;
    }
  }

  return nearest;
}
