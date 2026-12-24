import { fileTypeFromBuffer } from "file-type";
import { z } from "zod";
import { AppError } from "./security";

export const MAX_TRANSCRIPTION_BYTES = 10 * 1024 * 1024;
export const MAX_TTS_CHARS = 10000;
const transcriptionSchema = z.object({ text: z.string().max(8000) });
const supportedAudioTypes = new Map<
  string,
  { extension: string; detectedMimes: string[] }
>([
  ["audio/webm", { extension: "webm", detectedMimes: ["video/webm"] }],
  [
    "audio/ogg",
    {
      extension: "ogg",
      detectedMimes: ["audio/ogg", "audio/ogg; codecs=opus"],
    },
  ],
  [
    "audio/mp4",
    { extension: "m4a", detectedMimes: ["audio/mp4", "video/mp4"] },
  ],
  ["audio/mpeg", { extension: "mp3", detectedMimes: ["audio/mpeg"] }],
  ["audio/wav", { extension: "wav", detectedMimes: ["audio/wav"] }],
  ["audio/x-wav", { extension: "wav", detectedMimes: ["audio/wav"] }],
  ["audio/flac", { extension: "flac", detectedMimes: ["audio/flac"] }],
]);

const silenceArtifacts = /^(?:\[?\s*(?:blank_audio|silence|no speech|inaudible)\s*\]?|[.\s,!?-]+)$/iu;

export type TranscriptionLanguage = "Auto" | "English" | "Bangla";

export function isGroqTranscriptionEnabled() {
  return process.env.GROQ_STT_ENABLED === "true" && !!process.env.GROQ_API_KEY;
}

export function isGroqTtsEnabled() {
  return process.env.GROQ_TTS_ENABLED === "true" && !!process.env.GROQ_API_KEY;
}

export function isExternalTtsEnabled() {
  return isGroqTtsEnabled() || isAzureTtsEnabled();
}

export function isAzureTtsEnabled() {
  return (
    process.env.AZURE_SPEECH_ENABLED === "true" &&
    !!process.env.AZURE_SPEECH_KEY &&
    !!process.env.AZURE_SPEECH_REGION
  );
}

export async function transcribeAudio(
  audio: ArrayBuffer,
  mimeType: string,
  signal?: AbortSignal,
  options?: { language?: TranscriptionLanguage },
) {
  if (process.env.GROQ_STT_ENABLED !== "true")
    throw new AppError(503, "Voice transcription is disabled until its privacy review is complete.");
  if (!process.env.GROQ_API_KEY)
    throw new AppError(503, "Voice transcription is not configured. Set GROQ_API_KEY on the server.");
  if (!audio.byteLength || audio.byteLength > MAX_TRANSCRIPTION_BYTES)
    throw new AppError(413, "Recording must be between 1 byte and 10 MB.");

  const normalizedType = mimeType.split(";", 1)[0].trim().toLowerCase();
  const audioType = supportedAudioTypes.get(normalizedType);
  if (!audioType) throw new AppError(415, "This recording format is not supported.");
  const detectedType = await fileTypeFromBuffer(new Uint8Array(audio));
  if (!detectedType || !audioType.detectedMimes.includes(detectedType.mime))
    throw new AppError(415, "Recording contents do not match the declared audio format.");

  const preferredLanguage = options?.language ?? "Auto";
  const model = process.env.GROQ_STT_MODEL?.trim() || "whisper-large-v3";

  const form = new FormData();
  form.append(
    "file",
    new Blob([audio], { type: normalizedType }),
    `recording.${audioType.extension}`,
  );
  form.append("model", model);
  form.append("response_format", "json");
  form.append("temperature", "0");
  if (preferredLanguage === "English") form.append("language", "en");
  else if (preferredLanguage === "Bangla") form.append("language", "bn");
  form.append(
    "prompt",
    "Transcribe this healthcare conversation verbatim in its spoken language. For Bangla, use Bengali script; preserve spoken English medical terms in Latin script and natural Bangla-English code-switching. Common terms include HbA1c, CBC, MRI, ECG, BP, diabetes, and hypertension, but include them only when clearly spoken. Do not translate, summarize, infer, complete unclear speech, or add words.",
  );

  let response: Response;
  try {
    const timeout = AbortSignal.timeout(Number(process.env.GROQ_TIMEOUT_MS || 60000));
    response = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
      body: form,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new AppError(503, "Speech transcription is temporarily unavailable. Please try again or type your question.");
  }

  if (!response.ok)
    throw new AppError(
      response.status === 429 ? 429 : response.status === 400 ? 422 : 503,
      response.status === 429
        ? "The speech transcription usage limit was reached. Please try again later."
        : response.status === 400
          ? "The recording could not be transcribed. Try recording again or type your question."
          : "Speech transcription is temporarily unavailable. Please try again or type your question.",
    );

  const result = transcriptionSchema.safeParse(await response.json().catch(() => null));
  const raw = result.success ? result.data.text.trim() : "";
  const text = silenceArtifacts.test(raw) ? "" : raw;
  if (!text)
    throw new AppError(422, "No speech was recognized. Try again in a quieter place or type your question.");
  return text;
}

/**
 * Optional server-side Groq TTS (Orpheus English) gated behind GROQ_TTS_ENABLED=true.
 * Browser-local SpeechSynthesis remains the default so medical answers do not leave the device unnecessarily.
 */
export async function synthesizeGroqSpeech(
  text: string,
  signal?: AbortSignal,
  voice = "tara",
): Promise<ArrayBuffer> {
  if (process.env.GROQ_TTS_ENABLED !== "true")
    throw new AppError(503, "External speech synthesis is disabled.");
  if (!process.env.GROQ_API_KEY)
    throw new AppError(503, "Speech synthesis is not configured. Set GROQ_API_KEY on the server.");
  const cleaned = text.trim().slice(0, MAX_TTS_CHARS);
  if (!cleaned) throw new AppError(400, "Text is required for speech synthesis.");

  let response: Response;
  try {
    const timeout = AbortSignal.timeout(Number(process.env.GROQ_TIMEOUT_MS || 30000));
    response = await fetch("https://api.groq.com/openai/v1/audio/speech", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: process.env.GROQ_TTS_MODEL || "canopylabs/orpheus-v1-english",
        voice,
        input: cleaned,
        response_format: "wav",
      }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new AppError(503, "Speech synthesis is temporarily unavailable.");
  }

  if (!response.ok) {
    throw new AppError(
      response.status === 429 ? 429 : 503,
      response.status === 429
        ? "Speech synthesis usage limit reached. Falling back to local voice."
        : "Speech synthesis is temporarily unavailable.",
    );
  }
  return response.arrayBuffer();
}

const AZURE_BANGLA_VOICES = [
  "bn-BD-NabanitaNeural",
  "bn-BD-PradeepNeural",
] as const;

const AZURE_ENGLISH_VOICES = [
  "en-US-JennyNeural",
  "en-US-GuyNeural",
] as const;

export async function synthesizeAzureSpeech(
  text: string,
  language: "English" | "Bangla",
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  if (process.env.AZURE_SPEECH_ENABLED !== "true")
    throw new AppError(503, "External speech synthesis is disabled.");
  if (!process.env.AZURE_SPEECH_KEY || !process.env.AZURE_SPEECH_REGION)
    throw new AppError(
      503,
      "Azure speech synthesis is not configured. Set AZURE_SPEECH_KEY and AZURE_SPEECH_REGION.",
    );

  const cleaned = text.trim().slice(0, MAX_TTS_CHARS);
  if (!cleaned) throw new AppError(400, "Text is required for speech synthesis.");

  const configuredVoice = process.env.AZURE_SPEECH_VOICE?.trim();
  const bangla = language === "Bangla";
  const locale = bangla ? "bn-BD" : "en-US";
  const availableVoices = bangla ? AZURE_BANGLA_VOICES : AZURE_ENGLISH_VOICES;
  const voice = configuredVoice && (availableVoices as readonly string[]).includes(configuredVoice)
    ? configuredVoice
    : bangla
      ? "bn-BD-NabanitaNeural"
      : "en-US-JennyNeural";

  const escapedText = cleaned
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  const ssml = [
    `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${locale}">`,
    `<voice xml:lang="${locale}" name="${voice}"><prosody rate="${process.env.AZURE_SPEECH_RATE || "0%"}">${escapedText}</prosody></voice>`,
    "</speak>",
  ].join("");

  let response: Response;
  try {
    const timeout = AbortSignal.timeout(Number(process.env.GROQ_TIMEOUT_MS || 30000));
    response = await fetch(
      `https://${process.env.AZURE_SPEECH_REGION}.tts.speech.microsoft.com/cognitiveservices/v1`,
      {
        method: "POST",
        headers: {
          "Ocp-Apim-Subscription-Key": process.env.AZURE_SPEECH_KEY,
          "Content-Type": "application/ssml+xml",
          "X-Microsoft-OutputFormat": "riff-24khz-16bit-mono-pcm",
        },
        body: ssml,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      },
    );
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new AppError(503, "Speech synthesis is temporarily unavailable.");
  }

  if (!response.ok) {
    throw new AppError(
      response.status === 429 ? 429 : 503,
      response.status === 429
        ? "Speech synthesis usage limit reached. Falling back to local voice."
        : "The configured Azure speech voice is unavailable. Check the regional speech configuration.",
    );
  }
  return response.arrayBuffer();
}
