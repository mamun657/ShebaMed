import { readFile, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { z } from "zod";
import { MAX_TRANSCRIPTION_BYTES, transcribeAudio } from "../lib/voice";
import {
  evaluateSpeechSamples,
  type SpeechEvaluationGroup,
} from "../lib/speech-evaluation";

const sampleSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9._-]{1,80}$/u),
  group: z.enum(["bangla", "english", "mixed"]),
  language: z.enum(["Auto", "English", "Bangla"]),
  mimeType: z.enum([
    "audio/webm",
    "audio/ogg",
    "audio/mp4",
    "audio/mpeg",
    "audio/wav",
    "audio/x-wav",
    "audio/flac",
  ]),
  audioPath: z.string().min(1),
  reference: z.string().trim().min(1).max(8000),
  referenceVerified: z.literal(true),
  consentVerified: z.literal(true),
});

const manifestSchema = z.object({
  version: z.literal(1),
  samples: z.array(sampleSchema).min(40),
});

const requiredSampleCounts: Record<SpeechEvaluationGroup, number> = {
  bangla: 20,
  english: 10,
  mixed: 10,
};

async function main() {
  const [manifestArgument, ...flags] = process.argv.slice(2);
  if (!manifestArgument || !flags.includes("--send-consented-audio-to-groq"))
    throw new Error(
      "Usage: node --env-file-if-exists=.env.local --import tsx scripts/speech-evaluation.ts <manifest.json> --send-consented-audio-to-groq",
    );
  if (process.env.GROQ_STT_ENABLED !== "true" || !process.env.GROQ_API_KEY)
    throw new Error(
      "Set GROQ_STT_ENABLED=true and configure GROQ_API_KEY server-side before evaluation.",
    );

  const manifestPath = await realpath(resolve(manifestArgument));
  const datasetRoot = await realpath(dirname(manifestPath));
  const parsed = manifestSchema.safeParse(
    JSON.parse(await readFile(manifestPath, "utf8")),
  );
  if (!parsed.success)
    throw new Error("The speech evaluation manifest is invalid.");

  const samples = parsed.data.samples;
  const counts = samples.reduce<Record<SpeechEvaluationGroup, number>>(
    (result, sample) => {
      result[sample.group] += 1;
      return result;
    },
    { bangla: 0, english: 0, mixed: 0 },
  );
  for (const group of Object.keys(requiredSampleCounts) as SpeechEvaluationGroup[])
    if (counts[group] < requiredSampleCounts[group])
      throw new Error(
        `The consented dataset requires at least ${requiredSampleCounts[group]} ${group} samples.`,
      );

  const audioInputs = await Promise.all(
    samples.map(async (sample) => {
      if (isAbsolute(sample.audioPath))
        throw new Error("Audio paths must be relative to the manifest.");
      const path = await realpath(resolve(datasetRoot, sample.audioPath));
      const pathFromRoot = relative(datasetRoot, path);
      if (
        !pathFromRoot ||
        pathFromRoot === ".." ||
        pathFromRoot.startsWith(`..${sep}`) ||
        isAbsolute(pathFromRoot)
      )
        throw new Error("Audio files must remain inside the dataset directory.");
      const file = await stat(path);
      if (!file.isFile() || !file.size || file.size > MAX_TRANSCRIPTION_BYTES)
        throw new Error(`Sample ${sample.id} is empty or exceeds the 10 MB limit.`);
      return { sample, path };
    }),
  );

  const results = [];
  for (const { sample, path } of audioInputs) {
    const bytes = await readFile(path);
    const audio = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(audio).set(bytes);
    const hypothesis = await transcribeAudio(
      audio,
      sample.mimeType,
      undefined,
      { language: sample.language },
    );
    results.push({
      group: sample.group,
      reference: sample.reference,
      hypothesis,
    });
  }

  console.log(
    JSON.stringify(
      {
        model: process.env.GROQ_STT_MODEL?.trim() || "whisper-large-v3",
        evaluationMethod:
          "Sequential Groq Whisper transcription; no audio or transcript values are included in this report.",
        metrics: evaluateSpeechSamples(results),
      },
      null,
      2,
    ),
  );
}

main().catch((error: unknown) => {
  console.error(
    error instanceof Error
      ? error.message
      : "Speech evaluation failed unexpectedly.",
  );
  process.exitCode = 1;
});
