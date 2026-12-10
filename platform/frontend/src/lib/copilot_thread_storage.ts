/**
 * copilot_thread_storage.ts - Persistent LocalStorage Thread Store & Live Context Seeder
 *
 * Ensures BharatSpectral Copilot conversation threads (messages, tool badges,
 * and archived diagnostic reports) survive browser reloads and only clear when
 * the user explicitly clears the thread.
 */

import { ChatMessage, DiagnosticReportData } from "../types/copilot";
import { DiagnosticPayload } from "../types/spectroscopy";
import { ensureRomanScript } from "./hinglish_transliterate";

export const COPILOT_THREAD_STORAGE_KEY = "bharatspectral.copilot.thread.v1";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface PersistedThreadEnvelope {
  version: 1;
  updatedAt: number;
  messages: ChatMessage[];
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof globalThis !== "undefined" && "localStorage" in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Sandboxed / disabled storage
  }
  return null;
}

function compactTelemetrySnapshot(
  snapshot: DiagnosticPayload | null | undefined
): DiagnosticPayload | null | undefined {
  if (!snapshot || typeof snapshot !== "object") return snapshot;
  return {
    ...snapshot,
    spectral_curve: {
      wavelengths: [],
      reflectance: [],
      hull_reflectance: [],
      continuum_removed: [],
      masked_windows: [],
    },
  };
}

function compactReportForStorage(
  report: DiagnosticReportData | undefined,
  stripTelemetry: boolean
): DiagnosticReportData | undefined {
  if (!report || typeof report !== "object") return undefined;
  return {
    ...report,
    telemetrySnapshot: stripTelemetry ? null : compactTelemetrySnapshot(report.telemetrySnapshot),
  };
}

function sanitizeLoadedMessage(raw: unknown): ChatMessage | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.id !== "string" || !item.id.trim()) return null;
  if (item.role !== "user" && item.role !== "assistant") return null;

  const content = typeof item.content === "string" ? item.content : "";
  const modality = item.modality === "voice" || item.modality === "text" ? item.modality : undefined;
  const toolBadges = Array.isArray(item.toolBadges)
    ? item.toolBadges.filter((b): b is string => typeof b === "string" && b.trim().length > 0)
    : undefined;
  const report =
    item.report && typeof item.report === "object"
      ? (item.report as DiagnosticReportData)
      : undefined;

  // Drop orphan empty streaming placeholders (e.g. reload before first chunk arrived)
  if (
    item.role === "assistant" &&
    !content.trim() &&
    !report &&
    (!toolBadges || toolBadges.length === 0)
  ) {
    return null;
  }

  const timestamp =
    typeof item.timestamp === "number" && Number.isFinite(item.timestamp)
      ? item.timestamp
      : Date.now();

  return {
    id: item.id,
    role: item.role,
    content,
    ...(modality ? { modality } : {}),
    ...(report ? { report } : {}),
    ...(toolBadges && toolBadges.length > 0 ? { toolBadges } : {}),
    isStreaming: false,
    timestamp,
  };
}

function serializeThread(messages: ChatMessage[], stripOlderSnapshots: boolean): string {
  let latestReportIdx = -1;
  if (stripOlderSnapshots) {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].report) {
        latestReportIdx = i;
        break;
      }
    }
  }

  const compacted: ChatMessage[] = messages.map((msg, idx) => {
    const stripSnapshot = stripOlderSnapshots && idx !== latestReportIdx;
    const report = compactReportForStorage(msg.report, stripSnapshot);
    return {
      ...msg,
      isStreaming: false,
      ...(report ? { report } : {}),
    };
  });

  const payload: PersistedThreadEnvelope = {
    version: 1,
    updatedAt: Date.now(),
    messages: compacted,
  };
  return JSON.stringify(payload);
}

/**
 * Loads the persisted Copilot thread from localStorage.
 * Normalizes any interrupted streaming flags and safely ignores malformed records.
 */
export function loadPersistedCopilotThread(storage?: StorageLike | null): ChatMessage[] {
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (!store) return [];

  try {
    const raw = store.getItem(COPILOT_THREAD_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;

    const rawList = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object" && Array.isArray((parsed as PersistedThreadEnvelope).messages)
      ? (parsed as PersistedThreadEnvelope).messages
      : null;

    if (!rawList) return [];

    const valid: ChatMessage[] = [];
    for (const entry of rawList) {
      const clean = sanitizeLoadedMessage(entry);
      if (clean) valid.push(clean);
    }
    return valid;
  } catch {
    return [];
  }
}

/**
 * Persists the current Copilot thread to localStorage.
 * Compacts bulky spectral arrays and gracefully trims older entries if quota is hit.
 */
export function savePersistedCopilotThread(
  messages: ChatMessage[],
  storage?: StorageLike | null
): boolean {
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (!store || messages.length === 0) return false;

  const persistable = messages.filter(
    (m) =>
      m.role === "user" ||
      m.content.trim().length > 0 ||
      Boolean(m.report) ||
      (Array.isArray(m.toolBadges) && m.toolBadges.length > 0)
  );
  if (persistable.length === 0) return false;

  try {
    store.setItem(COPILOT_THREAD_STORAGE_KEY, serializeThread(persistable, false));
    return true;
  } catch {
    // Quota fallback 1: strip telemetry snapshots from older reports
    try {
      store.setItem(COPILOT_THREAD_STORAGE_KEY, serializeThread(persistable, true));
      return true;
    } catch {
      // Quota fallback 2: keep the newest slice that fits
      for (let start = 1; start < persistable.length; start++) {
        try {
          store.setItem(
            COPILOT_THREAD_STORAGE_KEY,
            serializeThread(persistable.slice(start), true)
          );
          return true;
        } catch {
          // continue trimming oldest turns
        }
      }
      return false;
    }
  }
}

/**
 * Explicitly clears the persisted Copilot thread (called only on manual thread clear).
 */
export function clearPersistedCopilotThread(storage?: StorageLike | null): void {
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (!store) return;
  try {
    store.removeItem(COPILOT_THREAD_STORAGE_KEY);
  } catch {
    // ignore storage removal errors
  }
}

/**
 * Formats recent persisted turns into a compact Roman-script context block
 * so a fresh Gemini Live WebSocket session preserves conversational continuity
 * after a page reload or socket reconnect.
 */
export function formatPriorHistoryForLiveSession(
  messages: ChatMessage[],
  maxTurns = 16
): string {
  const meaningful = messages.filter(
    (m) =>
      m.content.trim().length > 0 ||
      Boolean(m.report) ||
      (Array.isArray(m.toolBadges) && m.toolBadges.length > 0)
  );
  if (meaningful.length === 0) return "";

  const recent = meaningful.slice(-maxTurns);
  const lines: string[] = [];

  for (const msg of recent) {
    const speaker = msg.role === "user" ? "User" : "Assistant";
    const parts: string[] = [];
    const text = ensureRomanScript(msg.content.trim());
    if (text) {
      parts.push(text.length > 600 ? `${text.slice(0, 597)}...` : text);
    }
    if (msg.toolBadges && msg.toolBadges.length > 0) {
      parts.push(`[Tools: ${msg.toolBadges.map((b) => ensureRomanScript(b)).join(", ")}]`);
    }
    if (msg.report) {
      parts.push(`[Diagnostic Report: ${ensureRomanScript(msg.report.title)}]`);
    }
    if (parts.length > 0) {
      lines.push(`${speaker}: ${parts.join(" ")}`);
    }
  }

  if (lines.length === 0) return "";
  return [
    "[PRIOR_CONVERSATION_HISTORY — Restored from user's saved thread]",
    ...lines,
    "[END_PRIOR_CONVERSATION_HISTORY]",
  ].join("\n");
}
