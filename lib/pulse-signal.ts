export const PULSE_ALGORITHM_VERSION = "camera-ppg-1.1.0";

export type PpgExposure = "ok" | "dark" | "saturated";
export type PpgChannel = "red" | "green" | "blue";
export type PulseIlluminationMode = "torch" | "ambient";

export interface PpgSample {
  timestampMs: number;
  red: number;
  green: number;
  blue: number;
  coverage: number;
  exposure: PpgExposure;
}

export interface PulseQualityMetrics {
  sampleRateHz: number;
  coverage: number;
  exposureFraction: number;
  signalToNoiseRatio: number;
  motionArtifactFraction: number;
  intervalVariation: number;
  validIntervals: number;
}

export type PulseSignalState =
  | "position-finger"
  | "insufficient-coverage"
  | "poor-lighting"
  | "adjust-pressure"
  | "excessive-movement"
  | "collecting-signal"
  | "signal-stabilizing"
  | "good-signal";

export interface PulseAnalysis {
  bpm: number | null;
  channel: PpgChannel;
  waveform: number[];
  quality: "GOOD" | "FAIR" | "POOR";
  signalState: PulseSignalState;
  metrics: PulseQualityMetrics;
  elapsedSeconds: number;
  accepted: boolean;
}

const MIN_HEART_RATE_BPM = 40;
const MAX_HEART_RATE_BPM = 180;

function average(values: number[]) {
  return values.reduce((sum, value) => sum + value, 0) / Math.max(values.length, 1);
}

function median(values: number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

function standardDeviation(values: number[]) {
  if (!values.length) return 0;
  const mean = average(values);
  return Math.sqrt(average(values.map((value) => (value - mean) ** 2)));
}

/**
 * Variable-rate 0.5–3.0 Hz band-pass IIR filter (30–180 BPM physiologic band).
 *
 * Uses backward-Euler discretization of cascaded first-order RC filters so
 * coefficients adapt to actual measured frame intervals (dt = t[n] - t[n-1]):
 * - High-pass (fc = 0.5 Hz): alpha_hp = 1 / (1 + 2 * pi * 0.5 * dt)
 *   y_hp[n] = alpha_hp * (y_hp[n-1] + x[n] - x[n-1])
 *   Removes DC offset and slow respiratory/motion baseline drift.
 * - Low-pass (fc = 3.0 Hz): alpha_lp = (2 * pi * 3.0 * dt) / (1 + 2 * pi * 3.0 * dt)
 *   y_lp[n] = y_lp[n-1] + alpha_lp * (y_hp[n] - y_lp[n-1])
 *   Attenuates high-frequency sensor noise above 180 BPM.
 */
function filterPpg(values: number[], timestamps: number[]) {
  const output: number[] = [];
  let previousInput = values[0] ?? 0;
  let highPass = 0;
  let lowPass = 0;

  for (let index = 0; index < values.length; index += 1) {
    const input = values[index];
    const deltaSeconds =
      index === 0
        ? 1 / 15
        : Math.min(1, Math.max(0.001, (timestamps[index] - timestamps[index - 1]) / 1000));
    const highPassAlpha = 1 / (1 + 2 * Math.PI * 0.5 * deltaSeconds);
    highPass = highPassAlpha * (highPass + input - previousInput);
    previousInput = input;

    const lowPassAlpha =
      (2 * Math.PI * 3 * deltaSeconds) / (1 + 2 * Math.PI * 3 * deltaSeconds);
    lowPass += lowPassAlpha * (highPass - lowPass);
    output.push(lowPass);
  }
  return output;
}

function channelSignal(samples: PpgSample[], channel: PpgChannel) {
  const raw = samples.map((sample) => sample[channel]);
  const baseline = average(raw);
  const normalized = raw.map((value) => (value - baseline) / Math.max(baseline, 1));
  return {
    normalized,
    filtered: filterPpg(normalized, samples.map((sample) => sample.timestampMs)),
  };
}

function detectPeaks(values: number[], timestamps: number[]) {
  const firstUsable = Math.floor(values.length * 0.08);
  const stableValues = values.slice(firstUsable);
  const spread =
    stableValues.length > 1
      ? Math.max(...stableValues) - Math.min(...stableValues)
      : 0;
  if (spread < 0.003) return { peaks: [] as number[], spread };

  const threshold = average(stableValues) + spread * 0.22;
  const minimumDistanceMs = (60_000 / MAX_HEART_RATE_BPM) * 0.7;
  const peakIndices: number[] = [];
  for (let index = Math.max(1, firstUsable); index < values.length - 1; index += 1) {
    if (
      values[index] <= threshold ||
      values[index] <= values[index - 1] ||
      values[index] < values[index + 1]
    )
      continue;

    const previousIndex = peakIndices.at(-1);
    if (
      previousIndex !== undefined &&
      timestamps[index] - timestamps[previousIndex] < minimumDistanceMs
    ) {
      if (values[index] > values[previousIndex])
        peakIndices[peakIndices.length - 1] = index;
      continue;
    }
    peakIndices.push(index);
  }
  return { peaks: peakIndices.map((index) => timestamps[index]), spread };
}

function intervalEstimate(peaks: number[]) {
  const intervals = peaks
    .slice(1)
    .map((timestamp, index) => (timestamp - peaks[index]) / 1000)
    .filter((interval) => interval >= 60 / MAX_HEART_RATE_BPM && interval <= 3);
  if (intervals.length < 3)
    return { bpm: null, variation: 1, intervalCount: intervals.length };

  const center = median(intervals);
  const corrected = intervals.map((interval) => {
    const multiple = Math.max(1, Math.round(interval / center));
    const candidate = interval / multiple;
    return multiple <= 3 && Math.abs(candidate - center) / center <= 0.2
      ? candidate
      : interval;
  });
  const recent = corrected.slice(-7);
  const interval = average(recent);
  const variation = median(recent.map((value) => Math.abs(value - interval))) / interval;
  const bpm = 60 / interval;
  return {
    bpm:
      bpm >= MIN_HEART_RATE_BPM && bpm <= MAX_HEART_RATE_BPM
        ? Math.round(bpm)
        : null,
    variation,
    intervalCount: recent.length,
  };
}

function measureNoise(normalized: number[], filtered: number[]) {
  const residual = normalized.map((value, index) => value - filtered[index]);
  const signal = standardDeviation(filtered.slice(Math.floor(filtered.length * 0.08)));
  const noise = standardDeviation(residual.slice(Math.floor(residual.length * 0.08)));
  return noise > 0 ? signal / noise : signal > 0 ? 20 : 0;
}

export function analyzePpgSamples(
  samples: PpgSample[],
  options: { illuminationMode?: PulseIlluminationMode } = {},
): PulseAnalysis {
  const illuminationMode = options.illuminationMode ?? "torch";
  const strictAmbient = illuminationMode === "ambient";
  const thresholds = strictAmbient
    ? {
        minSampleRateHz: 10,
        maxGapMs: 250,
        minCoverage: 0.75,
        minExposureFraction: 0.9,
        maxMotionFraction: 0.08,
        minSnr: 1.1,
        minSpread: 0.0045,
        minValidIntervals: 5,
        maxIntervalVariation: 0.12,
      }
    : {
        minSampleRateHz: 8,
        maxGapMs: 350,
        minCoverage: 0.65,
        minExposureFraction: 0.8,
        maxMotionFraction: 0.12,
        minSnr: 0.65,
        minSpread: 0.003,
        minValidIntervals: 3,
        maxIntervalVariation: 0.2,
      };
  const elapsedSeconds =
    samples.length > 1
      ? Math.max(0, (samples[samples.length - 1].timestampMs - samples[0].timestampMs) / 1000)
      : 0;
  const sampleRateHz =
    elapsedSeconds > 0 ? (samples.length - 1) / elapsedSeconds : 0;
  const coverage = average(samples.map((sample) => sample.coverage));
  const exposureFraction = samples.length
    ? samples.filter((sample) => sample.exposure === "ok").length / samples.length
    : 0;
  const deltas = samples
    .slice(1)
    .map((sample, index) =>
      Math.abs(sample.red - samples[index].red) / Math.max(samples[index].red, 1),
    );
  const deltaMedian = median(deltas);
  const motionThreshold = Math.max(0.015, deltaMedian * 6);
  const motionArtifactFraction = deltas.length
    ? deltas.filter((delta) => delta > motionThreshold).length / deltas.length
    : 0;
  const maxGapMs = samples.reduce(
    (largest, sample, index) =>
      index === 0
        ? largest
        : Math.max(largest, sample.timestampMs - samples[index - 1].timestampMs),
    0,
  );
  const dropFraction = deltas.length
    ? samples
        .slice(1)
        .filter((sample, index) => sample.timestampMs - samples[index].timestampMs > 250)
        .length / deltas.length
    : 1;

  const channels = (["red", "green", "blue"] as const).map((channel) => {
    const signal = channelSignal(samples, channel);
    return { channel, ...signal, signalToNoiseRatio: measureNoise(signal.normalized, signal.filtered) };
  });
  const selected = channels.reduce((best, candidate) =>
    candidate.signalToNoiseRatio > best.signalToNoiseRatio ? candidate : best,
  );
  const { peaks, spread } = detectPeaks(
    selected.filtered,
    samples.map((sample) => sample.timestampMs),
  );
  const intervals = intervalEstimate(peaks);
  const metrics: PulseQualityMetrics = {
    sampleRateHz,
    coverage,
    exposureFraction,
    signalToNoiseRatio: selected.signalToNoiseRatio,
    motionArtifactFraction: Math.max(motionArtifactFraction, dropFraction),
    intervalVariation: intervals.variation,
    validIntervals: intervals.intervalCount,
  };
  const enoughSamples = samples.length >= 100 && elapsedSeconds >= 10;
  const goodQuality =
    enoughSamples &&
    sampleRateHz >= thresholds.minSampleRateHz &&
    maxGapMs <= thresholds.maxGapMs &&
    coverage >= thresholds.minCoverage &&
    exposureFraction >= thresholds.minExposureFraction &&
    metrics.motionArtifactFraction <= thresholds.maxMotionFraction &&
    metrics.signalToNoiseRatio >= thresholds.minSnr &&
    spread >= thresholds.minSpread &&
    intervals.intervalCount >= thresholds.minValidIntervals &&
    intervals.variation <= thresholds.maxIntervalVariation;
  const fairQuality =
    enoughSamples &&
    sampleRateHz >= 6 &&
    coverage >= 0.45 &&
    exposureFraction >= 0.6 &&
    metrics.motionArtifactFraction <= 0.25 &&
    spread >= 0.0015;

  const saturatedFraction = samples.length
    ? samples.filter((sample) => sample.exposure === "saturated").length / samples.length
    : 0;
  let signalState: PulseSignalState;
  if (coverage < 0.25) signalState = "position-finger";
  else if (coverage < thresholds.minCoverage) signalState = "insufficient-coverage";
  else if (
    saturatedFraction > 0.3 ||
    (exposureFraction >= 0.6 && exposureFraction < thresholds.minExposureFraction)
  )
    signalState = "adjust-pressure";
  else if (exposureFraction < 0.6) signalState = "poor-lighting";
  else if (metrics.motionArtifactFraction > thresholds.maxMotionFraction)
    signalState = "excessive-movement";
  else if (!enoughSamples) signalState = "collecting-signal";
  else if (goodQuality) signalState = "good-signal";
  else signalState = "signal-stabilizing";

  return {
    bpm: goodQuality ? intervals.bpm : null,
    channel: selected.channel,
    waveform: selected.filtered.slice(-150),
    quality: goodQuality ? "GOOD" : fairQuality ? "FAIR" : "POOR",
    signalState,
    metrics,
    elapsedSeconds,
    accepted: goodQuality && intervals.bpm !== null,
  };
}

export function extractPpgFrame(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
  timestampMs: number,
): PpgSample | null {
  if (!video.videoWidth || !video.videoHeight) return null;
  const width = 160;
  const height = 120;
  canvas.width = width;
  canvas.height = height;
  context.drawImage(video, 0, 0, width, height);

  const region = context.getImageData(40, 30, 80, 60);
  let redTotal = 0;
  let greenTotal = 0;
  let blueTotal = 0;
  let covered = 0;
  let saturated = 0;
  let count = 0;
  for (let index = 0; index < region.data.length; index += 16) {
    const red = region.data[index];
    const green = region.data[index + 1];
    const blue = region.data[index + 2];
    redTotal += red;
    greenTotal += green;
    blueTotal += blue;
    if (red > green * 1.08 && red > blue * 1.08 && red > 35 && red < 250)
      covered += 1;
    if (red > 250 || green > 250 || blue > 250) saturated += 1;
    count += 1;
  }
  const red = redTotal / count;
  const green = greenTotal / count;
  const blue = blueTotal / count;
  const luminance = red * 0.2126 + green * 0.7152 + blue * 0.0722;
  const saturationFraction = saturated / count;

  return {
    timestampMs,
    red,
    green,
    blue,
    coverage: covered / count,
    exposure:
      luminance < 25
        ? "dark"
        : saturationFraction > 0.35
          ? "saturated"
          : "ok",
  };
}
