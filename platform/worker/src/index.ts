/**
 * index.ts - Cloudflare Worker Edge Spectroscopy Engine & Copilot API
 */

import { DiagnosticPayload, WorkerEnv } from "./types";
import {
  getEndmembersForFlightline,
  getFlightlinesManifest,
  getOverlayObject,
  resolvePixelSpectrum,
} from "./storage/r2_cube_reader";
import { ATMOSPHERIC_MASK_WINDOWS, getValidBandIndices } from "./spectroscopy/masking";
import { computeNarrowbandIndices, getReflectanceAt } from "./spectroscopy/indices";
import { computeContinuumRemoval } from "./spectroscopy/continuum";
import { classifyEndmemberBucket, computeSubpixelAbundances } from "./spectroscopy/unmixing";
import { computeSAMClassification, ReferenceSignature } from "./spectroscopy/sam";
import { handleCopilotStream, validateCopilotPayload } from "./ai/copilot";

function sanitizeReflectance(raw: number[]): number[] {
  return raw.map((val) => {
    if (!Number.isFinite(val) || val < 0.0) return 0.0;
    if (val > 1.0) return 1.0;
    return val;
  });
}

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,80}$/;

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function jsonResponse(data: any, status = 200, cacheSeconds = 0): Response {
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    ...CORS_HEADERS,
  };
  if (cacheSeconds > 0) {
    headers["Cache-Control"] = `public, max-age=${cacheSeconds}`;
  } else {
    headers["Cache-Control"] = "no-store";
  }
  return new Response(JSON.stringify(data), { status, headers });
}

function parseStrictFiniteNumber(raw: string | null): number | null {
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return NaN;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : NaN;
}

function gridsMatch(a: number[], b: number[]): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i] - b[i]) >= 0.1) return false;
  }
  return true;
}

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // Handle CORS preflight
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    try {
      // 1. Health check
      if (url.pathname === "/api/health") {
        if (request.method !== "GET" && request.method !== "HEAD") {
          return jsonResponse({ error: "Method not allowed" }, 405);
        }
        return jsonResponse({
          status: "healthy",
          engine: "BharatSpectral-Deterministic-Spectroscopy",
          timestamp: new Date().toISOString(),
        });
      }

      // 2. Flightlines Manifest
      if (url.pathname === "/api/flightlines") {
        if (request.method !== "GET" && request.method !== "HEAD") {
          return jsonResponse({ error: "Method not allowed" }, 405);
        }
        const manifest = await getFlightlinesManifest(env);
        return jsonResponse(manifest, 200, 3600);
      }

      // 3. Coordinate Spectrum & Spectroscopy Analysis (O(1) R2 Range or seed JSON)
      if (url.pathname === "/api/spectrum") {
        if (request.method !== "GET" && request.method !== "HEAD") {
          return jsonResponse({ error: "Method not allowed" }, 405);
        }

        const flId = url.searchParams.get("flightline_id") || "vidarbha_wardha_cotton";
        if (!VALID_ID_REGEX.test(flId)) {
          return jsonResponse({ error: "Invalid flightline_id parameter." }, 400);
        }

        const latStr = url.searchParams.get("lat");
        const lonStr = url.searchParams.get("lon");
        if ((latStr !== null) !== (lonStr !== null)) {
          return jsonResponse({ error: "Both 'lat' and 'lon' must be provided together." }, 400);
        }

        const reqLat = parseStrictFiniteNumber(latStr);
        const reqLon = parseStrictFiniteNumber(lonStr);
        if (latStr !== null && (reqLat === null || !Number.isFinite(reqLat) || reqLat < -90 || reqLat > 90)) {
          return jsonResponse({ error: "Invalid 'lat' query parameter (must be finite in [-90, 90])." }, 400);
        }
        if (lonStr !== null && (reqLon === null || !Number.isFinite(reqLon) || reqLon < -180 || reqLon > 180)) {
          return jsonResponse({ error: "Invalid 'lon' query parameter (must be finite in [-180, 180])." }, 400);
        }

        const pixel = await resolvePixelSpectrum(flId, reqLat, reqLon, env);
        if (!pixel) {
          return jsonResponse({ error: `Flightline '${flId}' not found.` }, 404);
        }
        if (pixel.isNodata || pixel.reflectance.length === 0) {
          return jsonResponse(
            { error: "Selected coordinate falls inside nodata swath margin or outside corridor bounds." },
            422
          );
        }

        const wavelengths: number[] = pixel.wavelengths;
        const rawReflectance: number[] = pixel.raw_reflectance || pixel.reflectance;
        if (wavelengths.length !== pixel.reflectance.length || wavelengths.length === 0) {
          return jsonResponse({ error: "Corrupted spectral cube metadata (wavelength length mismatch)." }, 500);
        }

        const reflectance: number[] = sanitizeReflectance(pixel.reflectance);
        const baseValidIndices =
          pixel.valid_band_indices && pixel.valid_band_indices.length > 0
            ? pixel.valid_band_indices
            : getValidBandIndices(wavelengths);
        const cleanBandIndices = baseValidIndices.filter(
          (idx) => Number.isFinite(rawReflectance[idx]) && rawReflectance[idx] >= 0.0 && rawReflectance[idx] <= 1.0
        );
        const validBandIndices = cleanBandIndices.length >= 2 ? cleanBandIndices : baseValidIndices;

        const endmembersData = await getEndmembersForFlightline(flId, env);

        // 1. Narrowband Indices
        const narrowbandIndices = computeNarrowbandIndices(wavelengths, reflectance);

        // 2. Continuum Removal & Diagnostics (excluding AAM + BBL + corrupted raw bands)
        const continuumResult = computeContinuumRemoval(wavelengths, reflectance, validBandIndices, rawReflectance);

        // 3. Resample reference/VCA endmembers across full wavelength array check
        const emWavelengths: number[] = endmembersData.wavelengths || wavelengths;
        const resampledEndmembers: { [key: string]: number[] } = {};
        const endmemberMetadata: Record<string, { label?: string; category?: string }> = {};
        const isIdenticalGrid = gridsMatch(emWavelengths, wavelengths);

        for (const [key, val] of Object.entries(endmembersData.endmembers)) {
          endmemberMetadata[key] = { label: val.label, category: val.category };
          if (isIdenticalGrid && val.reflectance.length === wavelengths.length) {
            resampledEndmembers[key] = val.reflectance;
          } else {
            resampledEndmembers[key] = wavelengths.map((wl) =>
              getReflectanceAt(emWavelengths, val.reflectance, wl)
            );
          }
        }

        // 4. Exact Active-Set FCLS Subpixel Abundances (with photometric shade)
        const subpixelAbundances = computeSubpixelAbundances(
          reflectance,
          resampledEndmembers,
          validBandIndices,
          endmemberMetadata,
          true
        );

        // 5. SAM Classification
        const refSignatures: ReferenceSignature[] = Object.entries(endmembersData.endmembers).map(([k, v]) => ({
          id: k,
          label: v.label,
          reflectance: resampledEndmembers[k],
        }));
        const samClassification = computeSAMClassification(reflectance, refSignatures, validBandIndices);

        // 6. Dynamic Reference Overlay Curves (healthy, soil, residue)
        const referenceCurves: { healthy?: number[]; soil?: number[]; residue?: number[] } = {};
        for (const [k, curve] of Object.entries(resampledEndmembers)) {
          const bucket = classifyEndmemberBucket(k, endmemberMetadata[k]?.label, endmemberMetadata[k]?.category);
          if (bucket === "healthy_crop" && !referenceCurves.healthy) referenceCurves.healthy = curve;
          if (bucket === "exposed_soil" && !referenceCurves.soil) referenceCurves.soil = curve;
          if (bucket === "dry_residue" && !referenceCurves.residue) referenceCurves.residue = curve;
        }

        const payload: DiagnosticPayload = {
          sensor: {
            name: pixel.sensor,
            platform: pixel.platform,
            total_bands: pixel.total_bands,
            valid_bands_used: validBandIndices.length,
            wavelength_range_nm: [wavelengths[0], wavelengths[wavelengths.length - 1]],
            ground_sampling_distance_m: pixel.gsd_m,
          },
          coordinates: {
            latitude: pixel.lat,
            longitude: pixel.lon,
            agro_ecological_zone: pixel.agro_zone,
            flightline_id: pixel.flightline_id,
            flightline_name: pixel.flightline_name,
          },
          spectral_curve: {
            wavelengths,
            reflectance,
            hull_reflectance: continuumResult.hull_reflectance,
            continuum_removed: continuumResult.continuum_removed,
            masked_windows: ATMOSPHERIC_MASK_WINDOWS,
            reference_curves: referenceCurves,
          },
          narrowband_indices: narrowbandIndices,
          continuum_diagnostics: continuumResult.diagnostics,
          subpixel_abundances: subpixelAbundances,
          sam_classification: samClassification,
        };

        return jsonResponse(payload, 200, 60);
      }

      // 4. Pre-rendered Band Overlay PNGs from R2 (/api/overlay/<flightline_id>/<mode>.png)
      if (url.pathname.startsWith("/api/overlay/")) {
        if (request.method !== "GET" && request.method !== "HEAD") {
          return jsonResponse({ error: "Method not allowed" }, 405);
        }
        const suffix = url.pathname.slice("/api/overlay/".length);
        const parts = suffix.split("/");
        if (parts.length !== 2 || !parts[1].endsWith(".png")) {
          return jsonResponse({ error: "Invalid overlay path" }, 400);
        }

        let flId: string;
        let mode: string;
        try {
          flId = decodeURIComponent(parts[0]);
          mode = decodeURIComponent(parts[1].slice(0, -4));
        } catch {
          return jsonResponse({ error: "Malformed overlay URL encoding" }, 400);
        }
        if (!VALID_ID_REGEX.test(flId) || !new Set(["rgb", "cir", "ndre", "ndti"]).has(mode)) {
          return jsonResponse({ error: "Invalid flightline ID or overlay mode" }, 400);
        }

        const obj = await getOverlayObject(flId, mode, env);
        if (!obj) {
          return jsonResponse({ error: "Overlay image not found" }, 404);
        }

        const etag = (obj as any).httpEtag || (obj as any).etag;
        const ifNoneMatch = request.headers.get("If-None-Match");
        if (etag && ifNoneMatch && ifNoneMatch === etag) {
          return new Response(null, {
            status: 304,
            headers: {
              ETag: etag,
              "Cache-Control": "public, max-age=3600",
              ...CORS_HEADERS,
            },
          });
        }

        const headers: Record<string, string> = {
          "Content-Type": "image/png",
          "Cache-Control": "public, max-age=3600",
          ...CORS_HEADERS,
        };
        if (etag) headers["ETag"] = etag;
        if (Number.isFinite((obj as any).size)) headers["Content-Length"] = String((obj as any).size);

        if (request.method === "HEAD") {
          return new Response(null, { status: 200, headers });
        }

        // Stream obj.body directly in production; fallback to arrayBuffer for simple test mocks
        const body = (obj as any).body ? (obj as any).body : await obj.arrayBuffer();
        return new Response(body, { status: 200, headers });
      }

      // 5. Copilot Chat (SSE Stream)
      if (url.pathname === "/api/copilot/chat") {
        if (request.method !== "POST") {
          return jsonResponse({ error: "Method not allowed" }, 405);
        }
        let body: any;
        try {
          body = await request.json();
        } catch {
          return jsonResponse({ error: "Malformed JSON request body." }, 400);
        }
        const validation = validateCopilotPayload(body);
        if (!validation.valid) {
          return jsonResponse({ error: validation.error }, 400);
        }
        return await handleCopilotStream(body, env, ctx);
      }

      return jsonResponse({ error: "Route not found" }, 404);
    } catch (err: any) {
      console.error("Worker Execution Error:", err);
      return jsonResponse({ error: "Internal Spectroscopy Engine Error" }, 500);
    }
  },
};
