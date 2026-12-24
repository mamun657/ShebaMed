import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import {
  createPulseMeasurement,
  pulseHistoryDays,
  pulseHistoryResponseSchema,
  pulseMeasurementInputSchema,
  requirePulsePatient,
  type PulseMeasurementDocument,
} from "../lib/pulse-measurements";
import { PULSE_ALGORITHM_VERSION } from "../lib/pulse-signal";

const validInput = {
  submissionKey: "0caab36a-2064-4c45-87bb-1f5769fb3d39",
  bpm: 72,
  measuredAt: new Date().toISOString(),
  durationSeconds: 30,
  signalQuality: "GOOD",
  qualityMetrics: {
    sampleRateHz: 15,
    coverage: 0.9,
    exposureFraction: 1,
    signalToNoiseRatio: 2,
    motionArtifactFraction: 0.01,
    intervalVariation: 0.04,
    validIntervals: 6,
  },
  algorithmVersion: PULSE_ALGORITHM_VERSION,
  measurementMethod: "CAMERA_PPG",
} as const;

function fakeStore() {
  const rows: PulseMeasurementDocument[] = [];
  return {
    rows,
    async insertOne(document: Omit<PulseMeasurementDocument, "_id">) {
      if (
        rows.some(
          (row) =>
            row.patientId === document.patientId &&
            row.submissionKey === document.submissionKey,
        )
      )
        throw Object.assign(new Error("duplicate"), { code: 11000 });
      rows.push({ ...document, _id: new ObjectId() });
      return { insertedId: rows[rows.length - 1]._id! };
    },
    async findOne(filter: { patientId: string; submissionKey: string }) {
      return (
        rows.find(
          (row) =>
            row.patientId === filter.patientId &&
            row.submissionKey === filter.submissionKey,
        ) ?? null
      );
    },
  };
}

describe("camera pulse measurement validation and persistence", () => {
  it("accepts only a completed derived camera measurement", () => {
    expect(pulseMeasurementInputSchema.safeParse(validInput).success).toBe(true);
    expect(
      pulseMeasurementInputSchema.safeParse({
        ...validInput,
        patientId: "client-controlled-patient",
      }).success,
    ).toBe(false);
    expect(
      pulseMeasurementInputSchema.safeParse({
        ...validInput,
        bpm: 220,
      }).success,
    ).toBe(false);
    expect(
      pulseMeasurementInputSchema.safeParse({
        ...validInput,
        qualityMetrics: { ...validInput.qualityMetrics, coverage: 5 },
      }).success,
    ).toBe(false);
    expect(
      pulseMeasurementInputSchema.safeParse({
        ...validInput,
        qualityMetrics: { ...validInput.qualityMetrics, motionArtifactFraction: 0.9 },
      }).success,
    ).toBe(false);
    expect(
      pulseMeasurementInputSchema.safeParse({
        ...validInput,
        cameraFrames: ["not accepted by the endpoint"],
      }).success,
    ).toBe(false);
  });

  it("requires the stricter signal metrics for ambient-light measurements", () => {
    expect(
      pulseMeasurementInputSchema.safeParse({
        ...validInput,
        illuminationMode: "AMBIENT",
      }).success,
    ).toBe(true);
    expect(
      pulseMeasurementInputSchema.safeParse({
        ...validInput,
        illuminationMode: "AMBIENT",
        qualityMetrics: { ...validInput.qualityMetrics, coverage: 0.7 },
      }).success,
    ).toBe(false);
    expect(
      pulseMeasurementInputSchema.safeParse({
        ...validInput,
        illuminationMode: "AMBIENT",
        qualityMetrics: {
          ...validInput.qualityMetrics,
          signalToNoiseRatio: 0.9,
        },
      }).success,
    ).toBe(false);
  });

  it("persists the selected illumination mode with the measurement", async () => {
    const store = fakeStore();
    const input = pulseMeasurementInputSchema.parse({
      ...validInput,
      illuminationMode: "AMBIENT",
    });
    const saved = await createPulseMeasurement(store, "patient-a", input);
    expect(saved.measurement.illuminationMode).toBe("AMBIENT");
  });

  it("deduplicates retries for one owner without cross-patient disclosure", async () => {
    const store = fakeStore();
    const input = pulseMeasurementInputSchema.parse(validInput);
    const first = await createPulseMeasurement(store, "patient-a", input);
    const retry = await createPulseMeasurement(store, "patient-a", input);
    const otherOwner = await createPulseMeasurement(store, "patient-b", input);

    expect(first.duplicate).toBe(false);
    expect(retry.duplicate).toBe(true);
    expect(String(retry.measurement._id)).toBe(String(first.measurement._id));
    expect(otherOwner.duplicate).toBe(false);
    expect(store.rows.map((row) => row.patientId)).toEqual(["patient-a", "patient-b"]);
  });

  it("limits history ranges to supported windows", () => {
    expect(pulseHistoryDays("7")).toBe(7);
    expect(pulseHistoryDays(null)).toBe(30);
    expect(() => pulseHistoryDays("365")).toThrow("Choose a 7, 30, or 90 day");
  });

  it("uses the documented history response shape and omits ownership fields", () => {
    const record = pulseHistoryResponseSchema.parse({
      measurements: [{
        id: "measurement-id",
        bpm: 72,
        measuredAt: new Date().toISOString(),
        durationSeconds: 30,
        signalQuality: "GOOD",
        qualityMetrics: validInput.qualityMetrics,
        algorithmVersion: PULSE_ALGORITHM_VERSION,
        measurementMethod: "CAMERA_PPG",
      }],
    });
    expect(record.measurements).toHaveLength(1);
    expect(
      pulseHistoryResponseSchema.safeParse([{ ...record.measurements[0] }]).success,
    ).toBe(false);
  });

  it("allows only authenticated patient roles into the pulse endpoints", () => {
    expect(() => requirePulsePatient("PATIENT")).not.toThrow();
    expect(() => requirePulsePatient("DOCTOR")).toThrow("Patient account required");
    expect(() => requirePulsePatient("ADMIN")).toThrow("Patient account required");
  });
});
