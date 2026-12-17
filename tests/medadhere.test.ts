import { describe, expect, it } from "vitest";
import { createDecipheriv, createECDH, hkdfSync, verify, createPublicKey } from "node:crypto";
import {
  addDays,
  canRecordDose,
  defaultSlotTimes,
  displayPlanStatus,
  effectiveDoseStatus,
  isPrescriptionEligible,
  isTimeInSlot,
  medicineInputSchema,
  medicineWindow,
  nextPlanStatus,
  nextUpcomingDose,
  occurrencesBetween,
  occurrencesForDate,
  planInputSchema,
  snoozeUntil,
  summarizeAdherence,
  timeSlotOf,
  todayIn,
  zonedTimeToUtc,
  type SchedulablePlan,
  type StoredMedicine,
} from "../lib/medadhere";
import { nextRetryAt, pushPayload, reminderContent, reminderDueAt, reminderKind } from "../lib/medadhere-reminders";
import {
  base64UrlDecode,
  base64UrlEncode,
  encryptPayload,
  generateVapidKeys,
  isAllowedPushEndpoint,
  vapidAuthorization,
  vapidConfig,
} from "../lib/web-push";

const medicine = (overrides: Partial<StoredMedicine> = {}): StoredMedicine => ({
  id: "a".repeat(24),
  name: "Amlodipine",
  strength: "5 mg",
  dosage: "1 tablet",
  route: "Oral",
  frequency: "Twice daily",
  times: ["08:00", "20:00"],
  weekdays: [0, 1, 2, 3, 4, 5, 6],
  durationDays: null,
  startDate: null,
  endDate: null,
  instructions: "",
  asNeeded: false,
  sourceDocumentId: null,
  sourceMedicineIndex: null,
  sourcePage: null,
  sourceText: null,
  verification: "PATIENT_ENTERED",
  ...overrides,
});

const plan = (overrides: Partial<SchedulablePlan> = {}): SchedulablePlan => ({
  _id: "b".repeat(24),
  patientId: "p1",
  status: "ACTIVE",
  startDate: "2026-12-01",
  endDate: "2026-12-07",
  timezone: "Asia/Dhaka",
  scheduleEffectiveFrom: null,
  medicines: [medicine()],
  ...overrides,
});

const validPlan = {
  name: "Blood pressure",
  startDate: "2026-12-01",
  endDate: "2026-12-31",
  timezone: "Asia/Dhaka",
  medicines: [{ name: "Amlodipine", strength: "5 mg", dosage: "1 tablet", frequency: "Once daily", times: ["08:00"] }],
};

describe("plan validation", () => {
  it("accepts a valid plan and applies defaults", () => {
    const parsed = planInputSchema.parse(validPlan);
    expect(parsed.medicines[0].weekdays).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(parsed.medicines[0].asNeeded).toBe(false);
  });
  it("makes dosage and frequency optional", () => {
    const parsed = planInputSchema.parse({
      ...validPlan,
      medicines: [{ name: "Amlodipine", strength: "5 mg", times: ["08:00"] }],
    });
    expect(parsed.medicines[0].dosage).toBe("");
    expect(parsed.medicines[0].frequency).toBe("");
  });
  it("requires a name and at least one medicine", () => {
    expect(planInputSchema.safeParse({ ...validPlan, name: " " }).success).toBe(false);
    expect(planInputSchema.safeParse({ ...validPlan, medicines: [] }).success).toBe(false);
  });
  it("rejects end dates before start dates and invalid calendar dates", () => {
    expect(planInputSchema.safeParse({ ...validPlan, endDate: "2026-11-30" }).success).toBe(false);
    expect(planInputSchema.safeParse({ ...validPlan, startDate: "2026-02-30" }).success).toBe(false);
    expect(planInputSchema.safeParse({ ...validPlan, endDate: "2026-12-01" }).success).toBe(true);
  });
  it("rejects medicine dates outside the plan", () => {
    const result = planInputSchema.safeParse({
      ...validPlan,
      medicines: [{ ...validPlan.medicines[0], startDate: "2026-11-01" }],
    });
    expect(result.success).toBe(false);
  });
  it("rejects invalid timezones", () => {
    expect(planInputSchema.safeParse({ ...validPlan, timezone: "Mars/Base" }).success).toBe(false);
  });
});

describe("schedule time and weekday validation", () => {
  const base = validPlan.medicines[0];
  it("requires exact 24-hour times", () => {
    expect(medicineInputSchema.safeParse({ ...base, times: ["8:00"] }).success).toBe(false);
    expect(medicineInputSchema.safeParse({ ...base, times: ["24:00"] }).success).toBe(false);
    expect(medicineInputSchema.safeParse({ ...base, times: ["23:59"] }).success).toBe(true);
  });
  it("rejects duplicate or missing times for scheduled medicines", () => {
    expect(medicineInputSchema.safeParse({ ...base, times: ["08:00", "08:00"] }).success).toBe(false);
    expect(medicineInputSchema.safeParse({ ...base, times: [] }).success).toBe(false);
  });
  it("allows as-needed medicines without times", () => {
    expect(medicineInputSchema.safeParse({ ...base, times: [], asNeeded: true }).success).toBe(true);
  });
  it("validates weekdays", () => {
    expect(medicineInputSchema.safeParse({ ...base, weekdays: [] }).success).toBe(false);
    expect(medicineInputSchema.safeParse({ ...base, weekdays: [7] }).success).toBe(false);
    expect(medicineInputSchema.safeParse({ ...base, weekdays: [1, 1] }).success).toBe(false);
    expect(medicineInputSchema.safeParse({ ...base, weekdays: [1, 3, 5] }).success).toBe(true);
  });
});

describe("dates and timezones", () => {
  it("adds days across month boundaries", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  });
  it("converts local schedule times to UTC", () => {
    expect(zonedTimeToUtc("2026-12-10", "08:00", "Asia/Dhaka").toISOString()).toBe("2026-12-10T02:00:00.000Z");
    expect(zonedTimeToUtc("2026-12-10", "00:30", "Asia/Dhaka").toISOString()).toBe("2026-12-09T18:30:00.000Z");
    expect(zonedTimeToUtc("2026-07-01", "08:00", "America/New_York").toISOString()).toBe("2026-07-01T12:00:00.000Z");
    expect(zonedTimeToUtc("2026-01-01", "08:00", "America/New_York").toISOString()).toBe("2026-01-01T13:00:00.000Z");
  });
  it("computes today in the patient timezone", () => {
    expect(todayIn("Asia/Dhaka", new Date("2026-12-09T18:30:00Z"))).toBe("2026-12-10");
    expect(todayIn("UTC", new Date("2026-12-09T18:30:00Z"))).toBe("2026-12-09");
  });
  it("treats end dates inclusively and applies duration", () => {
    expect(occurrencesForDate(plan(), "2026-12-07")).toHaveLength(2);
    expect(occurrencesForDate(plan(), "2026-12-08")).toHaveLength(0);
    expect(medicineWindow(plan({ endDate: null }), medicine({ durationDays: 5 }))).toEqual({ start: "2026-12-01", end: "2026-12-05" });
  });
});

describe("dose event generation", () => {
  it("generates one event per time per day", () => {
    const events = occurrencesBetween(plan(), "2026-12-01", "2026-12-07");
    expect(events).toHaveLength(14);
    expect(events[0]).toMatchObject({ scheduledDate: "2026-12-01", scheduledTime: "08:00" });
  });
  it("produces unique keys so upserts cannot duplicate events", () => {
    const events = [...occurrencesBetween(plan(), "2026-12-01", "2026-12-03"), ...occurrencesBetween(plan(), "2026-12-01", "2026-12-03")];
    const keys = new Set(events.map((event) => `${event.planId}:${event.medicineId}:${event.scheduledAt.toISOString()}`));
    expect(keys.size).toBe(6);
  });
  it("respects selected weekdays", () => {
    const events = occurrencesBetween(plan({ medicines: [medicine({ weekdays: [2], times: ["09:00"] })] }), "2026-12-01", "2026-12-07");
    expect(events.map((event) => event.scheduledDate)).toEqual(["2026-12-01"]);
  });
  it("skips paused plans, as-needed medicines, and times before the effective point", () => {
    expect(occurrencesForDate(plan({ status: "PAUSED" }), "2026-12-02")).toHaveLength(0);
    expect(occurrencesForDate(plan({ medicines: [medicine({ asNeeded: true, times: [] })] }), "2026-12-02")).toHaveLength(0);
    const effective = plan({ scheduleEffectiveFrom: new Date("2026-12-02T06:00:00Z") });
    expect(occurrencesForDate(effective, "2026-12-02").map((event) => event.scheduledTime)).toEqual(["20:00"]);
  });
});

describe("plan and dose status transitions", () => {
  it("shows future-start plans as scheduled", () => {
    expect(displayPlanStatus(plan(), "2026-11-30")).toBe("SCHEDULED");
    expect(displayPlanStatus(plan(), "2026-12-03")).toBe("ACTIVE");
    expect(displayPlanStatus(plan(), "2026-12-08")).toBe("ENDED");
    expect(displayPlanStatus(plan({ status: "PAUSED" }), "2026-12-03")).toBe("PAUSED");
  });
  it("allows only valid plan lifecycle changes", () => {
    expect(nextPlanStatus("ACTIVE", "pause")).toBe("PAUSED");
    expect(nextPlanStatus("PAUSED", "resume")).toBe("ACTIVE");
    expect(nextPlanStatus("ACTIVE", "resume")).toBeNull();
    expect(nextPlanStatus("CANCELLED", "resume")).toBeNull();
    expect(nextPlanStatus("COMPLETED", "cancel")).toBeNull();
    expect(nextPlanStatus("PAUSED", "cancel")).toBe("CANCELLED");
  });
  it("allows recording and correcting self-reported doses", () => {
    expect(canRecordDose("PENDING", "TAKEN")).toBe(true);
    expect(canRecordDose("PENDING", "SKIPPED")).toBe(true);
    expect(canRecordDose("TAKEN", "SKIPPED")).toBe(true);
    expect(canRecordDose("SKIPPED", "PENDING")).toBe(true);
  });
  it("derives due, upcoming, snoozed, and missed states", () => {
    const at = new Date("2026-12-10T02:00:00Z");
    expect(effectiveDoseStatus({ status: "PENDING", scheduledAt: at }, new Date("2026-12-10T01:00:00Z"))).toBe("UPCOMING");
    expect(effectiveDoseStatus({ status: "PENDING", scheduledAt: at }, new Date("2026-12-10T02:30:00Z"))).toBe("DUE");
    expect(effectiveDoseStatus({ status: "PENDING", scheduledAt: at }, new Date("2026-12-10T04:01:00Z"))).toBe("MISSED");
    expect(
      effectiveDoseStatus({ status: "PENDING", scheduledAt: at, snoozedUntil: new Date("2026-12-10T02:40:00Z") }, new Date("2026-12-10T02:30:00Z")),
    ).toBe("SNOOZED");
    expect(effectiveDoseStatus({ status: "TAKEN", scheduledAt: at }, new Date("2026-12-11T00:00:00Z"))).toBe("TAKEN");
  });
});

describe("snooze calculation", () => {
  const at = new Date("2026-12-10T02:00:00Z");
  it("snoozes from now or the scheduled time, whichever is later", () => {
    const due = snoozeUntil({ status: "PENDING", scheduledAt: at }, 10, new Date("2026-12-10T02:05:00Z"));
    expect("until" in due && due.until?.toISOString()).toBe("2026-12-10T02:15:00.000Z");
    const early = snoozeUntil({ status: "PENDING", scheduledAt: at }, 30, new Date("2026-12-10T01:00:00Z"));
    expect("until" in early && early.until?.toISOString()).toBe("2026-12-10T02:30:00.000Z");
  });
  it("rejects unsupported durations, recorded doses, and the snooze limit", () => {
    expect("error" in snoozeUntil({ status: "PENDING", scheduledAt: at }, 7, at)).toBe(true);
    expect("error" in snoozeUntil({ status: "TAKEN", scheduledAt: at }, 10, at)).toBe(true);
    expect("error" in snoozeUntil({ status: "PENDING", scheduledAt: at, snoozeCount: 3 }, 10, at)).toBe(true);
    expect("error" in snoozeUntil({ status: "PENDING", scheduledAt: at }, 10, new Date("2026-12-10T05:00:00Z"))).toBe(true);
  });
});

describe("adherence calculation", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  it("counts taken against taken, skipped, and missed doses", () => {
    const summary = summarizeAdherence(
      [
        { status: "TAKEN", scheduledAt: "2026-12-10T02:00:00Z" },
        { status: "TAKEN", scheduledAt: "2026-12-09T02:00:00Z" },
        { status: "SKIPPED", scheduledAt: "2026-12-09T14:00:00Z" },
        { status: "PENDING", scheduledAt: "2026-12-08T02:00:00Z" },
        { status: "PENDING", scheduledAt: "2026-12-10T14:00:00Z" },
      ],
      now,
    );
    expect(summary).toMatchObject({ scheduled: 5, taken: 2, skipped: 1, missed: 1, pending: 1, recorded: 3, rate: 50 });
  });
  it("returns no rate without recorded or missed doses and ignores PRN", () => {
    expect(summarizeAdherence([{ status: "PENDING", scheduledAt: "2026-12-10T14:00:00Z" }], now).rate).toBeNull();
    expect(summarizeAdherence([{ status: "TAKEN", scheduledAt: now, prn: true }], now).scheduled).toBe(0);
  });
});

describe("prescription eligibility", () => {
  const doc = {
    patientId: "p1",
    status: "COMPLETED",
    verification: "PATIENT_CONFIRMED",
    confirmed: { prescription: { medicines: [{ name: "Amlodipine" }] } },
  };
  it("accepts confirmed prescriptions owned by the patient", () => {
    expect(isPrescriptionEligible(doc, "p1")).toBe(true);
    expect(isPrescriptionEligible({ ...doc, verification: "CLINICIAN_AUTHORED" }, "p1")).toBe(true);
  });
  it("rejects other patients, unreviewed extraction, and empty prescriptions", () => {
    expect(isPrescriptionEligible(doc, "p2")).toBe(false);
    expect(isPrescriptionEligible({ ...doc, verification: "AI_EXTRACTED" }, "p1")).toBe(false);
    expect(isPrescriptionEligible({ ...doc, status: "NEEDS_REVIEW" }, "p1")).toBe(false);
    expect(isPrescriptionEligible({ ...doc, confirmed: { prescription: { medicines: [] } } }, "p1")).toBe(false);
    expect(isPrescriptionEligible({ ...doc, deletedAt: new Date() }, "p1")).toBe(false);
  });
});

describe("time slots", () => {
  it("maps times to slots at the boundaries", () => {
    expect(timeSlotOf("03:59")).toBe("NIGHT");
    expect(timeSlotOf("04:00")).toBe("MORNING");
    expect(timeSlotOf("11:59")).toBe("MORNING");
    expect(timeSlotOf("12:00")).toBe("AFTERNOON");
    expect(timeSlotOf("16:59")).toBe("AFTERNOON");
    expect(timeSlotOf("17:00")).toBe("NIGHT");
    expect(timeSlotOf("23:59")).toBe("NIGHT");
    expect(timeSlotOf("00:00")).toBe("NIGHT");
  });
  it("checks slot membership", () => {
    expect(isTimeInSlot("08:00", "MORNING")).toBe(true);
    expect(isTimeInSlot("08:00", "NIGHT")).toBe(false);
    expect(isTimeInSlot(defaultSlotTimes.AFTERNOON, "AFTERNOON")).toBe(true);
    expect(isTimeInSlot("nonsense", "MORNING")).toBe(false);
  });
});

describe("next upcoming dose", () => {
  const pid = "plan-1";
  const active = new Set([pid]);
  const dose = (overrides: Record<string, unknown> = {}) => ({
    status: "PENDING",
    planId: pid,
    scheduledAt: new Date("2026-12-10T02:00:00Z"),
    ...overrides,
  });
  const now = new Date("2026-12-10T01:00:00Z");
  it("picks the earliest future pending dose of an active plan", () => {
    const events = [
      dose({ scheduledAt: new Date("2026-12-11T02:00:00Z") }),
      dose({ scheduledAt: new Date("2026-12-10T03:00:00Z") }),
    ];
    const next = nextUpcomingDose(events as never, active, now);
    expect(next?.remindAt.toISOString()).toBe("2026-12-10T03:00:00.000Z");
    expect(next?.snoozed).toBe(false);
  });
  it("uses snoozedUntil when it is still in the future", () => {
    const next = nextUpcomingDose(
      [dose({ scheduledAt: new Date("2026-12-10T02:00:00Z"), snoozedUntil: new Date("2026-12-10T05:00:00Z") })] as never,
      active,
      now,
    );
    expect(next?.remindAt.toISOString()).toBe("2026-12-10T05:00:00.000Z");
    expect(next?.snoozed).toBe(true);
  });
  it("excludes taken, skipped, past-due, prn, and doses of inactive plans", () => {
    const events = [
      dose({ status: "TAKEN" }),
      dose({ status: "SKIPPED" }),
      dose({ scheduledAt: new Date("2026-12-09T02:00:00Z") }),
      dose({ prn: true }),
      dose({ planId: "other" }),
    ];
    expect(nextUpcomingDose(events as never, active, now)).toBeNull();
    expect(nextUpcomingDose(events as never, new Set([...active, "other"]), now)?.planId).toBe("other");
  });
});

describe("reminder content and timing", () => {
  it("hides medicine names unless the patient opts in", () => {
    expect(reminderContent(medicine(), "08:00", false).body).not.toContain("Amlodipine");
    expect(reminderContent(medicine(), "08:00", true).body).toBe("Time to take Amlodipine 5 mg at 8:00 AM.");
  });
  it("uses privacy-default content in English and Bangla", () => {
    const due = reminderContent(medicine(), "21:00", false, "DOSE_DUE", "en");
    expect(due.title).toBe("ShebaMed - Medication Reminder");
    expect(due.body).toBe("It is time for your scheduled medicine.");
    const upcoming = reminderContent(medicine(), "21:00", false, "DOSE_UPCOMING", "en");
    expect(upcoming.body).toBe("Your scheduled medicine is due at 9:00 PM.");
    const bnDue = reminderContent(medicine(), "21:00", false, "DOSE_DUE", "bn");
    expect(bnDue.title).toBe("ShebaMed - ওষুধের রিমাইন্ডার");
    expect(bnDue.body).toBe("আপনার নির্ধারিত ওষুধ খাওয়ার সময় হয়েছে।");
    const bnUpcoming = reminderContent(medicine(), "21:00", false, "DOSE_UPCOMING", "bn");
    expect(bnUpcoming.body).toContain("খেতে হবে।");
    const bnNames = reminderContent(medicine(), "21:00", true, "DOSE_DUE", "bn");
    expect(bnNames.body).toContain("Amlodipine 5 mg");
  });
  it("labels reminders upcoming only before the dose time and not snoozed", () => {
    const at = new Date("2026-12-10T02:00:00Z");
    expect(reminderKind({ scheduledAt: at }, new Date("2026-12-10T01:50:00Z"))).toBe("DOSE_UPCOMING");
    expect(reminderKind({ scheduledAt: at }, new Date("2026-12-10T03:10:00Z"))).toBe("DOSE_DUE");
    expect(reminderKind({ scheduledAt: at, snoozedUntil: new Date("2026-12-10T03:00:00Z") }, new Date("2026-12-10T01:50:00Z"))).toBe("DOSE_DUE");
  });
  it("builds per-locale push payloads with a per-dose tag and no names by default", () => {
    const notification = {
      _id: "n1",
      kind: "DOSE_DUE",
      doseEventId: "d".repeat(24),
      patientId: "p1",
      medicineName: "Amlodipine",
      medicineStrength: "5 mg",
      showNames: false,
      scheduledTime: "21:00",
      url: "/patient/medications?tab=today",
    };
    const en = JSON.parse(pushPayload(notification as never, "en"));
    expect(en.tag).toBe(`shebamed-dose-${"d".repeat(24)}`);
    expect(en.renotify).toBe(true);
    expect(en.body).not.toContain("Amlodipine");
    expect(en.actions).toEqual({ open: "Open ShebaMed", snooze: "Snooze 10 minutes" });
    const bn = JSON.parse(pushPayload(notification as never, "bn"));
    expect(bn.actions).toEqual({ open: "ShebaMed খুলুন", snooze: "১০ মিনিট পরে মনে করান" });
    const test = JSON.parse(pushPayload({ ...notification, kind: "TEST" } as never, "en"));
    expect(test.tag).toBe("shebamed-test");
    expect(test.snoozable).toBe(false);
  });
  it("uses lead time or the snooze time", () => {
    const scheduledAt = new Date("2026-12-10T02:00:00Z");
    expect(reminderDueAt({ scheduledAt }, 10).toISOString()).toBe("2026-12-10T01:50:00.000Z");
    expect(reminderDueAt({ scheduledAt, snoozedUntil: new Date("2026-12-10T02:30:00Z") }, 10).toISOString()).toBe("2026-12-10T02:30:00.000Z");
  });
  it("uses bounded retries with increasing delays", () => {
    const now = new Date("2026-12-10T02:00:00Z");
    expect(nextRetryAt(1, now)?.toISOString()).toBe("2026-12-10T02:01:00.000Z");
    expect(nextRetryAt(2, now)?.toISOString()).toBe("2026-12-10T02:05:00.000Z");
    expect(nextRetryAt(3, now)?.toISOString()).toBe("2026-12-10T02:15:00.000Z");
    expect(nextRetryAt(4, now)).toBeNull();
  });
});

describe("web push", () => {
  it("restricts endpoints to known push services", () => {
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/abc")).toBe(true);
    expect(isAllowedPushEndpoint("https://127.0.0.1/abc")).toBe(false);
    expect(isAllowedPushEndpoint("http://fcm.googleapis.com/abc")).toBe(false);
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com.evil.test/abc")).toBe(false);
  });
  it("reads VAPID configuration only when complete", () => {
    const keys = generateVapidKeys();
    const unrelated = generateVapidKeys();
    expect(vapidConfig({})).toBeNull();
    expect(vapidConfig({ WEB_PUSH_VAPID_PUBLIC_KEY: keys.publicKey, WEB_PUSH_VAPID_PRIVATE_KEY: keys.privateKey })).toBeNull();
    expect(
      vapidConfig({
        WEB_PUSH_VAPID_PUBLIC_KEY: keys.publicKey,
        WEB_PUSH_VAPID_PRIVATE_KEY: unrelated.privateKey,
        WEB_PUSH_SUBJECT: "mailto:ops@example.com",
      }),
    ).toBeNull();
    expect(
      vapidConfig({ WEB_PUSH_VAPID_PUBLIC_KEY: keys.publicKey, WEB_PUSH_VAPID_PRIVATE_KEY: keys.privateKey, WEB_PUSH_SUBJECT: "mailto:ops@example.com" }),
    ).not.toBeNull();
  });
  it("signs a verifiable VAPID token", () => {
    const keys = generateVapidKeys();
    const header = vapidAuthorization("https://fcm.googleapis.com/fcm/send/abc", { ...keys, subject: "mailto:ops@example.com" });
    const token = /t=([^,]+)/.exec(header)![1];
    const [h, c, s] = token.split(".");
    const claims = JSON.parse(base64UrlDecode(c).toString());
    expect(claims.aud).toBe("https://fcm.googleapis.com");
    const pub = base64UrlDecode(keys.publicKey);
    const key = createPublicKey({
      key: { kty: "EC", crv: "P-256", x: base64UrlEncode(pub.subarray(1, 33)), y: base64UrlEncode(pub.subarray(33)) },
      format: "jwk",
    });
    expect(verify("sha256", Buffer.from(`${h}.${c}`), { key, dsaEncoding: "ieee-p1363" }, base64UrlDecode(s))).toBe(true);
  });
  it("encrypts payloads that the subscriber can decrypt (RFC 8291)", () => {
    const receiver = createECDH("prime256v1");
    receiver.generateKeys();
    const auth = Buffer.from("0123456789abcdef");
    const target = {
      endpoint: "https://fcm.googleapis.com/fcm/send/abc",
      keys: { p256dh: base64UrlEncode(receiver.getPublicKey()), auth: base64UrlEncode(auth) },
    };
    const body = encryptPayload(target, JSON.stringify({ title: "Reminder" }));
    const salt = body.subarray(0, 16);
    const idLength = body[20];
    const serverPublic = body.subarray(21, 21 + idLength);
    const ciphertext = body.subarray(21 + idLength);
    const shared = receiver.computeSecret(serverPublic);
    const info = Buffer.concat([Buffer.from("WebPush: info\0"), receiver.getPublicKey(), serverPublic]);
    const ikm = Buffer.from(hkdfSync("sha256", shared, auth, info, 32));
    const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
    const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
    const decipher = createDecipheriv("aes-128-gcm", cek, nonce);
    decipher.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
    const plain = Buffer.concat([decipher.update(ciphertext.subarray(0, ciphertext.length - 16)), decipher.final()]);
    expect(plain[plain.length - 1]).toBe(2);
    expect(JSON.parse(plain.subarray(0, -1).toString())).toEqual({ title: "Reminder" });
  });
});
