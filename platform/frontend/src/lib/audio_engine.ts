/**
 * audio_engine.ts - Low-Latency Browser Audio Engine for Gemini Live Push-to-Talk
 *
 * - Captures microphone audio via AudioWorklet, downsampling to 16kHz mono 16-bit PCM
 * - Streams ~50ms PCM frames + real-time RMS energy for reactive 24-bar waveform UI
 * - Schedules gapless 24kHz PCM playback with instant interrupt & 1-click mute GainNode
 */

const WORKLET_PROCESSOR_CODE = `
class Pcm16kCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.targetRate = (options && options.processorOptions && options.processorOptions.targetRate) || 16000;
    this.ratio = sampleRate / this.targetRate;
    this.readPos = 0;
    this.buffer = [];
    this.chunkSamples = 800; // 50ms at 16kHz
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) {
      return true;
    }
    const channel = input[0];

    // Linear interpolation downsample to 16kHz
    while (this.readPos < channel.length) {
      const idx0 = Math.floor(this.readPos);
      const idx1 = Math.min(channel.length - 1, idx0 + 1);
      const frac = this.readPos - idx0;
      const sample = channel[idx0] + (channel[idx1] - channel[idx0]) * frac;
      this.buffer.push(sample);
      this.readPos += this.ratio;
    }
    this.readPos -= channel.length;

    while (this.buffer.length >= this.chunkSamples) {
      const slice = this.buffer.splice(0, this.chunkSamples);
      const pcm = new Int16Array(slice.length);
      let sumSq = 0;
      for (let i = 0; i < slice.length; i++) {
        const s = Math.max(-1, Math.min(1, slice[i]));
        sumSq += s * s;
        pcm[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
      }
      const rms = Math.sqrt(sumSq / slice.length);
      this.port.postMessage({ pcm: pcm.buffer, rms }, [pcm.buffer]);
    }
    return true;
  }
}
registerProcessor("pcm-16k-capture", Pcm16kCaptureProcessor);
`;

export function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToInt16Array(base64: string): Int16Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer);
}

export interface CaptureCallbacks {
  onPcmChunk: (base64Pcm16k: string, rms: number) => void;
  onError?: (err: Error) => void;
}

export class VoiceAudioEngine {
  private captureCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private workletBlobUrl: string | null = null;
  private isCapturing = false;
  private captureSessionId = 0;

  private playbackCtx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private nextStartTime = 0;
  private activeSources: Set<AudioBufferSourceNode> = new Set();
  private muted = false;
  private onPlaybackIdle?: () => void;

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.gainNode && this.playbackCtx) {
      this.gainNode.gain.setTargetAtTime(muted ? 0 : 1, this.playbackCtx.currentTime, 0.01);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setOnPlaybackIdle(cb: (() => void) | undefined): void {
    this.onPlaybackIdle = cb;
  }

  public isPlaying(): boolean {
    return this.activeSources.size > 0;
  }

  public async startCapture(callbacks: CaptureCallbacks): Promise<void> {
    if (this.isCapturing) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Microphone capture is not supported in this browser.");
    }

    const sessionId = ++this.captureSessionId;

    // Interrupt any currently playing Gemini audio immediately on PTT press
    this.stopPlayback();

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    if (sessionId !== this.captureSessionId) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    this.mediaStream = stream;

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
    if (sessionId !== this.captureSessionId) {
      stream.getTracks().forEach((t) => t.stop());
      this.mediaStream = null;
      void ctx.close().catch(() => {});
      return;
    }
    this.captureCtx = ctx;

    const src = ctx.createMediaStreamSource(stream);
    this.sourceNode = src;

    if (ctx.audioWorklet && typeof AudioWorkletNode !== "undefined") {
      const blob = new Blob([WORKLET_PROCESSOR_CODE], { type: "application/javascript" });
      const blobUrl = URL.createObjectURL(blob);
      this.workletBlobUrl = blobUrl;
      await ctx.audioWorklet.addModule(blobUrl);
      if (sessionId !== this.captureSessionId) {
        this.stopCapture();
        return;
      }

      const node = new AudioWorkletNode(ctx, "pcm-16k-capture", {
        processorOptions: { targetRate: 16000 },
      });
      node.port.onmessage = (event) => {
        if (!this.isCapturing || sessionId !== this.captureSessionId) return;
        const { pcm, rms } = event.data as { pcm: ArrayBuffer; rms: number };
        callbacks.onPcmChunk(arrayBufferToBase64(pcm), rms);
      };
      src.connect(node);
      // Connect through muted gain so Safari/Chromium ticks the worklet cleanly without feedback
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      node.connect(silentGain);
      silentGain.connect(ctx.destination);
      this.workletNode = node;
    } else {
      // Fallback for older browsers without AudioWorklet
      const processor = ctx.createScriptProcessor(2048, 1, 1);
      const ratio = ctx.sampleRate / 16000;
      processor.onaudioprocess = (ev) => {
        if (!this.isCapturing || sessionId !== this.captureSessionId) return;
        const input = ev.inputBuffer.getChannelData(0);
        const outLen = Math.floor(input.length / ratio);
        const pcm = new Int16Array(outLen);
        let sumSq = 0;
        for (let i = 0; i < outLen; i++) {
          const s = Math.max(-1, Math.min(1, input[Math.floor(i * ratio)] || 0));
          sumSq += s * s;
          pcm[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
        }
        const rms = outLen > 0 ? Math.sqrt(sumSq / outLen) : 0;
        callbacks.onPcmChunk(arrayBufferToBase64(pcm.buffer), rms);
      };
      src.connect(processor);
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);
      this.scriptNode = processor;
    }

    this.isCapturing = true;
  }

  public stopCapture(): void {
    this.captureSessionId += 1;
    this.isCapturing = false;
    try {
      this.workletNode?.disconnect();
      this.scriptNode?.disconnect();
      this.sourceNode?.disconnect();
    } catch {
      // ignore disconnect errors
    }
    this.workletNode = null;
    this.scriptNode = null;
    this.sourceNode = null;

    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => t.stop());
      this.mediaStream = null;
    }
    if (this.captureCtx) {
      void this.captureCtx.close().catch(() => {});
      this.captureCtx = null;
    }
    if (this.workletBlobUrl) {
      URL.revokeObjectURL(this.workletBlobUrl);
      this.workletBlobUrl = null;
    }
  }

  private ensurePlaybackContext(): AudioContext {
    if (!this.playbackCtx || this.playbackCtx.state === "closed") {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.playbackCtx = new AudioCtx({ sampleRate: 24000 });
      this.gainNode = this.playbackCtx.createGain();
      this.gainNode.gain.value = this.muted ? 0 : 1;
      this.gainNode.connect(this.playbackCtx.destination);
      this.nextStartTime = this.playbackCtx.currentTime;
    }
    if (this.playbackCtx.state === "suspended") {
      void this.playbackCtx.resume().catch(() => {});
    }
    return this.playbackCtx;
  }

  /**
   * Schedules incoming base64 24kHz mono 16-bit PCM seamlessly onto the AudioContext timeline.
   */
  public enqueuePcm24k(base64Audio: string): void {
    const ctx = this.ensurePlaybackContext();
    if (!this.gainNode) return;

    const pcm16 = base64ToInt16Array(base64Audio);
    if (pcm16.length === 0) return;

    const float32 = new Float32Array(pcm16.length);
    for (let i = 0; i < pcm16.length; i++) {
      float32[i] = pcm16[i] / 32768;
    }

    const audioBuffer = ctx.createBuffer(1, float32.length, 24000);
    audioBuffer.copyToChannel(float32, 0);

    const src = ctx.createBufferSource();
    src.buffer = audioBuffer;
    src.connect(this.gainNode);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.015, this.nextStartTime);
    src.start(startAt);
    this.nextStartTime = startAt + audioBuffer.duration;

    this.activeSources.add(src);
    src.onended = () => {
      this.activeSources.delete(src);
      if (this.activeSources.size === 0) {
        this.onPlaybackIdle?.();
      }
    };
  }

  public stopPlayback(): void {
    this.activeSources.forEach((src) => {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // already stopped
      }
    });
    this.activeSources.clear();
    if (this.playbackCtx) {
      this.nextStartTime = this.playbackCtx.currentTime;
    }
  }

  public dispose(): void {
    this.stopCapture();
    this.stopPlayback();
    if (this.playbackCtx) {
      void this.playbackCtx.close().catch(() => {});
      this.playbackCtx = null;
      this.gainNode = null;
    }
  }
}
