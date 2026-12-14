import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import { db, setup, connection } from "../lib/db";
import { register } from "../lib/auth";
import {
  decideBmdcVerification,
  reviewDoctor,
} from "../lib/doctor-verification";
import {
  amendPrescription,
  cancelPrescription,
  createPrescriptionDraft,
  issuePrescription,
} from "../lib/prescriptions";
import { queryHistory } from "../lib/rag";

const enabled = !!process.env.TEST_MONGODB_URI;
const adminId = String(new ObjectId());

const patientInput = (suffix: string) => ({
  name: "Synthetic Patient",
  phone: "016" + suffix.padStart(8, "2"),
  password: "SyntheticStrongPass!",
  confirmPassword: "SyntheticStrongPass!",
  role: "PATIENT",
  consent: true,
});
const doctorInput = (suffix: string) => ({
  name: "Synthetic Doctor",
  phone: "017" + suffix.padStart(8, "3"),
  password: "SyntheticStrongPass!",
  confirmPassword: "SyntheticStrongPass!",
  role: "DOCTOR",
  consent: true,
  registrationNumber: "BMDC-" + suffix,
  specialization: "Synthetic medicine",
  workplace: "Synthetic hospital",
  credentialDetails: "Synthetic credentials for testing only",
});

const med = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  genericName: "",
  brandName: "",
  strength: "500 mg",
  dose: "1 tablet",
  route: "Oral",
  frequency: "1+0+1",
  duration: "5 days",
  quantity: "",
  instructions: "After food",
  refills: null,
  ...extra,
});

const rxId = (doc: unknown) => String((doc as { _id: ObjectId })._id);

const draftInput = {
  clinical: {
    chiefComplaint: "Fever and cough for two days",
    assessment: "Upper respiratory tract infection",
    advice: "Warm saline gargle",
    followUp: "Review in 5 days",
  },
  medicines: [
    med("Paracetamol"),
    med("Cetirizine", { strength: "10 mg", frequency: "0+0+1" }),
  ],
};

async function newAppointment(patientId: string, doctorId: string) {
  const now = new Date();
  const result = await (await db()).collection("appointments").insertOne({
    patientId,
    doctorId,
    startAt: new Date(now.getTime() - 60000),
    endAt: new Date(now.getTime() + 600000),
    status: "IN_PROGRESS",
    reason: "Synthetic",
    feeBdt: 500,
    idempotencyKey: null,
    createdAt: now,
    updatedAt: now,
  });
  return String(result.insertedId);
}

describe.skipIf(!enabled)("rag prescription integration", () => {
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

  const patient = async (suffix: string) => {
    const reg = await register(patientInput(suffix));
    return {
      id: reg.id,
      user: (await (await db())
        .collection("users")
        .findOne({ _id: new ObjectId(reg.id) }))!,
    };
  };
  const verifiedDoctor = async (suffix: string) => {
    const reg = await register(doctorInput(suffix));
    await decideBmdcVerification(await db(), adminId, {
      id: reg.id,
      decision: "VERIFY",
      method: "MANUAL_BMDC_ONLINE_REGISTER",
      reference: "BMDC online register search for BMDC-" + suffix,
      attestation: true,
    });
    await reviewDoctor(await db(), adminId, {
      id: reg.id,
      decision: "APPROVED",
    });
    return {
      id: reg.id,
      user: (await (await db())
        .collection("users")
        .findOne({ _id: new ObjectId(reg.id) }))!,
    };
  };

  const issueRx = async (pat: { id: string }, doctor: { id: string; user: unknown }) => {
    const appointmentId = await newAppointment(pat.id, doctor.id);
    const draft = await createPrescriptionDraft(
      await db(),
      doctor.user as never,
      appointmentId,
      draftInput,
    );
    return issuePrescription(
      await db(),
      doctor.user as never,
      rxId(draft as unknown),
      { attestation: true },
    );
  };

  it("answers the sample questions verbatim with CLINICIAN_AUTHORED sources", async () => {
    const doctor = await verifiedDoctor("9301");
    const pat = await patient("9302");
    await issueRx(pat, doctor);
    // Drafts never reach documents — nothing else needed.

    const ask = (q: string) => queryHistory(pat.user, pat.id, q, "English");

    const list = await ask("Which medicines did my doctor prescribe?");
    expect(list.usedModel).toBe(false);
    expect(list.answer).toContain("Paracetamol");
    expect(list.answer).toContain("Cetirizine");
    expect(list.answer).toContain("1+0+1");
    expect(list.answer).toContain("5 days");
    expect(list.answer).toContain("Synthetic Doctor");
    expect(list.sources[0]).toMatchObject({
      documentSource: "TELEMEDICINE_PRESCRIPTION",
      verification: "CLINICIAN_AUTHORED",
    });

    expect((await ask("Show my latest prescription")).answer).toContain("Paracetamol");
    expect((await ask("What medicines were prescribed during my last consultation?")).answer).toContain("Cetirizine");
    expect((await ask("What is the strength of Paracetamol?")).answer).toContain("500 mg");
    expect((await ask("How many times should I take Paracetamol according to my prescription?")).answer).toContain("1+0+1");
    const duration = await ask("For how many days did the doctor prescribe it?");
    expect(duration.answer).toContain("5 days");
    const instructions = await ask("What instructions did my doctor give?");
    expect(instructions.answer).toContain("Warm saline gargle");
    expect(instructions.answer).toContain("Review in 5 days");
    const who = await ask("Which doctor issued this prescription?");
    expect(who.answer).toContain("Synthetic Doctor");
    expect(who.answer).toContain("BMDC-9301");
    expect((await ask("When was this prescription issued?")).answer).toContain("Bangladesh time");
    const reason = await ask("What is the recorded reason for this prescription?");
    expect(reason.answer).toContain("Fever and cough for two days");
    expect(reason.answer).toContain("Upper respiratory tract infection");

    // Safety answers are exact and never call the model.
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    try {
      const safety = await ask("Should I stop Paracetamol?");
      expect(safety.answer).toContain(
        "I can't advise starting, stopping, skipping or changing a medicine.",
      );
      expect(safety.answer).toContain("For reference, your prescription says:");
      expect(safety.answer).toContain("Paracetamol");
      const info = await ask("side effects of cetirizine");
      expect(info.answer).toContain("verified medicine-information source");
      const alcohol = await ask("Can I take Paracetamol with alcohol?");
      expect(alcohol.answer).toContain("verified medicine-information source");
    } finally {
      vi.unstubAllGlobals();
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it("honors authorization, amendments, cancellations and uploaded records", async () => {
    const d = await db();
    const doctor = await verifiedDoctor("9401");
    const pat = await patient("9402");
    const issued = await issueRx(pat, doctor);
    const ask = (user: unknown, q: string) =>
      queryHistory(user as never, pat.id, q, "English");

    // Another patient → no access to this patient's evidence.
    const outsider = await patient("9403");
    await expect(ask(outsider.user, "Show my latest prescription")).rejects.toMatchObject({ status: 403 });

    // Doctors only through grants.
    const other = await verifiedDoctor("9404");
    await expect(ask(other.user, "Show my latest prescription")).rejects.toMatchObject({ status: 403 });
    const grantDoc = {
      patientId: pat.id,
      doctorId: other.id,
      scope: "ALL",
      documentIds: [],
      capabilities: ["QUERY_MEDICAL_HISTORY"],
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 600_000),
      revokedAt: null,
    };
    const grant = await d.collection("doctor_access_grants").insertOne(grantDoc);
    const granted = await ask(other.user, "Show my latest prescription");
    expect(granted.answer).toContain("patient's digital prescription");
    expect(granted.answer).toContain("Paracetamol");
    await d.collection("doctor_access_grants").updateOne(
      { _id: grant.insertedId },
      { $set: { revokedAt: new Date() } },
    );
    await expect(ask(other.user, "Show my latest prescription")).rejects.toMatchObject({ status: 403 });

    // Unverified doctor never reaches evidence, grant or not.
    const pending = await register(doctorInput("9405"));
    const pendingUser = (await d
      .collection("users")
      .findOne({ _id: new ObjectId(pending.id) }))!;
    await d.collection("doctor_access_grants").insertOne({
      patientId: pat.id,
      doctorId: pending.id,
      scope: "ALL",
      documentIds: [],
      capabilities: ["QUERY_MEDICAL_HISTORY"],
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 600_000),
      revokedAt: null,
    });
    await expect(ask(pendingUser, "Show my latest prescription")).rejects.toMatchObject({ status: 403 });

    // Amend → issue v2 → only v2 is current; the note mentions the replacement.
    const v2 = await amendPrescription(d, doctor.user as never, rxId(issued), {
      reason: "Adjusted dose after review",
    });
    await issuePrescription(d, doctor.user as never, rxId(v2 as unknown), {
      attestation: true,
    });
    const afterAmend = await ask(pat.user, "Show my latest prescription");
    expect(afterAmend.answer).toContain("An earlier version");

    // Cancel v2 → nothing current; cancelled is not used as instructions.
    const v2Issued = await d.collection("prescriptions").findOne({ version: 2, status: "ISSUED" });
    await cancelPrescription(d, doctor.user as never, String(v2Issued!._id), {
      reason: "Patient reported allergy",
    });
    const afterCancel = await ask(pat.user, "Show my latest prescription");
    expect(afterCancel.answer).toContain("no prescriptions issued by a doctor");
    expect(afterCancel.answer).not.toContain("1+0+1");

    // Uploaded OCR document mentioning the same medicine → labelled uploaded.
    await d.collection("medical_documents").insertOne({
      patientId: pat.id,
      title: "Old prescription scan",
      filename: "scan.pdf",
      category: "PRESCRIPTION",
      reportDate: "2025-01-01",
      status: "COMPLETED",
      verification: "PATIENT_CONFIRMED",
      confirmed: {
        prescription: {
          medicines: [
            {
              name: "Amoxicillin",
              strength: "250 mg",
              review: "PATIENT_ENTERED",
            },
          ],
        },
      },
      createdAt: new Date(),
    });
    const uploaded = await ask(pat.user, "What is the strength of Amoxicillin?");
    expect(uploaded.answer).toContain("Amoxicillin");
    expect(uploaded.answer).toContain("uploaded document");
    expect(uploaded.answer).toContain("not issued through ShebaMed");
  });
});
