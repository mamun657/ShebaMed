import { afterEach, describe, expect, it, vi } from "vitest";
import {
  computeFrameRms,
  deduplicateSpeechVoices,
  encodeWav16kMono,
  isSubstantiveVoiceTranscript,
  pickSpeechVoice,
  prepareSpeechSegments,
  VadTurnDetector,
} from "../lib/voice-audio";
import { createJsonAnswerExtractor } from "../lib/processing";
import {
  createSentenceEmitter,
  detectEmergencySymptoms,
  isOngoingInterview,
  looksLikeSymptomReport,
  shouldRouteToMedicalInterview,
  voiceGreetingText,
} from "../lib/medical-interview";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Real-time audio VAD and WAV encoding", () => {
  it("encodes 16kHz mono RIFF/WAVE headers cleanly", async () => {
    const samples = new Float32Array(4800).fill(0.25); // 100ms at 48kHz
    const wav = encodeWav16kMono([samples], 48000);
    expect(wav.type).toBe("audio/wav");
    const buf = new Uint8Array(await wav.arrayBuffer());
    expect(String.fromCharCode(...buf.slice(0, 4))).toBe("RIFF");
    expect(String.fromCharCode(...buf.slice(8, 12))).toBe("WAVE");
    expect(String.fromCharCode(...buf.slice(36, 40))).toBe("data");
    // 100ms at 16kHz = 1600 samples * 2 bytes + 44 header = 3244 bytes
    expect(buf.byteLength).toBe(3244);
  });

  it("computes RMS and suppresses VAD while assistant audio is playing", () => {
    const silence = new Float32Array(1600).fill(0);
    const speech = new Float32Array(1600).fill(0.15);
    expect(computeFrameRms(silence)).toBe(0);
    expect(computeFrameRms(speech)).toBeCloseTo(0.15, 4);

    const speechStarts: boolean[] = [];
    const utterances: Blob[] = [];
    const vad = new VadTurnDetector({
      sampleRate: 16000,
      silenceMs: 300,
      minSpeechMs: 150,
      onSpeechStart: (isBargeIn) => speechStarts.push(isBargeIn),
      onUtterance: (blob) => utterances.push(blob),
    });

    // Silence frames establish baseline without triggering
    vad.processFrame(silence);
    vad.processFrame(silence);
    expect(speechStarts).toHaveLength(0);

    // 300ms of speech triggers onset and captures utterance
    vad.processFrame(speech);
    vad.processFrame(speech);
    vad.processFrame(speech);
    expect(speechStarts).toEqual([false]);

    // 400ms of silence commits the utterance
    for (let i = 0; i < 4; i += 1) vad.processFrame(silence);
    expect(utterances).toHaveLength(1);
    expect(utterances[0].size).toBeGreaterThan(44);

    // Audio during assistant playback must neither start nor submit a patient turn.
    vad.setAiSpeaking(true);
    vad.processFrame(speech);
    vad.processFrame(speech);
    for (let i = 0; i < 4; i += 1) vad.processFrame(silence);
    expect(speechStarts).toEqual([false]);
    expect(utterances).toHaveLength(1);

    // Listening resumes after output completes.
    vad.setAiSpeaking(false);
    vad.processFrame(speech);
    vad.processFrame(speech);
    vad.processFrame(speech);
    for (let i = 0; i < 4; i += 1) vad.processFrame(silence);
    expect(speechStarts).toEqual([false, false]);
    expect(utterances).toHaveLength(2);
  });

  it("discards short noise bursts and suspends capture while processing a turn", () => {
    const utterances: Blob[] = [];
    const vad = new VadTurnDetector({
      sampleRate: 16000,
      silenceMs: 200,
      minSpeechMs: 280,
      onUtterance: (blob) => utterances.push(blob),
    });
    const noiseBurst = new Float32Array(1600).fill(0.08);
    const silence = new Float32Array(1600);

    vad.processFrame(noiseBurst);
    vad.processFrame(noiseBurst);
    vad.processFrame(silence);
    vad.processFrame(silence);
    expect(utterances).toHaveLength(0);

    vad.setProcessing(true);
    for (let i = 0; i < 4; i += 1) vad.processFrame(noiseBurst);
    expect(utterances).toHaveLength(0);
    vad.setProcessing(false);
  });

  it("respects mute and pause by discarding active audio", () => {
    const utterances: Blob[] = [];
    const vad = new VadTurnDetector({
      sampleRate: 16000,
      silenceMs: 200,
      minSpeechMs: 100,
      onUtterance: (blob) => utterances.push(blob),
    });
    const speech = new Float32Array(1600).fill(0.2);
    vad.processFrame(speech);
    vad.processFrame(speech);
    vad.setMuted(true);
    expect(vad.commitCurrent()).toBe(false);
    expect(utterances).toHaveLength(0);
  });
});

describe("Speech voice selection and chunking", () => {
  it("filters empty and non-speech transcripts but keeps short meaningful replies", () => {
    expect(isSubstantiveVoiceTranscript("   ")).toBe(false);
    expect(isSubstantiveVoiceTranscript("uh")).toBe(false);
    expect(isSubstantiveVoiceTranscript("?")).toBe(false);
    expect(isSubstantiveVoiceTranscript("No.")).toBe(true);
    expect(isSubstantiveVoiceTranscript("না")).toBe(true);
  });

  const mkVoice = (
    name: string,
    lang: string,
    localService: boolean,
  ): SpeechSynthesisVoice =>
    ({
      name,
      lang,
      localService,
      voiceURI: name,
      default: false,
    }) as SpeechSynthesisVoice;

  it("prioritizes local voices and falls back to browser voices per language", () => {
    const voices = [
      mkVoice("Cloud English", "en-US", false),
      mkVoice("Local English", "en-GB", true),
      mkVoice("Cloud Bangla", "bn-BD", false),
    ];
    expect(pickSpeechVoice(voices, "English").voice?.name).toBe("Local English");
    expect(pickSpeechVoice(voices, "Bangla").voice?.name).toBe("Cloud Bangla");
    expect(pickSpeechVoice(voices, "Bangla").usedFallbackRemote).toBe(true);
    expect(pickSpeechVoice([], "English").voice).toBeNull();
  });

  it("deduplicates browser voices by stable identity", () => {
    const first = mkVoice("English", "en-US", true);
    const duplicate = mkVoice("Duplicate English", "en-US", false);
    Object.defineProperty(duplicate, "voiceURI", { value: first.voiceURI });
    const bangla = mkVoice("Bangla", "bn-BD", true);

    expect(deduplicateSpeechVoices([first, duplicate, bangla])).toEqual([
      first,
      bangla,
    ]);
    expect(pickSpeechVoice([first, duplicate, bangla], "English").voice).toBe(
      first,
    );
  });

  it("cleans markdown and splits long text into natural segments", () => {
    const segments = prepareSpeechSegments(
      "**Summary:** Your HbA1c was 6.8% [1]. Please discuss this with your doctor. " +
        "Make sure to bring your recent report, medications list, and any questions you have about your symptoms, diet, or follow-up timing.",
      120,
    );
    expect(segments.length).toBeGreaterThan(1);
    expect(segments.every((s) => s.length <= 120)).toBe(true);
    expect(segments[0]).not.toContain("**");
    expect(segments[0]).not.toContain("[1]");
  });
});

describe("Streaming JSON and sentence extraction", () => {
  it("extracts incremental answer deltas including escapes and Bangla", () => {
    let out = "";
    const extractor = createJsonAnswerExtractor((delta) => {
      out += delta;
    });
    const chunks = [
      '{"stage":"GATHERING","ans',
      'wer":"Hello! Where is',
      ' the \\"pain\\"?\\n',
      'এটি কোথায়?","citations":[]}',
    ];
    for (const chunk of chunks) extractor.push(chunk);
    expect(out).toBe('Hello! Where is the "pain"?\nএটি কোথায়?');
  });

  it("splits streamed English and Bangla text into complete sentences", () => {
    const emitted: string[] = [];
    const emitter = createSentenceEmitter("Auto" as "English", (s) =>
      emitted.push(s.text),
    );
    emitter.push("I understand. ");
    emitter.push("How long have you ");
    emitter.push("had this headache? আপনার কি বমি ভাব আছে?");
    emitter.finish();
    expect(emitted).toEqual([
      "I understand.",
      "How long have you had this headache?",
      "আপনার কি বমি ভাব আছে?",
    ]);
  });
});

describe("Emergency detection and medical interview routing", () => {
  it("flags cardiac, breathing, stroke, bleeding, and crisis red flags immediately", () => {
    expect(detectEmergencySymptoms("I have severe chest pain and sweating").isEmergency).toBe(true);
    expect(detectEmergencySymptoms("আমার খুব শ্বাসকষ্ট হচ্ছে").isEmergency).toBe(true);
    expect(detectEmergencySymptoms("Sudden weakness on one side and slurred speech").isEmergency).toBe(true);
    expect(detectEmergencySymptoms("I have had a mild headache for 3 days").isEmergency).toBe(false);
  });

  it("routes symptom interviews and follow-ups while keeping record lookups and pharmacy separate", () => {
    expect(looksLikeSymptomReport("I have had headaches for three days")).toBe(true);
    expect(looksLikeSymptomReport("আমার তিন দিন ধরে মাথাব্যথা")).toBe(true);

    expect(
      shouldRouteToMedicalInterview(
        "Mostly on the right side",
        [{ role: "assistant", text: "Where exactly is the headache?" }],
        "standard",
        "PATIENT",
      ),
    ).toBe(true);

    expect(
      shouldRouteToMedicalInterview(
        "What was my previous HbA1c result?",
        [],
        "voice",
        "PATIENT",
      ),
    ).toBe(false);

    expect(
      shouldRouteToMedicalInterview(
        "Has this patient been prescribed Napa?",
        [],
        "voice",
        "PHARMACY",
      ),
    ).toBe(false);

    expect(isOngoingInterview([{ role: "assistant", text: "How severe is it?" }])).toBe(true);
  });
});

describe("Voice session greeting", () => {
  it("greets in the session response language", () => {
    expect(voiceGreetingText("English")).toContain("Hello!");
    expect(voiceGreetingText("Bangla")).toContain("হ্যালো!");
  });
});
