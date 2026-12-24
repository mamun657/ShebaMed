import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isAzureTtsEnabled,
  isGroqTranscriptionEnabled,
  isGroqTtsEnabled,
  MAX_TRANSCRIPTION_BYTES,
  synthesizeAzureSpeech,
  synthesizeGroqSpeech,
  transcribeAudio,
} from "../lib/voice";

function wavAudio(): ArrayBuffer {
  const buffer = new ArrayBuffer(46);
  const view = new DataView(buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1)
      view.setUint8(offset + index, text.charCodeAt(index));
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 38, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, 2, true);
  return buffer;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Groq speech transcription", () => {
  it("stays disabled by default and does not send audio", async () => {
    vi.stubEnv("GROQ_STT_ENABLED", "false");
    vi.stubEnv("GROQ_API_KEY", "synthetic-test-key");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    expect(isGroqTranscriptionEnabled()).toBe(false);
    await expect(transcribeAudio(new ArrayBuffer(8), "audio/webm")).rejects.toMatchObject({
      status: 503,
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends a bounded in-memory audio clip to the transcription endpoint", async () => {
    vi.stubEnv("GROQ_STT_ENABLED", "true");
    vi.stubEnv("GROQ_API_KEY", "synthetic-test-key");
    const fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ text: "Amar HbA1c koto chilo?" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetch);

    const text = await transcribeAudio(wavAudio(), "audio/wav");
    expect(text).toBe("Amar HbA1c koto chilo?");
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0][0]).toBe(
      "https://api.groq.com/openai/v1/audio/transcriptions",
    );
    const request = fetch.mock.calls[0][1] as RequestInit;
    expect(new Headers(request.headers).get("Authorization")).toBe(
      "Bearer synthetic-test-key",
    );
    expect(request.body).toBeInstanceOf(FormData);
  });

  it("rejects unsupported audio types and empty transcriptions", async () => {
    vi.stubEnv("GROQ_STT_ENABLED", "true");
    vi.stubEnv("GROQ_API_KEY", "synthetic-test-key");
    const fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ text: "   " }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetch);

    await expect(transcribeAudio(new ArrayBuffer(8), "application/octet-stream"))
      .rejects.toMatchObject({ status: 415 });
    await expect(transcribeAudio(wavAudio(), "audio/wav"))
      .rejects.toMatchObject({ status: 422 });
  });

  it("rejects recordings larger than the configured maximum before calling Groq", async () => {
    vi.stubEnv("GROQ_STT_ENABLED", "true");
    vi.stubEnv("GROQ_API_KEY", "synthetic-test-key");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    await expect(
      transcribeAudio(new ArrayBuffer(MAX_TRANSCRIPTION_BYTES + 1), "audio/webm"),
    ).rejects.toMatchObject({ status: 413 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sets bn for Bangla and en for English transcription", async () => {
    vi.stubEnv("GROQ_STT_ENABLED", "true");
    vi.stubEnv("GROQ_API_KEY", "synthetic-test-key");
    const fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ text: "আমার মাথা ব্যথা করছে।" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetch);

    await transcribeAudio(wavAudio(), "audio/wav", undefined, {
      language: "Bangla",
    });
    const banglaRequest = fetch.mock.calls[0][1] as RequestInit;
    expect(banglaRequest.body).toBeInstanceOf(FormData);
    expect((banglaRequest.body as FormData).get("language")).toBe("bn");
    expect((banglaRequest.body as FormData).get("model")).toBe("whisper-large-v3");

    fetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ text: "I have a headache." }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    await transcribeAudio(wavAudio(), "audio/wav", undefined, {
      language: "English",
    });
    const englishRequest = fetch.mock.calls[1][1] as RequestInit;
    expect((englishRequest.body as FormData).get("language")).toBe("en");
    expect((englishRequest.body as FormData).get("model")).toBe(
      "whisper-large-v3",
    );
  });
});

describe("Groq English text-to-speech", () => {
  it("uses the Groq speech endpoint and configured model", async () => {
    vi.stubEnv("GROQ_TTS_ENABLED", "true");
    vi.stubEnv("GROQ_API_KEY", "synthetic-test-key");
    vi.stubEnv("GROQ_TTS_MODEL", "canopylabs/orpheus-v1-english");
    const fetch = vi.fn().mockResolvedValue(
      new Response(new ArrayBuffer(16), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetch);

    expect(isGroqTtsEnabled()).toBe(true);
    await synthesizeGroqSpeech("A synthetic spoken response.");

    const [url, request] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.groq.com/openai/v1/audio/speech");
    expect(new Headers(request.headers).get("Authorization")).toBe(
      "Bearer synthetic-test-key",
    );
    expect(JSON.parse(String(request.body))).toMatchObject({
      model: "canopylabs/orpheus-v1-english",
      input: "A synthetic spoken response.",
      response_format: "wav",
    });
  });
});

describe("Azure Bengali text-to-speech", () => {
  it("is disabled unless Azure speech credentials are configured", () => {
    vi.stubEnv("AZURE_SPEECH_ENABLED", "false");
    vi.stubEnv("AZURE_SPEECH_KEY", "");
    vi.stubEnv("AZURE_SPEECH_REGION", "");
    expect(isGroqTtsEnabled()).toBe(false);
    expect(isAzureTtsEnabled()).toBe(false);
  });

  it("uses a verified Bangla Bangladesh neural voice", async () => {
    vi.stubEnv("AZURE_SPEECH_ENABLED", "true");
    vi.stubEnv("AZURE_SPEECH_KEY", "synthetic-key");
    vi.stubEnv("AZURE_SPEECH_REGION", "eastus");
    vi.stubEnv("AZURE_SPEECH_VOICE", "bn-BD-NabanitaNeural");
    const fetch = vi.fn().mockResolvedValue(
      new Response(new ArrayBuffer(16), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetch);

    await synthesizeAzureSpeech("আমার মাথা ব্যথা করছে।", "Bangla");
    expect(fetch).toHaveBeenCalledOnce();
    const [url, request] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      "https://eastus.tts.speech.microsoft.com/cognitiveservices/v1",
    );
    expect(new Headers(request.headers).get("Ocp-Apim-Subscription-Key")).toBe(
      "synthetic-key",
    );
    expect(String(request.body)).toContain("bn-BD");
    expect(String(request.body)).toContain("bn-BD-NabanitaNeural");
  });
});
