import { z } from "zod";

const timezoneSchema = z.string().refine((value) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return value.length <= 64;
  } catch {
    return false;
  }
}, "Use a valid time zone.");

export const measurementKeys = [
  "measuredAt",
  "timezone",
  "systolic",
  "diastolic",
  "restingPulse",
  "sleepHours",
  "steps",
  "walkingMinutes",
  "heightCm",
  "weightKg",
] as const;

const measurementFields = {
  measuredAt: z.string().refine(
    (value) =>
      Number.isFinite(Date.parse(value)) &&
      /(?:Z|[+-]\d{2}:\d{2})$/i.test(value),
    "Use a valid measurement time.",
  ),
  timezone: timezoneSchema,
  systolic: z.number().finite().int().min(1).max(400).optional(),
  diastolic: z.number().finite().int().min(1).max(300).optional(),
  restingPulse: z.number().finite().int().min(1).max(300).optional(),
  sleepHours: z.number().finite().min(0).max(24).optional(),
  steps: z.number().finite().int().min(0).max(1000000).optional(),
  walkingMinutes: z.number().finite().int().min(0).max(1440).optional(),
  heightCm: z.number().finite().min(1).max(300).optional(),
  weightKg: z.number().finite().min(0.1).max(1000).optional(),
};

const measurementSchema = z
  .object(measurementFields)
  .strict()
  .superRefine((value, context) => {
    if ((value.systolic === undefined) !== (value.diastolic === undefined))
      context.addIssue({
        code: "custom",
        path: ["diastolic"],
        message: "Enter both blood pressure values.",
      });
    if (
      value.systolic !== undefined &&
      value.diastolic !== undefined &&
      value.systolic <= value.diastolic
    )
      context.addIssue({
        code: "custom",
        path: ["systolic"],
        message: "Systolic pressure must be greater than diastolic pressure.",
      });
    if (!measurementKeys.some((key) => key !== "measuredAt" && key !== "timezone" && value[key] !== undefined))
      context.addIssue({
        code: "custom",
        message: "Enter at least one measurement.",
      });
    if (Date.parse(value.measuredAt) > Date.now())
      context.addIssue({
        code: "custom",
        path: ["measuredAt"],
        message: "Measurements cannot be in the future.",
      });
  });

export const createHealthMeasurementSchema = measurementSchema.extend({
  submissionKey: z.string().min(8).max(100),
}).strict();

export const updateHealthMeasurementSchema = measurementSchema.extend({
  version: z.number().int().min(1),
}).strict();

export type HealthMeasurementInput = z.infer<typeof measurementSchema>;
export type CreateHealthMeasurementInput = z.infer<typeof createHealthMeasurementSchema>;
export type UpdateHealthMeasurementInput = z.infer<typeof updateHealthMeasurementSchema>;
