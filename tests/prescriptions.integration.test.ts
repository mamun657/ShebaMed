import { describe, it, expect, beforeAll, afterAll } from "vitest";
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
  appointmentPrescriptions,
  cancelPrescription,
  createPrescriptionDraft,
  deletePrescriptionDraft,
  getPrescription,
  issuePrescription,
  listPrescriptions,
  updatePrescriptionDraft,
} from "../lib/prescriptions";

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

const rxId = (doc: unknown) => String((doc as { _id: ObjectId })._id);

const draftInput = {
  clinical: {
    chiefComplaint: "Fever and cough for two days",
    assessment: "Upper respiratory tract infection",
    advice: "Fluids and rest",
    followUp: "Review in 5 days",
  },
  medicines: [
    {
      name: "Paracetamol",
      genericName: "Acetaminophen",
      brandName: "",
      strength: "500 mg",
      dose: "1 tablet",
      route: "Oral",
      frequency: "1+0+1",
      duration: "5 days",
      quantity: "",
      instructions: "After food",
      refills: null,
    },
  ],
};

async function newAppointment(patientId: string, doctorId: string, status = "IN_PROGRESS") {
  const now = new Date();
  const doc = {
    patientId,
    doctorId,
    startAt: new Date(now.getTime() - 60000),
    endAt: new Date(now.getTime() + 600000),
    status,
    reason: "Synthetic",
    feeBdt: 500,
    idempotencyKey: null,
    createdAt: now,
    updatedAt: now,
  };
  const result = await (await db()).collection("appointments").insertOne(doc);
  return String(result.insertedId);
}

describe.skipIf(!enabled)("prescriptions integration", () => {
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

  it("draft → issue writes prescription, document, chunk, audit, notification", async () => {
    const d = await db();
    const doctor = await verifiedDoctor("9101");
    const pat = await patient("9102");
    const appointmentId = await newAppointment(pat.id, doctor.id);

    const draft = await createPrescriptionDraft(
      d,
      doctor.user,
      appointmentId,
      draftInput,
    );
    expect(draft.status).toBe("DRAFT");
    expect(draft.prescriptionNumber).toMatch(/^RX-\d{8}-[0-9A-Z]{6}$/);
    expect(draft.doctorSnapshot.bmdcRegistrationNumber).toBe("BMDC-9101");

    // Second draft for the same appointment → 409.
    await expect(
      createPrescriptionDraft(d, doctor.user, appointmentId, draftInput),
    ).rejects.toMatchObject({ status: 409 });

    // Draft invisible to the patient.
    expect(
      await appointmentPrescriptions(d, pat.user, appointmentId),
    ).toHaveLength(0);
    await expect(
      getPrescription(d, pat.user, rxId(draft)),
    ).rejects.toMatchObject({ status: 404 });

    // Patient cannot write.
    await expect(
      updatePrescriptionDraft(d, pat.user, rxId(draft), draftInput),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      issuePrescription(d, pat.user, rxId(draft), { attestation: true }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      deletePrescriptionDraft(d, pat.user, rxId(draft)),
    ).rejects.toMatchObject({ status: 403 });

    const issued = await issuePrescription(d, doctor.user, rxId(draft), {
      attestation: true,
    });
    expect(issued.status).toBe("ISSUED");
    expect(String(issued.documentId)).toBeTruthy();
    expect(issued.contentHash).toMatch(/^[0-9a-f]{64}$/);

    const doc = await d
      .collection("medical_documents")
      .findOne({ _id: new ObjectId(String(issued.documentId)) });
    expect(doc).toMatchObject({
      verification: "CLINICIAN_AUTHORED",
      documentSource: "TELEMEDICINE_PRESCRIPTION",
      status: "COMPLETED",
      category: "PRESCRIPTION",
    });
    expect(doc!.issuedPrescription.status).toBe("ISSUED");
    const chunk = await d
      .collection("document_chunks")
      .findOne({ documentId: String(issued.documentId) });
    expect(chunk!.text).toContain("Paracetamol");
    const audit = await d
      .collection("audit_events")
      .findOne({ action: "PRESCRIPTION_ISSUED" });
    expect(audit).toBeTruthy();
    const notif = await d
      .collection("medication_notifications")
      .findOne({ kind: "PRESCRIPTION_ISSUED", patientId: pat.id });
    expect(notif).toBeTruthy();

    // Issued content is immutable.
    await expect(
      updatePrescriptionDraft(d, doctor.user, rxId(draft), draftInput),
    ).rejects.toMatchObject({ status: 409 });

    // Amend → new draft → issue → old becomes AMENDED + linked documents.
    const v2 = await amendPrescription(d, doctor.user, rxId(draft), {
      reason: "Adjusted dose after review",
    });
    expect(v2.status).toBe("DRAFT");
    expect(v2.version).toBe(2);
    const issued2 = await issuePrescription(d, doctor.user, rxId(v2), {
      attestation: true,
    });
    const old = await d
      .collection("prescriptions")
      .findOne({ _id: new ObjectId(rxId(draft)) });
    expect(old!.status).toBe("AMENDED");
    expect(old!.supersededById).toBe(rxId(v2));
    const oldDoc = await d
      .collection("medical_documents")
      .findOne({ _id: new ObjectId(String(issued.documentId)) });
    expect(oldDoc!.issuedPrescription.status).toBe("AMENDED");
    expect(oldDoc!.issuedPrescription.supersededByDocumentId).toBe(
      issued2.documentId,
    );
    const notif2 = await d
      .collection("medication_notifications")
      .findOne({ kind: "PRESCRIPTION_ISSUED", title: /amended/i });
    expect(notif2).toBeTruthy();

    // Cancel v2 → CANCELLED + document status.
    const cancelled = await cancelPrescription(d, doctor.user, rxId(issued2), {
      reason: "Patient reported allergy",
    });
    expect(cancelled.status).toBe("CANCELLED");
    const doc2 = await d
      .collection("medical_documents")
      .findOne({ _id: new ObjectId(issued2.documentId) });
    expect(doc2!.issuedPrescription.status).toBe("CANCELLED");

    // Patient sees non-drafts; another patient sees nothing.
    const list = await listPrescriptions(d, pat.user);
    expect(list.map((p) => p.version).sort()).toEqual([1, 2]);
    const other = await patient("9103");
    await expect(
      getPrescription(d, other.user, rxId(draft)),
    ).rejects.toMatchObject({ status: 404 });
    expect(await listPrescriptions(d, other.user)).toHaveLength(0);
  });

  it("refuses unverified/other doctors and non-consultation appointments", async () => {
    const d = await db();
    const doctor = await verifiedDoctor("9201");
    const otherDoctor = await verifiedDoctor("9202");
    const unverifiedReg = await register(doctorInput("9203"));
    const unverified = (await d
      .collection("users")
      .findOne({ _id: new ObjectId(unverifiedReg.id) }))!;
    const pat = await patient("9204");
    const appointmentId = await newAppointment(pat.id, doctor.id, "CONFIRMED");

    await expect(
      createPrescriptionDraft(d, doctor.user, appointmentId, draftInput),
    ).rejects.toMatchObject({ status: 409 }); // not in progress/completed

    const activeId = await newAppointment(pat.id, doctor.id);
    const draft = await createPrescriptionDraft(
      d,
      doctor.user,
      activeId,
      draftInput,
    );
    await expect(
      createPrescriptionDraft(d, unverified, activeId, draftInput),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      updatePrescriptionDraft(d, otherDoctor.user, rxId(draft), draftInput),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      issuePrescription(d, otherDoctor.user, rxId(draft), {
        attestation: true,
      }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      cancelPrescription(d, doctor.user, rxId(draft), {
        reason: "cannot cancel a draft",
      }),
    ).rejects.toMatchObject({ status: 409 });
  });
});
