import { describe, it, expect } from "vitest";
import { computeNarrowbandIndices, findClosestBandIndex, getReflectanceAt } from "../src/spectroscopy/indices";
import { computeContinuumRemoval, computeUpperConvexHull } from "../src/spectroscopy/continuum";
import { projectOntoSimplex, solveFCLS, computeSubpixelAbundances } from "../src/spectroscopy/unmixing";
import { computeSAMClassification } from "../src/spectroscopy/sam";
import { isBandMasked, getValidBandIndices } from "../src/spectroscopy/masking";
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

  it("POST /api/copilot/chat streams diagnostic advisory", async () => {
    const samplePayload = {
      role: "farmer",
      telemetry: {
        sensor: { name: "AVIRIS-NG India", total_bands: 425, ground_sampling_distance_m: 4.8 },
        coordinates: { agro_ecological_zone: "Deccan Plateau", latitude: 20.75, longitude: 78.60 },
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

    const badRole = await worker.fetch(
      new Request("http://localhost/api/copilot/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "hacker", telemetry: {} }),
      }),
      {},
      mockCtx
    );
    expect(badRole.status).toBe(400);

    // 3. ctx.waitUntil is called on fallback SSE stream
    let waitUntilCalls = 0;
    const trackedCtx = { waitUntil: (_p: Promise<any>) => { waitUntilCalls++; } } as any;
    const validRes = await worker.fetch(
      new Request("http://localhost/api/copilot/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          role: "farmer",
          telemetry: {
            sensor: { name: "AVIRIS-NG India", total_bands: 425, ground_sampling_distance_m: 4.8 },
            coordinates: { agro_ecological_zone: "Deccan", latitude: 20.75, longitude: 78.6 },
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
});
