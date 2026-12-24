import { describe, expect, it } from "vitest";
import {
  analyzePpgSamples,
  extractPpgFrame,
  type PpgSample,
} from "../lib/pulse-signal";

function syntheticPpg(
  bpm: number,
  options: {
    sampleRate?: number;
    jitter?: boolean;
    lowAmplitude?: boolean;
    missedBeat?: boolean;
    motionBurst?: boolean;
    droppedFrames?: boolean;
    extraOscillation?: boolean;
  } = {},
): PpgSample[] {
  const sampleRate = options.sampleRate ?? 15;
  const duration = 30;
  const samples: PpgSample[] = [];
  let timestamp = 0;
  let seed = 41;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  while (timestamp <= duration * 1000) {
    const seconds = timestamp / 1000;
    const phase = (2 * Math.PI * bpm * seconds) / 60;
    const amplitude = options.lowAmplitude ? 0.15 : 3.2;
    const beat = Math.floor(seconds / (60 / bpm));
    const pulseAmplitude = options.missedBeat && beat % 5 === 3 ? amplitude * 0.08 : amplitude;
    const pulse = pulseAmplitude * (Math.sin(phase) + 0.2 * Math.sin(2 * phase));
    const noise = (random() - 0.5) * 0.2;
    const baseline = 0.8 * Math.sin((2 * Math.PI * seconds) / 80);
    const extra = options.extraOscillation
      ? 1.8 * Math.sin(2 * Math.PI * 2.7 * seconds)
      : 0;
    const motion =
      options.motionBurst && seconds >= 11 && seconds <= 17
        ? 28 * Math.sin((2 * Math.PI * seconds) / 0.7)
        : 0;
    samples.push({
      timestampMs: timestamp,
      red: 160 + pulse + noise + baseline + extra + motion,
      green: 145 + pulse * 0.25 + noise,
      blue: 130 + pulse * 0.1 - noise,
      coverage: 0.96,
      exposure: "ok",
    });
    const frameInterval = 1000 / sampleRate;
    timestamp +=
      (options.droppedFrames && seconds > 12 && seconds < 18 ? frameInterval * 8 : frameInterval) +
      (options.jitter ? (random() - 0.5) * frameInterval * 0.18 : 0);
  }
  return samples;
}

describe("camera PPG signal analysis", () => {
  it.each([45, 60, 75, 90, 120, 150])(
    "estimates a clean synthetic %i BPM signal",
    (bpm) => {
      const analysis = analyzePpgSamples(syntheticPpg(bpm));
      expect(analysis.accepted).toBe(true);
      expect(Math.abs((analysis.bpm ?? 0) - bpm)).toBeLessThanOrEqual(1);
      expect(analysis.quality).toBe("GOOD");
    },
  );

  it("uses observed timestamps for sampling jitter", () => {
    const analysis = analyzePpgSamples(syntheticPpg(75, { jitter: true }));
    expect(analysis.accepted).toBe(true);
    expect(Math.abs((analysis.bpm ?? 0) - 75)).toBeLessThanOrEqual(1);
    expect(analysis.metrics.sampleRateHz).toBeGreaterThan(14);
  });

  it("recovers a stable rate when isolated pulse peaks are missed", () => {
    const analysis = analyzePpgSamples(syntheticPpg(75, { missedBeat: true }));
    expect(analysis.accepted).toBe(true);
    expect(Math.abs((analysis.bpm ?? 0) - 75)).toBeLessThanOrEqual(1);
  });

  it("rejects a signal corrupted by sustained motion artifacts", () => {
    const analysis = analyzePpgSamples(syntheticPpg(75, { motionBurst: true }));
    expect(analysis.accepted).toBe(false);
    expect(analysis.metrics.motionArtifactFraction).toBeGreaterThan(0.12);
  });

  it("rejects unstable frame continuity caused by dropped camera frames", () => {
    const analysis = analyzePpgSamples(syntheticPpg(75, { droppedFrames: true }));
    expect(analysis.accepted).toBe(false);
  });

  it("retains the dominant pulse when a weaker higher-frequency oscillation is present", () => {
    const analysis = analyzePpgSamples(syntheticPpg(75, { extraOscillation: true }));
    expect(analysis.accepted).toBe(true);
    expect(Math.abs((analysis.bpm ?? 0) - 75)).toBeLessThanOrEqual(2);
  });

  it("does not accept low-amplitude signals without detectable pulse peaks", () => {
    const analysis = analyzePpgSamples(syntheticPpg(75, { lowAmplitude: true }));
    expect(analysis.accepted).toBe(false);
    expect(analysis.bpm).toBeNull();
  });

  it("rejects sparse or uncovered samples", () => {
    const samples = syntheticPpg(75).map((sample) => ({
      ...sample,
      coverage: 0.1,
    }));
    const analysis = analyzePpgSamples(samples);
    expect(analysis.accepted).toBe(false);
    expect(analysis.quality).not.toBe("GOOD");
  });

  it("rejects frames with insufficient camera exposure", () => {
    const samples = syntheticPpg(75).map((sample) => ({
      ...sample,
      exposure: "dark" as const,
    }));
    const analysis = analyzePpgSamples(samples);
    expect(analysis.accepted).toBe(false);
    expect(analysis.quality).toBe("POOR");
  });

  it("selects and locks the best covered fingertip region in an actual camera frame", () => {
    const pixelData = new Uint8ClampedArray(160 * 120 * 4);
    for (let index = 0; index < pixelData.length; index += 4) {
      pixelData[index] = 35;
      pixelData[index + 1] = 55;
      pixelData[index + 2] = 95;
      pixelData[index + 3] = 255;
    }
    for (let y = 30; y < 90; y += 1) {
      for (let x = 80; x < 160; x += 1) {
        const index = (y * 160 + x) * 4;
        pixelData[index] = 170;
        pixelData[index + 1] = 70;
        pixelData[index + 2] = 55;
      }
    }
    const video = { videoWidth: 640, videoHeight: 480 } as HTMLVideoElement;
    const canvas = {
      width: 0,
      height: 0,
    } as HTMLCanvasElement;
    const context = {
      drawImage: () => {},
      getImageData: () => ({ data: pixelData }),
    } as unknown as CanvasRenderingContext2D;

    const sample = extractPpgFrame(video, canvas, context, 1234);
    expect(sample).toMatchObject({
      timestampMs: 1234,
      red: 170,
      green: 70,
      blue: 55,
      coverage: 1,
      exposure: "ok",
      roi: { x: 80, y: 30, width: 80, height: 60 },
    });
  });

  it("reports meaningful signal quality states for finger placement, lighting, motion, and collection", () => {
    expect(
      analyzePpgSamples(syntheticPpg(75).map((s) => ({ ...s, coverage: 0.05 }))).signalState,
    ).toBe("position-finger");
    expect(
      analyzePpgSamples(syntheticPpg(75).map((s) => ({ ...s, coverage: 0.45 }))).signalState,
    ).toBe("insufficient-coverage");
    expect(
      analyzePpgSamples(syntheticPpg(75).map((s) => ({ ...s, exposure: "dark" as const }))).signalState,
    ).toBe("poor-lighting");
    expect(
      analyzePpgSamples(syntheticPpg(75).map((s) => ({ ...s, exposure: "saturated" as const }))).signalState,
    ).toBe("camera-overexposed");
    expect(
      analyzePpgSamples(syntheticPpg(75, { motionBurst: true })).signalState,
    ).toBe("excessive-movement");
    expect(
      analyzePpgSamples(syntheticPpg(75).slice(0, 60)).signalState,
    ).toBe("collecting-signal");
    expect(analyzePpgSamples(syntheticPpg(75)).signalState).toBe("good-signal");
  });

  it("enforces stricter quality gates in ambient-light fallback mode", () => {
    const marginalCoverage = syntheticPpg(75).map((s) => ({
      ...s,
      coverage: 0.7,
    }));
    expect(
      analyzePpgSamples(marginalCoverage, { illuminationMode: "torch" }).accepted,
    ).toBe(true);
    expect(
      analyzePpgSamples(marginalCoverage, { illuminationMode: "ambient" }).accepted,
    ).toBe(false);
    expect(
      analyzePpgSamples(syntheticPpg(75), { illuminationMode: "ambient" }).accepted,
    ).toBe(true);
  });

  it("rejects dark or weak ambient-light samples without reporting a pulse value", () => {
    const darkSamples = syntheticPpg(75).map((sample) => ({
      ...sample,
      exposure: "dark" as const,
    }));
    const darkAnalysis = analyzePpgSamples(darkSamples, {
      illuminationMode: "ambient",
    });
    expect(darkAnalysis.accepted).toBe(false);
    expect(darkAnalysis.bpm).toBeNull();
    expect(darkAnalysis.signalState).toBe("poor-lighting");

    const weakSamples = syntheticPpg(75, { lowAmplitude: true });
    const weakAnalysis = analyzePpgSamples(weakSamples, {
      illuminationMode: "ambient",
    });
    expect(weakAnalysis.accepted).toBe(false);
    expect(weakAnalysis.bpm).toBeNull();
  });

  it("reports clipping separately from fingertip pressure and never accepts clipped frames", () => {
    const samples = syntheticPpg(75).map((sample) => ({
      ...sample,
      exposure: "saturated" as const,
      saturationFraction: 0.8,
      darkFraction: 0,
    }));
    const analysis = analyzePpgSamples(samples);

    expect(analysis.accepted).toBe(false);
    expect(analysis.bpm).toBeNull();
    expect(analysis.signalState).toBe("camera-overexposed");
    expect(analysis.diagnostics.saturationFraction).toBeCloseTo(0.8, 6);
    expect(analysis.diagnostics.rejectionReasons).toContain(
      "camera-overexposure",
    );
  });

  it("surfaces global brightness changes as exposure diagnostics", () => {
    const samples = syntheticPpg(75).map((sample, index) => ({
      ...sample,
      meanLuminance: index < 225 ? 45 : 165,
    }));
    const analysis = analyzePpgSamples(samples);

    expect(analysis.diagnostics.brightnessVariation).toBeGreaterThan(0.4);
  });
});
