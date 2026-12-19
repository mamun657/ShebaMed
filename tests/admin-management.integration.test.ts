import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import { adminChangeUserStatus, adminCreateUser, adminDeleteUser, adminEditUser } from "../lib/admin-users";
import { connection, db, setup } from "../lib/db";
import { decideBmdcVerification, reopenDoctorReview, reviewDoctor } from "../lib/doctor-verification";
import { reviewPharmacy } from "../lib/pharmacy-verification";
import { presenceStats } from "../lib/presence";

const enabled = Boolean(process.env.TEST_MONGODB_URI);
describe.skipIf(!enabled)("isolated admin management integration", () => {
  const adminId = String(new ObjectId());
  let suffix = "";
  const phone = () => `017${String(Number(suffix) + Math.floor(Math.random() * 80000)).slice(-8).padStart(8, "0")}`;

  beforeAll(async () => {
    process.env.MONGODB_URI = process.env.TEST_MONGODB_URI;
    process.env.MONGODB_DB_NAME =
      "shebamed_admin_test_" + randomBytes(6).toString("hex");
    process.env.AUTH_SECRET = randomBytes(32).toString("hex");
    suffix = String(randomBytes(3).readUIntBE(0, 3)).slice(-8).padStart(8, "0");
    await setup();
  });

  afterAll(async () => {
    if (enabled) {
      await (await db()).dropDatabase();
      await connection().close();
    }
  });

  const createInput = (role: "PATIENT" | "DOCTOR" | "PHARMACY", mobile = phone()) => ({
    name: `Synthetic ${role}`,
    phone: mobile,
    password: "SyntheticAdminAccountPass!",
    confirmPassword: "SyntheticAdminAccountPass!",
    role,
    ...(role === "DOCTOR"
      ? {
          registrationNumber: `BMDC-${randomBytes(3).toString("hex")}`,
          specialization: "Synthetic medicine",
          workplace: "Synthetic hospital",
          credentialDetails: "Synthetic details only",
        }
      : {}),
    ...(role === "PHARMACY"
      ? {
          pharmacyName: "Synthetic pharmacy",
          registrationNumber: `SYN-PH-${randomBytes(3).toString("hex")}`,
          address: "Synthetic address",
          credentialDetails: "Synthetic license details",
        }
      : {}),
  });

  it("creates every supported role without exposing stored password hashes", async () => {
    const d = await db();
    for (const role of ["PATIENT", "DOCTOR", "PHARMACY"] as const) {
      const result = await adminCreateUser(d, adminId, createInput(role));
      expect(result.user).not.toHaveProperty("passwordHash");
      expect(result.user).toMatchObject({
        role,
        status: "ACTIVE",
        phoneE164: expect.stringMatching(/^\+8801/),
      });
      const stored = await d
        .collection("users")
        .findOne({ _id: new ObjectId(result.id) });
      expect(stored?.passwordHash).not.toBe("SyntheticAdminAccountPass!");
      expect(stored?.createdByAdminId).toBe(adminId);
      if (role !== "PATIENT")
        expect(stored?.professionalStatus).toBe("PENDING");
    }
  });

  it("rejects duplicate mobile numbers before creating another account", async () => {
    const d = await db();
    const input = createInput("PATIENT");
    await adminCreateUser(d, adminId, input);
    await expect(
      adminCreateUser(d, adminId, { ...input, name: "Synthetic duplicate" }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("keeps doctor account approval independent from BMDC verification", async () => {
    const d = await db();
    const input = createInput("DOCTOR");
    const created = await adminCreateUser(d, adminId, input);
    await reviewDoctor(d, adminId, { id: created.id, decision: "APPROVED" });
    await reviewDoctor(d, adminId, { id: created.id, decision: "APPROVED" });
    let stored = await d
      .collection("users")
      .findOne({ _id: new ObjectId(created.id) });
    expect(stored?.professionalStatus).toBe("APPROVED");
    await expect(
      reviewDoctor(d, adminId, {
        id: created.id,
        decision: "REJECTED",
        reason: "Reject without reopening",
      }),
    ).rejects.toMatchObject({ status: 409 });

    const profile = await d
      .collection("doctor_profiles")
      .findOne({ userId: created.id });
    await decideBmdcVerification(d, adminId, {
      id: created.id,
      decision: "VERIFY",
      method: "MANUAL_BMDC_ONLINE_REGISTER",
      reference: "Synthetic manual BMDC evidence",
      attestation: true,
    });
    await decideBmdcVerification(d, adminId, {
      id: created.id,
      decision: "VERIFY",
      method: "MANUAL_BMDC_ONLINE_REGISTER",
      reference: "Synthetic duplicate verification",
      attestation: true,
    });
    const events = await d
      .collection("doctor_verification_events")
      .find({ doctorId: created.id })
      .toArray();
    expect(events.filter((event) => event.action === "BMDC_VERIFIED")).toHaveLength(1);
    stored = await d
      .collection("users")
      .findOne({ _id: new ObjectId(created.id) });
    expect(stored?.professionalStatus).toBe("APPROVED");
    const verifiedProfile = await d
      .collection("doctor_profiles")
      .findOne({ userId: created.id });
    expect(verifiedProfile?.bmdcVerification).toMatchObject({
      status: "VERIFIED",
      decidedBy: adminId,
      reference: "Synthetic manual BMDC evidence",
    });
    expect(profile?.bmdcVerification).toMatchObject({ status: "UNVERIFIED" });

    await decideBmdcVerification(d, adminId, {
      id: created.id,
      decision: "RESET",
      reason: "Synthetic verification reset reason",
    });
    stored = await d
      .collection("users")
      .findOne({ _id: new ObjectId(created.id) });
    expect(stored?.professionalStatus).toBe("APPROVED");
  });

  it("requires explicit reopening and records pharmacy transitions once", async () => {
    const d = await db();
    const created = await adminCreateUser(
      d,
      adminId,
      createInput("PHARMACY"),
    );
    const approve = { id: created.id, decision: "APPROVED" };
    await reviewPharmacy(d, adminId, approve);
    await reviewPharmacy(d, adminId, approve);
    await expect(
      reviewPharmacy(d, adminId, {
        id: created.id,
        decision: "REJECTED",
        reason: "Cannot change without reopening",
      }),
    ).rejects.toMatchObject({ status: 409 });
    await reviewPharmacy(d, adminId, {
      id: created.id,
      decision: "REOPENED",
      reason: "Synthetic reopening reason",
    });
    await reviewPharmacy(d, adminId, {
      id: created.id,
      decision: "REJECTED",
      reason: "Synthetic rejection reason",
    });
    const events = await d
      .collection("audit_events")
      .find({ targetId: created.id, action: /^PHARMACY_/ })
      .sort({ createdAt: 1 })
      .toArray();
    expect(events.map((event) => event.action)).toEqual([
      "PHARMACY_APPROVED",
      "PHARMACY_REOPENED",
      "PHARMACY_REJECTED",
    ]);
  });

  it("preserves profile fields on partial edit and revokes sessions on suspend/delete", async () => {
    const d = await db();
    const doctor = await adminCreateUser(d, adminId, createInput("DOCTOR"));
    await adminEditUser(d, adminId, {
      id: doctor.id,
      name: "Synthetic Edited Doctor",
      phone: phone(),
      specialization: "Edited synthetic specialization",
    });
    const profile = await d
      .collection("doctor_profiles")
      .findOne({ userId: doctor.id });
    expect(profile?.workplace).toBe("Synthetic hospital");
    expect(profile?.specialization).toBe("Edited synthetic specialization");

    const patient = await adminCreateUser(d, adminId, createInput("PATIENT"));
    await d.collection("sessions").insertOne({
      userId: patient.id,
      tokenHash: "synthetic-session-hash",
      expiresAt: new Date(Date.now() + 60_000),
    });
    await adminChangeUserStatus(d, adminId, {
      id: patient.id,
      status: "SUSPENDED",
    });
    expect(
      await d.collection("sessions").countDocuments({ userId: patient.id }),
    ).toBe(0);
    await adminChangeUserStatus(d, adminId, { id: patient.id, status: "ACTIVE" });
    await adminDeleteUser(d, adminId, patient.id, "Synthetic deletion test");
    const deleted = await d
      .collection("users")
      .findOne({ _id: new ObjectId(patient.id) });
    expect(deleted?.status).toBe("DELETED");
    await expect(
      adminChangeUserStatus(d, adminId, { id: patient.id, status: "ACTIVE" }),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      await d
        .collection("audit_events")
        .countDocuments({ targetId: patient.id, action: "ACCOUNT_SOFT_DELETED" }),
    ).toBe(1);
  });

  it("prevents self-deletion and requires a reason to reopen doctor review", async () => {
    const d = await db();
    await d.collection("users").insertOne({
      _id: new ObjectId(adminId),
      role: "ADMIN",
      status: "ACTIVE",
    });
    await expect(
      adminDeleteUser(d, adminId, adminId, "Self delete"),
    ).rejects.toMatchObject({ status: 400 });
    const doctor = await adminCreateUser(d, adminId, createInput("DOCTOR"));
    await reviewDoctor(d, adminId, {
      id: doctor.id,
      decision: "APPROVED",
    });
    await expect(
      reopenDoctorReview(d, adminId, { id: doctor.id, reason: "x" }),
    ).rejects.toThrow();
    await reopenDoctorReview(d, adminId, {
      id: doctor.id,
      reason: "Synthetic reopening reason",
    });
    const reopened = await d
      .collection("users")
      .findOne({ _id: new ObjectId(doctor.id) });
    expect(reopened?.professionalStatus).toBe("REOPENED");
  });

  it("keeps duplicate legacy presence rows without blocking schema setup or double-counting", async () => {
    const d = await db();
    const user = await adminCreateUser(d, adminId, createInput("PATIENT"));
    const userId = user.id;
    const now = new Date();
    await d.collection("presence").insertMany([
      { userId, role: "PATIENT", lastSeenAt: now },
      { userId, role: "PATIENT", lastSeenAt: now },
    ]);

    await expect(setup()).resolves.toBeUndefined();
    await expect(presenceStats(d)).resolves.toMatchObject({
      total: 1,
      patients: 1,
    });
    await expect(
      d.collection("presence").countDocuments({ userId }),
    ).resolves.toBe(2);
  });
});
