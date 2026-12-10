/**
 * SpotlightCopilot.tsx - Spotlight/Siri Bottom-Center Push-to-Talk Voice & Chat Bar
 *
 * Features:
 * - Zero auto-responses, zero persona tabs, zero language toggle pills
 * - Hold-Mic pointer/touch OR Hold-Spacebar manual Push-to-Talk with reactive 24-bar Canvas waveform
 * - Strictly Roman-script Hinglish / English live captions & chat bubbles
 * - Reply-only floating glass bubble during/after replies (full thread ONLY opens when Expand Thread is pressed)
 * - Diagnostic reports open into a standalone left-side card (at 30 km scale) AND remain archived in the thread
 */

import React, { useEffect, useRef, useState, useCallback, useMemo } from "react";
import {
  ArrowUp,
  ChevronDown,
  ChevronUp,
  FileText,
  Loader2,
  Mic,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { DiagnosticPayload } from "../types/spectroscopy";
import {
  ChatMessage,
  CopilotStatus,
  DiagnosticReportData,
  LiveVoiceState,
  MapContextSnapshot,
  WebGISToolCall,
} from "../types/copilot";
import { streamCopilotChat } from "../lib/api";
import { GeminiLiveClient } from "../lib/gemini_live_client";
import { ensureRomanScript } from "../lib/hinglish_transliterate";
import { buildEnrichedDiagnosticReport } from "../lib/report_builder";
import {
  clearPersistedCopilotThread,
  formatPriorHistoryForLiveSession,
  loadPersistedCopilotThread,
  savePersistedCopilotThread,
} from "../lib/copilot_thread_storage";
import { DiagnosticReportCard } from "./DiagnosticReportCard";

export interface SpotlightCopilotActions {
  clearThread: () => void;
  dismissBubble: () => void;
  setMuted: (muted: boolean) => void;
  archiveReport: (report: DiagnosticReportData) => void;
}

interface SpotlightCopilotProps {
  copilotStatus: CopilotStatus;
  mapContext: MapContextSnapshot;
  telemetry: DiagnosticPayload | null;
  selectedCoord: { lat: number; lon: number } | null;
  isThreadExpanded: boolean;
  onSetThreadExpanded: (expanded: boolean) => void;
  isMuted?: boolean;
  onSetMuted?: (muted: boolean) => void;
  actionsRef?: React.MutableRefObject<SpotlightCopilotActions | null>;
  onExecuteToolCall: (call: WebGISToolCall) => Promise<Record<string, unknown>>;
  onOpenDiagnosticReport: (report: DiagnosticReportData) => void;
  onEnsureTelemetryForReport: () => Promise<DiagnosticPayload | null>;
  onNotifyToast: (message: string) => void;
}

const IDLE_PROMPT_CHIPS = [
  "Generate diagnostic report",
  "Explain this reflectance curve",
  "Is khet ki report batao",
];

function formatToolBadge(call: WebGISToolCall): string {
  const a = call.args || {};
  if (call.name === "queryPlatformCatalog") {
    return `Catalog → ${String(a.state || a.sensor || a.keyword || a.query_type || "coverage")}`;
  }
  if (call.name === "navigateMap") {
    const bits: string[] = [];
    if (a.target) bits.push(`Fly → ${String(a.target)}`);
    if (a.recenter_swath) bits.push("Recenter");
    if (a.reset_north) bits.push("Reset North");
    if (a.pan_direction) {
      const dist = typeof a.pan_distance_km === "number" ? ` ${a.pan_distance_km}km` : "";
      bits.push(`Pan ${String(a.pan_direction).toUpperCase()}${dist}`);
    }
    if (typeof a.pitch === "number") bits.push(`Tilt ${Math.round(a.pitch)}°`);
    else if (typeof a.pitch_delta === "number") {
      bits.push(`Tilt ${a.pitch_delta > 0 ? "+" : ""}${Math.round(a.pitch_delta)}°`);
    }
    if (typeof a.bearing === "number") bits.push(`Bearing ${Math.round(a.bearing)}°`);
    else if (typeof a.bearing_delta === "number") {
      bits.push(`Rotate ${a.bearing_delta > 0 ? "+" : ""}${Math.round(a.bearing_delta)}°`);
    }
    if (typeof a.zoom === "number") bits.push(`Zoom ${a.zoom.toFixed(1)}`);
    else if (typeof a.zoom_delta === "number") {
      bits.push(`Zoom ${a.zoom_delta > 0 ? "+" : ""}${a.zoom_delta}`);
    }
    if (bits.length === 0) return "Camera → Updated";
    return bits[0].startsWith("Fly") ? bits.join(" · ") : `Camera → ${bits.join(" · ")}`;
  }
  if (call.name === "setMapLayer") {
    const parts: string[] = [];
    if (a.band_mode) parts.push(String(a.band_mode).toUpperCase());
    if (a.basemap) parts.push(String(a.basemap).toUpperCase());
    if (typeof a.opacity === "number") parts.push(`${Math.round(a.opacity * 100)}%`);
    return `Layer → ${parts.join(" · ") || "Updated"}`;
  }
  if (call.name === "inspectLocation") {
    if (a.active_tab === "mix") return "Tab → Sub-Pixel Mix";
    if (a.active_tab === "indices") return "Tab → Indices";
    if (a.active_tab === "spectrum") return "Tab → Spectrum";
    return "Inspect pixel";
  }
  if (call.name === "controlWorkspace") {
    if (a.sensor_info_popover) {
      return `UI → Sensor Info (${String(a.sensor_info_popover)})`;
    }
    if (a.pixel_callout) {
      return a.pixel_callout === "close" ? "UI → Hide Callout" : "UI → Show Callout";
    }
    if (a.diagnostic_report_panel) {
      return a.diagnostic_report_panel === "close" ? "UI → Close Report" : "UI → Open Report";
    }
    if (a.chat_thread) {
      return `UI → Thread (${String(a.chat_thread)})`;
    }
    if (a.voice_audio) {
      return a.voice_audio === "mute" ? "Audio → Muted" : "Audio → Unmuted";
    }
    return "UI → Updated";
  }
  if (call.name === "exportDiagnosticReport") {
    const fmt = String(a.format || "pdf");
    if (fmt === "pdf") return "Export → PDF";
    if (fmt === "markdown") return "Export → Markdown";
    return "Export → Copy MD";
  }
  return "Diagnostic Report";
}

function serializeSilentContext(
  mapContext: MapContextSnapshot,
  telemetry: DiagnosticPayload | null
): string {
  const parts: string[] = [
    `View=${mapContext.viewState}; Corridor=${mapContext.activeFlightlineId || "none"}${
      mapContext.activeFlightlineName ? ` (${mapContext.activeFlightlineName})` : ""
    }; Layer=${mapContext.bandMode}; Basemap=${mapContext.basemap}; Opacity=${Math.round(
      mapContext.opacity * 100
    )}%`,
  ];
  if (mapContext.camera) {
    parts.push(
      `Camera: Zoom=${mapContext.camera.zoom.toFixed(2)}, Pitch=${Math.round(
        mapContext.camera.pitch
      )}deg, Bearing=${Math.round(mapContext.camera.bearing)}deg`
    );
  }
  if (mapContext.ui) {
    const ui = mapContext.ui;
    parts.push(
      `UI: Callout=${ui.calloutVisible ? "open" : "hidden"}, Tab=${
        ui.calloutTab
      }, ReportOpen=${ui.leftReportOpen ? "yes" : "no"}, ArchivedReport=${
        ui.hasArchivedReport ? "yes" : "no"
      }, SensorInfo=${ui.sensorInfoOpen ? "open" : "closed"}, Thread=${
        ui.threadExpanded ? "expanded" : "collapsed"
      }, Audio=${ui.audioMuted ? "muted" : "unmuted"}`
    );
  }
  if (!telemetry) {
    parts.push("Telemetry=NONE (no parcel selected yet)");
    return parts.join("\n");
  }
  const i = telemetry.narrowband_indices;
  const c = telemetry.continuum_diagnostics;
  const s = telemetry.subpixel_abundances;
  const sam = telemetry.sam_classification;
  const topCandidates = (sam.candidates || [])
    .slice(0, 3)
    .map((cand) => `${cand.label} (${cand.confidence_pct}%, ${cand.spectral_angle_rad} rad)`)
    .join(" | ");

  parts.push(
    `Parcel=${telemetry.coordinates.flightline_name} (${telemetry.coordinates.agro_ecological_zone}) [${telemetry.coordinates.latitude.toFixed(
      4
    )}°N, ${telemetry.coordinates.longitude.toFixed(4)}°E] (${telemetry.sensor.name}, ${
      telemetry.sensor.valid_bands_used || telemetry.sensor.total_bands
    }/${telemetry.sensor.total_bands} valid bands, ${telemetry.sensor.ground_sampling_distance_m}m GSD)`
  );
  parts.push(
    `Indices: NDRE=${i.ndre}, PRI=${i.pri}, WBI=${i.wbi}, NDTI=${i.ndti}, MTCI=${i.mtci}`
  );
  parts.push(
    `Continuum: Chl680=${c.chlorophyll_depth_680nm} (AUC=${c.chlorophyll_auc}), RedEdge=${c.red_edge_inflection_nm}nm (shift ${c.red_edge_shift_nm}nm), Water970=${c.water_depth_970nm}, Cellulose2100=${c.cellulose_depth_2100nm}, Clay2200=${c.clay_hydroxyl_depth_2200nm}`
  );
  parts.push(
    `FCLS: Healthy=${(s.healthy_crop_fraction * 100).toFixed(1)}%, Stressed=${(
      s.stressed_crop_fraction * 100
    ).toFixed(1)}%, Soil=${(s.exposed_soil_fraction * 100).toFixed(1)}%, Residue=${(
      s.dry_residue_fraction * 100
    ).toFixed(1)}%, Water=${(s.standing_water_fraction * 100).toFixed(1)}%, Shade=${(
      (s.shade_fraction || 0) * 100
    ).toFixed(1)}%, RMSE=${s.reconstruction_rmse}`
  );
  parts.push(
    `SAM: ${sam.top_match} (${sam.confidence_pct}%, ${sam.spectral_angle_rad} rad)${
      topCandidates ? ` | Top3: ${topCandidates}` : ""
    }`
  );
  return parts.join("\n");
}

function makeId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export const SpotlightCopilot: React.FC<SpotlightCopilotProps> = ({
  copilotStatus,
  mapContext,
  telemetry,
  selectedCoord,
  isThreadExpanded,
  onSetThreadExpanded,
  isMuted: controlledMuted,
  onSetMuted,
  actionsRef,
  onExecuteToolCall,
  onOpenDiagnosticReport,
  onEnsureTelemetryForReport,
  onNotifyToast,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>(() => loadPersistedCopilotThread());
  const [inputValue, setInputValue] = useState("");
  const [isStreamingText, setIsStreamingText] = useState(false);
  const [showLatestReplyBubble, setShowLatestReplyBubble] = useState(false);

  const [voiceState, setVoiceState] = useState<LiveVoiceState>("idle");
  const [uncontrolledMuted, setUncontrolledMuted] = useState(false);
  const isMuted = controlledMuted !== undefined ? controlledMuted : uncontrolledMuted;
  const setMutedState = useCallback(
    (next: boolean) => {
      liveClientRef.current?.setMuted(next);
      if (onSetMuted) {
        onSetMuted(next);
      } else {
        setUncontrolledMuted(next);
      }
    },
    [onSetMuted]
  );
  const [liveUserCaption, setLiveUserCaption] = useState("");

  const streamCancelRef = useRef<(() => void) | null>(null);
  const liveClientRef = useRef<GeminiLiveClient | null>(null);
  const threadScrollRef = useRef<HTMLDivElement | null>(null);
  const replyScrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rmsHistoryRef = useRef<number[]>(new Array(24).fill(0.08));
  const spaceHeldRef = useRef(false);

  const activeVoiceUserMsgIdRef = useRef<string | null>(null);
  const activeVoiceAssistantMsgIdRef = useRef<string | null>(null);
  const threadEpochRef = useRef(0);

  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const telemetryRef = useRef(telemetry);
  telemetryRef.current = telemetry;

  const mapContextRef = useRef(mapContext);
  mapContextRef.current = mapContext;

  const onExecuteToolCallRef = useRef(onExecuteToolCall);
  onExecuteToolCallRef.current = onExecuteToolCall;

  const onOpenDiagnosticReportRef = useRef(onOpenDiagnosticReport);
  onOpenDiagnosticReportRef.current = onOpenDiagnosticReport;

  const onEnsureTelemetryForReportRef = useRef(onEnsureTelemetryForReport);
  onEnsureTelemetryForReportRef.current = onEnsureTelemetryForReport;

  const onNotifyToastRef = useRef(onNotifyToast);
  onNotifyToastRef.current = onNotifyToast;

  const copilotStatusRef = useRef(copilotStatus);
  copilotStatusRef.current = copilotStatus;

  const latestAssistantMsg = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "assistant") return messages[i];
    }
    return null;
  }, [messages]);

  // Persist Copilot thread across reloads (cleared only on explicit manual clear)
  useEffect(() => {
    if (messages.length > 0) {
      savePersistedCopilotThread(messages);
    }
    liveClientRef.current?.setConversationHistory(formatPriorHistoryForLiveSession(messages));
  }, [messages]);

  // Auto-scroll expanded thread when messages update
  useEffect(() => {
    if (isThreadExpanded && threadScrollRef.current) {
      threadScrollRef.current.scrollTop = threadScrollRef.current.scrollHeight;
    }
  }, [messages, isThreadExpanded]);

  // Auto-scroll compact reply-only bubble while streaming
  useEffect(() => {
    if (!isThreadExpanded && showLatestReplyBubble && replyScrollRef.current) {
      replyScrollRef.current.scrollTop = replyScrollRef.current.scrollHeight;
    }
  }, [latestAssistantMsg?.content, isThreadExpanded, showLatestReplyBubble]);

  // Helper to attach structured DiagnosticReportData to thread AND open standalone left card (at 30 km)
  // NEVER auto-expands the conversation thread.
  const attachReportToAssistant = useCallback(
    async (rawArgs: Record<string, unknown>, targetMsgId: string | null) => {
      const epoch = threadEpochRef.current;
      const liveTelemetry =
        telemetryRef.current || (await onEnsureTelemetryForReportRef.current());
      if (epoch !== threadEpochRef.current) return;
      const report = buildEnrichedDiagnosticReport(rawArgs, liveTelemetry);

      setMessages((prev) => {
        if (targetMsgId && prev.some((m) => m.id === targetMsgId)) {
          return prev.map((m) => (m.id === targetMsgId ? { ...m, report } : m));
        }
        const lastAssistant = [...prev].reverse().find((m) => m.role === "assistant");
        if (lastAssistant && !lastAssistant.report) {
          return prev.map((m) => (m.id === lastAssistant.id ? { ...m, report } : m));
        }
        return [
          ...prev,
          {
            id: makeId(),
            role: "assistant",
            content: "",
            modality: "voice",
            report,
            timestamp: Date.now(),
          },
        ];
      });

      setShowLatestReplyBubble(true);
      onOpenDiagnosticReportRef.current(report);
    },
    []
  );

  // Lazily instantiate GeminiLiveClient once and dispose on unmount
  const getOrCreateLiveClient = useCallback((): GeminiLiveClient => {
    if (liveClientRef.current) return liveClientRef.current;

    const client = new GeminiLiveClient({
      onStateChange: (state) => {
        setVoiceState(state);
      },
      onRmsLevel: (rms) => {
        const hist = rmsHistoryRef.current;
        hist.shift();
        hist.push(Math.min(1, Math.max(0.06, rms * 5.2)));
      },
      onInputTranscript: (delta, isFinal) => {
        if (delta) {
          setLiveUserCaption((prev) => (prev + delta).slice(-140));
          setMessages((prev) => {
            const id = activeVoiceUserMsgIdRef.current;
            if (id && prev.some((m) => m.id === id)) {
              return prev.map((m) =>
                m.id === id ? { ...m, content: ensureRomanScript(m.content + delta) } : m
              );
            }
            const newId = makeId();
            activeVoiceUserMsgIdRef.current = newId;
            return [
              ...prev,
              {
                id: newId,
                role: "user",
                content: ensureRomanScript(delta),
                modality: "voice",
                timestamp: Date.now(),
              },
            ];
          });
        }
        if (isFinal) {
          activeVoiceUserMsgIdRef.current = null;
          setLiveUserCaption("");
        }
      },
      onOutputTranscript: (delta, isFinal) => {
        if (delta) {
          // Show ONLY the copilot's reply bubble (never auto-expand the full thread)
          setShowLatestReplyBubble(true);
          setMessages((prev) => {
            const id = activeVoiceAssistantMsgIdRef.current;
            if (id && prev.some((m) => m.id === id)) {
              return prev.map((m) =>
                m.id === id
                  ? { ...m, content: ensureRomanScript(m.content + delta), isStreaming: !isFinal }
                  : m
              );
            }
            const newId = makeId();
            activeVoiceAssistantMsgIdRef.current = newId;
            return [
              ...prev,
              {
                id: newId,
                role: "assistant",
                content: ensureRomanScript(delta),
                modality: "voice",
                isStreaming: true,
                timestamp: Date.now(),
              },
            ];
          });
        }
        if (isFinal) {
          const id = activeVoiceAssistantMsgIdRef.current;
          if (id) {
            setMessages((prev) =>
              prev.map((m) => (m.id === id ? { ...m, isStreaming: false } : m))
            );
          }
          activeVoiceAssistantMsgIdRef.current = null;
        }
      },
      onToolCall: async (call) => {
        const targetId = activeVoiceAssistantMsgIdRef.current;
        if (call.name === "renderDiagnosticReport") {
          await attachReportToAssistant(call.args, targetId);
          return {
            ok: true,
            rendered: true,
            placement: "standalone_left_card_30km_and_thread_archive",
          };
        }
        if (targetId) {
          const badge = formatToolBadge(call);
          setMessages((prev) =>
            prev.map((m) =>
              m.id === targetId
                ? { ...m, toolBadges: [...(m.toolBadges || []), badge] }
                : m
            )
          );
        }
        return await onExecuteToolCallRef.current(call);
      },
      onTurnComplete: () => {
        const id = activeVoiceAssistantMsgIdRef.current;
        if (id) {
          setMessages((prev) =>
            prev.map((m) => (m.id === id ? { ...m, isStreaming: false } : m))
          );
          activeVoiceAssistantMsgIdRef.current = null;
        }
        setIsStreamingText(false);
      },
      onError: (msg) => {
        setIsStreamingText(false);
        onNotifyToastRef.current(msg);
      },
    });

    client.setMuted(isMuted);
    client.setConversationHistory(formatPriorHistoryForLiveSession(messagesRef.current));
    client.syncContextSilently(serializeSilentContext(mapContextRef.current, telemetryRef.current));
    liveClientRef.current = client;
    return client;
  }, [attachReportToAssistant, isMuted]);

  // Silent telemetry/map context sync whenever parcel or corridor changes (zero generation)
  useEffect(() => {
    if (liveClientRef.current) {
      liveClientRef.current.syncContextSilently(serializeSilentContext(mapContext, telemetry));
    }
  }, [mapContext, telemetry]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      streamCancelRef.current?.();
      liveClientRef.current?.dispose();
      liveClientRef.current = null;
    };
  }, []);

  // Reactive 24-bar HTML5 Canvas waveform while recording
  useEffect(() => {
    if (voiceState !== "recording") return;
    let rafId = 0;

    const draw = () => {
      const canvas = waveCanvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          const dpr = window.devicePixelRatio || 1;
          const w = canvas.clientWidth || 104;
          const h = canvas.clientHeight || 22;
          if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
            canvas.width = Math.round(w * dpr);
            canvas.height = Math.round(h * dpr);
          }
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, w, h);

          const bars = rmsHistoryRef.current;
          const gap = 2;
          const barW = Math.max(1.5, (w - gap * (bars.length - 1)) / bars.length);
          for (let i = 0; i < bars.length; i++) {
            const amp = bars[i];
            const barH = Math.max(3, amp * (h - 2));
            const x = i * (barW + gap);
            const y = (h - barH) / 2;
            ctx.fillStyle = amp > 0.45 ? "#00d2ff" : "rgba(244, 244, 246, 0.78)";
            ctx.fillRect(x, y, barW, barH);
          }
        }
      }
      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, [voiceState]);

  const handleToggleMute = () => {
    setMutedState(!isMuted);
  };

  // Push-to-Talk Start / End
  const handlePttStart = useCallback(() => {
    if (!copilotStatusRef.current.liveVoiceConfigured) {
      onNotifyToastRef.current(
        "Live Voice ready — set GEMINI_API_KEY on Worker to activate speech"
      );
      return;
    }
    streamCancelRef.current?.();
    streamCancelRef.current = null;
    setIsStreamingText(false);
    setLiveUserCaption("");
    const prevAssistantId = activeVoiceAssistantMsgIdRef.current;
    if (prevAssistantId) {
      setMessages((prev) =>
        prev.map((m) => (m.id === prevAssistantId ? { ...m, isStreaming: false } : m))
      );
    }
    activeVoiceUserMsgIdRef.current = null;
    activeVoiceAssistantMsgIdRef.current = null;
    const client = getOrCreateLiveClient();
    void client.startPushToTalk();
  }, [getOrCreateLiveClient]);

  const handlePttEnd = useCallback(() => {
    if (!liveClientRef.current) return;
    liveClientRef.current.endPushToTalk();
  }, []);

  // Global Hold-Spacebar Push-to-Talk (disabled when focus is inside inputs/textareas)
  useEffect(() => {
    const isEditable = (target: EventTarget | null): boolean => {
      const el = target as HTMLElement | null;
      if (!el) return false;
      const tag = el.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditable(e.target)) return;
      e.preventDefault();
      if (e.repeat || spaceHeldRef.current) return;
      spaceHeldRef.current = true;
      handlePttStart();
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== "Space" || !spaceHeldRef.current) return;
      e.preventDefault();
      spaceHeldRef.current = false;
      handlePttEnd();
    };

    const onBlur = () => {
      if (spaceHeldRef.current) {
        spaceHeldRef.current = false;
        handlePttEnd();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [handlePttStart, handlePttEnd]);

  // Multi-turn text chat submission: prefers persistent Gemini 4 Live WS, falls back to /api/copilot/chat SSE
  // Shows ONLY the copilot's latest reply unless the user explicitly presses Expand Thread.
  const sendTextMessage = useCallback(
    (rawText: string) => {
      const clean = ensureRomanScript(rawText.trim());
      if (!clean || isStreamingText) return;

      streamCancelRef.current?.();
      liveClientRef.current?.stopPlayback();

      const userMsg: ChatMessage = {
        id: makeId(),
        role: "user",
        content: clean,
        modality: "text",
        timestamp: Date.now(),
      };
      const assistantId = makeId();
      const assistantPlaceholder: ChatMessage = {
        id: assistantId,
        role: "assistant",
        content: "",
        modality: "text",
        isStreaming: true,
        timestamp: Date.now(),
      };

      const historyTurns = [
        ...messages.filter((m) => m.content.trim().length > 0).map((m) => ({
          role: m.role,
          content: m.content,
        })),
        { role: "user" as const, content: clean },
      ];

      setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);
      setInputValue("");
      setIsStreamingText(true);
      setShowLatestReplyBubble(true);

      const fallbackToSse = () => {
        activeVoiceAssistantMsgIdRef.current = null;
        let sseToolChain = Promise.resolve();
        const cancel = streamCopilotChat({
          messages: historyTurns,
          mapContext: mapContextRef.current,
          telemetry: telemetryRef.current,
          onChunk: (chunk) => {
            const romanChunk = ensureRomanScript(chunk);
            setShowLatestReplyBubble(true);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: m.content + romanChunk } : m
              )
            );
          },
          onToolCall: (toolCall) => {
            sseToolChain = sseToolChain
              .then(async () => {
                if (toolCall.name === "renderDiagnosticReport") {
                  await attachReportToAssistant(toolCall.args, assistantId);
                } else {
                  const badge = formatToolBadge(toolCall);
                  setMessages((prev) =>
                    prev.map((m) =>
                      m.id === assistantId
                        ? { ...m, toolBadges: [...(m.toolBadges || []), badge] }
                        : m
                    )
                  );
                  if (toolCall.name !== "queryPlatformCatalog") {
                    await onExecuteToolCallRef.current(toolCall);
                  }
                }
              })
              .catch(() => {
                // Keep subsequent tool calls running cleanly
              });
          },
          onDone: () => {
            setIsStreamingText(false);
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, isStreaming: false } : m))
            );
          },
          onError: (err) => {
            setIsStreamingText(false);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      isStreaming: false,
                      content:
                        m.content ||
                        `Unable to reach copilot edge isolate (${err.message}).`,
                    }
                  : m
              )
            );
          },
        });
        streamCancelRef.current = cancel;
      };

      if (copilotStatusRef.current.liveVoiceConfigured) {
        activeVoiceAssistantMsgIdRef.current = assistantId;
        const client = getOrCreateLiveClient();
        client.syncContextSilently(serializeSilentContext(mapContextRef.current, telemetryRef.current));
        void client.sendTextTurn(clean, { playAudio: false }).catch(() => {
          fallbackToSse();
        });
        return;
      }

      fallbackToSse();
    },
    [attachReportToAssistant, getOrCreateLiveClient, isStreamingText, messages]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    sendTextMessage(inputValue);
  };

  const handleClearThread = useCallback(() => {
    threadEpochRef.current += 1;
    streamCancelRef.current?.();
    streamCancelRef.current = null;
    liveClientRef.current?.resetSession();
    activeVoiceUserMsgIdRef.current = null;
    activeVoiceAssistantMsgIdRef.current = null;
    setIsStreamingText(false);
    setShowLatestReplyBubble(false);
    setMessages([]);
    clearPersistedCopilotThread();
    onSetThreadExpanded(false);
  }, [onSetThreadExpanded]);

  // Expose imperative actions for App.tsx workspace/export tools
  useEffect(() => {
    if (!actionsRef) return;
    actionsRef.current = {
      clearThread: handleClearThread,
      dismissBubble: () => setShowLatestReplyBubble(false),
      setMuted: (muted: boolean) => setMutedState(muted),
      archiveReport: (report: DiagnosticReportData) => {
        setMessages((prev) => {
          const targetId = activeVoiceAssistantMsgIdRef.current;
          if (targetId && prev.some((m) => m.id === targetId)) {
            return prev.map((m) => (m.id === targetId ? { ...m, report } : m));
          }
          const lastAssistant = [...prev].reverse().find((m) => m.role === "assistant");
          if (lastAssistant && !lastAssistant.report) {
            return prev.map((m) => (m.id === lastAssistant.id ? { ...m, report } : m));
          }
          return [
            ...prev,
            {
              id: makeId(),
              role: "assistant",
              content: "",
              modality: "voice",
              report,
              timestamp: Date.now(),
            },
          ];
        });
      },
    };
    return () => {
      actionsRef.current = null;
    };
  }, [actionsRef, handleClearThread, setMutedState]);

  const isRecording = voiceState === "recording";
  const showIdleChips =
    telemetry !== null &&
    messages.length === 0 &&
    !isRecording &&
    inputValue.trim().length === 0;

  const shouldShowCompactReply =
    !isThreadExpanded &&
    showLatestReplyBubble &&
    latestAssistantMsg !== null &&
    (Boolean(latestAssistantMsg.content) ||
      Boolean(latestAssistantMsg.isStreaming) ||
      Boolean(latestAssistantMsg.report) ||
      (latestAssistantMsg.toolBadges && latestAssistantMsg.toolBadges.length > 0));

  return (
    <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-30 w-[540px] max-w-[calc(100vw-24px)] flex flex-col items-stretch pointer-events-auto">
      {/* 1. Full Expandable Conversation Thread — ONLY visible when Expand Thread button is pressed */}
      {isThreadExpanded && messages.length > 0 && (
        <div className="mb-2 glass-surface rounded-2xl overflow-hidden flex flex-col max-h-[46vh] animate-subtle-in">
          {/* Thread Header */}
          <div className="px-3.5 py-2 border-b border-white/[0.08] flex items-center justify-between text-[10px] text-[#a1a1aa] no-print">
            <div className="flex items-center gap-2 font-mono">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  voiceState === "speaking" || isStreamingText
                    ? "bg-[#00d2ff] animate-pulse"
                    : "bg-emerald-400"
                }`}
              />
              <span>BharatSpectral Copilot</span>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleClearThread}
                title="Clear conversation"
                className="px-2 py-0.5 rounded-md hover:bg-white/[0.07] hover:text-[#f4f4f6] flex items-center gap-1 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                <span>Clear</span>
              </button>
              <button
                type="button"
                onClick={() => onSetThreadExpanded(false)}
                title="Collapse thread"
                className="p-1 rounded-md hover:bg-white/[0.07] hover:text-[#f4f4f6] transition-colors cursor-pointer"
              >
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Scrollable Full Messages & Archived Reports */}
          <div
            ref={threadScrollRef}
            className="p-3.5 overflow-y-auto space-y-3 text-xs select-text"
          >
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${
                  msg.role === "user" ? "items-end" : "items-start"
                }`}
              >
                {msg.role === "user" ? (
                  <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-white/[0.1] border border-white/[0.12] px-3 py-1.5 text-[#f4f4f6] leading-relaxed">
                    {msg.content}
                  </div>
                ) : (
                  <div className="w-full space-y-1.5">
                    {msg.toolBadges && msg.toolBadges.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {msg.toolBadges.map((b, idx) => (
                          <span
                            key={idx}
                            className="px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/[0.08] font-mono text-[9.5px] text-[#a1a1aa]"
                          >
                            {b}
                          </span>
                        ))}
                      </div>
                    )}

                    {(msg.content || msg.isStreaming) && (
                      <div className="text-[#e4e4e7] leading-relaxed whitespace-pre-wrap">
                        {msg.content}
                        {msg.isStreaming && (
                          <span className="inline-block w-1.5 h-3 bg-[#00d2ff] ml-1 align-middle animate-pulse" />
                        )}
                      </div>
                    )}

                    {msg.report && (
                      <DiagnosticReportCard
                        report={msg.report}
                        variant="thread"
                        onOpenStandalone={() => onOpenDiagnosticReport(msg.report!)}
                      />
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 2. Compact Copilot Reply-Only Floating Bubble (when thread is collapsed) */}
      {shouldShowCompactReply && latestAssistantMsg && (
        <div className="mb-2 glass-surface rounded-2xl overflow-hidden animate-subtle-in no-print">
          <div className="px-3.5 pt-2 pb-1 flex items-center justify-between gap-2 text-[10px] text-[#a1a1aa]">
            <div className="flex items-center gap-2 font-mono min-w-0">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  voiceState === "speaking" || latestAssistantMsg.isStreaming || isStreamingText
                    ? "bg-[#00d2ff] animate-pulse"
                    : "bg-emerald-400"
                }`}
              />
              <span className="truncate">Copilot Reply</span>
              {latestAssistantMsg.toolBadges && latestAssistantMsg.toolBadges.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-white/[0.05] border border-white/[0.08] text-[9px] text-[#a1a1aa] truncate max-w-[200px]">
                  {latestAssistantMsg.toolBadges[latestAssistantMsg.toolBadges.length - 1]}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowLatestReplyBubble(false)}
              title="Dismiss reply preview"
              aria-label="Dismiss reply preview"
              className="p-0.5 rounded-md text-[#71717a] hover:text-[#f4f4f6] hover:bg-white/[0.07] transition-colors cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div
            ref={replyScrollRef}
            className="px-3.5 pb-2.5 max-h-[128px] overflow-y-auto space-y-2 text-xs select-text"
          >
            {latestAssistantMsg.content ? (
              <div className="text-[#e4e4e7] leading-relaxed whitespace-pre-wrap">
                {latestAssistantMsg.content}
                {latestAssistantMsg.isStreaming && (
                  <span className="inline-block w-1.5 h-3 bg-[#00d2ff] ml-1 align-middle animate-pulse" />
                )}
              </div>
            ) : latestAssistantMsg.isStreaming ? (
              <div className="flex items-center gap-2 text-[#a1a1aa] text-[11.5px]">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#00d2ff]" />
                <span>Analyzing hyperspectral telemetry...</span>
              </div>
            ) : null}

            {latestAssistantMsg.report && (
              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/[0.07]">
                <span className="flex items-center gap-1.5 text-[10.5px] text-[#a1a1aa] truncate">
                  <FileText className="w-3.5 h-3.5 text-[#00d2ff] shrink-0" />
                  <span className="truncate">
                    {ensureRomanScript(latestAssistantMsg.report.title)}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => onOpenDiagnosticReport(latestAssistantMsg.report!)}
                  className="px-2 py-0.5 rounded-md bg-[#00d2ff]/12 hover:bg-[#00d2ff]/22 border border-[#00d2ff]/30 text-[10px] font-medium text-[#00d2ff] shrink-0 transition-colors cursor-pointer"
                >
                  Open Report
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Disappearing Whisper-Subtle Prompt Chips (only on parcel select before first turn) */}
      {showIdleChips && (
        <div className="mb-2 flex items-center justify-center flex-wrap gap-1.5 animate-subtle-in no-print">
          {IDLE_PROMPT_CHIPS.map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => sendTextMessage(chip)}
              className="glass-surface px-3 py-1 rounded-full text-[11px] text-[#a1a1aa] hover:text-[#f4f4f6] hover:border-white/20 transition-all cursor-pointer"
            >
              {chip}
            </button>
          ))}
        </div>
      )}

      {/* Primary 52px Spotlight Voice & Chat Bar */}
      <form
        onSubmit={handleSubmit}
        className={`glass-surface h-[52px] rounded-2xl px-2 flex items-center gap-2 transition-all no-print ${
          isRecording ? "border-white/25 shadow-[0_0_24px_rgba(0,210,255,0.16)]" : ""
        }`}
      >
        {/* 1. Push-to-Talk Mic Button */}
        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            e.currentTarget.setPointerCapture?.(e.pointerId);
            handlePttStart();
          }}
          onPointerUp={(e) => {
            e.preventDefault();
            handlePttEnd();
          }}
          onPointerCancel={() => handlePttEnd()}
          title={
            copilotStatus.liveVoiceConfigured
              ? "Hold to talk (or hold Spacebar)"
              : "Live Voice ready — configure GEMINI_API_KEY on Worker"
          }
          aria-label="Push to talk"
          className={`h-9 rounded-xl px-2.5 flex items-center gap-1.5 text-[11px] font-medium transition-all shrink-0 cursor-pointer select-none ${
            isRecording
              ? "bg-[#00d2ff]/20 border border-[#00d2ff]/55 text-[#f4f4f6]"
              : voiceState === "connecting" || voiceState === "processing"
              ? "glass-elevated text-[#a1a1aa]"
              : "bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] text-[#e4e4e7]"
          }`}
        >
          {voiceState === "connecting" || voiceState === "processing" ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#00d2ff]" />
          ) : (
            <Mic className={`w-3.5 h-3.5 ${isRecording ? "text-[#00d2ff]" : "text-[#e4e4e7]"}`} />
          )}
          <span className="hidden sm:inline">
            {isRecording ? "Listening" : voiceState === "speaking" ? "Interrupt" : "Hold"}
          </span>
        </button>

        {/* 2. Text Input OR Active Recording 24-Bar Waveform + Live Caption */}
        {isRecording ? (
          <div className="flex-1 min-w-0 flex items-center gap-2.5 px-1">
            <canvas
              ref={waveCanvasRef}
              className="w-[104px] h-[22px] shrink-0"
            />
            <span className="truncate text-xs text-[#f4f4f6]/90 font-normal">
              {liveUserCaption || "Listening... release to send"}
            </span>
          </div>
        ) : (
          <div className="flex-1 min-w-0 flex items-center gap-2">
            <input
              ref={inputRef}
              type="text"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              placeholder="Ask anything, or hold Space to talk..."
              className="flex-1 min-w-0 bg-transparent text-[13px] text-[#f4f4f6] placeholder-[#71717a] focus:outline-none select-text"
            />

            {/* Subtle Coordinate Grounding Pill when a parcel is selected */}
            {selectedCoord && (
              <span
                className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/[0.08] font-mono text-[10px] text-[#a1a1aa] tabular-nums shrink-0"
                title="Active parcel telemetry synced silently"
              >
                {Math.abs(selectedCoord.lat).toFixed(2)}°{selectedCoord.lat >= 0 ? "N" : "S"},{" "}
                {Math.abs(selectedCoord.lon).toFixed(2)}°{selectedCoord.lon >= 0 ? "E" : "W"}
              </span>
            )}
          </div>
        )}

        {/* 3. Speaker Mute Toggle */}
        <button
          type="button"
          onClick={handleToggleMute}
          title={isMuted ? "Unmute voice output" : "Mute voice output"}
          aria-label={isMuted ? "Unmute voice output" : "Mute voice output"}
          className={`w-8 h-8 rounded-xl flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
            isMuted
              ? "text-[#71717a] hover:text-[#f4f4f6] hover:bg-white/[0.06]"
              : voiceState === "speaking"
              ? "text-[#00d2ff] bg-[#00d2ff]/10"
              : "text-[#a1a1aa] hover:text-[#f4f4f6] hover:bg-white/[0.06]"
          }`}
        >
          {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
        </button>

        {/* 4. Send Button (when typing) */}
        {inputValue.trim().length > 0 && (
          <button
            type="submit"
            disabled={isStreamingText}
            title="Send message"
            aria-label="Send message"
            className="w-8 h-8 rounded-xl bg-[#e4e4e7] hover:bg-white text-[#08090c] flex items-center justify-center transition-colors shrink-0 disabled:opacity-50 cursor-pointer"
          >
            {isStreamingText ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ArrowUp className="w-4 h-4" />
            )}
          </button>
        )}

        {/* 5. Explicit Expand/Collapse Thread Button */}
        <button
          type="button"
          disabled={messages.length === 0}
          onClick={() => onSetThreadExpanded(!isThreadExpanded)}
          title={
            messages.length === 0
              ? "Start a conversation"
              : isThreadExpanded
              ? "Collapse thread"
              : `Expand thread (${messages.length})`
          }
          aria-label={isThreadExpanded ? "Collapse thread" : "Expand thread"}
          className={`relative w-8 h-8 rounded-xl flex items-center justify-center transition-colors shrink-0 disabled:opacity-30 cursor-pointer ${
            isThreadExpanded
              ? "glass-elevated text-[#f4f4f6]"
              : "bg-white/[0.06] hover:bg-white/[0.11] text-[#a1a1aa] hover:text-[#f4f4f6]"
          }`}
        >
          {isThreadExpanded ? (
            <ChevronDown className="w-4 h-4" />
          ) : (
            <ChevronUp className="w-4 h-4" />
          )}
          {!isThreadExpanded && messages.length > 0 && (
            <span className="absolute -top-1 -right-1 min-w-[14px] h-[14px] px-1 rounded-full bg-[#00d2ff] text-[#08090c] font-mono text-[8.5px] font-bold flex items-center justify-center leading-none">
              {messages.length}
            </span>
          )}
        </button>
      </form>
    </div>
  );
};
