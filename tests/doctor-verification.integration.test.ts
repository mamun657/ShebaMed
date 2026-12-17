import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import { db, setup, connection } from "../lib/db";
import { register } from "../lib/auth";
import {
  bmdcStatus,
  decideBmdcVerification,
  listVerifiedDoctors,
  requireVerifiedDoctor,
  reviewDoctor,
} from "../lib/doctor-verification";

const enabled = !!process.env.TEST_MONGODB_URI;
describe.skipIf(!enabled)("BMDC verification integration", () => {
  const adminId = String(new ObjectId());
  beforeAll(async () => {
    process.env.MONGODB_URI = process.env.TEST_MONGODB_URI;
    process.env.MONGODB_DB_NAME =
      "shebamed_test_" + randomBytes(6).toString("hex");
    process.env.AUTH_SECRET = randomBytes(32).toString("hex");
    await setup();
  });
  afterAll(async () => {
    if (enabled) {
      await (await db()).dropDatabase();
      await connection().close();
    }
  });
  const doctorInput = (suffix: string) => ({
    name: "Synthetic Doctor",
    phone: "017" + suffix.padStart(8, "1"),
    password: "SyntheticStrongPass!",
    confirmPassword: "SyntheticStrongPass!",
    role: "DOCTOR",
    consent: true,
    registrationNumber: "BMDC-" + suffix,
    specialization: "Synthetic medicine",
    workplace: "Synthetic hospital",
    credentialDetails: "Synthetic credentials for testing only",
  });

  it("rejects a duplicate BMDC number at registration", async () => {
    const d = await db();
    const first = await register(doctorInput("9001"));
    expect(first.id).toBeTruthy();
    await expect(
      register({ ...doctorInput("9001"), phone: "01799990002" }),
    ).rejects.toMatchObject({
      status: 409,
      message:
        "This BMDC registration number is already registered to another doctor account.",
    });
    await expect(
      register({
        ...doctorInput("9001"),
        phone: "01799990003",
        registrationNumber: "bmdc -9001",
      }),
    ).rejects.toMatchObject({ status: 409 });
    const profile = await d
      .collection("doctor_profiles")
      .findOne({ userId: first.id });
    expect(profile?.registrationNumberNormalized).toBe("BMDC-9001");
    expect(bmdcStatus(profile)).toBe("UNVERIFIED");
    const verifiedProfile = (userId: string) => ({
      userId,
      registrationNumber: "BMDC-DB-UNIQUE",
      registrationNumberNormalized: "BMDC-DB-UNIQUE",
      bmdcVerification: {
        status: "VERIFIED",
        registrationNumber: "BMDC-DB-UNIQUE",
        method: "MANUAL_BMDC_ONLINE_REGISTER",
        reference: "synthetic database uniqueness test",
        reason: null,
        decidedAt: new Date(),
        decidedBy: "synthetic-admin",
        automated: false,
      },
    });
    await d.collection("doctor_profiles").insertOne(verifiedProfile(String(new ObjectId())));
    await expect(
      d.collection("doctor_profiles").insertOne(verifiedProfile(String(new ObjectId()))),
    ).rejects.toMatchObject({ code: 11000 });
    await d.collection("doctor_profiles").deleteMany({});
    await d.collection("users").deleteMany({ role: "DOCTOR" });
  });

  it("enforces the full verify/approve/reject/reset lifecycle with audit rows", async () => {
    const d = await db();
    const reg = await register(doctorInput("7001"));
    const doctorId = reg.id;
    const profile = () =>
      d.collection("doctor_profiles").findOne({ userId: doctorId });
    const user = () =>
      d.collection("users").findOne({ _id: new ObjectId(doctorId) });
    const events = () =>
      d
        .collection("doctor_verification_events")
        .find({ doctorId })
        .sort({ createdAt: 1, _id: 1 })
        .toArray();
    const audits = () =>
      d.collection("audit_events").find({ targetId: doctorId }).toArray();
    const lastActions = async () => (await events()).map((e) => e.action);

    // approve before verify → 409
    await expect(
      reviewDoctor(d, adminId, { id: doctorId, decision: "APPROVED" }),
    ).rejects.toMatchObject({ status: 409 });
    expect((await user())?.professionalStatus).toBe("PENDING");

    // verify without attestation/method/reference → 400
    for (const bad of [
      { id: doctorId, decision: "VERIFY" },
      { id: doctorId, decision: "VERIFY", method: "MANUAL_BMDC_ONLINE_REGISTER" },
      {
        id: doctorId,
        decision: "VERIFY",
        method: "MANUAL_BMDC_ONLINE_REGISTER",
        reference: "checked the official register today",
      },
    ])
      await expect(
        decideBmdcVerification(d, adminId, bad),
      ).rejects.toMatchObject({ status: 400 });
    await expect(
      decideBmdcVerification(d, adminId, {
        id: doctorId,
        decision: "VERIFY",
        method: "MANUAL_BMDC_ONLINE_REGISTER",
        reference: "checked the official register today",
        attestation: false,
      }),
    ).rejects.toBeInstanceOf(Error);
    expect(await events()).toHaveLength(0);

    // verify → approve → gate passes
    await decideBmdcVerification(d, adminId, {
      id: doctorId,
      decision: "VERIFY",
      method: "MANUAL_BMDC_ONLINE_REGISTER",
      reference: "BMDC online register search for BMDC-7001",
      attestation: true,
    });
    expect(bmdcStatus(await profile())).toBe("VERIFIED");
    await expect(
      requireVerifiedDoctor(d, doctorId),
    ).rejects.toMatchObject({ status: 403 });
    await reviewDoctor(d, adminId, { id: doctorId, decision: "APPROVED" });
    expect((await user())?.professionalStatus).toBe("APPROVED");
    await expect(requireVerifiedDoctor(d, doctorId)).resolves.toBeTruthy();
    const listed = await listVerifiedDoctors(d);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      id: doctorId,
      name: "Synthetic Doctor",
      bmdcRegistrationNumber: "BMDC-7001",
    });
    expect(listed[0].bmdcVerification?.method).toBe(
      "MANUAL_BMDC_ONLINE_REGISTER",
    );
    for (const key of Object.keys(listed[0]))
      expect([
        "id",
        "name",
        "specialization",
        "workplace",
        "bmdcRegistrationNumber",
        "bmdcVerification",
        "feeBdt",
        "slotMinutes",
        "hasAvailability",
      ]).toContain(key);
    expect(Object.keys(listed[0].bmdcVerification ?? {}).sort()).toEqual([
      "decidedAt",
      "method",
    ]);

    // a legacy profile holding the same number cannot be verified → 409
    const otherId = String(new ObjectId());
    await d.collection("users").insertOne({
      _id: new ObjectId(otherId),
      name: "Legacy Doctor",
      role: "DOCTOR",
      status: "ACTIVE",
      professionalStatus: "PENDING",
      shebamedId: "DR-LEGACY-TEST",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await d.collection("doctor_profiles").insertOne({
      userId: otherId,
      registrationNumber: "BMDC-7001",
      // Deliberately omit registrationNumberNormalized to model a legacy profile.
      bmdcVerification: {
        status: "UNVERIFIED",
        registrationNumber: "BMDC-7001",
        method: null,
        reference: null,
        reason: null,
        decidedAt: null,
        decidedBy: null,
        automated: false,
      },
    });
    await expect(
      decideBmdcVerification(d, adminId, {
        id: otherId,
        decision: "VERIFY",
        method: "MANUAL_BMDC_CERTIFICATE_REVIEW",
        reference: "certificate copy reviewed and kept on file",
        attestation: true,
      }),
    ).rejects.toMatchObject({ status: 409 });

    // reject → professionalStatus REJECTED, gate 403, not listed
    await decideBmdcVerification(d, adminId, {
      id: doctorId,
      decision: "REJECT",
      reason: "Number not found in register",
    });
    expect((await user())?.professionalStatus).toBe("REJECTED");
    expect(bmdcStatus(await profile())).toBe("REJECTED");
    await expect(requireVerifiedDoctor(d, doctorId)).rejects.toMatchObject({
      status: 403,
    });
    expect(await listVerifiedDoctors(d)).toHaveLength(0);

    // reset → back to PENDING/UNVERIFIED
    await decideBmdcVerification(d, adminId, {
      id: doctorId,
      decision: "RESET",
      reason: "Number sent for re-check",
    });
    expect((await user())?.professionalStatus).toBe("PENDING");
    expect(bmdcStatus(await profile())).toBe("UNVERIFIED");

    // exactly one event per action, audit rows match
    const actions = await lastActions();
    expect(actions).toEqual([
      "BMDC_VERIFIED",
      "DOCTOR_APPROVED",
      "BMDC_REJECTED",
      "BMDC_RESET",
    ]);
    const auditActions = (await audits()).map((a) => a.action);
    for (const action of actions) expect(auditActions).toContain(action);
    const eventDocs = await events();
    for (const event of eventDocs) expect(event.automated).toBe(false);
    // events are append-only: the verify event kept its original contents
    expect(eventDocs[0]).toMatchObject({
      action: "BMDC_VERIFIED",
      previousStatus: "UNVERIFIED",
      newStatus: "VERIFIED",
      registrationNumber: "BMDC-7001",
      method: "MANUAL_BMDC_ONLINE_REGISTER",
      reference: "BMDC online register search for BMDC-7001",
    });
    await d.collection("doctor_profiles").deleteMany({});
    await d.collection("users").deleteMany({ role: "DOCTOR" });
  });
});
