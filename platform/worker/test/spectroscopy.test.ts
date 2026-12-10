import { describe, it, expect } from "vitest";
import { computeNarrowbandIndices, findClosestBandIndex, getReflectanceAt } from "../src/spectroscopy/indices";
import { computeContinuumRemoval, computeUpperConvexHull } from "../src/spectroscopy/continuum";
import { projectOntoSimplex, solveFCLS, computeSubpixelAbundances } from "../src/spectroscopy/unmixing";
import { computeSAMClassification } from "../src/spectroscopy/sam";
import { isBandMasked, getValidBandIndices } from "../src/spectroscopy/masking";
import { buildSystemPrompt, serializeTelemetryContext } from "../src/ai/copilot";
import { latlonToCropPixel } from "../src/storage/r2_cube_reader";
import worker from "../src/index";

describe("Deterministic Spectroscopy Math Suite", () => {
  it("Atmospheric Masking flags water vapor windows correctly", () => {
    expect(isBandMasked(1400)).toBe(true);
    expect(isBandMasked(1850)).toBe(true);
    expect(isBandMasked(680)).toBe(false);
    expect(isBandMasked(850)).toBe(false);
    expect(isBandMasked(2200)).toBe(false);
  });

  it("Wavelength interpolation and band index finding", () => {
    const wls = [400, 500, 600, 700, 800];
    const r = [0.1, 0.2, 0.3, 0.4, 0.5];

    expect(findClosestBandIndex(wls, 510)).toBe(1);
    expect(findClosestBandIndex(wls, 690)).toBe(3);
    expect(getReflectanceAt(wls, r, 550)).toBeCloseTo(0.25, 4);
  });

  it("Narrowband Indices calculation", () => {
    const wls = [531, 570, 681, 708, 720, 753, 790, 900, 970, 1660, 2330];
    // Realistic green canopy sample values
    const r = [0.08, 0.12, 0.05, 0.20, 0.28, 0.45, 0.50, 0.48, 0.42, 0.22, 0.10];

    const idx = computeNarrowbandIndices(wls, r);
    // NDRE = (0.50 - 0.28) / (0.50 + 0.28) = 0.22 / 0.78 = 0.282
    expect(idx.ndre).toBeCloseTo(0.282, 2);
    // PRI = (0.08 - 0.12) / (0.08 + 0.12) = -0.04 / 0.20 = -0.200
    expect(idx.pri).toBeCloseTo(-0.200, 2);
    // WBI = 0.48 / 0.42 = 1.143
    expect(idx.wbi).toBeCloseTo(1.143, 2);
    // NDTI = (0.22 - 0.10) / (0.22 + 0.10) = 0.12 / 0.32 = 0.375
    expect(idx.ndti).toBeCloseTo(0.375, 2);
  });

  it("Upper Convex Hull & Continuum Removal", () => {
    // Dip at 680nm between peaks at 550nm and 750nm
    const wls = [500, 550, 600, 680, 750, 850];
    const r =   [0.10, 0.20, 0.15, 0.05, 0.50, 0.52];

    const res = computeContinuumRemoval(wls, r);
    expect(res.hull_reflectance.length).toBe(wls.length);
    expect(res.continuum_removed.length).toBe(wls.length);

    // Continuum at 680nm should be above 0.05, so absorption depth > 0
    expect(res.diagnostics.chlorophyll_depth_680nm).toBeGreaterThan(0.5);
    // Hull should never be below original reflectance
    for (let i = 0; i < wls.length; i++) {
      expect(res.hull_reflectance[i]).toBeGreaterThanOrEqual(r[i] - 1e-6);
    }
  });

  it("Simplex Projection satisfies sum-to-one and non-negativity", () => {
    const rawVectors = [
      [0.8, 0.4, 0.1],
      [-0.5, 1.2, 0.3, 0.0],
      [10.0, 5.0, 0.0],
      [0.2, 0.2, 0.2, 0.2, 0.2],
    ];

    for (const vec of rawVectors) {
      const proj = projectOntoSimplex(vec);
      const sum = proj.reduce((a, b) => a + b, 0);
      expect(sum).toBeCloseTo(1.0, 4);
      for (const val of proj) {
        expect(val).toBeGreaterThanOrEqual(0.0);
      }
    }
  });

  it("FCLS Unmixing accurately recovers synthetic mixed abundances", () => {
    const bands = 50;
    const em1 = new Array(bands).fill(0).map((_, i) => 0.1 + 0.01 * i);
    const em2 = new Array(bands).fill(0).map((_, i) => 0.5 - 0.005 * i);

    // Create 70% em1 + 30% em2 mixture
    const mixed = new Array(bands).fill(0).map((_, i) => 0.7 * em1[i] + 0.3 * em2[i]);

    const res = solveFCLS(mixed, { em1, em2 });
    expect(res.abundances.em1).toBeCloseTo(0.7, 2);
    expect(res.abundances.em2).toBeCloseTo(0.3, 2);
    expect(res.rmse).toBeLessThan(0.001);
  });

  it("Spectral Angle Mapper gives 0 rad angle for identical spectrum", () => {
    const spec = [0.1, 0.2, 0.4, 0.5, 0.3];
    const refs = [
      { id: "mat1", label: "Material 1", reflectance: [0.1, 0.2, 0.4, 0.5, 0.3] },
      { id: "mat2", label: "Material 2", reflectance: [0.5, 0.4, 0.2, 0.1, 0.1] },
    ];

    const result = computeSAMClassification(spec, refs);
    expect(result.top_match).toBe("Material 1");
    expect(result.spectral_angle_rad).toBe(0);
    expect(result.confidence_pct).toBe(100);
  });
});

describe("Cloudflare Worker API Routes", () => {
  const mockCtx = {} as any;

  it("GET /api/health returns healthy status", async () => {
    const req = new Request("http://localhost/api/health");
    const res = await worker.fetch(req, {}, mockCtx);
    expect(res.status).toBe(200);
    const json = await res.json() as any;
    expect(json.status).toBe("healthy");
    expect(json.engine).toBe("BharatSpectral-Deterministic-Spectroscopy");
  });

  it("GET /api/flightlines returns manifest with 4 corridors", async () => {
    const req = new Request("http://localhost/api/flightlines");
    const res = await worker.fetch(req, {}, mockCtx);
    expect(res.status).toBe(200);
    const json = await res.json() as any;
    expect(json.type).toBe("FeatureCollection");
    expect(json.features.length).toBe(4);
  });

  it("GET /api/spectrum returns complete diagnostic payload", async () => {
    const req = new Request("http://localhost/api/spectrum?flightline_id=vidarbha_wardha_cotton&lat=20.75&lon=78.60");
    const res = await worker.fetch(req, {}, mockCtx);
    expect(res.status).toBe(200);
    const data = await res.json() as any;

    expect(data.sensor.name).toBe("AVIRIS-NG India");
    expect(data.sensor.total_bands).toBe(425);
    expect(data.spectral_curve.reflectance.length).toBe(425);
    expect(data.spectral_curve.hull_reflectance.length).toBe(425);

    // Narrowband indices present
    expect(data.narrowband_indices.ndre).toBeDefined();
    expect(data.narrowband_indices.pri).toBeDefined();
    expect(data.narrowband_indices.wbi).toBeDefined();

    // Continuum diagnostics present
    expect(data.continuum_diagnostics.chlorophyll_depth_680nm).toBeDefined();
    expect(data.continuum_diagnostics.red_edge_inflection_nm).toBeGreaterThan(700);

    // FCLS Abundances sum to 1.0
    const sumFcls =
      data.subpixel_abundances.healthy_crop_fraction +
      data.subpixel_abundances.stressed_crop_fraction +
      data.subpixel_abundances.exposed_soil_fraction +
      data.subpixel_abundances.dry_residue_fraction +
      data.subpixel_abundances.standing_water_fraction;
    expect(sumFcls).toBeCloseTo(1.0, 2);

    // SAM classification present
    expect(data.sam_classification.top_match).toBeDefined();
    expect(data.sam_classification.confidence_pct).toBeGreaterThan(0);

    // Reference curves present for overlays
    expect(data.spectral_curve.reference_curves).toBeDefined();
    expect(data.spectral_curve.reference_curves.healthy.length).toBe(425);
    expect(data.spectral_curve.reference_curves.soil.length).toBe(425);
    expect(data.spectral_curve.reference_curves.residue.length).toBe(425);
  });

  it("GET /api/spectrum correctly resamples endmembers for NASA EMIT (285 bands)", async () => {
    const req = new Request("http://localhost/api/spectrum?flightline_id=punjab_ludhiana_residue&lat=30.9&lon=75.86");
    const res = await worker.fetch(req, {}, mockCtx);
    expect(res.status).toBe(200);
    const data = await res.json() as any;

    expect(data.sensor.name).toBe("NASA EMIT");
    expect(data.sensor.total_bands).toBe(285);
    expect(data.spectral_curve.reflectance.length).toBe(285);
    expect(data.spectral_curve.hull_reflectance.length).toBe(285);

    // Endmember reference curves must be resampled to exactly 285 bands matching EMIT
    expect(data.spectral_curve.reference_curves.healthy.length).toBe(285);
    expect(data.spectral_curve.reference_curves.residue.length).toBe(285);

    // Stubble residue corridor should identify combustible residue
    const sumFcls =
      data.subpixel_abundances.healthy_crop_fraction +
      data.subpixel_abundances.stressed_crop_fraction +
      data.subpixel_abundances.exposed_soil_fraction +
      data.subpixel_abundances.dry_residue_fraction +
      data.subpixel_abundances.standing_water_fraction;
    expect(sumFcls).toBeCloseTo(1.0, 2);
    expect(data.subpixel_abundances.dry_residue_fraction).toBeGreaterThan(0.2);
    expect(data.subpixel_abundances.reconstruction_rmse).toBeLessThan(0.05);

    // SAM match
    expect(data.sam_classification.top_match).toBeDefined();
    expect(data.sam_classification.confidence_pct).toBeGreaterThan(60);
  });

  it("GET /api/spectrum handles all 4 curated flightline zones", async () => {
    const zones = [
      { id: "vidarbha_wardha_cotton", expectedBands: 425 },
      { id: "punjab_ludhiana_residue", expectedBands: 285 },
      { id: "gujarat_anand_canopy", expectedBands: 425 },
      { id: "godavari_delta_wetland", expectedBands: 285 },
    ];

    for (const z of zones) {
      const req = new Request(`http://localhost/api/spectrum?flightline_id=${z.id}`);
      const res = await worker.fetch(req, {}, mockCtx);
      expect(res.status).toBe(200);
      const data = await res.json() as any;
      expect(data.sensor.total_bands).toBe(z.expectedBands);
      expect(data.spectral_curve.reflectance.length).toBe(z.expectedBands);
      expect(data.spectral_curve.reference_curves.healthy.length).toBe(z.expectedBands);
    }
  });

  it("GET /api/spectrum returns 404 for non-existent flightline ID", async () => {
    const req = new Request("http://localhost/api/spectrum?flightline_id=non_existent_zone");
    const res = await worker.fetch(req, {}, mockCtx);
    expect(res.status).toBe(404);
    const json = await res.json() as any;
    expect(json.error).toContain("not found");
  });

  it("POST /api/copilot/chat streams multi-turn diagnostic advisory", async () => {
    const samplePayload = {
      messages: [{ role: "user", content: "What is the nitrogen and hydration status here?" }],
      telemetry: {
        sensor: { name: "AVIRIS-NG India", total_bands: 425, ground_sampling_distance_m: 4.8 },
        coordinates: {
          agro_ecological_zone: "Deccan Plateau",
          flightline_id: "vidarbha_wardha_cotton",
          flightline_name: "Vidarbha Wardha Cotton",
          latitude: 20.75,
          longitude: 78.60,
        },
        narrowband_indices: { ndre: 0.32, pri: -0.04, wbi: 0.91, ndti: 0.08, mtci: 1.5 },
        continuum_diagnostics: {
          chlorophyll_depth_680nm: 0.38,
          chlorophyll_auc: 14.2,
          red_edge_inflection_nm: 719.5,
          red_edge_shift_nm: -0.5,
          cellulose_depth_2100nm: 0.03,
          clay_hydroxyl_depth_2200nm: 0.18,
          water_depth_970nm: 0.11,
        },
        subpixel_abundances: {
          healthy_crop_fraction: 0.65,
          stressed_crop_fraction: 0.15,
          exposed_soil_fraction: 0.20,
          dry_residue_fraction: 0.0,
          standing_water_fraction: 0.0,
          reconstruction_rmse: 0.008,
        },
        sam_classification: {
          top_match: "Gossypium hirsutum (Green Healthy Canopy)",
          spectral_angle_rad: 0.045,
          confidence_pct: 97.1,
          candidates: [],
        },
      },
    };

    const req = new Request("http://localhost/api/copilot/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(samplePayload),
    });

    const res = await worker.fetch(req, {}, mockCtx);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/event-stream");
    const text = await res.text();
    expect(text).toContain("data:");
    expect(text).toContain("[DONE]");
  });

  it("Continuum Removal ignores atmospheric water-vapor spikes (1400nm / 1850nm)", () => {
    const wls = [550, 680, 750, 1250, 1400, 1650, 1850, 2050, 2100, 2200];
    const clean = [0.12, 0.04, 0.48, 0.44, 0.42, 0.30, 0.28, 0.25, 0.16, 0.22];
    const spiky = [0.12, 0.04, 0.48, 0.44, 0.99, 0.30, 0.99, 0.25, 0.16, 0.22];

    const resClean = computeContinuumRemoval(wls, clean);
    const resSpiky = computeContinuumRemoval(wls, spiky);

    expect(resSpiky.diagnostics.chlorophyll_depth_680nm).toBeCloseTo(
      resClean.diagnostics.chlorophyll_depth_680nm,
      3
    );
    expect(resSpiky.diagnostics.cellulose_depth_2100nm).toBeCloseTo(
      resClean.diagnostics.cellulose_depth_2100nm,
      3
    );
  });

  it("GET /api/spectrum performs O(1) R2 Range read on real uint16 BIP cubes and serves PNG overlays", async () => {
    const wls = [460, 550, 640, 680, 720, 790, 850, 900, 970, 1400, 1660, 1850, 2100, 2200, 2330];
    const bands = wls.length;
    const rows = 4;
    const cols = 4;

    const meta = {
      id: "real_test_zone",
      name: "Real Test Zone",
      sensor: "AVIRIS-NG India",
      platform: "Airborne",
      rows,
      cols,
      total_bands: bands,
      gsd_m: 5.0,
      wavelengths: wls,
      bbox: [72.9, 22.5, 72.91, 22.51] as [number, number, number, number],
      center: [72.905, 22.505] as [number, number],
      agro_zone: "Test Zone",
      file: "flightlines/real_test_zone.bip.u16",
      scale_factor: 10000,
      nodata_uint16: 65535,
    };

    const bipBuf = new ArrayBuffer(rows * cols * bands * 2);
    const view = new DataView(bipBuf);
    const sampleSpec = [0.05, 0.09, 0.06, 0.04, 0.25, 0.48, 0.50, 0.48, 0.42, 0.99, 0.25, 0.99, 0.18, 0.20, 0.14];
    for (let p = 0; p < rows * cols; p++) {
      for (let b = 0; b < bands; b++) {
        const val = p === 0 ? 65535 : Math.round(sampleSpec[b] * 10000);
        view.setUint16((p * bands + b) * 2, val, true);
      }
    }

    const fakePng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]).buffer;
    const recordedRanges: any[] = [];

    const mockBucket = {
      async get(key: string, opts?: any) {
        if (key === "flightlines/real_test_zone.meta.json") {
          return { text: async () => JSON.stringify(meta) };
        }
        if (key === "flightlines/real_test_zone.bip.u16") {
          recordedRanges.push(opts?.range);
          const offset = opts?.range?.offset ?? 0;
          const length = opts?.range?.length ?? bipBuf.byteLength;
          return { arrayBuffer: async () => bipBuf.slice(offset, offset + length) };
        }
        if (key === "overlays/real_test_zone/rgb.png") {
          return { arrayBuffer: async () => fakePng };
        }
        return null;
      },
    };

    // Center pixel Range read
    const req = new Request("http://localhost/api/spectrum?flightline_id=real_test_zone&lat=22.505&lon=72.905");
    const res = await worker.fetch(req, { CUBES_BUCKET: mockBucket as any }, mockCtx);
    expect(res.status).toBe(200);
    expect(recordedRanges.length).toBe(1);
    expect(recordedRanges[0].length).toBe(bands * 2);
    const data = (await res.json()) as any;
    expect(data.narrowband_indices.ndre).toBeGreaterThan(0.2);

    // Nodata corner (top-left pixel p=0) returns 422
    const nodataReq = new Request("http://localhost/api/spectrum?flightline_id=real_test_zone&lat=22.51&lon=72.9");
    const nodataRes = await worker.fetch(nodataReq, { CUBES_BUCKET: mockBucket as any }, mockCtx);
    expect(nodataRes.status).toBe(422);

    // Overlay PNG endpoint
    const ovReq = new Request("http://localhost/api/overlay/real_test_zone/rgb.png");
    const ovRes = await worker.fetch(ovReq, { CUBES_BUCKET: mockBucket as any }, mockCtx);
    expect(ovRes.status).toBe(200);
    expect(ovRes.headers.get("Content-Type")).toBe("image/png");
  });

  it("Exact Active-Set FCLS handles ill-conditioned endmembers (kappa > 6000) & photometric shade", () => {
    // Construct ill-conditioned endmember matrix (collinear pair separated by subtle 2% SWIR diff)
    const bands = 80;
    const base = Array.from({ length: bands }, (_, i) => 0.1 + 0.4 / (1 + Math.exp(-(i - 25) / 4)));
    const closeTwin = base.map((v, i) => (i > 55 ? v * 0.96 : v * 0.99));
    const shade = new Array(bands).fill(0.01);
    const mixed = base.map((v, i) => 0.65 * v + 0.35 * closeTwin[i]);

    const res = solveFCLS(mixed, { base, closeTwin, shade });
    expect(res.abundances.base).toBeCloseTo(0.65, 2);
    expect(res.abundances.closeTwin).toBeCloseTo(0.35, 2);
    expect(res.abundances.shade).toBeCloseTo(0.0, 2);
    expect(res.rmse).toBeLessThan(0.001);

    // Shadowed canopy (30% brightness) must map to shade, NOT standing water
    const green = Array.from({ length: 425 }, (_, i) => {
      const wl = 380 + i * 5;
      return wl < 700 ? 0.05 : 0.50;
    });
    const water = Array.from({ length: 425 }, (_, i) => {
      const wl = 380 + i * 5;
      return wl < 700 ? 0.05 : 0.01;
    });
    const shadowedGreen = green.map((v) => v * 0.30);
    const ab = computeSubpixelAbundances(shadowedGreen, {
      green_healthy_canopy: green,
      standing_water: water,
    });
    expect(ab.shade_fraction).toBeGreaterThan(0.5);
    expect(ab.healthy_crop_fraction).toBeGreaterThan(0.8);
    expect(ab.standing_water_fraction).toBeLessThan(0.05);
  });

  it("Continuum removal clamps hull endpoints and clips chlorophyll_auc strictly to [650, 700] nm", () => {
    const wls = [500, 600, 640, 660, 680, 690, 710, 750, 850];
    const r = [0.2, 0.4, 0.5, 0.0, 0.0, 0.0, 0.5, 0.5, 0.3];
    const res = computeContinuumRemoval(wls, r);
    // Clamped endpoints at 500 and 850 must not exceed reflectance bounds erroneously
    expect(res.hull_reflectance[0]).toBeGreaterThanOrEqual(r[0]);
    expect(res.hull_reflectance[wls.length - 1]).toBeGreaterThanOrEqual(r[wls.length - 1]);
    // Strictly integrated over [650, 700] -> width 50 nm -> AUC <= 50
    expect(res.diagnostics.chlorophyll_auc).toBeGreaterThan(0);
    expect(res.diagnostics.chlorophyll_auc).toBeLessThanOrEqual(50.0);
  });

  it("Validates bad query params, malformed copilot payloads, overlay methods/ETag, and ctx.waitUntil", async () => {
    // 1. Invalid lat/lon returns 400 (never 500)
    const badLat = await worker.fetch(new Request("http://localhost/api/spectrum?flightline_id=vidarbha_wardha_cotton&lat=abc&lon=78.6"), {}, mockCtx);
    expect(badLat.status).toBe(400);

    const halfCoord = await worker.fetch(new Request("http://localhost/api/spectrum?flightline_id=vidarbha_wardha_cotton&lat=20.75"), {}, mockCtx);
    expect(halfCoord.status).toBe(400);

    // 2. Copilot invalid JSON & invalid schema return 400
    const badJson = await worker.fetch(
      new Request("http://localhost/api/copilot/chat", { method: "POST", body: "{not-json" }),
      {},
      mockCtx
    );
    expect(badJson.status).toBe(400);

    const badMessages = await worker.fetch(
      new Request("http://localhost/api/copilot/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: [], telemetry: null }),
      }),
      {},
      mockCtx
    );
    expect(badMessages.status).toBe(400);

    // 3. ctx.waitUntil is called on fallback SSE stream
    let waitUntilCalls = 0;
    const trackedCtx = { waitUntil: (_p: Promise<any>) => { waitUntilCalls++; } } as any;
    const validRes = await worker.fetch(
      new Request("http://localhost/api/copilot/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [{ role: "user", content: "Summarize this pixel" }],
          telemetry: {
            sensor: { name: "AVIRIS-NG India", total_bands: 425, ground_sampling_distance_m: 4.8 },
            coordinates: {
              agro_ecological_zone: "Deccan",
              flightline_id: "vidarbha_wardha_cotton",
              flightline_name: "Vidarbha Cotton",
              latitude: 20.75,
              longitude: 78.6,
            },
            narrowband_indices: { ndre: 0.3, pri: -0.02, wbi: 0.9, ndti: 0.1, mtci: 1.5 },
            continuum_diagnostics: {
              chlorophyll_depth_680nm: 0.3,
              chlorophyll_auc: 12.0,
              red_edge_inflection_nm: 720,
              red_edge_shift_nm: 0,
              cellulose_depth_2100nm: 0.05,
              clay_hydroxyl_depth_2200nm: 0.1,
              water_depth_970nm: 0.1,
            },
            subpixel_abundances: {
              healthy_crop_fraction: 0.7,
              stressed_crop_fraction: 0.1,
              exposed_soil_fraction: 0.2,
              dry_residue_fraction: 0,
              standing_water_fraction: 0,
              reconstruction_rmse: 0.01,
            },
            sam_classification: { top_match: "Canopy", spectral_angle_rad: 0.05, confidence_pct: 96, candidates: [] },
          },
        }),
      }),
      {},
      trackedCtx
    );
    expect(validRes.status).toBe(200);
    expect(waitUntilCalls).toBe(1);
    await validRes.text();

    // 4. Overlay method restriction, path safety, ETag 304, HEAD, and R2 streaming + VCA endmembers
    const ovPost = await worker.fetch(new Request("http://localhost/api/overlay/real_zone/rgb.png", { method: "POST" }), {}, mockCtx);
    expect(ovPost.status).toBe(405);

    const ovTraversal = await worker.fetch(new Request("http://localhost/api/overlay/bad%2F..%2Fsecret/rgb.png"), {}, mockCtx);
    expect(ovTraversal.status).toBe(400);

    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const mockBucket = {
      async get(key: string) {
        if (key === "overlays/real_zone/rgb.png") {
          return {
            httpEtag: '"v1-etag"',
            size: pngBytes.byteLength,
            body: new ReadableStream({
              start(controller) {
                controller.enqueue(pngBytes);
                controller.close();
              },
            }),
          };
        }
        return null;
      },
    };
    const ovHead = await worker.fetch(
      new Request("http://localhost/api/overlay/real_zone/rgb.png", { method: "HEAD" }),
      { CUBES_BUCKET: mockBucket as any },
      mockCtx
    );
    expect(ovHead.status).toBe(200);
    expect(ovHead.headers.get("ETag")).toBe('"v1-etag"');

    const ov304 = await worker.fetch(
      new Request("http://localhost/api/overlay/real_zone/rgb.png", { headers: { "If-None-Match": '"v1-etag"' } }),
      { CUBES_BUCKET: mockBucket as any },
      mockCtx
    );
    expect(ov304.status).toBe(304);
  });

  it("Merges collapsed scene VCA with regional endmembers, supports geo_transform, and enriches Copilot prompt", async () => {
    const wls = [460, 550, 640, 680, 720, 790, 850, 900, 970, 1660, 2100, 2200, 2330];
    const bands = wls.length;
    const rows = 4;
    const cols = 4;
    const healthySpec = [0.04, 0.08, 0.04, 0.03, 0.25, 0.50, 0.52, 0.50, 0.45, 0.25, 0.12, 0.14, 0.09];
    const stressedSpec = [0.06, 0.10, 0.11, 0.10, 0.20, 0.34, 0.36, 0.35, 0.32, 0.28, 0.18, 0.20, 0.15];
    const soilSpec = [0.07, 0.10, 0.14, 0.16, 0.18, 0.21, 0.23, 0.25, 0.26, 0.32, 0.33, 0.27, 0.28];
    const residueSpec = [0.09, 0.13, 0.18, 0.20, 0.23, 0.26, 0.28, 0.30, 0.31, 0.35, 0.26, 0.28, 0.21];
    const waterSpec = [0.05, 0.06, 0.04, 0.03, 0.02, 0.015, 0.012, 0.01, 0.008, 0.005, 0.004, 0.004, 0.004];

    // Collapsed VCA containing ONLY stressed_crop
    const collapsedVca = {
      wavelengths: wls,
      endmembers: [
        { id: "vca_0", label: "Collapsed Stressed Only", category: "stressed_crop", reflectance: stressedSpec },
      ],
    };
    const regionalLib = {
      wavelengths: wls,
      endmembers: {
        green_healthy_canopy: { label: "Regional Healthy Canopy", category: "healthy_crop", reflectance: healthySpec },
        stressed_crop: { label: "Regional Stressed Canopy", category: "stressed_crop", reflectance: stressedSpec },
        black_cotton_soil: { label: "Regional Vertisol Soil", category: "exposed_soil", reflectance: soilSpec },
        dry_crop_residue: { label: "Regional Dry Residue", category: "dry_residue", reflectance: residueSpec },
        standing_water: { label: "Regional Standing Water", category: "standing_water", reflectance: waterSpec },
      },
    };

    const bipBuf = new ArrayBuffer(rows * cols * bands * 2);
    const view = new DataView(bipBuf);
    for (let p = 0; p < rows * cols; p++) {
      for (let b = 0; b < bands; b++) {
        // Store healthySpec in pixel p=5 (row=1, col=1)
        const src = p === 5 ? healthySpec : stressedSpec;
        view.setUint16((p * bands + b) * 2, Math.round(src[b] * 10000), true);
      }
    }

    const emitMeta = {
      id: "emit_merged_zone",
      name: "EMIT Merged Test",
      sensor: "NASA EMIT",
      platform: "ISS",
      rows,
      cols,
      total_bands: bands,
      gsd_m: 60.0,
      wavelengths: wls,
      bbox: [72.0, 22.0, 72.04, 22.04],
      center: [72.015, 22.025],
      geo_transform: [72.0, 0.01, 0.0, 22.04, 0.0, -0.01],
      agro_zone: "Test Zone",
      file: "flightlines/emit_merged_zone.bip.u16",
      scale_factor: 10000,
      nodata_uint16: 65535,
    };

    // Test affine geo_transform directly -> row=1, col=1 for (lat=22.025, lon=72.015)
    const px = latlonToCropPixel(emitMeta as any, 22.025, 72.015);
    expect(px.inBounds).toBe(true);
    expect(px.row).toBe(1);
    expect(px.col).toBe(1);

    const mockBucket = {
      async get(key: string, opts?: any) {
        if (key === "flightlines/emit_merged_zone.meta.json") return { text: async () => JSON.stringify(emitMeta) };
        if (key === "flightlines/emit_merged_zone.vca_endmembers.json") return { text: async () => JSON.stringify(collapsedVca) };
        if (key === "metadata/endmembers_india.json") return { text: async () => JSON.stringify(regionalLib) };
        if (key === "flightlines/emit_merged_zone.bip.u16") {
          const off = opts?.range?.offset ?? 0;
          const len = opts?.range?.length ?? bipBuf.byteLength;
          return { arrayBuffer: async () => bipBuf.slice(off, off + len) };
        }
        return null;
      },
    };

    const res = await worker.fetch(
      new Request("http://localhost/api/spectrum?flightline_id=emit_merged_zone&lat=22.025&lon=72.015"),
      { CUBES_BUCKET: mockBucket as any },
      mockCtx
    );
    expect(res.status).toBe(200);
    const payload = (await res.json()) as any;
    // Regional fallback must supply healthy, soil, and residue curves + prevent 100% stressed collapse
    expect(payload.spectral_curve.reference_curves.healthy.length).toBe(bands);
    expect(payload.spectral_curve.reference_curves.soil.length).toBe(bands);
    expect(payload.spectral_curve.reference_curves.residue.length).toBe(bands);
    expect(payload.subpixel_abundances.healthy_crop_fraction).toBeGreaterThan(0.7);
    expect(payload.sam_classification.top_match).toBe("Regional Healthy Canopy");

    // Verify copilot prompt includes shade_fraction, valid_bands_used, and physical anchors
    payload.subpixel_abundances.shade_fraction = 0.25;
    const sys = buildSystemPrompt();
    const ctxText = serializeTelemetryContext(payload);
    expect(sys).toContain("Photometric Shade");
    expect(sys).toContain("Roman Hinglish");
    expect(ctxText).toContain("Photometric Shade (Shadow): 25.0%");
    expect(ctxText).toContain("Top 3 SAM Candidates:");
  });

  it("GET /api/tiles/:id/:mode/:z/:x/:y.png decodes DEFLATE EPSG:3857 COG via Range requests", async () => {
    // Build a minimal 1-tile (256x256) DEFLATE-compressed EPSG:3857 COG aligned with XYZ (z=10, x=720, y=446)
    const z = 10;
    const x = 720;
    const y = 446;
    const halfWorld = 20037508.342789244;
    const tileSpan = (2 * halfWorld) / Math.pow(2, z);
    const originX = -halfWorld + x * tileSpan;
    const originY = halfWorld - y * tileSpan;
    const pxScale = tileSpan / 256;

    const rgbaTile = new Uint8Array(256 * 256 * 4);
    for (let i = 0; i < 256 * 256; i++) {
      rgbaTile[i * 4] = 16;
      rgbaTile[i * 4 + 1] = 185;
      rgbaTile[i * 4 + 2] = 129;
      rgbaTile[i * 4 + 3] = 255;
    }
    const cs = new CompressionStream("deflate");
    const outP = new Response(cs.readable).arrayBuffer();
    const w = cs.writable.getWriter();
    await w.write(rgbaTile);
    await w.close();
    const compTile = new Uint8Array(await outP);

    // Construct Classic Little-Endian TIFF with 12 tags
    const numTags = 12;
    const ifdOffset = 8;
    const ifdSize = 2 + numTags * 12 + 4; // 150
    const bpsOffset = ifdOffset + ifdSize; // 158 (8 bytes)
    const scaleOffset = bpsOffset + 8; // 166 (24 bytes)
    const tieOffset = scaleOffset + 24; // 190 (48 bytes)
    const tileDataOffset = tieOffset + 48; // 238

    const tiffBuf = new ArrayBuffer(tileDataOffset + compTile.byteLength);
    const dv = new DataView(tiffBuf);
    const bytes = new Uint8Array(tiffBuf);
    bytes[0] = 0x49;
    bytes[1] = 0x49;
    dv.setUint16(2, 42, true);
    dv.setUint32(4, ifdOffset, true);

    dv.setUint16(ifdOffset, numTags, true);
    const writeTag = (idx: number, tag: number, type: number, count: number, valOrOff: number) => {
      const off = ifdOffset + 2 + idx * 12;
      dv.setUint16(off, tag, true);
      dv.setUint16(off + 2, type, true);
      dv.setUint32(off + 4, count, true);
      dv.setUint32(off + 8, valOrOff, true);
    };
    writeTag(0, 256, 4, 1, 256); // ImageWidth
    writeTag(1, 257, 4, 1, 256); // ImageLength
    writeTag(2, 258, 3, 4, bpsOffset); // BitsPerSample
    writeTag(3, 259, 3, 1, 8); // Compression = DEFLATE
    writeTag(4, 277, 3, 1, 4); // SamplesPerPixel
    writeTag(5, 322, 4, 1, 256); // TileWidth
    writeTag(6, 323, 4, 1, 256); // TileLength
    writeTag(7, 324, 4, 1, tileDataOffset); // TileOffsets (1 inline LONG)
    writeTag(8, 325, 4, 1, compTile.byteLength); // TileByteCounts (1 inline LONG)
    writeTag(9, 284, 3, 1, 1); // PlanarConfiguration
    writeTag(10, 33550, 12, 3, scaleOffset); // ModelPixelScaleTag
    writeTag(11, 33922, 12, 6, tieOffset); // ModelTiepointTag
    dv.setUint32(ifdOffset + 2 + numTags * 12, 0, true); // nextIfdOffset = 0

    for (let i = 0; i < 4; i++) dv.setUint16(bpsOffset + i * 2, 8, true);
    dv.setFloat64(scaleOffset, pxScale, true);
    dv.setFloat64(scaleOffset + 8, pxScale, true);
    dv.setFloat64(scaleOffset + 16, 0, true);
    dv.setFloat64(tieOffset, 0, true);
    dv.setFloat64(tieOffset + 8, 0, true);
    dv.setFloat64(tieOffset + 16, 0, true);
    dv.setFloat64(tieOffset + 24, originX, true);
    dv.setFloat64(tieOffset + 32, originY, true);
    dv.setFloat64(tieOffset + 40, 0, true);
    bytes.set(compTile, tileDataOffset);

    const mockBucket = {
      async get(key: string, opts?: any) {
        if (key === "cogs/cog_zone/rgb.cog.tif") {
          const off = opts?.range?.offset ?? 0;
          const len = opts?.range?.length ?? tiffBuf.byteLength;
          const end = Math.min(tiffBuf.byteLength, off + len);
          return {
            httpEtag: '"cog-v1"',
            arrayBuffer: async () => tiffBuf.slice(off, end),
          };
        }
        return null;
      },
    };

    const hitRes = await worker.fetch(
      new Request(`http://localhost/api/tiles/cog_zone/rgb/${z}/${x}/${y}.png`),
      { CUBES_BUCKET: mockBucket as any },
      mockCtx
    );
    expect(hitRes.status).toBe(200);
    expect(hitRes.headers.get("Content-Type")).toBe("image/png");
    const pngBytes = new Uint8Array(await hitRes.arrayBuffer());
    expect(Array.from(pngBytes.slice(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);

    // Neighbor outside COG footprint still returns valid transparent PNG cleanly
    const missRes = await worker.fetch(
      new Request(`http://localhost/api/tiles/cog_zone/rgb/${z}/${x + 5}/${y}.png`),
      { CUBES_BUCKET: mockBucket as any },
      mockCtx
    );
    expect(missRes.status).toBe(200);
    expect(missRes.headers.get("Content-Type")).toBe("image/png");

    // Non-existent COG returns 404
    const noCogRes = await worker.fetch(
      new Request(`http://localhost/api/tiles/missing_zone/rgb/${z}/${x}/${y}.png`),
      { CUBES_BUCKET: mockBucket as any },
      mockCtx
    );
    expect(noCogRes.status).toBe(404);
  });
});
