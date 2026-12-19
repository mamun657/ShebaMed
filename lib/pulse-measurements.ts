import type { Db, ObjectId } from "mongodb";
import type { PulseQualityMetrics } from "./pulse-signal";
import {
  pulseHistoryRecordSchema,
  pulseHistoryResponseSchema,
  pulseMeasurementInputSchema,
  type PulseHistoryRecord,
  type PulseMeasurementInput,
} from "./pulse-schemas";
import { AppError } from "./security";

export {
  pulseHistoryRecordSchema,
  pulseHistoryResponseSchema,
  pulseMeasurementInputSchema,
  type PulseHistoryRecord,
  type PulseMeasurementInput,
};

export interface PulseMeasurementDocument extends Omit<PulseMeasurementInput, "measuredAt"> {
  _id?: ObjectId;
  patientId: string;
  measuredAt: Date;
  qualityMetrics: PulseQualityMetrics;
  status: "COMPLETED";
  createdAt: Date;
}

export interface PulseMeasurementStore {
  insertOne(document: Omit<PulseMeasurementDocument, "_id">): Promise<{ insertedId: ObjectId }>;
  findOne(filter: { patientId: string; submissionKey: string }): Promise<PulseMeasurementDocument | null>;
}

export function requirePulsePatient(role: string) {
  if (role !== "PATIENT") throw new AppError(403, "Patient account required");
}

export async function createPulseMeasurement(
  collection: PulseMeasurementStore,
  patientId: string,
  input: PulseMeasurementInput,
) {
  const document: Omit<PulseMeasurementDocument, "_id"> = {
    ...input,
    measuredAt: new Date(input.measuredAt),
    patientId,
    status: "COMPLETED",
    createdAt: new Date(),
  };
  try {
    const result = await collection.insertOne(document);
    return { measurement: { ...document, _id: result.insertedId }, duplicate: false };
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const existing = await collection.findOne({
      patientId,
      submissionKey: input.submissionKey,
    });
    if (!existing) throw error;
    return { measurement: existing, duplicate: true };
  }
}

export async function listPulseMeasurements(d: Db, patientId: string, days: number) {
  const measuredAt = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const measurements = await d
    .collection<PulseMeasurementDocument>("pulse_measurements")
    .find({ patientId, measuredAt: { $gte: measuredAt }, status: "COMPLETED" })
    .sort({ measuredAt: -1, _id: -1 })
    .limit(100)
    .toArray();
  return measurements.map((measurement) => ({
    id: String(measurement._id),
    bpm: measurement.bpm,
    measuredAt: measurement.measuredAt.toISOString(),
    durationSeconds: measurement.durationSeconds,
    signalQuality: measurement.signalQuality,
    qualityMetrics: measurement.qualityMetrics,
    algorithmVersion: measurement.algorithmVersion,
    measurementMethod: measurement.measurementMethod,
    ...(measurement.illuminationMode
      ? { illuminationMode: measurement.illuminationMode }
      : {}),
  }));
}

export function pulseHistoryDays(value: string | null) {
  const parsed = Number(value ?? 30);
  if (![7, 30, 90].includes(parsed))
    throw new AppError(400, "Choose a 7, 30, or 90 day pulse history range.");
  return parsed;
}
