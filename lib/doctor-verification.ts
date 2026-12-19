import { type Db, type Document, type ClientSession } from "mongodb";
import { z } from "zod";
import { connection } from "./db";
import { AppError, audit, oid } from "./security";

export const bmdcMethods = [
  "MANUAL_BMDC_ONLINE_REGISTER",
  "MANUAL_BMDC_CERTIFICATE_REVIEW",
] as const;
export type BmdcMethod = (typeof bmdcMethods)[number];

export const bmdcMethodLabels: Record<BmdcMethod, string> = {
  MANUAL_BMDC_ONLINE_REGISTER:
    "Manually checked against the official BMDC online register",
  MANUAL_BMDC_CERTIFICATE_REVIEW:
    "Manually reviewed the doctor's BMDC registration certificate",
};

export const bmdcNumberSchema = z
  .string()
  .min(3)
  .max(30)
  .regex(/^[A-Z0-9][A-Z0-9\-/ ]*$/);

export function normalizeBmdcNumber(value: string) {
  return value
    .trim()
    .toUpperCase()
    .replace(/\s+/g, " ")
    .replace(/\s*([-/])\s*/g, "$1");
}

export type BmdcVerification = {
  status: "UNVERIFIED" | "VERIFIED" | "REJECTED";
  registrationNumber: string;
  method: BmdcMethod | null;
  reference: string | null;
  reason: string | null;
  decidedAt: Date | null;
  decidedBy: string | null;
  automated: false;
};

export function unverifiedBmdc(registrationNumber: string): BmdcVerification {
  return {
    status: "UNVERIFIED",
    registrationNumber,
    method: null,
    reference: null,
    reason: null,
    decidedAt: null,
    decidedBy: null,
    automated: false,
  };
}

export function normalizedProfileNumber(profile: Document | null | undefined) {
  return (
    (profile?.registrationNumberNormalized as string | undefined) ??
    normalizeBmdcNumber(String(profile?.registrationNumber ?? ""))
  );
}

export function bmdcStatus(profile: Document | null | undefined) {
  const verification = profile?.bmdcVerification as
    | BmdcVerification
    | undefined;
  if (verification?.status === "REJECTED") return "REJECTED" as const;
  if (
    verification?.status === "VERIFIED" &&
    verification.registrationNumber === normalizedProfileNumber(profile)
  )
    return "VERIFIED" as const;
  return "UNVERIFIED" as const;
}

export function isVerifiedDoctor(
  user: Document | null | undefined,
  profile: Document | null | undefined,
) {
  return (
    user?.role === "DOCTOR" &&
    user?.status === "ACTIVE" &&
    user?.professionalStatus === "APPROVED" &&
    bmdcStatus(profile) === "VERIFIED"
  );
}

/**
 * The single gate for telemedicine: patient doctor search, receiving bookings,
 * starting telemedicine consultations and issuing digital prescriptions must
 * all call this before proceeding.
 */
export async function requireVerifiedDoctor(d: Db, doctorUserId: string) {
  const user = await d
    .collection("users")
    .findOne({ _id: oid(doctorUserId), role: "DOCTOR" });
  const profile = await d
    .collection("doctor_profiles")
    .findOne({ userId: doctorUserId });
  if (!isVerifiedDoctor(user, profile))
    throw new AppError(
      403,
      "This doctor is not available for telemedicine. BMDC registration must be manually verified and the account approved by an administrator.",
    );
  return user;
}

export async function listVerifiedDoctors(d: Db) {
  const users = await d
    .collection("users")
    .find({ role: "DOCTOR", status: "ACTIVE", professionalStatus: "APPROVED" })
    .toArray();
  const doctors = [];
  for (const user of users) {
    const profile = await d
      .collection("doctor_profiles")
      .findOne({ userId: String(user._id) });
    if (!profile || bmdcStatus(profile) !== "VERIFIED") continue;
    const verification = profile.bmdcVerification as BmdcVerification;
    const availability = await d
      .collection("doctor_availability")
      .findOne({ doctorId: String(user._id) });
    doctors.push({
      id: String(user._id),
      name: user.name,
      specialization: profile.specialization ?? null,
      workplace: profile.workplace ?? null,
      bmdcRegistrationNumber: verification.registrationNumber,
      bmdcVerification: {
        method: verification.method,
        decidedAt: verification.decidedAt,
      },
      feeBdt: availability?.feeBdt ?? null,
      slotMinutes: availability?.slotMinutes ?? null,
      hasAvailability: !!availability?.weekly?.length,
    });
  }
  return doctors;
}

export async function insertDoctorEvent(
  d: Db,
  session: ClientSession,
  event: {
    doctorId: string;
    adminId: string;
    action:
      | "BMDC_VERIFIED"
      | "BMDC_REJECTED"
      | "BMDC_RESET"
      | "DOCTOR_APPROVED"
      | "DOCTOR_REJECTED"
      | "DOCTOR_REOPENED";
    previousStatus: string;
    newStatus: string;
    registrationNumber: string;
    method?: BmdcMethod | null;
    reference?: string | null;
    reason?: string | null;
  },
) {
  await d.collection("doctor_verification_events").insertOne(
    {
      ...event,
      method: event.method ?? null,
      reference: event.reference ?? null,
      reason: event.reason ?? null,
      automated: false,
      createdAt: new Date(),
    },
    { session },
  );
}

export const doctorVerificationSchema = z.object({
  id: z.string(),
  decision: z.enum(["VERIFY", "REJECT", "RESET"]),
  method: z.enum(bmdcMethods).optional(),
  reference: z.string().min(5).max(500).optional(),
  reason: z.string().min(5).max(500).optional(),
  attestation: z.literal(true).optional(),
});

export const bmdcEventAction = {
  VERIFY: "BMDC_VERIFIED",
  REJECT: "BMDC_REJECTED",
  RESET: "BMDC_RESET",
} as const;

export async function decideBmdcVerification(
  d: Db,
  adminId: string,
  input: unknown,
) {
  const body = doctorVerificationSchema.parse(input);
  let changed = false;
  if (
    body.decision === "VERIFY" &&
    !(body.method && body.reference && body.attestation === true)
  )
    throw new AppError(
      400,
      "Method, reference and attestation are required to verify a BMDC registration.",
    );
  if (body.decision !== "VERIFY" && !body.reason)
    throw new AppError(400, "A reason is required.");
  const session = connection().startSession();
  try {
    await session.withTransaction(async () => {
      const doctor = await d
        .collection("users")
        .findOne({ _id: oid(body.id), role: "DOCTOR" }, { session });
      if (!doctor) throw new AppError(404, "Doctor not found");
      if (doctor.status !== "ACTIVE")
        throw new AppError(409, "Only active doctor accounts can be verified.");
      const profile = await d
        .collection("doctor_profiles")
        .findOne({ userId: body.id }, { session });
      if (!profile) throw new AppError(404, "Doctor profile not found");
      const number = normalizedProfileNumber(profile);
      const previousStatus = bmdcStatus(profile);
      if (
        (body.decision === "VERIFY" && previousStatus === "VERIFIED") ||
        (body.decision === "REJECT" && previousStatus === "REJECTED") ||
        (body.decision === "RESET" && previousStatus === "UNVERIFIED")
      )
        return;
      if (body.decision === "VERIFY") {
        const taken = await d.collection("doctor_profiles").findOne(
          {
            userId: { $ne: body.id },
            "bmdcVerification.status": "VERIFIED",
            "bmdcVerification.registrationNumber": number,
          },
          { session },
        );
        if (taken)
          throw new AppError(
            409,
            "This BMDC registration number is already verified for another doctor.",
          );
      }
      const newStatus =
        body.decision === "VERIFY"
          ? "VERIFIED"
          : body.decision === "REJECT"
            ? "REJECTED"
            : "UNVERIFIED";
      await d.collection("doctor_profiles").updateOne(
        { _id: profile._id },
        {
          $set: {
            bmdcVerification: {
              status: newStatus,
              registrationNumber: number,
              method: body.decision === "VERIFY" ? body.method! : null,
              reference: body.decision === "VERIFY" ? body.reference! : null,
              reason: body.decision === "VERIFY" ? null : body.reason!,
              decidedAt: new Date(),
              decidedBy: adminId,
              automated: false,
            },
          },
        },
        { session },
      );
      await insertDoctorEvent(d, session, {
        doctorId: body.id,
        adminId,
        action: bmdcEventAction[body.decision],
        previousStatus,
        newStatus,
        registrationNumber: number,
        method: body.method ?? null,
        reference: body.reference ?? null,
        reason: body.reason ?? null,
      });
      changed = true;
    });
  } finally {
    await session.endSession();
  }
  if (changed) await audit(adminId, bmdcEventAction[body.decision], body.id);
  return bmdcEventAction[body.decision];
}

export async function reviewDoctor(
  d: Db,
  adminId: string,
  input: { id: string; decision: "APPROVED" | "REJECTED"; reason?: string },
) {
  const body = z
    .object({
      id: z.string(),
      decision: z.enum(["APPROVED", "REJECTED"]),
      reason: z.string().trim().min(5).max(500).optional(),
    })
    .parse(input);
  if (body.decision === "REJECTED" && !body.reason)
    throw new AppError(400, "A reason is required to reject the account.");
  let changed = false;
  const session = connection().startSession();
  try {
    await session.withTransaction(async () => {
      const doctor = await d
        .collection("users")
        .findOne({ _id: oid(body.id), role: "DOCTOR" }, { session });
      if (!doctor) throw new AppError(404, "Doctor not found");
      if (doctor.status !== "ACTIVE")
        throw new AppError(409, "Only active doctor accounts can be reviewed.");
      const profile = await d
        .collection("doctor_profiles")
        .findOne({ userId: body.id }, { session });
      if (doctor.professionalStatus === body.decision) return;
      if (!["PENDING", "REOPENED"].includes(String(doctor.professionalStatus)))
        throw new AppError(
          409,
          "Reopen this account review before changing its decision.",
        );
      const now = new Date();
      const updated = await d.collection("users").updateOne(
        { _id: doctor._id, professionalStatus: doctor.professionalStatus },
        {
          $set: {
            professionalStatus: body.decision,
            reviewedAt: now,
            reviewedBy: adminId,
            reviewReason: body.reason ?? null,
            updatedAt: now,
          },
        },
        { session },
      );
      if (!updated.matchedCount)
        throw new AppError(409, "Doctor review changed. Refresh and retry.");
      changed = true;
      if (body.decision === "REJECTED")
        await d.collection("doctor_access_grants").updateMany(
          { doctorId: body.id, revokedAt: null },
          {
            $set: {
              revokedAt: now,
              revocationReason: "DOCTOR_ACCOUNT_REJECTED",
            },
          },
          { session },
        );
      await insertDoctorEvent(d, session, {
        doctorId: body.id,
        adminId,
        action:
          body.decision === "APPROVED"
            ? "DOCTOR_APPROVED"
            : "DOCTOR_REJECTED",
        previousStatus: String(doctor.professionalStatus ?? ""),
        newStatus: body.decision,
        registrationNumber: normalizedProfileNumber(profile),
        reason: body.reason ?? null,
      });
    });
  } finally {
    await session.endSession();
  }
  if (changed) await audit(adminId, "DOCTOR_" + body.decision, body.id);
  return "DOCTOR_" + body.decision;
}

export async function reopenDoctorReview(
  d: Db,
  adminId: string,
  input: unknown,
) {
  const body = z
    .object({
      id: z.string(),
      reason: z.string().trim().min(5).max(500),
    })
    .parse(input);
  const session = connection().startSession();
  let changed = false;
  try {
    await session.withTransaction(async () => {
      const doctor = await d
        .collection("users")
        .findOne({ _id: oid(body.id), role: "DOCTOR" }, { session });
      if (!doctor) throw new AppError(404, "Doctor not found");
      if (doctor.status !== "ACTIVE")
        throw new AppError(409, "Only active doctor accounts can be reopened.");
      if (doctor.professionalStatus === "REOPENED") return;
      if (!["APPROVED", "REJECTED"].includes(String(doctor.professionalStatus)))
        throw new AppError(409, "Only a decided account review can be reopened.");
      const profile = await d
        .collection("doctor_profiles")
        .findOne({ userId: body.id }, { session });
      const now = new Date();
      const updated = await d.collection("users").updateOne(
        { _id: doctor._id, professionalStatus: doctor.professionalStatus },
        {
          $set: {
            professionalStatus: "REOPENED",
            reviewReopenedAt: now,
            reviewReopenedBy: adminId,
            reviewReopenReason: body.reason,
            updatedAt: now,
          },
        },
        { session },
      );
      if (!updated.matchedCount)
        throw new AppError(409, "Doctor review changed. Refresh and retry.");
      changed = true;
      await insertDoctorEvent(d, session, {
        doctorId: body.id,
        adminId,
        action: "DOCTOR_REOPENED",
        previousStatus: String(doctor.professionalStatus ?? ""),
        newStatus: "REOPENED",
        registrationNumber: normalizedProfileNumber(profile),
        reason: body.reason,
      });
    });
  } finally {
    await session.endSession();
  }
  if (changed) await audit(adminId, "DOCTOR_REOPENED", body.id);
  return "DOCTOR_REOPENED";
}
