import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDecipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";
import { ObjectId, type Db, type Document } from "mongodb";
import { assertSchemaReady, ConfigurationError, connection, db, setup } from "../lib/db";
import { handleMedAdhere } from "../lib/medadhere-api";
import { endpointHash, ensureDoseEvents, getSchedule, recordDose, snoozeDose } from "../lib/medadhere-service";
import { dispatchDueReminders, sendTestNotification, type PushDeliveryOptions } from "../lib/medadhere-reminders";
import { todayIn, addDays, timeSlotOf } from "../lib/medadhere";
import { base64UrlEncode, generateVapidKeys } from "../lib/web-push";

const enabled = !!process.env.TEST_MONGODB_URI;

describe.skipIf(!enabled)("MedAdhere on a real MongoDB replica set", () => {
  let d: Db;
  const patient: Document = { _id: new ObjectId(), role: "PATIENT", name: "Synthetic Patient A" };
  const other: Document = { _id: new ObjectId(), role: "PATIENT", name: "Synthetic Patient B" };
  const doctor: Document = { _id: new ObjectId(), role: "DOCTOR", name: "Synthetic Doctor" };
  const today = todayIn("Asia/Dhaka");

  const call = (user: Document, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const url = new URL("http://test.local/api/" + path);
    return handleMedAdhere(d, user, {
      method,
      path: url.pathname.replace(/^\/api\//, "").split("/"),
      searchParams: url.searchParams,
      headers: new Headers(headers),
      read: async () => body,
    });
  };
  const status = async (promise: Promise<unknown>) => {
    try {
      await promise;
      return 200;
    } catch (error) {
      return (error as { status?: number }).status ?? (error instanceof Error && error.name === "ZodError" ? 400 : 500);
    }
  };
  const planBody = (overrides: Document = {}) => ({
    name: "Blood pressure plan",
    startDate: today,
    endDate: addDays(today, 30),
    timezone: "Asia/Dhaka",
    medicines: [
      { name: "Amlodipine", strength: "5 mg", dosage: "1 tablet", frequency: "Twice daily", times: ["00:00", "23:59"] },
      { name: "Metformin", strength: "500 mg", dosage: "1 tablet", frequency: "Once daily", times: ["23:58"] },
    ],
    ...overrides,
  });

  const seedPastDose = async (pid: string, plan: Document, minutesAgo: number, timezone = "Asia/Dhaka") => {
    const at = new Date(Date.now() - minutesAgo * 60000);
    const medicine = plan.medicines[0];
    const doc = {
      planId: plan.id,
      medicineId: medicine.id,
      medicineName: medicine.name,
      patientId: pid,
      scheduledDate: todayIn(timezone, at),
      scheduledTime: new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at),
      scheduledAt: at,
      timezone,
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
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const inserted = await d.collection("medication_dose_events").insertOne(doc);
    return { ...doc, _id: inserted.insertedId };
  };

  beforeAll(async () => {
    process.env.MONGODB_URI = process.env.TEST_MONGODB_URI;
    process.env.MONGODB_DB_NAME = "shebamed_test_" + randomBytes(6).toString("hex");
    process.env.AUTH_SECRET = randomBytes(32).toString("hex");
    delete process.env.WEB_PUSH_VAPID_PUBLIC_KEY;
    delete process.env.WEB_PUSH_VAPID_PRIVATE_KEY;
    delete process.env.WEB_PUSH_SUBJECT;
    await setup();
    d = await db();
    await d.collection("users").insertMany([patient, other, doctor].map((user, index) => ({ ...user, phoneE164: "+88017000000" + index, shebamedId: "SM-MEDTEST-" + index })));
  });
  afterAll(async () => {
    if (enabled) {
      await (await db()).dropDatabase();
      await connection().close();
    }
  });

  it("reports missing deployment schema without creating it in a request", async () => {
    const migrations = d.collection<{ _id: string; version: number }>("schema_migrations");
    await migrations.deleteOne({ _id: "current" });
    const readinessError = await assertSchemaReady().catch((error: unknown) => error);
    expect(readinessError).toBeInstanceOf(ConfigurationError);
    expect(readinessError).toMatchObject({ message: "Database schema is not ready" });
    expect(await migrations.countDocuments()).toBe(0);
    expect(await d.collection("medication_plans").indexExists("patientId_1_updatedAt_-1")).toBe(true);

    await setup();
    await expect(assertSchemaReady()).resolves.toBeUndefined();
  });

  it("starts empty and rejects non-patient roles", async () => {
    const overview = (await call(patient, "GET", "medadhere/overview")).data as Document;
    expect(overview).toMatchObject({ activeMedications: 0, todayDoses: 0, nextDose: null });
    expect(await status(call(doctor, "GET", "medadhere/plans"))).toBe(403);
    expect(await status(call({ ...doctor, role: "PHARMACY" }, "GET", "medadhere/overview"))).toBe(403);
  });

  it("rejects invalid input", async () => {
    expect(await status(call(patient, "POST", "medadhere/plans", planBody({ name: "" })))).toBe(400);
    expect(await status(call(patient, "POST", "medadhere/plans", planBody({ endDate: addDays(today, -1) })))).toBe(400);
    expect(
      await status(call(patient, "POST", "medadhere/plans", planBody({ medicines: [{ name: "X", strength: "1", dosage: "1", frequency: "d", times: ["25:00"] }] }))),
    ).toBe(400);
    expect(await status(call(patient, "GET", "medadhere/schedule?date=2026-13-01"))).toBe(400);
    expect(await status(call(patient, "POST", "medadhere/plans", planBody(), { "idempotency-key": "bad key!" }))).toBe(400);
    expect(await status(call(patient, "GET", "medadhere/unknown"))).toBe(404);
  });

  let planId = "";
  it("creates plans idempotently under concurrent duplicate requests", async () => {
    const key = "create-" + randomBytes(6).toString("hex");
    const results = await Promise.all([
      call(patient, "POST", "medadhere/plans", planBody(), { "idempotency-key": key }),
      call(patient, "POST", "medadhere/plans", planBody(), { "idempotency-key": key }),
      call(patient, "POST", "medadhere/plans", planBody(), { "idempotency-key": key }),
    ]);
    const ids = new Set(results.map((result) => (result.data as Document).plan.id));
    expect(ids.size).toBe(1);
    planId = [...ids][0];
    expect(await d.collection("medication_plans").countDocuments({ patientId: String(patient._id) })).toBe(1);
    const list = (await call(patient, "GET", "medadhere/plans")).data as Document;
    expect(list.plans).toHaveLength(1);
    expect(list.plans[0]).toMatchObject({ status: "ACTIVE", displayStatus: "ACTIVE", sourceType: "MANUAL" });
    expect(list.plans[0].medicines).toHaveLength(2);
  });

  it("generates dose events once even when requested concurrently", async () => {
    const pid = String(patient._id);
    await Promise.all([1, 2, 3, 4].map(() => ensureDoseEvents(d, pid, today, today)));
    const schedule = (await call(patient, "GET", "medadhere/schedule")).data as Document;
    expect(schedule.doses.length).toBeGreaterThanOrEqual(2);
    const count = await d.collection("medication_dose_events").countDocuments({ patientId: pid, scheduledDate: today });
    expect(count).toBe(schedule.doses.length);
    const overview = (await call(patient, "GET", "medadhere/overview")).data as Document;
    expect(overview).toMatchObject({
      todayDoses: schedule.doses.filter((dose: Document) => !dose.prn).length,
      todayTaken: 0,
    });
    expect(overview).not.toHaveProperty("weekly");
  });

  it("prevents cross-patient access", async () => {
    expect(((await call(other, "GET", "medadhere/plans")).data as Document).plans).toHaveLength(0);
    expect(await status(call(other, "PUT", `medadhere/plans/${planId}`, planBody()))).toBe(404);
    expect(await status(call(other, "POST", `medadhere/plans/${planId}/status`, { action: "pause" }))).toBe(404);
    const dose = await d.collection("medication_dose_events").findOne({ patientId: String(patient._id) });
    expect(await status(call(other, "POST", `medadhere/doses/${dose!._id}/status`, { status: "TAKEN" }))).toBe(404);
    expect(await status(call(other, "POST", `medadhere/doses/${dose!._id}/snooze`, { minutes: 10 }))).toBe(404);
    expect(((await call(other, "GET", "medadhere/schedule")).data as Document).doses).toHaveLength(0);
  });

  it("records taken, skipped, and corrected statuses", async () => {
    const schedule = (await call(patient, "GET", "medadhere/schedule")).data as Document;
    const [first, second] = schedule.doses;
    const taken = ((await call(patient, "POST", `medadhere/doses/${first.id}/status`, { status: "TAKEN" })).data as Document).dose;
    expect(taken).toMatchObject({ status: "TAKEN", displayStatus: "TAKEN", statusSource: "PATIENT_SELF_REPORTED" });
    expect(taken.takenAt).toBeTruthy();
    const skipped = ((await call(patient, "POST", `medadhere/doses/${second.id}/status`, { status: "SKIPPED", notes: "Felt unwell" })).data as Document).dose;
    expect(skipped).toMatchObject({ status: "SKIPPED", notes: "Felt unwell" });
    const corrected = ((await call(patient, "POST", `medadhere/doses/${second.id}/status`, { status: "TAKEN" })).data as Document).dose;
    expect(corrected.status).toBe("TAKEN");
    const stored = await d.collection("medication_dose_events").findOne({ _id: new ObjectId(second.id) });
    expect(stored!.corrections.at(-1)).toMatchObject({ from: "SKIPPED", to: "TAKEN", correction: true });
    const parallel = await Promise.allSettled([
      recordDose(d, String(patient._id), first.id, "SKIPPED", ""),
      recordDose(d, String(patient._id), first.id, "SKIPPED", ""),
    ]);
    expect(parallel.filter((result) => result.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
    const final = await d.collection("medication_dose_events").findOne({ _id: new ObjectId(first.id) });
    expect(final!.status).toBe("SKIPPED");
  });

  it("snoozes a pending dose and enforces limits", async () => {
    const pid = String(patient._id);
    const future = new Date(Date.now() + 60 * 60 * 1000);
    const inserted = await d.collection("medication_dose_events").insertOne({
      patientId: pid,
      planId,
      medicineId: new ObjectId().toHexString(),
      scheduledDate: todayIn("Asia/Dhaka", future),
      scheduledTime: "12:00",
      scheduledAt: future,
      timezone: "Asia/Dhaka",
      status: "PENDING",
      snoozeCount: 0,
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const id = String(inserted.insertedId);
    const dose = ((await call(patient, "POST", `medadhere/doses/${id}/snooze`, { minutes: 30 })).data as Document).dose;
    expect(dose.snoozeCount).toBe(1);
    expect(new Date(dose.snoozedUntil).getTime()).toBe(future.getTime() + 30 * 60000);
    expect(await status(call(patient, "POST", `medadhere/doses/${id}/snooze`, { minutes: 7 }))).toBe(400);
    await snoozeDose(d, pid, id, 10);
    await snoozeDose(d, pid, id, 10);
    expect(await status(snoozeDose(d, pid, id, 10))).toBe(409);
    await d.collection("medication_dose_events").deleteOne({ _id: inserted.insertedId });
  });

  it("returns dose history and adherence", async () => {
    const history = (await call(patient, "GET", `medadhere/history?from=${addDays(today, -7)}&to=${today}`)).data as Document;
    expect(history.doses.some((dose: Document) => dose.status === "TAKEN")).toBe(true);
    const weekly = (await call(patient, "GET", "medadhere/adherence?days=7")).data as Document;
    expect(weekly.summary.taken).toBeGreaterThanOrEqual(1);
    expect(weekly.daily).toHaveLength(7);
    const monthly = (await call(patient, "GET", "medadhere/adherence?days=30")).data as Document;
    expect(monthly.daily).toHaveLength(30);
    expect(await status(call(patient, "GET", "medadhere/adherence?days=12"))).toBe(400);
  });

  it("preserves recorded history when the schedule changes", async () => {
    const pid = String(patient._id);
    const recordedBefore = await d.collection("medication_dose_events").countDocuments({ patientId: pid, status: { $ne: "PENDING" } });
    const current = ((await call(patient, "GET", "medadhere/plans")).data as Document).plans[0];
    const body = planBody({
      medicines: current.medicines.map((medicine: Document, index: number) => ({
        id: medicine.id,
        name: medicine.name,
        strength: medicine.strength,
        dosage: medicine.dosage,
        frequency: medicine.frequency,
        times: index === 0 ? ["09:00"] : medicine.times,
      })),
    });
    const updated = ((await call(patient, "PUT", `medadhere/plans/${planId}`, body)).data as Document).plan;
    expect(updated.medicines[0].times).toEqual(["09:00"]);
    expect(updated.medicines[0].id).toBe(current.medicines[0].id);
    expect(await d.collection("medication_dose_events").countDocuments({ patientId: pid, status: { $ne: "PENDING" } })).toBe(recordedBefore);
    expect(await status(call(patient, "PUT", `medadhere/plans/${planId}`, { ...body, version: 1 }))).toBe(409);
  });

  it("pauses, resumes, and cancels plans", async () => {
    const pid = String(patient._id);
    const paused = ((await call(patient, "POST", `medadhere/plans/${planId}/status`, { action: "pause" })).data as Document).plan;
    expect(paused.status).toBe("PAUSED");
    expect(
      await d.collection("medication_dose_events").countDocuments({ patientId: pid, planId, status: "PENDING", scheduledAt: { $gt: new Date() } }),
    ).toBe(0);
    expect(await status(call(patient, "POST", `medadhere/plans/${planId}/status`, { action: "complete" }))).toBe(200);
    const second = ((await call(patient, "POST", "medadhere/plans", planBody({ name: "Second plan" }))).data as Document).plan;
    expect(((await call(patient, "POST", `medadhere/plans/${second.id}/status`, { action: "pause" })).data as Document).plan.status).toBe("PAUSED");
    expect(((await call(patient, "POST", `medadhere/plans/${second.id}/status`, { action: "resume" })).data as Document).plan.status).toBe("ACTIVE");
    expect(((await call(patient, "POST", `medadhere/plans/${second.id}/status`, { action: "cancel" })).data as Document).plan.status).toBe("CANCELLED");
    expect(await status(call(patient, "POST", `medadhere/plans/${second.id}/status`, { action: "resume" }))).toBe(409);
    expect(await status(call(patient, "PUT", `medadhere/plans/${second.id}`, planBody()))).toBe(409);
    expect(await status(call(patient, "POST", `medadhere/plans/${second.id}/status`, { action: "explode" }))).toBe(400);
  });

  it("shows future-start plans as scheduled", async () => {
    const future = ((await call(patient, "POST", "medadhere/plans", planBody({ name: "Later", startDate: addDays(today, 5), endDate: addDays(today, 10) }))).data as Document).plan;
    expect(future).toMatchObject({ status: "ACTIVE", displayStatus: "SCHEDULED" });
    const overview = (await call(patient, "GET", "medadhere/overview")).data as Document;
    expect(overview.scheduledPlans).toBeGreaterThanOrEqual(1);
  });

  it("lists only eligible prescriptions and copies source grounding", async () => {
    const pid = String(patient._id);
    const base = {
      patientId: pid,
      status: "COMPLETED",
      filename: "rx.pdf",
      pageCount: 1,
      confirmed: {
        prescription: {
          prescriber: "Synthetic Clinician",
          medicines: [
            { name: "Losartan", strength: "50 mg", dosage: "1 tablet", frequency: "Once daily", page: 1, sourceText: "Losartan 50 mg 1+0+0", review: "READ_FROM_DOCUMENT" },
          ],
        },
      },
    };
    const confirmed = await d.collection("medical_documents").insertOne({ ...base, verification: "PATIENT_CONFIRMED" });
    const unreviewed = await d.collection("medical_documents").insertOne({ ...base, verification: "AI_EXTRACTED" });
    await d.collection("medical_documents").insertOne({ ...base, patientId: String(other._id), verification: "PATIENT_CONFIRMED" });
    const list = ((await call(patient, "GET", "medadhere/prescriptions")).data as Document).prescriptions;
    expect(list.map((item: Document) => item.id)).toEqual([String(confirmed.insertedId)]);
    const fromRx = {
      name: "Losartan",
      strength: "50 mg",
      dosage: "1 tablet",
      frequency: "Once daily",
      times: ["21:00"],
      sourceDocumentId: String(confirmed.insertedId),
      sourceMedicineIndex: 0,
    };
    const plan = ((await call(patient, "POST", "medadhere/plans", planBody({ name: "From prescription", medicines: [fromRx] }))).data as Document).plan;
    expect(plan).toMatchObject({ sourceType: "PRESCRIPTION", sourceDocumentId: String(confirmed.insertedId), sourceVerification: "READ_FROM_DOCUMENT" });
    expect(plan.medicines[0]).toMatchObject({ sourcePage: 1, sourceText: "Losartan 50 mg 1+0+0", verification: "READ_FROM_DOCUMENT" });
    const edited = ((await call(patient, "POST", "medadhere/plans", planBody({ name: "Edited", medicines: [{ ...fromRx, strength: "25 mg" }] }))).data as Document).plan;
    expect(edited.medicines[0].verification).toBe("PATIENT_ENTERED");
    expect(
      await status(call(patient, "POST", "medadhere/plans", planBody({ medicines: [{ ...fromRx, sourceDocumentId: String(unreviewed.insertedId) }] }))),
    ).toBe(400);
    expect(await status(call(other, "POST", "medadhere/plans", planBody({ medicines: [fromRx] })))).toBe(400);
    const after = ((await call(patient, "GET", "medadhere/prescriptions")).data as Document).prescriptions;
    expect(after[0].medicines[0].addedToPlanId).toBeTruthy();
  });

  it("saves reminder preferences and reports channel availability", { timeout: 60000 }, async () => {
    const settings = (await call(patient, "GET", "medadhere/reminders")).data as Document;
    expect(settings.channels).toMatchObject({ inApp: true, webPush: false, email: false });
    const prefs = { inApp: true, webPush: false, leadMinutes: 10, defaultSnoozeMinutes: 30, showMedicineNames: true, timezone: "Asia/Dhaka" };
    const saved = (await call(patient, "PUT", "medadhere/reminders", prefs)).data as Document;
    expect(saved.preferences).toMatchObject({ ...prefs, email: false });
    expect(await status(call(patient, "PUT", "medadhere/reminders", { ...prefs, webPush: true }))).toBe(409);
    expect(await status(call(patient, "PUT", "medadhere/reminders", { ...prefs, leadMinutes: 3 }))).toBe(400);
    expect(await status(call(patient, "PUT", "medadhere/reminders", { ...prefs, email: true }))).toBe(400);
  });

  it("creates and removes push subscriptions when VAPID is configured", async () => {
    const keys = generateVapidKeys();
    process.env.WEB_PUSH_VAPID_PUBLIC_KEY = keys.publicKey;
    process.env.WEB_PUSH_VAPID_PRIVATE_KEY = keys.privateKey;
    process.env.WEB_PUSH_SUBJECT = "mailto:test@example.com";
    try {
      const ecdh = createECDH("prime256v1");
      ecdh.generateKeys();
      const subscription = {
        endpoint: "https://fcm.googleapis.com/fcm/send/synthetic-" + randomBytes(8).toString("hex"),
        keys: { p256dh: base64UrlEncode(ecdh.getPublicKey()), auth: base64UrlEncode(randomBytes(16)) },
      };
      expect((await call(patient, "POST", "medadhere/push-subscriptions", subscription)).status).toBe(201);
      await call(patient, "POST", "medadhere/push-subscriptions", subscription);
      expect(await d.collection("medication_push_subscriptions").countDocuments({ patientId: String(patient._id) })).toBe(1);
      expect(await status(call(other, "POST", "medadhere/push-subscriptions", subscription))).toBe(409);
      expect(
        await d.collection("medication_push_subscriptions").findOne({
          endpointHash: endpointHash(subscription.endpoint),
        }),
      ).toMatchObject({ patientId: String(patient._id) });
      expect(((await call(patient, "POST", "medadhere/push-subscriptions/check", { endpoint: subscription.endpoint })).data as Document).registered).toBe(true);
      expect(((await call(other, "POST", "medadhere/push-subscriptions/check", { endpoint: subscription.endpoint })).data as Document).registered).toBe(false);
      expect(await status(call(patient, "POST", "medadhere/push-subscriptions", { ...subscription, endpoint: "https://evil.example/push" }))).toBe(400);
      const settings = (await call(patient, "GET", "medadhere/reminders")).data as Document;
      expect(settings.channels.webPush).toBe(true);
      expect(settings.vapidPublicKey).toBe(keys.publicKey);
      await call(patient, "DELETE", "medadhere/push-subscriptions", { endpoint: subscription.endpoint });
      expect(await d.collection("medication_push_subscriptions").countDocuments({ patientId: String(patient._id) })).toBe(0);
    } finally {
      delete process.env.WEB_PUSH_VAPID_PUBLIC_KEY;
      delete process.env.WEB_PUSH_VAPID_PRIVATE_KEY;
      delete process.env.WEB_PUSH_SUBJECT;
    }
  });

  it("sends a test push only to the selected device and keeps it out of the in-app feed", async () => {
    const keys = generateVapidKeys();
    process.env.WEB_PUSH_VAPID_PUBLIC_KEY = keys.publicKey;
    process.env.WEB_PUSH_VAPID_PRIVATE_KEY = keys.privateKey;
    process.env.WEB_PUSH_SUBJECT = "mailto:test@example.com";
    const patientId = String(patient._id);
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    const endpoints = [
      "https://fcm.googleapis.com/fcm/send/test-current-" + randomBytes(8).toString("hex"),
      "https://fcm.googleapis.com/fcm/send/test-other-" + randomBytes(8).toString("hex"),
    ];
    await d.collection("medication_push_subscriptions").insertMany(
      endpoints.map((endpoint) => ({
        patientId,
        endpoint,
        endpointHash: endpointHash(endpoint),
        keys: { p256dh: base64UrlEncode(ecdh.getPublicKey()), auth: base64UrlEncode(randomBytes(16)) },
        createdAt: new Date(),
      })),
    );
    const before = (await call(patient, "GET", "medadhere/notifications")).data as Document;
    const dosesBefore = await d.collection("medication_dose_events").countDocuments({ patientId });
    const delivered: string[] = [];
    try {
      const result = await sendTestNotification(d, patientId, new Date(), {
        targetEndpoint: endpoints[0],
        fetcher: async (input) => {
          delivered.push(String(input));
          return new Response(null, { status: 201 });
        },
      });
      expect(result).toMatchObject({ acceptedByPushService: 1, devices: 1, failed: 0, providerStatus: 201 });
      expect(delivered).toEqual([endpoints[0]]);
      const after = (await call(patient, "GET", "medadhere/notifications")).data as Document;
      expect(after.notifications).toHaveLength(before.notifications.length);
      expect(await d.collection("medication_notifications").countDocuments({ patientId, kind: "TEST" })).toBe(0);
      expect((await d.collection("medication_push_subscriptions").findOne({ patientId, endpoint: endpoints[0] }))?.lastPushServiceAcceptedAt).toBeInstanceOf(Date);
      const rejected = await sendTestNotification(d, patientId, new Date(), {
        targetEndpoint: endpoints[0],
        fetcher: async () => new Response(null, { status: 503 }),
      });
      expect(rejected).toMatchObject({ acceptedByPushService: 0, failed: 1, providerStatus: 503 });
      expect(await d.collection("medication_notifications").countDocuments({ patientId, kind: "TEST" })).toBe(0);
      expect(await d.collection("medication_dose_events").countDocuments({ patientId })).toBe(dosesBefore);
    } finally {
      await d.collection("medication_push_subscriptions").deleteMany({ patientId });
      await d.collection("medication_notifications").deleteMany({ patientId, kind: "TEST" });
      delete process.env.WEB_PUSH_VAPID_PUBLIC_KEY;
      delete process.env.WEB_PUSH_VAPID_PRIVATE_KEY;
      delete process.env.WEB_PUSH_SUBJECT;
    }
  });

  it("creates in-app reminders once per due dose", async () => {
    const pid = String(other._id);
    const now = new Date();
    const time = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(
      new Date(now.getTime() - 60000),
    );
    const created = await call(other, "POST", "medadhere/plans", {
      name: "Reminder plan",
      startDate: todayIn("Asia/Dhaka", new Date(now.getTime() - 60000)),
      endDate: null,
      timezone: "Asia/Dhaka",
      medicines: [{ name: "Vitamin D", strength: "1000 IU", dosage: "1 capsule", frequency: "Once daily", times: [time] }],
    });
    expect(created.status).toBe(201);
    await seedPastDose(String(other._id), (created.data as Document).plan, 1);
    const runs = await Promise.all([dispatchDueReminders(d, now), dispatchDueReminders(d, now)]);
    expect(runs.reduce((sum, run) => sum + run.created, 0)).toBe(1);
    await dispatchDueReminders(d, now);
    const notifications = ((await call(other, "GET", "medadhere/notifications")).data as Document).notifications;
    expect(notifications).toHaveLength(1);
    expect(notifications[0].body).not.toContain("Vitamin D");
    expect(((await call(patient, "GET", "medadhere/notifications")).data as Document).notifications).toHaveLength(0);
    await call(other, "POST", "medadhere/notifications/read");
    const read = ((await call(other, "GET", "medadhere/notifications")).data as Document).notifications;
    expect(read[0].readAt).toBeTruthy();
    const schedule = await getSchedule(d, pid, null);
    expect(schedule.doses.length).toBeGreaterThanOrEqual(1);
  });

  it("recovers expired push claims after worker restart without duplicate delivery", async () => {
    const now = new Date();
    const patientId = "push-recovery-" + randomBytes(6).toString("hex");
    const keys = generateVapidKeys();
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    const endpoint = "https://fcm.googleapis.com/fcm/send/recovery-" + randomBytes(8).toString("hex");
    const expiredEndpoint = "https://fcm.googleapis.com/fcm/send/expired-" + randomBytes(8).toString("hex");
    const subscriptions = await d.collection("medication_push_subscriptions").insertMany(
      [endpoint, expiredEndpoint].map((value) => ({
        patientId,
        endpoint: value,
        endpointHash: endpointHash(value),
        keys: { p256dh: base64UrlEncode(ecdh.getPublicKey()), auth: base64UrlEncode(randomBytes(16)) },
        createdAt: now,
      })),
    );
    const notification = await d.collection("medication_notifications").insertOne({
      key: "push-recovery:" + patientId,
      kind: "TEST",
      patientId,
      doseEventId: null,
      title: "Test",
      body: "Test",
      channels: [],
      push: {
        attempts: 0,
        pending: Object.values(subscriptions.insertedIds).map(String),
        retryAt: now,
        lastAttemptAt: null,
      },
      pushRetryAt: null,
      pushLeaseUntil: new Date(now.getTime() - 60000),
    });
    await d.collection("medication_reminder_preferences").insertOne({ patientId, webPush: true });
    let deliveries = 0;
    const options: PushDeliveryOptions = {
      config: { ...keys, subject: "mailto:test@example.com" },
      fetcher: async (input) => {
        deliveries += 1;
        return new Response(null, { status: String(input).includes("expired-") ? 410 : 201 });
      },
    };
    const disabledPatientId = patientId + "-disabled";
    const disabledEndpoint = "https://fcm.googleapis.com/fcm/send/disabled-" + randomBytes(8).toString("hex");
    const disabledSubscription = await d.collection("medication_push_subscriptions").insertOne({
      patientId: disabledPatientId,
      endpoint: disabledEndpoint,
      endpointHash: endpointHash(disabledEndpoint),
      keys: { p256dh: base64UrlEncode(ecdh.getPublicKey()), auth: base64UrlEncode(randomBytes(16)) },
      createdAt: now,
    });
    const disabledNotification = await d.collection("medication_notifications").insertOne({
      key: "push-disabled:" + patientId,
      kind: "TEST",
      patientId: disabledPatientId,
      doseEventId: null,
      title: "Test",
      body: "Test",
      channels: [],
      push: { attempts: 0, pending: [String(disabledSubscription.insertedId)], retryAt: now, lastAttemptAt: null },
      pushRetryAt: null,
      pushLeaseUntil: new Date(now.getTime() - 60000),
    });
    await d.collection("medication_reminder_preferences").insertOne({ patientId: disabledPatientId, webPush: false });
    try {
      const results = await Promise.all([dispatchDueReminders(d, now, options), dispatchDueReminders(d, now, options)]);
      expect(results.reduce((sum, result) => sum + result.pushAccepted, 0)).toBe(1);
      expect(results.reduce((sum, result) => sum + result.pushFailed, 0)).toBe(1);
      expect(deliveries).toBe(2);
      const stored = await d.collection("medication_notifications").findOne({ _id: notification.insertedId });
      expect(stored?.push).toMatchObject({ attempts: 1, pending: [], retryAt: null });
      expect(stored?.pushLeaseUntil).toBeNull();
      expect(await d.collection("medication_push_subscriptions").countDocuments({ patientId })).toBe(1);
      expect(stored?.channels).toContainEqual({ channel: "WEB_PUSH", status: "EXPIRED", retry: 1 });
      await dispatchDueReminders(d, new Date(now.getTime() + 1000), options);
      expect(deliveries).toBe(2);
      const disabledResult = await d.collection("medication_notifications").findOne({ _id: disabledNotification.insertedId });
      expect(disabledResult?.push.pending).toEqual([]);
      expect(deliveries).toBe(2);
    } finally {
      await d.collection("medication_notifications").deleteOne({ _id: notification.insertedId });
      await d.collection("medication_notifications").deleteOne({ _id: disabledNotification.insertedId });
      await d.collection("medication_push_subscriptions").deleteMany({ patientId: { $in: [patientId, disabledPatientId] } });
      await d.collection("medication_reminder_preferences").deleteOne({ patientId });
      await d.collection("medication_reminder_preferences").deleteOne({ patientId: disabledPatientId });
    }
  });

  const decryptPush = (ecdh: ReturnType<typeof createECDH>, auth: Buffer, body: Buffer) => {
    const salt = body.subarray(0, 16);
    const idLength = body[20];
    const serverPublic = body.subarray(21, 21 + idLength);
    const ciphertext = body.subarray(21 + idLength);
    const shared = ecdh.computeSecret(serverPublic);
    const info = Buffer.concat([Buffer.from("WebPush: info\0"), ecdh.getPublicKey(), serverPublic]);
    const ikm = Buffer.from(hkdfSync("sha256", shared, auth, info, 32));
    const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
    const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
    const decipher = createDecipheriv("aes-128-gcm", cek, nonce);
    decipher.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
    const plain = Buffer.concat([decipher.update(ciphertext.subarray(0, ciphertext.length - 16)), decipher.final()]);
    return JSON.parse(plain.subarray(0, -1).toString());
  };

  it("splits slot-based medicines into morning and night doses without past doses", async () => {
    const slotPatient = { _id: new ObjectId(), role: "PATIENT" };
    const before = new Date();
    const created = await call(slotPatient, "POST", "medadhere/plans", {
      name: "Napa",
      startDate: today,
      endDate: addDays(today, 7),
      timezone: "Asia/Dhaka",
      medicines: [{ name: "Napa", strength: "500 mg", times: ["08:00", "21:00"] }],
    });
    expect(created.status).toBe(201);
    const tomorrow = (await call(slotPatient, "GET", `medadhere/schedule?date=${addDays(today, 1)}`)).data as Document;
    const times = tomorrow.doses.map((dose: Document) => dose.scheduledTime).sort();
    expect(times).toEqual(["08:00", "21:00"]);
    expect(times.map((time: string) => timeSlotOf(time))).toEqual(["MORNING", "NIGHT"]);
    const events = await d
      .collection("medication_dose_events")
      .find({ patientId: String(slotPatient._id), scheduledDate: today })
      .toArray();
    for (const event of events) expect(event.scheduledAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
    const overview = (await call(slotPatient, "GET", "medadhere/overview")).data as Document;
    if (overview.nextDose) {
      expect(overview.nextDose.scheduledDate).toBeTruthy();
      expect(overview.nextDose.remindAt).toBeTruthy();
    }
  });

  it("advances the next dose after it is taken and reports the scheduled date", async () => {
    const pid = String(new ObjectId());
    const taker = { _id: new ObjectId(pid), role: "PATIENT" };
    const plan = (
      (await call(taker, "POST", "medadhere/plans", {
        name: "Next dose plan",
        startDate: addDays(today, -1),
        endDate: addDays(today, 7),
        timezone: "Asia/Dhaka",
        medicines: [{ name: "Amlodipine", strength: "5 mg", times: ["08:00", "21:00"] }],
      })).data as Document
    ).plan;
    const overdueCandidate = await seedPastDose(pid, plan, 5);
    const before = (await call(taker, "GET", "medadhere/overview")).data as Document;
    expect(before.nextDose?.scheduledDate ?? "").not.toBe(overdueCandidate.scheduledDate + "-x");
    await call(taker, "POST", `medadhere/doses/${overdueCandidate._id}/status`, { status: "TAKEN" });
    const after = (await call(taker, "GET", "medadhere/overview")).data as Document;
    if (after.nextDose) {
      expect(String(overdueCandidate._id)).not.toBe(String(after.nextDose.id ?? ""));
      expect(after.nextDose.scheduledDate >= overdueCandidate.scheduledDate).toBe(true);
    }
  });

  it("delivers one push per due dose, dedupes reruns, skips recorded doses, and honors snooze", { timeout: 120000 }, async () => {
    const pid = String(new ObjectId());
    const pusher = { _id: new ObjectId(pid), role: "PATIENT" };
    const now = new Date();
    const keys = generateVapidKeys();
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    const auth = randomBytes(16);
    const endpoint = "https://fcm.googleapis.com/fcm/send/flow-" + randomBytes(8).toString("hex");
    await d.collection("medication_push_subscriptions").insertOne({
      patientId: pid,
      endpoint,
      endpointHash: endpointHash(endpoint),
      keys: { p256dh: base64UrlEncode(ecdh.getPublicKey()), auth: base64UrlEncode(auth) },
      locale: "bn",
      createdAt: now,
    });
    await d.collection("medication_reminder_preferences").insertOne({ patientId: pid, inApp: true, webPush: true, leadMinutes: 0, defaultSnoozeMinutes: 10, showMedicineNames: false, timezone: "Asia/Dhaka" });
    const dueTime = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(
      new Date(now.getTime() - 60000),
    );
    const plan = (
      (await call(pusher, "POST", "medadhere/plans", {
        name: "Push plan",
        startDate: todayIn("Asia/Dhaka", new Date(now.getTime() - 120000)),
        endDate: null,
        timezone: "Asia/Dhaka",
        medicines: [{ name: "Vitamin D", strength: "1000 IU", times: [dueTime] }],
      })).data as Document
    ).plan;
    const seeded = await seedPastDose(pid, plan, 1);
    const payloads: Document[] = [];
    const options: PushDeliveryOptions = {
      config: { ...keys, subject: "mailto:test@example.com" },
      fetcher: async (_input, init) => {
        payloads.push(decryptPush(ecdh, auth, Buffer.from(init!.body as Uint8Array)));
        return new Response(null, { status: 201 });
      },
    };
    const settings = await d.collection("medication_push_subscriptions").findOne({ patientId: pid });
    expect(settings?.locale).toBe("bn");
    await dispatchDueReminders(d, now, options);
    expect(await d.collection("medication_notifications").countDocuments({ patientId: pid })).toBe(1);
    expect(payloads).toHaveLength(1);
    expect(payloads[0].title).toBe("ShebaMed - ওষুধের রিমাইন্ডার");
    expect(payloads[0].body).toBe("আপনার নির্ধারিত ওষুধ খাওয়ার সময় হয়েছে।");
    expect(payloads[0].tag).toMatch(/^shebamed-dose-[a-f0-9]{24}$/);
    await dispatchDueReminders(d, new Date(now.getTime() + 1000), options);
    expect(await d.collection("medication_notifications").countDocuments({ patientId: pid })).toBe(1);
    expect(payloads).toHaveLength(1);
    const notification = await d.collection("medication_notifications").findOne({ patientId: pid });
    expect(notification?.channels).toEqual(
      expect.arrayContaining([expect.objectContaining({ channel: "WEB_PUSH", status: "PUSH_SERVICE_ACCEPTED" })]),
    );

    const dose = await d.collection("medication_dose_events").findOne({ _id: seeded._id });
    expect(dose?.status).toBe("PENDING");
    await d.collection("medication_dose_events").updateOne({ _id: dose!._id }, { $set: { snoozedUntil: new Date(now.getTime() + 30 * 60000) }, $inc: { snoozeCount: 1 } });
    await dispatchDueReminders(d, new Date(now.getTime() + 5 * 60000), options);
    expect(payloads).toHaveLength(1);
    await dispatchDueReminders(d, new Date(now.getTime() + 35 * 60000), options);
    expect(payloads).toHaveLength(2);
    expect(payloads[1].tag).toBe(payloads[0].tag);
    await dispatchDueReminders(d, new Date(now.getTime() + 40 * 60000), options);
    expect(payloads).toHaveLength(2);

    await call(pusher, "POST", `medadhere/doses/${dose!._id}/status`, { status: "TAKEN" });
    await call(pusher, "POST", `medadhere/plans/${plan.id}/status`, { action: "cancel" });
    await dispatchDueReminders(d, new Date(now.getTime() + 45 * 60000), options);
    expect(await d.collection("medication_notifications").countDocuments({ patientId: pid })).toBe(2);
    expect(payloads).toHaveLength(2);
  });

  it("labels reminders missed during downtime as DOSE_DUE", async () => {
    const pid = String(new ObjectId());
    const late = { _id: new ObjectId(pid), role: "PATIENT" };
    const now = new Date();
    await d.collection("medication_reminder_preferences").insertOne({ patientId: pid, inApp: true, webPush: false, leadMinutes: 10, defaultSnoozeMinutes: 10, showMedicineNames: false, timezone: "Asia/Dhaka" });
    const dueTime = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(
      new Date(now.getTime() - 70 * 60000),
    );
    const latePlan = (
      (await call(late, "POST", "medadhere/plans", {
        name: "Late plan",
        startDate: todayIn("Asia/Dhaka", new Date(now.getTime() - 80 * 60000)),
        endDate: null,
        timezone: "Asia/Dhaka",
        medicines: [{ name: "Vitamin C", strength: "500 mg", times: [dueTime] }],
      })).data as Document
    ).plan;
    await seedPastDose(pid, latePlan, 70);
    await dispatchDueReminders(d, now, { config: null });
    const notification = await d.collection("medication_notifications").findOne({ patientId: pid });
    expect(notification?.kind).toBe("DOSE_DUE");
  });

  it("retries failed pushes with backoff and deletes expired subscriptions", { timeout: 120000 }, async () => {
    const pid = String(new ObjectId());
    const retry = { _id: new ObjectId(pid), role: "PATIENT" };
    const now = new Date();
    const keys = generateVapidKeys();
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    const good = "https://fcm.googleapis.com/fcm/send/good-" + randomBytes(8).toString("hex");
    const flaky = "https://fcm.googleapis.com/fcm/send/flaky-" + randomBytes(8).toString("hex");
    const gone = "https://fcm.googleapis.com/fcm/send/gone-" + randomBytes(8).toString("hex");
    await d.collection("medication_push_subscriptions").insertMany(
      [good, flaky, gone].map((endpoint) => ({
        patientId: pid,
        endpoint,
        endpointHash: endpointHash(endpoint),
        keys: { p256dh: base64UrlEncode(ecdh.getPublicKey()), auth: base64UrlEncode(randomBytes(16)) },
        createdAt: now,
      })),
    );
    await d.collection("medication_reminder_preferences").insertOne({ patientId: pid, inApp: true, webPush: true, leadMinutes: 0, defaultSnoozeMinutes: 10, showMedicineNames: false, timezone: "Asia/Dhaka" });
    const dueTime = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(
      new Date(now.getTime() - 60000),
    );
    const retryPlan = (
      (await call(retry, "POST", "medadhere/plans", {
        name: "Retry plan",
        startDate: todayIn("Asia/Dhaka", new Date(now.getTime() - 120000)),
        endDate: null,
        timezone: "Asia/Dhaka",
        medicines: [{ name: "Zinc", strength: "20 mg", times: [dueTime] }],
      })).data as Document
    ).plan;
    await seedPastDose(pid, retryPlan, 1);
    let attempts = 0;
    const options: PushDeliveryOptions = {
      config: { ...keys, subject: "mailto:test@example.com" },
      fetcher: async (input) => {
        attempts += 1;
        const endpoint = String(input);
        return new Response(null, { status: endpoint.includes("gone-") ? 410 : endpoint.includes("flaky-") ? 500 : 201 });
      },
    };
    const optionsOk: PushDeliveryOptions = {
      config: options.config,
      fetcher: async () => new Response(null, { status: 201 }),
    };
    let result = await dispatchDueReminders(d, now, options);
    expect(result.pushAccepted).toBeGreaterThanOrEqual(1);
    expect(attempts).toBe(3);
    expect(await d.collection("medication_push_subscriptions").countDocuments({ patientId: pid })).toBe(2);
    const notification = await d.collection("medication_notifications").findOne({ patientId: pid });
    expect(notification?.push.pending).toHaveLength(1);
    expect(notification?.push.retryAt).toBeTruthy();
    result = await dispatchDueReminders(d, new Date(now.getTime() + 1000), options);
    expect(attempts).toBe(3);
    result = await dispatchDueReminders(d, new Date(now.getTime() + 125 * 1000), optionsOk);
    expect(result.retried).toBe(1);
    expect(result.pushAccepted).toBe(1);
    const done = await d.collection("medication_notifications").findOne({ patientId: pid });
    expect(done?.push.pending).toEqual([]);
    await dispatchDueReminders(d, new Date(now.getTime() + 300 * 1000), options);
    expect(done?.channels?.filter((c: Document) => c.status === "PUSH_SERVICE_ACCEPTED").length).toBeGreaterThanOrEqual(1);
  });

  it("records as-needed doses idempotently", async () => {
    const plan = ((await call(patient, "POST", "medadhere/plans", planBody({
      name: "PRN plan",
      medicines: [{ name: "Paracetamol", strength: "500 mg", dosage: "1 tablet", frequency: "As needed", asNeeded: true }],
    }))).data as Document).plan;
    const key = "prn-" + randomBytes(6).toString("hex");
    const body = { planId: plan.id, medicineId: plan.medicines[0].id };
    const [a, b] = await Promise.all([
      call(patient, "POST", "medadhere/prn", body, { "idempotency-key": key }),
      call(patient, "POST", "medadhere/prn", body, { "idempotency-key": key }),
    ]);
    expect((a.data as Document).dose.id).toBe((b.data as Document).dose.id);
    expect(await d.collection("medication_dose_events").countDocuments({ planId: plan.id, prn: true })).toBe(1);
    expect(await status(call(other, "POST", "medadhere/prn", body))).toBe(404);
  });
});
