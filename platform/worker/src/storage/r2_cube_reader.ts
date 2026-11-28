/**
 * r2_cube_reader.ts - High-Performance R2 Storage & HTTP Range Cube Slicer
 *
 * Dual-mode storage reader:
 * 1. Production Real Data: Reads compact `<id>.meta.json` + O(1) HTTP Range slices
 *    from `<id>.bip.u16` (uint16 BIP binary cubes) stored in Cloudflare R2.
 *    Keeps Worker isolate memory under a few MB even for gigabyte flightlines.
 * 2. Local / Seed Fallback: Falls back to legacy JSON flightline cubes when
 *    real R2 binary artifacts are not configured.
 */

import { WorkerEnv } from "../types";

// Static fallback seed data imports for zero-dependency local dev / unit tests
import manifestData from "../../../data_seed/flightlines_manifest.json";
import endmembersData from "../../../data_seed/endmembers_india.json";
import vidarbhaData from "../../../data_seed/flightlines/vidarbha_wardha_cotton.json";
import punjabData from "../../../data_seed/flightlines/punjab_ludhiana_residue.json";
import anandData from "../../../data_seed/flightlines/gujarat_anand_canopy.json";
import godavariData from "../../../data_seed/flightlines/godavari_delta_wetland.json";

const STATIC_FLIGHTLINES: Record<string, any> = {
  vidarbha_wardha_cotton: vidarbhaData,
  punjab_ludhiana_residue: punjabData,
  gujarat_anand_canopy: anandData,
  godavari_delta_wetland: godavariData,
};

// In-memory cache for lightweight metadata & manifests (never stores large .bip cubes)
const cache = new Map<string, any>();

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
  bbox: [number, number, number, number];
  center: [number, number];
  agro_zone: string;
  file: string;
  scale_factor: number;
  nodata_uint16: number;
  crop_window?: [number, number, number, number];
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
  reflectance: number[];
  lat: number;
  lon: number;
  isNodata?: boolean;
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
 * Maps (lat, lon) to local (row, col) inside a cropped ENVI/UTM binary cube.
 */
export function latlonToCropPixel(
  meta: BinaryCubeMeta,
  lat: number,
  lon: number
): { row: number; col: number; inBounds: boolean } {
  const mi = meta.map_info;
  if (mi && mi.projection?.toUpperCase() === "UTM" && mi.utm_zone) {
    const northern = !String(mi.hemisphere || "N").toUpperCase().startsWith("S");
    const { easting, northing } = latlonToUtm(lat, lon, mi.utm_zone, northern);
    const theta = ((mi.rotation_deg || 0.0) * Math.PI) / 180.0;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    const de = easting - mi.easting;
    const dn = northing - mi.northing;
    const dx = (de * cosT + dn * sinT) / mi.pixel_size_x;
    const dy = (de * sinT - dn * cosT) / mi.pixel_size_y;

    const globalCol = Math.round(dx + mi.ref_pixel_x - 1.0);
    const globalRow = Math.round(dy + mi.ref_pixel_y - 1.0);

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
 * Loads flightlines manifest from R2 or fallback seed.
 */
export async function getFlightlinesManifest(env?: WorkerEnv): Promise<any> {
  const cacheKey = "manifest";
  if (cache.has(cacheKey) && !env?.CUBES_BUCKET) {
    return cache.get(cacheKey);
  }

  if (env?.CUBES_BUCKET) {
    try {
      const obj = await env.CUBES_BUCKET.get("metadata/flightlines_manifest.geojson");
      if (obj) {
        const text = await obj.text();
        const parsed = JSON.parse(text);
        cache.set(cacheKey, parsed);
        return parsed;
      }
    } catch (err) {
      console.warn("R2 manifest fetch fallback:", err);
    }
  }

  cache.set(cacheKey, manifestData);
  return manifestData;
}

/**
 * Loads reference endmembers library from R2 or fallback seed.
 */
export async function getReferenceEndmembers(env?: WorkerEnv): Promise<any> {
  const cacheKey = "endmembers";
  if (cache.has(cacheKey) && !env?.CUBES_BUCKET) {
    return cache.get(cacheKey);
  }

  if (env?.CUBES_BUCKET) {
    try {
      const obj = await env.CUBES_BUCKET.get("metadata/endmembers_india.json");
      if (obj) {
        const text = await obj.text();
        const parsed = JSON.parse(text);
        cache.set(cacheKey, parsed);
        return parsed;
      }
    } catch (err) {
      console.warn("R2 endmembers fetch fallback:", err);
    }
  }

  cache.set(cacheKey, endmembersData);
  return endmembersData;
}

/**
 * Loads lightweight binary cube metadata (`<id>.meta.json`) from R2 if present.
 */
export async function getBinaryCubeMeta(flightlineId: string, env?: WorkerEnv): Promise<BinaryCubeMeta | null> {
  const cacheKey = `meta:${flightlineId}`;
  if (cache.has(cacheKey)) {
    return cache.get(cacheKey);
  }

  if (env?.CUBES_BUCKET) {
    try {
      const obj = await env.CUBES_BUCKET.get(`flightlines/${flightlineId}.meta.json`);
      if (obj) {
        const parsed = JSON.parse(await obj.text()) as BinaryCubeMeta;
        cache.set(cacheKey, parsed);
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
  if (cache.has(cacheKey) && !env?.CUBES_BUCKET) {
    return cache.get(cacheKey);
  }

  if (env?.CUBES_BUCKET) {
    try {
      const obj = await env.CUBES_BUCKET.get(`flightlines/${flightlineId}.json`);
      if (obj) {
        const text = await obj.text();
        const parsed = JSON.parse(text);
        cache.set(cacheKey, parsed);
        return parsed;
      }
    } catch (err) {
      console.warn(`R2 cube fetch fallback for ${flightlineId}:`, err);
    }
  }

  if (STATIC_FLIGHTLINES[flightlineId]) {
    const data = STATIC_FLIGHTLINES[flightlineId];
    cache.set(cacheKey, data);
    return data;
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

    const midVal = view.getUint16(Math.floor(bands / 4) * 2, true);
    if (midVal === nodataU16) {
      return {
        sensor: meta.sensor,
        platform: meta.platform,
        total_bands: meta.total_bands,
        gsd_m: meta.gsd_m,
        agro_zone: meta.agro_zone,
        flightline_id: meta.id,
        flightline_name: meta.name,
        wavelengths: meta.wavelengths,
        reflectance: [],
        lat: reqLat,
        lon: reqLon,
        isNodata: true,
      };
    }

    const reflectance = new Array<number>(bands);
    for (let b = 0; b < bands; b++) {
      const raw = view.getUint16(b * 2, true);
      reflectance[b] = raw === nodataU16 ? 0.0 : Math.round((raw / scale) * 10000) / 10000;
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
      reflectance,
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
    lat: pixel.lat,
    lon: pixel.lon,
    isNodata: false,
  };
}

/**
 * Fetches a pre-rendered PNG overlay (rgb, cir, ndre, ndti) from R2.
 */
export async function getOverlayPng(
  flightlineId: string,
  mode: string,
  env?: WorkerEnv
): Promise<ArrayBuffer | null> {
  if (!env?.CUBES_BUCKET) return null;
  const allowed = new Set(["rgb", "cir", "ndre", "ndti"]);
  if (!allowed.has(mode)) return null;

  const obj = await env.CUBES_BUCKET.get(`overlays/${flightlineId}/${mode}.png`);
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
