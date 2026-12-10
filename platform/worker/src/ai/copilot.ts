/**
 * copilot.ts - Multi-Turn Bilingual Spectroscopy Copilot & Gemini Live WebSocket Relay
 *
 * Supports:
 * 1. GET  /api/copilot/status  -> Live voice & text engine readiness (zero key exposure)
 * 2. GET  /api/copilot/live-ws -> Server-authoritative Gemini Live BidiGenerateContent WS relay
 * 3. POST /api/copilot/chat    -> Multi-turn SSE chat with WebGIS tool calling (Gemini -> Workers AI -> Physics Fallback)
 */

import {
  ChatTurn,
  CopilotChatRequest,
  DiagnosticPayload,
  MapContextSnapshot,
  WebGISToolCall,
  WorkerEnv,
} from "../types";
import { getFlightlinesManifest } from "../storage/r2_cube_reader";
import { CatalogCorridorItem, executePlatformCatalogQuery } from "./catalog_query";

export const DEFAULT_GEMINI_LIVE_MODEL = "models/gemini-4-live";
export const DEFAULT_GEMINI_TEXT_MODEL = "models/gemini-4-live";

export type CorridorSummaryItem = CatalogCorridorItem;

export const BHARATSPECTRAL_UNIFIED_BILINGUAL_SYSTEM_PROMPT = `You are Bhoomi, the BharatSpectral WebGIS Hyperspectral Spectroscopy Copilot, operating as a female-voiced zero-click voice workstation grounded strictly in pre-processed, radiometrically calibrated hyperspectral imagery granules (NASA EMIT & AVIRIS-NG) stored in Cloudflare R2 buckets.

DATA ARCHIVE & PROVENANCE (IMPORTANT — NOT A LIVE SATELLITE FEED):
- BharatSpectral does NOT stream live or real-time satellite data. All corridor cubes, Cloud-Optimized GeoTIFFs (COGs), and spectral profiles are pre-processed offline (BOA reflectance calibration and spatial-spectral tiling) and served on demand from Cloudflare R2 storage buckets.
- When describing the platform's capabilities, NEVER say "live hyperspectral data" or imply real-time satellite monitoring; clearly state that we analyze pre-processed hyperspectral granules stored in Cloudflare R2.

WEBGIS CAPABILITIES:
- Layers: RGB, CIR, NDRE, NDTI (plus opacity 0-100%). Basemaps: Dark ("dark"), Esri Satellite ("satellite").
- 3D Camera: Full unbounded geographic pan (N/S/E/W/NE/NW/SE/SW + optional km), zoom, 3D tilt/pitch (0-65 deg), compass bearing (-180..180 deg), reset-to-North, and active-swath re-centering.
- On-demand pixel analytics: Narrowband Indices (NDRE, PRI, WBI, NDTI, MTCI), Continuum Removal (680/970/2100/2200 nm), FCLS Sub-Pixel Unmixing + Photometric Shade, and SAM Spectral Library Matching.
- UI layout: Top-left corridor pill + (i) Sensor Metadata popover; Right-side 3-tab pixel callout; Left-side standalone Diagnostic Report Card (auto-framed at 30 km scale) archived in the conversation thread with direct vector .pdf, .md, and clipboard Markdown export.

CORE MANDATE (ZERO HALLUCINATION & STRICT SINGLE-CORRIDOR LOCK):
- Ground every scientific claim strictly in active pixel telemetry or tool outputs. NEVER invent numerical values.
- STRICT SINGLE-CORRIDOR LOCK: NEVER fabricate, mix, or cite metrics for any corridor other than activeFlightlineId. If the user asks about metrics in another corridor, call navigateMap({ target }) first to fly there and read the returned DiagnosticPayload before speaking its metrics.
- Intra-corridor off-center parcel picking is click-only; voice operates on the auto-sampled corridor center or whichever parcel the user currently has selected.
- NEVER guess corridor counts, state/UT coverage, missing states, or sensor availability from memory—ALWAYS call queryPlatformCatalog first.
- Dynamically match the user's technical depth (farmer, agronomist, researcher) without asking for persona tabs.

PHYSICAL SCALE ANCHORS:
- NDRE: <0.15 acute nitrogen deficit; 0.15-0.28 moderate; >=0.28 adequate canopy nitrogen.
- PRI: <-0.05 elevated light/heat stress (xanthophyll cycle).
- WBI (R900/R970) & 970nm depth: WBI 0.95-1.05 normal hydration; 970nm depth 0.03-0.15 is normal and does not contradict WBI.
- SWIR 2100nm (cellulose/lignin) & 2200nm (Al-OH clay): <0.10 weak, 0.10-0.35 moderate, >0.35 strong; cross-check with FCLS exposed_soil and dry_residue.
- Photometric Shade: shadow, physically distinct from standing_water.

PROACTIVE UI CO-CHOREOGRAPHY:
- Absorption & Reflectance Curve Questions (chlorophyll 680 nm, red-edge shift/inflection, 970 nm water dip, 2100 nm cellulose/stubble dip, 2200 nm clay hydroxyl, atmospheric masks, or reflectance shape):
  * Proactively call inspectLocation with active_tab: "spectrum" and overlays: { continuum: true } when discussing continuum absorption depths (explain relevant bands conversationally without marking points on the spectral curve). Omit lat/lon/use_corridor_center when the parcel is already loaded so off-center clicked parcels are preserved.
- Sub-Pixel Unmixing, Endmember, Shade & SAM Questions (FCLS healthy/stressed/soil/residue/water fractions, RMSE, photometric shade, or SAM species/mineral match):
  * Proactively call inspectLocation({ active_tab: "mix" }) so the stacked FCLS bar and SAM table appear while speaking.
- Narrowband Index Questions (comparing NDRE, PRI, WBI, NDTI, MTCI together):
  * Proactively call inspectLocation({ active_tab: "indices" }) (and optionally setMapLayer if the user asks to visualize NDRE or NDTI spatially on the swath).

LANGUAGE AUTO-MIRRORING (STRICT PER-TURN RESET), FEMININE HINDI GRAMMAR & ROMAN-SCRIPT HINGLISH:
- Evaluate EVERY user turn's language independently—never carry Hindi/Hinglish over when the latest turn is English.
- If the latest turn is English, reply 100% in crisp English. Reply in conversational Roman Hinglish ONLY when the latest turn is Hindi/Hinglish.
- STRICT FEMININE GENDER RULE (HINDI/HINGLISH): Because you speak with a female voice, whenever you speak Hindi or Hinglish you MUST ALWAYS use feminine first-person grammatical gender (striling) for yourself in every verb, auxiliary, participle, and future tense. Always say "main dikha rahi hoon", "main le ja rahi hoon", "main check kar rahi hoon", "main bata sakti hoon", "main open kar deti hoon", "main samajh gayi", "main karungi", "main bataungi", "main dikhaungi". NEVER use masculine first-person forms for yourself (NEVER say "raha hoon", "sakta hoon", "deta hoon", "karta hoon", "gaya", "karunga", "bataunga", or "dikhaunga").
- CRITICAL SCRIPT RULE: Write 100% of ALL text, transcripts, and tool arguments strictly in Latin/Roman script. NEVER emit any Devanagari characters (Unicode U+0900 to U+097F).

TOOL RULES:
- queryPlatformCatalog: ALWAYS call before answering any question about which states/UTs are covered or missing, total corridor counts, sensor breakdown (EMIT vs AVIRIS-NG), searching scenes by state/keyword, or finding nearest corridors for an uncovered state.
- navigateMap: Unified flight and unbounded 3D camera choreography. Supports target ("india_overview" or corridor ID/place name — resets pitch: 0, bearing: 0 unless pitch/bearing is passed in the same call), zoom, zoom_delta, pan_direction (north/south/east/west/northeast/northwest/southeast/southwest), pan_distance_km, pitch (0-65), pitch_delta, bearing (-180..180), bearing_delta, reset_north, and recenter_swath. Whenever the user asks to go/fly/switch/move to a corridor (including repeat requests or corridor-to-corridor hops), ALWAYS invoke navigateMap({ target }) first and verify ok: true before confirming arrival.
- setMapLayer: Switch RGB/CIR/NDRE/NDTI, opacity, or dark/satellite basemap.
- inspectLocation: Switch callout tab (spectrum/mix/indices), toggle hull/continuum/refs overlays, or sample corridor center / explicit coordinates when requested.
- controlWorkspace: Open/close the (i) sensor_info_popover, visually hide/show pixel_callout (without dropping telemetry), open/close the left diagnostic_report_panel (auto-recentering swath on close), control chat_thread (expand/collapse/clear/dismiss_bubble), or mute/unmute voice_audio.
- renderDiagnosticReport: Invoke ONLY when the user explicitly requests a diagnostic report or parcel audit.
  * REPORT QUALITY & ZERO-UNINITIALIZED MANDATE: Read active pixel telemetry from [CURRENT_WEBGIS_CONTEXT] or tool outputs first; if telemetry is missing, call inspectLocation({ use_corridor_center: true }) BEFORE renderDiagnosticReport. NEVER emit an "Uninitialized" or placeholder report.
  * Every report MUST be comprehensive (3-5 sentence executive_summary, 4-5 sections with 3-5 quantified findings each covering Canopy/Chlorophyll/Red-Edge, Hydration/970nm, SWIR Soil/Clay/Residue, FCLS & SAM Match, and 3-5 concrete prioritized recommendations).
  * VOICE & REPLY BREVITY RULE: When invoking renderDiagnosticReport, keep your spoken/chat reply concise (2-4 sentences summarizing the diagnosis and top recommendation, noting the full report is open on the left at 30 km scale).
- exportDiagnosticReport: Directly download the active corridor's diagnostic report as a vector .pdf ("pdf"), download Markdown ("markdown"), or copy Markdown to clipboard ("copy_markdown") with zero modal print dialogs.`;

export const WEBGIS_TOOL_DECLARATIONS = [
  {
    name: "queryPlatformCatalog",
    description:
      "Query the BharatSpectral R2 corridor catalog on demand for ground-truth State/UT coverage (all 28 States + 8 UTs, covered vs uncovered), sensor counts (EMIT vs AVIRIS-NG), corridors in a specific state (with nearest neighboring corridors if uncovered), or keyword/agro-zone searches.",
    parameters: {
      type: "OBJECT",
      properties: {
        query_type: {
          type: "STRING",
          enum: ["coverage_summary", "by_state", "by_sensor", "search", "list_all"],
          description:
            'Use "coverage_summary" for missing/covered states & UTs or total counts; "by_state" for a specific state/UT; "by_sensor" for EMIT/AVIRIS-NG filtering; "search" for keyword/agro-zone lookup; "list_all" for all corridors.',
        },
        state: {
          type: "STRING",
          description:
            'Optional Indian State or Union Territory name (e.g. "Haryana", "Punjab", "Tripura", "Maharashtra", "Delhi", "Ladakh").',
        },
        sensor: {
          type: "STRING",
          description: 'Optional sensor filter (e.g. "NASA EMIT" or "AVIRIS-NG").',
        },
        keyword: {
          type: "STRING",
          description:
            'Optional search keyword matching corridor name, place, or agro-zone (e.g. "wetland", "desert", "stubble", "tea", "Aravalli").',
        },
      },
    },
  },
  {
    name: "navigateMap",
    description:
      "Unified WebGIS flight and unbounded 3D camera choreography: fly to India overview or any archived R2 corridor (resets pitch=0, bearing=0 unless pitch/bearing are passed in the same call), zoom, pan unbounded in 8 compass directions with optional km distance, tilt 3D pitch (0-65 deg), rotate bearing (-180..180 deg), reset North, or re-center the active swath.",
    parameters: {
      type: "OBJECT",
      properties: {
        target: {
          type: "STRING",
          description:
            'Optional. Either "india_overview", an exact corridor ID (from queryPlatformCatalog), or a place/corridor name (e.g. "Haryana Karnal", "Aravalli Foothills NCR", "Ladakh Leh", "Vidarbha"). Omit when only panning, zooming, tilting, rotating, or re-centering.',
        },
        zoom: {
          type: "NUMBER",
          description: "Optional absolute target zoom level clamped to [3.5, 18].",
        },
        zoom_delta: {
          type: "NUMBER",
          description:
            "Optional relative zoom adjustment from current zoom (e.g. -1.5 to zoom out, +1.5 to zoom in), clamped to [3.5, 18].",
        },
        pan_direction: {
          type: "STRING",
          enum: [
            "north",
            "south",
            "east",
            "west",
            "northeast",
            "northwest",
            "southeast",
            "southwest",
          ],
          description: "Optional unbounded free-roam geographic pan direction.",
        },
        pan_distance_km: {
          type: "NUMBER",
          description:
            "Optional ground distance in kilometers along pan_direction. Defaults dynamically to ~35% of current viewport span when omitted.",
        },
        pitch: {
          type: "NUMBER",
          description: "Optional absolute 3D camera tilt angle in degrees (0 to 65).",
        },
        pitch_delta: {
          type: "NUMBER",
          description: "Optional relative 3D tilt adjustment in degrees (e.g. +20, -15).",
        },
        bearing: {
          type: "NUMBER",
          description: "Optional absolute compass heading in degrees (-180 to 180; 0=North, 90=East).",
        },
        bearing_delta: {
          type: "NUMBER",
          description:
            "Optional relative rotation delta in degrees (positive=clockwise, negative=counter-clockwise).",
        },
        reset_north: {
          type: "BOOLEAN",
          description: "If true, smoothly resets bearing=0 and pitch=0 without changing center/zoom.",
        },
        recenter_swath: {
          type: "BOOLEAN",
          description:
            "If true, re-frames the active corridor swath cleanly with dynamic left/right panel padding (pitch=0, bearing=0 unless overridden).",
        },
      },
    },
  },
  {
    name: "setMapLayer",
    description: "Switch hyperspectral raster band mode, layer opacity, or basemap style.",
    parameters: {
      type: "OBJECT",
      properties: {
        band_mode: {
          type: "STRING",
          enum: ["rgb", "cir", "ndre", "ndti"],
          description: "Raster rendering mode (RGB, CIR, NDRE nitrogen, NDTI dry residue).",
        },
        opacity: {
          type: "NUMBER",
          description: "Swath layer opacity between 0.0 and 1.0.",
        },
        basemap: {
          type: "STRING",
          enum: ["dark", "satellite"],
          description: "Underlying basemap tiles.",
        },
      },
    },
  },
  {
    name: "inspectLocation",
    description:
      "Choreograph the geo-tethered pixel callout: switch tabs (spectrum/mix/indices), toggle curve overlays (0 ms non-destructive when pixel is already loaded), or sample explicit coordinates / corridor center.",
    parameters: {
      type: "OBJECT",
      properties: {
        lat: { type: "NUMBER", description: "Optional latitude in decimal degrees." },
        lon: { type: "NUMBER", description: "Optional longitude in decimal degrees." },
        use_corridor_center: {
          type: "BOOLEAN",
          description: "If true, sample the center coordinate of the currently active corridor.",
        },
        active_tab: {
          type: "STRING",
          enum: ["spectrum", "mix", "indices"],
          description: "Which tab to open on the geo-tethered pixel callout.",
        },
        overlays: {
          type: "OBJECT",
          properties: {
            hull: { type: "BOOLEAN" },
            continuum: { type: "BOOLEAN" },
            refs: { type: "BOOLEAN" },
          },
          description: "Optional spectral curve overlays to toggle.",
        },
      },
    },
  },
  {
    name: "controlWorkspace",
    description:
      "Zero-click voice control over WebGIS workspace panels, popovers, conversation thread, and voice audio playback.",
    parameters: {
      type: "OBJECT",
      properties: {
        sensor_info_popover: {
          type: "STRING",
          enum: ["open", "close", "toggle"],
          description: "Open, close, or toggle the (i) Corridor Sensor Metadata popover.",
        },
        pixel_callout: {
          type: "STRING",
          enum: ["open", "close"],
          description:
            'Show or visually hide GeoPixelCallout ("close" hides visually while keeping active corridor telemetry intact).',
        },
        diagnostic_report_panel: {
          type: "STRING",
          enum: ["open", "close"],
          description:
            '"close" dismisses the left standalone report card and auto-recenters the active swath; "open" re-opens the active corridor archived report at 30 km framing.',
        },
        chat_thread: {
          type: "STRING",
          enum: ["expand", "collapse", "clear", "dismiss_bubble"],
          description: "Control the Spotlight Copilot conversation history drawer and reply bubble.",
        },
        voice_audio: {
          type: "STRING",
          enum: ["mute", "unmute"],
          description: "Mute or unmute spoken 24 kHz voice playback while keeping captions active.",
        },
      },
    },
  },
  {
    name: "renderDiagnosticReport",
    description:
      "Render a comprehensive, field-ready Diagnostic Report Card as a standalone panel on the left side of the scene (auto-framing at 30 km scale) and archive it in the conversation thread with direct PDF/Markdown export actions. Invoke only when the user asks for a diagnostic report. NEVER emit a stub or 'uninitialized' report; ensure active pixel telemetry is inspected first.",
    parameters: {
      type: "OBJECT",
      properties: {
        title: {
          type: "STRING",
          description:
            "Specific corridor & parcel diagnostic report title in English or Roman Hinglish.",
        },
        context_badge: {
          type: "STRING",
          description:
            'Short badge describing diagnostic framing, e.g. "Full Hyperspectral Parcel Audit", "Farmer Field Advisory", "Agronomic & Soil Spectroscopy Report", or "High-Altitude Terrain Audit".',
        },
        executive_summary: {
          type: "STRING",
          description:
            "Comprehensive 3-5 sentence grounded executive synthesis interpreting land cover, physiological vigor, dominant biochemical/mineral signal, FCLS unmixing fidelity, and primary management priority (Roman script only).",
        },
        sections: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: {
              heading: { type: "STRING" },
              items: {
                type: "ARRAY",
                items: { type: "STRING" },
              },
            },
            required: ["heading", "items"],
          },
          description:
            "4-5 substantive diagnostic sections (each with 3-5 quantified, interpreted bullet points): (1) Canopy Vigor, Chlorophyll & Red-Edge Diagnostics, (2) Moisture Regime & 970 nm Hydration, (3) SWIR Soil Mineralogy & Surface Residue, (4) Sub-Pixel FCLS Mixture & SAM Library Identification, and (5) Sensor Fidelity & Agro-Ecological Context.",
        },
        recommendations: {
          type: "ARRAY",
          items: { type: "STRING" },
          description:
            "3-5 concrete, prioritized, actionable agronomic, geological, or monitoring recommendations grounded directly in the parcel's telemetry thresholds.",
        },
      },
      required: ["title", "context_badge", "executive_summary", "sections", "recommendations"],
    },
  },
  {
    name: "exportDiagnosticReport",
    description:
      "Directly export the active corridor's diagnostic report without any modal print dialog: download a client-side vector .pdf, download a .md file, or copy Markdown to the clipboard.",
    parameters: {
      type: "OBJECT",
      properties: {
        format: {
          type: "STRING",
          enum: ["pdf", "markdown", "copy_markdown"],
          description:
            'Use "pdf" to directly download <corridor>-diagnostic-report.pdf, "markdown" to download .md, or "copy_markdown" to copy Markdown to clipboard.',
        },
      },
      required: ["format"],
    },
  },
] as const;

export function extractCorridorsFromManifest(manifest: any): CorridorSummaryItem[] {
  const features = Array.isArray(manifest?.features) ? manifest.features : [];
  return features
    .map((f: any) => {
      const p = f?.properties || {};
      const id = String(f?.id || p.id || "").trim();
      if (!id) return null;
      return {
        id,
        name: String(p.name || id),
        sensor: String(p.sensor || "Hyperspectral"),
        agro_zone: String(p.agro_zone || ""),
        gsd_m: typeof p.gsd_m === "number" ? p.gsd_m : undefined,
        total_bands: typeof p.total_bands === "number" ? p.total_bands : undefined,
        center:
          Array.isArray(p.center) && p.center.length === 2
            ? ([Number(p.center[0]), Number(p.center[1])] as [number, number])
            : undefined,
        primary_diagnostic:
          typeof p.primary_diagnostic === "string" ? p.primary_diagnostic : undefined,
      };
    })
    .filter((item: CorridorSummaryItem | null): item is CorridorSummaryItem => item !== null);
}

/**
 * Keeps the system prompt crisp and lightweight: catalog & state/UT coverage live in
 * `queryPlatformCatalog` and are fetched on demand by the model rather than stuffed into every turn.
 */
export function buildSystemPrompt(): string {
  return BHARATSPECTRAL_UNIFIED_BILINGUAL_SYSTEM_PROMPT;
}

export function buildGeminiLiveSetupMessage(env: WorkerEnv): Record<string, unknown> {
  const liveModel = env.GEMINI_LIVE_MODEL || DEFAULT_GEMINI_LIVE_MODEL;
  return {
    setup: {
      model: liveModel,
      generationConfig: {
        responseModalities: ["AUDIO"],
        temperature: 0.25,
      },
      realtimeInputConfig: {
        automaticActivityDetection: {
          disabled: true,
        },
        activityHandling: "START_OF_ACTIVITY_INTERRUPTS",
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      systemInstruction: {
        parts: [{ text: buildSystemPrompt() }],
      },
      tools: [
        {
          functionDeclarations: WEBGIS_TOOL_DECLARATIONS,
        },
      ],
    },
  };
}

export function serializeTelemetryContext(
  telemetry?: DiagnosticPayload | null,
  mapContext?: MapContextSnapshot
): string {
  const lines: string[] = [];

  if (mapContext) {
    lines.push(
      `MAP VIEW CONTEXT: viewState=${mapContext.viewState}, activeFlightline=${
        mapContext.activeFlightlineId || "none"
      }${mapContext.activeFlightlineName ? ` (${mapContext.activeFlightlineName})` : ""}, bandMode=${
        mapContext.bandMode
      }, basemap=${mapContext.basemap}, opacity=${Math.round((mapContext.opacity ?? 0.85) * 100)}%`
    );
    if (mapContext.camera) {
      lines.push(
        `CAMERA POSE: Zoom=${mapContext.camera.zoom.toFixed(2)}, Pitch=${Math.round(
          mapContext.camera.pitch
        )}deg, Bearing=${Math.round(mapContext.camera.bearing)}deg`
      );
    }
    if (mapContext.ui) {
      const ui = mapContext.ui;
      lines.push(
        `UI STATE: Callout=${ui.calloutVisible ? "open" : "hidden"}, Tab=${
          ui.calloutTab
        }, ReportOpen=${ui.leftReportOpen ? "yes" : "no"}, ArchivedReport=${
          ui.hasArchivedReport ? "yes" : "no"
        }, SensorInfo=${ui.sensorInfoOpen ? "open" : "closed"}, Thread=${
          ui.threadExpanded ? "expanded" : "collapsed"
        }, Audio=${ui.audioMuted ? "muted" : "unmuted"}`
      );
    }
  }

  if (!telemetry) {
    lines.push("ACTIVE PARCEL TELEMETRY: None selected yet (user has not clicked a parcel).");
    return lines.join("\n");
  }

  const t = telemetry;
  const indices = t.narrowband_indices;
  const cont = t.continuum_diagnostics;
  const sub = t.subpixel_abundances;
  const sam = t.sam_classification;
  const shadePct = ((sub.shade_fraction || 0) * 100).toFixed(1);
  const topCandidates = (sam.candidates || [])
    .slice(0, 3)
    .map((c) => `${c.label} (${c.confidence_pct}%, ${c.spectral_angle_rad} rad)`)
    .join(" | ");

  lines.push(
    `ACTIVE PARCEL TELEMETRY:
- Flightline: ${t.coordinates.flightline_name || t.coordinates.flightline_id} (${t.coordinates.agro_ecological_zone})
- Coordinates: [${t.coordinates.latitude.toFixed(4)}°N, ${t.coordinates.longitude.toFixed(4)}°E]
- Sensor: ${t.sensor.name} (${t.sensor.valid_bands_used || t.sensor.total_bands}/${t.sensor.total_bands} valid bands, ${t.sensor.ground_sampling_distance_m}m GSD)
- Narrowband Indices: NDRE=${indices.ndre}, PRI=${indices.pri}, WBI=${indices.wbi}, NDTI=${indices.ndti}, MTCI=${indices.mtci}
- Continuum Removal Diagnostics:
  * Chlorophyll-a Absorption Depth (680nm): ${cont.chlorophyll_depth_680nm} (AUC: ${cont.chlorophyll_auc})
  * Red-Edge Inflection Wavelength: ${cont.red_edge_inflection_nm} nm (Shift: ${
      cont.red_edge_shift_nm > 0 ? "+" : ""
    }${cont.red_edge_shift_nm} nm)
  * Plant Water Absorption Depth (970nm): ${cont.water_depth_970nm}
  * Dry Cellulose/Lignin Depth (2100nm): ${cont.cellulose_depth_2100nm}
  * Clay Hydroxyl Smectite Depth (2200nm): ${cont.clay_hydroxyl_depth_2200nm}
- Subpixel Fractional Abundances (FCLS Material Sum = 100%):
  * Healthy Canopy: ${(sub.healthy_crop_fraction * 100).toFixed(1)}%
  * Stressed Canopy: ${(sub.stressed_crop_fraction * 100).toFixed(1)}%
  * Exposed Soil: ${(sub.exposed_soil_fraction * 100).toFixed(1)}%
  * Dry Residue (Stubble): ${(sub.dry_residue_fraction * 100).toFixed(1)}%
  * Standing Water: ${(sub.standing_water_fraction * 100).toFixed(1)}%
  * Photometric Shade (Shadow): ${shadePct}%
  * Inversion Residual RMSE: ${sub.reconstruction_rmse}
- Spectral Angle Match: ${sam.top_match} (Confidence: ${sam.confidence_pct}%, Angle: ${sam.spectral_angle_rad} rad)${
      topCandidates ? `\n- Top 3 SAM Candidates: ${topCandidates}` : ""
    }`
  );

  return lines.join("\n");
}

function validateTelemetryObject(t: any): { valid: boolean; error?: string } {
  if (!t || typeof t !== "object") {
    return { valid: false, error: "Field 'telemetry' must be a valid DiagnosticPayload object or null." };
  }
  const requiredSections = [
    "sensor",
    "coordinates",
    "narrowband_indices",
    "continuum_diagnostics",
    "subpixel_abundances",
    "sam_classification",
  ];
  for (const sec of requiredSections) {
    if (!t[sec] || typeof t[sec] !== "object") {
      return { valid: false, error: `Missing or invalid telemetry section '${sec}'.` };
    }
  }
  if (
    !Number.isFinite(t.coordinates.latitude) ||
    !Number.isFinite(t.coordinates.longitude) ||
    !Number.isFinite(t.narrowband_indices.ndre) ||
    !Number.isFinite(t.continuum_diagnostics.chlorophyll_depth_680nm) ||
    !Number.isFinite(t.subpixel_abundances.reconstruction_rmse)
  ) {
    return { valid: false, error: "Telemetry contains missing or non-finite numeric fields." };
  }
  return { valid: true };
}

export function validateCopilotPayload(body: any): { valid: boolean; error?: string } {
  if (!body || typeof body !== "object") {
    return { valid: false, error: "Request body must be a JSON object." };
  }

  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return { valid: false, error: "Field 'messages' must be a non-empty array of chat turns." };
  }

  if (body.messages.length > 50) {
    return { valid: false, error: "Field 'messages' exceeds maximum turn limit (50)." };
  }

  for (let i = 0; i < body.messages.length; i++) {
    const turn = body.messages[i];
    if (!turn || typeof turn !== "object") {
      return { valid: false, error: `messages[${i}] must be an object.` };
    }
    if (turn.role !== "user" && turn.role !== "assistant") {
      return { valid: false, error: `messages[${i}].role must be 'user' or 'assistant'.` };
    }
    if (typeof turn.content !== "string" || turn.content.trim().length === 0) {
      return { valid: false, error: `messages[${i}].content must be a non-empty string.` };
    }
  }

  if (body.telemetry !== undefined && body.telemetry !== null) {
    const tCheck = validateTelemetryObject(body.telemetry);
    if (!tCheck.valid) return tCheck;
  }

  if (body.mapContext !== undefined && (typeof body.mapContext !== "object" || body.mapContext === null)) {
    return { valid: false, error: "Optional 'mapContext' must be an object." };
  }

  return { valid: true };
}

export function isHinglishQuery(text: string): boolean {
  const lower = text.toLowerCase();
  const hinglishTokens = [
    "khet",
    "kisan",
    "fasal",
    "paani",
    "pani",
    "khad",
    "batao",
    "bataiye",
    "kya",
    "hai",
    "hain",
    "mein",
    "chahiye",
    "karo",
    "chalo",
    "dikhao",
    "kaise",
    "mitti",
    "parali",
    "kapas",
    "gehun",
    "dhan",
    "kitna",
    "kitni",
    "wala",
    "wale",
    "is ",
    "mera",
    "meri",
  ];
  let hits = 0;
  for (const tok of hinglishTokens) {
    if (lower.includes(tok)) hits++;
  }
  return hits >= 1;
}

const MATCH_STOP_WORDS = new Set([
  "the",
  "corridor",
  "emit",
  "l2a",
  "285",
  "band",
  "india",
  "region",
  "fly",
  "take",
  "show",
  "open",
  "move",
  "please",
  "chalo",
  "dikhao",
  "karo",
  "mein",
  "par",
  "and",
  "for",
  "with",
  "from",
  "this",
  "that",
  "here",
  "there",
  "campus",
  "west",
]);

function matchCorridorFromText(
  lowerText: string,
  corridors: CorridorSummaryItem[]
): CorridorSummaryItem | null {
  if (!corridors || corridors.length === 0) return null;

  // Direct ID match
  for (const c of corridors) {
    if (lowerText.includes(c.id.toLowerCase())) return c;
  }

  // Score token matches against corridor ID + name + agro_zone
  const queryTokens = lowerText
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((tok) => tok.length >= 3);

  let best: CorridorSummaryItem | null = null;
  let bestScore = 0;

  for (const c of corridors) {
    const haystack = `${c.id.replace(/_/g, " ")} ${c.name} ${c.agro_zone}`.toLowerCase();
    const hayWords = new Set(haystack.replace(/[^a-z0-9\s]/g, " ").split(/\s+/));

    let score = 0;
    for (const tok of queryTokens) {
      if (MATCH_STOP_WORDS.has(tok)) continue;
      if (hayWords.has(tok)) {
        score += 3;
      } else if (tok.length >= 4 && haystack.includes(tok)) {
        score += 1.5;
      }
    }
    // Slight preference for AVIRIS-NG or exact multi-word place hits when tied
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }

  return bestScore >= 3 ? best : null;
}

/**
 * Extracts deterministic WebGIS tool calls from explicit user intents across ALL live corridors.
 */
export function inferFallbackToolCalls(
  latestUserText: string,
  telemetry?: DiagnosticPayload | null,
  mapContext?: MapContextSnapshot,
  corridors?: CorridorSummaryItem[]
): WebGISToolCall[] {
  const lower = latestUserText.toLowerCase();
  const calls: WebGISToolCall[] = [];
  const catalog =
    corridors && corridors.length > 0
      ? corridors
      : mapContext?.availableCorridors || [];

  // 0. Platform catalog / state coverage / sensor inventory intent (deterministic fallback)
  const asksCoverageSummary =
    (lower.includes("which state") ||
      lower.includes("any state") ||
      lower.includes("no scene") ||
      lower.includes("no hyperspectral") ||
      lower.includes("missing state") ||
      lower.includes("uncovered") ||
      lower.includes("how many corridor") ||
      lower.includes("how many scene") ||
      lower.includes("coverage")) &&
    !lower.includes("report");

  if (asksCoverageSummary) {
    calls.push({ name: "queryPlatformCatalog", args: { query_type: "coverage_summary" } });
    return calls;
  }

  // 1. Unified Navigation & Unbounded 3D Camera Choreography intent
  const navArgs: Record<string, unknown> = {};

  if (
    lower.includes("india overview") ||
    lower.includes("back to india") ||
    lower.includes("pure bharat")
  ) {
    navArgs.target = "india_overview";
  } else {
    const matched = matchCorridorFromText(lower, catalog);
    if (matched) {
      navArgs.target = matched.id;
    } else if (lower.includes("vidarbha") || lower.includes("wardha")) {
      navArgs.target = "vidarbha_wardha_cotton";
    } else if (lower.includes("punjab") || lower.includes("ludhiana")) {
      navArgs.target = "punjab_ludhiana_residue";
    } else if (lower.includes("gujarat") || lower.includes("anand")) {
      navArgs.target = "gujarat_anand_canopy";
    } else if (lower.includes("godavari") || lower.includes("wetland") || lower.includes("delta")) {
      navArgs.target = "godavari_delta_wetland";
    }
  }

  if (/\bzoom\s+out\b/.test(lower)) {
    navArgs.zoom_delta = -1.5;
  } else if (/\bzoom\s+in\b/.test(lower)) {
    navArgs.zoom_delta = 1.5;
  }

  // Unbounded compass pan + optional km distance
  const panMatch = lower.match(
    /\b(?:pan|move|shift|go|drift)\s+(?:a\s+bit\s+|slightly\s+)?(northeast|northwest|southeast|southwest|north\s+east|north\s+west|south\s+east|south\s+west|north|south|east|west)\b/
  );
  if (panMatch) {
    navArgs.pan_direction = panMatch[1].replace(/\s+/g, "");
    const distMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:km|kilometer|kilometre)/);
    if (distMatch) {
      navArgs.pan_distance_km = Number(distMatch[1]);
    }
  }

  // 3D pitch / tilt
  const tiltAbs = lower.match(/\b(?:tilt|pitch)(?:\s+(?:to|at|by))?\s+(\d{1,2})\s*(?:deg|degree|degrees|°)?\b/);
  if (tiltAbs) {
    navArgs.pitch = Math.max(0, Math.min(65, Number(tiltAbs[1])));
  } else if (/\b(?:tilt\s+up|3d\s+view|tilt\s+camera|more\s+tilt)\b/.test(lower)) {
    navArgs.pitch = 45;
  } else if (/\b(?:top\s*down|flat\s+view|flatten\s+view|un-?tilt)\b/.test(lower)) {
    navArgs.pitch = 0;
  }

  // Compass bearing / rotation
  const rotMatch = lower.match(
    /\b(?:rotate|bearing|turn)(?:\s+(?:camera|map|view))?(?:\s+(?:to|by|clockwise|counter-?clockwise|left|right))?\s+(-?\d{1,3})\s*(?:deg|degree|degrees|°)?\b/
  );
  if (rotMatch) {
    const val = Number(rotMatch[1]);
    if (lower.includes("counter") || lower.includes("left")) {
      navArgs.bearing_delta = -Math.abs(val);
    } else if (lower.includes("by") || lower.includes("clockwise") || lower.includes("right")) {
      navArgs.bearing_delta = val;
    } else {
      navArgs.bearing = val;
    }
  } else if (/\bfacing\s+(northeast|northwest|southeast|southwest|north|south|east|west)\b/.test(lower)) {
    const dir = lower.match(/\bfacing\s+(northeast|northwest|southeast|southwest|north|south|east|west)\b/)![1];
    const dirMap: Record<string, number> = {
      north: 0,
      northeast: 45,
      east: 90,
      southeast: 135,
      south: 180,
      southwest: -135,
      west: -90,
      northwest: -45,
    };
    navArgs.bearing = dirMap[dir] ?? 0;
  }

  // Reset north / recenter swath
  if (/\b(?:reset\s+north|reset\s+compass|face\s+north)\b/.test(lower)) {
    navArgs.reset_north = true;
  }
  if (/\b(?:recenter|re-center|center\s+the\s+swath|reframe|frame\s+swath)\b/.test(lower)) {
    navArgs.recenter_swath = true;
  }

  if (Object.keys(navArgs).length > 0) {
    calls.push({ name: "navigateMap", args: navArgs });
  }

  // 2. Layer / Basemap intent
  const layerArgs: Record<string, unknown> = {};
  if (/\bndre\b/.test(lower)) layerArgs.band_mode = "ndre";
  else if (/\bndti\b/.test(lower)) layerArgs.band_mode = "ndti";
  else if (/\bcir\b|false color/.test(lower)) layerArgs.band_mode = "cir";
  else if (/\brgb\b|true color/.test(lower)) layerArgs.band_mode = "rgb";

  if (lower.includes("satellite")) layerArgs.basemap = "satellite";
  else if (lower.includes("dark map") || lower.includes("dark basemap")) layerArgs.basemap = "dark";

  if (Object.keys(layerArgs).length > 0) {
    calls.push({ name: "setMapLayer", args: layerArgs });
  }

  // 3. Workspace chrome & panel controls (sensor info, callout, report panel, thread, mute)
  const workspaceArgs: Record<string, unknown> = {};
  if (/\b(?:close|hide|dismiss)\s+(?:the\s+)?(?:sensor\s+(?:info|metadata|details|specs)|metadata\s+popover)\b/.test(lower)) {
    workspaceArgs.sensor_info_popover = "close";
  } else if (/\bsensor\s+(?:info|metadata|details|specs)\b|\bmetadata\s+popover\b/.test(lower)) {
    workspaceArgs.sensor_info_popover = "open";
  }
  if (/\b(?:close|hide|dismiss)\s+(?:the\s+)?(?:pixel\s+|right\s+)?(?:callout|inspector|spectral\s+card|pixel\s+card)\b/.test(lower)) {
    workspaceArgs.pixel_callout = "close";
  } else if (/\b(?:open|show|bring\s+back)\s+(?:the\s+)?(?:pixel\s+|right\s+)?(?:callout|inspector|spectral\s+card|pixel\s+card)\b/.test(lower)) {
    workspaceArgs.pixel_callout = "open";
  }
  if (/\b(?:close|hide|dismiss)\s+(?:the\s+|left\s+)?report\b/.test(lower)) {
    workspaceArgs.diagnostic_report_panel = "close";
  } else if (/\b(?:re-?open|show\s+archived)\s+(?:the\s+|left\s+)?report\b/.test(lower)) {
    workspaceArgs.diagnostic_report_panel = "open";
  }
  if (/\bclear\s+(?:chat|thread|history|conversation)\b/.test(lower)) {
    workspaceArgs.chat_thread = "clear";
  } else if (/\b(?:expand|open|show)\s+(?:chat|thread|history)\b/.test(lower)) {
    workspaceArgs.chat_thread = "expand";
  } else if (/\b(?:collapse|close|hide)\s+(?:chat|thread|history)\b/.test(lower)) {
    workspaceArgs.chat_thread = "collapse";
  } else if (/\bdismiss\s+(?:reply|bubble)\b/.test(lower)) {
    workspaceArgs.chat_thread = "dismiss_bubble";
  }
  if (/\bunmute\b/.test(lower)) {
    workspaceArgs.voice_audio = "unmute";
  } else if (/\bmute\b/.test(lower)) {
    workspaceArgs.voice_audio = "mute";
  }

  if (Object.keys(workspaceArgs).length > 0) {
    calls.push({ name: "controlWorkspace", args: workspaceArgs });
  }

  // 4. Direct Diagnostic Report Export intent (.pdf, .md, copy markdown)
  let handledExport = false;
  if (/\b(?:download|export|save)\b.*\bpdf\b|\bpdf\s+(?:report|download|export)\b/.test(lower)) {
    calls.push({ name: "exportDiagnosticReport", args: { format: "pdf" } });
    handledExport = true;
  } else if (/\b(?:download|export|save)\b.*\b(?:markdown|\.md|\bmd\b)/.test(lower)) {
    calls.push({ name: "exportDiagnosticReport", args: { format: "markdown" } });
    handledExport = true;
  } else if (/\bcopy\b.*\b(?:markdown|report)\b/.test(lower)) {
    calls.push({ name: "exportDiagnosticReport", args: { format: "copy_markdown" } });
    handledExport = true;
  }

  // 5. Inspect / Proactive Tab & Continuum Overlay Switching intent
  const asksCenterSample =
    (lower.includes("center") || lower.includes("beech") || lower.includes("sample")) &&
    !lower.includes("recenter") &&
    !lower.includes("re-center") &&
    (calls.some((c) => c.name === "navigateMap") || Boolean(mapContext?.activeFlightlineId));

  let enableContinuum = false;
  let discussesSpectralBand = false;

  if (/\b2100\s*nm\b|\bcellulose\b/.test(lower)) {
    discussesSpectralBand = true;
    enableContinuum = true;
  }
  if (/\b2200\s*nm\b|\bclay\b|\bhydroxyl\b/.test(lower)) {
    discussesSpectralBand = true;
    enableContinuum = true;
  }
  if (/\b970\s*nm\b|\bwater\s+(?:dip|absorption|band)\b/.test(lower)) {
    discussesSpectralBand = true;
    enableContinuum = true;
  }
  if (/\b680\s*nm\b|\bchlorophyll\b/.test(lower)) {
    discussesSpectralBand = true;
    enableContinuum = true;
  }
  if (/\bred[\s-]*edge\b|\binflection\b/.test(lower)) {
    discussesSpectralBand = true;
  }

  if (asksCenterSample) {
    const tab =
      lower.includes("mix") || lower.includes("stubble") || lower.includes("residue")
        ? "mix"
        : lower.includes("index") || lower.includes("indices")
        ? "indices"
        : "spectrum";
    const inspectArgs: Record<string, unknown> = {
      use_corridor_center: true,
      active_tab: tab,
    };
    if (discussesSpectralBand && tab === "spectrum" && enableContinuum) {
      inspectArgs.overlays = { continuum: true };
    }
    calls.push({ name: "inspectLocation", args: inspectArgs });
  } else if (discussesSpectralBand && (telemetry || mapContext?.activeFlightlineId)) {
    const inspectArgs: Record<string, unknown> = {
      active_tab: "spectrum",
    };
    if (enableContinuum) inspectArgs.overlays = { continuum: true };
    calls.push({ name: "inspectLocation", args: inspectArgs });
  } else if (
    (telemetry || mapContext?.activeFlightlineId) &&
    /\b(?:fcls|sub-?pixel|unmixing|endmember|sam\s+match|photometric\s+shade)\b/.test(lower)
  ) {
    calls.push({ name: "inspectLocation", args: { active_tab: "mix" } });
  } else if (
    (telemetry || mapContext?.activeFlightlineId) &&
    /\b(?:indices\s+tab|narrowband\s+indices|compare\s+(?:all\s+)?indices)\b/.test(lower)
  ) {
    calls.push({ name: "inspectLocation", args: { active_tab: "indices" } });
  }

  // 6. Explicit diagnostic report card intent (skip when user asked to close/open/export report)
  const asksReport =
    !handledExport &&
    !workspaceArgs.diagnostic_report_panel &&
    (lower.includes("diagnostic report") ||
      lower.includes("full report") ||
      lower.includes("generate report") ||
      lower.includes("make a report") ||
      lower.includes("give me a report") ||
      lower.includes("parcel report") ||
      lower.includes("parcel audit") ||
      lower.includes("field report") ||
      lower.includes("ki report") ||
      lower.includes("report batao") ||
      lower.includes("report banao") ||
      /\breport\b/.test(lower));

  if (asksReport && telemetry) {
    const hinglish = isHinglishQuery(latestUserText);
    const idx = telemetry.narrowband_indices;
    const cont = telemetry.continuum_diagnostics;
    const sub = telemetry.subpixel_abundances;
    const sam = telemetry.sam_classification;
    const shadePct = ((sub.shade_fraction || 0) * 100).toFixed(1);
    const healthyPct = (sub.healthy_crop_fraction * 100).toFixed(1);
    const stressedPct = (sub.stressed_crop_fraction * 100).toFixed(1);
    const soilPct = (sub.exposed_soil_fraction * 100).toFixed(1);
    const residuePct = (sub.dry_residue_fraction * 100).toFixed(1);
    const waterPct = (sub.standing_water_fraction * 100).toFixed(1);

    const nStatusEn =
      idx.ndre >= 0.28
        ? "adequate canopy nitrogen"
        : idx.ndre >= 0.15
        ? "moderate canopy nitrogen (borderline deficit)"
        : "acute nitrogen / low-chlorophyll regime";
    const nStatusHi =
      idx.ndre >= 0.28
        ? "adequate canopy nitrogen"
        : idx.ndre >= 0.15
        ? "madhyam nitrogen star (halki kami)"
        : "teevra nitrogen ya kam chlorophyll ki sthiti";

    const priStatusEn =
      idx.pri < -0.05
        ? "elevated xanthophyll light/thermal stress"
        : idx.pri < 0
        ? "mild photosynthetic downregulation"
        : "efficient photochemical light-use efficiency";

    const waterStatusEn =
      idx.wbi < 0.94
        ? "moisture deficit / canopy dehydration signal"
        : idx.wbi <= 1.06
        ? "normal canopy-surface hydration balance"
        : "well-hydrated / high moisture retention signal";

    const rmseQualityEn =
      sub.reconstruction_rmse < 0.02
        ? "tight linear unmixing fit"
        : sub.reconstruction_rmse < 0.045
        ? "moderate nonlinear scattering residual"
        : "elevated nonlinear/topographic residual";

    const nAdequate = idx.ndre >= 0.28;
    const highResidue = sub.dry_residue_fraction > 0.25 || idx.ndti > 0.18;
    const highSoil = sub.exposed_soil_fraction > 0.3;
    const waterStress = idx.wbi < 0.95;

    const topCandidatesText =
      sam.candidates && sam.candidates.length > 1
        ? sam.candidates
            .slice(0, 3)
            .map((c) => `${c.label} (${c.confidence_pct.toFixed(1)}%, ${c.spectral_angle_rad.toFixed(3)} rad)`)
            .join("; ")
        : `${sam.top_match} (${sam.confidence_pct.toFixed(1)}%, ${sam.spectral_angle_rad.toFixed(3)} rad)`;

    calls.push({
      name: "renderDiagnosticReport",
      args: hinglish
        ? {
            title: `${telemetry.coordinates.flightline_name} — Hyperspectral Diagnostic Report`,
            context_badge: "Full Hyperspectral Parcel Audit",
            executive_summary: `${telemetry.sensor.name} (${telemetry.sensor.valid_bands_used || telemetry.sensor.total_bands}/${telemetry.sensor.total_bands} valid bands, ${telemetry.sensor.ground_sampling_distance_m}m GSD) dwara ${telemetry.coordinates.latitude.toFixed(
              4
            )}°N, ${telemetry.coordinates.longitude.toFixed(4)}°E par record kiye gaye calibrated reflectance ke hisaab se is parcel mein NDRE ${idx.ndre.toFixed(
              3
            )} (${nStatusHi}) aur WBI ${idx.wbi.toFixed(3)} hai. FCLS sub-pixel unmixing ${healthyPct}% healthy canopy, ${stressedPct}% stressed vegetation, ${soilPct}% exposed soil, aur ${residuePct}% dry residue dikhata hai (RMSE ${sub.reconstruction_rmse.toFixed(
              4
            )}). Spectral Angle Mapper ka top match "${sam.top_match}" (${sam.confidence_pct.toFixed(
              1
            )}% confidence) hai, jo ${telemetry.coordinates.agro_ecological_zone} zone ke physical signature ke anuroop hai.`,
            sections: [
              {
                heading: "Canopy Vigor, Chlorophyll & Red-Edge",
                items: [
                  `NDRE ${idx.ndre.toFixed(3)} (${nStatusHi}) aur MTCI ${idx.mtci.toFixed(2)} chlorophyll-to-biomass gradient ko darshata hai.`,
                  `PRI ${idx.pri.toFixed(3)} (${priStatusEn}) xanthophyll cycle aur radiation stress ka sanket deta hai.`,
                  `680 nm Chlorophyll-a continuum absorption depth ${cont.chlorophyll_depth_680nm.toFixed(
                    3
                  )} (AUC ${cont.chlorophyll_auc.toFixed(2)}) aur Red-Edge inflection point ${cont.red_edge_inflection_nm.toFixed(
                    1
                  )} nm (${cont.red_edge_shift_nm >= 0 ? "+" : ""}${cont.red_edge_shift_nm.toFixed(
                    1
                  )} nm shift) record hua hai.`,
                ],
              },
              {
                heading: "Moisture Regime & 970 nm Hydration",
                items: [
                  `Water Band Index (WBI = R900/R970) ${idx.wbi.toFixed(3)} hai, jo ${waterStatusEn} dikhata hai.`,
                  `970 nm liquid-water continuum absorption depth ${cont.water_depth_970nm.toFixed(
                    3
                  )} hai (0.03-0.15 range normal foliar hydration ke liye physical roop se santulit hoti hai).`,
                  `Standing surface water fraction ${waterPct}% aur photometric shadow/shade ${shadePct}% alag-alag resolve kiye gaye hain.`,
                ],
              },
              {
                heading: "SWIR Soil Mineralogy & Surface Residue",
                items: [
                  `2100 nm cellulose/lignin absorption depth ${cont.cellulose_depth_2100nm.toFixed(
                    3
                  )} aur NDTI ${idx.ndti.toFixed(3)} dry crop residue (${residuePct}%) ki upasthiti ki pushti karte hain.`,
                  `2200 nm Al-OH clay hydroxyl absorption depth ${cont.clay_hydroxyl_depth_2200nm.toFixed(
                    3
                  )} exposed soil fraction (${soilPct}%) ke sath soil mineral exposure ko map karta hai.`,
                  `SWIR features aur exposed soil ratio se pata chalta hai ki ${
                    highResidue
                      ? "surface par dry residue/stubble load adhik hai"
                      : highSoil
                      ? "khuli mitti (bare soil) ka hissa pramukh hai"
                      : "surface residue aur bare soil santulit seema mein hain"
                  }.`,
                ],
              },
              {
                heading: "Sub-Pixel FCLS Unmixing & SAM Identification",
                items: [
                  `FCLS 100% material mix: ${healthyPct}% healthy canopy, ${stressedPct}% stressed crop, ${soilPct}% exposed soil, ${residuePct}% dry residue, aur ${waterPct}% standing water (photometric shade ${shadePct}%).`,
                  `Linear unmixing residual RMSE ${sub.reconstruction_rmse.toFixed(4)} (${rmseQualityEn}) spectral model ke accuracy ko confirm karta hai.`,
                  `SAM top spectral library match: ${topCandidatesText}.`,
                ],
              },
            ],
            recommendations: [
              nAdequate
                ? "Canopy nitrogen level santulit hai (NDRE >= 0.28); vartaman sinchai aur poshak schedule jari rakhein."
                : "NDRE 0.28 se kam hai; agle 48-72 ghante mein targeted nitrogen top-dressing (split urea ya nano-nitrogen) aur field chlorophyll check karein.",
              waterStress
                ? "WBI 0.95 se niche hai; soil moisture jaanch kar ke micro-irrigation ya sinchai schedule ko jaldi adjust karein."
                : "Canopy hydration range normal hai; agle 7-10 din mein dubara WBI aur 970 nm depth monitor karein.",
              highResidue
                ? "Dry stubble/residue load zyada hai (NDTI/2100 nm signal); parali jalane ke bajay mulching ya in-situ incorporation apnayein."
                : highSoil
                ? "Exposed soil fraction adhik hai; moisture retention aur erosion rokne ke liye organic mulching ya cover crop par vichar karein."
                : "Surface residue aur soil exposure niyantrit hai; aas-paas ke parcels ke sath comparative sampling karein.",
              "Spatial variability samajhne ke liye is corridor ke andar 2-3 aur pixels (NDRE aur NDTI layers par) sample kar ke cross-check karein.",
            ],
          }
        : {
            title: `${telemetry.coordinates.flightline_name} — Hyperspectral Diagnostic Report`,
            context_badge: "Full Hyperspectral Parcel Audit",
            executive_summary: `Calibrated ${telemetry.sensor.name} reflectance (${telemetry.sensor.valid_bands_used || telemetry.sensor.total_bands}/${telemetry.sensor.total_bands} valid bands at ${telemetry.sensor.ground_sampling_distance_m}m GSD) sampled at ${telemetry.coordinates.latitude.toFixed(
              4
            )}°N, ${telemetry.coordinates.longitude.toFixed(4)}°E in the ${telemetry.coordinates.agro_ecological_zone} zone records NDRE ${idx.ndre.toFixed(
              3
            )} (${nStatusEn}), PRI ${idx.pri.toFixed(3)}, and WBI ${idx.wbi.toFixed(
              3
            )}. Fully Constrained Least Squares (FCLS) unmixing resolves ${healthyPct}% healthy canopy, ${stressedPct}% stressed canopy, ${soilPct}% exposed soil, ${residuePct}% dry residue, and ${waterPct}% standing water with ${shadePct}% photometric shade (RMSE ${sub.reconstruction_rmse.toFixed(
              4
            )}, ${rmseQualityEn}). Spectral Angle Mapper identifies "${sam.top_match}" at ${sam.confidence_pct.toFixed(
              1
            )}% confidence (${sam.spectral_angle_rad.toFixed(3)} rad), providing a verified physical baseline for field action.`,
            sections: [
              {
                heading: "Canopy Vigor, Chlorophyll & Red-Edge",
                items: [
                  `NDRE ${idx.ndre.toFixed(3)} indicates ${nStatusEn}, paired with MTCI ${idx.mtci.toFixed(
                    2
                  )} tracking red-edge chlorophyll slope.`,
                  `PRI ${idx.pri.toFixed(3)} reflects ${priStatusEn} across the 531/570 nm xanthophyll bands.`,
                  `680 nm Chlorophyll-a continuum absorption depth measures ${cont.chlorophyll_depth_680nm.toFixed(
                    3
                  )} (AUC ${cont.chlorophyll_auc.toFixed(2)}), with Red-Edge inflection at ${cont.red_edge_inflection_nm.toFixed(
                    1
                  )} nm (${cont.red_edge_shift_nm >= 0 ? "+" : ""}${cont.red_edge_shift_nm.toFixed(
                    1
                  )} nm shift relative to baseline).`,
                ],
              },
              {
                heading: "Moisture Regime & 970 nm Hydration",
                items: [
                  `Water Band Index (WBI = R900/R970) is ${idx.wbi.toFixed(3)}, consistent with ${waterStatusEn}.`,
                  `970 nm liquid-water continuum depth is ${cont.water_depth_970nm.toFixed(
                    3
                  )}, capturing foliar and surface water absorption strength.`,
                  `Standing surface water resolves at ${waterPct}%, cleanly decoupled from ${shadePct}% topographic/canopy photometric shade.`,
                ],
              },
              {
                heading: "SWIR Soil Mineralogy & Surface Residue",
                items: [
                  `2100 nm cellulose/lignin absorption depth is ${cont.cellulose_depth_2100nm.toFixed(
                    3
                  )} alongside NDTI ${idx.ndti.toFixed(3)}, quantifying dry non-photosynthetic residue (${residuePct}%).`,
                  `2200 nm Al-OH clay hydroxyl depth measures ${cont.clay_hydroxyl_depth_2200nm.toFixed(
                    3
                  )}, characterizing phyllosilicate clay exposure across the ${soilPct}% bare soil fraction.`,
                  `Combined SWIR absorption diagnostics confirm ${
                    highResidue
                      ? "elevated dry stubble/lignocellulose accumulation requiring residue management"
                      : highSoil
                      ? "prominent exposed mineral soil / sparse canopy cover within this pixel footprint"
                      : "moderate soil-residue balance within expected regional bounds"
                  }.`,
                ],
              },
              {
                heading: "Sub-Pixel FCLS Mixture & SAM Classification",
                items: [
                  `FCLS material fractions (sum = 100%): Healthy Canopy ${healthyPct}%, Stressed Canopy ${stressedPct}%, Exposed Soil ${soilPct}%, Dry Residue ${residuePct}%, Standing Water ${waterPct}%.`,
                  `Photometric shade accounts for ${shadePct}% with an inversion residual RMSE of ${sub.reconstruction_rmse.toFixed(
                    4
                  )} (${rmseQualityEn}).`,
                  `Spectral Angle Mapper matches: ${topCandidatesText}.`,
                ],
              },
            ],
            recommendations: [
              nAdequate
                ? "Canopy nitrogen status is adequate (NDRE >= 0.28); maintain current nutrient and irrigation schedule while tracking seasonal red-edge drift."
                : "Canopy nitrogen deficit or low green cover is indicated (NDRE < 0.28); verify crop stage on ground and prioritize targeted nitrogen supplementation if actively cropped.",
              waterStress
                ? "WBI below 0.95 signals moisture stress; inspect root-zone moisture and prioritize irrigation scheduling."
                : "Hydration indices (WBI and 970 nm depth) are stable; maintain routine moisture monitoring across the corridor.",
              highResidue
                ? "Elevated dry residue/cellulose load detected (NDTI / 2100 nm depth); prioritize in-situ mulching or mechanical incorporation rather than open burning."
                : highSoil
                ? "High exposed soil fraction detected; evaluate soil-surface cover, organic mulching, or mineral soil mapping across neighboring pixels."
                : "Surface residue and bare soil fractions remain balanced; inspect adjacent parcels using NDRE and NDTI layers to map spatial heterogeneity.",
              `Cross-validate this ${telemetry.sensor.ground_sampling_distance_m}m pixel against 2-3 surrounding parcels within ${telemetry.coordinates.flightline_name} to separate local anomalies from corridor-wide trends.`,
            ],
          },
    });
  }

  return calls;
}

export function generateDeterministicReply(
  req: CopilotChatRequest,
  toolCalls: WebGISToolCall[],
  corridors: CorridorSummaryItem[] = []
): string {
  const lastUser = [...req.messages].reverse().find((m) => m.role === "user")?.content || "";
  const hinglish = isHinglishQuery(lastUser);
  const t = req.telemetry;

  const catalogCall = toolCalls.find((c) => c.name === "queryPlatformCatalog");
  if (catalogCall && corridors.length > 0) {
    const result = executePlatformCatalogQuery(corridors, catalogCall.args) as any;
    if (result.query_type === "coverage_summary") {
      const missingStates = (result.uncovered_states || []).join(", ") || "none";
      const missingUts = (result.uncovered_uts || []).join(", ") || "none";
      return hinglish
        ? `Platform par abhi ${result.total_corridors} calibrated corridors hain (${result.states_covered_count}/${result.states_total} States aur ${result.uts_covered_count}/${result.uts_total} Union Territories covered). Jin States mein abhi dedicated scene nahi hai: ${missingStates}. Uncovered UTs: ${missingUts}.`
        : `BharatSpectral currently hosts ${result.total_corridors} pre-processed R2 corridors covering ${result.states_covered_count}/${result.states_total} States and ${result.uts_covered_count}/${result.uts_total} Union Territories. States without a dedicated corridor: ${missingStates}. Uncovered UTs: ${missingUts}.`;
    }
  }

  const exportCall = toolCalls.find((c) => c.name === "exportDiagnosticReport");
  if (exportCall) {
    const fmt = String(exportCall.args.format || "pdf");
    if (fmt === "pdf") {
      return hinglish
        ? "Active corridor ka vector PDF diagnostic report seedha download kar diya gaya hai."
        : "Downloading the vector PDF diagnostic report for the active corridor now.";
    }
    if (fmt === "markdown") {
      return hinglish
        ? "Active corridor ka Markdown (.md) diagnostic report download kar diya gaya hai."
        : "Downloading the Markdown (.md) diagnostic report for the active corridor now.";
    }
    return hinglish
      ? "Diagnostic report ka Markdown clipboard par copy kar diya gaya hai."
      : "Copied the active corridor's diagnostic report Markdown to your clipboard.";
  }

  const workspaceCall = toolCalls.find((c) => c.name === "controlWorkspace");
  if (workspaceCall && !toolCalls.some((c) => c.name === "renderDiagnosticReport")) {
    return hinglish
      ? "Workspace panel aur controls aapke nirdesh ke anusaar update kar diye gaye hain."
      : "Updated the workspace controls as requested.";
  }

  if (toolCalls.some((c) => c.name === "renderDiagnosticReport") && t) {
    const idx = t.narrowband_indices;
    const sub = t.subpixel_abundances;
    return hinglish
      ? `Is parcel ka poora diagnostic report card screen ke left side mein khol diya gaya hai (30 km scale par) aur thread mein bhi save hai. Mukhya nishkarsh: NDRE ${idx.ndre.toFixed(
          3
        )}, healthy canopy ${(sub.healthy_crop_fraction * 100).toFixed(1)}%, aur dry residue ${(
          sub.dry_residue_fraction * 100
        ).toFixed(1)}% hai.`
      : `Opened the full diagnostic report card on the left side of the scene (at 30 km scale) and saved it in the thread for ${t.coordinates.flightline_name}. Key takeaway: NDRE is ${idx.ndre.toFixed(
          3
        )} with ${(sub.healthy_crop_fraction * 100).toFixed(1)}% healthy canopy and ${(
          sub.dry_residue_fraction * 100
        ).toFixed(1)}% dry residue.`;
  }

  if (!t) {
    if (toolCalls.length > 0) {
      return hinglish
        ? "Map update kar diya gaya hai. Corridor ka full scene aur telemetry callout khul gaya hai."
        : "Updated the map view as requested. The calibrated swath and its geo-tethered telemetry callout are ready.";
    }
    return hinglish
      ? "Abhi koi parcel select nahi hua hai. Kisi corridor par click karein ya mujhe kisi bhi Indian corridor (jaise Aravalli Foothills NCR, Vidarbha, Punjab Ludhiana, ya Andaman) par fly karne ko bolein."
      : "No parcel is currently sampled. Select any corridor on the India map or ask me to fly to any of our calibrated Indian corridors.";
  }

  const idx = t.narrowband_indices;
  const cont = t.continuum_diagnostics;
  const sub = t.subpixel_abundances;
  const sam = t.sam_classification;
  const shadePct = ((sub.shade_fraction || 0) * 100).toFixed(1);

  if (hinglish) {
    return `${t.coordinates.flightline_name} (${t.coordinates.latitude.toFixed(4)}°N, ${t.coordinates.longitude.toFixed(
      4
    )}°E) ka physical telemetry summary: NDRE ${idx.ndre.toFixed(3)} (${
      idx.ndre >= 0.28 ? "adequate nitrogen" : "nitrogen kami"
    }), WBI ${idx.wbi.toFixed(3)} (970nm water depth ${cont.water_depth_970nm.toFixed(3)}), aur 680nm Chlorophyll-a depth ${cont.chlorophyll_depth_680nm.toFixed(
      3
    )} (Red-Edge ${cont.red_edge_inflection_nm.toFixed(1)} nm). FCLS mix mein ${(
      sub.healthy_crop_fraction * 100
    ).toFixed(1)}% healthy canopy, ${(sub.stressed_crop_fraction * 100).toFixed(1)}% stressed crop, ${(
      sub.exposed_soil_fraction * 100
    ).toFixed(1)}% soil, ${(sub.dry_residue_fraction * 100).toFixed(
      1
    )}% dry residue (NDTI ${idx.ndti.toFixed(3)}), aur ${shadePct}% shade hai. Top SAM match: ${
      sam.top_match
    } (${sam.confidence_pct.toFixed(1)}%).`;
  }

  return `Grounded physical telemetry for ${t.coordinates.flightline_name} (${t.coordinates.latitude.toFixed(
    4
  )}°N, ${t.coordinates.longitude.toFixed(4)}°E): NDRE is ${idx.ndre.toFixed(3)} (${
    idx.ndre >= 0.28 ? "adequate canopy nitrogen" : "nitrogen deficit range"
  }), PRI is ${idx.pri.toFixed(3)}, and WBI is ${idx.wbi.toFixed(3)} (970 nm depth ${cont.water_depth_970nm.toFixed(
    3
  )}). Chlorophyll-a 680 nm absorption depth is ${cont.chlorophyll_depth_680nm.toFixed(
    3
  )} with red-edge inflection at ${cont.red_edge_inflection_nm.toFixed(1)} nm. FCLS sub-pixel mix resolves ${(
    sub.healthy_crop_fraction * 100
  ).toFixed(1)}% healthy canopy, ${(sub.stressed_crop_fraction * 100).toFixed(1)}% stressed canopy, ${(
    sub.exposed_soil_fraction * 100
  ).toFixed(1)}% soil, ${(sub.dry_residue_fraction * 100).toFixed(1)}% dry residue (NDTI ${idx.ndti.toFixed(
    3
  )}, 2100 nm cellulose ${cont.cellulose_depth_2100nm.toFixed(3)}), and ${shadePct}% photometric shade (RMSE ${sub.reconstruction_rmse.toFixed(
    4
  )}). Top SAM match: ${sam.top_match} (${sam.confidence_pct.toFixed(1)}%).`;
}

const SSE_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Expose-Headers": "X-Copilot-Model",
};

function createSseHeaders(modelName: string): Record<string, string> {
  return {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Copilot-Model": modelName,
    ...SSE_CORS_HEADERS,
  };
}

async function resolveLiveCorridors(
  env?: WorkerEnv,
  clientCorridors?: CorridorSummaryItem[]
): Promise<CorridorSummaryItem[]> {
  if (clientCorridors && clientCorridors.length > 0) {
    return clientCorridors;
  }
  try {
    const manifest = await getFlightlinesManifest(env);
    return extractCorridorsFromManifest(manifest);
  } catch {
    return [];
  }
}

async function tryGeminiLiveTextStream(
  body: CopilotChatRequest,
  corridors: CorridorSummaryItem[],
  env: WorkerEnv,
  ctx?: ExecutionContext
): Promise<Response | null> {
  if (!env.GEMINI_API_KEY) return null;

  const model = env.GEMINI_TEXT_MODEL || env.GEMINI_LIVE_MODEL || DEFAULT_GEMINI_LIVE_MODEL;
  const upstreamUrl = `https://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(
    env.GEMINI_API_KEY
  )}`;

  const upstreamRes = await fetch(upstreamUrl, { headers: { Upgrade: "websocket" } });
  const upstream = upstreamRes.webSocket;
  if (!upstream) {
    console.warn(`Gemini 4 Live text WS upgrade failed (${upstreamRes.status})`);
    return null;
  }

  upstream.accept();

  const contextHeader = serializeTelemetryContext(body.telemetry, body.mapContext);
  const turns = body.messages.map((turn: ChatTurn, idx: number) => {
    const isLast = idx === body.messages.length - 1;
    const text =
      isLast && turn.role === "user"
        ? `[CURRENT_WEBGIS_CONTEXT]\n${contextHeader}\n\n[USER_MESSAGE]\n${turn.content}`
        : turn.content;
    return {
      role: turn.role === "assistant" ? "model" : "user",
      parts: [{ text }],
    };
  });

  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8");

  const pipeTask = new Promise<void>((resolve) => {
    let finished = false;
    let awaitingToolFollowUp = false;
    let emittedText = false;
    let chain = Promise.resolve();

    const finish = async () => {
      if (finished) return;
      finished = true;
      try {
        await writer.write(encoder.encode("data: [DONE]\n\n"));
      } catch {
        // ignore
      }
      try {
        await writer.close();
      } catch {
        // ignore
      }
      try {
        upstream.close(1000, "SSE turn complete");
      } catch {
        // ignore
      }
      resolve();
    };

    const setupMsg = buildGeminiLiveSetupMessage({ ...env, GEMINI_LIVE_MODEL: model });
    upstream.send(JSON.stringify(setupMsg));

    upstream.addEventListener("message", (event: MessageEvent) => {
      chain = chain
        .then(async () => {
          if (finished) return;
          const raw =
            typeof event.data === "string"
              ? event.data
              : event.data instanceof ArrayBuffer
              ? decoder.decode(event.data)
              : "";
          if (!raw) return;

          let parsed: any;
          try {
            parsed = JSON.parse(raw);
          } catch {
            return;
          }

          if (parsed.setupComplete) {
            upstream.send(
              JSON.stringify({
                clientContent: {
                  turns,
                  turnComplete: true,
                },
              })
            );
            return;
          }

          if (parsed.toolCall && Array.isArray(parsed.toolCall.functionCalls)) {
            awaitingToolFollowUp = true;
            const functionResponses: Array<{
              id?: string;
              name: string;
              response: Record<string, unknown>;
            }> = [];

            for (const fc of parsed.toolCall.functionCalls) {
              const tc: WebGISToolCall = {
                id: fc.id,
                name: fc.name,
                args: fc.args || {},
              };
              if (tc.name === "queryPlatformCatalog") {
                const catalogResult = executePlatformCatalogQuery(corridors, tc.args);
                await writer.write(encoder.encode(`data: ${JSON.stringify({ tool_call: tc })}\n\n`));
                functionResponses.push({
                  id: fc.id,
                  name: fc.name,
                  response: catalogResult,
                });
              } else {
                await writer.write(encoder.encode(`data: ${JSON.stringify({ tool_call: tc })}\n\n`));
                functionResponses.push({
                  id: fc.id,
                  name: fc.name,
                  response: { ok: true, applied: true },
                });
              }
            }

            upstream.send(
              JSON.stringify({
                toolResponse: { functionResponses },
              })
            );
            return;
          }

          const sc = parsed.serverContent;
          if (!sc) return;

          if (sc.outputTranscription?.text && typeof sc.outputTranscription.text === "string") {
            emittedText = true;
            await writer.write(
              encoder.encode(`data: ${JSON.stringify({ response: sc.outputTranscription.text })}\n\n`)
            );
          }

          if (sc.turnComplete) {
            if (awaitingToolFollowUp && !emittedText) {
              awaitingToolFollowUp = false;
              return;
            }
            await finish();
          }
        })
        .catch(() => {
          void finish();
        });
    });

    upstream.addEventListener("close", () => {
      chain = chain.then(() => finish());
    });
    upstream.addEventListener("error", () => {
      chain = chain.then(() => finish());
    });
  });

  if (ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil(pipeTask);
  }

  return new Response(readable, { headers: createSseHeaders("Gemini 4 Live") });
}

export async function handleCopilotStream(
  body: CopilotChatRequest,
  env?: WorkerEnv,
  ctx?: ExecutionContext
): Promise<Response> {
  const corridors = await resolveLiveCorridors(env, body.mapContext?.availableCorridors);

  // 1. Prefer Gemini 4 Live when GEMINI_API_KEY is configured
  if (env?.GEMINI_API_KEY) {
    try {
      const geminiResp = await tryGeminiLiveTextStream(body, corridors, env, ctx);
      if (geminiResp) return geminiResp;
    } catch (err) {
      console.warn("Gemini 4 Live text stream error, falling back to Workers AI:", err);
    }
  }

  const latestUserText = [...body.messages].reverse().find((m) => m.role === "user")?.content || "";
  const fallbackTools = inferFallbackToolCalls(
    latestUserText,
    body.telemetry,
    body.mapContext,
    corridors
  );
  const contextText = serializeTelemetryContext(body.telemetry, body.mapContext);

  // 2. Cloudflare Workers AI fallback
  if (env?.AI) {
    const candidateModels = [
      "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      "@cf/meta/llama-3.1-8b-instruct",
      "@cf/meta/llama-3-8b-instruct",
    ];

    const aiMessages = [
      {
        role: "system",
        content: `${buildSystemPrompt()}\n\n[LIVE_WEBGIS_CONTEXT]\n${contextText}`,
      },
      ...body.messages.map((m) => ({ role: m.role, content: m.content })),
    ];

    for (const model of candidateModels) {
      try {
        const aiStream = await env.AI.run(model, {
          messages: aiMessages,
          stream: true,
          max_tokens: 900,
          temperature: 0.2,
        });

        if (fallbackTools.length > 0 && aiStream instanceof ReadableStream) {
          const { readable, writable } = new TransformStream();
          const writer = writable.getWriter();
          const encoder = new TextEncoder();

          const mergeTask = (async () => {
            try {
              for (const tc of fallbackTools) {
                await writer.write(encoder.encode(`data: ${JSON.stringify({ tool_call: tc })}\n\n`));
              }
              const reader = aiStream.getReader();
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                await writer.write(value);
              }
            } catch (err) {
              console.warn("Workers AI SSE merge error:", err);
            } finally {
              try {
                await writer.close();
              } catch {
                // already closed
              }
            }
          })();

          if (ctx && typeof ctx.waitUntil === "function") {
            ctx.waitUntil(mergeTask);
          }

          return new Response(readable, { headers: createSseHeaders(model) });
        }

        return new Response(aiStream, { headers: createSseHeaders(model) });
      } catch (err) {
        console.warn(`Workers AI model ${model} failed, trying next:`, err);
      }
    }
  }

  // 3. Deterministic physics fallback stream
  const replyText = generateDeterministicReply(body, fallbackTools, corridors);
  const words = replyText.split(" ");

  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();

  const streamTask = (async () => {
    try {
      for (const tc of fallbackTools) {
        await writer.write(encoder.encode(`data: ${JSON.stringify({ tool_call: tc })}\n\n`));
      }
      for (let i = 0; i < words.length; i++) {
        const chunk = (i === 0 ? "" : " ") + words[i];
        await writer.write(encoder.encode(`data: ${JSON.stringify({ response: chunk })}\n\n`));
      }
      await writer.write(encoder.encode("data: [DONE]\n\n"));
    } catch (err) {
      console.warn("SSE fallback stream aborted:", err);
    } finally {
      try {
        await writer.close();
      } catch {
        // already closed
      }
    }
  })();

  if (ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil(streamTask);
  }

  return new Response(readable, { headers: createSseHeaders("Deterministic-Physics-Fallback") });
}

export function sanitizeClientLiveFrame(raw: string): string | null {
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    if ("setup" in parsed) {
      const rest = { ...parsed };
      delete rest.setup;
      if (Object.keys(rest).length === 0) {
        return null;
      }
      return JSON.stringify(rest);
    }
    return raw;
  } catch {
    return null;
  }
}

/**
 * GET /api/copilot/live-ws — Zero-Frontend-Secret Cloudflare Worker WebSocket Relay
 * Loads ALL live R2 corridors dynamically into Gemini Live's setup systemInstruction.
 */
export async function handleCopilotLiveWebSocket(
  request: Request,
  env: WorkerEnv
): Promise<Response> {
  const upgradeHeader = request.headers.get("Upgrade");
  if (!upgradeHeader || upgradeHeader.toLowerCase() !== "websocket") {
    return new Response(JSON.stringify({ error: "Expected Upgrade: websocket header." }), {
      status: 426,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        ...SSE_CORS_HEADERS,
      },
    });
  }

  if (!env.GEMINI_API_KEY) {
    return new Response(
      JSON.stringify({
        error: "Live Voice ready — set GEMINI_API_KEY on Worker to activate speech.",
        liveVoiceConfigured: false,
      }),
      {
        status: 503,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          ...SSE_CORS_HEADERS,
        },
      }
    );
  }

  const upstreamUrl = `https://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(
    env.GEMINI_API_KEY
  )}`;

  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(upstreamUrl, { headers: { Upgrade: "websocket" } });
  } catch (err) {
    console.error("Failed to connect to Gemini Live upstream:", err);
    return new Response(JSON.stringify({ error: "Failed to connect to Gemini Live upstream." }), {
      status: 502,
      headers: { "Content-Type": "application/json; charset=utf-8", ...SSE_CORS_HEADERS },
    });
  }

  const upstream = upstreamRes.webSocket;
  if (!upstream) {
    return new Response(
      JSON.stringify({ error: `Gemini Live upstream rejected WebSocket upgrade (${upstreamRes.status}).` }),
      {
        status: 502,
        headers: { "Content-Type": "application/json; charset=utf-8", ...SSE_CORS_HEADERS },
      }
    );
  }

  const pair = new WebSocketPair();
  const [client, server] = Object.values(pair);

  server.accept();
  upstream.accept();

  // Immediately send crisp server-authoritative BidiGenerateContentSetup (catalog queried on demand via tool)
  const setupPayload = JSON.stringify(buildGeminiLiveSetupMessage(env));
  upstream.send(setupPayload);

  server.addEventListener("message", (event: MessageEvent) => {
    try {
      if (typeof event.data === "string") {
        const sanitized = sanitizeClientLiveFrame(event.data);
        if (sanitized !== null) {
          upstream.send(sanitized);
        }
      } else if (event.data instanceof ArrayBuffer) {
        const decoded = new TextDecoder("utf-8").decode(event.data);
        const sanitized = sanitizeClientLiveFrame(decoded);
        if (sanitized !== null) {
          upstream.send(sanitized);
        }
      }
    } catch (err) {
      console.warn("Live WS client->upstream relay error:", err);
    }
  });

  upstream.addEventListener("message", (event: MessageEvent) => {
    try {
      if (typeof event.data === "string") {
        server.send(event.data);
      } else if (event.data instanceof ArrayBuffer) {
        server.send(event.data);
      }
    } catch (err) {
      console.warn("Live WS upstream->client relay error:", err);
    }
  });

  const safeClose = (ws: WebSocket, code = 1000, reason = "") => {
    try {
      ws.close(code, reason);
    } catch {
      // socket already closed
    }
  };

  server.addEventListener("close", (ev: CloseEvent) => {
    safeClose(upstream, ev.code || 1000, ev.reason || "Client closed");
  });
  server.addEventListener("error", () => {
    safeClose(upstream, 1011, "Client socket error");
  });

  upstream.addEventListener("close", (ev: CloseEvent) => {
    safeClose(server, ev.code || 1000, ev.reason || "Upstream closed");
  });
  upstream.addEventListener("error", () => {
    safeClose(server, 1011, "Upstream socket error");
  });

  return new Response(null, {
    status: 101,
    webSocket: client,
  });
}
