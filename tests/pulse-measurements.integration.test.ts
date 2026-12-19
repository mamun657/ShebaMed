import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ObjectId } from "mongodb";
import { connection, db, setup } from "../lib/db";
import {
  createPulseMeasurement,
  listPulseMeasurements,
  pulseMeasurementInputSchema,
  type PulseMeasurementDocument,
} from "../lib/pulse-measurements";

const enabled = Boolean(process.env.TEST_MONGODB_URI);
let patientId = "";
let otherPatientId = "";

describe.skipIf(!enabled)("pulse measurement MongoDB integration", () => {
  beforeAll(async () => {
    process.env.MONGODB_URI = process.env.TEST_MONGODB_URI;
    process.env.MONGODB_DB_NAME = `shebamed_pulse_test_${randomBytes(8).toString("hex")}`;
    process.env.AUTH_SECRET = randomBytes(32).toString("hex");
    patientId = new ObjectId().toHexString();
    otherPatientId = new ObjectId().toHexString();
    await setup();
  });

  afterAll(async () => {
    if (!enabled) return;
    await (await db()).dropDatabase();
    await connection().close();
  });

  it("persists idempotently and returns only the authenticated patient's history", async () => {
    const collection = (await db()).collection<PulseMeasurementDocument>("pulse_measurements");
    const input = pulseMeasurementInputSchema.parse({
      submissionKey: randomUUID(),
      bpm: 73,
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
      algorithmVersion: "camera-ppg-1.1.0",
      measurementMethod: "CAMERA_PPG",
    });
    const first = await createPulseMeasurement(collection, patientId, input);
    const retry = await createPulseMeasurement(collection, patientId, input);
    await createPulseMeasurement(
      collection,
      otherPatientId,
      pulseMeasurementInputSchema.parse({
        ...input,
        submissionKey: randomUUID(),
      }),
    );

    expect(first.duplicate).toBe(false);
    expect(retry.duplicate).toBe(true);
    const history = await listPulseMeasurements(await db(), patientId, 90);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      bpm: 73,
      signalQuality: "GOOD",
      durationSeconds: 30,
    });
    expect(history[0]).not.toHaveProperty("patientId");
    expect(await listPulseMeasurements(await db(), otherPatientId, 90)).toHaveLength(1);
  });
});
