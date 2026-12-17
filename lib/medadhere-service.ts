import { createHash } from "node:crypto";
import { ObjectId, type Db, type Document } from "mongodb";
import { z } from "zod";
import { AppError } from "./security";
import {
  addDays,
  canRecordDose,
  defaultReminderPreferences,
  defaultTimezone,
  displayPlanStatus,
  effectiveDoseStatus,
  isPrescriptionEligible,
  maxSnoozes,
  medicineVerificationStates,
  missedAfterMinutes,
  nextPlanStatus,
  nextUpcomingDose,
  notificationUrl,
  occurrencesBetween,
  planInputSchema,
  pushSubscriptionSchema,
  reminderPreferencesSchema,
  snoozeUntil,
  summarizeAdherence,
  todayIn,
  zonedTimeToUtc,
  type AdherenceView,
  type DoseView,
  type MedicationOverview,
  type MedicationPlanView,
  type MedicineVerification,
  type NotificationFeed,
  type PlanAction,
  type PlanInput,
  type PrescriptionView,
  type PrnMedicineView,
  type ReminderPreferences,
  type ReminderSettingsView,
  type SchedulablePlan,
  type StoredDoseStatus,
  type StoredMedicine,
} from "./medadhere";
import { isAllowedPushEndpoint, vapidConfig } from "./web-push";

export const medicationCollections = [
  "medication_plans",
  "medication_dose_events",
  "medication_reminder_preferences",
  "medication_push_subscriptions",
  "medication_notifications",
] as const;

const workerOfflineAfterMs = 60 * 1000;

const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : null);

function objectId(value: string, message = "Not found") {
  if (!ObjectId.isValid(value) || !/^[a-f0-9]{24}$/.test(value)) throw new AppError(404, message);
  return new ObjectId(value);
}

function isDuplicateKey(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const value = error as { code?: number; writeErrors?: { code?: number }[] };
  return value.code === 11000 || (Array.isArray(value.writeErrors) && value.writeErrors.every((item) => item.code === 11000));
}

export async function getPreferences(d: Db, patientId: string): Promise<ReminderPreferences> {
  const stored = await d.collection("medication_reminder_preferences").findOne({ patientId });
  if (!stored) return { ...defaultReminderPreferences };
  const parsed = reminderPreferencesSchema.safeParse({ ...defaultReminderPreferences, ...stored, email: false });
  return parsed.success ? parsed.data : { ...defaultReminderPreferences };
}

export async function patientTimezone(d: Db, patientId: string) {
  return (await getPreferences(d, patientId)).timezone || defaultTimezone;
}

function toPlanView(plan: Document, today: string): MedicationPlanView {
  return {
    id: String(plan._id),
    name: plan.name,
    status: plan.status,
    displayStatus: displayPlanStatus(plan as SchedulablePlan, today),
    startDate: plan.startDate,
    endDate: plan.endDate ?? null,
    timezone: plan.timezone,
    instructions: plan.instructions ?? "",
    sourceType: plan.sourceType,
    sourceDocumentId: plan.sourceDocumentId ?? null,
    sourceVerification: plan.sourceVerification,
    medicines: plan.medicines,
    createdAt: iso(plan.createdAt)!,
    updatedAt: iso(plan.updatedAt)!,
  };
}

async function resolveMedicines(
  d: Db,
  patientId: string,
  input: PlanInput,
  existing: StoredMedicine[] = [],
): Promise<StoredMedicine[]> {
  const documentIds = [...new Set(input.medicines.map((medicine) => medicine.sourceDocumentId).filter((id): id is string => !!id))];
  const documents = new Map<string, Document>();
  for (const id of documentIds) {
    const doc = await d.collection("medical_documents").findOne({ _id: objectId(id, "Prescription not found"), patientId });
    if (!isPrescriptionEligible(doc as never, patientId))
      throw new AppError(400, "This prescription is not available for medication plans.");
    documents.set(id, doc!);
  }
  const existingById = new Map(existing.map((medicine) => [medicine.id, medicine]));
  return input.medicines.map((medicine) => {
    if (medicine.id && !existingById.has(medicine.id)) throw new AppError(400, "Invalid medicine reference.");
    let sourcePage: number | null = null;
    let sourceText: string | null = null;
    let verification: MedicineVerification = "PATIENT_ENTERED";
    if (medicine.sourceDocumentId && medicine.sourceMedicineIndex !== null) {
      const doc = documents.get(medicine.sourceDocumentId);
      const issued = doc?.documentSource === "TELEMEDICINE_PRESCRIPTION";
      const source = issued
        ? (doc?.issuedPrescription?.medicines?.[medicine.sourceMedicineIndex] as Record<string, unknown> | undefined)
        : doc?.confirmed?.prescription?.medicines?.[medicine.sourceMedicineIndex];
      if (!source) throw new AppError(400, "This prescription medicine was not found.");
      sourcePage = issued ? null : Number(source.page) || null;
      sourceText = !issued && typeof source.sourceText === "string" ? source.sourceText : null;
      const review = issued
        ? "CLINICIAN_AUTHORED"
        : medicineVerificationStates.find((state) => state === source.review) ?? "NEEDS_REVIEW";
      const unchanged =
        String(source.name ?? "").trim().toLowerCase() === medicine.name.toLowerCase() &&
        (source.strength ?? "") === medicine.strength;
      verification = unchanged ? review : "PATIENT_ENTERED";
    }
    return {
      id: medicine.id ?? new ObjectId().toHexString(),
      name: medicine.name,
      strength: medicine.strength,
      dosage: medicine.dosage,
      route: medicine.route,
      frequency: medicine.frequency,
      times: medicine.asNeeded ? [] : [...medicine.times].sort(),
      weekdays: [...medicine.weekdays].sort(),
      durationDays: medicine.durationDays,
      startDate: medicine.startDate,
      endDate: medicine.endDate,
      instructions: medicine.instructions,
      asNeeded: medicine.asNeeded,
      sourceDocumentId: medicine.sourceDocumentId,
      sourceMedicineIndex: medicine.sourceMedicineIndex,
      sourcePage,
      sourceText,
      verification,
    };
  });
}

function planSource(medicines: StoredMedicine[]) {
  const sources = [...new Set(medicines.map((medicine) => medicine.sourceDocumentId).filter(Boolean))];
  if (!sources.length) return { sourceType: "MANUAL", sourceDocumentId: null, sourceVerification: "PATIENT_ENTERED" };
  const states = medicines.filter((medicine) => medicine.sourceDocumentId).map((medicine) => medicine.verification);
  return {
    sourceType: "PRESCRIPTION",
    sourceDocumentId: sources.length === 1 ? sources[0] : null,
    sourceVerification: states.every((state) => state === "READ_FROM_DOCUMENT")
      ? "READ_FROM_DOCUMENT"
      : states.includes("NEEDS_REVIEW")
        ? "NEEDS_REVIEW"
        : "PATIENT_ENTERED",
  };
}

async function removeFuturePending(d: Db, patientId: string, planId: string, now: Date) {
  await d.collection("medication_dose_events").deleteMany({
    patientId,
    planId,
    status: "PENDING",
    prn: { $ne: true },
    scheduledAt: { $gt: now },
  });
}

export async function listPlans(d: Db, patientId: string, now = new Date()) {
  const [timezone, plans] = await Promise.all([
    patientTimezone(d, patientId),
    d
      .collection("medication_plans")
      .find({ patientId })
      .project({
        _id: 1,
        name: 1,
        status: 1,
        startDate: 1,
        endDate: 1,
        timezone: 1,
        instructions: 1,
        sourceType: 1,
        sourceDocumentId: 1,
        sourceVerification: 1,
        medicines: 1,
        createdAt: 1,
        updatedAt: 1,
      })
      .sort({ updatedAt: -1 })
      .limit(200)
      .toArray(),
  ]);
  const today = todayIn(timezone, now);
  return plans.map((plan) => toPlanView(plan, today));
}

export async function createPlan(
  d: Db,
  patientId: string,
  body: unknown,
  requestId: string | null,
  now = new Date(),
) {
  const input = planInputSchema.parse(body);
  if (requestId) {
    const existing = await d.collection("medication_plans").findOne({ patientId, requestId });
    if (existing) return { plan: toPlanView(existing, todayIn(existing.timezone, now)), created: false };
  }
  const medicines = await resolveMedicines(d, patientId, input);
  const plan = {
    patientId,
    name: input.name,
    status: "ACTIVE",
    startDate: input.startDate,
    endDate: input.endDate,
    timezone: input.timezone,
    instructions: input.instructions,
    ...planSource(medicines),
    medicines,
    scheduleEffectiveFrom:
      now > zonedTimeToUtc(input.startDate, "00:00", input.timezone)
        ? now
        : zonedTimeToUtc(input.startDate, "00:00", input.timezone),
    createdBy: patientId,
    createdAt: now,
    updatedAt: now,
    version: 1,
    ...(requestId ? { requestId } : {}),
  };
  try {
    const result = await d.collection("medication_plans").insertOne(plan);
    return { plan: toPlanView({ ...plan, _id: result.insertedId }, todayIn(input.timezone, now)), created: true };
  } catch (error) {
    if (requestId && isDuplicateKey(error)) {
      const existing = await d.collection("medication_plans").findOne({ patientId, requestId });
      if (existing) return { plan: toPlanView(existing, todayIn(existing.timezone, now)), created: false };
    }
    throw error;
  }
}

async function ownedPlan(d: Db, patientId: string, planId: string) {
  const plan = await d.collection("medication_plans").findOne({ _id: objectId(planId, "Medication plan not found"), patientId });
  if (!plan) throw new AppError(404, "Medication plan not found");
  return plan;
}

export async function updatePlan(
  d: Db,
  patientId: string,
  planId: string,
  body: unknown,
  now = new Date(),
) {
  const plan = await ownedPlan(d, patientId, planId);
  if (!["ACTIVE", "PAUSED"].includes(plan.status))
    throw new AppError(409, "Completed or cancelled plans cannot be edited.");
  const raw = (body && typeof body === "object" ? body : {}) as { version?: unknown };
  const input = planInputSchema.parse(body);
  const medicines = await resolveMedicines(d, patientId, input, plan.medicines);
  const expectedVersion = typeof raw.version === "number" ? raw.version : plan.version;
  const result = await d.collection("medication_plans").findOneAndUpdate(
    { _id: plan._id, patientId, version: expectedVersion, status: { $in: ["ACTIVE", "PAUSED"] } },
    {
      $set: {
        name: input.name,
        startDate: input.startDate,
        endDate: input.endDate,
        timezone: input.timezone,
        instructions: input.instructions,
        ...planSource(medicines),
        medicines,
        scheduleEffectiveFrom: now > zonedTimeToUtc(input.startDate, "00:00", input.timezone)
          ? now
          : zonedTimeToUtc(input.startDate, "00:00", input.timezone),
        updatedAt: now,
      },
      $inc: { version: 1 },
    },
    { returnDocument: "after" },
  );
  if (!result) throw new AppError(409, "This plan changed. Refresh and try again.");
  await removeFuturePending(d, patientId, planId, now);
  return toPlanView(result, todayIn(result.timezone, now));
}

export async function changePlanStatus(
  d: Db,
  patientId: string,
  planId: string,
  action: PlanAction,
  now = new Date(),
) {
  const plan = await ownedPlan(d, patientId, planId);
  const next = nextPlanStatus(plan.status, action);
  if (!next) {
    const target = { pause: "PAUSED", resume: "ACTIVE", complete: "COMPLETED", cancel: "CANCELLED" }[action];
    if (plan.status === target) return { plan: toPlanView(plan, todayIn(plan.timezone, now)), changed: false };
    throw new AppError(409, "This plan cannot change to that status.");
  }
  const set: Document = { status: next, updatedAt: now, [`${next.toLowerCase()}At`]: now };
  if (next === "ACTIVE") set.scheduleEffectiveFrom = now;
  const result = await d.collection("medication_plans").findOneAndUpdate(
    { _id: plan._id, patientId, status: plan.status },
    { $set: set, $inc: { version: 1 } },
    { returnDocument: "after" },
  );
  if (!result) throw new AppError(409, "This plan changed. Refresh and try again.");
  if (next !== "ACTIVE") await removeFuturePending(d, patientId, planId, now);
  return { plan: toPlanView(result, todayIn(result.timezone, now)), changed: true };
}

export async function ensureDoseEvents(d: Db, patientId: string, from: string, to: string, now = new Date()) {
  const plans = (await d
    .collection("medication_plans")
    .find({ patientId, status: "ACTIVE", startDate: { $lte: to }, $or: [{ endDate: null }, { endDate: { $gte: from } }] })
    .project({
      _id: 1,
      patientId: 1,
      status: 1,
      startDate: 1,
      endDate: 1,
      timezone: 1,
      scheduleEffectiveFrom: 1,
      medicines: 1,
    })
    .toArray()) as unknown as SchedulablePlan[];
  const operations = plans.flatMap((plan) =>
    occurrencesBetween(plan, from, to).map((occurrence) => ({
      updateOne: {
        filter: { planId: occurrence.planId, medicineId: occurrence.medicineId, scheduledAt: occurrence.scheduledAt },
        update: {
          $setOnInsert: {
            ...occurrence,
            patientId,
            status: "PENDING",
            statusSource: null,
            recordedAt: null,
            takenAt: null,
            notes: "",
            snoozedUntil: null,
            snoozeCount: 0,
            prn: false,
            version: 1,
            corrections: [],
            createdAt: now,
            updatedAt: now,
          },
        },
        upsert: true,
      },
    })),
  );
  if (!operations.length) return 0;
  try {
    const result = await d.collection("medication_dose_events").bulkWrite(operations, { ordered: false });
    return result.upsertedCount;
  } catch (error) {
    if (isDuplicateKey(error)) return 0;
    throw error;
  }
}

async function plansById(d: Db, patientId: string, ids: string[]) {
  const unique = [...new Set(ids)].filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
  const plans = unique.length
    ? await d
        .collection("medication_plans")
        .find({ _id: { $in: unique }, patientId })
        .project({ _id: 1, name: 1, medicines: 1 })
        .toArray()
    : [];
  return new Map(plans.map((plan) => [String(plan._id), plan]));
}

function toDoseView(event: Document, plan: Document | undefined, now: Date): DoseView {
  const medicine = (plan?.medicines as StoredMedicine[] | undefined)?.find((item) => item.id === event.medicineId);
  return {
    id: String(event._id),
    planId: event.planId,
    planName: plan?.name ?? "",
    medicineId: event.medicineId,
    name: medicine?.name ?? event.medicineName ?? "",
    strength: medicine?.strength ?? "",
    dosage: medicine?.dosage ?? "",
    route: medicine?.route ?? "",
    instructions: medicine?.instructions ?? "",
    scheduledDate: event.scheduledDate,
    scheduledTime: event.scheduledTime,
    scheduledAt: iso(event.scheduledAt)!,
    timezone: event.timezone,
    status: event.status,
    displayStatus: effectiveDoseStatus(event as never, now),
    statusSource: event.statusSource ?? null,
    recordedAt: iso(event.recordedAt),
    takenAt: iso(event.takenAt),
    notes: event.notes ?? "",
    snoozedUntil: iso(event.snoozedUntil),
    snoozeCount: event.snoozeCount ?? 0,
    prn: !!event.prn,
    verification: medicine?.verification ?? "PATIENT_ENTERED",
  };
}

async function doseViews(d: Db, patientId: string, events: Document[], now: Date) {
  const plans = await plansById(d, patientId, events.map((event) => event.planId));
  return events.map((event) => toDoseView(event, plans.get(event.planId), now));
}

export async function getSchedule(
  d: Db,
  patientId: string,
  date: string | null,
  now = new Date(),
  includeOverviewWindow = false,
) {
  const timezone = await patientTimezone(d, patientId);
  const today = todayIn(timezone, now);
  const target = date ?? today;
  const upcomingThrough = addDays(today, 7);
  const activePlansPromise = d
    .collection("medication_plans")
    .find({ patientId, status: "ACTIVE", "medicines.asNeeded": true })
    .project({
      _id: 1,
      name: 1,
      status: 1,
      startDate: 1,
      endDate: 1,
      timezone: 1,
      medicines: 1,
    })
    .toArray();
  if (includeOverviewWindow) {
    await ensureDoseEvents(d, patientId, today, upcomingThrough, now);
    if (
      (target < today || target > upcomingThrough) &&
      target <= addDays(today, 31)
    )
      await ensureDoseEvents(d, patientId, target, target, now);
  } else if (target <= addDays(today, 31)) {
    await ensureDoseEvents(d, patientId, target, target, now);
  }
  const [events, activePlans] = await Promise.all([
    d
      .collection("medication_dose_events")
      .find({ patientId, scheduledDate: target })
      .project({
        _id: 1,
        planId: 1,
        medicineId: 1,
        medicineName: 1,
        scheduledDate: 1,
        scheduledTime: 1,
        scheduledAt: 1,
        timezone: 1,
        status: 1,
        statusSource: 1,
        recordedAt: 1,
        takenAt: 1,
        notes: 1,
        snoozedUntil: 1,
        snoozeCount: 1,
        prn: 1,
      })
      .sort({ scheduledAt: 1 })
      .limit(500)
      .toArray(),
    activePlansPromise,
  ]);
  const prn: PrnMedicineView[] = activePlans.flatMap((plan) =>
    (plan.medicines as StoredMedicine[])
      .filter((medicine) => medicine.asNeeded && displayPlanStatus(plan as SchedulablePlan, target) === "ACTIVE")
      .map((medicine) => ({
        planId: String(plan._id),
        planName: plan.name,
        medicineId: medicine.id,
        name: medicine.name,
        strength: medicine.strength,
        dosage: medicine.dosage,
        instructions: medicine.instructions,
      })),
  );
  return { date: target, today, timezone, doses: await doseViews(d, patientId, events, now), prn };
}

async function ownedDose(d: Db, patientId: string, doseId: string) {
  const event = await d.collection("medication_dose_events").findOne({ _id: objectId(doseId, "Dose not found"), patientId });
  if (!event) throw new AppError(404, "Dose not found");
  return event;
}

export async function recordDose(
  d: Db,
  patientId: string,
  doseId: string,
  status: StoredDoseStatus,
  notes: string,
  now = new Date(),
  requestId: string | null = null,
) {
  if (requestId) {
    const retried = await d.collection("medication_dose_events").findOne({ _id: objectId(doseId), patientId, requestId });
    if (retried) return toDoseView(retried, (await plansById(d, patientId, [retried.planId])).get(retried.planId), now);
  }
  const event = await ownedDose(d, patientId, doseId);
  if (event.scheduledDate > todayIn(event.timezone, now))
    throw new AppError(409, "Future doses cannot be recorded yet.");
  if (event.prn && status !== "TAKEN") throw new AppError(409, "As-needed doses can only be recorded as taken.");
  if (event.status === status && (notes || "") === (event.notes || ""))
    return toDoseView(event, (await plansById(d, patientId, [event.planId])).get(event.planId), now);
  if (!canRecordDose(event.status, status)) throw new AppError(409, "This dose status cannot be changed.");
  const correction = event.status !== "PENDING" && event.status !== status;
  const update: Document = {
      $set: {
        status,
        statusSource: status === "PENDING" ? null : "PATIENT_SELF_REPORTED",
        recordedAt: status === "PENDING" ? null : now,
        takenAt: status === "TAKEN" ? event.takenAt && event.status === "TAKEN" ? event.takenAt : now : null,
        notes,
        snoozedUntil: null,
        updatedAt: now,
        ...(requestId ? { requestId } : {}),
      },
      $inc: { version: 1 },
      ...(event.status !== status
        ? { $push: { corrections: { from: event.status, to: status, at: now, correction } } }
        : {}),
  };
  const result = await d.collection("medication_dose_events").findOneAndUpdate(
    { _id: event._id, patientId, version: event.version ?? 1 },
    update,
    { returnDocument: "after" },
  );
  if (!result) throw new AppError(409, "This dose changed. Refresh and try again.");
  return toDoseView(result, (await plansById(d, patientId, [event.planId])).get(event.planId), now);
}

export async function snoozeDose(d: Db, patientId: string, doseId: string, minutes: number, now = new Date(), requestId: string | null = null) {
  if (requestId) {
    const retried = await d.collection("medication_dose_events").findOne({ _id: objectId(doseId), patientId, requestId });
    if (retried) {
      const plan = await d.collection("medication_plans").findOne({ _id: objectId(retried.planId), patientId });
      return toDoseView(retried, plan ?? undefined, now);
    }
  }
  const event = await ownedDose(d, patientId, doseId);
  const plan = await d.collection("medication_plans").findOne({ _id: objectId(event.planId), patientId });
  if (!plan || plan.status !== "ACTIVE") throw new AppError(409, "Reminders are only available for active plans.");
  const outcome = snoozeUntil(event as never, minutes, now);
  if ("error" in outcome) throw new AppError(409, outcome.error!);
  const result = await d.collection("medication_dose_events").findOneAndUpdate(
    { _id: event._id, patientId, status: "PENDING", version: event.version ?? 1 },
    { $set: { snoozedUntil: outcome.until, updatedAt: now, ...(requestId ? { requestId } : {}) }, $inc: { snoozeCount: 1, version: 1 } },
    { returnDocument: "after" },
  );
  if (!result) throw new AppError(409, "This dose changed. Refresh and try again.");
  return toDoseView(result, plan, now);
}

export async function recordPrnDose(
  d: Db,
  patientId: string,
  planId: string,
  medicineId: string,
  requestId: string | null,
  now = new Date(),
) {
  const plan = await ownedPlan(d, patientId, planId);
  const medicine = (plan.medicines as StoredMedicine[]).find((item) => item.id === medicineId && item.asNeeded);
  if (!medicine) throw new AppError(404, "As-needed medicine not found");
  if (plan.status !== "ACTIVE") throw new AppError(409, "Doses can only be recorded for active plans.");
  const parts = todayIn(plan.timezone, now);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: plan.timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);
  const scheduledAt = new Date(Math.floor(now.getTime() / 1000) * 1000);
  const doc = {
    patientId,
    planId,
    medicineId,
    scheduledDate: parts,
    scheduledTime: time,
    scheduledAt,
    timezone: plan.timezone,
    status: "TAKEN",
    statusSource: "PATIENT_SELF_REPORTED",
    recordedAt: now,
    takenAt: now,
    notes: "",
    snoozedUntil: null,
    snoozeCount: 0,
    prn: true,
    version: 1,
    corrections: [],
    createdAt: now,
    updatedAt: now,
    ...(requestId ? { requestId } : {}),
  };
  try {
    const result = await d.collection("medication_dose_events").insertOne(doc);
    return toDoseView({ ...doc, _id: result.insertedId }, plan, now);
  } catch (error) {
    if (isDuplicateKey(error)) {
      const existing = await d
        .collection("medication_dose_events")
        .findOne(requestId ? { patientId, requestId } : { planId, medicineId, scheduledAt });
      if (existing) return toDoseView(existing, plan, now);
    }
    throw error;
  }
}

export async function doseHistory(d: Db, patientId: string, from: string, to: string, now = new Date()) {
  if (to < from || addDays(from, 366) < to) throw new AppError(400, "Choose a valid date range.");
  const today = todayIn(await patientTimezone(d, patientId), now);
  await ensureDoseEvents(d, patientId, from, to < today ? to : today, now);
  const events = await d
    .collection("medication_dose_events")
    .find({ patientId, scheduledDate: { $gte: from, $lte: to } })
    .sort({ scheduledAt: -1 })
    .limit(1000)
    .toArray();
  return doseViews(d, patientId, events, now);
}

export async function adherence(d: Db, patientId: string, days: number, now = new Date()): Promise<AdherenceView> {
  const timezone = await patientTimezone(d, patientId);
  const to = todayIn(timezone, now);
  const from = addDays(to, -(days - 1));
  await ensureDoseEvents(d, patientId, from, to, now);
  const events = await d
    .collection("medication_dose_events")
    .find({ patientId, scheduledDate: { $gte: from, $lte: to }, prn: { $ne: true } })
    .toArray();
  const planIds = [...new Set(events.map((event) => event.planId))]
    .filter((id) => ObjectId.isValid(id))
    .map((id) => new ObjectId(id));
  const plans = planIds.length
    ? await d.collection("medication_plans").find({ _id: { $in: planIds }, patientId }).toArray()
    : [];
  const plansById = new Map(plans.map((plan) => [String(plan._id), plan]));
  const eligibleEvents = events.filter((event) => {
    const plan = plansById.get(event.planId);
    if (!plan) return false;
    if (plan.status === "CANCELLED" || plan.status === "COMPLETED") {
      const endedAt = plan.status === "CANCELLED" ? plan.cancelledAt : plan.completedAt;
      if (endedAt && new Date(event.scheduledAt).getTime() > new Date(endedAt).getTime()) return false;
    }
    return true;
  });
  const views = await doseViews(d, patientId, eligibleEvents, now);
  const daily = [];
  for (let date = from; date <= to; date = addDays(date, 1))
    daily.push({ date, summary: summarizeAdherence(eligibleEvents.filter((event) => event.scheduledDate === date) as never, now) });
  const groups = new Map<string, Document[]>();
  for (const event of eligibleEvents) {
    const key = `${event.planId}:${event.medicineId}`;
    groups.set(key, [...(groups.get(key) ?? []), event]);
  }
  const byMedicine = [...groups.entries()].map(([key, items]) => {
    const view = views.find((item) => `${item.planId}:${item.medicineId}` === key)!;
    return {
      planId: view.planId,
      medicineId: view.medicineId,
      name: view.name,
      strength: view.strength,
      summary: summarizeAdherence(items as never, now),
    };
  });
  return { from, to, days, summary: summarizeAdherence(eligibleEvents as never, now), daily, byMedicine };
}

export async function overview(d: Db, patientId: string, now = new Date()): Promise<MedicationOverview> {
  const timezone = await patientTimezone(d, patientId);
  const today = todayIn(timezone, now);
  const [plans, todayStats, candidates] = await Promise.all([
    d
      .collection("medication_plans")
      .find({ patientId, status: "ACTIVE" })
      .project({ _id: 1, status: 1, startDate: 1, endDate: 1, medicines: 1 })
      .toArray(),
    d
      .collection("medication_dose_events")
      .aggregate<{ todayDoses: number; todayTaken: number }>([
        { $match: { patientId, scheduledDate: today, prn: { $ne: true } } },
        {
          $group: {
            _id: null,
            todayDoses: { $sum: 1 },
            todayTaken: {
              $sum: { $cond: [{ $eq: ["$status", "TAKEN"] }, 1, 0] },
            },
          },
        },
      ])
      .toArray(),
    d
      .collection("medication_dose_events")
      .find({
        patientId,
        status: "PENDING",
        prn: { $ne: true },
        $or: [{ scheduledAt: { $gt: now } }, { snoozedUntil: { $gt: now } }],
      })
      .project({
        _id: 1,
        planId: 1,
        medicineId: 1,
        medicineName: 1,
        scheduledDate: 1,
        scheduledTime: 1,
        scheduledAt: 1,
        timezone: 1,
        status: 1,
        statusSource: 1,
        recordedAt: 1,
        takenAt: 1,
        notes: 1,
        snoozedUntil: 1,
        snoozeCount: 1,
        prn: 1,
      })
      .sort({ scheduledAt: 1 })
      .limit(200)
      .toArray(),
  ]);
  const activePlanIds = new Set(plans.map((plan) => String(plan._id)));
  const current = plans.filter((plan) => displayPlanStatus(plan as SchedulablePlan, today) === "ACTIVE");
  const next = nextUpcomingDose(
    candidates as unknown as (Document & { planId: string; status: StoredDoseStatus; scheduledAt: Date })[],
    activePlanIds,
    now,
  );
  const nextView = next ? (await doseViews(d, patientId, [next], now))[0] : null;
  const [todaySummary] = todayStats;
  return {
    today,
    timezone,
    activeMedications: current.reduce((total, plan) => total + plan.medicines.length, 0),
    activePlans: current.length,
    scheduledPlans: plans.filter((plan) => displayPlanStatus(plan as SchedulablePlan, today) === "SCHEDULED").length,
    todayDoses: todaySummary?.todayDoses ?? 0,
    todayTaken: todaySummary?.todayTaken ?? 0,
    nextDose: nextView
      ? {
          name: nextView.name,
          strength: nextView.strength,
          scheduledAt: nextView.scheduledAt,
          scheduledDate: nextView.scheduledDate,
          scheduledTime: nextView.scheduledTime,
          remindAt: next!.remindAt.toISOString(),
          snoozed: next!.snoozed,
        }
      : null,
  };
}

export async function eligiblePrescriptions(d: Db, patientId: string): Promise<PrescriptionView[]> {
  const docs = await d
    .collection("medical_documents")
    .find({
      patientId,
      status: "COMPLETED",
      deletedAt: { $exists: false },
      verification: { $in: ["PATIENT_CONFIRMED", "CLINICIAN_VERIFIED", "CLINICIAN_AUTHORED"] },
      $or: [
        { "confirmed.prescription.medicines.0": { $exists: true } },
        {
          documentSource: "TELEMEDICINE_PRESCRIPTION",
          "issuedPrescription.status": "ISSUED",
          "issuedPrescription.medicines.0": { $exists: true },
        },
      ],
    })
    .project({ title: 1, filename: 1, reportDate: 1, verification: 1, pageCount: 1, confirmed: 1, issuedPrescription: 1, documentSource: 1, patientId: 1, status: 1 })
    .sort({ reportDate: -1, _id: -1 })
    .limit(50)
    .toArray();
  const ids = docs.map((doc) => String(doc._id));
  const plans = ids.length
    ? await d
        .collection("medication_plans")
        .find({ patientId, status: { $in: ["ACTIVE", "PAUSED"] }, "medicines.sourceDocumentId": { $in: ids } })
        .project({ medicines: 1 })
        .toArray()
    : [];
  const added = new Map<string, string>();
  for (const plan of plans)
    for (const medicine of plan.medicines as StoredMedicine[])
      if (medicine.sourceDocumentId) added.set(`${medicine.sourceDocumentId}:${medicine.sourceMedicineIndex}`, String(plan._id));
  return docs
    .filter((doc) => isPrescriptionEligible(doc, patientId))
    .map((doc) => {
      const issued = doc.documentSource === "TELEMEDICINE_PRESCRIPTION";
      const sourceMedicines = issued
        ? (doc.issuedPrescription.medicines as Document[])
        : (doc.confirmed.prescription.medicines as Document[]);
      return {
        id: String(doc._id),
        title: doc.title || doc.confirmed?.title || doc.filename || "",
        filename: doc.filename ?? "",
        reportDate: doc.reportDate ?? doc.confirmed?.reportDate ?? null,
        verification: doc.verification,
        prescriber: issued
          ? ((doc.issuedPrescription.doctorSnapshot?.name as string) ?? null)
          : (doc.confirmed.prescription.prescriber ?? null),
        pageCount: doc.pageCount || 1,
        medicines: sourceMedicines.map((medicine, index) => ({
          index,
          name: medicine.name,
          strength: medicine.strength ?? null,
          dosage: (issued ? medicine.dose : medicine.dosage) ?? null,
          frequency: medicine.frequency ?? null,
          duration: medicine.duration ?? null,
          page: issued ? null : medicine.page,
          sourceText: issued ? "" : (medicine.sourceText ?? ""),
          review: issued ? "CLINICIAN_AUTHORED" : medicine.review,
          addedToPlanId: added.get(`${doc._id}:${index}`) ?? null,
        })),
      };
    });
}

export async function workerStatus(d: Db, now = new Date()) {
  const beat = await d
    .collection("worker_heartbeats")
    .find({ status: { $ne: "STOPPED" }, lastSeenAt: { $gte: new Date(now.getTime() - workerOfflineAfterMs) } })
    .sort({ lastSeenAt: -1 })
    .limit(1)
    .next();
  return {
    online: !!beat,
    lastSeenAt: beat?.lastSeenAt ? iso(beat.lastSeenAt) : null,
    lastReminderCheckAt: beat?.lastMedicationReminderAt ? iso(beat.lastMedicationReminderAt) : null,
    lastReminderErrorAt: beat?.lastMedicationReminderErrorAt ? iso(beat.lastMedicationReminderErrorAt) : null,
  };
}

export async function reminderSettings(d: Db, patientId: string, now = new Date()): Promise<ReminderSettingsView> {
  const config = vapidConfig();
  const [subscriptions, worker] = await Promise.all([
    d
      .collection("medication_push_subscriptions")
      .find({ patientId })
      .project({ createdAt: 1, userAgent: 1, lastPushServiceAcceptedAt: 1, lastDeliveredAt: 1 })
      .sort({ createdAt: -1 })
      .limit(20)
      .toArray(),
    workerStatus(d, now),
  ]);
  return {
    preferences: await getPreferences(d, patientId),
    channels: {
      inApp: true,
      webPush: !!config,
      email: false,
      workerOnline: worker.online,
      workerLastSeenAt: worker.lastSeenAt,
      workerLastReminderCheckAt: worker.lastReminderCheckAt,
      workerLastReminderErrorAt: worker.lastReminderErrorAt,
    },
    vapidPublicKey: config?.publicKey ?? null,
    subscriptions: subscriptions.map((item) => ({
      id: String(item._id),
      createdAt: iso(item.createdAt)!,
      userAgent: item.userAgent ?? "",
      lastPushServiceAcceptedAt: iso(item.lastPushServiceAcceptedAt ?? item.lastDeliveredAt),
    })),
  };
}

export async function savePreferences(d: Db, patientId: string, body: unknown, now = new Date()) {
  const input = reminderPreferencesSchema.parse(body);
  if (input.webPush && !vapidConfig()) throw new AppError(409, "Web push reminders are not configured on this server.");
  await d.collection("medication_reminder_preferences").updateOne(
    { patientId },
    { $set: { ...input, email: false, updatedAt: now }, $setOnInsert: { patientId, createdAt: now } },
    { upsert: true },
  );
  return getPreferences(d, patientId);
}

export const endpointHash = (endpoint: string) => createHash("sha256").update(endpoint).digest("hex");

export async function addPushSubscription(d: Db, patientId: string, body: unknown, userAgent: string, now = new Date()) {
  if (!vapidConfig()) throw new AppError(409, "Web push reminders are not configured on this server.");
  const input = pushSubscriptionSchema.parse(body);
  if (!isAllowedPushEndpoint(input.endpoint)) throw new AppError(400, "This push service is not supported.");
  const hash = endpointHash(input.endpoint);
  const existing = await d.collection("medication_push_subscriptions").findOne({ endpointHash: hash });
  if (existing && String(existing.patientId) !== patientId)
    throw new AppError(409, "This push subscription belongs to another patient.");
  const count = await d.collection("medication_push_subscriptions").countDocuments({ patientId, endpointHash: { $ne: hash } });
  if (count >= 10) throw new AppError(409, "Remove an older device before adding another.");
  await d.collection("medication_push_subscriptions").updateOne(
    { endpointHash: hash, patientId },
    {
      $set: {
        patientId,
        endpoint: input.endpoint,
        keys: input.keys,
        locale: input.locale,
        userAgent: userAgent.slice(0, 160),
        updatedAt: now,
      },
      $setOnInsert: { endpointHash: hash, createdAt: now },
    },
    { upsert: true },
  );
  return { ok: true };
}

export async function hasPushSubscription(d: Db, patientId: string, endpoint: string) {
  if (!isAllowedPushEndpoint(endpoint)) throw new AppError(400, "This push service is not supported.");
  const hash = endpointHash(endpoint);
  return !!(await d.collection("medication_push_subscriptions").findOne({ patientId, endpointHash: hash }, { projection: { _id: 1 } }));
}

export async function pushSubscriptionStatus(d: Db, patientId: string, endpoint: string) {
  if (!isAllowedPushEndpoint(endpoint)) throw new AppError(400, "This push service is not supported.");
  const subscription = await d.collection("medication_push_subscriptions").findOne(
    { patientId, endpointHash: endpointHash(endpoint) },
    { projection: { lastPushServiceAcceptedAt: 1, lastDeliveredAt: 1, updatedAt: 1 } },
  );
  return {
    registered: !!subscription,
    lastPushServiceAcceptedAt: iso(subscription?.lastPushServiceAcceptedAt ?? subscription?.lastDeliveredAt),
    updatedAt: iso(subscription?.updatedAt),
  };
}

export async function removePushSubscription(d: Db, patientId: string, body: unknown) {
  const input = (body && typeof body === "object" ? body : {}) as { endpoint?: unknown; id?: unknown };
  const filter: Document = { patientId };
  if (typeof input.endpoint === "string") filter.endpointHash = endpointHash(input.endpoint);
  else if (typeof input.id === "string") filter._id = objectId(input.id, "Subscription not found");
  else throw new AppError(400, "Subscription required");
  const result = await d.collection("medication_push_subscriptions").deleteOne(filter);
  return { removed: result.deletedCount };
}

export function canSnoozeFromNotification(dose: Document | null | undefined, now = new Date()) {
  if (!dose || dose.status !== "PENDING" || dose.prn) return false;
  if ((dose.snoozeCount ?? 0) >= maxSnoozes) return false;
  return now.getTime() - new Date(dose.scheduledAt).getTime() <= missedAfterMinutes * 60 * 1000;
}

const notificationIdsSchema = z
  .object({ ids: z.array(z.string().regex(/^[a-f0-9]{24}$/)).max(100).optional() })
  .strict();

function notificationFilter(patientId: string, body: unknown) {
  const input = notificationIdsSchema.parse(body ?? {});
  const filter: Document = { patientId, clearedAt: null };
  if (input.ids) filter._id = { $in: input.ids.map((id) => new ObjectId(id)) };
  return { filter, scoped: !!input.ids };
}

export async function listNotifications(d: Db, patientId: string, now = new Date()): Promise<NotificationFeed> {
  const visible = { patientId, clearedAt: null };
  const [items, unreadCount] = await Promise.all([
    d.collection("medication_notifications").find(visible).sort({ createdAt: -1 }).limit(50).toArray(),
    d.collection("medication_notifications").countDocuments({ ...visible, readAt: null }),
  ]);
  const doseIds = [...new Set(items.map((item) => item.doseEventId).filter((id): id is string => typeof id === "string" && ObjectId.isValid(id)))];
  const doses = new Map(
    (doseIds.length
      ? await d.collection("medication_dose_events").find({ _id: { $in: doseIds.map((id) => new ObjectId(id)) }, patientId }).toArray()
      : []
    ).map((dose) => [String(dose._id), dose] as const),
  );
  return {
    unreadCount,
    notifications: items.map((item) => {
      const dose = item.doseEventId ? doses.get(item.doseEventId) : undefined;
      return {
        id: String(item._id),
        kind: item.kind ?? "DOSE_DUE",
        doseEventId: item.doseEventId ?? null,
        title: item.title,
        body: item.body,
        medicineLabel: item.medicineLabel ?? null,
        scheduledAt: iso(item.scheduledAt),
        scheduledDate: item.scheduledDate ?? null,
        createdAt: iso(item.createdAt)!,
        readAt: iso(item.readAt),
        url: typeof item.url === "string" && item.url.startsWith("/") ? item.url : notificationUrl(item.scheduledDate ?? null, item.doseEventId ?? null),
        doseStatus: dose ? (dose.status === "PENDING" && dose.snoozedUntil && new Date(dose.snoozedUntil) > now ? "SNOOZED" : dose.status) : null,
        snoozable: canSnoozeFromNotification(dose, now),
        channels: (item.channels ?? []).map((channel: Document) => ({ channel: channel.channel, status: channel.status })),
      };
    }),
  };
}

export async function markNotificationsRead(d: Db, patientId: string, body: unknown = {}, now = new Date()) {
  const { filter } = notificationFilter(patientId, body);
  const result = await d.collection("medication_notifications").updateMany({ ...filter, readAt: null }, { $set: { readAt: now } });
  return { updated: result.modifiedCount };
}

export async function clearNotifications(d: Db, patientId: string, body: unknown = {}, now = new Date()) {
  const { filter, scoped } = notificationFilter(patientId, body);
  if (!scoped) filter.readAt = { $ne: null };
  const result = await d
    .collection("medication_notifications")
    .updateMany(filter, { $set: { clearedAt: now, readAt: now, pushRetryAt: null } });
  return { cleared: result.modifiedCount };
}
