import { describe, expect, it } from "vitest";
import { calculateBmi, calculateWeightChange } from "../lib/health-calculations";
import { createHealthMeasurementSchema } from "../lib/health-validation";

const validInput = {
  measuredAt: new Date().toISOString(),
  timezone: "Asia/Dhaka",
  submissionKey: "patient-log-1234",
};

describe("health measurement calculations", () => {
  it("calculates BMI without rounding the stored value", () => {
    expect(calculateBmi(170, 85)).toBeCloseTo(29.4117647);
    expect(calculateBmi(170, 85)?.toFixed(1)).toBe("29.4");
  });

  it("returns no BMI for absent, zero, negative, or non-finite measurements", () => {
    expect(calculateBmi(null, 85)).toBeNull();
    expect(calculateBmi(170, null)).toBeNull();
    expect(calculateBmi(0, 85)).toBeNull();
    expect(calculateBmi(170, -1)).toBeNull();
    expect(calculateBmi(Number.POSITIVE_INFINITY, 85)).toBeNull();
  });

  it("uses the last measurement per day and requires two distinct dates for a change", () => {
    const weights = [
      { date: "2026-12-01", weightKg: 86, measuredAt: new Date("2026-12-01T10:00:00Z") },
      { date: "2026-12-02", weightKg: 85.5, measuredAt: new Date("2026-12-02T10:00:00Z") },
      { date: "2026-12-02", weightKg: 85, measuredAt: new Date("2026-12-02T13:00:00Z") },
    ];
    expect(calculateWeightChange(weights)).toEqual({
      kilograms: -1,
      from: "2026-12-01",
      to: "2026-12-02",
    });
    expect(calculateWeightChange([weights[0]])).toBeNull();
    expect(
      calculateWeightChange([
        weights[0],
        { ...weights[0], weightKg: 86, measuredAt: new Date("2026-12-02T10:00:00Z"), date: "2026-12-02" },
      ])?.kilograms,
    ).toBe(0);
  });
});

describe("health measurement validation", () => {
  it("accepts partial entries, including a real zero steps measurement", () => {
    expect(
      createHealthMeasurementSchema.safeParse({ ...validInput, steps: 0 }).success,
    ).toBe(true);
    expect(
      createHealthMeasurementSchema.safeParse({ ...validInput, restingPulse: 72 }).success,
    ).toBe(true);
  });

  it("requires a complete and valid blood pressure pair", () => {
    expect(
      createHealthMeasurementSchema.safeParse({ ...validInput, systolic: 120 }).success,
    ).toBe(false);
    expect(
      createHealthMeasurementSchema.safeParse({
        ...validInput,
        systolic: 80,
        diastolic: 90,
      }).success,
    ).toBe(false);
    expect(
      createHealthMeasurementSchema.safeParse({
        ...validInput,
        systolic: 120,
        diastolic: 80,
      }).success,
    ).toBe(true);
  });

  it("rejects empty measurements, invalid timestamps, future values, and unsupported fields", () => {
    expect(createHealthMeasurementSchema.safeParse(validInput).success).toBe(false);
    expect(
      createHealthMeasurementSchema.safeParse({
        ...validInput,
        measuredAt: "not-a-date",
        steps: 4,
      }).success,
    ).toBe(false);
    expect(
      createHealthMeasurementSchema.safeParse({
        ...validInput,
        measuredAt: new Date(Date.now() + 60000).toISOString(),
        steps: 4,
      }).success,
    ).toBe(false);
    expect(
      createHealthMeasurementSchema.safeParse({
        ...validInput,
        steps: 4,
        patientId: "another-patient",
      }).success,
    ).toBe(false);
    expect(
      createHealthMeasurementSchema.safeParse({ ...validInput, steps: Number.NaN }).success,
    ).toBe(false);
  });
});
