/**
 * copilot.ts - Remote Sensing Specialist Edge Diagnostic Copilot
 * Streams zero-hallucination, physically-grounded advisory via Server-Sent Events (SSE).
 */

import { DiagnosticPayload, WorkerEnv } from "../types";

export interface CopilotPromptConfig {
  role: "farmer" | "agronomist" | "admin";
  telemetry: DiagnosticPayload;
  query?: string;
}

/**
 * Builds the strict physical context prompt ensuring zero hallucination.
 */
export function buildSystemPrompt(role: string): string {
  return `You are the BharatSpectral Remote Sensing Specialist, an authoritative edge-computing spectroscopy analyst.
Your mandate is strictly zero-hallucination physical diagnostic advisory tailored to the ${role.toUpperCase()} perspective.
DO NOT use marketing fluff, promotional AI slogans, or generic filler.
Cite the exact numerical telemetry values (NDRE, PRI, WBI, NDTI, MTCI, absorption depths, FCLS abundances, photometric shade, SAM matches) provided in the context.
Physical scale anchors:
- NDRE: <0.15 acute N deficit; 0.15-0.28 moderate; >=0.28 adequate canopy nitrogen.
- WBI (R900/R970) & 970nm depth: WBI ~0.95-1.05 indicates normal canopy hydration; a 970nm continuum depth of 0.03-0.15 is physically normal (liquid water absorption at 970nm is inherently subtle compared to chlorophyll at 680nm) and does NOT contradict WBI ~0.98-1.05.
- SWIR 2100nm (cellulose/lignin) & 2200nm (Al-OH clay): continuum depths <0.10 are weak, 0.10-0.35 moderate, >0.35 strong; cross-check against FCLS exposed_soil and dry_residue fractions.
- Photometric Shade: unresolved canopy/topographic shadow, distinct from standing_water.
Keep the response crisp and complete within 3-4 concise bullet sections (~250-350 words total) so every bullet ends cleanly.`;
}

export function buildUserPrompt(config: CopilotPromptConfig): string {
  const t = config.telemetry;
  const indices = t.narrowband_indices;
  const cont = t.continuum_diagnostics;
  const sub = t.subpixel_abundances;
  const sam = t.sam_classification;
  const shadePct = ((sub.shade_fraction || 0) * 100).toFixed(1);
  const topCandidates = (sam.candidates || [])
    .slice(0, 3)
    .map((c) => `${c.label} (${c.confidence_pct}%, ${c.spectral_angle_rad} rad)`)
    .join(" | ");

  return `Agro-Ecological Zone: ${t.coordinates.agro_ecological_zone}
Coordinates: [${t.coordinates.latitude.toFixed(4)}°N, ${t.coordinates.longitude.toFixed(4)}°E]
Sensor: ${t.sensor.name} (${t.sensor.valid_bands_used || t.sensor.total_bands}/${t.sensor.total_bands} valid bands, ${t.sensor.ground_sampling_distance_m}m GSD)

TELEMETRY MEASUREMENTS:
- Narrowband Indices:
  * NDRE (Canopy Nitrogen): ${indices.ndre}
  * PRI (Photosynthetic Light-Use Efficiency): ${indices.pri}
  * WBI (Liquid Water Band): ${indices.wbi}
  * NDTI (Tillage/Residue Index): ${indices.ndti}
  * MTCI (Chlorophyll Proxy): ${indices.mtci}
- Continuum Removal Diagnostics:
  * Chlorophyll-a Absorption Depth (680nm): ${cont.chlorophyll_depth_680nm} (AUC: ${cont.chlorophyll_auc})
  * Red-Edge Inflection Wavelength: ${cont.red_edge_inflection_nm} nm (Shift: ${cont.red_edge_shift_nm > 0 ? "+" : ""}${cont.red_edge_shift_nm} nm)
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
- Spectral Angle Match: ${sam.top_match} (Confidence: ${sam.confidence_pct}%, Angle: ${sam.spectral_angle_rad} rad)${topCandidates ? `\n- Top 3 SAM Candidates: ${topCandidates}` : ""}

ROLE PERSPECTIVE: ${config.role.toUpperCase()}
USER QUERY: ${config.query || "Perform complete biochemical and physical parcel diagnosis."}`;
}

/**
 * Deterministic fallback generator for offline testing or environments without Workers AI binding.
 */
export function generateDeterministicAdvisory(config: CopilotPromptConfig): string {
  const t = config.telemetry;
  const idx = t.narrowband_indices;
  const c = t.continuum_diagnostics;
  const s = t.subpixel_abundances;
  const sam = t.sam_classification;
  const role = config.role;

  let advice = "";

  const shadePct = ((s.shade_fraction || 0) * 100).toFixed(1);
  const shadeNote = (s.shade_fraction || 0) >= 0.05 ? ` (Photometric shade: **${shadePct}%**)` : "";

  if (role === "farmer") {
    const nStatus = idx.ndre >= 0.28 ? "Adequate canopy nitrogen" : "Moderate to acute nitrogen deficiency";
    const waterStatus = idx.wbi >= 0.88 ? "Sufficient cellular hydration" : "Elevated moisture stress detected";
    const residueNotice = s.dry_residue_fraction > 0.25 
      ? `High surface crop residue (${(s.dry_residue_fraction * 100).toFixed(1)}%). High combustible stubble load; mulching/incorporation recommended over burning.`
      : "Low combustible residue fraction.";

    advice = `### 🌾 Farmer Operational Advisory
- **Crop Health & Nitrogen:** ${nStatus}. NDRE is measured at **${idx.ndre}**, with Chlorophyll-a absorption depth at **${c.chlorophyll_depth_680nm}**.
- **Hydration & Irrigation:** ${waterStatus} (WBI: **${idx.wbi}**, 970nm absorption: **${c.water_depth_970nm}**).
- **Sub-Pixel Parcel Composition:** Ground contains **${(s.healthy_crop_fraction * 100).toFixed(1)}%** healthy canopy and **${(s.stressed_crop_fraction * 100).toFixed(1)}%** stressed vegetation${shadeNote}.
- **Stubble & Residue:** ${residueNotice}
- **Actionable Step:** ${idx.ndre < 0.25 ? "Schedule top-dressing with urea/nano-nitrogen within 48-72 hours." : "Maintain scheduled irrigation rotation; no immediate emergency nitrogen application required."}`;

  } else if (role === "agronomist") {
    const redEdgeShift = c.red_edge_shift_nm < -4.0 
      ? `Prominent blue-shift (${c.red_edge_shift_nm} nm) indicating photosynthetic apparatus degradation.`
      : `Stable red-edge position at ${c.red_edge_inflection_nm} nm.`;
    const soilClay = c.clay_hydroxyl_depth_2200nm > 0.12 
      ? `Diagnostic Al-OH smectite absorption depth is high (${c.clay_hydroxyl_depth_2200nm}), reflecting heavy clay/Vertisol matrix with high cation-exchange capacity.`
      : `Clay hydroxyl absorption is muted (${c.clay_hydroxyl_depth_2200nm}).`;

    advice = `### 🔬 Agronomic & Biochemical Evaluation
- **Photochemical Efficiency:** PRI is **${idx.pri}**. Reflects xanthophyll cycle epoxidation state under ambient solar irradiance.
- **Red-Edge Dynamic:** Inflection wavelength localized at **${c.red_edge_inflection_nm} nm** (Baseline shift: **${c.red_edge_shift_nm > 0 ? "+" : ""}${c.red_edge_shift_nm} nm**). ${redEdgeShift}
- **Chlorophyll Absorption Well:** 680nm band depth is **${c.chlorophyll_depth_680nm}** with total integration AUC of **${c.chlorophyll_auc}**.
- **Soil Spectroscopy:** ${soilClay}
- **Endmember Inversion Quality:** FCLS solved with residual RMSE of **${s.reconstruction_rmse}**${shadeNote}. Top SAM library alignment: *${sam.top_match}* at **${sam.confidence_pct}%** confidence (${sam.spectral_angle_rad} rad).`;

  } else {
    // Admin / Policy
    const fireRisk = (s.dry_residue_fraction > 0.35 || idx.ndti > 0.18) ? "HIGH" : "LOW";
    advice = `### 🏛️ District Administration & Agro-Policy Audit
- **Stubble Fire Hazard Index:** **${fireRisk}** (Combustible dry residue fraction: **${(s.dry_residue_fraction * 100).toFixed(1)}%**, NDTI: **${idx.ndti}**).
- **Canopy Biomass Density:** Total photosynthetic cover is **${((s.healthy_crop_fraction + s.stressed_crop_fraction) * 100).toFixed(1)}%** across parcel footprint${shadeNote}.
- **Sodic & Soil Vulnerability:** Exposed soil fraction is **${(s.exposed_soil_fraction * 100).toFixed(1)}%** with clay hydroxyl absorption depth of **${c.clay_hydroxyl_depth_2200nm}**.
- **Policy Recommendation:** ${fireRisk === "HIGH" ? "Dispatch village-level agricultural surveillance squad to monitor in-situ stubble management machinery deployment." : "Standard seasonal monitoring protocol active."}`;
  }

  return advice;
}

const ALLOWED_ROLES = new Set(["farmer", "agronomist", "admin"]);

export function validateCopilotPayload(body: any): { valid: boolean; error?: string } {
  if (!body || typeof body !== "object") {
    return { valid: false, error: "Request body must be a JSON object." };
  }
  if (typeof body.role !== "string" || !ALLOWED_ROLES.has(body.role)) {
    return { valid: false, error: "Field 'role' must be one of: farmer, agronomist, admin." };
  }
  const t = body.telemetry;
  if (!t || typeof t !== "object") {
    return { valid: false, error: "Field 'telemetry' must be a valid DiagnosticPayload object." };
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
  if (body.query !== undefined && typeof body.query !== "string") {
    return { valid: false, error: "Optional 'query' field must be a string." };
  }
  return { valid: true };
}

const SSE_CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Expose-Headers": "X-Copilot-Model",
};

/**
 * Handles SSE streaming copilot chat response.
 */
export async function handleCopilotStream(
  config: CopilotPromptConfig,
  env?: WorkerEnv,
  ctx?: ExecutionContext
): Promise<Response> {
  // Try available high-speed Llama models on Cloudflare Workers AI
  if (env?.AI) {
    const candidateModels: (keyof AiModels)[] = [
      "@cf/meta/llama-3.3-70b-instruct-fp8-fast" as any,
      "@cf/meta/llama-3.1-8b-instruct" as any,
      "@cf/meta/llama-3-8b-instruct" as any,
    ];

    const messages = [
      { role: "system", content: buildSystemPrompt(config.role) },
      { role: "user", content: buildUserPrompt(config) },
    ];

    for (const model of candidateModels) {
      try {
        const aiStream = await env.AI.run(model, {
          messages,
          stream: true,
          max_tokens: 1024,
          temperature: 0.2, // Low temperature for factual precision
        });

        return new Response(aiStream, {
          headers: {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Copilot-Model": String(model),
            ...SSE_CORS_HEADERS,
          },
        });
      } catch (err) {
        console.warn(`Workers AI model ${model} failed, trying next:`, err);
      }
    }
  }

  // Fallback: Deterministic streaming generator via TransformStream
  const text = generateDeterministicAdvisory(config);
  const words = text.split(" ");

  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();

  const streamTask = (async () => {
    try {
      for (let i = 0; i < words.length; i++) {
        const chunk = (i === 0 ? "" : " ") + words[i];
        const sseMsg = `data: ${JSON.stringify({ response: chunk })}\n\n`;
        await writer.write(encoder.encode(sseMsg));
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

  return new Response(readable, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
      "Connection": "keep-alive",
      "X-Copilot-Model": "Deterministic-Physics-Fallback",
      ...SSE_CORS_HEADERS,
    },
  });
}
