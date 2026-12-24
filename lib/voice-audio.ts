export type SpeechPlaybackState = "idle" | "playing" | "paused";
export const VOICE_AUDIO_SETTLE_MS = 600;

export function isSubstantiveVoiceTranscript(text: string): boolean {
  const normalized = text.trim().replace(/[.!?,。！？\s]+/gu, "");
  if (!/[\p{L}\p{M}]{2,}/u.test(normalized)) return false;
  return !/^(?:uh+|um+|hmm+|আঃ|উম+)$/iu.test(normalized);
}

export type VoiceSelection = {
  voice: SpeechSynthesisVoice | null;
  usedFallbackRemote: boolean;
};

/**
 * Compute root-mean-square amplitude in [0, 1] for a PCM float frame.
 */
export function computeFrameRms(samples: Float32Array): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i];
    sum += s * s;
  }
  return Math.sqrt(sum / samples.length);
}

/**
 * Downsample mono Float32 PCM chunks from `sourceSampleRate` to 16 kHz 16-bit WAV.
 */
export function encodeWav16kMono(
  chunks: Float32Array[],
  sourceSampleRate: number,
): Blob {
  if (!Number.isFinite(sourceSampleRate) || sourceSampleRate <= 0)
    throw new RangeError("Source sample rate must be a positive finite number.");
  let totalSamples = 0;
  for (const chunk of chunks) totalSamples += chunk.length;

  const targetRate = 16000;
  const ratio = sourceSampleRate > 0 ? sourceSampleRate / targetRate : 1;
  const outputLength = Math.max(1, Math.floor(totalSamples / ratio));

  // Flatten source chunks once for fast linear interpolation.
  const source = new Float32Array(totalSamples);
  let writeOffset = 0;
  for (const chunk of chunks) {
    source.set(chunk, writeOffset);
    writeOffset += chunk.length;
  }

  const buffer = new ArrayBuffer(44 + outputLength * 2);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) {
      view.setUint8(offset + i, value.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + outputLength * 2, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(36, "data");
  view.setUint32(40, outputLength * 2, true);

  let bytePos = 44;
  for (let i = 0; i < outputLength; i += 1) {
    const srcIndex = i * ratio;
    const idx0 = Math.min(totalSamples - 1, Math.floor(srcIndex));
    const idx1 = Math.min(totalSamples - 1, idx0 + 1);
    const frac = srcIndex - idx0;
    const sample =
      totalSamples > 0
        ? source[idx0] * (1 - frac) + source[idx1] * frac
        : 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(
      bytePos,
      clamped < 0
        ? Math.round(clamped * 0x8000)
        : Math.round(clamped * 0x7fff),
      true,
    );
    bytePos += 2;
  }

  return new Blob([buffer], { type: "audio/wav" });
}

export type VadDetectorOptions = {
  sampleRate: number;
  preRollMs?: number;
  silenceMs?: number;
  minSpeechMs?: number;
  maxTurnMs?: number;
  onSpeechStart?: (isBargeIn: boolean) => void;
  onLevel?: (level: number) => void;
  onUtterance: (wavBlob: Blob) => void;
};

/**
 * Adaptive Voice Activity Detection & turn detector over real microphone PCM frames.
 * Maintains a pre-roll buffer so initial syllables are preserved without false triggers.
 */
export class VadTurnDetector {
  private noiseFloor = 0.008;
  private speaking = false;
  private speechMs = 0;
  private silenceMs = 0;
  private consecutiveActive = 0;
  private preRoll: Float32Array[] = [];
  private preRollSamples = 0;
  private utteranceChunks: Float32Array[] = [];
  private utteranceMs = 0;
  private muted = false;
  private paused = false;
  private processing = false;
  private aiSpeaking = false;

  private readonly preRollMaxSamples: number;
  private readonly silenceThresholdMs: number;
  private readonly minSpeechMs: number;
  private readonly maxTurnMs: number;

  constructor(private readonly options: VadDetectorOptions) {
    this.preRollMaxSamples = Math.round(
      ((options.preRollMs ?? 380) / 1000) * options.sampleRate,
    );
    this.silenceThresholdMs = options.silenceMs ?? 950;
    this.minSpeechMs = options.minSpeechMs ?? 280;
    this.maxTurnMs = options.maxTurnMs ?? 45000;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (muted) this.discardCurrent();
  }

  setPaused(paused: boolean) {
    this.paused = paused;
    if (paused) this.discardCurrent();
  }

  setProcessing(processing: boolean) {
    this.processing = processing;
    if (processing) this.discardCurrent();
  }

  setAiSpeaking(aiSpeaking: boolean) {
    this.aiSpeaking = aiSpeaking;
    if (aiSpeaking) this.discardCurrent();
  }

  discardCurrent() {
    this.speaking = false;
    this.speechMs = 0;
    this.silenceMs = 0;
    this.consecutiveActive = 0;
    this.utteranceChunks = [];
    this.utteranceMs = 0;
    this.preRoll = [];
    this.preRollSamples = 0;
    this.options.onLevel?.(0);
  }

  commitCurrent(): boolean {
    if (!this.speaking || this.utteranceChunks.length === 0) return false;
    const chunks = this.utteranceChunks;
    const duration = this.speechMs;
    this.discardCurrent();
    if (duration < this.minSpeechMs) return false;
    this.options.onUtterance(encodeWav16kMono(chunks, this.options.sampleRate));
    return true;
  }

  processFrame(frame: Float32Array) {
    if (this.muted || this.paused || this.processing || this.aiSpeaking) {
      this.options.onLevel?.(0);
      return;
    }

    const frameMs = (frame.length / this.options.sampleRate) * 1000;
    const rms = computeFrameRms(frame);
    const normalizedLevel = Math.min(1, rms / 0.14);
    this.options.onLevel?.(normalizedLevel);

    const startThreshold = Math.max(this.noiseFloor * 2.5, 0.016);
    const sustainThreshold = Math.max(this.noiseFloor * 1.9, 0.011);
    const copy = new Float32Array(frame);

    if (!this.speaking) {
      this.preRoll.push(copy);
      this.preRollSamples += copy.length;
      while (
        this.preRoll.length > 1 &&
        this.preRollSamples - this.preRoll[0].length >= this.preRollMaxSamples
      ) {
        const removed = this.preRoll.shift()!;
        this.preRollSamples -= removed.length;
      }

      if (rms >= startThreshold) {
        this.consecutiveActive += 1;
        if (this.consecutiveActive >= 2) {
          this.speaking = true;
          this.speechMs = frameMs * 2;
          this.silenceMs = 0;
          this.utteranceChunks = [...this.preRoll];
          this.utteranceMs = (this.preRollSamples / this.options.sampleRate) * 1000;
          this.preRoll = [];
          this.preRollSamples = 0;
          this.options.onSpeechStart?.(this.aiSpeaking);
        }
      } else {
        this.consecutiveActive = 0;
        // Slowly adapt noise floor during quiet periods.
        this.noiseFloor = this.noiseFloor * 0.94 + Math.min(rms, 0.03) * 0.06;
      }
      return;
    }

    this.utteranceChunks.push(copy);
    this.utteranceMs += frameMs;

    if (rms >= sustainThreshold) {
      this.speechMs += frameMs;
      this.silenceMs = 0;
    } else {
      this.silenceMs += frameMs;
    }

    if (
      this.silenceMs >= this.silenceThresholdMs ||
      this.utteranceMs >= this.maxTurnMs
    ) {
      const chunks = this.utteranceChunks;
      const validSpeechMs = this.speechMs;
      this.discardCurrent();
      if (validSpeechMs >= this.minSpeechMs && chunks.length > 0) {
        this.options.onUtterance(encodeWav16kMono(chunks, this.options.sampleRate));
      }
    }
  }
}

export function pickSpeechVoice(
  voices: SpeechSynthesisVoice[],
  language: "English" | "Bangla",
  preferredUri?: string,
): VoiceSelection {
  const uniqueVoices = deduplicateSpeechVoices(voices);
  const prefix = language === "Bangla" ? "bn" : "en";
  const matching = uniqueVoices.filter((v) =>
    v.lang.toLowerCase().startsWith(prefix),
  );
  if (!matching.length) {
    return { voice: null, usedFallbackRemote: false };
  }

  if (preferredUri) {
    const exact = matching.find((v) => v.voiceURI === preferredUri);
    if (exact) {
      return { voice: exact, usedFallbackRemote: !exact.localService };
    }
  }

  const localFirst = matching.find((v) => v.localService);
  if (localFirst) {
    return { voice: localFirst, usedFallbackRemote: false };
  }
  return { voice: matching[0], usedFallbackRemote: true };
}

export function deduplicateSpeechVoices(
  voices: SpeechSynthesisVoice[],
): SpeechSynthesisVoice[] {
  const unique = new Map<string, SpeechSynthesisVoice>();
  for (const voice of voices) {
    const identity =
      voice.voiceURI ||
      `${voice.name.toLowerCase()}:${voice.lang.toLowerCase()}:${voice.localService}`;
    if (!unique.has(identity)) unique.set(identity, voice);
  }
  return [...unique.values()];
}

/**
 * Clean markdown formatting and split text into natural chunks <= maxLen chars
 * so browser SpeechSynthesis stays responsive and never hits long-utterance timeouts.
 */
export function prepareSpeechSegments(text: string, maxLen = 220): string[] {
  const clean = text
    .replace(/\*\*([^*]+)\*\*/gu, "$1")
    .replace(/`([^`]+)`/gu, "$1")
    .replace(/\[(\d+)\]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
  if (!clean) return [];

  const sentences = clean
    .split(/(?<=[.?!।])\s+/u)
    .map((s) => s.trim())
    .filter(Boolean);

  const segments: string[] = [];
  for (const sentence of sentences) {
    if (sentence.length <= maxLen) {
      segments.push(sentence);
      continue;
    }
    const clauses = sentence.split(/(?<=[,;:])\s+/u);
    let current = "";
    for (const clause of clauses) {
      if (!current) {
        current = clause;
      } else if (current.length + 1 + clause.length <= maxLen) {
        current += " " + clause;
      } else {
        segments.push(current);
        current = clause;
      }
    }
    if (current) segments.push(current);
  }
  return segments;
}
