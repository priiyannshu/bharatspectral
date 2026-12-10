import { describe, it, expect } from "vitest";
import worker from "../src/index";
import {
  buildGeminiLiveSetupMessage,
  buildSystemPrompt,
  inferFallbackToolCalls,
  sanitizeClientLiveFrame,
  serializeTelemetryContext,
  validateCopilotPayload,
} from "../src/ai/copilot";
import { executePlatformCatalogQuery } from "../src/ai/catalog_query";

const SAMPLE_TELEMETRY = {
  sensor: {
    name: "AVIRIS-NG India",
    platform: "Airborne",
    total_bands: 425,
    valid_bands_used: 360,
    wavelength_range_nm: [380, 2510] as [number, number],
    ground_sampling_distance_m: 4.8,
  },
  coordinates: {
    latitude: 20.7512,
    longitude: 78.6014,
    agro_ecological_zone: "Deccan Plateau",
    flightline_id: "vidarbha_wardha_cotton",
    flightline_name: "Vidarbha Wardha Cotton",
  },
  spectral_curve: {
    wavelengths: [400, 680, 790],
    reflectance: [0.05, 0.04, 0.45],
    hull_reflectance: [0.05, 0.24, 0.45],
    continuum_removed: [1.0, 0.17, 1.0],
    masked_windows: [[1350, 1450]] as Array<[number, number]>,
  },
  narrowband_indices: { ndre: 0.22, pri: -0.03, wbi: 0.99, ndti: 0.21, mtci: 1.4 },
  continuum_diagnostics: {
    chlorophyll_depth_680nm: 0.41,
    chlorophyll_auc: 15.1,
    red_edge_inflection_nm: 718.2,
    red_edge_shift_nm: -1.8,
    cellulose_depth_2100nm: 0.16,
    clay_hydroxyl_depth_2200nm: 0.19,
    water_depth_970nm: 0.08,
  },
  subpixel_abundances: {
    healthy_crop_fraction: 0.52,
    stressed_crop_fraction: 0.18,
    exposed_soil_fraction: 0.14,
    dry_residue_fraction: 0.16,
    standing_water_fraction: 0.0,
    shade_fraction: 0.12,
    reconstruction_rmse: 0.009,
  },
  sam_classification: {
    top_match: "Gossypium hirsutum (Cotton Canopy)",
    spectral_angle_rad: 0.052,
    confidence_pct: 95.8,
    candidates: [],
  },
};

describe("Copilot Multi-Turn API, Status & Gemini Live WS Relay", () => {
  const mockCtx = {} as any;

  it("GET /api/copilot/status reports readiness and Gemini 4 Live model without leaking secrets", async () => {
    const resNoKey = await worker.fetch(new Request("http://localhost/api/copilot/status"), {}, mockCtx);
    expect(resNoKey.status).toBe(200);
    const j1 = (await resNoKey.json()) as any;
    expect(j1).toEqual({
      liveVoiceConfigured: false,
      textEngine: "workers-ai",
      liveModel: "models/gemini-4-live",
    });

    const resWithKey = await worker.fetch(
      new Request("http://localhost/api/copilot/status"),
      { GEMINI_API_KEY: "super-secret-value" },
      mockCtx
    );
    expect(resWithKey.status).toBe(200);
    const bodyText = await resWithKey.text();
    expect(bodyText).not.toContain("super-secret-value");
    expect(JSON.parse(bodyText)).toEqual({
      liveVoiceConfigured: true,
      textEngine: "gemini",
      liveModel: "models/gemini-4-live",
    });
  });

  it("GET /api/copilot/live-ws enforces Upgrade header (426) and pre-key 503 guard", async () => {
    const noUpgrade = await worker.fetch(new Request("http://localhost/api/copilot/live-ws"), {}, mockCtx);
    expect(noUpgrade.status).toBe(426);

    const noKey = await worker.fetch(
      new Request("http://localhost/api/copilot/live-ws", {
        headers: { Upgrade: "websocket" },
      }),
      {},
      mockCtx
    );
    expect(noKey.status).toBe(503);
    const json = (await noKey.json()) as any;
    expect(json.liveVoiceConfigured).toBe(false);
    expect(json.error).toContain("GEMINI_API_KEY");
  });

  it("Sanitizes client Live WS frames to block raw setup overrides", () => {
    expect(sanitizeClientLiveFrame(JSON.stringify({ setup: { model: "evil" } }))).toBeNull();
    const mixed = sanitizeClientLiveFrame(
      JSON.stringify({ setup: { model: "evil" }, realtimeInput: { activityStart: {} } })
    );
    expect(mixed).not.toBeNull();
    expect(JSON.parse(mixed!)).toEqual({ realtimeInput: { activityStart: {} } });
    expect(sanitizeClientLiveFrame(JSON.stringify({ realtimeInput: { activityEnd: {} } }))).toContain(
      "activityEnd"
    );
  });

  it("Builds crisp Gemini Live setup message with manual PTT and all 7 zero-click WebGIS tools", () => {
    const setupMsg = buildGeminiLiveSetupMessage({}) as any;
    expect(setupMsg.setup.model).toBe("models/gemini-4-live");
    expect(setupMsg.setup.generationConfig.responseModalities).toEqual(["AUDIO"]);
    expect(setupMsg.setup.realtimeInputConfig.automaticActivityDetection.disabled).toBe(true);
    expect(setupMsg.setup.realtimeInputConfig.activityHandling).toBe("START_OF_ACTIVITY_INTERRUPTS");
    expect(setupMsg.setup.inputAudioTranscription).toEqual({});
    expect(setupMsg.setup.outputAudioTranscription).toEqual({});
    const sysText = setupMsg.setup.systemInstruction.parts[0].text as string;
    expect(sysText).toContain("You are Bhoomi");
    expect(sysText).toContain("queryPlatformCatalog");
    expect(sysText).toContain("STRICT SINGLE-CORRIDOR LOCK");
    expect(sysText).toContain("PROACTIVE UI CO-CHOREOGRAPHY");
    expect(sysText).not.toContain("LIVE AVAILABLE CORRIDORS");

    const decls = setupMsg.setup.tools[0].functionDeclarations as any[];
    const toolNames = decls.map((d: any) => d.name);
    expect(toolNames).toEqual([
      "queryPlatformCatalog",
      "navigateMap",
      "setMapLayer",
      "inspectLocation",
      "controlWorkspace",
      "renderDiagnosticReport",
      "exportDiagnosticReport",
    ]);

    const navProps = Object.keys(decls.find((d) => d.name === "navigateMap").parameters.properties);
    expect(navProps).toEqual(
      expect.arrayContaining([
        "target",
        "zoom",
        "zoom_delta",
        "pan_direction",
        "pan_distance_km",
        "pitch",
        "pitch_delta",
        "bearing",
        "bearing_delta",
        "reset_north",
        "recenter_swath",
      ])
    );

    const inspectProps = Object.keys(
      decls.find((d) => d.name === "inspectLocation").parameters.properties
    );
    expect(inspectProps).toEqual(
      expect.arrayContaining(["lat", "lon", "use_corridor_center", "active_tab", "overlays"])
    );
    expect(inspectProps).not.toContain("focus_wavelengths_nm");
    expect(inspectProps).not.toContain("highlight_window_nm");
    expect(inspectProps).not.toContain("highlight_label");
    expect(inspectProps).not.toContain("clear_highlight");

    const workspaceProps = Object.keys(
      decls.find((d) => d.name === "controlWorkspace").parameters.properties
    );
    expect(workspaceProps).toEqual(
      expect.arrayContaining([
        "sensor_info_popover",
        "pixel_callout",
        "diagnostic_report_panel",
        "chat_thread",
        "voice_audio",
      ])
    );

    const exportDecl = decls.find((d) => d.name === "exportDiagnosticReport");
    expect(exportDecl.parameters.properties.format.enum).toEqual([
      "pdf",
      "markdown",
      "copy_markdown",
    ]);
  });

  it("Computes exact deterministic State/UT coverage, regional mappings, and nearest corridors via queryPlatformCatalog", () => {
    const sampleCorridors = [
      {
        id: "haryana_karnal_emit",
        name: "Haryana Karnal EMIT L2A Yamuna Corridor (285-Band)",
        sensor: "NASA EMIT",
        agro_zone: "Trans-Gangetic Plain",
        center: [76.99, 29.69] as [number, number],
      },
      {
        id: "punjab_ludhiana_residue",
        name: "Punjab Ludhiana Stubble Corridor",
        sensor: "AVIRIS-NG India",
        agro_zone: "Indo-Gangetic Plain",
        center: [75.85, 30.9] as [number, number],
      },
      {
        id: "vidarbha_wardha_emit",
        name: "Vidarbha Wardha EMIT L2A Vertisol Corridor (285-Band)",
        sensor: "NASA EMIT",
        agro_zone: "Central Plateau & Black Cotton Soil (Vidarbha)",
        center: [78.6, 20.75] as [number, number],
      },
      {
        id: "godavari_delta_emit",
        name: "Godavari Delta EMIT L2A Wetland Corridor (285-Band)",
        sensor: "NASA EMIT",
        agro_zone: "East Coast Plains & Godavari Delta Wetland",
        center: [82.0, 16.75] as [number, number],
      },
      {
        id: "manipur_loktak_emit",
        name: "Manipur Loktak Lake EMIT L2A Wetland Corridor (285-Band)",
        sensor: "NASA EMIT",
        agro_zone: "Eastern Himalayan Intermontane Valley",
        center: [93.8, 24.55] as [number, number],
      },
    ];

    const summary = executePlatformCatalogQuery(sampleCorridors, {
      query_type: "coverage_summary",
    }) as any;
    expect(summary.total_corridors).toBe(5);
    expect(summary.states_covered_count).toBe(5);
    expect(summary.covered_states.map((s: any) => s.state)).toEqual(
      expect.arrayContaining(["Andhra Pradesh", "Haryana", "Maharashtra", "Manipur", "Punjab"])
    );
    expect(summary.uncovered_states).not.toContain("Haryana");
    expect(summary.uncovered_states).not.toContain("Punjab");
    expect(summary.uncovered_states).toContain("Tripura");

    const haryana = executePlatformCatalogQuery(sampleCorridors, {
      query_type: "by_state",
      state: "Haryana",
    }) as any;
    expect(haryana.covered).toBe(true);
    expect(haryana.corridors[0].id).toBe("haryana_karnal_emit");

    const tripura = executePlatformCatalogQuery(sampleCorridors, {
      query_type: "by_state",
      state: "Tripura",
    }) as any;
    expect(tripura.covered).toBe(false);
    expect(tripura.nearest_corridors[0].id).toBe("manipur_loktak_emit");

    const aviris = executePlatformCatalogQuery(sampleCorridors, {
      query_type: "by_sensor",
      sensor: "AVIRIS-NG",
    }) as any;
    expect(aviris.count).toBe(1);
    expect(aviris.corridors[0].id).toBe("punjab_ludhiana_residue");
  });

  it("Matches dynamic corridors like Aravalli Foothills NCR and zoom out delta cleanly", () => {
    const dynamicCorridors = [
      {
        id: "delhi_nsut_west_emit",
        name: "Aravalli Foothills NCR (Manesar-Bhiwadi) EMIT L2A Corridor (285-Band)",
        sensor: "NASA EMIT",
        agro_zone: "NCT Delhi",
      },
      {
        id: "andaman_nicobar_emit",
        name: "Andaman & Nicobar Islands EMIT L2A Island Corridor (285-Band)",
        sensor: "NASA EMIT",
        agro_zone: "Islands Region",
      },
    ];
    const ncrCalls = inferFallbackToolCalls("Take me to Aravalli Foothills NCR in Manesar", null, undefined, dynamicCorridors);
    expect(ncrCalls[0]).toEqual({ name: "navigateMap", args: { target: "delhi_nsut_west_emit" } });

    const zoomOutCalls = inferFallbackToolCalls("Zoom out a bit", null, undefined, dynamicCorridors);
    expect(zoomOutCalls[0]).toEqual({ name: "navigateMap", args: { zoom_delta: -1.5 } });
  });

  it("Validates multi-turn messages without mandatory 3-role constraint and allows null telemetry", () => {
    expect(
      validateCopilotPayload({
        messages: [{ role: "user", content: "Fly to Punjab Ludhiana" }],
        telemetry: null,
      }).valid
    ).toBe(true);

    expect(
      validateCopilotPayload({
        messages: [
          { role: "user", content: "Hi" },
          { role: "assistant", content: "Hello" },
          { role: "user", content: "Check NDRE" },
        ],
        telemetry: SAMPLE_TELEMETRY,
      }).valid
    ).toBe(true);

    expect(validateCopilotPayload({ messages: [] }).valid).toBe(false);
    expect(
      validateCopilotPayload({
        messages: [{ role: "user", content: "Test" }],
        telemetry: { broken: true },
      }).valid
    ).toBe(false);
  });

  it("Enforces strictly Roman-script Hinglish and feminine first-person grammar rules with zero Devanagari in prompt and fallback output", async () => {
    const prompt = buildSystemPrompt();
    expect(prompt).toContain("STRICT PER-TURN RESET");
    expect(prompt).toContain("STRICT FEMININE GENDER RULE (HINDI/HINGLISH)");
    expect(prompt).toContain("NEVER emit any Devanagari characters");
    expect(prompt).toContain("U+0900 to U+097F");

    const req = new Request("http://localhost/api/copilot/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [{ role: "user", content: "Is khet ki report batao" }],
        telemetry: SAMPLE_TELEMETRY,
      }),
    });
    const res = await worker.fetch(req, {}, mockCtx);
    expect(res.status).toBe(200);
    const sse = await res.text();
    expect(sse).toContain("renderDiagnosticReport");
    expect(sse).toContain("[DONE]");
    // Strict zero Devanagari check
    expect(/[\u0900-\u097F]/.test(sse)).toBe(false);
  });

  it("Infers chained navigation + layer + center inspect tool calls in fallback mode", () => {
    const tools = inferFallbackToolCalls(
      "Punjab Ludhiana le chalo, NDTI on karo, aur beech wale khet ka stubble check karo",
      null,
      {
        viewState: "india_overview",
        activeFlightlineId: null,
        bandMode: "rgb",
        basemap: "dark",
        opacity: 0.85,
      }
    );
    expect(tools.map((t) => t.name)).toEqual(["navigateMap", "setMapLayer", "inspectLocation"]);
    expect(tools[0].args).toEqual({ target: "punjab_ludhiana_residue" });
    expect(tools[1].args).toEqual({ band_mode: "ndti" });
    expect(tools[2].args).toEqual({ use_corridor_center: true, active_tab: "mix" });
  });

  it("Generates comprehensive 4-section diagnostic reports and forbids uninitialized stubs in system prompt", () => {
    const prompt = buildSystemPrompt();
    expect(prompt).toContain("REPORT QUALITY & ZERO-UNINITIALIZED MANDATE");
    expect(prompt).toContain('NEVER emit an "Uninitialized" or placeholder report');
    expect(prompt).toContain("30 km scale");

    const enCalls = inferFallbackToolCalls("Can you give me a report for this parcel?", SAMPLE_TELEMETRY);
    const enRep = enCalls.find((c) => c.name === "renderDiagnosticReport");
    expect(enRep).toBeDefined();
    expect(Array.isArray(enRep!.args.sections)).toBe(true);
    expect((enRep!.args.sections as any[]).length).toBeGreaterThanOrEqual(4);
    expect((enRep!.args.recommendations as any[]).length).toBeGreaterThanOrEqual(4);
    expect(String(enRep!.args.executive_summary)).toContain("0.220");

    const hiCalls = inferFallbackToolCalls("Is khet ki report batao", SAMPLE_TELEMETRY);
    const hiRep = hiCalls.find((c) => c.name === "renderDiagnosticReport");
    expect(hiRep).toBeDefined();
    expect((hiRep!.args.sections as any[]).length).toBeGreaterThanOrEqual(4);
    expect(/[\u0900-\u097F]/.test(JSON.stringify(hiRep))).toBe(false);
  });

  it("Infers 3D camera choreography, proactive tab/continuum controls, workspace panel controls, and direct exports in fallback mode", () => {
    const activeCtx = {
      viewState: "corridor_active" as const,
      activeFlightlineId: "vidarbha_wardha_cotton",
      activeFlightlineName: "Vidarbha Wardha Cotton",
      bandMode: "rgb" as const,
      basemap: "dark" as const,
      opacity: 0.85,
      camera: { zoom: 12.2, pitch: 45, bearing: 30 },
      ui: {
        calloutVisible: true,
        calloutTab: "spectrum" as const,
        overlays: { hull: true, continuum: true, refs: false },
        sensorInfoOpen: false,
        leftReportOpen: false,
        hasArchivedReport: true,
        threadExpanded: false,
        audioMuted: false,
      },
    };

    // Enriched context serialization includes camera pose & UI chrome state (without spectral curve pins)
    const serialized = serializeTelemetryContext(SAMPLE_TELEMETRY, activeCtx);
    expect(serialized).toContain("CAMERA POSE: Zoom=12.20, Pitch=45deg, Bearing=30deg");
    expect(serialized).not.toContain("Pin=");
    expect(serialized).toContain("ArchivedReport=yes");

    // Compound 3D camera: pan + km + pitch + bearing
    const camCalls = inferFallbackToolCalls(
      "Pan east 12 km, tilt to 50 degrees, and rotate clockwise 30 degrees",
      SAMPLE_TELEMETRY,
      activeCtx
    );
    expect(camCalls[0]).toEqual({
      name: "navigateMap",
      args: {
        pan_direction: "east",
        pan_distance_km: 12,
        pitch: 50,
        bearing_delta: 30,
      },
    });

    // Reset north + recenter swath
    const resetCalls = inferFallbackToolCalls(
      "Reset north and recenter the swath",
      SAMPLE_TELEMETRY,
      activeCtx
    );
    expect(resetCalls[0]).toEqual({
      name: "navigateMap",
      args: { reset_north: true, recenter_swath: true },
    });

    // Proactive spectrum tab + continuum overlay for 2100nm cellulose without marking points on curve
    const spectrumCalls = inferFallbackToolCalls(
      "Explain the 2100 nm cellulose dip on this spectrum",
      SAMPLE_TELEMETRY,
      activeCtx
    );
    expect(spectrumCalls).toContainEqual({
      name: "inspectLocation",
      args: {
        active_tab: "spectrum",
        overlays: { continuum: true },
      },
    });

    // Proactive tab switch for FCLS sub-pixel fractions
    const fclsCalls = inferFallbackToolCalls(
      "Break down the FCLS sub-pixel fractions and SAM match",
      SAMPLE_TELEMETRY,
      activeCtx
    );
    expect(fclsCalls).toContainEqual({
      name: "inspectLocation",
      args: { active_tab: "mix" },
    });

    // Workspace chrome controls (sensor info, callout hide, report close, mute)
    const wsCalls = inferFallbackToolCalls(
      "Open sensor info, hide callout, close report, and mute audio",
      SAMPLE_TELEMETRY,
      activeCtx
    );
    expect(wsCalls).toContainEqual({
      name: "controlWorkspace",
      args: {
        sensor_info_popover: "open",
        pixel_callout: "close",
        diagnostic_report_panel: "close",
        voice_audio: "mute",
      },
    });
    expect(wsCalls.some((c) => c.name === "renderDiagnosticReport")).toBe(false);

    // Direct exports (.pdf, .md, copy) without triggering stub renderDiagnosticReport
    const pdfCalls = inferFallbackToolCalls(
      "Download the PDF report",
      SAMPLE_TELEMETRY,
      activeCtx
    );
    expect(pdfCalls).toEqual([{ name: "exportDiagnosticReport", args: { format: "pdf" } }]);

    const mdCalls = inferFallbackToolCalls(
      "Download markdown report",
      SAMPLE_TELEMETRY,
      activeCtx
    );
    expect(mdCalls).toEqual([{ name: "exportDiagnosticReport", args: { format: "markdown" } }]);

    const copyCalls = inferFallbackToolCalls(
      "Copy report markdown to clipboard",
      SAMPLE_TELEMETRY,
      activeCtx
    );
    expect(copyCalls).toEqual([
      { name: "exportDiagnosticReport", args: { format: "copy_markdown" } },
    ]);
  });
});
