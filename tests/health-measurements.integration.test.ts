import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ObjectId } from "mongodb";
import { connection, db, setup } from "../lib/db";
import {
  createHealthMeasurement,
  healthSummary,
  updateHealthMeasurement,
  type HealthMeasurement,
} from "../lib/health-measurements";
import {
  createHealthMeasurementSchema,
  updateHealthMeasurementSchema,
} from "../lib/health-validation";

const enabled = Boolean(process.env.TEST_MONGODB_URI);
let patientId = "";
let otherPatientId = "";

describe.skipIf(!enabled)("health measurement MongoDB integration", () => {
  beforeAll(async () => {
    process.env.MONGODB_URI = process.env.TEST_MONGODB_URI;
    process.env.MONGODB_DB_NAME = `shebamed_test_${randomBytes(8).toString("hex")}`;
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

  it("persists patient-owned entries, deduplicates retries, and resolves current summary values", async () => {
    const collection = (await db()).collection<HealthMeasurement>("health_measurements");
    const input = createHealthMeasurementSchema.parse({
      measuredAt: new Date().toISOString(),
      timezone: "Asia/Dhaka",
      submissionKey: "synthetic-entry-key-01",
      heightCm: 170,
      weightKg: 85,
      restingPulse: 77,
    });
    const first = await createHealthMeasurement(collection, patientId, input);
    const retry = await createHealthMeasurement(collection, patientId, input);
    expect(first.duplicate).toBe(false);
    expect(retry.duplicate).toBe(true);
    expect(String(retry.measurement._id)).toBe(String(first.measurement._id));

    await createHealthMeasurement(
      collection,
      patientId,
      createHealthMeasurementSchema.parse({
        measuredAt: new Date().toISOString(),
        timezone: "Asia/Dhaka",
        submissionKey: "synthetic-daily-values-key",
        sleepHours: 0,
        steps: 0,
      }),
    );
    const summary = await healthSummary(await db(), patientId);
    expect(summary.bmi).toBeCloseTo(29.4117647);
    expect(summary.sleep?.value).toBe(0);
    expect(summary.steps?.value).toBe(0);
  });

  it("preserves omitted fields during a correction and rejects stale or cross-patient updates", async () => {
    const collection = (await db()).collection<HealthMeasurement>("health_measurements");
    const created = await createHealthMeasurement(
      collection,
      patientId,
      createHealthMeasurementSchema.parse({
        measuredAt: new Date().toISOString(),
        timezone: "Asia/Dhaka",
        submissionKey: "synthetic-correction-key",
        weightKg: 85,
      }),
    );
    const update = updateHealthMeasurementSchema.parse({
      measuredAt: new Date().toISOString(),
      timezone: "Asia/Dhaka",
      version: 1,
      restingPulse: 70,
    });
    const updated = await updateHealthMeasurement(
      collection,
      patientId,
      created.measurement._id!,
      update,
    );
    expect(updated).toMatchObject({ version: 2, weightKg: 85, restingPulse: 70 });
    expect(updated?.correctionHistory).toHaveLength(1);

    await expect(
      updateHealthMeasurement(collection, patientId, created.measurement._id!, update),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      updateHealthMeasurement(collection, otherPatientId, created.measurement._id!, update),
    ).rejects.toMatchObject({ status: 404 });
    expect((await healthSummary(await db(), otherPatientId)).weightKg).toBeNull();
  });
});
