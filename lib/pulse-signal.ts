export const PULSE_ALGORITHM_VERSION = "camera-ppg-1.3.0";

export type PpgExposure = "ok" | "dark" | "saturated";
export type PpgChannel = "red" | "green" | "blue";
export type PulseIlluminationMode = "torch" | "ambient";

export interface PpgRoi {
  x: number;
  y: number;
  width: number;
  height: number;
  frameWidth?: number;
  frameHeight?: number;
}

export interface PpgSample {
  timestampMs: number;
  red: number;
  green: number;
  blue: number;
  coverage: number;
  exposure: PpgExposure;
  saturationFraction?: number;
  redClippedFraction?: number;
  greenClippedFraction?: number;
  darkFraction?: number;
  meanLuminance?: number;
  roi?: PpgRoi;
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
  | "camera-overexposed"
  | "camera-exposure-changing"
  | "excessive-movement"
  | "collecting-signal"
  | "signal-stabilizing"
  | "good-signal";

export type PulseRejectionReason =
  | "collecting-frames"
  | "low-frame-rate"
  | "frame-gaps"
  | "finger-coverage"
  | "poor-lighting"
  | "camera-overexposure"
  | "unstable-exposure"
  | "movement"
  | "low-signal-to-noise"
  | "low-pulse-amplitude"
  | "too-few-intervals"
  | "irregular-intervals";

export interface PulseSignalDiagnostics {
  sampleCount: number;
  warmupTrimmedSeconds: number;
  maxFrameGapMs: number;
  darkFraction: number;
  saturationFraction: number;
  meanLuminance: number;
  brightnessVariation: number;
  droppedFrameFraction: number;
  periodicity: number;
  channelSnr: Record<PpgChannel, number>;
  channelSpread: Record<PpgChannel, number>;
  roi: PpgRoi | null;
  rejectionReasons: PulseRejectionReason[];
}

export interface PulseAnalysis {
  bpm: number | null;
  channel: PpgChannel;
  waveform: number[];
  quality: "GOOD" | "FAIR" | "POOR";
  signalState: PulseSignalState;
  metrics: PulseQualityMetrics;
  diagnostics: PulseSignalDiagnostics;
  elapsedSeconds: number;
  accepted: boolean;
}

const MIN_HEART_RATE_BPM = 40;
const MAX_HEART_RATE_BPM = 180;
const DEFAULT_FRAME_WIDTH = 160;
const DEFAULT_FRAME_HEIGHT = 120;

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
 *   Removes DC offset and slow respiratory/auto-exposure baseline drift.
 * - Low-pass (fc = 3.0 Hz): alpha_lp = (2 * pi * 3.0 * dt) / (1 + 2 * pi * 3.0 * dt)
 *   y_lp[n] = y_lp[n-1] + alpha_lp * (y_hp[n] - y_lp[n-1])
 *   Attenuates high-frequency sensor noise above 180 BPM.
 */
function filterPpg(values: number[], timestamps: number[]) {
  const highPassed: number[] = [];
  const filtered: number[] = [];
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
    highPassed.push(highPass);
    filtered.push(lowPass);
  }
  return { highPassed, filtered };
}

function channelSignal(samples: PpgSample[], channel: PpgChannel) {
  const raw = samples.map((sample) => sample[channel]);
  const baseline = average(raw);
  const normalized = raw.map((value) => (value - baseline) / Math.max(baseline, 1));
  const { highPassed, filtered } = filterPpg(
    normalized,
    samples.map((sample) => sample.timestampMs),
  );
  return {
    rawMean: baseline,
    normalized,
    highPassed,
    filtered,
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

/**
 * Computes in-band (0.5-3.0 Hz) pulse SNR against high-frequency (>3.0 Hz)
 * residual noise so slow <0.5 Hz baseline drift does not masquerade as noise.
 */
function measureNoise(highPassed: number[], filtered: number[]) {
  const start = Math.floor(filtered.length * 0.08);
  const residual = highPassed.map((value, index) => value - filtered[index]);
  const signal = standardDeviation(filtered.slice(start));
  const noise = standardDeviation(residual.slice(start));
  return noise > 0 ? signal / noise : signal > 0 ? 20 : 0;
}

/**
 * Measures physiological periodicity across 40-180 BPM lags (333-1500 ms) using
 * nearest-timestamp normalized correlation on the band-passed waveform.
 */
function measurePeriodicity(values: number[], timestamps: number[]) {
  const start = Math.floor(values.length * 0.1);
  if (values.length - start < 24) return 0;
  const sliceValues = values.slice(start);
  const sliceTimes = timestamps.slice(start);
  const mean = average(sliceValues);
  const centered = sliceValues.map((v) => v - mean);
  const variance = average(centered.map((v) => v * v));
  if (variance <= 1e-12) return 0;

  let bestCorrelation = 0;
  for (let lagMs = 350; lagMs <= 1500; lagMs += 35) {
    let pointer = 0;
    let sumProd = 0;
    let sumA2 = 0;
    let sumB2 = 0;
    let pairs = 0;

    for (let i = 0; i < sliceTimes.length; i += 1) {
      const target = sliceTimes[i] + lagMs;
      while (
        pointer + 1 < sliceTimes.length &&
        sliceTimes[pointer + 1] <= target
      ) {
        pointer += 1;
      }
      const next = Math.min(pointer + 1, sliceTimes.length - 1);
      const nearest =
        Math.abs(sliceTimes[next] - target) < Math.abs(sliceTimes[pointer] - target)
          ? next
          : pointer;
      if (Math.abs(sliceTimes[nearest] - target) > 90) continue;
      const a = centered[i];
      const b = centered[nearest];
      sumProd += a * b;
      sumA2 += a * a;
      sumB2 += b * b;
      pairs += 1;
    }

    if (pairs >= 16 && sumA2 > 0 && sumB2 > 0) {
      const corr = sumProd / Math.sqrt(sumA2 * sumB2);
      if (corr > bestCorrelation) bestCorrelation = corr;
    }
  }
  return Math.max(0, Math.min(1, bestCorrelation));
}

export function computeFrameDimensions(
  videoWidth: number,
  videoHeight: number,
): { frameWidth: number; frameHeight: number } {
  if (!videoWidth || !videoHeight) {
    return { frameWidth: DEFAULT_FRAME_WIDTH, frameHeight: DEFAULT_FRAME_HEIGHT };
  }
  const targetArea = DEFAULT_FRAME_WIDTH * DEFAULT_FRAME_HEIGHT;
  const aspect = videoWidth / videoHeight;
  const rawWidth = Math.sqrt(targetArea * aspect);
  const rawHeight = rawWidth / aspect;
  const even = (n: number) => Math.max(80, Math.round(n / 2) * 2);
  return {
    frameWidth: even(rawWidth),
    frameHeight: even(rawHeight),
  };
}

function measureRegion(
  data: Uint8ClampedArray,
  roi: PpgRoi,
  frameWidth: number,
) {
  let redTotal = 0;
  let greenTotal = 0;
  let blueTotal = 0;
  let warmPixels = 0;
  let saturatedPixels = 0;
  let redClippedPixels = 0;
  let greenClippedPixels = 0;
  let darkPixels = 0;
  let count = 0;

  for (let y = roi.y; y < roi.y + roi.height; y += 2) {
    for (let x = roi.x; x < roi.x + roi.width; x += 2) {
      const index = (y * frameWidth + x) * 4;
      const red = data[index];
      const green = data[index + 1];
      const blue = data[index + 2];
      const luminance = red * 0.2126 + green * 0.7152 + blue * 0.0722;
      redTotal += red;
      greenTotal += green;
      blueTotal += blue;

      // Torch-illuminated fingertips can reach high red values (245-255) while
      // keeping green/blue substantially lower; white glare fails red-dominance.
      if (
        red > 35 &&
        red > green * 1.12 &&
        red > blue * 1.12 &&
        red - Math.max(green, blue) >= 15
      ) {
        warmPixels += 1;
      }

      const redClipped = red >= 253;
      const greenClipped = green >= 253;
      const blueClipped = blue >= 253;
      if (redClipped) redClippedPixels += 1;
      if (greenClipped) greenClippedPixels += 1;
      if (
        (redClipped && green >= 235 && blue >= 235) ||
        (redClipped && greenClipped) ||
        (greenClipped && blueClipped)
      ) {
        saturatedPixels += 1;
      }

      if (luminance < 25) darkPixels += 1;
      count += 1;
    }
  }

  const safeCount = Math.max(count, 1);
  return {
    red: redTotal / safeCount,
    green: greenTotal / safeCount,
    blue: blueTotal / safeCount,
    coverage: warmPixels / safeCount,
    saturationFraction: saturatedPixels / safeCount,
    redClippedFraction: redClippedPixels / safeCount,
    greenClippedFraction: greenClippedPixels / safeCount,
    darkFraction: darkPixels / safeCount,
  };
}

export function selectPpgRoi(
  data: Uint8ClampedArray,
  frameWidth = DEFAULT_FRAME_WIDTH,
  frameHeight = DEFAULT_FRAME_HEIGHT,
): PpgRoi {
  const roiWidth = Math.max(40, Math.round((frameWidth * 0.5) / 2) * 2);
  const roiHeight = Math.max(30, Math.round((frameHeight * 0.5) / 2) * 2);
  const maxX = Math.max(0, frameWidth - roiWidth);
  const maxY = Math.max(0, frameHeight - roiHeight);
  const centerX = Math.round(maxX / 2);
  const centerY = Math.round(maxY / 2);
  const centerRoi: PpgRoi = {
    x: centerX,
    y: centerY,
    width: roiWidth,
    height: roiHeight,
    frameWidth,
    frameHeight,
  };

  const xStops = [
    centerX,
    Math.round(maxX * 0.25),
    Math.round(maxX * 0.75),
    0,
    maxX,
  ];
  const yStops = [
    centerY,
    Math.round(maxY * 0.25),
    Math.round(maxY * 0.75),
    0,
    maxY,
  ];

  const candidates: PpgRoi[] = [];
  for (const y of yStops) {
    for (const x of xStops) {
      if (!candidates.some((roi) => roi.x === x && roi.y === y)) {
        candidates.push({
          x,
          y,
          width: roiWidth,
          height: roiHeight,
          frameWidth,
          frameHeight,
        });
      }
    }
  }

  let selected = centerRoi;
  let bestScore = -Infinity;
  for (const candidate of candidates) {
    const region = measureRegion(data, candidate, frameWidth);
    const isBoundary =
      candidate.x === 0 ||
      candidate.y === 0 ||
      candidate.x === maxX ||
      candidate.y === maxY;
    const boundaryPenalty = isBoundary ? 0.08 : 0;
    const score =
      region.coverage -
      region.saturationFraction * 1.1 -
      region.redClippedFraction * 0.35 -
      region.darkFraction * 0.6 -
      boundaryPenalty;
    if (score > bestScore) {
      bestScore = score;
      selected = candidate;
    }
  }

  return bestScore > 0 ? selected : centerRoi;
}

function trimAutoExposureWarmup(samples: PpgSample[]) {
  if (samples.length < 130) {
    return { activeSamples: samples, warmupTrimmedSeconds: 0 };
  }
  const firstTime = samples[0].timestampMs;
  const totalSeconds = (samples[samples.length - 1].timestampMs - firstTime) / 1000;
  if (totalSeconds < 13) {
    return { activeSamples: samples, warmupTrimmedSeconds: 0 };
  }

  const warmupCutoffMs = firstTime + 2500;
  const splitIndex = samples.findIndex((s) => s.timestampMs >= warmupCutoffMs);
  if (splitIndex <= 0 || samples.length - splitIndex < 100) {
    return { activeSamples: samples, warmupTrimmedSeconds: 0 };
  }

  const postSamples = samples.slice(splitIndex);
  const postSeconds =
    (postSamples[postSamples.length - 1].timestampMs - postSamples[0].timestampMs) /
    1000;
  if (postSeconds < 10) {
    return { activeSamples: samples, warmupTrimmedSeconds: 0 };
  }

  const initialSamples = samples.slice(0, splitIndex);
  const lumOf = (s: PpgSample) =>
    s.meanLuminance ?? s.red * 0.2126 + s.green * 0.7152 + s.blue * 0.0722;
  const initLum = initialSamples.map(lumOf);
  const postLum = postSamples.map(lumOf);
  const initMean = average(initLum);
  const postMean = average(postLum);
  const initVariation = initMean > 0 ? standardDeviation(initLum) / initMean : 0;
  const postVariation = postMean > 0 ? standardDeviation(postLum) / postMean : 0;
  const initExposureOk =
    initialSamples.filter((s) => s.exposure === "ok").length / initialSamples.length;
  const postExposureOk =
    postSamples.filter((s) => s.exposure === "ok").length / postSamples.length;
  const stepChange = Math.abs(initMean - postMean) / Math.max(postMean, 1);

  const hasWarmupSettling =
    (initExposureOk < 0.85 && postExposureOk > initExposureOk + 0.08) ||
    (initVariation > 0.12 && postVariation < initVariation * 0.7) ||
    (stepChange > 0.12 && postVariation < 0.12);

  if (!hasWarmupSettling) {
    return { activeSamples: samples, warmupTrimmedSeconds: 0 };
  }

  return {
    activeSamples: postSamples,
    warmupTrimmedSeconds: (postSamples[0].timestampMs - firstTime) / 1000,
  };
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
        minPeriodicity: 0.4,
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
        minPeriodicity: 0.3,
      };

  const { activeSamples, warmupTrimmedSeconds } = trimAutoExposureWarmup(samples);
  const timestamps = activeSamples.map((sample) => sample.timestampMs);

  const elapsedSeconds =
    activeSamples.length > 1
      ? Math.max(
          0,
          (activeSamples[activeSamples.length - 1].timestampMs -
            activeSamples[0].timestampMs) /
            1000,
        )
      : 0;
  const sampleRateHz =
    elapsedSeconds > 0 ? (activeSamples.length - 1) / elapsedSeconds : 0;
  const coverage = average(activeSamples.map((sample) => sample.coverage));
  const exposureFraction = activeSamples.length
    ? activeSamples.filter((sample) => sample.exposure === "ok").length /
      activeSamples.length
    : 0;
  const saturationFraction = average(
    activeSamples.map(
      (sample) =>
        sample.saturationFraction ??
        (sample.exposure === "saturated" ? 1 : 0),
    ),
  );
  const darkFraction = average(
    activeSamples.map(
      (sample) => sample.darkFraction ?? (sample.exposure === "dark" ? 1 : 0),
    ),
  );
  const luminanceValues = activeSamples.map(
    (sample) =>
      sample.meanLuminance ??
      sample.red * 0.2126 + sample.green * 0.7152 + sample.blue * 0.0722,
  );
  const meanLuminance = average(luminanceValues);
  const brightnessVariation =
    meanLuminance > 0 ? standardDeviation(luminanceValues) / meanLuminance : 0;

  const redClippedMean = average(
    activeSamples.map((s) => s.redClippedFraction ?? (s.red >= 253 ? 1 : 0)),
  );
  const greenClippedMean = average(
    activeSamples.map((s) => s.greenClippedFraction ?? (s.green >= 253 ? 1 : 0)),
  );

  // Use unclipped optical channel for frame-to-frame motion delta checks
  const motionChannel: PpgChannel = redClippedMean > 0.35 ? "green" : "red";
  const deltas = activeSamples
    .slice(1)
    .map((sample, index) =>
      Math.abs(sample[motionChannel] - activeSamples[index][motionChannel]) /
      Math.max(activeSamples[index][motionChannel], 1),
    );
  const deltaMedian = median(deltas);
  const motionThreshold = Math.max(0.015, deltaMedian * 6);
  const motionArtifactFraction = deltas.length
    ? deltas.filter((delta) => delta > motionThreshold).length / deltas.length
    : 0;
  const maxGapMs = activeSamples.reduce(
    (largest, sample, index) =>
      index === 0
        ? largest
        : Math.max(largest, sample.timestampMs - activeSamples[index - 1].timestampMs),
    0,
  );
  const dropFraction = deltas.length
    ? activeSamples
        .slice(1)
        .filter((sample, index) => sample.timestampMs - activeSamples[index].timestampMs > 250)
        .length / deltas.length
    : 1;

  const channels = (["red", "green", "blue"] as const).map((channel) => {
    const signal = channelSignal(activeSamples, channel);
    const filteredValues = signal.filtered.slice(
      Math.floor(signal.filtered.length * 0.08),
    );
    const spread = filteredValues.length
      ? Math.max(...filteredValues) - Math.min(...filteredValues)
      : 0;
    const snr = measureNoise(signal.highPassed, signal.filtered);
    const { peaks } = detectPeaks(signal.filtered, timestamps);
    const intervals = intervalEstimate(peaks);
    const periodicity = measurePeriodicity(signal.filtered, timestamps);
    const clipped =
      (channel === "red" && (redClippedMean > 0.35 || signal.rawMean >= 252)) ||
      (channel === "green" && (greenClippedMean > 0.35 || signal.rawMean >= 252)) ||
      signal.rawMean < 5;

    const channelScore =
      (clipped ? -10 : 0) +
      (spread < thresholds.minSpread ? -4 : 0) +
      (intervals.bpm === null ? -3 : 0) +
      Math.min(snr, 6) +
      periodicity * 2.0 +
      Math.min(intervals.intervalCount, 7) * 0.18 -
      intervals.variation * 2.0 +
      (channel === "red" ? 0.15 : channel === "green" ? 0.1 : 0);

    return {
      channel,
      ...signal,
      spread,
      signalToNoiseRatio: snr,
      peaks,
      intervals,
      periodicity,
      clipped,
      channelScore,
    };
  });

  const selected = channels.reduce((best, candidate) =>
    candidate.channelScore > best.channelScore ? candidate : best,
  );

  const channelSnr: Record<PpgChannel, number> = {
    red: 0,
    green: 0,
    blue: 0,
  };
  const channelSpread: Record<PpgChannel, number> = {
    red: 0,
    green: 0,
    blue: 0,
  };
  for (const candidate of channels) {
    channelSnr[candidate.channel] = candidate.signalToNoiseRatio;
    channelSpread[candidate.channel] = candidate.spread;
  }

  const intervals = selected.intervals;
  const spread = selected.spread;
  const periodicity = selected.periodicity;

  const metrics: PulseQualityMetrics = {
    sampleRateHz,
    coverage,
    exposureFraction,
    signalToNoiseRatio: selected.signalToNoiseRatio,
    motionArtifactFraction: Math.max(motionArtifactFraction, dropFraction),
    intervalVariation: intervals.variation,
    validIntervals: intervals.intervalCount,
  };

  const enoughSamples = activeSamples.length >= 100 && elapsedSeconds >= 10;
  const goodQuality =
    enoughSamples &&
    sampleRateHz >= thresholds.minSampleRateHz &&
    maxGapMs <= thresholds.maxGapMs &&
    coverage >= thresholds.minCoverage &&
    exposureFraction >= thresholds.minExposureFraction &&
    saturationFraction <= 0.3 &&
    metrics.motionArtifactFraction <= thresholds.maxMotionFraction &&
    metrics.signalToNoiseRatio >= thresholds.minSnr &&
    spread >= thresholds.minSpread &&
    periodicity >= thresholds.minPeriodicity &&
    intervals.intervalCount >= thresholds.minValidIntervals &&
    intervals.variation <= thresholds.maxIntervalVariation;
  const fairQuality =
    enoughSamples &&
    sampleRateHz >= 6 &&
    coverage >= 0.45 &&
    exposureFraction >= 0.6 &&
    metrics.motionArtifactFraction <= 0.25 &&
    spread >= 0.0015;

  let roi: PpgRoi | null = null;
  for (let index = activeSamples.length - 1; index >= 0; index -= 1) {
    if (activeSamples[index].roi) {
      roi = activeSamples[index].roi ?? null;
      break;
    }
  }
  const rejectionReasons: PulseRejectionReason[] = [];
  if (!enoughSamples) rejectionReasons.push("collecting-frames");
  if (sampleRateHz < thresholds.minSampleRateHz)
    rejectionReasons.push("low-frame-rate");
  if (maxGapMs > thresholds.maxGapMs) rejectionReasons.push("frame-gaps");
  if (coverage < thresholds.minCoverage)
    rejectionReasons.push("finger-coverage");
  if (darkFraction > 0.4) rejectionReasons.push("poor-lighting");
  if (saturationFraction > 0.3)
    rejectionReasons.push("camera-overexposure");
  if (exposureFraction < thresholds.minExposureFraction)
    rejectionReasons.push("unstable-exposure");
  if (metrics.motionArtifactFraction > thresholds.maxMotionFraction)
    rejectionReasons.push("movement");
  if (metrics.signalToNoiseRatio < thresholds.minSnr || periodicity < thresholds.minPeriodicity)
    rejectionReasons.push("low-signal-to-noise");
  if (spread < thresholds.minSpread)
    rejectionReasons.push("low-pulse-amplitude");
  if (intervals.intervalCount < thresholds.minValidIntervals)
    rejectionReasons.push("too-few-intervals");
  if (intervals.variation > thresholds.maxIntervalVariation)
    rejectionReasons.push("irregular-intervals");

  let signalState: PulseSignalState;
  if (saturationFraction > 0.3) signalState = "camera-overexposed";
  else if (coverage < 0.25) signalState = "position-finger";
  else if (coverage < thresholds.minCoverage) signalState = "insufficient-coverage";
  else if (darkFraction > 0.4) signalState = "poor-lighting";
  else if (
    !goodQuality &&
    (exposureFraction < thresholds.minExposureFraction ||
      brightnessVariation > 0.12)
  )
    signalState = "camera-exposure-changing";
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
    diagnostics: {
      sampleCount: activeSamples.length,
      warmupTrimmedSeconds,
      maxFrameGapMs: maxGapMs,
      darkFraction,
      saturationFraction,
      meanLuminance,
      brightnessVariation,
      droppedFrameFraction: dropFraction,
      periodicity,
      channelSnr,
      channelSpread,
      roi,
      rejectionReasons: goodQuality ? [] : rejectionReasons,
    },
    elapsedSeconds,
    accepted: goodQuality && intervals.bpm !== null,
  };
}

export function extractPpgFrame(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
  timestampMs: number,
  lockedRoi?: PpgRoi,
): PpgSample | null {
  if (!video.videoWidth || !video.videoHeight) return null;
  const { frameWidth, frameHeight } =
    lockedRoi?.frameWidth && lockedRoi?.frameHeight
      ? { frameWidth: lockedRoi.frameWidth, frameHeight: lockedRoi.frameHeight }
      : computeFrameDimensions(video.videoWidth, video.videoHeight);

  canvas.width = frameWidth;
  canvas.height = frameHeight;
  context.drawImage(video, 0, 0, frameWidth, frameHeight);

  const frame = context.getImageData(0, 0, frameWidth, frameHeight);
  const roi =
    lockedRoi &&
    lockedRoi.x + lockedRoi.width <= frameWidth &&
    lockedRoi.y + lockedRoi.height <= frameHeight
      ? lockedRoi
      : selectPpgRoi(frame.data, frameWidth, frameHeight);
  const region = measureRegion(frame.data, roi, frameWidth);
  const { red, green, blue } = region;
  const luminance = red * 0.2126 + green * 0.7152 + blue * 0.0722;

  const isSaturated =
    region.saturationFraction > 0.35 ||
    (region.redClippedFraction > 0.5 && green < 20);

  const isDark = luminance < 20 && red < 45;

  return {
    timestampMs,
    red,
    green,
    blue,
    coverage: region.coverage,
    exposure: isDark ? "dark" : isSaturated ? "saturated" : "ok",
    saturationFraction: region.saturationFraction,
    redClippedFraction: region.redClippedFraction,
    greenClippedFraction: region.greenClippedFraction,
    darkFraction: region.darkFraction,
    meanLuminance: luminance,
    roi,
  };
}
