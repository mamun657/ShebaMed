import { z } from "zod";

export const planStatuses = ["ACTIVE", "PAUSED", "COMPLETED", "CANCELLED"] as const;
export type PlanStatus = (typeof planStatuses)[number];
export type PlanDisplayStatus = PlanStatus | "SCHEDULED" | "ENDED";
export const planActions = ["pause", "resume", "complete", "cancel"] as const;
export type PlanAction = (typeof planActions)[number];
export const storedDoseStatuses = ["PENDING", "TAKEN", "SKIPPED"] as const;
export type StoredDoseStatus = (typeof storedDoseStatuses)[number];
export const recordableDoseStatuses = ["TAKEN", "SKIPPED", "PENDING"] as const;
export type DoseDisplayStatus = "TAKEN" | "SKIPPED" | "MISSED" | "SNOOZED" | "DUE" | "UPCOMING";
export const snoozeOptions = [10, 30, 60] as const;
export const maxSnoozes = 3;
export const missedAfterMinutes = 120;
export const defaultTimezone = "Asia/Dhaka";
export const allWeekdays = [0, 1, 2, 3, 4, 5, 6];
export const medicineVerificationStates = ["READ_FROM_DOCUMENT", "NEEDS_REVIEW", "PATIENT_ENTERED", "CLINICIAN_AUTHORED"] as const;
export type MedicineVerification = (typeof medicineVerificationStates)[number];
export const eligiblePrescriptionVerification = [
  "PATIENT_CONFIRMED",
  "CLINICIAN_VERIFIED",
  "CLINICIAN_AUTHORED",
] as const;

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
const objectIdPattern = /^[a-f0-9]{24}$/;
const minute = 60 * 1000;
const day = 24 * 60 * minute;

export function isValidDate(value: unknown): value is string {
  if (typeof value !== "string" || !datePattern.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function isValidTime(value: unknown): value is string {
  return typeof value === "string" && timePattern.test(value);
}

export function isValidTimezone(value: unknown): value is string {
  if (typeof value !== "string" || !value || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function addDays(date: string, amount: number) {
  const parsed = new Date(`${date}T00:00:00Z`);
  return new Date(parsed.getTime() + amount * day).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string) {
  return Math.round(
    (new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / day,
  );
}

export function weekdayOf(date: string) {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timezone: string) {
  let value = formatters.get(timezone);
  if (!value) {
    value = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(timezone, value);
  }
  return value;
}

export function zonedParts(instant: Date, timezone: string) {
  const parts = Object.fromEntries(
    formatter(timezone)
      .formatToParts(instant)
      .map((part) => [part.type, part.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
    seconds: Number(parts.second),
  };
}

function offsetAt(instant: number, timezone: string) {
  const parts = zonedParts(new Date(instant), timezone);
  const asUtc = Date.parse(`${parts.date}T${parts.time}:00Z`) + parts.seconds * 1000;
  return asUtc - Math.floor(instant / 1000) * 1000;
}

export function zonedTimeToUtc(date: string, time: string, timezone: string) {
  const naive = Date.parse(`${date}T${time}:00Z`);
  let result = naive - offsetAt(naive, timezone);
  const corrected = naive - offsetAt(result, timezone);
  if (corrected !== result) result = corrected;
  return new Date(result);
}

export function todayIn(timezone: string, now = new Date()) {
  return zonedParts(now, timezone).date;
}

const text = (max: number) => z.string().trim().max(max).default("");
const nullableDate = z
  .string()
  .refine(isValidDate, "Use a valid date.")
  .nullable()
  .default(null);

export const medicineInputSchema = z
  .object({
    id: z.string().regex(objectIdPattern).optional(),
    name: z.string().trim().min(1, "Medicine name is required.").max(120),
    strength: z.string().trim().min(1, "Strength is required.").max(60),
    dosage: text(120),
    route: text(60),
    frequency: text(80),
    times: z
      .array(z.string().refine(isValidTime, "Use a valid time (HH:MM)."))
      .max(8, "Use at most 8 times per medicine.")
      .default([]),
    weekdays: z
      .array(z.number().int().min(0).max(6))
      .min(1, "Choose at least one weekday.")
      .max(7)
      .default(allWeekdays),
    durationDays: z.number().int().min(1).max(3650).nullable().default(null),
    startDate: nullableDate,
    endDate: nullableDate,
    instructions: text(300),
    asNeeded: z.boolean().default(false),
    sourceDocumentId: z.string().regex(objectIdPattern).nullable().default(null),
    sourceMedicineIndex: z.number().int().min(0).max(59).nullable().default(null),
  })
  .superRefine((medicine, ctx) => {
    if (!medicine.asNeeded && medicine.times.length === 0)
      ctx.addIssue({ code: "custom", path: ["times"], message: "Add at least one exact time." });
    if (new Set(medicine.times).size !== medicine.times.length)
      ctx.addIssue({ code: "custom", path: ["times"], message: "Each time can only be used once." });
    if (new Set(medicine.weekdays).size !== medicine.weekdays.length)
      ctx.addIssue({ code: "custom", path: ["weekdays"], message: "Each weekday can only be selected once." });
    if (medicine.startDate && medicine.endDate && medicine.endDate < medicine.startDate)
      ctx.addIssue({ code: "custom", path: ["endDate"], message: "End date must be on or after the start date." });
    if ((medicine.sourceDocumentId === null) !== (medicine.sourceMedicineIndex === null))
      ctx.addIssue({ code: "custom", path: ["sourceDocumentId"], message: "Invalid prescription reference." });
  });
export type MedicineInput = z.infer<typeof medicineInputSchema>;

export const planInputSchema = z
  .object({
    name: z.string().trim().min(1, "Plan name is required.").max(120),
    startDate: z.string().refine(isValidDate, "Use a valid start date."),
    endDate: nullableDate,
    timezone: z.string().refine(isValidTimezone, "Use a valid time zone.").default(defaultTimezone),
    instructions: text(500),
    medicines: z
      .array(medicineInputSchema)
      .min(1, "Add at least one medicine.")
      .max(20, "Use at most 20 medicines per plan."),
  })
  .superRefine((plan, ctx) => {
    if (plan.endDate && plan.endDate < plan.startDate)
      ctx.addIssue({ code: "custom", path: ["endDate"], message: "End date must be on or after the start date." });
    plan.medicines.forEach((medicine, index) => {
      if (medicine.startDate && medicine.startDate < plan.startDate)
        ctx.addIssue({ code: "custom", path: ["medicines", index, "startDate"], message: "Medicine dates must be within the plan dates." });
      if (plan.endDate && medicine.endDate && medicine.endDate > plan.endDate)
        ctx.addIssue({ code: "custom", path: ["medicines", index, "endDate"], message: "Medicine dates must be within the plan dates." });
    });
    const ids = plan.medicines.map((medicine) => medicine.id).filter(Boolean);
    if (new Set(ids).size !== ids.length)
      ctx.addIssue({ code: "custom", path: ["medicines"], message: "Invalid medicine reference." });
  });
export type PlanInput = z.infer<typeof planInputSchema>;

export const reminderPreferencesSchema = z.object({
  inApp: z.boolean(),
  webPush: z.boolean(),
  email: z.literal(false).default(false),
  leadMinutes: z.union([z.literal(0), z.literal(5), z.literal(10), z.literal(15)]),
  defaultSnoozeMinutes: z.union([z.literal(10), z.literal(30), z.literal(60)]),
  showMedicineNames: z.boolean(),
  timezone: z.string().refine(isValidTimezone, "Use a valid time zone."),
});
export type ReminderPreferences = z.infer<typeof reminderPreferencesSchema>;

export const defaultReminderPreferences: ReminderPreferences = {
  inApp: true,
  webPush: false,
  email: false,
  leadMinutes: 0,
  defaultSnoozeMinutes: 10,
  showMedicineNames: false,
  timezone: defaultTimezone,
};

const base64Url = /^[A-Za-z0-9_-]+={0,2}$/;
export const pushSubscriptionSchema = z.object({
  endpoint: z.string().url().max(2048).refine((value) => value.startsWith("https://"), "Invalid push endpoint."),
  keys: z.object({
    p256dh: z.string().min(80).max(120).regex(base64Url),
    auth: z.string().min(16).max(32).regex(base64Url),
  }),
  locale: z.enum(["en", "bn"]).default("en"),
});
export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>;

export interface StoredMedicine {
  id: string;
  name: string;
  strength: string;
  dosage: string;
  route: string;
  frequency: string;
  times: string[];
  weekdays: number[];
  durationDays: number | null;
  startDate: string | null;
  endDate: string | null;
  instructions: string;
  asNeeded: boolean;
  sourceDocumentId: string | null;
  sourceMedicineIndex: number | null;
  sourcePage: number | null;
  sourceText: string | null;
  verification: MedicineVerification;
}

export const timeSlots = ["MORNING", "AFTERNOON", "NIGHT"] as const;
export type TimeSlot = (typeof timeSlots)[number];

export function timeSlotOf(time: string): TimeSlot {
  const [hour, minute] = time.split(":").map(Number);
  const minutes = hour * 60 + minute;
  if (minutes >= 4 * 60 && minutes < 12 * 60) return "MORNING";
  if (minutes >= 12 * 60 && minutes < 17 * 60) return "AFTERNOON";
  return "NIGHT";
}

export const defaultSlotTimes: Record<TimeSlot, string> = {
  MORNING: "08:00",
  AFTERNOON: "14:00",
  NIGHT: "21:00",
};

export function isTimeInSlot(time: string, slot: TimeSlot) {
  return isValidTime(time) && timeSlotOf(time) === slot;
}

export function nextUpcomingDose<T extends DoseLike & { planId: string }>(
  events: T[],
  activePlanIds: Set<string>,
  now = new Date(),
): (T & { remindAt: Date; snoozed: boolean }) | null {
  let best: (T & { remindAt: Date; snoozed: boolean }) | null = null;
  for (const event of events) {
    if (event.status !== "PENDING" || event.prn || !activePlanIds.has(event.planId)) continue;
    const snoozed = !!event.snoozedUntil && new Date(event.snoozedUntil).getTime() > now.getTime();
    const remindAt = snoozed ? new Date(event.snoozedUntil!) : new Date(event.scheduledAt);
    if (remindAt.getTime() <= now.getTime()) continue;
    if (!best || remindAt.getTime() < best.remindAt.getTime())
      best = Object.assign(event, { remindAt, snoozed });
  }
  return best;
}

export interface SchedulablePlan {
  _id: unknown;
  patientId: string;
  status: PlanStatus;
  startDate: string;
  endDate: string | null;
  timezone: string;
  scheduleEffectiveFrom?: Date | string | null;
  medicines: StoredMedicine[];
}

export interface DoseOccurrence {
  planId: string;
  medicineId: string;
  scheduledDate: string;
  scheduledTime: string;
  scheduledAt: Date;
  timezone: string;
}

export function medicineWindow(plan: Pick<SchedulablePlan, "startDate" | "endDate">, medicine: StoredMedicine) {
  const start = medicine.startDate && medicine.startDate > plan.startDate ? medicine.startDate : plan.startDate;
  const ends = [plan.endDate, medicine.endDate];
  if (medicine.durationDays) ends.push(addDays(start, medicine.durationDays - 1));
  const end = ends.filter((value): value is string => !!value).sort()[0] ?? null;
  return { start, end };
}

export function occurrencesForDate(plan: SchedulablePlan, date: string): DoseOccurrence[] {
  if (plan.status !== "ACTIVE") return [];
  const effectiveFrom = plan.scheduleEffectiveFrom ? new Date(plan.scheduleEffectiveFrom) : null;
  const result: DoseOccurrence[] = [];
  for (const medicine of plan.medicines) {
    if (medicine.asNeeded) continue;
    const window = medicineWindow(plan, medicine);
    if (date < window.start || (window.end && date > window.end)) continue;
    if (!medicine.weekdays.includes(weekdayOf(date))) continue;
    for (const time of [...medicine.times].sort()) {
      const scheduledAt = zonedTimeToUtc(date, time, plan.timezone);
      if (effectiveFrom && scheduledAt < effectiveFrom) continue;
      result.push({
        planId: String(plan._id),
        medicineId: medicine.id,
        scheduledDate: date,
        scheduledTime: time,
        scheduledAt,
        timezone: plan.timezone,
      });
    }
  }
  return result;
}

export function occurrencesBetween(plan: SchedulablePlan, from: string, to: string) {
  const result: DoseOccurrence[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) result.push(...occurrencesForDate(plan, date));
  return result;
}

export function displayPlanStatus(
  plan: Pick<SchedulablePlan, "status" | "startDate" | "endDate">,
  today: string,
): PlanDisplayStatus {
  if (plan.status !== "ACTIVE") return plan.status;
  if (plan.startDate > today) return "SCHEDULED";
  if (plan.endDate && plan.endDate < today) return "ENDED";
  return "ACTIVE";
}

export function nextPlanStatus(current: PlanStatus, action: PlanAction): PlanStatus | null {
  if (action === "pause") return current === "ACTIVE" ? "PAUSED" : null;
  if (action === "resume") return current === "PAUSED" ? "ACTIVE" : null;
  if (action === "complete") return current === "ACTIVE" || current === "PAUSED" ? "COMPLETED" : null;
  return current === "ACTIVE" || current === "PAUSED" ? "CANCELLED" : null;
}

export function canRecordDose(from: StoredDoseStatus, to: StoredDoseStatus) {
  if (from === to) return true;
  if (from === "PENDING") return to === "TAKEN" || to === "SKIPPED";
  return true;
}

export interface DoseLike {
  status: StoredDoseStatus;
  scheduledAt: Date | string;
  snoozedUntil?: Date | string | null;
  snoozeCount?: number;
  prn?: boolean;
}

export function effectiveDoseStatus(dose: DoseLike, now = new Date()): DoseDisplayStatus {
  if (dose.status === "TAKEN" || dose.status === "SKIPPED") return dose.status;
  const at = new Date(dose.scheduledAt).getTime();
  if (dose.snoozedUntil && new Date(dose.snoozedUntil).getTime() > now.getTime()) return "SNOOZED";
  const deadline = Math.max(at, dose.snoozedUntil ? new Date(dose.snoozedUntil).getTime() : 0) + missedAfterMinutes * minute;
  if (now.getTime() > deadline) return "MISSED";
  if (at > now.getTime()) return "UPCOMING";
  return "DUE";
}

export function snoozeUntil(dose: DoseLike, minutes: number, now = new Date()) {
  if (!snoozeOptions.includes(minutes as (typeof snoozeOptions)[number]))
    return { error: "Choose a supported snooze duration." } as const;
  if (dose.status !== "PENDING") return { error: "Only unrecorded doses can be snoozed." } as const;
  if ((dose.snoozeCount ?? 0) >= maxSnoozes) return { error: "This dose has reached the snooze limit." } as const;
  const status = effectiveDoseStatus(dose, now);
  if (status === "MISSED") return { error: "This dose can no longer be snoozed." } as const;
  const base = Math.max(now.getTime(), new Date(dose.scheduledAt).getTime());
  return { until: new Date(base + minutes * minute) } as const;
}

export interface AdherenceSummary {
  scheduled: number;
  taken: number;
  skipped: number;
  missed: number;
  pending: number;
  recorded: number;
  rate: number | null;
}

export function summarizeAdherence(doses: DoseLike[], now = new Date()): AdherenceSummary {
  const summary = { scheduled: 0, taken: 0, skipped: 0, missed: 0, pending: 0 };
  for (const dose of doses) {
    if (dose.prn) continue;
    summary.scheduled += 1;
    const status = effectiveDoseStatus(dose, now);
    if (status === "TAKEN") summary.taken += 1;
    else if (status === "SKIPPED") summary.skipped += 1;
    else if (status === "MISSED") summary.missed += 1;
    else summary.pending += 1;
  }
  const denominator = summary.taken + summary.skipped + summary.missed;
  return {
    ...summary,
    recorded: summary.taken + summary.skipped,
    rate: denominator ? Math.round((summary.taken / denominator) * 100) : null,
  };
}

export interface PrescriptionDocumentLike {
  patientId?: unknown;
  status?: unknown;
  verification?: unknown;
  deletedAt?: unknown;
  documentSource?: unknown;
  confirmed?: { prescription?: { medicines?: unknown[] } | null } | null;
  issuedPrescription?: { status?: unknown; medicines?: unknown[] } | null;
}

export function isPrescriptionEligible(doc: PrescriptionDocumentLike | null | undefined, patientId: string) {
  return (
    !!doc &&
    doc.patientId === patientId &&
    doc.status === "COMPLETED" &&
    !doc.deletedAt &&
    eligiblePrescriptionVerification.some((state) => state === doc.verification) &&
    (doc.documentSource === "TELEMEDICINE_PRESCRIPTION"
      ? doc.issuedPrescription?.status === "ISSUED" &&
        Array.isArray(doc.issuedPrescription.medicines) &&
        doc.issuedPrescription.medicines.length > 0
      : Array.isArray(doc.confirmed?.prescription?.medicines) &&
        doc.confirmed.prescription.medicines.length > 0)
  );
}

export interface MedicationPlanView {
  id: string;
  name: string;
  status: PlanStatus;
  displayStatus: PlanDisplayStatus;
  startDate: string;
  endDate: string | null;
  timezone: string;
  instructions: string;
  sourceType: "MANUAL" | "PRESCRIPTION";
  sourceDocumentId: string | null;
  sourceVerification: string;
  medicines: StoredMedicine[];
  createdAt: string;
  updatedAt: string;
}

export interface DoseView {
  id: string;
  planId: string;
  planName: string;
  medicineId: string;
  name: string;
  strength: string;
  dosage: string;
  route: string;
  instructions: string;
  scheduledDate: string;
  scheduledTime: string;
  scheduledAt: string;
  timezone: string;
  status: StoredDoseStatus;
  displayStatus: DoseDisplayStatus;
  statusSource: string | null;
  recordedAt: string | null;
  takenAt: string | null;
  notes: string;
  snoozedUntil: string | null;
  snoozeCount: number;
  prn: boolean;
  verification: MedicineVerification;
}

export interface PrnMedicineView {
  planId: string;
  planName: string;
  medicineId: string;
  name: string;
  strength: string;
  dosage: string;
  instructions: string;
}

export interface MedicationOverview {
  today: string;
  timezone: string;
  activeMedications: number;
  activePlans: number;
  scheduledPlans: number;
  todayDoses: number;
  todayTaken: number;
  nextDose: {
    name: string;
    strength: string;
    scheduledAt: string;
    scheduledDate: string;
    scheduledTime: string;
    remindAt: string;
    snoozed: boolean;
  } | null;
}

export interface AdherenceDay {
  date: string;
  summary: AdherenceSummary;
}

export interface AdherenceView {
  from: string;
  to: string;
  days: number;
  summary: AdherenceSummary;
  daily: AdherenceDay[];
  byMedicine: { medicineId: string; planId: string; name: string; strength: string; summary: AdherenceSummary }[];
}

export interface PrescriptionMedicineView {
  index: number;
  name: string;
  strength: string | null;
  dosage: string | null;
  frequency: string | null;
  duration: string | null;
  page: number;
  sourceText: string;
  review: MedicineVerification;
  addedToPlanId: string | null;
}

export interface PrescriptionView {
  id: string;
  title: string;
  filename: string;
  reportDate: string | null;
  verification: string;
  prescriber: string | null;
  pageCount: number;
  medicines: PrescriptionMedicineView[];
}

export interface ReminderChannelState {
  inApp: boolean;
  webPush: boolean;
  email: boolean;
  workerOnline: boolean;
  workerLastSeenAt: string | null;
  workerLastReminderCheckAt: string | null;
  workerLastReminderErrorAt: string | null;
}

export interface ReminderSettingsView {
  preferences: ReminderPreferences;
  channels: ReminderChannelState;
  vapidPublicKey: string | null;
  subscriptions: { id: string; createdAt: string; userAgent: string; lastPushServiceAcceptedAt: string | null }[];
}

export const notificationKinds = ["DOSE_DUE", "DOSE_UPCOMING", "DOSE_SNOOZED", "TEST", "APPOINTMENT_UPDATE", "PRESCRIPTION_ISSUED"] as const;
export type NotificationKind = (typeof notificationKinds)[number];

export interface ReminderNotificationView {
  id: string;
  kind: NotificationKind;
  doseEventId: string | null;
  title: string;
  body: string;
  medicineLabel: string | null;
  scheduledAt: string | null;
  scheduledDate: string | null;
  createdAt: string;
  readAt: string | null;
  url: string;
  doseStatus: string | null;
  snoozable: boolean;
  channels: { channel: string; status: string }[];
}

export interface NotificationFeed {
  notifications: ReminderNotificationView[];
  unreadCount: number;
}

export function notificationUrl(scheduledDate: string | null, doseEventId: string | null) {
  const params = new URLSearchParams({ tab: "today" });
  if (scheduledDate) params.set("date", scheduledDate);
  if (doseEventId) params.set("dose", doseEventId);
  return `/patient/medications?${params.toString()}`;
}
