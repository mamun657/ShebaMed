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
      | "DOCTOR_REJECTED";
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
      const profile = await d
        .collection("doctor_profiles")
        .findOne({ userId: body.id }, { session });
      if (!profile) throw new AppError(404, "Doctor profile not found");
      const number = normalizedProfileNumber(profile);
      const previousStatus = bmdcStatus(profile);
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
              decidedAt: body.decision === "VERIFY" ? new Date() : null,
              decidedBy: body.decision === "VERIFY" ? adminId : null,
              automated: false,
            },
          },
        },
        { session },
      );
      if (body.decision === "REJECT")
        await d.collection("users").updateOne(
          { _id: doctor._id },
          {
            $set: { professionalStatus: "REJECTED", updatedAt: new Date() },
          },
          { session },
        );
      if (body.decision === "RESET")
        await d.collection("users").updateOne(
          { _id: doctor._id },
          {
            $set: { professionalStatus: "PENDING", updatedAt: new Date() },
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
    });
  } finally {
    await session.endSession();
  }
  await audit(adminId, bmdcEventAction[body.decision], body.id);
  return bmdcEventAction[body.decision];
}

export async function reviewDoctor(
  d: Db,
  adminId: string,
  input: { id: string; decision: "APPROVED" | "REJECTED" },
) {
  const session = connection().startSession();
  try {
    await session.withTransaction(async () => {
      const doctor = await d
        .collection("users")
        .findOne({ _id: oid(input.id), role: "DOCTOR" }, { session });
      if (!doctor) throw new AppError(404, "Doctor not found");
      const profile = await d
        .collection("doctor_profiles")
        .findOne({ userId: input.id }, { session });
      if (
        input.decision === "APPROVED" &&
        bmdcStatus(profile) !== "VERIFIED"
      )
        throw new AppError(
          409,
          "Verify the doctor's BMDC registration before approving the account.",
        );
      await d.collection("users").updateOne(
        { _id: doctor._id },
        {
          $set: {
            professionalStatus: input.decision,
            reviewedAt: new Date(),
            reviewedBy: adminId,
          },
        },
        { session },
      );
      await insertDoctorEvent(d, session, {
        doctorId: input.id,
        adminId,
        action:
          input.decision === "APPROVED"
            ? "DOCTOR_APPROVED"
            : "DOCTOR_REJECTED",
        previousStatus: String(doctor.professionalStatus ?? ""),
        newStatus: input.decision,
        registrationNumber: normalizedProfileNumber(profile),
      });
    });
  } finally {
    await session.endSession();
  }
  await audit(adminId, "DOCTOR_" + input.decision, input.id);
  return "DOCTOR_" + input.decision;
}
