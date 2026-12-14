import { createHash, randomBytes } from "node:crypto";
import { ObjectId, type Db, type Document } from "mongodb";
import { z } from "zod";
import { connection } from "./db";
import { AppError, oid } from "./security";
import { requireVerifiedDoctor } from "./doctor-verification";
import { todayIn } from "./medadhere";

export const prescriptionStatuses = [
  "DRAFT",
  "ISSUED",
  "AMENDED",
  "CANCELLED",
] as const;
export type PrescriptionStatus = (typeof prescriptionStatuses)[number];
export const amendmentWindowDays = 30;

export const prescriptionMedicineSchema = z.object({
  name: z.string().min(1).max(120),
  genericName: z.string().max(120).default(""),
  brandName: z.string().max(120).default(""),
  strength: z.string().min(1).max(60),
  dose: z.string().min(1).max(120),
  route: z.string().min(1).max(60),
  frequency: z.string().min(1).max(80),
  duration: z.string().min(1).max(80),
  quantity: z.string().max(60).default(""),
  instructions: z.string().max(300).default(""),
  refills: z.number().int().min(0).max(12).nullable().default(null),
});
export const prescriptionClinicalSchema = z.object({
  chiefComplaint: z.string().min(2).max(1000),
  assessment: z.string().min(2).max(2000),
  advice: z.string().max(3000).default(""),
  followUp: z.string().max(500).default(""),
});
export const prescriptionDraftSchema = z.object({
  clinical: prescriptionClinicalSchema,
  medicines: z.array(prescriptionMedicineSchema).min(1).max(30),
});
export const issuePrescriptionSchema = z.object({
  attestation: z.literal(true),
});
export const prescriptionReasonSchema = z.object({
  reason: z.string().min(5).max(500),
});

const numberAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export function newPrescriptionNumber(now = new Date()) {
  const bytes = randomBytes(6);
  let suffix = "";
  for (const byte of bytes) suffix += numberAlphabet[byte % 32];
  return `RX-${todayIn("Asia/Dhaka", now).replaceAll("-", "")}-${suffix}`;
}

function canon(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canon).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map(
        (key) =>
          `${JSON.stringify(key)}:${canon((value as Record<string, unknown>)[key])}`,
      )
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
// Canonical JSON of everything a patient sees; hash pins the issued content.
export function canonicalPrescription(doc: Document) {
  return canon({
    prescriptionNumber: doc.prescriptionNumber,
    version: doc.version,
    patientSnapshot: doc.patientSnapshot,
    doctorSnapshot: doc.doctorSnapshot,
    clinical: doc.clinical,
    medicines: doc.medicines,
    issuedAt: doc.issuedAt instanceof Date ? doc.issuedAt.toISOString() : doc.issuedAt,
  });
}
export function prescriptionContentHash(doc: Document) {
  return createHash("sha256")
    .update(canonicalPrescription(doc))
    .digest("hex");
}

export function prescriptionView(doc: Document) {
  return {
    id: String(doc._id),
    prescriptionNumber: doc.prescriptionNumber,
    appointmentId: doc.appointmentId,
    patientId: doc.patientId,
    doctorId: doc.doctorId,
    version: doc.version,
    previousPrescriptionId: doc.previousPrescriptionId ?? null,
    supersededById: doc.supersededById ?? null,
    status: doc.status,
    amendmentReason: doc.amendmentReason ?? null,
    cancelReason: doc.cancelReason ?? null,
    patientSnapshot: doc.patientSnapshot,
    doctorSnapshot: doc.doctorSnapshot,
    clinical: doc.clinical,
    medicines: doc.medicines,
    issuedAt: doc.issuedAt ?? null,
    cancelledAt: doc.cancelledAt ?? null,
    documentId: doc.documentId ?? null,
    createdAt: doc.createdAt,
  };
}

async function loadAppointment(d: Db, appointmentId: string, doctorId: string) {
  const appointment = await d
    .collection("appointments")
    .findOne({ _id: oid(appointmentId) });
  if (!appointment || appointment.doctorId !== doctorId)
    throw new AppError(404, "Appointment not found");
  return appointment;
}

async function loadPrescription(d: Db, id: string, doctorId: string) {
  const prescription = await d
    .collection("prescriptions")
    .findOne({ _id: oid(id) });
  if (!prescription || prescription.doctorId !== doctorId)
    throw new AppError(404, "Prescription not found");
  return prescription;
}

function withinWindow(issuedAt: Date | null) {
  return (
    !!issuedAt &&
    issuedAt.getTime() + amendmentWindowDays * 86400000 > Date.now()
  );
}

async function snapshots(d: Db, appointment: Document) {
  const [patient, patientProfile, doctor, doctorProfile] = await Promise.all([
    d.collection("users").findOne({ _id: oid(appointment.patientId) }),
    d.collection("patient_profiles").findOne({ userId: appointment.patientId }),
    d.collection("users").findOne({ _id: oid(appointment.doctorId) }),
    d.collection("doctor_profiles").findOne({ userId: appointment.doctorId }),
  ]);
  return {
    patientSnapshot: {
      name: patient?.name ?? "Patient",
      shebamedId: patient?.shebamedId ?? null,
      dateOfBirth: patientProfile?.dateOfBirth ?? null,
      age: patientProfile?.dateOfBirth
        ? Math.floor(
            (Date.now() - new Date(patientProfile.dateOfBirth).getTime()) /
              31557600000,
          )
        : null,
      gender: patientProfile?.gender ?? null,
    },
    doctorSnapshot: {
      name: doctor?.name ?? "Doctor",
      specialization: doctorProfile?.specialization ?? null,
      workplace: doctorProfile?.workplace ?? null,
      bmdcRegistrationNumber:
        doctorProfile?.bmdcVerification?.registrationNumber ?? null,
      bmdcVerification: {
        method: doctorProfile?.bmdcVerification?.method ?? null,
        decidedAt: doctorProfile?.bmdcVerification?.decidedAt ?? null,
      },
    },
  };
}

export async function createPrescriptionDraft(
  d: Db,
  user: Document,
  appointmentId: string,
  raw: unknown,
) {
  if (user.role !== "DOCTOR")
    throw new AppError(403, "Doctor account required");
  const uid = String(user._id);
  await requireVerifiedDoctor(d, uid);
  const appointment = await loadAppointment(d, appointmentId, uid);
  if (!["IN_PROGRESS", "COMPLETED"].includes(appointment.status))
    throw new AppError(
      409,
      "A prescription requires an in-progress or completed consultation.",
    );
  const body = prescriptionDraftSchema.parse(raw);
  const now = new Date();
  const doc = {
    prescriptionNumber: newPrescriptionNumber(now),
    appointmentId: String(appointment._id),
    patientId: appointment.patientId,
    doctorId: uid,
    version: 1,
    previousPrescriptionId: null,
    supersededById: null,
    status: "DRAFT",
    amendmentReason: null,
    cancelReason: null,
    ...(await snapshots(d, appointment)),
    clinical: body.clinical,
    medicines: body.medicines,
    issuedAt: null,
    cancelledAt: null,
    documentId: null,
    contentHash: null,
    createdAt: now,
    updatedAt: now,
    createdBy: uid,
  };
  try {
    await d.collection("prescriptions").insertOne(doc);
  } catch (error) {
    if ((error as { code?: number }).code === 11000)
      throw new AppError(
        409,
        "A draft prescription already exists for this consultation.",
      );
    throw error;
  }
  return doc;
}

export async function updatePrescriptionDraft(
  d: Db,
  user: Document,
  id: string,
  raw: unknown,
) {
  if (user.role !== "DOCTOR")
    throw new AppError(403, "Doctor account required");
  const uid = String(user._id);
  await requireVerifiedDoctor(d, uid);
  const prescription = await loadPrescription(d, id, uid);
  if (prescription.status !== "DRAFT")
    throw new AppError(409, "Only a draft prescription can be edited.");
  const body = prescriptionDraftSchema.parse(raw);
  const result = await d.collection("prescriptions").updateOne(
    { _id: prescription._id, status: "DRAFT" },
    {
      $set: {
        clinical: body.clinical,
        medicines: body.medicines,
        updatedAt: new Date(),
      },
    },
  );
  if (!result.matchedCount)
    throw new AppError(409, "Only a draft prescription can be edited.");
  return {
    ...prescription,
    clinical: body.clinical,
    medicines: body.medicines,
  };
}

export async function deletePrescriptionDraft(
  d: Db,
  user: Document,
  id: string,
) {
  if (user.role !== "DOCTOR")
    throw new AppError(403, "Doctor account required");
  const uid = String(user._id);
  await requireVerifiedDoctor(d, uid);
  const prescription = await loadPrescription(d, id, uid);
  const result = await d
    .collection("prescriptions")
    .deleteOne({ _id: prescription._id, status: "DRAFT" });
  if (!result.deletedCount)
    throw new AppError(409, "Only a draft prescription can be deleted.");
}

export function prescriptionChunkText(doc: Document) {
  const lines = [
    `Prescription ${doc.prescriptionNumber} (version ${doc.version}) · issued ${doc.issuedAt}`,
    `Doctor: ${doc.doctorSnapshot.name}${
      doc.doctorSnapshot.specialization
        ? `, ${doc.doctorSnapshot.specialization}`
        : ""
    }${doc.doctorSnapshot.workplace ? ` — ${doc.doctorSnapshot.workplace}` : ""} (BMDC reg. ${
      doc.doctorSnapshot.bmdcRegistrationNumber ?? "n/a"
    }, manually verified)`,
    `Patient: ${doc.patientSnapshot.name} (ShebaMed ID ${
      doc.patientSnapshot.shebamedId ?? "n/a"
    }${doc.patientSnapshot.age != null ? `, age ${doc.patientSnapshot.age}` : ""})`,
    `Chief complaint: ${doc.clinical.chiefComplaint}`,
    `Assessment: ${doc.clinical.assessment}`,
  ];
  doc.medicines.forEach((m: Document, index: number) => {
    lines.push(
      `${index + 1}. ${m.name}${m.genericName ? ` (${m.genericName})` : ""}${
        m.brandName ? ` ${m.brandName}` : ""
      } ${m.strength} — ${m.dose}, ${m.route}, ${m.frequency}, for ${m.duration}` +
        `${m.quantity ? `; quantity ${m.quantity}` : ""}${
          m.instructions ? `; ${m.instructions}` : ""
        }${m.refills != null ? `; refills ${m.refills}` : ""}`,
    );
  });
  if (doc.clinical.advice) lines.push(`Advice: ${doc.clinical.advice}`);
  if (doc.clinical.followUp) lines.push(`Follow-up: ${doc.clinical.followUp}`);
  return lines.join("\n");
}

async function notify(d: Db, key: string, patientId: string, title: string, body: string, url: string) {
  try {
    await d.collection("medication_notifications").insertOne({
      key,
      kind: "PRESCRIPTION_ISSUED",
      patientId,
      doseEventId: null,
      title,
      body,
      url,
      createdAt: new Date(),
      readAt: null,
      clearedAt: null,
      channels: [],
    });
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
  }
}

export async function issuePrescription(
  d: Db,
  user: Document,
  id: string,
  raw: unknown,
) {
  if (user.role !== "DOCTOR")
    throw new AppError(403, "Doctor account required");
  const uid = String(user._id);
  await requireVerifiedDoctor(d, uid);
  issuePrescriptionSchema.parse(raw);
  const prescription = await loadPrescription(d, id, uid);
  if (prescription.status !== "DRAFT")
    throw new AppError(409, "Only a draft prescription can be issued.");
  // Re-validate the stored content at issue time.
  prescriptionDraftSchema.parse({
    clinical: prescription.clinical,
    medicines: prescription.medicines,
  });
  const issuedAt = new Date();
  const documentId = new ObjectId();
  const issued = {
    ...prescription,
    status: "ISSUED",
    issuedAt,
    documentId: String(documentId),
    contentHash: prescriptionContentHash({ ...prescription, issuedAt }),
  };
  const issuedPrescription = {
    prescriptionId: String(prescription._id),
    prescriptionNumber: prescription.prescriptionNumber,
    version: prescription.version,
    status: "ISSUED",
    appointmentId: prescription.appointmentId,
    doctorSnapshot: prescription.doctorSnapshot,
    patientSnapshot: prescription.patientSnapshot,
    clinical: prescription.clinical,
    medicines: prescription.medicines,
    issuedAt,
  };
  const session = connection().startSession();
  try {
    await session.withTransaction(async () => {
      const result = await d.collection("prescriptions").updateOne(
        { _id: prescription._id, status: "DRAFT" },
        {
          $set: {
            status: "ISSUED",
            issuedAt,
            documentId: String(documentId),
            contentHash: issued.contentHash,
            updatedAt: issuedAt,
          },
        },
        { session },
      );
      if (!result.matchedCount)
        throw new AppError(409, "Only a draft prescription can be issued.");
      await d.collection("medical_documents").insertOne(
        {
          _id: documentId,
          patientId: prescription.patientId,
          authorId: uid,
          authorName: user.name,
          title: `Prescription · Dr ${prescription.doctorSnapshot.name}`,
          filename: `Digital prescription ${prescription.prescriptionNumber}`,
          category: "PRESCRIPTION",
          reportDate: todayIn("Asia/Dhaka", issuedAt),
          status: "COMPLETED",
          verification: "CLINICIAN_AUTHORED",
          documentSource: "TELEMEDICINE_PRESCRIPTION",
          issuedPrescription,
          createdAt: issuedAt,
        },
        { session },
      );
      await d.collection("document_chunks").insertOne(
        {
          patientId: prescription.patientId,
          documentId: String(documentId),
          page: 1,
          text: prescriptionChunkText(issued),
        },
        { session },
      );
      if (prescription.previousPrescriptionId) {
        const previous = await d
          .collection("prescriptions")
          .findOneAndUpdate(
            {
              _id: oid(prescription.previousPrescriptionId),
              status: "ISSUED",
            },
            {
              $set: {
                status: "AMENDED",
                supersededById: String(prescription._id),
                updatedAt: issuedAt,
              },
            },
            { session },
          );
        if (!previous)
          throw new AppError(409, "The earlier version already changed.");
        if (previous.documentId)
          await d.collection("medical_documents").updateOne(
            { _id: oid(previous.documentId) },
            {
              $set: {
                "issuedPrescription.status": "AMENDED",
                "issuedPrescription.supersededByDocumentId": String(documentId),
              },
            },
            { session },
          );
      }
      await d.collection("audit_events").insertOne(
        {
          actorId: uid,
          action: prescription.previousPrescriptionId
            ? "PRESCRIPTION_AMENDED"
            : "PRESCRIPTION_ISSUED",
          targetId: String(prescription._id),
          createdAt: issuedAt,
        },
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
  await notify(
    d,
    `rx:${prescription._id}:issued`,
    prescription.patientId,
    prescription.previousPrescriptionId
      ? `Your prescription from Dr ${prescription.doctorSnapshot.name} was amended`
      : `New prescription from Dr ${prescription.doctorSnapshot.name}`,
    `Prescription ${prescription.prescriptionNumber} (version ${prescription.version})`,
    `/patient/records/${documentId}`,
  );
  return issued;
}

export async function amendPrescription(
  d: Db,
  user: Document,
  id: string,
  raw: unknown,
) {
  if (user.role !== "DOCTOR")
    throw new AppError(403, "Doctor account required");
  const uid = String(user._id);
  await requireVerifiedDoctor(d, uid);
  const { reason } = prescriptionReasonSchema.parse(raw);
  const prescription = await loadPrescription(d, id, uid);
  if (prescription.status !== "ISSUED")
    throw new AppError(409, "Only an issued prescription can be amended.");
  if (!withinWindow(prescription.issuedAt))
    throw new AppError(
      409,
      "Prescriptions can only be amended within 30 days of issue.",
    );
  const now = new Date();
  const draft = {
    prescriptionNumber: newPrescriptionNumber(now),
    appointmentId: prescription.appointmentId,
    patientId: prescription.patientId,
    doctorId: uid,
    version: prescription.version + 1,
    previousPrescriptionId: String(prescription._id),
    supersededById: null,
    status: "DRAFT",
    amendmentReason: reason,
    cancelReason: null,
    patientSnapshot: prescription.patientSnapshot,
    doctorSnapshot: prescription.doctorSnapshot,
    clinical: prescription.clinical,
    medicines: prescription.medicines,
    issuedAt: null,
    cancelledAt: null,
    documentId: null,
    contentHash: null,
    createdAt: now,
    updatedAt: now,
    createdBy: uid,
  };
  try {
    await d.collection("prescriptions").insertOne(draft);
  } catch (error) {
    if ((error as { code?: number }).code === 11000)
      throw new AppError(
        409,
        "A draft prescription already exists for this consultation.",
      );
    throw error;
  }
  return draft;
}

export async function cancelPrescription(
  d: Db,
  user: Document,
  id: string,
  raw: unknown,
) {
  if (user.role !== "DOCTOR")
    throw new AppError(403, "Doctor account required");
  const uid = String(user._id);
  await requireVerifiedDoctor(d, uid);
  const { reason } = prescriptionReasonSchema.parse(raw);
  const prescription = await loadPrescription(d, id, uid);
  if (prescription.status !== "ISSUED")
    throw new AppError(409, "Only an issued prescription can be cancelled.");
  if (!withinWindow(prescription.issuedAt))
    throw new AppError(
      409,
      "Prescriptions can only be cancelled within 30 days of issue.",
    );
  const now = new Date();
  const session = connection().startSession();
  try {
    await session.withTransaction(async () => {
      const result = await d.collection("prescriptions").updateOne(
        { _id: prescription._id, status: "ISSUED" },
        {
          $set: {
            status: "CANCELLED",
            cancelReason: reason,
            cancelledAt: now,
            updatedAt: now,
          },
        },
        { session },
      );
      if (!result.matchedCount)
        throw new AppError(409, "Only an issued prescription can be cancelled.");
      if (prescription.documentId)
        await d.collection("medical_documents").updateOne(
          { _id: oid(prescription.documentId) },
          { $set: { "issuedPrescription.status": "CANCELLED" } },
          { session },
        );
      await d.collection("audit_events").insertOne(
        {
          actorId: uid,
          action: "PRESCRIPTION_CANCELLED",
          targetId: String(prescription._id),
          createdAt: now,
        },
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
  await notify(
    d,
    `rx:${prescription._id}:cancelled`,
    prescription.patientId,
    `Your prescription from Dr ${prescription.doctorSnapshot.name} was cancelled`,
    `Prescription ${prescription.prescriptionNumber}: ${reason}`,
    prescription.documentId
      ? `/patient/records/${prescription.documentId}`
      : "/patient/records",
  );
  return { ...prescription, status: "CANCELLED" };
}

export async function listPrescriptions(d: Db, user: Document) {
  const uid = String(user._id);
  const filter =
    user.role === "PATIENT"
      ? { patientId: uid, status: { $ne: "DRAFT" } }
      : user.role === "DOCTOR"
        ? { doctorId: uid }
        : null;
  if (!filter) throw new AppError(403, "Not allowed");
  const rows = await d
    .collection("prescriptions")
    .find(filter)
    .sort({ createdAt: -1 })
    .limit(200)
    .toArray();
  return rows.map(prescriptionView);
}

export async function getPrescription(d: Db, user: Document, id: string) {
  const uid = String(user._id);
  const prescription = await d
    .collection("prescriptions")
    .findOne({ _id: oid(id) });
  if (
    !prescription ||
    (user.role === "PATIENT" &&
      (prescription.patientId !== uid || prescription.status === "DRAFT")) ||
    (user.role === "DOCTOR" && prescription.doctorId !== uid) ||
    !["PATIENT", "DOCTOR"].includes(user.role)
  )
    throw new AppError(404, "Prescription not found");
  return prescriptionView(prescription);
}

export async function appointmentPrescriptions(
  d: Db,
  user: Document,
  appointmentId: string,
) {
  const uid = String(user._id);
  const appointment = await d
    .collection("appointments")
    .findOne({ _id: oid(appointmentId) });
  if (
    !appointment ||
    (appointment.patientId !== uid && appointment.doctorId !== uid)
  )
    throw new AppError(404, "Appointment not found");
  const isDoctor = appointment.doctorId === uid;
  const rows = await d
    .collection("prescriptions")
    .find({
      appointmentId: String(appointment._id),
      ...(isDoctor ? {} : { status: { $ne: "DRAFT" } }),
    })
    .sort({ version: -1 })
    .toArray();
  return rows.map(prescriptionView);
}

// Non-draft prescriptions for appointment views (for "View prescription").
export async function withPrescriptions(d: Db, views: Document[]) {
  const ids = views.map((view) => view.id);
  const rows = ids.length
    ? await d
        .collection("prescriptions")
        .find({ appointmentId: { $in: ids }, status: { $ne: "DRAFT" } })
        .toArray()
    : [];
  const byAppointment = new Map<string, Document[]>();
  for (const row of rows) {
    const list = byAppointment.get(row.appointmentId) ?? [];
    list.push({
      id: String(row._id),
      prescriptionNumber: row.prescriptionNumber,
      version: row.version,
      status: row.status,
      documentId: row.documentId ?? null,
    });
    byAppointment.set(row.appointmentId, list);
  }
  return views.map((view) => ({
    ...view,
    prescriptions: byAppointment.get(view.id) ?? [],
  }));
}
