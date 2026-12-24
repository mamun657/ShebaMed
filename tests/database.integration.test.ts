import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import {
  db,
  ensureDoctorRegistrationNormalizedIndex,
  setup,
} from "../lib/db";
import {
  cleanupTestDatabase,
  prepareTestDatabase,
} from "./helpers/test-database";
import {
  createSession,
  currentUser,
  register,
  recover,
  SESSION_COOKIE_NAME,
} from "../lib/auth";
import { createSharingCode, requestAccess, decideAccess } from "../lib/access";
import {
  allowedRecords,
  authorize,
  digest,
  listRecords,
} from "../lib/security";
const { cookieJar } = vi.hoisted(() => ({
  cookieJar: new Map<
    string,
    { value: string; options: Record<string, unknown> }
  >(),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const cookie = cookieJar.get(name);
      return cookie ? { value: cookie.value } : undefined;
    },
    set: (
      name: string,
      value: string,
      options: Record<string, unknown>,
    ) => cookieJar.set(name, { value, options }),
  }),
}));
const enabled = !!process.env.TEST_MONGODB_URI;
describe.skipIf(!enabled)("Real MongoDB replica-set integration", () => {
  beforeAll(async () => {
    await prepareTestDatabase();
    process.env.AUTH_SECRET = randomBytes(32).toString("hex");
  });
  afterAll(async () => {
    if (enabled) await cleanupTestDatabase();
  });
  const input = {
    name: "Synthetic Patient",
    phone: "01712345678",
    password: "SyntheticStrongPass!",
    confirmPassword: "SyntheticStrongPass!",
    role: "PATIENT",
    consent: true,
  };
  it("migrates a legacy non-unique doctor registration index without losing data", async () => {
    const d = await db();
    const doctorProfiles = d.collection("doctor_profiles");
    const legacy = d.collection("doctor_profiles_index_migration");
    const duplicates = d.collection("doctor_profiles_duplicate_index_migration");
    try {
      const currentIndex = (await doctorProfiles.listIndexes().toArray()).find(
        (index) =>
          index.key.registrationNumberNormalized === 1 &&
          index.unique === true,
      );
      if (!currentIndex) throw new Error("Unique doctor registration index is missing");
      await doctorProfiles.dropIndex(currentIndex.name);
      await doctorProfiles.createIndex({ registrationNumberNormalized: 1 });
      await setup();
      expect(
        (await doctorProfiles.listIndexes().toArray()).some(
          (index) =>
            index.key.registrationNumberNormalized === 1 &&
            index.unique === true &&
            index.partialFilterExpression?.registrationNumberNormalized?.$type ===
              "string",
        ),
      ).toBe(true);

      await legacy.createIndex({ registrationNumberNormalized: 1 });
      await legacy.insertOne({ registrationNumberNormalized: "BMDC-MIGRATION-1" });
      await ensureDoctorRegistrationNormalizedIndex(legacy);

      const migratedIndexes = await legacy.listIndexes().toArray();
      expect(
        migratedIndexes.some(
          (index) =>
            index.key.registrationNumberNormalized === 1 &&
            index.unique === true &&
            index.partialFilterExpression?.registrationNumberNormalized?.$type ===
              "string",
        ),
      ).toBe(true);
      expect(await legacy.countDocuments()).toBe(1);

      await duplicates.createIndex({ registrationNumberNormalized: 1 });
      await duplicates.insertMany([
        { registrationNumberNormalized: "BMDC-DUPLICATE" },
        { registrationNumberNormalized: "BMDC-DUPLICATE" },
      ]);
      await expect(
        ensureDoctorRegistrationNormalizedIndex(duplicates),
      ).rejects.toThrow("duplicate registration numbers");
      expect(await duplicates.countDocuments()).toBe(2);
      expect(
        (await duplicates.listIndexes().toArray()).some(
          (index) =>
            index.key.registrationNumberNormalized === 1 &&
            index.unique !== true,
        ),
      ).toBe(true);
    } finally {
      await Promise.all([legacy.drop(), duplicates.drop()]);
    }
  });
  it("enforces duplicate phone uniqueness under concurrent registration", async () => {
    const results = await Promise.allSettled([
      register(input),
      register({ ...input, phone: "+8801712345678" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await (await db()).collection("users").countDocuments()).toBe(1);
  });
  it("consumes recovery codes once and invalidates all sessions", async () => {
    cookieJar.clear();
    const r = await register({ ...input, phone: "01712345679" });
    await createSession(r.id);
    const d = await db();
    await d
      .collection("sessions")
      .insertOne({
        userId: r.id,
        tokenHash: "synthetic",
        expiresAt: new Date(Date.now() + 60000),
      });
    await recover(
      "01712345679",
      r.recoveryCodes[0],
      "ChangedSyntheticPassword!",
    );
    expect(
      await d.collection("sessions").countDocuments({ userId: r.id }),
    ).toBe(0);
    await expect(currentUser()).rejects.toThrow("Your session has expired");
    await expect(
      recover("01712345679", r.recoveryCodes[0], "ChangedAgainSynthetic!"),
    ).rejects.toThrow();
    cookieJar.clear();
  });
  it("hashes and rotates one device session while permitting another device", async () => {
    cookieJar.clear();
    const r = await register({ ...input, phone: "01712345682" });
    const d = await db();

    await createSession(r.id);
    const firstCookie = cookieJar.get(SESSION_COOKIE_NAME)!;
    const firstHash = digest(firstCookie.value);
    const firstSession = await d
      .collection("sessions")
      .findOne({ tokenHash: firstHash });

    if (!firstSession) throw new Error("Session was not persisted");
    expect(firstSession.userId).toBe(r.id);
    expect(firstSession.tokenHash).toBe(firstHash);
    expect(
      firstSession.expiresAt.getTime() - firstSession.createdAt.getTime(),
    ).toBe(7 * 24 * 60 * 60 * 1000);
    expect(firstCookie.options).toMatchObject({
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      expires: firstSession.expiresAt,
    });
    await expect(currentUser()).resolves.toMatchObject({
      _id: new ObjectId(r.id),
      role: "PATIENT",
    });
    for (const hours of [24, 48, 72]) {
      await expect(
        currentUser(
          new Date(firstSession.createdAt.getTime() + hours * 60 * 60 * 1000),
        ),
      ).resolves.toMatchObject({ _id: new ObjectId(r.id) });
    }
    await expect(currentUser(firstSession.expiresAt)).rejects.toThrow(
      "Your session has expired",
    );

    await createSession(r.id);
    const rotatedCookie = cookieJar.get(SESSION_COOKIE_NAME)!;
    expect(rotatedCookie.value).not.toBe(firstCookie.value);
    expect(
      await d.collection("sessions").findOne({ tokenHash: firstHash }),
    ).toBeNull();
    await expect(currentUser()).resolves.toMatchObject({
      _id: new ObjectId(r.id),
    });

    cookieJar.delete(SESSION_COOKIE_NAME);
    await createSession(r.id);
    expect(
      await d.collection("sessions").countDocuments({ userId: r.id }),
    ).toBe(2);
    const otherDevice = cookieJar.get(SESSION_COOKIE_NAME)!;
    await d.collection("sessions").updateOne(
      { tokenHash: digest(otherDevice.value) },
      { $set: { expiresAt: new Date(0) } },
    );
    await expect(currentUser()).rejects.toThrow("Your session has expired");
    cookieJar.clear();
  });
  it("rejects an otherwise valid session after the account is suspended", async () => {
    cookieJar.clear();
    const r = await register({ ...input, phone: "01712345683" });
    await createSession(r.id);
    await (await db())
      .collection("users")
      .updateOne({ _id: new ObjectId(r.id) }, { $set: { status: "SUSPENDED" } });

    await expect(currentUser()).rejects.toThrow("Account is unavailable");
    cookieJar.clear();
  });
  it("requires approval, applies selected scope, then rejects revoked and expired grants", async () => {
    const p = await register({ ...input, phone: "01712345680" }),
      dr = await register({
        ...input,
        name: "Synthetic Doctor",
        phone: "01712345681",
        role: "DOCTOR",
        registrationNumber: "DEMO",
        specialization: "General",
        workplace: "Synthetic clinic",
        credentialDetails: "Synthetic credentials",
      });
    const d = await db();
    await d
      .collection("users")
      .updateOne(
        { _id: new ObjectId(dr.id) },
        { $set: { professionalStatus: "APPROVED" } },
      );
    // Doctor Access now also requires a manually BMDC-verified registration
    await d.collection("doctor_profiles").updateOne(
      { userId: dr.id },
      {
        $set: {
          bmdcVerification: {
            status: "VERIFIED",
            registrationNumber: "DEMO",
            method: "MANUAL_BMDC_ONLINE_REGISTER",
            reference: "test",
            reason: null,
            decidedAt: new Date(),
            decidedBy: "test-admin",
            automated: false,
          },
        },
      },
    );
    const patient = (await d
        .collection("users")
        .findOne({ _id: new ObjectId(p.id) }))!,
      doctor = (await d
        .collection("users")
        .findOne({ _id: new ObjectId(dr.id) }))!;
    const record = await d
      .collection("medical_documents")
      .insertOne({
        patientId: p.id, category: "LAB", filename: "synthetic.pdf",
        pageTexts: [{ page: 1, text: "Synthetic OCR text" }],
        extracted: { medications: ["Synthetic medicine"], observations: [{ test: "test" }] },
      });
    const selected = { _id: record.insertedId, category: "LAB" };
    const { code } = await createSharingCode(patient);
    await requestAccess(doctor, code);
    await expect(requestAccess(doctor, code)).rejects.toThrow();
    await expect(
      authorize(doctor, p.id, "READ_RECORDS", selected),
    ).rejects.toThrow();
    const request = (await d
      .collection("doctor_access_requests")
      .findOne({ patientId: p.id }))!;
    expect(request).toMatchObject({
      doctorName: doctor.name,
      doctorShebamedId: doctor.shebamedId,
      doctorBmdcNumber: "DEMO",
      doctorVerificationStatus: "VERIFIED",
      requestedCapabilities: ["READ_RECORDS", "QUERY_MEDICAL_HISTORY"],
    });
    await expect(
      decideAccess(patient, {
        requestId: String(request._id),
        decision: "APPROVE",
        minutes: 30,
        scope: "ALL",
        documentIds: [],
        capabilities: ["CREATE_OUTPATIENT_ENCOUNTER"],
      }),
    ).rejects.toMatchObject({ status: 400 });
    await decideAccess(patient, {
      requestId: String(request._id),
      decision: "APPROVE",
      minutes: 30,
      scope: "SELECTED",
      documentIds: [String(record.insertedId)],
      capabilities: ["READ_RECORDS"],
    });
    await expect(
      authorize(doctor, p.id, "READ_RECORDS", selected),
    ).resolves.toBeUndefined();
    await expect(
      authorize(doctor, p.id, "READ_RECORDS", {
        _id: new ObjectId(),
        category: "LAB",
      }),
    ).rejects.toThrow();
    await expect(
      authorize(doctor, p.id, "CREATE_OUTPATIENT_ENCOUNTER"),
    ).rejects.toThrow();
    await d.collection("medical_documents").insertMany([
      { patientId: p.id, category: "LAB", filename: "unshared.pdf" },
      { patientId: "different-patient", category: "LAB", filename: "different.pdf" },
    ]);
    const sharedList = await listRecords(doctor, p.id);
    expect(sharedList).toHaveLength(1);
    expect(sharedList[0]).toMatchObject({ ...selected, filename: "synthetic.pdf" });
    expect(sharedList[0].extracted).toEqual({ medications: ["Synthetic medicine"] });
    expect(sharedList[0]).not.toHaveProperty("pageTexts");
    expect(await listRecords(patient, p.id)).toHaveLength(2);
    expect(await allowedRecords(patient, p.id)).toContainEqual(
      expect.objectContaining({ _id: selected._id, pageTexts: [{ page: 1, text: "Synthetic OCR text" }] }),
    );
    await expect(listRecords(patient, "different-patient")).rejects.toThrow();
    await d
      .collection("doctor_access_grants")
      .updateMany({ patientId: p.id }, { $set: { revokedAt: new Date() } });
    await expect(
      authorize(doctor, p.id, "READ_RECORDS", selected),
    ).rejects.toThrow();
    await expect(listRecords(doctor, p.id)).rejects.toThrow();
    await d
      .collection("doctor_access_grants")
      .updateMany(
        { patientId: p.id },
        { $set: { revokedAt: null, expiresAt: new Date(0) } },
      );
    await expect(
      authorize(doctor, p.id, "READ_RECORDS", selected),
    ).rejects.toThrow();
  });
});
