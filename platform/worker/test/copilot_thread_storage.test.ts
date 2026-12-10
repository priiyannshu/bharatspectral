import { describe, it, expect } from "vitest";
import {
  COPILOT_THREAD_STORAGE_KEY,
  StorageLike,
  clearPersistedCopilotThread,
  formatPriorHistoryForLiveSession,
  loadPersistedCopilotThread,
  savePersistedCopilotThread,
} from "../../frontend/src/lib/copilot_thread_storage";
import { buildDiagnosticReportPdfBytes } from "../../frontend/src/lib/pdf_export";
import type { ChatMessage, DiagnosticReportData } from "../../frontend/src/types/copilot";

function createMemoryStorage(quotaChars = Infinity): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      if (value.length > quotaChars) {
        throw new Error("QuotaExceededError");
      }
      map.set(key, value);
    },
    removeItem(key: string) {
      map.delete(key);
    },
  };
}

const SAMPLE_REPORT: DiagnosticReportData = {
  id: "rep-reload-1",
  title: "Vidarbha Wardha Cotton — Hyperspectral Diagnostic Report",
  context_badge: "Full Hyperspectral Parcel Audit",
  executive_summary:
    "Calibrated AVIRIS-NG reflectance at 20.7512°N, 78.6014°E resolves NDRE 0.220, PRI -0.030, and FCLS 52.0% healthy cotton canopy.",
  sections: [
    {
      heading: "Canopy Vigor & Chlorophyll",
      items: ["NDRE 0.220 indicates moderate nitrogen availability."],
    },
  ],
  recommendations: ["Apply split nitrogen top-dressing in low-NDRE sub-parcels."],
  telemetrySnapshot: {
    sensor: {
      name: "AVIRIS-NG India",
      platform: "Airborne",
      total_bands: 425,
      valid_bands_used: 360,
      wavelength_range_nm: [380, 2510],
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
      wavelengths: Array.from({ length: 425 }, (_, i) => 380 + i * 5),
      reflectance: Array.from({ length: 425 }, () => 0.18),
      hull_reflectance: Array.from({ length: 425 }, () => 0.24),
      continuum_removed: Array.from({ length: 425 }, () => 0.75),
      masked_windows: [[1350, 1450]],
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
  },
  generatedAt: Date.UTC(2026, 11, 9, 8, 0, 0),
};

describe("Copilot Thread Persistence Across Reloads", () => {
  it("Saves and restores messages, tool badges, and diagnostic reports across reloads", () => {
    const storage = createMemoryStorage();
    const thread: ChatMessage[] = [
      {
        id: "m1",
        role: "user",
        content: "Vidarbha cotton parcel ki report banao",
        modality: "voice",
        timestamp: 1000,
      },
      {
        id: "m2",
        role: "assistant",
        content: "Main Vidarbha Wardha Cotton ki diagnostic report open kar rahi hoon.",
        modality: "voice",
        toolBadges: ["Fly → Vidarbha Wardha Cotton", "Diagnostic Report"],
        report: SAMPLE_REPORT,
        isStreaming: true, // simulates reload mid-turn
        timestamp: 2000,
      },
      {
        id: "m3-empty-placeholder",
        role: "assistant",
        content: "",
        modality: "text",
        isStreaming: true,
        timestamp: 3000,
      },
    ];

    expect(savePersistedCopilotThread(thread, storage)).toBe(true);

    // Simulate reload: fresh load from storage
    const restored = loadPersistedCopilotThread(storage);
    expect(restored).toHaveLength(2);
    expect(restored[0]).toEqual({
      id: "m1",
      role: "user",
      content: "Vidarbha cotton parcel ki report banao",
      modality: "voice",
      isStreaming: false,
      timestamp: 1000,
    });
    expect(restored[1].id).toBe("m2");
    expect(restored[1].isStreaming).toBe(false);
    expect(restored[1].toolBadges).toEqual([
      "Fly → Vidarbha Wardha Cotton",
      "Diagnostic Report",
    ]);
    expect(restored[1].report?.title).toBe(SAMPLE_REPORT.title);
    expect(restored[1].report?.telemetrySnapshot?.narrowband_indices.ndre).toBe(0.22);
    // Spectral curve arrays are compacted in storage, while PDF export remains intact
    expect(restored[1].report?.telemetrySnapshot?.spectral_curve.wavelengths).toEqual([]);
    const pdfBytes = buildDiagnosticReportPdfBytes(restored[1].report!);
    expect(new TextDecoder("latin1").decode(pdfBytes).startsWith("%PDF-1.4\n")).toBe(true);
  });

  it("Does NOT clear persisted storage when savePersistedCopilotThread is called with empty array; only explicit clear removes it", () => {
    const storage = createMemoryStorage();
    const thread: ChatMessage[] = [
      { id: "u1", role: "user", content: "Hello", modality: "text", timestamp: 100 },
      { id: "a1", role: "assistant", content: "Namaste!", modality: "text", timestamp: 200 },
    ];
    savePersistedCopilotThread(thread, storage);
    expect(storage.getItem(COPILOT_THREAD_STORAGE_KEY)).not.toBeNull();

    // Empty save must not wipe persisted history (e.g., StrictMode / initial empty state)
    expect(savePersistedCopilotThread([], storage)).toBe(false);
    expect(loadPersistedCopilotThread(storage)).toHaveLength(2);

    // Explicit manual clear removes the persisted thread
    clearPersistedCopilotThread(storage);
    expect(storage.getItem(COPILOT_THREAD_STORAGE_KEY)).toBeNull();
    expect(loadPersistedCopilotThread(storage)).toEqual([]);
  });

  it("Safely handles corrupted JSON, missing storage, and quota limits", () => {
    const badStorage = createMemoryStorage();
    badStorage.setItem(COPILOT_THREAD_STORAGE_KEY, "{not valid json");
    expect(loadPersistedCopilotThread(badStorage)).toEqual([]);
    expect(loadPersistedCopilotThread(null)).toEqual([]);

    // Tight quota forces progressive trimming of oldest turns while preserving newest
    const tightStorage = createMemoryStorage(420);
    const longThread: ChatMessage[] = [
      { id: "1", role: "user", content: "Old question " + "x".repeat(150), timestamp: 1 },
      { id: "2", role: "assistant", content: "Old answer " + "y".repeat(150), timestamp: 2 },
      { id: "3", role: "user", content: "Recent question", timestamp: 3 },
      { id: "4", role: "assistant", content: "Recent answer", timestamp: 4 },
    ];
    expect(savePersistedCopilotThread(longThread, tightStorage)).toBe(true);
    const loaded = loadPersistedCopilotThread(tightStorage);
    expect(loaded.length).toBeGreaterThanOrEqual(2);
    expect(loaded[loaded.length - 1].id).toBe("4");
  });

  it("Formats prior turns cleanly in Roman script for fresh Gemini Live WebSocket continuity", () => {
    expect(formatPriorHistoryForLiveSession([])).toBe("");

    const formatted = formatPriorHistoryForLiveSession([
      {
        id: "1",
        role: "user",
        content: "खेत की रिपोर्ट दिखाओ",
        modality: "voice",
        timestamp: 1,
      },
      {
        id: "2",
        role: "assistant",
        content: "Main report open kar rahi hoon.",
        toolBadges: ["Diagnostic Report"],
        report: SAMPLE_REPORT,
        timestamp: 2,
      },
    ]);

    expect(formatted).toContain("[PRIOR_CONVERSATION_HISTORY");
    expect(formatted).toContain("User: khet ki report dikhao");
    expect(formatted).toContain("[Diagnostic Report: Vidarbha Wardha Cotton");
    expect(/[\u0900-\u097F]/.test(formatted)).toBe(false);
  });
});
