import type { Collection, Db, Document, ObjectId } from "mongodb";
import { addDays, todayIn, zonedTimeToUtc } from "./medadhere";
import { patientTimezone } from "./medadhere-service";
import { AppError } from "./security";
import { calculateBmi, calculateWeightChange } from "./health-calculations";
import {
  measurementKeys,
  type CreateHealthMeasurementInput,
  type HealthMeasurementInput,
  type UpdateHealthMeasurementInput,
} from "./health-validation";

export type HealthMeasurement = Omit<HealthMeasurementInput, "measuredAt"> & {
  _id?: ObjectId;
  measuredAt: Date;
  patientId: string;
  submissionKey: string;
  source: "MANUAL";
  verification: "PATIENT_REPORTED";
  version: number;
  createdAt: Date;
  updatedAt: Date;
  correctionHistory?: Document[];
};

function localDate(value: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const fields = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${fields.year}-${fields.month}-${fields.day}`;
}

function latest<T extends Document>(
  value: T | null,
  key: keyof T,
) {
  return value && typeof value[key] === "number"
    ? { value: value[key] as number, measuredAt: value.measuredAt as Date }
    : null;
}

export async function healthSummary(d: Db, patientId: string) {
  const timezone = await patientTimezone(d, patientId);
  const today = todayIn(timezone);
  const start = zonedTimeToUtc(today, "00:00", timezone);
  const end = zonedTimeToUtc(addDays(today, 1), "00:00", timezone);
  const collection = d.collection<HealthMeasurement>("health_measurements");
  const latestOptions = { sort: { measuredAt: -1 as const, _id: -1 as const } };
  const [bloodPressure, pulse, height, weight, lastMeasurement, sleep, steps, dailyRows, recentRows] =
    await Promise.all([
      collection.findOne(
        { patientId, systolic: { $exists: true }, diastolic: { $exists: true } },
        latestOptions,
      ),
      collection.findOne({ patientId, restingPulse: { $exists: true } }, latestOptions),
      collection.findOne({ patientId, heightCm: { $exists: true } }, latestOptions),
      collection.findOne({ patientId, weightKg: { $exists: true } }, latestOptions),
      collection.findOne({ patientId }, latestOptions),
      collection.findOne(
        { patientId, measuredAt: { $gte: start, $lt: end }, sleepHours: { $exists: true } },
        latestOptions,
      ),
      collection.findOne(
        { patientId, measuredAt: { $gte: start, $lt: end }, steps: { $exists: true } },
        latestOptions,
      ),
      collection
        .find({
          patientId,
          measuredAt: { $gte: zonedTimeToUtc(addDays(today, -29), "00:00", timezone), $lt: end },
          weightKg: { $exists: true },
        })
        .sort({ measuredAt: 1, _id: 1 })
        .toArray(),
      collection
        .find({ patientId })
        .sort({ measuredAt: -1, _id: -1 })
        .limit(20)
        .toArray(),
    ]);

  const weightsByDate = new Map<string, { date: string; weightKg: number; measuredAt: Date }>();
  for (const row of dailyRows) {
    if (typeof row.weightKg === "number") {
      const date = localDate(row.measuredAt, timezone);
      weightsByDate.set(date, { date, weightKg: row.weightKg, measuredAt: row.measuredAt });
    }
  }
  const weightHistory = [...weightsByDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  const heightCm = typeof height?.heightCm === "number" ? height.heightCm : null;
  const weightKg = typeof weight?.weightKg === "number" ? weight.weightKg : null;

  return {
    timezone,
    today,
    bloodPressure: bloodPressure
      ? {
          systolic: bloodPressure.systolic,
          diastolic: bloodPressure.diastolic,
          measuredAt: bloodPressure.measuredAt,
        }
      : null,
    restingPulse: latest(pulse, "restingPulse"),
    sleep: latest(sleep, "sleepHours"),
    steps: latest(steps, "steps"),
    heightCm,
    heightMeasuredAt: height?.measuredAt ?? null,
    weightKg,
    weightMeasuredAt: weight?.measuredAt ?? null,
    bmi: calculateBmi(heightCm, weightKg),
    weightHistory: weightHistory.map(({ date, weightKg: value }) => ({ date, weightKg: value })),
    weightChange: calculateWeightChange(weightHistory),
    lastMeasuredAt: lastMeasurement?.measuredAt ?? null,
    recentMeasurements: recentRows.map((row) => ({
      id: String(row._id),
      version: row.version,
      measuredAt: row.measuredAt,
      timezone: row.timezone,
      values: {
        ...(row.systolic !== undefined ? { systolic: row.systolic } : {}),
        ...(row.diastolic !== undefined ? { diastolic: row.diastolic } : {}),
        ...(row.restingPulse !== undefined ? { restingPulse: row.restingPulse } : {}),
        ...(row.sleepHours !== undefined ? { sleepHours: row.sleepHours } : {}),
        ...(row.steps !== undefined ? { steps: row.steps } : {}),
        ...(row.walkingMinutes !== undefined ? { walkingMinutes: row.walkingMinutes } : {}),
        ...(row.heightCm !== undefined ? { heightCm: row.heightCm } : {}),
        ...(row.weightKg !== undefined ? { weightKg: row.weightKg } : {}),
      },
    })),
  };
}

export async function createHealthMeasurement(
  collection: Collection<HealthMeasurement>,
  patientId: string,
  input: CreateHealthMeasurementInput,
) {
  const now = new Date();
  const { submissionKey } = input;
  const document: Omit<HealthMeasurement, "_id"> = {
    measuredAt: new Date(input.measuredAt),
    timezone: input.timezone,
    ...(input.systolic !== undefined ? { systolic: input.systolic } : {}),
    ...(input.diastolic !== undefined ? { diastolic: input.diastolic } : {}),
    ...(input.restingPulse !== undefined ? { restingPulse: input.restingPulse } : {}),
    ...(input.sleepHours !== undefined ? { sleepHours: input.sleepHours } : {}),
    ...(input.steps !== undefined ? { steps: input.steps } : {}),
    ...(input.walkingMinutes !== undefined ? { walkingMinutes: input.walkingMinutes } : {}),
    ...(input.heightCm !== undefined ? { heightCm: input.heightCm } : {}),
    ...(input.weightKg !== undefined ? { weightKg: input.weightKg } : {}),
    patientId,
    submissionKey,
    source: "MANUAL",
    verification: "PATIENT_REPORTED",
    version: 1,
    createdAt: now,
    updatedAt: now,
  };
  try {
    const result = await collection.insertOne(document);
    return { measurement: { ...document, _id: result.insertedId }, duplicate: false };
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const existing = await collection.findOne({ patientId, submissionKey });
    if (!existing) throw error;
    return { measurement: existing, duplicate: true };
  }
}

export async function updateHealthMeasurement(
  collection: Collection<HealthMeasurement>,
  patientId: string,
  id: ObjectId,
  input: UpdateHealthMeasurementInput,
) {
  const { version, measuredAt, timezone } = input;
  const values = {
    measuredAt: new Date(measuredAt),
    timezone,
    ...(input.systolic !== undefined ? { systolic: input.systolic } : {}),
    ...(input.diastolic !== undefined ? { diastolic: input.diastolic } : {}),
    ...(input.restingPulse !== undefined ? { restingPulse: input.restingPulse } : {}),
    ...(input.sleepHours !== undefined ? { sleepHours: input.sleepHours } : {}),
    ...(input.steps !== undefined ? { steps: input.steps } : {}),
    ...(input.walkingMinutes !== undefined ? { walkingMinutes: input.walkingMinutes } : {}),
    ...(input.heightCm !== undefined ? { heightCm: input.heightCm } : {}),
    ...(input.weightKg !== undefined ? { weightKg: input.weightKg } : {}),
  };
  const current = await collection.findOne({ _id: id, patientId });
  if (!current) throw new AppError(404, "Health measurement not found");
  const result = await collection.updateOne(
    { _id: id, patientId, version },
    {
      $set: { ...values, version: version + 1, updatedAt: new Date() },
      $push: {
        correctionHistory: {
          $each: [
            {
              version: current.version,
              measuredAt: current.measuredAt,
              values: Object.fromEntries(
                measurementKeys
                  .filter((key) => key in current)
                  .map((key) => [key, current[key]]),
              ),
              correctedAt: new Date(),
            },
          ],
          $slice: -10,
        },
      },
    },
  );
  if (!result.matchedCount) throw new AppError(409, "This measurement changed. Reload and try again.");
  return collection.findOne({ _id: id, patientId });
}
