import { z } from "zod";
import { PULSE_ALGORITHM_VERSION } from "./pulse-signal";

export const pulseQualityMetricsSchema = z
  .object({
    sampleRateHz: z.number().finite().min(6).max(60),
    coverage: z.number().finite().min(0).max(1),
    exposureFraction: z.number().finite().min(0).max(1),
    signalToNoiseRatio: z.number().finite().min(0.65).max(100),
    motionArtifactFraction: z.number().finite().min(0).max(1),
    intervalVariation: z.number().finite().min(0).max(1),
    validIntervals: z.number().int().min(3).max(20),
  })
  .strict()
  .superRefine((metrics, context) => {
    if (metrics.sampleRateHz < 8)
      context.addIssue({
        code: "custom",
        path: ["sampleRateHz"],
        message: "Signal sampling is too slow.",
      });
    if (metrics.coverage < 0.65)
      context.addIssue({
        code: "custom",
        path: ["coverage"],
        message: "Finger coverage is insufficient.",
      });
    if (metrics.exposureFraction < 0.8)
      context.addIssue({
        code: "custom",
        path: ["exposureFraction"],
        message: "Camera exposure is unstable.",
      });
    if (metrics.motionArtifactFraction > 0.12)
      context.addIssue({
        code: "custom",
        path: ["motionArtifactFraction"],
        message: "Movement artifacts are too high.",
      });
    if (metrics.intervalVariation > 0.2)
      context.addIssue({
        code: "custom",
        path: ["intervalVariation"],
        message: "Pulse intervals are unstable.",
      });
  });

export const pulseMeasurementInputSchema = z
  .object({
    submissionKey: z.string().uuid(),
    bpm: z.number().finite().int().min(40).max(180),
    measuredAt: z
      .string()
      .datetime({ offset: true })
      .refine(
        (value) => Date.parse(value) <= Date.now(),
        "Measurement time cannot be in the future.",
      ),
    durationSeconds: z.number().finite().int().min(30).max(45),
    signalQuality: z.literal("GOOD"),
    qualityMetrics: pulseQualityMetricsSchema,
    algorithmVersion: z.literal(PULSE_ALGORITHM_VERSION),
    measurementMethod: z.literal("CAMERA_PPG"),
    illuminationMode: z.enum(["TORCH", "AMBIENT"]).optional(),
  })
  .strict()
  .superRefine((measurement, context) => {
    if (measurement.illuminationMode !== "AMBIENT") return;
    const metrics = measurement.qualityMetrics;
    const strictChecks: Array<[keyof typeof metrics, boolean, string]> = [
      ["sampleRateHz", metrics.sampleRateHz >= 10, "Ambient sampling is too slow."],
      ["coverage", metrics.coverage >= 0.75, "Ambient finger coverage is insufficient."],
      ["exposureFraction", metrics.exposureFraction >= 0.9, "Ambient lighting is unstable."],
      ["signalToNoiseRatio", metrics.signalToNoiseRatio >= 1.1, "Ambient signal quality is too low."],
      ["motionArtifactFraction", metrics.motionArtifactFraction <= 0.08, "Ambient movement artifacts are too high."],
      ["intervalVariation", metrics.intervalVariation <= 0.12, "Ambient pulse intervals are unstable."],
      ["validIntervals", metrics.validIntervals >= 5, "Ambient measurement has too few valid intervals."],
    ];
    for (const [field, valid, message] of strictChecks) {
      if (!valid)
        context.addIssue({
          code: "custom",
          path: ["qualityMetrics", field],
          message,
        });
    }
  });

export type PulseMeasurementInput = z.infer<typeof pulseMeasurementInputSchema>;

export const pulseHistoryRecordSchema = z
  .object({
    id: z.string().min(1),
    bpm: z.number().int().min(40).max(180),
    measuredAt: z.string().datetime(),
    durationSeconds: z.number().int().min(30).max(45),
    signalQuality: z.literal("GOOD"),
    qualityMetrics: pulseQualityMetricsSchema,
    algorithmVersion: z.string(),
    measurementMethod: z.literal("CAMERA_PPG"),
    illuminationMode: z.enum(["TORCH", "AMBIENT"]).optional(),
  })
  .strict();

export const pulseHistoryResponseSchema = z
  .object({ measurements: z.array(pulseHistoryRecordSchema) })
  .strict();

export type PulseHistoryRecord = z.infer<typeof pulseHistoryRecordSchema>;
