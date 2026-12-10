/**
 * gemini_live_client.ts - Browser WebSocket Client for /api/copilot/live-ws
 *
 * Implements:
 * - Lazy persistent session with transparent reconnect
 * - Manual Push-to-Talk turn signaling (activityStart / activityEnd)
 * - Silent telemetry context sync (turnComplete: false)
 * - Streaming Roman-script Hinglish transcript filter (0% Devanagari)
 * - Bidirectional WebGIS toolCall -> toolResponse bridge
 */

import { LiveVoiceState, WebGISToolCall } from "../types/copilot";
import { VoiceAudioEngine } from "./audio_engine";
import { ensureRomanScript } from "./hinglish_transliterate";
import { getCopilotLiveWsUrl } from "./api";

export interface GeminiLiveCallbacks {
  onStateChange: (state: LiveVoiceState) => void;
  onRmsLevel: (rms: number) => void;
  onInputTranscript: (deltaText: string, isFinal: boolean) => void;
  onOutputTranscript: (deltaText: string, isFinal: boolean) => void;
  onToolCall: (call: WebGISToolCall) => Promise<Record<string, unknown>>;
  onTurnComplete?: () => void;
  onError: (message: string) => void;
}

export class GeminiLiveClient {
  private ws: WebSocket | null = null;
  private setupReady = false;
  private connectPromise: Promise<void> | null = null;
  private audioEngine: VoiceAudioEngine;
  private callbacks: GeminiLiveCallbacks;

  private latestContextText = "";
  private contextVersion = 0;
  private lastSentContextVersion = -1;
  private priorHistoryText = "";
  private priorHistorySentOnSession = false;
  private currentState: LiveVoiceState = "idle";
  private pttActive = false;
  private isRecording = false;
  private activityStartedOnServer = false;
  private pttSessionId = 0;
  private turnEpoch = 0;
  private modelTurnActive = false;
  private ignoringStaleModelOutput = false;
  private staleBarrierTimer: number | null = null;
  private suppressAudioForTurn = false;
  private awaitingToolFollowUp = false;
  private activeInputCaption = "";
  private activeOutputCaption = "";

  constructor(callbacks: GeminiLiveCallbacks) {
    this.callbacks = callbacks;
    this.audioEngine = new VoiceAudioEngine();
    this.audioEngine.setOnPlaybackIdle(() => {
      if (!this.isRecording && !this.pttActive && this.currentState === "speaking") {
        this.setState("idle");
      }
    });
  }

  private setState(next: LiveVoiceState): void {
    this.currentState = next;
    this.callbacks.onStateChange(next);
  }

  private clearStaleBarrier(): void {
    this.ignoringStaleModelOutput = false;
    if (this.staleBarrierTimer !== null) {
      window.clearTimeout(this.staleBarrierTimer);
      this.staleBarrierTimer = null;
    }
  }

  private armStaleBarrier(): void {
    this.clearStaleBarrier();
    this.ignoringStaleModelOutput = true;
    // Safety fallback: if the server drops an interrupted turn without sending
    // `interrupted` or an old `turnComplete`, release the barrier after 750ms
    // (recording itself still blocks model output for as long as Space is held).
    this.staleBarrierTimer = window.setTimeout(() => {
      this.ignoringStaleModelOutput = false;
      this.staleBarrierTimer = null;
    }, 750);
  }

  public setMuted(muted: boolean): void {
    this.audioEngine.setMuted(muted);
  }

  /**
   * Stores serialized prior conversation turns so a freshly opened/reconnected
   * Gemini Live WebSocket session preserves continuity from a persisted thread.
   */
  public setConversationHistory(serializedHistory: string): void {
    this.priorHistoryText = serializedHistory.trim();
  }

  /**
   * Updates the latest WebGIS telemetry & map context WITHOUT triggering generation.
   */
  public syncContextSilently(serializedContext: string): void {
    if (serializedContext === this.latestContextText) return;
    this.latestContextText = serializedContext;
    this.contextVersion += 1;
    // If an active idle session is open, keep voice context warm without triggering a turn
    if (
      this.ws &&
      this.ws.readyState === WebSocket.OPEN &&
      this.setupReady &&
      !this.isRecording &&
      !this.pttActive &&
      !this.modelTurnActive &&
      !this.awaitingToolFollowUp &&
      !this.ignoringStaleModelOutput &&
      this.currentState === "idle"
    ) {
      this.flushSilentContextIfDirty();
    }
  }

  private flushSilentContextIfDirty(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.setupReady) return;
    const needsHistory = !this.priorHistorySentOnSession && this.priorHistoryText.length > 0;
    const needsContext =
      this.contextVersion !== this.lastSentContextVersion && Boolean(this.latestContextText);
    if (!needsHistory && !needsContext) return;

    const sections: string[] = [];
    if (needsHistory) {
      sections.push(this.priorHistoryText);
      this.priorHistorySentOnSession = true;
    }
    if (this.latestContextText) {
      this.lastSentContextVersion = this.contextVersion;
      sections.push(`[SILENT_TELEMETRY_CONTEXT_UPDATE]\n${this.latestContextText}`);
    }

    this.ws.send(
      JSON.stringify({
        clientContent: {
          turns: [
            {
              role: "user",
              parts: [
                {
                  text: sections.join("\n\n"),
                },
              ],
            },
          ],
          turnComplete: false,
        },
      })
    );
  }

  private async ensureConnected(): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.setupReady) {
      return;
    }
    if (this.connectPromise) {
      return this.connectPromise;
    }

    this.setState("connecting");

    this.connectPromise = new Promise<void>((resolve, reject) => {
      const url = getCopilotLiveWsUrl();
      let settled = false;
      const ws = new WebSocket(url);
      this.ws = ws;
      this.setupReady = false;
      this.lastSentContextVersion = -1;
      this.priorHistorySentOnSession = false;

      const timeoutId = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          this.connectPromise = null;
          ws.close();
          reject(new Error("Timed out connecting to Gemini Live voice relay."));
        }
      }, 10000);

      ws.onmessage = async (event) => {
        try {
          const text =
            typeof event.data === "string"
              ? event.data
              : event.data instanceof Blob
              ? await event.data.text()
              : new TextDecoder("utf-8").decode(event.data);
          const msg = JSON.parse(text);

          if (msg.setupComplete && !settled) {
            settled = true;
            window.clearTimeout(timeoutId);
            this.setupReady = true;
            this.connectPromise = null;
            resolve();
            return;
          }

          await this.handleServerMessage(msg);
        } catch (err) {
          console.warn("Gemini Live message parse warning:", err);
        }
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timeoutId);
          this.connectPromise = null;
          reject(new Error("Live Voice connection failed — ensure GEMINI_API_KEY is configured on Worker."));
        }
      };

      ws.onclose = () => {
        this.setupReady = false;
        this.ws = null;
        this.connectPromise = null;
        this.activityStartedOnServer = false;
        this.modelTurnActive = false;
        this.priorHistorySentOnSession = false;
        this.clearStaleBarrier();
        if (!settled) {
          settled = true;
          window.clearTimeout(timeoutId);
          reject(new Error("Live Voice relay closed before setup completed."));
        }
        if (this.isRecording || this.pttActive) {
          this.audioEngine.stopCapture();
          this.isRecording = false;
          this.pttActive = false;
          this.setState("idle");
        }
        if (this.awaitingToolFollowUp || this.activeOutputCaption) {
          this.awaitingToolFollowUp = false;
          if (this.activeOutputCaption) {
            this.callbacks.onOutputTranscript("", true);
            this.activeOutputCaption = "";
          }
          this.callbacks.onTurnComplete?.();
        }
      };
    });

    return this.connectPromise;
  }

  private async handleServerMessage(msg: any): Promise<void> {
    // 0. Handle server-side tool call cancellation (sent when user interrupts mid-tool)
    if (msg.toolCallCancellation) {
      this.awaitingToolFollowUp = false;
      this.modelTurnActive = false;
      this.clearStaleBarrier();
      return;
    }

    // 1. Handle Bidirectional WebGIS Tool Calls
    if (msg.toolCall && Array.isArray(msg.toolCall.functionCalls)) {
      if (this.isRecording || this.ignoringStaleModelOutput) {
        // Drop stale tool calls belonging to an interrupted turn
        return;
      }
      const epoch = this.turnEpoch;
      this.modelTurnActive = true;
      this.awaitingToolFollowUp = true;
      const functionResponses: Array<{ id?: string; name: string; response: Record<string, unknown> }> = [];
      for (const fc of msg.toolCall.functionCalls) {
        if (epoch !== this.turnEpoch || this.isRecording || this.ignoringStaleModelOutput) {
          return;
        }
        const call: WebGISToolCall = {
          id: fc.id,
          name: fc.name,
          args: fc.args || {},
        };
        try {
          const result = await this.callbacks.onToolCall(call);
          functionResponses.push({
            id: fc.id,
            name: fc.name,
            response: result,
          });
        } catch (err: any) {
          functionResponses.push({
            id: fc.id,
            name: fc.name,
            response: { ok: false, error: err?.message || "Tool execution failed" },
          });
        }
      }

      if (
        epoch === this.turnEpoch &&
        !this.isRecording &&
        !this.ignoringStaleModelOutput &&
        this.ws &&
        this.ws.readyState === WebSocket.OPEN
      ) {
        this.ws.send(
          JSON.stringify({
            toolResponse: {
              functionResponses,
            },
          })
        );
      }
      return;
    }

    const sc = msg.serverContent;
    if (!sc) return;

    // 2. Interruption handling (server acknowledges barge-in and stops old turn)
    if (sc.interrupted) {
      this.clearStaleBarrier();
      this.modelTurnActive = false;
      this.awaitingToolFollowUp = false;
      this.audioEngine.stopPlayback();
      if (!this.isRecording && !this.pttActive && this.currentState === "speaking") {
        this.setState("idle");
      }
      return;
    }

    // 3. Input ASR transcript -> strictly Roman Hinglish
    if (sc.inputTranscription && typeof sc.inputTranscription.text === "string") {
      const roman = ensureRomanScript(sc.inputTranscription.text);
      if (roman) {
        this.activeInputCaption += roman;
        this.callbacks.onInputTranscript(roman, false);
      }
    }

    // Gate all model output (audio & assistant transcript) while recording or draining
    // in-flight frames from an interrupted turn so old speech never bleeds into the new turn.
    const blockModelOutput = this.isRecording || this.ignoringStaleModelOutput;

    // 4. Output ASR transcript -> strictly Roman Hinglish
    if (!blockModelOutput && sc.outputTranscription && typeof sc.outputTranscription.text === "string") {
      this.modelTurnActive = true;
      const roman = ensureRomanScript(sc.outputTranscription.text);
      if (roman) {
        this.activeOutputCaption += roman;
        this.callbacks.onOutputTranscript(roman, false);
      }
    }

    // 5. Audio 24kHz PCM parts & optional text parts
    const parts = sc.modelTurn?.parts || [];
    if (!blockModelOutput && parts.length > 0) {
      this.modelTurnActive = true;
      for (const part of parts) {
        if (
          !this.suppressAudioForTurn &&
          part?.inlineData?.data &&
          String(part.inlineData.mimeType || "").startsWith("audio/pcm")
        ) {
          this.setState("speaking");
          this.audioEngine.enqueuePcm24k(part.inlineData.data);
        }
      }
    }

    // 6. Turn complete
    if (sc.turnComplete) {
      if (this.ignoringStaleModelOutput) {
        // This turnComplete belongs to the interrupted previous turn — clear barrier silently
        this.clearStaleBarrier();
        this.modelTurnActive = false;
        this.awaitingToolFollowUp = false;
        return;
      }
      if (this.isRecording) {
        // Stale turnComplete arriving while the user is actively recording a new turn
        this.modelTurnActive = false;
        this.awaitingToolFollowUp = false;
        return;
      }
      if (this.awaitingToolFollowUp && !this.activeOutputCaption) {
        // Intermediate turnComplete immediately following a toolCall before toolResponse reply arrives
        this.awaitingToolFollowUp = false;
        return;
      }
      this.modelTurnActive = false;
      this.awaitingToolFollowUp = false;
      if (this.activeInputCaption) {
        this.callbacks.onInputTranscript("", true);
        this.activeInputCaption = "";
      }
      if (this.activeOutputCaption) {
        this.callbacks.onOutputTranscript("", true);
        this.activeOutputCaption = "";
      }
      if (this.suppressAudioForTurn || !this.audioEngine.isPlaying()) {
        this.setState("idle");
      }
      this.callbacks.onTurnComplete?.();
    }
  }

  public async startPushToTalk(): Promise<void> {
    if (this.pttActive || this.isRecording) return;

    this.pttActive = true;
    const sessionId = ++this.pttSessionId;
    this.turnEpoch += 1;

    const wasServerTurnActive = this.modelTurnActive || this.awaitingToolFollowUp;
    // Immediately silence any playing audio and drop in-flight frames from an interrupted turn
    this.audioEngine.stopPlayback();
    if (wasServerTurnActive) {
      this.armStaleBarrier();
    } else {
      this.clearStaleBarrier();
    }

    this.suppressAudioForTurn = false;
    this.awaitingToolFollowUp = false;
    this.activeInputCaption = "";
    this.activeOutputCaption = "";

    try {
      await this.ensureConnected();
    } catch (err: any) {
      if (sessionId === this.pttSessionId) {
        this.pttActive = false;
        this.clearStaleBarrier();
        this.setState("idle");
        this.callbacks.onError(err?.message || "Unable to start Live Voice.");
      }
      return;
    }

    // Abort cleanly if the user already released Spacebar while connecting
    if (!this.pttActive || sessionId !== this.pttSessionId) {
      return;
    }

    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.pttActive = false;
      this.setState("idle");
      return;
    }

    // Never inject clientContent right before activityStart when interrupting an active server turn
    if (!wasServerTurnActive && !this.ignoringStaleModelOutput) {
      this.flushSilentContextIfDirty();
    }

    try {
      this.isRecording = true;
      this.setState("recording");

      // Signal manual user speech start (triggers START_OF_ACTIVITY_INTERRUPTS on Gemini Live)
      this.ws.send(JSON.stringify({ realtimeInput: { activityStart: {} } }));
      this.activityStartedOnServer = true;

      await this.audioEngine.startCapture({
        onPcmChunk: (base64Pcm16k, rms) => {
          if (!this.isRecording || sessionId !== this.pttSessionId) return;
          this.callbacks.onRmsLevel(rms);
          if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(
              JSON.stringify({
                realtimeInput: {
                  audio: {
                    mimeType: "audio/pcm;rate=16000",
                    data: base64Pcm16k,
                  },
                },
              })
            );
          }
        },
        onError: (err) => {
          this.callbacks.onError(err.message);
        },
      });

      // If user released Spacebar while getUserMedia / AudioWorklet was initializing, stop capture immediately
      if (!this.pttActive || !this.isRecording || sessionId !== this.pttSessionId) {
        this.audioEngine.stopCapture();
      }
    } catch (err: any) {
      this.pttActive = false;
      this.isRecording = false;
      this.audioEngine.stopCapture();
      if (this.activityStartedOnServer && this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.activityStartedOnServer = false;
        this.ws.send(JSON.stringify({ realtimeInput: { activityEnd: {} } }));
      }
      this.setState("idle");
      this.callbacks.onError(err?.message || "Microphone access denied.");
    }
  }

  public endPushToTalk(): void {
    if (!this.pttActive && !this.isRecording) return;
    this.pttActive = false;
    this.pttSessionId += 1;
    this.isRecording = false;
    this.audioEngine.stopCapture();
    this.callbacks.onRmsLevel(0);

    if (this.activityStartedOnServer) {
      this.activityStartedOnServer = false;
      if (this.ws && this.ws.readyState === WebSocket.OPEN && this.setupReady) {
        this.ws.send(JSON.stringify({ realtimeInput: { activityEnd: {} } }));
        this.modelTurnActive = true;
        this.setState("processing");
      } else {
        this.setState("idle");
      }
    } else {
      this.setState("idle");
    }
  }

  /**
   * Sends a typed text turn over the persistent Gemini 4 Live WebSocket session.
   * By default suppresses audio playback so text chat streams silently via outputAudioTranscription.
   */
  public async sendTextTurn(
    text: string,
    options?: { playAudio?: boolean }
  ): Promise<void> {
    const clean = text.trim();
    if (!clean) return;

    this.turnEpoch += 1;
    this.clearStaleBarrier();
    this.audioEngine.stopPlayback();
    await this.ensureConnected();

    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.setupReady) {
      throw new Error("Gemini 4 Live WebSocket is not open.");
    }

    const prefixSections: string[] = [];
    if (!this.priorHistorySentOnSession && this.priorHistoryText) {
      prefixSections.push(this.priorHistoryText);
      this.priorHistorySentOnSession = true;
    }
    if (this.latestContextText) {
      this.lastSentContextVersion = this.contextVersion;
      prefixSections.push(`[CURRENT_WEBGIS_CONTEXT]\n${this.latestContextText}`);
    }
    const embeddedText =
      prefixSections.length > 0
        ? `${prefixSections.join("\n\n")}\n\n[USER_MESSAGE]\n${clean}`
        : clean;
    this.suppressAudioForTurn = !(options?.playAudio ?? false);
    this.awaitingToolFollowUp = false;
    this.modelTurnActive = true;
    this.activeInputCaption = "";
    this.activeOutputCaption = "";
    this.setState("processing");

    this.ws.send(
      JSON.stringify({
        clientContent: {
          turns: [
            {
              role: "user",
              parts: [{ text: embeddedText }],
            },
          ],
          turnComplete: true,
        },
      })
    );
  }

  public stopPlayback(): void {
    this.audioEngine.stopPlayback();
  }

  /**
   * Resets the persistent WebSocket session (e.g. when the user clears the thread).
   */
  public resetSession(): void {
    this.pttActive = false;
    this.isRecording = false;
    this.activityStartedOnServer = false;
    this.pttSessionId += 1;
    this.turnEpoch += 1;
    this.modelTurnActive = false;
    this.clearStaleBarrier();
    this.setupReady = false;
    this.connectPromise = null;
    this.lastSentContextVersion = -1;
    this.priorHistoryText = "";
    this.priorHistorySentOnSession = false;
    this.awaitingToolFollowUp = false;
    this.activeInputCaption = "";
    this.activeOutputCaption = "";
    this.audioEngine.stopCapture();
    this.audioEngine.stopPlayback();
    if (this.ws) {
      try {
        this.ws.close(1000, "Session reset");
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.setState("idle");
  }

  public dispose(): void {
    this.pttActive = false;
    this.isRecording = false;
    this.activityStartedOnServer = false;
    this.pttSessionId += 1;
    this.clearStaleBarrier();
    this.audioEngine.dispose();
    if (this.ws) {
      try {
        this.ws.close(1000, "Client unmounted");
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }
}
