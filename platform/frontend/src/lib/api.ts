/**
 * api.ts - Worker API Client for BharatSpectral
 */

import { DiagnosticPayload, FlightlinesManifest } from "../types/spectroscopy";
import { CopilotStatus, MapContextSnapshot, WebGISToolCall } from "../types/copilot";

export const API_BASE =
  import.meta.env.VITE_API_BASE ??
  (import.meta.env.DEV ? "" : "https://bharatspectral-worker.priyanshukh1201.workers.dev");

export function getOverlayImageUrl(flightlineId: string, mode: string): string {
  return `${API_BASE}/api/overlay/${encodeURIComponent(flightlineId)}/${encodeURIComponent(mode)}.png`;
}

export function getCogTileUrlTemplate(flightlineId: string, mode: string): string {
  return `${API_BASE}/api/tiles/${encodeURIComponent(flightlineId)}/${encodeURIComponent(mode)}/{z}/{x}/{y}.png`;
}

export function getCopilotLiveWsUrl(): string {
  if (API_BASE) {
    const wsBase = API_BASE.replace(/^http:\/\//i, "ws://").replace(/^https:\/\//i, "wss://");
    return `${wsBase}/api/copilot/live-ws`;
  }
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}/api/copilot/live-ws`;
}

export class ApiHttpError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function fetchFlightlines(signal?: AbortSignal): Promise<FlightlinesManifest> {
  const res = await fetch(`${API_BASE}/api/flightlines`, { signal, cache: "no-cache" });
  if (!res.ok) {
    throw new ApiHttpError(`Failed to fetch flightlines manifest: ${res.statusText}`, res.status);
  }
  return await res.json();
}

export async function fetchSpectrum(
  flightlineId: string,
  lat?: number,
  lon?: number,
  signal?: AbortSignal
): Promise<DiagnosticPayload> {
  let url = `${API_BASE}/api/spectrum?flightline_id=${encodeURIComponent(flightlineId)}`;
  if (lat !== undefined && lon !== undefined) {
    url += `&lat=${lat}&lon=${lon}`;
  }
  const res = await fetch(url, { signal });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const errJson = await res.json();
      if (errJson?.error) detail = errJson.error;
    } catch {
      // ignore non-JSON error
    }
    throw new ApiHttpError(detail || `Failed to fetch spectrum telemetry (${res.status})`, res.status);
  }
  return await res.json();
}

export async function fetchCopilotStatus(signal?: AbortSignal): Promise<CopilotStatus> {
  try {
    const res = await fetch(`${API_BASE}/api/copilot/status`, { signal });
    if (!res.ok) {
      return { liveVoiceConfigured: false, textEngine: "workers-ai" };
    }
    return await res.json();
  } catch {
    return { liveVoiceConfigured: false, textEngine: "workers-ai" };
  }
}

export interface StreamCopilotChatOptions {
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  mapContext: MapContextSnapshot;
  telemetry: DiagnosticPayload | null;
  onChunk: (text: string) => void;
  onToolCall?: (toolCall: WebGISToolCall) => void;
  onDone: () => void;
  onError: (err: Error) => void;
  onModelInfo?: (modelName: string) => void;
}

export function streamCopilotChat(opts: StreamCopilotChatOptions): () => void {
  const controller = new AbortController();

  (async () => {
    try {
      const res = await fetch(`${API_BASE}/api/copilot/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: opts.messages,
          mapContext: opts.mapContext,
          telemetry: opts.telemetry,
        }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        throw new Error(`Copilot streaming error (${res.status}): ${res.statusText}`);
      }

      const modelHdr = res.headers.get("X-Copilot-Model");
      if (modelHdr && opts.onModelInfo) {
        opts.onModelInfo(modelHdr);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith("data:")) continue;

          const dataStr = trimmed.slice(5).trim();
          if (dataStr === "[DONE]") {
            opts.onDone();
            return;
          }

          try {
            const parsed = JSON.parse(dataStr);

            if (parsed.tool_call && parsed.tool_call.name && opts.onToolCall) {
              opts.onToolCall(parsed.tool_call as WebGISToolCall);
            }

            const textChunk =
              parsed.response !== undefined
                ? parsed.response
                : parsed.choices?.[0]?.delta?.content !== undefined
                ? parsed.choices[0].delta.content
                : parsed.choices?.[0]?.text !== undefined
                ? parsed.choices[0].text
                : "";

            if (textChunk) {
              opts.onChunk(String(textChunk));
            }
          } catch {
            opts.onChunk(dataStr);
          }
        }
      }
      opts.onDone();
    } catch (err: any) {
      if (err?.name !== "AbortError") {
        opts.onError(err instanceof Error ? err : new Error(String(err)));
      }
    }
  })();

  return () => controller.abort();
}
