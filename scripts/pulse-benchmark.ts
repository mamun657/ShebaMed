import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import {
  analyzePpgSamples,
  PULSE_ALGORITHM_VERSION,
  type PpgSample,
} from "../lib/pulse-signal";

type Scenario = {
  name: string;
  bpm: number | null;
  sampleRate?: number;
  jitter?: boolean;
  noise?: number;
  baselineDrift?: number;
  amplitude?: number;
  brightnessDrift?: number;
  warmupSettling?: boolean;
  exposureStepMultiplier?: number;
  irregularIntervals?: number;
  lowAmplitude?: boolean;
  missedBeat?: boolean;
  extraOscillation?: boolean;
  motionBurst?: boolean;
  droppedFrames?: boolean;
};

function randomGenerator(seed: number) {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

function syntheticSignal(scenario: Scenario): PpgSample[] {
  const sampleRate = scenario.sampleRate ?? 15;
  const random = randomGenerator(20261220);
  const samples: PpgSample[] = [];
  let timestampMs = 0;
  while (timestampMs <= 30_000) {
    const seconds = timestampMs / 1000;
    const noise = (random() - 0.5) * (scenario.noise ?? 0.25);
    const drift = Math.sin((2 * Math.PI * seconds) / 75) * (scenario.baselineDrift ?? 1.5);
    const phaseSeconds =
      seconds +
      (scenario.irregularIntervals ?? 0) *
        Math.sin((2 * Math.PI * seconds) / 7);
    const phase = scenario.bpm
      ? (2 * Math.PI * scenario.bpm * phaseSeconds) / 60
      : 0;
    const beat = scenario.bpm ? Math.floor(seconds / (60 / scenario.bpm)) : 0;
    const amplitude = scenario.lowAmplitude ? 0.12 : scenario.amplitude ?? 3.2;
    const missedBeat = scenario.missedBeat && beat % 5 === 3;
    const pulse = scenario.bpm
      ? (missedBeat ? amplitude * 0.08 : amplitude) *
        (Math.sin(phase) + 0.2 * Math.sin(2 * phase))
      : 0;
    const extra = scenario.extraOscillation
      ? Math.sin(2 * Math.PI * 2.7 * seconds) * 1.8
      : 0;
    const motion =
      scenario.motionBurst && seconds >= 11 && seconds <= 17
        ? 28 * Math.sin((2 * Math.PI * seconds) / 0.7)
        : 0;
    const driftMultiplier =
      1 +
      (scenario.brightnessDrift ?? 0) *
        Math.sin((2 * Math.PI * seconds) / 20);
    const exposureMultiplier =
      scenario.exposureStepMultiplier && seconds >= 15
        ? scenario.exposureStepMultiplier
        : scenario.warmupSettling && seconds < 2.2
          ? 1.65
          : 1;
    const exposure = driftMultiplier * exposureMultiplier;
    const red = (160 + pulse + noise + drift + extra + motion) * exposure;
    const green = (145 + pulse * 0.25 + noise) * exposure;
    const blue = (130 + pulse * 0.1 - noise) * exposure;
    const redFrame = Math.min(255, red);
    const greenFrame = Math.min(255, green);
    const blueFrame = Math.min(255, blue);
    const luminance =
      redFrame * 0.2126 + greenFrame * 0.7152 + blueFrame * 0.0722;
    const frameSaturated =
      (red >= 253 && green >= 235 && blue >= 235) ||
      (red >= 253 && green >= 253) ||
      (scenario.exposureStepMultiplier !== undefined && red >= 253);
    samples.push({
      timestampMs,
      red: redFrame,
      green: greenFrame,
      blue: blueFrame,
      coverage: 0.95,
      exposure:
        luminance < 25
          ? "dark"
          : frameSaturated
            ? "saturated"
            : "ok",
      saturationFraction: frameSaturated ? 1 : 0,
      redClippedFraction: red >= 253 ? 1 : 0,
      meanLuminance: luminance,
    });

    let intervalMs = 1000 / sampleRate;
    if (scenario.jitter) intervalMs += (random() - 0.5) * intervalMs * 0.2;
    if (scenario.droppedFrames && seconds > 12 && seconds < 18) intervalMs *= 8;
    timestampMs += intervalMs;
  }
  return samples;
}

const scenarios: Scenario[] = [
  ...[45, 60, 75, 90, 120, 150].map((bpm) => ({
    name: `clean-${bpm}bpm`,
    bpm,
  })),
  { name: "sample-rate-8hz", bpm: 75, sampleRate: 8 },
  { name: "sample-rate-12hz-m31-warmup", bpm: 75, sampleRate: 12.1, jitter: true, warmupSettling: true, brightnessDrift: 0.15 },
  { name: "sample-rate-30hz", bpm: 75, sampleRate: 30 },
  { name: "sampling-jitter", bpm: 75, jitter: true },
  { name: "baseline-drift", bpm: 75, baselineDrift: 12 },
  { name: "slow-brightness-drift", bpm: 75, brightnessDrift: 0.35 },
  { name: "exposure-step-clipping", bpm: 75, exposureStepMultiplier: 1.8 },
  { name: "gaussian-noise", bpm: 75, noise: 3 },
  { name: "lower-pulse-amplitude", bpm: 75, amplitude: 1.2 },
  { name: "higher-pulse-amplitude", bpm: 75, amplitude: 5.5 },
  { name: "missed-beats", bpm: 75, missedBeat: true },
  { name: "extra-oscillation", bpm: 75, extraOscillation: true },
  { name: "irregular-intervals", bpm: 75, irregularIntervals: 0.35 },
  { name: "motion-burst", bpm: 75, motionBurst: true },
  { name: "dropped-frames", bpm: 75, droppedFrames: true },
  { name: "low-amplitude-invalid", bpm: 75, lowAmplitude: true },
  { name: "no-pulse-invalid", bpm: null, noise: 0.8 },
];

const results = scenarios.map((scenario) => {
  const analysis = analyzePpgSamples(syntheticSignal(scenario));
  return {
    name: scenario.name,
    referenceBpm: scenario.bpm,
    estimatedBpm: analysis.bpm,
    accepted: analysis.accepted,
    quality: analysis.quality,
    metrics: analysis.metrics,
  };
});

const valid = results.filter((result) => result.referenceBpm !== null);
const accepted = valid.filter((result) => result.accepted && result.estimatedBpm !== null);
const errors = accepted.map((result) => result.estimatedBpm! - result.referenceBpm!);
const absoluteErrors = errors.map(Math.abs);
const mean = (values: number[]) =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
const mae = mean(absoluteErrors);
const bias = mean(errors);
const rmse = errors.length
  ? Math.sqrt(mean(errors.map((value) => value * value)) ?? 0)
  : null;
const invalid = results.filter((result) => result.referenceBpm === null);

const report = {
  benchmark: "synthetic-ppg-algorithm-verification",
  algorithmVersion: PULSE_ALGORITHM_VERSION,
  generatedAt: new Date().toISOString(),
  note: "Synthetic signal verification only; this output is not device-level or clinical accuracy evidence.",
  summary: {
    validScenarioCount: valid.length,
    acceptedValidCount: accepted.length,
    acceptedMeasurementRate:
      valid.length === 0 ? null : accepted.length / valid.length,
    rejectedValidCount: valid.length - accepted.length,
    rejectedMeasurementRate:
      valid.length === 0 ? null : (valid.length - accepted.length) / valid.length,
    invalidSignalCount: invalid.length,
    invalidSignalAcceptedCount: invalid.filter((result) => result.accepted).length,
    invalidSignalAcceptanceRate:
      invalid.length === 0
        ? null
        : invalid.filter((result) => result.accepted).length / invalid.length,
    maeBpm: mae,
    meanErrorBpm: bias,
    rmseBpm: rmse,
    within5Bpm:
      accepted.length === 0
        ? null
        : absoluteErrors.filter((error) => error <= 5).length / accepted.length,
    within10Bpm:
      accepted.length === 0
        ? null
        : absoluteErrors.filter((error) => error <= 10).length / accepted.length,
    accuracyDenominator: "accepted valid-rate synthetic scenarios only",
  },
  results,
};

const outputArgument = process.argv.find((argument) => argument.startsWith("--out="));
if (outputArgument) {
  const outputPath = resolve(outputArgument.slice("--out=".length));
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`Wrote ${outputPath}`);
}
console.log(JSON.stringify(report, null, 2));
