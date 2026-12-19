import argon2 from "argon2";
import { cookies } from "next/headers";
import { Document } from "mongodb";
import { db, connection, ensureSchemaForRuntime } from "./db";
import {
  AppError,
  digest,
  normalizePhone,
  passwordSchema,
  randomToken,
  userId,
  audit,
} from "./security";
import { z } from "zod";
import {
  bmdcNumberSchema,
  normalizeBmdcNumber,
  unverifiedBmdc,
} from "./doctor-verification";
import { assertLoginAllowed, assertRegistrationAllowed, getPlatformSettings } from "./platform-control";
export const SESSION_COOKIE_NAME = "shebamed_session";
const PERSISTENT_SESSION_SECONDS = 7 * 24 * 60 * 60;
const SESSION_ONLY_SECONDS = 8 * 60 * 60;
export function sessionExpiry(now = new Date(), keepSignedIn = true) {
  const duration = keepSignedIn
    ? PERSISTENT_SESSION_SECONDS
    : SESSION_ONLY_SECONDS;
  return new Date(now.getTime() + duration * 1000);
}
export function sessionCookieOptions(
  keepSignedIn: boolean,
  expiresAt: Date,
  secure = process.env.NODE_ENV === "production",
) {
  return {
    httpOnly: true,
    secure,
    sameSite: "lax" as const,
    path: "/",
    ...(keepSignedIn ? { expires: expiresAt } : {}),
  };
}
export const registrationSchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    phone: z.string(),
    password: passwordSchema,
    confirmPassword: z.string(),
    role: z.enum(["PATIENT", "DOCTOR", "PHARMACY"]),
    consent: z.literal(true),
    registrationNumber: z.string().max(100).optional(),
    specialization: z.string().max(100).optional(),
    workplace: z.string().max(200).optional(),
    credentialDetails: z.string().max(2000).optional(),
    pharmacyName: z.string().trim().min(2).max(150).optional(),
    address: z.string().trim().min(2).max(300).optional(),
    dateOfBirth: z.string().optional(),
    gender: z.string().max(40).optional(),
  })
  .refine((v) => v.password === v.confirmPassword, {
    message: "Passwords do not match",
  })
  .refine(
    (v) =>
      v.role !== "DOCTOR" ||
      !!(
        v.registrationNumber &&
        v.specialization &&
        v.workplace &&
        v.credentialDetails
      ),
    { message: "Complete all professional details" },
  )
  .refine(
    (v) =>
      v.role !== "PHARMACY" ||
      !!(
        v.pharmacyName &&
        v.registrationNumber &&
        v.address &&
        v.credentialDetails
      ),
    { message: "Complete all pharmacy registration details" },
  );
export async function register(input: unknown) {
  await ensureSchemaForRuntime();
  const data = registrationSchema.parse(input),
    d = await db();
  assertRegistrationAllowed(await getPlatformSettings(d));
  const codes = Array.from({ length: 6 }, () => randomToken());
  const user = {
    name: data.name,
    phoneE164: normalizePhone(data.phone),
    passwordHash: await argon2.hash(data.password, { type: argon2.argon2id }),
    role: data.role,
    shebamedId: userId(data.role),
    status: "ACTIVE",
    phoneOwnership: "UNVERIFIED",
    professionalStatus: data.role === "PATIENT" ? null : "PENDING",
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const bmdcNumber =
    data.role === "DOCTOR"
      ? bmdcNumberSchema.parse(
          normalizeBmdcNumber(data.registrationNumber ?? ""),
        )
      : null;
  const session = connection().startSession();
  let id = "";
  try {
    await session.withTransaction(async () => {
      if (bmdcNumber) {
        const taken = await d.collection("doctor_profiles").findOne(
          {
            $or: [
              { registrationNumberNormalized: bmdcNumber },
              {
                registrationNumberNormalized: { $exists: false },
                registrationNumber: bmdcNumber,
              },
            ],
          },
          { session },
        );
        if (taken)
          throw new AppError(
            409,
            "This BMDC registration number is already registered to another doctor account.",
          );
      }
      const result = await d.collection("users").insertOne(user, { session });
      id = String(result.insertedId);
      await d.collection("recovery_codes").insertMany(
        codes.map((code) => ({
          userId: id,
          codeHash: digest(code),
          usedAt: null,
        })),
        { session },
      );
      await d
        .collection(
          data.role === "DOCTOR"
            ? "doctor_profiles"
            : data.role === "PHARMACY"
              ? "pharmacy_profiles"
              : "patient_profiles",
        )
        .insertOne(
          {
            userId: id,
            ...(data.role === "DOCTOR"
              ? {
                  registrationNumber: data.registrationNumber,
                  registrationNumberNormalized: bmdcNumber,
                  bmdcVerification: unverifiedBmdc(bmdcNumber!),
                  specialization: data.specialization,
                  workplace: data.workplace,
                  credentialDetails: data.credentialDetails,
                }
              : data.role === "PHARMACY"
                ? {
                    pharmacyName: data.pharmacyName,
                    registrationNumber: data.registrationNumber,
                    address: data.address,
                    workplace: data.address,
                    credentialDetails: data.credentialDetails,
                    createdAt: new Date(),
                  }
                : {
                  dateOfBirth: data.dateOfBirth || null,
                  gender: data.gender || null,
                }),
          },
          { session },
        );
      await d
        .collection("consent_records")
        .insertOne(
          {
            patientId: id,
            type: "ACCOUNT_PRIVACY",
            version: "2026-11-14",
            createdAt: new Date(),
          },
          { session },
        );
    });
  } catch (e) {
    if ((e as { code?: number }).code === 11000)
      throw new AppError(
        409,
        "Unable to register these account details. Try signing in or recovery.",
      );
    throw e;
  } finally {
    await session.endSession();
  }
  await audit(id, "ACCOUNT_CREATED", id);
  return { id, recoveryCodes: codes };
}
export async function createSession(
  userId: string,
  keepSignedIn = true,
) {
  const token = randomToken();
  const now = new Date();
  const expiresAt = sessionExpiry(now, keepSignedIn);
  const tokenHash = digest(token);
  const previousToken = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  const previousTokenHash = previousToken ? digest(previousToken) : null;
  const sessions = (await db()).collection("sessions");
  const transaction = connection().startSession();
  try {
    await transaction.withTransaction(async () => {
      const rotated =
        previousTokenHash &&
        (await sessions.updateOne(
          {
            userId,
            tokenHash: previousTokenHash,
            expiresAt: { $gt: now },
          },
          {
            $set: { tokenHash, createdAt: now, expiresAt },
          },
          { session: transaction },
        )).modifiedCount === 1;
      if (!rotated) {
        await sessions.insertOne(
          { userId, tokenHash, createdAt: now, expiresAt },
          { session: transaction },
        );
        if (previousTokenHash)
          await sessions.deleteOne(
            { tokenHash: previousTokenHash },
            { session: transaction },
          );
      }
    });
  } finally {
    await transaction.endSession();
  }
  (await cookies()).set(
    SESSION_COOKIE_NAME,
    token,
    sessionCookieOptions(keepSignedIn, expiresAt),
  );
}
export async function clearSession() {
  (await cookies()).set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}
export async function currentUser(now = new Date()) {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!token) throw new AppError(401, "Please sign in");
  const d = await db();
  const session = await d
    .collection("sessions")
    .findOne({ tokenHash: digest(token), expiresAt: { $gt: now } });
  if (!session) throw new AppError(401, "Your session has expired");
  const { ObjectId } = await import("mongodb");
  const user = await d
    .collection("users")
    .findOne({ _id: new ObjectId(session.userId), status: "ACTIVE" });
  if (!user) throw new AppError(401, "Account is unavailable");
  assertLoginAllowed(await getPlatformSettings(d), user.role);
  return user;
}
export function publicUser(user: Document) {
  return {
    _id: String(user._id),
    name: user.name,
    phoneE164: user.phoneE164,
    shebamedId: user.shebamedId,
    role: user.role,
    status: user.status,
    professionalStatus: user.professionalStatus,
    phoneOwnership: user.phoneOwnership,
    createdAt: user.createdAt,
    profilePictureUpdatedAt:
      user.profilePicture?.updatedAt instanceof Date
        ? user.profilePicture.updatedAt.toISOString()
        : null,
  };
}
export async function recover(phone: string, code: string, password: string) {
  passwordSchema.parse(password);
  const d = await db(),
    user = await d
      .collection("users")
      .findOne({ phoneE164: normalizePhone(phone), status: "ACTIVE" });
  if (!user) throw new AppError(400, "Invalid recovery details");
  const hash = await argon2.hash(password, { type: argon2.argon2id });
  const session = connection().startSession();
  try {
    await session.withTransaction(async () => {
      const used = await d
        .collection("recovery_codes")
        .findOneAndUpdate(
          { userId: String(user._id), codeHash: digest(code), usedAt: null },
          { $set: { usedAt: new Date() } },
          { session },
        );
      if (!used) throw new AppError(400, "Invalid recovery details");
      await d
        .collection("users")
        .updateOne(
          { _id: user._id },
          { $set: { passwordHash: hash, updatedAt: new Date() } },
          { session },
        );
      await d
        .collection("sessions")
        .deleteMany({ userId: String(user._id) }, { session });
    });
  } finally {
    await session.endSession();
  }
  await audit(String(user._id), "PASSWORD_RECOVERED", String(user._id));
}
