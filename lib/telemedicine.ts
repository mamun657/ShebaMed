import { createHash, randomUUID } from "node:crypto";
import { ObjectId, type Db, type Document } from "mongodb";
import {
  AccessToken,
  RoomServiceClient,
  TrackSource,
  WebhookReceiver,
  type WebhookEvent,
} from "livekit-server-sdk";
import { z } from "zod";
import { connection } from "./db";
import { AppError, audit, oid } from "./security";
import { isVerifiedDoctor, requireVerifiedDoctor } from "./doctor-verification";
import {
  addDays,
  isValidDate,
  isValidTime,
  todayIn,
  weekdayOf,
  zonedParts,
  zonedTimeToUtc,
} from "./medadhere";

export const telemedicineTimezone = "Asia/Dhaka";
export const slotLeadMinutes = 15;
export const joinEarlyMinutes = 10;
export const joinLateMinutes = 30;
export const bookingHorizonDays = 30;
export const tokenTtlSeconds = 60;
export const roomTerminationRetryDelaysMs = [5000, 15000, 60000, 300000] as const;

export const appointmentStatuses = [
  "REQUESTED",
  "CONFIRMED",
  "IN_PROGRESS",
  "COMPLETED",
  "CANCELLED",
  "REJECTED",
] as const;
export type AppointmentStatus = (typeof appointmentStatuses)[number];
// Statuses that hold the doctor/patient slot atomically via unique indexes.
export const activeAppointmentStatuses = [
  "REQUESTED",
  "CONFIRMED",
  "IN_PROGRESS",
  "COMPLETED",
] as const;
export type AppointmentActor = "PATIENT" | "DOCTOR" | "SYSTEM";

export function canTransition(
  from: AppointmentStatus,
  to: AppointmentStatus,
  actor: AppointmentActor,
) {
  switch (from) {
    case "REQUESTED":
      if (to === "CONFIRMED" || to === "REJECTED") return actor === "DOCTOR";
      return to === "CANCELLED" && actor !== "SYSTEM";
    case "CONFIRMED":
      if (to === "IN_PROGRESS") return actor === "SYSTEM";
      if (to === "CANCELLED") return actor !== "SYSTEM";
      return to === "CONFIRMED" && actor === "DOCTOR"; // reschedule
    case "IN_PROGRESS":
      return to === "COMPLETED" && actor === "DOCTOR";
    default:
      return false;
  }
}

export function assertTransition(
  from: AppointmentStatus,
  to: AppointmentStatus,
  actor: AppointmentActor,
) {
  if (!canTransition(from, to, actor))
    throw new AppError(409, "This appointment can no longer be updated.");
}

export function isExpiredAppointment(appointment: Document, now = new Date()) {
  return (
    ["REQUESTED", "CONFIRMED"].includes(appointment.status) &&
    new Date(appointment.endAt).getTime() + joinLateMinutes * 60000 <
      now.getTime()
  );
}

export function inJoinWindow(appointment: Document, now = new Date()) {
  const time = now.getTime();
  return (
    time >=
      new Date(appointment.startAt).getTime() - joinEarlyMinutes * 60000 &&
    time <= new Date(appointment.endAt).getTime() + joinLateMinutes * 60000
  );
}

export function canJoin(appointment: Document, now = new Date(), configured = false) {
  return (
    configured &&
    ["CONFIRMED", "IN_PROGRESS"].includes(appointment.status) &&
    !isExpiredAppointment(appointment, now) &&
    inJoinWindow(appointment, now)
  );
}

function addMinutesToTime(time: string, minutes: number) {
  const total =
    Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)) + minutes;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(
    total % 60,
  ).padStart(2, "0")}`;
}

export const availabilitySchema = z.object({
  weekly: z
    .array(
      z
        .object({
          weekday: z.number().int().min(0).max(6),
          start: z.string().refine(isValidTime, "Use a valid time (HH:MM)."),
          end: z.string().refine(isValidTime, "Use a valid time (HH:MM)."),
        })
        .refine((window) => window.end > window.start, {
          message: "End must be after start.",
        }),
    )
    .max(21),
  slotMinutes: z.union([z.literal(15), z.literal(20), z.literal(30)]),
  feeBdt: z.number().int().min(0).max(100000),
});
export type AvailabilityInput = z.infer<typeof availabilitySchema>;

export function generateSlots(
  date: string,
  availability: Pick<AvailabilityInput, "weekly" | "slotMinutes">,
) {
  const weekday = weekdayOf(date);
  const slots: Date[] = [];
  for (const window of availability.weekly.filter(
    (entry) => entry.weekday === weekday,
  ))
    for (
      let time = window.start;
      addMinutesToTime(time, availability.slotMinutes) <= window.end;
      time = addMinutesToTime(time, availability.slotMinutes)
    )
      slots.push(zonedTimeToUtc(date, time, telemedicineTimezone));
  return slots;
}

export function freeSlots(
  slots: Date[],
  taken: (Date | string)[],
  now = new Date(),
) {
  const takenSet = new Set(taken.map((slot) => new Date(slot).toISOString()));
  const earliest = now.getTime() + slotLeadMinutes * 60000;
  return slots.filter(
    (slot) => slot.getTime() >= earliest && !takenSet.has(slot.toISOString()),
  );
}

export function telemedicineConfig(
  env: Record<string, string | undefined> = process.env,
) {
  const url = env.LIVEKIT_URL?.trim() ?? "";
  const apiKey = env.LIVEKIT_API_KEY?.trim() ?? "";
  const apiSecret = env.LIVEKIT_API_SECRET?.trim() ?? "";
  const appUrl = env.NEXT_PUBLIC_APP_URL?.trim() ?? "";
  let validWebSocketUrl = false;
  let secureWebSocketUrl = false;
  let localWebSocketUrl = false;
  try {
    const parsedUrl = new URL(url);
    validWebSocketUrl =
      ["ws:", "wss:"].includes(parsedUrl.protocol) &&
      !!parsedUrl.hostname &&
      !parsedUrl.username &&
      !parsedUrl.password &&
      !parsedUrl.search &&
      !parsedUrl.hash &&
      (parsedUrl.pathname === "/" || parsedUrl.pathname === "");
    secureWebSocketUrl =
      validWebSocketUrl && parsedUrl.protocol === "wss:";
    localWebSocketUrl =
      validWebSocketUrl &&
      parsedUrl.protocol === "ws:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(parsedUrl.hostname);
  } catch {
    validWebSocketUrl = false;
  }
  let validAppUrl = false;
  let localAppUrl = false;
  try {
    const parsedAppUrl = new URL(appUrl);
    localAppUrl = ["localhost", "127.0.0.1", "[::1]"].includes(
      parsedAppUrl.hostname,
    );
    validAppUrl =
      !!parsedAppUrl.hostname &&
      !parsedAppUrl.username &&
      !parsedAppUrl.password &&
      !parsedAppUrl.search &&
      !parsedAppUrl.hash &&
      (parsedAppUrl.pathname === "/" || parsedAppUrl.pathname === "") &&
      (env.NODE_ENV !== "production" ||
        parsedAppUrl.protocol === "https:" ||
        localAppUrl);
  } catch {
    validAppUrl = false;
  }
  const secureProductionUrl =
    env.NODE_ENV !== "production" ||
    secureWebSocketUrl ||
    (localWebSocketUrl && localAppUrl);
  const appUrlReady = env.NODE_ENV !== "production" || validAppUrl;
  const validCredential = (value: string) => !!value && !/\s/.test(value);
  const enabled =
    env.TELEMEDICINE_ENABLED === "true" &&
    !!url &&
    validCredential(apiKey) &&
    validCredential(apiSecret) &&
    validWebSocketUrl &&
    secureProductionUrl &&
    appUrlReady;
  return {
    enabled,
    url,
    apiKey,
    apiSecret,
    webhookSecret: env.LIVEKIT_WEBHOOK_SECRET || apiSecret,
    checks: {
      featureFlag: env.TELEMEDICINE_ENABLED === "true",
      urlConfigured: !!url,
      urlValid: validWebSocketUrl,
      secureProductionUrl,
      appUrlConfigured: !!appUrl,
      appUrlValid: validAppUrl,
      appUrlReady,
      apiKeyConfigured: !!apiKey,
      apiKeyValid: validCredential(apiKey),
      apiSecretConfigured: !!apiSecret,
      apiSecretValid: validCredential(apiSecret),
    },
  };
}

export interface TelemedicineDiagnostics {
  enabled: boolean;
  provider: "not_checked" | "available" | "unavailable";
  blockers: string[];
  checkedAt: string;
}

type LiveKitProbe = { key: string; available: boolean; expiresAt: number };
let liveKitProbe: LiveKitProbe | null = null;
let liveKitProbeInFlight: { key: string; promise: Promise<boolean> } | null = null;
const liveKitProbeCacheMs = 30_000;

export async function telemedicineDiagnostics(
  env: Record<string, string | undefined> = process.env,
  now = new Date(),
): Promise<TelemedicineDiagnostics> {
  const config = telemedicineConfig(env);
  const blockers: string[] = [];
  const probeKey = createHash("sha256")
    .update(JSON.stringify([config.url, config.apiKey, config.apiSecret]))
    .digest("hex");
  if (!config.checks.featureFlag) blockers.push("TELEMEDICINE_ENABLED");
  if (!config.checks.urlConfigured) blockers.push("LIVEKIT_URL");
  else if (!config.checks.urlValid || !config.checks.secureProductionUrl)
    blockers.push("LIVEKIT_URL must be a valid WebSocket URL and use wss:// in production");
  if (!config.checks.apiKeyConfigured || !config.checks.apiKeyValid)
    blockers.push("LIVEKIT_API_KEY");
  if (!config.checks.apiSecretConfigured || !config.checks.apiSecretValid)
    blockers.push("LIVEKIT_API_SECRET");
  if (!config.checks.appUrlReady)
    blockers.push("NEXT_PUBLIC_APP_URL must be the production HTTPS origin");

  if (blockers.length)
    return { enabled: false, provider: "not_checked", blockers, checkedAt: now.toISOString() };

  let available: boolean;
  if (
    liveKitProbe?.key === probeKey &&
    liveKitProbe.expiresAt > now.getTime()
  ) {
    available = liveKitProbe.available;
  } else {
    if (liveKitProbeInFlight?.key !== probeKey) {
      const request = (async () => {
        try {
          const client = new RoomServiceClient(
            livekitHttpUrl(config.url),
            config.apiKey,
            config.apiSecret,
            { requestTimeout: 5 },
          );
          await client.listRooms(["shebamed-configuration-probe"]);
          liveKitProbe = {
            key: probeKey,
            available: true,
            expiresAt: Date.now() + liveKitProbeCacheMs,
          };
          return true;
        } catch {
          liveKitProbe = {
            key: probeKey,
            available: false,
            expiresAt: Date.now() + liveKitProbeCacheMs,
          };
          return false;
        }
      })();
      const promise = request.finally(() => {
        if (liveKitProbeInFlight?.promise === promise)
          liveKitProbeInFlight = null;
      });
      liveKitProbeInFlight = { key: probeKey, promise };
    }
    available = await liveKitProbeInFlight.promise;
  }
  if (!available)
    blockers.push("LiveKit API connection or credentials could not be verified");
  return {
    enabled: config.enabled && available,
    provider: available ? "available" : "unavailable",
    blockers,
    checkedAt: now.toISOString(),
  };
}

export function requireTelemedicine(
  env: Record<string, string | undefined> = process.env,
) {
  const config = telemedicineConfig(env);
  if (!config.enabled)
    throw new AppError(503, "Video consultations are not available yet.");
  return config;
}

export function livekitHttpUrl(url: string) {
  const parsed = new URL(url);
  if (parsed.protocol === "wss:") parsed.protocol = "https:";
  else if (parsed.protocol === "ws:") parsed.protocol = "http:";
  return parsed.toString().replace(/\/$/, "");
}

export function roomNameFor(appointmentId: string) {
  return `shebamed-appt-${appointmentId}`;
}

import {
  telemedicineConsentText,
  telemedicineConsentVersion,
} from "./telemedicine-consent";
export { telemedicineConsentText, telemedicineConsentVersion };
export const telemedicineConsentHash = createHash("sha256")
  .update(telemedicineConsentText)
  .digest("hex");

export const bookingSchema = z.object({
  doctorId: z.string(),
  startAt: z.iso.datetime({ offset: true }),
  reason: z.string().trim().min(5).max(1000),
  consentAccepted: z.literal(true),
  consentVersion: z.string(),
  idempotencyKey: z.uuid(),
});

export function buildConsultationToken(
  config: { apiKey: string; apiSecret: string },
  participant: { identity: string; name: string; role: string; room: string },
) {
  const token = new AccessToken(config.apiKey, config.apiSecret, {
    identity: participant.identity,
    name: participant.name,
    ttl: `${tokenTtlSeconds}s`,
    metadata: JSON.stringify({ role: participant.role }),
  });
  token.addGrant({
    roomJoin: true,
    room: participant.room,
    roomCreate: false,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
    canPublishSources: [TrackSource.CAMERA, TrackSource.MICROPHONE],
    canUpdateOwnMetadata: false,
  });
  return token;
}

export type AppointmentRoomAdmin = {
  createRoom(options: {
    name: string;
    emptyTimeout: number;
    maxParticipants: number;
  }): Promise<unknown>;
  deleteRoom(room: string): Promise<void>;
};

function roomAdminFor(config: { url: string; apiKey: string; apiSecret: string }): AppointmentRoomAdmin {
  const client = new RoomServiceClient(
    livekitHttpUrl(config.url),
    config.apiKey,
    config.apiSecret,
  );
  return {
    createRoom: async (options) => {
      await client.createRoom(options);
    },
    deleteRoom: (room) => client.deleteRoom(room),
  };
}

function roomAdminIfConfigured(roomAdmin?: AppointmentRoomAdmin) {
  if (roomAdmin) return roomAdmin;
  const config = telemedicineConfig();
  return config.url && config.apiKey && config.apiSecret
    ? roomAdminFor(config)
    : null;
}

function roomAccessFilter(
  appointmentId: ObjectId,
  userId: string,
  role: string,
  now: Date,
) {
  return {
    _id: appointmentId,
    ...(role === "PATIENT" ? { patientId: userId } : { doctorId: userId }),
    status: { $in: ["CONFIRMED", "IN_PROGRESS"] },
    startAt: { $lte: new Date(now.getTime() + joinEarlyMinutes * 60000) },
    endAt: { $gte: new Date(now.getTime() - joinLateMinutes * 60000) },
  };
}

async function authorizeRoomToken(
  d: Db,
  appointmentId: ObjectId,
  userId: string,
  role: "PATIENT" | "DOCTOR",
  now: Date,
  config: { apiKey: string; apiSecret: string },
) {
  const session = connection().startSession();
  const authorization: {
    value: {
      appointment: Document;
      user: Document;
      token: string;
    } | null;
  } = {
    value: null,
  };
  try {
    await session.withTransaction(async () => {
      authorization.value = null;
      const accessFilter = roomAccessFilter(
        appointmentId,
        userId,
        role,
        now,
      );
      const appointment = await d
        .collection("appointments")
        .findOne(accessFilter, { session });
      if (!appointment) return;

      const actorUser = await d.collection("users").findOneAndUpdate(
        {
          _id: oid(userId),
          role,
          status: "ACTIVE",
          ...(role === "DOCTOR" ? { professionalStatus: "APPROVED" } : {}),
        },
        {
          $set: { telemedicineTokenAuthorizedAt: now },
          $inc: { telemedicineTokenAuthorizationVersion: 1 },
        },
        { session, returnDocument: "after" },
      );
      if (!actorUser) return;

      const doctorUser =
        role === "DOCTOR"
          ? actorUser
          : await d.collection("users").findOneAndUpdate(
              { _id: oid(appointment.doctorId), role: "DOCTOR" },
              {
                $set: { telemedicineTokenAuthorizedAt: now },
                $inc: { telemedicineTokenAuthorizationVersion: 1 },
              },
              { session, returnDocument: "after" },
            );
      const doctorProfile = await d
        .collection("doctor_profiles")
        .findOneAndUpdate(
          { userId: appointment.doctorId },
          {
            $set: { telemedicineTokenAuthorizedAt: now },
            $inc: { telemedicineTokenAuthorizationVersion: 1 },
          },
          { session, returnDocument: "after" },
        );
      if (!isVerifiedDoctor(doctorUser, doctorProfile)) return;

      if (role === "PATIENT") {
        const consent = await d
          .collection("telemedicine_consents")
          .findOneAndUpdate(
            { patientId: userId, appointmentId: String(appointmentId) },
            {
              $set: { lastRoomTokenAuthorizedAt: now },
              $inc: { roomTokenAuthorizationVersion: 1 },
            },
            { session, returnDocument: "after" },
          );
        if (!consent) return;
      }

      let authorizedAppointment: Document | null = null;
      if (role === "DOCTOR" && appointment.status === "CONFIRMED")
        authorizedAppointment = await d
          .collection("appointments")
          .findOneAndUpdate(
            { ...accessFilter, status: "CONFIRMED" },
            {
              $set: {
                status: "IN_PROGRESS",
                updatedAt: now,
                roomTokenAuthorizedAt: now,
              },
              $inc: { roomTokenAuthorizationVersion: 1 },
              $push: {
                history: {
                  from: "CONFIRMED",
                  to: "IN_PROGRESS",
                  at: now,
                  by: "SYSTEM",
                },
              },
            } as Document,
            { session, returnDocument: "after" },
          );
      if (!authorizedAppointment)
        authorizedAppointment = await d
          .collection("appointments")
          .findOneAndUpdate(
            accessFilter,
            {
              $set: { roomTokenAuthorizedAt: now },
              $inc: { roomTokenAuthorizationVersion: 1 },
            },
            { session, returnDocument: "after" },
          );
      if (!authorizedAppointment) return;

      const token = await buildConsultationToken(config, {
        identity: `${role.toLowerCase()}-${userId}`,
        name: actorUser.name,
        role,
        room: roomNameFor(String(appointmentId)),
      }).toJwt();
      authorization.value = {
        appointment: authorizedAppointment,
        user: actorUser,
        token,
      };
    });
    return authorization.value;
  } finally {
    await session.endSession();
  }
}

export async function doctorAvailability(d: Db, doctorId: string) {
  return d.collection("doctor_availability").findOne({ doctorId });
}

export async function saveAvailability(
  d: Db,
  doctorId: string,
  input: unknown,
) {
  const body = availabilitySchema.parse(input);
  await requireVerifiedDoctor(d, doctorId);
  await d.collection("doctor_availability").updateOne(
    { doctorId },
    {
      $set: {
        doctorId,
        weekly: body.weekly,
        slotMinutes: body.slotMinutes,
        feeBdt: body.feeBdt,
        timezone: telemedicineTimezone,
        updatedAt: new Date(),
      },
    },
    { upsert: true },
  );
  return doctorAvailability(d, doctorId);
}

async function takenSlots(d: Db, doctorId: string, slots: Date[]) {
  if (!slots.length) return [];
  const rows = await d
    .collection("appointments")
    .find({
      doctorId,
      status: { $in: [...activeAppointmentStatuses] },
      startAt: { $in: slots },
    })
    .project({ startAt: 1 })
    .toArray();
  return rows.map((row) => new Date(row.startAt));
}

export async function freeSlotsFor(
  d: Db,
  doctorId: string,
  date: string,
  availability: Document | null,
  now = new Date(),
) {
  if (!availability) return [];
  const slots = generateSlots(date, availability as never);
  return freeSlots(slots, await takenSlots(d, doctorId, slots), now);
}

export async function slotsForDate(
  d: Db,
  doctorId: string,
  date: string,
  now = new Date(),
) {
  if (!isValidDate(date)) throw new AppError(400, "Use a valid date.");
  const today = todayIn(telemedicineTimezone, now);
  if (date < today || date > addDays(today, bookingHorizonDays))
    throw new AppError(400, "Choose a date within the next 30 days.");
  await requireVerifiedDoctor(d, doctorId);
  const availability = await doctorAvailability(d, doctorId);
  const slots = await freeSlotsFor(d, doctorId, date, availability, now);
  return {
    date,
    feeBdt: availability?.feeBdt ?? null,
    slotMinutes: availability?.slotMinutes ?? null,
    slots: slots.map((slot) => slot.toISOString()),
  };
}

function patientAge(dateOfBirth: unknown, now: Date) {
  if (typeof dateOfBirth !== "string" || !isValidDate(dateOfBirth))
    return null;
  const born = new Date(`${dateOfBirth}T00:00:00Z`);
  let age = now.getUTCFullYear() - born.getUTCFullYear();
  const before =
    now.getUTCMonth() < born.getUTCMonth() ||
    (now.getUTCMonth() === born.getUTCMonth() &&
      now.getUTCDate() < born.getUTCDate());
  if (before) age -= 1;
  return age >= 0 && age <= 130 ? age : null;
}

export async function bookAppointment(
  d: Db,
  patient: Document,
  input: unknown,
  now = new Date(),
) {
  const body = bookingSchema.parse(input);
  if (body.consentVersion !== telemedicineConsentVersion)
    throw new AppError(400, "Please review the telemedicine consent again.");
  const patientId = String(patient._id);
  const startAt = new Date(body.startAt);
  // Idempotent retry: return the existing appointment before any slot checks.
  const existing = await d
    .collection("appointments")
    .findOne({ patientId, idempotencyKey: body.idempotencyKey });
  if (existing) return { appointment: existing, created: false };
  const doctor = await requireVerifiedDoctor(d, body.doctorId);
  const doctorId = String(doctor!._id);
  const availability = await doctorAvailability(d, doctorId);
  const date = zonedParts(startAt, telemedicineTimezone).date;
  const slots = availability
    ? generateSlots(date, availability as never)
    : [];
  if (!slots.some((slot) => slot.getTime() === startAt.getTime()))
    throw new AppError(400, "Choose one of the available time slots.");
  const free = await freeSlotsFor(d, doctorId, date, availability, now);
  if (!free.some((slot) => slot.getTime() === startAt.getTime()))
    throw new AppError(409, "This time slot is no longer available.");
  const profile = await d
    .collection("doctor_profiles")
    .findOne({ userId: doctorId });
  const patientProfile = await d
    .collection("patient_profiles")
    .findOne({ userId: patientId });
  const appointmentId = new ObjectId();
  const consentId = new ObjectId();
  const startIso = startAt.toISOString();
  const appointment = {
    _id: appointmentId,
    patientId,
    doctorId,
    startAt,
    endAt: new Date(startAt.getTime() + availability!.slotMinutes * 60000),
    status: "REQUESTED",
    reason: body.reason,
    mode: "VIDEO",
    feeBdt: availability!.feeBdt,
    doctorSnapshot: {
      name: doctor!.name,
      specialization: profile?.specialization ?? null,
      workplace: profile?.workplace ?? null,
      bmdcRegistrationNumber:
        profile?.bmdcVerification?.registrationNumber ?? null,
    },
    patientSnapshot: {
      name: patient.name,
      age: patientAge(patientProfile?.dateOfBirth, now),
    },
    consentId: String(consentId),
    idempotencyKey: body.idempotencyKey,
    activeDoctorSlot: `${doctorId}|${startIso}`,
    activePatientSlot: `${patientId}|${startIso}`,
    history: [{ from: null, to: "REQUESTED", at: now, by: patientId }],
    createdAt: now,
    updatedAt: now,
  };
  const session = connection().startSession();
  try {
    await session.withTransaction(async () => {
      await d.collection("appointments").insertOne(appointment, { session });
      await d.collection("telemedicine_consents").insertOne(
        {
          _id: consentId,
          patientId,
          appointmentId: String(appointmentId),
          version: telemedicineConsentVersion,
          textHash: telemedicineConsentHash,
          acceptedAt: now,
        },
        { session },
      );
      await d.collection("audit_events").insertOne(
        {
          actorId: patientId,
          action: "APPOINTMENT_BOOKED",
          targetId: String(appointmentId),
          createdAt: now,
        },
        { session },
      );
    });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      const duplicate = await d
        .collection("appointments")
        .findOne({ patientId, idempotencyKey: body.idempotencyKey });
      if (duplicate) return { appointment: duplicate, created: false };
      throw new AppError(409, "This time slot is no longer available.");
    }
    throw error;
  } finally {
    await session.endSession();
  }
  return { appointment, created: true };
}

export function appointmentView(
  appointment: Document,
  now = new Date(),
  configured = telemedicineConfig().enabled,
) {
  const publicAppointment = { ...appointment };
  for (const field of [
    "roomTerminationStatus",
    "roomTerminationAttemptedAt",
    "roomTerminationAttempts",
    "roomTerminationNextAttemptAt",
    "roomTerminationLeaseId",
    "roomTerminationLeaseUntil",
    "roomTerminationLastError",
    "roomTerminatedAt",
    "roomTokenAuthorizedAt",
    "roomTokenAuthorizationVersion",
  ])
    delete publicAppointment[field];
  return {
    ...publicAppointment,
    id: String(appointment._id),
    expired: isExpiredAppointment(appointment, now),
    canJoin: canJoin(appointment, now, configured),
  };
}

export async function listAppointments(
  d: Db,
  user: Document,
  now = new Date(),
  configured = telemedicineConfig().enabled,
  options: { limit?: number; descending?: boolean } = {},
): Promise<Array<ReturnType<typeof appointmentView> & Document>> {
  const uid = String(user._id);
  const filter =
    user.role === "PATIENT"
      ? { patientId: uid }
      : user.role === "DOCTOR"
        ? { doctorId: uid }
        : null;
  if (!filter) throw new AppError(403, "Patient or doctor account required");
  const cursor = d
    .collection("appointments")
    .find(filter)
    .sort({ startAt: options.descending ? -1 : 1 });
  if (options.limit !== undefined)
    cursor.limit(Math.min(50, Math.max(1, Math.trunc(options.limit))));
  const appointments = await cursor.toArray();
  return appointments.map((appointment) =>
    appointmentView(appointment, now, configured),
  );
}

const appointmentNotifications: Record<string, [string, string]> = {
  CONFIRMED: ["Appointment confirmed", "Your video consultation was confirmed."],
  REJECTED: ["Appointment declined", "The doctor declined this appointment."],
  RESCHEDULED: [
    "Appointment rescheduled",
    "The doctor moved your consultation to a new time.",
  ],
  CANCELLED: ["Appointment cancelled", "The doctor cancelled this appointment."],
  COMPLETED: ["Consultation completed", "Your consultation has ended."],
};

async function notifyAppointment(
  d: Db,
  appointment: Document,
  label: keyof typeof appointmentNotifications | "RESCHEDULED",
  now: Date,
) {
  const [title, body] = appointmentNotifications[label];
  try {
    await d.collection("medication_notifications").insertOne({
      key: `appt:${appointment._id}:${label}:${appointment.history.length + 1}`,
      kind: "APPOINTMENT_UPDATE",
      patientId: appointment.patientId,
      doseEventId: null,
      title,
      body,
      url: "/patient/consult",
      createdAt: now,
      readAt: null,
      clearedAt: null,
      channels: [],
    });
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
  }
}

async function endVideoRoom(
  appointmentId: string,
  roomAdmin?: AppointmentRoomAdmin,
) {
  const admin = roomAdminIfConfigured(roomAdmin);
  if (!admin) return false;
  try {
    await admin.deleteRoom(roomNameFor(appointmentId));
  } catch (error) {
    const details =
      error && typeof error === "object"
        ? (error as { code?: unknown; status?: unknown; message?: unknown })
        : {};
    const message =
      typeof details.message === "string" ? details.message : String(error);
    if (
      details.status !== 404 &&
      details.code !== "not_found" &&
      !/not found|not_found|404/i.test(message)
    ) {
      console.error("[telemedicine] LiveKit room termination failed", error);
      throw new AppError(
        503,
        "The appointment ended, but the video room could not be disconnected.",
      );
    }
  }
  return true;
}

const terminalAppointmentStatuses = ["CANCELLED", "REJECTED", "COMPLETED"];
const roomTerminationLeaseMs = 30_000;

async function terminateAppointmentRoom(
  d: Db,
  appointmentId: string,
  now: Date,
  roomAdmin?: AppointmentRoomAdmin,
  endedBy?: string,
) {
  const admin = roomAdminIfConfigured(roomAdmin);
  if (!admin) {
    await d.collection("appointments").updateOne(
      { _id: oid(appointmentId), status: { $in: terminalAppointmentStatuses } },
      {
        $set: {
          roomTerminationStatus: "NOT_CONFIGURED",
          roomTerminationAttemptedAt: now,
        },
        $unset: {
          roomTerminationNextAttemptAt: "",
          roomTerminationLeaseId: "",
          roomTerminationLeaseUntil: "",
        },
      },
    );
    return "NOT_CONFIGURED" as const;
  }

  const leaseId = randomUUID();
  const leaseUntil = new Date(now.getTime() + roomTerminationLeaseMs);
  const appointment = await d.collection("appointments").findOneAndUpdate(
    {
      _id: oid(appointmentId),
      status: { $in: terminalAppointmentStatuses },
      roomTerminationStatus: { $in: ["PENDING", "FAILED", "RETRYING"] },
      $and: [
        {
          $or: [
            { roomTerminationNextAttemptAt: { $exists: false } },
            { roomTerminationNextAttemptAt: { $lte: now } },
          ],
        },
        {
          $or: [
            { roomTerminationLeaseUntil: { $exists: false } },
            { roomTerminationLeaseUntil: { $lte: now } },
          ],
        },
      ],
    },
    {
      $set: {
        roomTerminationStatus: "RETRYING",
        roomTerminationAttemptedAt: now,
        roomTerminationLeaseId: leaseId,
        roomTerminationLeaseUntil: leaseUntil,
      },
      $inc: { roomTerminationAttempts: 1 },
    },
    { returnDocument: "after" },
  );

  if (!appointment) {
    const current = await d
      .collection("appointments")
      .findOne({ _id: oid(appointmentId) });
    return current?.roomTerminationStatus === "TERMINATED"
      ? ("TERMINATED" as const)
      : current?.roomTerminationStatus === "NOT_CONFIGURED"
        ? ("NOT_CONFIGURED" as const)
        : ("PENDING" as const);
  }

  const attempts = Number(appointment.roomTerminationAttempts ?? 1);
  try {
    await admin.deleteRoom(roomNameFor(appointmentId));
  } catch (error) {
    const details =
      error && typeof error === "object"
        ? (error as { code?: unknown; status?: unknown; message?: unknown })
        : {};
    const message =
      typeof details.message === "string" ? details.message : String(error);
    const roomAlreadyGone =
      details.status === 404 ||
      details.code === "not_found" ||
      /not found|not_found|404/i.test(message);
    if (!roomAlreadyGone) {
      const delay =
        roomTerminationRetryDelaysMs[
          Math.min(attempts - 1, roomTerminationRetryDelaysMs.length - 1)
        ];
      const nextAttemptAt = new Date(now.getTime() + delay);
      await d.collection("appointments").updateOne(
        {
          _id: appointment._id,
          status: { $in: terminalAppointmentStatuses },
          roomTerminationStatus: "RETRYING",
          roomTerminationLeaseId: leaseId,
        },
        {
          $set: {
            roomTerminationStatus: "FAILED",
            roomTerminationNextAttemptAt: nextAttemptAt,
            roomTerminationLastError: "LiveKit room deletion failed",
          },
          $unset: {
            roomTerminationLeaseId: "",
            roomTerminationLeaseUntil: "",
          },
        },
      );
      await d.collection("consultation_sessions").updateOne(
        { appointmentId },
        {
          $set: {
            roomTerminationStatus: "FAILED",
            roomTerminationAttempts: attempts,
            roomTerminationNextAttemptAt: nextAttemptAt,
          },
          $setOnInsert: {
            appointmentId,
            roomName: roomNameFor(appointmentId),
            createdAt: now,
            events: [],
          },
        },
        { upsert: true },
      );
      console.error(
        `[telemedicine] LiveKit room termination failed; retry scheduled for appointment ${appointmentId} (attempt ${attempts})`,
      );
      return "FAILED" as const;
    }
  }

  const result = await d.collection("appointments").updateOne(
    {
      _id: appointment._id,
      status: { $in: terminalAppointmentStatuses },
      roomTerminationStatus: "RETRYING",
      roomTerminationLeaseId: leaseId,
    },
    {
      $set: {
        roomTerminationStatus: "TERMINATED",
        roomTerminationAttemptedAt: now,
        roomTerminatedAt: now,
      },
      $unset: {
        roomTerminationNextAttemptAt: "",
        roomTerminationLeaseId: "",
        roomTerminationLeaseUntil: "",
        roomTerminationLastError: "",
      },
    },
  );
  if (!result.matchedCount) {
    const current = await d
      .collection("appointments")
      .findOne({ _id: appointment._id });
    return current?.roomTerminationStatus === "TERMINATED"
      ? ("TERMINATED" as const)
      : ("PENDING" as const);
  }
  await d.collection("consultation_sessions").updateOne(
    { appointmentId },
    {
      $set: {
        roomTerminationStatus: "TERMINATED",
        endedAt: now,
        ...(endedBy ? { endedBy } : {}),
      },
      $unset: {
        roomTerminationNextAttemptAt: "",
      },
      $setOnInsert: {
        appointmentId,
        roomName: roomNameFor(appointmentId),
        createdAt: now,
        events: [],
      },
    },
    { upsert: true },
  );
  return "TERMINATED" as const;
}

export async function retryPendingRoomTerminations(
  d: Db,
  now = new Date(),
  roomAdmin?: AppointmentRoomAdmin,
) {
  const admin = roomAdminIfConfigured(roomAdmin);
  if (!admin) return { attempted: 0, terminated: 0, failed: 0 };
  const pending = await d
    .collection("appointments")
    .find({
      status: { $in: terminalAppointmentStatuses },
      roomTerminationStatus: { $in: ["PENDING", "FAILED", "RETRYING"] },
      $and: [
        {
          $or: [
            { roomTerminationNextAttemptAt: { $exists: false } },
            { roomTerminationNextAttemptAt: { $lte: now } },
          ],
        },
        {
          $or: [
            { roomTerminationLeaseUntil: { $exists: false } },
            { roomTerminationLeaseUntil: { $lte: now } },
          ],
        },
      ],
    })
    .sort({ roomTerminationNextAttemptAt: 1 })
    .limit(25)
    .project({ _id: 1 })
    .toArray();
  let terminated = 0;
  let failed = 0;
  for (const appointment of pending) {
    const result = await terminateAppointmentRoom(
      d,
      String(appointment._id),
      now,
      admin,
      "SYSTEM",
    );
    if (result === "TERMINATED") terminated += 1;
    if (result === "FAILED") failed += 1;
  }
  return { attempted: pending.length, terminated, failed };
}

export const rescheduleSchema = z.object({
  startAt: z.iso.datetime({ offset: true }),
  note: z.string().max(300).optional(),
});

export async function actOnAppointment(
  d: Db,
  user: Document,
  id: string,
  action: "confirm" | "reject" | "reschedule" | "cancel" | "complete",
  input: unknown,
  now = new Date(),
  roomAdmin?: AppointmentRoomAdmin,
) {
  const uid = String(user._id);
  const appointment = await d
    .collection("appointments")
    .findOne({ _id: oid(id) });
  const isPatient =
    appointment && user.role === "PATIENT" && appointment.patientId === uid;
  const isDoctor =
    appointment && user.role === "DOCTOR" && appointment.doctorId === uid;
  if (!appointment || (!isPatient && !isDoctor))
    throw new AppError(404, "Appointment not found");
  const actor: AppointmentActor = isDoctor ? "DOCTOR" : "PATIENT";
  if (isDoctor) await requireVerifiedDoctor(d, uid);
  if (isExpiredAppointment(appointment, now))
    throw new AppError(409, "This appointment has expired.");
  const to: AppointmentStatus =
    action === "reject"
      ? "REJECTED"
      : action === "cancel"
        ? "CANCELLED"
        : action === "complete"
          ? "COMPLETED"
          : "CONFIRMED";
  assertTransition(appointment.status, to, actor);
  const update: Document = { status: to, updatedAt: now };
  const unset: Document = {};
  if (action === "reschedule") {
    const body = rescheduleSchema.parse(input ?? {});
    const startAt = new Date(body.startAt);
    const availability = await doctorAvailability(d, appointment.doctorId);
    const date = zonedParts(startAt, telemedicineTimezone).date;
    const slots = availability
      ? generateSlots(date, availability as never)
      : [];
    if (!slots.some((slot) => slot.getTime() === startAt.getTime()))
      throw new AppError(400, "Choose one of the available time slots.");
    const taken = (await takenSlots(d, appointment.doctorId, slots)).filter(
      (slot) => slot.getTime() === startAt.getTime(),
    );
    const self = taken.length && appointment.startAt.getTime() === startAt.getTime();
    if (taken.length && !self)
      throw new AppError(409, "This time slot is no longer available.");
    update.startAt = startAt;
    update.endAt = new Date(
      startAt.getTime() + availability!.slotMinutes * 60000,
    );
    update.activeDoctorSlot = `${appointment.doctorId}|${startAt.toISOString()}`;
    update.activePatientSlot = `${appointment.patientId}|${startAt.toISOString()}`;
  }
  if (action === "cancel" || action === "reject") {
    unset.activeDoctorSlot = "";
    unset.activePatientSlot = "";
  }
  const terminatesRoom =
    action === "cancel" || action === "reject" || action === "complete";
  if (terminatesRoom) {
    update.roomTerminationStatus = "PENDING";
    update.roomTerminationNextAttemptAt = now;
    update.roomTerminationAttempts = 0;
  }
  let result;
  try {
    result = await d.collection("appointments").updateOne(
      {
        _id: appointment._id,
        status: appointment.status,
        ...(isDoctor ? { doctorId: uid } : { patientId: uid }),
      },
      {
        $set: update,
        ...(Object.keys(unset).length ? { $unset: unset } : {}),
        $push: {
          history: { from: appointment.status, to, at: now, by: uid },
        },
      } as Document,
    );
  } catch (error) {
    if ((error as { code?: number }).code === 11000)
      throw new AppError(409, "This time slot is no longer available.");
    throw error;
  }
  if (!result.matchedCount)
    throw new AppError(409, "This appointment changed. Try again.");
  if (terminatesRoom) {
    const roomTerminationStatus = await terminateAppointmentRoom(
      d,
      String(appointment._id),
      now,
      roomAdmin,
      uid,
    );
    if (roomTerminationStatus === "FAILED" || roomTerminationStatus === "PENDING")
      throw new AppError(
        503,
        "The appointment ended, but the video room could not be disconnected yet. Room termination will be retried.",
      );
  }
  const notify =
    action === "confirm"
      ? "CONFIRMED"
      : action === "reject"
        ? "REJECTED"
        : action === "reschedule"
          ? "RESCHEDULED"
          : action === "complete"
            ? "COMPLETED"
            : isDoctor
              ? "CANCELLED"
              : null;
  if (notify) await notifyAppointment(d, appointment, notify, now);
  return d.collection("appointments").findOne({ _id: appointment._id });
}

export async function issueConsultationToken(
  d: Db,
  user: Document,
  appointmentId: string,
  now = new Date(),
  suppliedRoomAdmin?: AppointmentRoomAdmin,
) {
  const config = requireTelemedicine();
  const uid = String(user._id);
  const appointmentObjectId = oid(appointmentId);
  const appointment = await d
    .collection("appointments")
    .findOne({ _id: appointmentObjectId });
  const isPatient =
    appointment && user.role === "PATIENT" && appointment.patientId === uid;
  const isDoctor =
    appointment && user.role === "DOCTOR" && appointment.doctorId === uid;
  if (
    !appointment ||
    (!isPatient && !isDoctor) ||
    user.status !== "ACTIVE"
  )
    throw new AppError(404, "Appointment not found");
  // Re-check on every token request — even when the patient asks — so a
  // patient is never sent into a room with a doctor who lost verification.
  const doctorUser = await d
    .collection("users")
    .findOne({ _id: oid(appointment.doctorId), role: "DOCTOR" });
  const doctorProfile = await d
    .collection("doctor_profiles")
    .findOne({ userId: appointment.doctorId });
  if (!isVerifiedDoctor(doctorUser, doctorProfile))
    throw new AppError(
      409,
      "The doctor is not available for video consultation.",
    );
  if (!["CONFIRMED", "IN_PROGRESS"].includes(appointment.status))
    throw new AppError(409, "This consultation is not available.");
  if (!inJoinWindow(appointment, now))
    throw new AppError(
      409,
      "You can join between 10 minutes before the start and 30 minutes after the end of the consultation.",
    );
  if (isPatient) {
    const consent = await d
      .collection("telemedicine_consents")
      .findOne({ patientId: uid, appointmentId });
    if (!consent)
      throw new AppError(
        409,
        "Telemedicine consent is required before joining.",
      );
  }
  if (!suppliedRoomAdmin && !(await telemedicineDiagnostics()).enabled)
    throw new AppError(503, "Video consultations are not available yet.");
  const roomAdmin = suppliedRoomAdmin ?? roomAdminFor(config);
  const denyAfterRoomSetup = async (
    status: number,
    message: string,
  ): Promise<never> => {
    await endVideoRoom(appointmentId, roomAdmin);
    throw new AppError(status, message);
  };
  const roomName = roomNameFor(appointmentId);
  try {
    await roomAdmin.createRoom({
      name: roomName,
      emptyTimeout: 600,
      maxParticipants: 2,
    });
  } catch (error) {
    if (!/already exists/i.test((error as Error)?.message ?? ""))
      throw new AppError(503, "The video service is unreachable.");
  }
  const role = isDoctor ? "DOCTOR" : "PATIENT";
  const authorization = await authorizeRoomToken(
    d,
    appointmentObjectId,
    uid,
    role,
    now,
    config,
  );
  if (!authorization)
    return denyAfterRoomSetup(
      409,
      "This consultation is no longer available.",
    );
  await d.collection("consultation_sessions").updateOne(
    { appointmentId },
    {
      $setOnInsert: {
        appointmentId,
        roomName,
        createdAt: now,
        events: [],
      },
    },
    { upsert: true },
  );
  await audit(uid, "TELEMEDICINE_TOKEN_ISSUED", appointmentId);
  const counterpart = isDoctor
    ? authorization.appointment.patientSnapshot
    : authorization.appointment.doctorSnapshot;
  return {
    url: config.url,
    token: authorization.token,
    expiresAt: new Date(now.getTime() + tokenTtlSeconds * 1000),
    role,
    counterpart: {
      name: counterpart?.name ?? null,
      role: isDoctor ? "PATIENT" : "DOCTOR",
    },
  };
}

const trackedSessionEvents = new Set([
  "participant_joined",
  "participant_left",
  "room_finished",
]);

export async function receiveTelemedicineWebhook(
  body: string,
  authHeader: string | null,
  env: Record<string, string | undefined> = process.env,
) {
  const config = telemedicineConfig(env);
  const receiver = new WebhookReceiver(config.apiKey, config.webhookSecret);
  return receiver.receive(body, authHeader ?? "");
}

export async function recordSessionEvent(
  d: Db,
  event: WebhookEvent,
  now = new Date(),
) {
  const match = /^shebamed-appt-([a-f0-9]{24})$/.exec(event.room?.name ?? "");
  if (!match || !trackedSessionEvents.has(event.event)) return;
  const appointmentId = match[1];
  const identity = event.participant?.identity ?? "";
  const eventId =
    event.id ||
    createHash("sha256").update(JSON.stringify(event)).digest("hex");
  const set: Document = {};
  if (event.event === "participant_joined") {
    if (identity.startsWith("doctor-")) set.doctorJoinedAt = now;
    if (identity.startsWith("patient-")) set.patientJoinedAt = now;
  }
  if (event.event === "room_finished") set.endedAt = now;
  try {
    await d.collection("consultation_sessions").updateOne(
    { appointmentId, "events.eventId": { $ne: eventId } },
    {
      $set: set,
      $setOnInsert: {
        appointmentId,
        roomName: event.room!.name,
        createdAt: now,
      },
      $push: {
        events: {
          $each: [{ eventId, type: event.event, identity, at: now }],
          $slice: -200,
        },
      },
    } as Document,
    { upsert: true },
    );
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const duplicate = await d
      .collection("consultation_sessions")
      .findOne({ appointmentId, "events.eventId": eventId }, { projection: { _id: 1 } });
    if (!duplicate) throw error;
  }
  if (event.event === "participant_joined")
    await d.collection("consultation_sessions").updateOne(
      {
        appointmentId,
        doctorJoinedAt: { $type: "date" },
        patientJoinedAt: { $type: "date" },
        startedAt: { $exists: false },
      },
      { $set: { startedAt: now } },
    );
}
