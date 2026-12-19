import argon2 from "argon2";
import type { Db, Document } from "mongodb";
import { z } from "zod";
import { bmdcNumberSchema, normalizeBmdcNumber, unverifiedBmdc } from "./doctor-verification";
import { AppError, normalizePhone, oid, passwordSchema, userId } from "./security";
import { connection } from "./db";

export const adminCreateUserSchema = z
  .object({
    name: z.string().trim().min(2).max(150),
    phone: z.string(),
    password: passwordSchema,
    confirmPassword: z.string(),
    role: z.enum(["PATIENT", "DOCTOR", "PHARMACY"]),
    dateOfBirth: z.string().max(30).optional(),
    gender: z.string().max(40).optional(),
    registrationNumber: z.string().trim().max(100).optional(),
    specialization: z.string().trim().max(100).optional(),
    workplace: z.string().trim().max(200).optional(),
    credentialDetails: z.string().trim().max(2000).optional(),
    pharmacyName: z.string().trim().max(150).optional(),
    address: z.string().trim().max(300).optional(),
  })
  .refine((v) => v.password === v.confirmPassword, {
    message: "Passwords do not match",
  })
  .refine(
    (v) =>
      v.role !== "DOCTOR" ||
      !!(v.registrationNumber && v.specialization && v.workplace),
    { message: "Complete all doctor professional details" },
  )
  .refine(
    (v) =>
      v.role !== "PHARMACY" ||
      !!(v.pharmacyName && v.registrationNumber && v.address),
    { message: "Complete all pharmacy registration details" },
  );

export async function adminCreateUser(d: Db, adminId: string, input: unknown) {
  const body = adminCreateUserSchema.parse(input);
  if (body.password !== body.confirmPassword)
    throw new AppError(400, "Passwords do not match");
  const phoneE164 = normalizePhone(body.phone);
  if (await d.collection("users").findOne({ phoneE164 }))
    throw new AppError(409, "This mobile number is already registered.");

  let bmdcNumber: string | null = null;
  if (body.role === "DOCTOR") {
    bmdcNumber = bmdcNumberSchema.parse(
      normalizeBmdcNumber(body.registrationNumber ?? ""),
    );
    if (
      await d.collection("doctor_profiles").findOne({
        $or: [
          { registrationNumberNormalized: bmdcNumber },
          {
            registrationNumberNormalized: { $exists: false },
            registrationNumber: bmdcNumber,
          },
        ],
      })
    )
      throw new AppError(409, "This BMDC registration number is already in use.");
  }
  if (body.role === "PHARMACY" && body.registrationNumber) {
    if (
      await d.collection("pharmacy_profiles").findOne({
        registrationNumber: body.registrationNumber,
      })
    )
      throw new AppError(409, "This pharmacy registration number is already in use.");
  }

  const now = new Date();
  const user = {
    name: body.name,
    phoneE164,
    passwordHash: await argon2.hash(body.password, { type: argon2.argon2id }),
    role: body.role,
    shebamedId: userId(body.role),
    status: "ACTIVE",
    phoneOwnership: "UNVERIFIED",
    professionalStatus: body.role === "PATIENT" ? null : "PENDING",
    createdAt: now,
    updatedAt: now,
    createdByAdminId: adminId,
  };
  const session = connection().startSession();
  let id = "";
  try {
    await session.withTransaction(async () => {
      const result = await d.collection("users").insertOne(user, { session });
      id = String(result.insertedId);
      const profile =
        body.role === "DOCTOR"
          ? {
              userId: id,
              registrationNumber: body.registrationNumber,
              registrationNumberNormalized: bmdcNumber,
              bmdcVerification: unverifiedBmdc(bmdcNumber!),
              specialization: body.specialization,
              workplace: body.workplace,
              credentialDetails: body.credentialDetails ?? "",
              createdAt: now,
            }
          : body.role === "PHARMACY"
            ? {
                userId: id,
                pharmacyName: body.pharmacyName,
                registrationNumber: body.registrationNumber,
                address: body.address,
                workplace: body.address,
                credentialDetails: body.credentialDetails ?? "",
                createdAt: now,
              }
            : {
                userId: id,
                dateOfBirth: body.dateOfBirth || null,
                gender: body.gender || null,
                createdAt: now,
              };
      await d
        .collection(
          body.role === "DOCTOR"
            ? "doctor_profiles"
            : body.role === "PHARMACY"
              ? "pharmacy_profiles"
              : "patient_profiles",
        )
        .insertOne(profile, { session });
      await d.collection("consent_records").insertOne(
        {
          patientId: id,
          type: "ADMIN_CREATED_ACCOUNT",
          version: "2026-12-19",
          createdAt: now,
        },
        { session },
      );
      await d.collection("audit_events").insertOne(
        {
          actorId: adminId,
          action: "ADMIN_USER_CREATED",
          targetId: id,
          metadata: { role: body.role, createdBy: adminId },
          createdAt: now,
        },
        { session },
      );
    });
  } catch (error) {
    if ((error as { code?: number }).code === 11000)
      throw new AppError(409, "One of these account details is already in use.");
    throw error;
  } finally {
    await session.endSession();
  }
  return {
    id,
    user: {
      _id: id,
      name: user.name,
      phoneE164: user.phoneE164,
      shebamedId: user.shebamedId,
      role: user.role,
      status: user.status,
      professionalStatus: user.professionalStatus,
      createdAt: user.createdAt,
    },
  };
}

export const adminEditUserSchema = z.object({
  id: z.string(),
  name: z.string().trim().min(2).max(150),
  phone: z.string(),
  dateOfBirth: z.string().max(30).optional(),
  gender: z.string().max(40).optional(),
  registrationNumber: z.string().trim().max(100).optional(),
  specialization: z.string().trim().max(100).optional(),
  workplace: z.string().trim().max(200).optional(),
  credentialDetails: z.string().trim().max(2000).optional(),
  pharmacyName: z.string().trim().max(150).optional(),
  address: z.string().trim().max(300).optional(),
});

export async function adminEditUser(d: Db, adminId: string, input: unknown) {
  const body = adminEditUserSchema.parse(input);
  const id = oid(body.id);
  const existing = await d.collection("users").findOne({ _id: id });
  if (!existing) throw new AppError(404, "User not found");
  if (existing.role === "ADMIN")
    throw new AppError(400, "Administrator account details cannot be edited here.");
  if (existing.status === "DELETED")
    throw new AppError(409, "Deleted accounts cannot be edited.");
  const profileCollection =
    existing.role === "DOCTOR"
      ? "doctor_profiles"
      : existing.role === "PHARMACY"
        ? "pharmacy_profiles"
        : "patient_profiles";
  const existingProfile = await d
    .collection(profileCollection)
    .findOne({ userId: body.id });

  const phoneE164 = normalizePhone(body.phone);
  const duplicate = await d.collection("users").findOne({
    _id: { $ne: id },
    phoneE164,
  });
  if (duplicate)
    throw new AppError(409, "This mobile number is already registered.");

  const previous: Record<string, unknown> = {
    name: existing.name,
    phoneE164: existing.phoneE164,
  };
  const now = new Date();
  const session = connection().startSession();
  try {
    await session.withTransaction(async () => {
      const updated = await d.collection("users").updateOne(
        { _id: id, status: existing.status },
        { $set: { name: body.name, phoneE164, updatedAt: now } },
        { session },
      );
      if (!updated.matchedCount)
        throw new AppError(409, "Account changed. Refresh and retry.");
      if (existing.role === "PATIENT") {
        const profileChanges: Record<string, unknown> = { updatedAt: now };
        if (body.dateOfBirth !== undefined)
          profileChanges.dateOfBirth = body.dateOfBirth || null;
        if (body.gender !== undefined)
          profileChanges.gender = body.gender || null;
        previous.dateOfBirth = existingProfile?.dateOfBirth ?? null;
        previous.gender = existingProfile?.gender ?? null;
        await d.collection("patient_profiles").updateOne(
          { userId: body.id },
          { $set: profileChanges },
          { session },
        );
      } else if (existing.role === "DOCTOR") {
        const doctorChanges: Record<string, unknown> = { updatedAt: now };
        const oldNumber = existingProfile?.registrationNumberNormalized ??
          (existingProfile?.registrationNumber
            ? normalizeBmdcNumber(String(existingProfile.registrationNumber))
            : "");
        const normalized =
          body.registrationNumber === undefined
            ? oldNumber
            : bmdcNumberSchema.parse(normalizeBmdcNumber(body.registrationNumber));
        if (body.registrationNumber !== undefined && normalized !== oldNumber) {
          const taken = await d.collection("doctor_profiles").findOne({
            userId: { $ne: body.id },
            $or: [
              { registrationNumberNormalized: normalized },
              {
                registrationNumberNormalized: { $exists: false },
                registrationNumber: normalized,
              },
            ],
          });
          if (taken)
            throw new AppError(409, "This BMDC registration number is already in use.");
          doctorChanges.registrationNumber = body.registrationNumber;
          doctorChanges.registrationNumberNormalized = normalized;
          doctorChanges.bmdcVerification = unverifiedBmdc(normalized);
        }
        for (const field of ["specialization", "workplace", "credentialDetails"] as const)
          if (body[field] !== undefined) doctorChanges[field] = body[field];
        if (body.registrationNumber !== undefined)
          previous.registrationNumber = existingProfile?.registrationNumber ?? null;
        for (const field of ["specialization", "workplace", "credentialDetails"] as const)
          if (body[field] !== undefined)
            previous[field] = existingProfile?.[field] ?? null;
        await d.collection("doctor_profiles").updateOne(
          { userId: body.id },
          { $set: doctorChanges },
          { session },
        );
      } else if (existing.role === "PHARMACY") {
        const pharmacyChanges: Record<string, unknown> = { updatedAt: now };
        if (body.registrationNumber !== undefined) {
          const taken = await d.collection("pharmacy_profiles").findOne({
            userId: { $ne: body.id },
            registrationNumber: body.registrationNumber,
          });
          if (taken)
            throw new AppError(409, "This pharmacy registration number is already in use.");
          pharmacyChanges.registrationNumber = body.registrationNumber;
        }
        if (body.pharmacyName !== undefined)
          pharmacyChanges.pharmacyName = body.pharmacyName;
        if (body.address !== undefined) {
          pharmacyChanges.address = body.address;
          pharmacyChanges.workplace = body.address;
        }
        if (body.credentialDetails !== undefined)
          pharmacyChanges.credentialDetails = body.credentialDetails;
        for (const field of ["pharmacyName", "registrationNumber", "address", "credentialDetails"] as const)
          if (body[field] !== undefined)
            previous[field] = existingProfile?.[field] ?? null;
        await d.collection("pharmacy_profiles").updateOne(
          { userId: body.id },
          { $set: pharmacyChanges },
          { session },
        );
      }
      await d.collection("audit_events").insertOne(
        {
          actorId: adminId,
          action: "ADMIN_USER_EDITED",
          targetId: body.id,
          metadata: {
            previous,
            new: {
              name: body.name,
              phoneE164,
              profile: Object.fromEntries(
                Object.entries(body).filter(
                  ([key, value]) => key !== "id" && key !== "phone" && key !== "name" && value !== undefined,
                ),
              ),
            },
          },
          createdAt: now,
        },
        { session },
      );
    });
  } catch (error) {
    if ((error as { code?: number }).code === 11000)
      throw new AppError(409, "This mobile or professional registration number is already in use.");
    throw error;
  } finally {
    await session.endSession();
  }
  return { ok: true };
}

export async function adminDeleteUser(
  d: Db,
  adminId: string,
  idValue: string,
  reason: string,
) {
  const id = oid(idValue);
  const parsedReason = z.string().trim().min(5).max(500).parse(reason);
  if (idValue === adminId)
    throw new AppError(400, "Cannot delete the currently authenticated administrator.");
  const existing = await d.collection("users").findOne({ _id: id });
  if (!existing) throw new AppError(404, "User not found");
  if (existing.role === "ADMIN") {
    const activeAdmins = await d.collection("users").countDocuments({
      role: "ADMIN",
      status: "ACTIVE",
    });
    if (existing.status === "ACTIVE" && activeAdmins <= 1)
      throw new AppError(400, "Cannot delete the last active administrator.");
    throw new AppError(400, "Administrator accounts cannot be soft-deleted here.");
  }
  if (existing.status === "DELETED") return { ok: true, changed: false };

  const now = new Date();
  const session = connection().startSession();
  try {
    await session.withTransaction(async () => {
      const updated = await d.collection("users").updateOne(
        { _id: id, status: existing.status },
        {
          $set: {
            status: "DELETED",
            deletedAt: now,
            deletedBy: adminId,
            deletionReason: parsedReason,
            updatedAt: now,
          },
        },
        { session },
      );
      if (!updated.matchedCount)
        throw new AppError(409, "Account status changed. Refresh and retry.");
      await d.collection("sessions").deleteMany({ userId: idValue }, { session });
      await Promise.all([
        d.collection("doctor_access_grants").updateMany(
          { $or: [{ patientId: idValue }, { doctorId: idValue }] },
          { $set: { revokedAt: now, revocationReason: "ACCOUNT_DELETED" } },
          { session },
        ),
        d.collection("pharmacy_access_grants").updateMany(
          { $or: [{ patientId: idValue }, { pharmacyUserId: idValue }] },
          { $set: { revokedAt: now, revocationReason: "ACCOUNT_DELETED" } },
          { session },
        ),
      ]);
      await d.collection("audit_events").insertOne(
        {
          actorId: adminId,
          action: "ACCOUNT_SOFT_DELETED",
          targetId: idValue,
          metadata: { reason: parsedReason, deletedBy: adminId },
          createdAt: now,
        },
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
  await d.collection("presence").deleteOne({ userId: idValue });
  return { ok: true };
}

export async function adminChangeUserStatus(
  d: Db,
  adminId: string,
  input: unknown,
) {
  const body = z
    .object({
      id: z.string(),
      status: z.enum(["ACTIVE", "SUSPENDED"]),
    })
    .parse(input);
  if (body.id === adminId)
    throw new AppError(400, "Cannot suspend or reactivate the currently authenticated administrator.");
  const id = oid(body.id);
  const session = connection().startSession();
  let changed = false;
  try {
    await session.withTransaction(async () => {
      const target = await d
        .collection("users")
        .findOne({ _id: id }, { session });
      if (!target) throw new AppError(404, "User not found");
      if (target.role === "ADMIN")
        throw new AppError(400, "Administrator accounts cannot be changed here.");
      const currentStatus = String(target.status ?? "ACTIVE");
      if (currentStatus === body.status) return;
      if (currentStatus === "DELETED")
        throw new AppError(409, "Deleted accounts cannot be reactivated.");
      if (
        (body.status === "SUSPENDED" && currentStatus !== "ACTIVE") ||
        (body.status === "ACTIVE" && currentStatus !== "SUSPENDED")
      )
        throw new AppError(409, "This account status transition is not allowed.");

      const now = new Date();
      const updated = await d.collection("users").updateOne(
        { _id: id, status: currentStatus },
        {
          $set: {
            status: body.status,
            updatedAt: now,
            ...(body.status === "SUSPENDED"
              ? { suspendedAt: now, suspendedBy: adminId }
              : { reactivatedAt: now, reactivatedBy: adminId }),
          },
        },
        { session },
      );
      if (!updated.matchedCount)
        throw new AppError(409, "Account status changed. Refresh and retry.");
      if (body.status === "SUSPENDED") {
        await d.collection("sessions").deleteMany(
          { userId: body.id },
          { session },
        );
        await Promise.all([
          d.collection("doctor_access_grants").updateMany(
            { doctorId: body.id, revokedAt: null },
            { $set: { revokedAt: now, revocationReason: "ACCOUNT_SUSPENDED" } },
            { session },
          ),
          d.collection("pharmacy_access_grants").updateMany(
            { pharmacyUserId: body.id, revokedAt: null },
            { $set: { revokedAt: now, revocationReason: "ACCOUNT_SUSPENDED" } },
            { session },
          ),
        ]);
        await d.collection("presence").deleteOne(
          { userId: body.id },
          { session },
        );
      }
      await d.collection("audit_events").insertOne(
        {
          actorId: adminId,
          action: body.status === "SUSPENDED" ? "ACCOUNT_SUSPENDED" : "ACCOUNT_ACTIVATED",
          targetId: body.id,
          metadata: { previousStatus: currentStatus, newStatus: body.status },
          createdAt: now,
        },
        { session },
      );
      changed = true;
    });
  } finally {
    await session.endSession();
  }
  return { ok: true, changed };
}

export function publicAdminUser(user: Document) {
  return {
    _id: String(user._id),
    name: user.name,
    phoneE164: user.phoneE164,
    shebamedId: user.shebamedId,
    role: user.role,
    status: user.status,
    professionalStatus: user.professionalStatus,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}
