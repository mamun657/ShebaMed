import { randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { connection, db, setup } from "../lib/db";
import { classifyIntent, queryHistory } from "../lib/rag";
import { reconcileReviewedMedicines, type Medicine } from "../lib/prescription";
import * as processing from "../lib/processing";

const uri = process.env.TEST_MONGODB_URI;
const medicine = (name: string, overrides: Partial<Medicine> = {}): Medicine => ({
  name, strength: null, dosage: null, frequency: null, duration: null,
  sourceText: "", page: 1, review: "PATIENT_ENTERED", ...overrides,
});
const rx = (medicines: Medicine[]) => ({ prescriber: null, unreadable: 0, medicines });

describe.skipIf(!uri)("authorized medication history", () => {
  beforeAll(async () => {
    vi.stubEnv("MONGODB_URI", uri);
    vi.stubEnv("MONGODB_DB_NAME", "shebamed_test_" + randomBytes(6).toString("hex"));
    vi.stubEnv("AUTH_SECRET", randomBytes(32).toString("hex"));
    await setup();
  });
  afterAll(async () => {
    await (await db()).dropDatabase();
    await connection().close();
    vi.unstubAllEnvs();
  });
  afterEach(() => vi.restoreAllMocks());

  it("retrieves current medication evidence without matching unrelated entries or depending on Groq", async () => {
    const user = { _id: new ObjectId(), role: "PATIENT" };
    const patientId = String(user._id);
    const otherId = new ObjectId().toHexString();
    const d = await db();
    const docs = d.collection("medical_documents");
    const synthetic = { patientId, status: "COMPLETED", verification: "PATIENT_CONFIRMED", createdAt: new Date() };
    const ask = (name: string, verb: "use" | "have" = "use") =>
      queryHistory(user, patientId, `Does this patient ${verb} ${name}?`, "English");
    const extracted = rx([medicine("Loration", { strength: "10 mg", review: "READ_FROM_DOCUMENT", sourceText: "Loration 10 mg", page: 3 })]);
    const corrected = reconcileReviewedMedicines(rx([
      ...extracted.medicines,
      medicine("Aceta Extend", {
        strength: "500 mg", dosage: "1 tablet", frequency: "twice daily", duration: "5 days",
      }),
    ]), extracted, 3);
    const { insertedId } = await docs.insertOne({
      ...synthetic, filename: "prescription.pdf", category: "UNKNOWN", fileId: new ObjectId(), pageCount: 3,
      extracted: { prescription: extracted },
      confirmed: { prescription: corrected, medications: ["Loration · 10 mg", "Aceta Extend"] },
    });
    const unrelated = await docs.insertOne({
      ...synthetic, filename: "unrelated.pdf", category: "PRESCRIPTION",
      confirmed: { medications: ["Paracetamol", "Napa", "Exovate"] },
    });
    const unconfirmedDoc = await docs.insertOne({
      ...synthetic, category: "PRESCRIPTION", status: "NEEDS_REVIEW", verification: "OCR_EXTRACTED",
      extracted: { medications: ["Unconfirmed Synthetic"] },
      pageTexts: [{ page: 2, text: "Rx: Unconfirmed Synthetic 20 mg" }],
    });
    const nasalDrops = await docs.insertOne({
      ...synthetic, filename: "hope.jpg", category: "PRESCRIPTION", fileId: new ObjectId(), pageCount: 4,
      confirmed: {
        medications: ["Antazol 0.1%", "Kylometazoline HCl USP", "Xylometan"],
        prescription: rx([
          medicine("Antazol", { strength: "0.1%", review: "READ_FROM_DOCUMENT", sourceText: "Antazol 0.1%", page: 4 }),
          medicine("Kylometazoline HCl USP", { review: "READ_FROM_DOCUMENT", sourceText: "Kylometazoline HCl USP", page: 4 }),
          medicine("Xylometan", { review: "READ_FROM_DOCUMENT", sourceText: "Xylometan", page: 4 }),
        ]),
      },
    });
    const nasalQuote = "Nasal drops: Antazol 0.1%, Kylometazoline HCl USP, Xylometan";
    await d.collection("document_chunks").insertOne({
      patientId,
      documentId: String(nasalDrops.insertedId),
      filename: "hope.jpg",
      page: 4,
      text: nasalQuote,
      category: "PRESCRIPTION",
      verification: "OCR_EXTRACTED",
      extractionMethod: "OCR",
      ocrConfidence: 95,
    });
    await docs.insertMany([
      { ...synthetic, patientId: otherId, category: "PRESCRIPTION", confirmed: { medications: ["Other Patient Secret"] } },
      { ...synthetic, category: "CLINICAL_NOTE", verification: "CLINICIAN_AUTHORED", encounter: { notes: "Medications: Doctor Synthetic; Another Drug" } },
      { ...synthetic, category: "PRESCRIPTION", verification: "CLINICIAN_VERIFIED", extracted: { medications: ["Verified Synthetic"] } },
    ]);

    const groq = vi.spyOn(processing, "groqJSON").mockRejectedValue(new Error("Groq unavailable"));
    const aceta = await ask("ACETA-  EXTEND");
    expect(aceta).toMatchObject({ usedModel: false, sources: [
      { documentId: String(insertedId), page: null, verification: "PATIENT_CONFIRMED" },
    ] });
    expect(aceta.answer).toContain("The patient's confirmed record lists Aceta Extend");
    expect(aceta.answer).toContain("Entered by the patient");
    expect(aceta.answer).toContain("Patient-confirmed, not clinician-verified.");
    expect(aceta.answer).toContain("Strength: 500 mg");
    expect(aceta.answer).toContain("Dose: 1 tablet");
    expect(aceta.answer).toContain("Frequency: twice daily");
    expect(aceta.answer).toContain("Duration: 5 days");
    expect(aceta.answer).toContain("do not establish whether the patient is currently taking");
    expect(aceta.answer).not.toMatch(/Napa|Paracetamol/i);
    expect(aceta.sources[0].url).toContain(`/api/records/${insertedId}/file`);
    expect(aceta.sources[0].recordUrl).toContain(`/patient/records/${insertedId}`);
    expect(aceta.sources[0].uploadedAt).toBeTruthy();
    expect((await ask("Aceta Extend", "have")).sources).toEqual(aceta.sources);
    groq.mockResolvedValue({
      data: { answer: "This would only be used by a general RAG answer.", citations: [] },
      usage: { promptTokens: 0, completionTokens: 0, cachedTokens: 0, reasoningTokens: 0 },
    });
    expect((await ask("Aceta Extend")).usedModel).toBe(false);
    expect((await ask("Aceta")).sources).toEqual([]);
    expect((await ask("Loration 10mg")).sources).toMatchObject([{ documentId: String(insertedId), page: 3 }]);
    expect((await ask("Loration 1mg")).sources).toEqual([]);
    expect((await ask("Napa")).sources).toMatchObject([{ documentId: String(unrelated.insertedId), quote: "Napa" }]);
    const nasal = await ask("Kylometazoline HCl USP");
    expect(nasal.sources).toMatchObject([{ documentId: String(nasalDrops.insertedId), filename: "hope.jpg", page: 4 }]);
    expect(groq).not.toHaveBeenCalled();
    groq.mockResolvedValueOnce({
      data: {
        answer: "The patient's confirmed record lists Antazol 0.1%, Kylometazoline HCl USP, and Xylometan as nasal drops.",
        citations: [{ documentId: String(nasalDrops.insertedId), page: 4, quote: nasalQuote }],
      },
      usage: { promptTokens: 0, completionTokens: 0, cachedTokens: 0, reasoningTokens: 0 },
    });
    const nasalCategory = await queryHistory(
      user, patientId, "Does this patient use any nasal drops?", "English",
    );
    expect(nasalCategory.usedModel).toBe(true);
    expect(nasalCategory.answer).toContain("Kylometazoline HCl USP");
    expect(nasalCategory.sources).toMatchObject([{
      documentId: String(nasalDrops.insertedId), filename: "hope.jpg", page: 4,
      verification: "PATIENT_CONFIRMED",
    }]);
    expect((await ask("Doctor Synthetic")).answer).toContain("Clinician-authored note");
    expect((await ask("Verified Synthetic")).answer).toContain("The clinician-verified record lists Verified Synthetic.");

    const dispensing = await docs.insertOne({
      ...synthetic, verification: "UNREVIEWED", category: "MEDICINE_DISPENSING",
      documentSource: "PHARMACY_DISPENSING", pharmacyDispensing: { medicineName: "Aceta Extend", strength: "665 mg" },
    });
    const dispensed = await ask("Aceta Extend 665 mg");
    expect(dispensed.answer).toContain("Pharmacy dispensing record");
    expect(dispensed.sources).toMatchObject([{ documentId: String(dispensing.insertedId), page: 1 }]);
    const unconfirmedAnswer = await ask("Unconfirmed Synthetic");
    expect(unconfirmedAnswer.sources).toMatchObject([{
      documentId: String(unconfirmedDoc.insertedId), filename: "Medical record", page: 2,
      verification: "OCR_EXTRACTED",
    }]);
    expect(unconfirmedAnswer.answer).toContain("Unverified AI-extracted text mentions Unconfirmed Synthetic");
    expect(unconfirmedAnswer.answer).toContain("Not patient-confirmed");
    for (const name of ["Unknown Synthetic", "Other Patient Secret"]) {
      const answer = await ask(name);
      expect(answer.answer).toContain(`could not find ${name}`);
      expect(answer.sources).toEqual([]);
    }
    await expect(queryHistory(user, otherId, "Does this patient use Other Patient Secret?", "English"))
      .rejects.toMatchObject({ status: 403 });

    await docs.updateOne({ _id: insertedId }, { $set: {
      confirmed: { medications: ["New Synthetic"], prescription: reconcileReviewedMedicines(
        rx([...extracted.medicines, medicine("New Synthetic")]), extracted, 3,
      ) },
      reviewedAt: new Date(),
    } });
    expect((await ask("Aceta Extend")).sources.map((source) => source.documentId)).toEqual([String(dispensing.insertedId)]);
    const updated = await ask("New Synthetic");
    expect(updated.sources).toMatchObject([{ documentId: String(insertedId), quote: "New Synthetic" }]);
    expect(await ask("New Synthetic")).toEqual(updated);
    expect(groq).toHaveBeenCalledTimes(1);
    groq.mockRestore();
    const doctor = { _id: new ObjectId(), role: "DOCTOR", status: "ACTIVE", professionalStatus: "APPROVED" };
    const pharmacy = { _id: new ObjectId(), role: "PHARMACY", professionalStatus: "APPROVED" };
    // Doctor Access now requires a manually BMDC-verified registration
    await d.collection("doctor_profiles").insertOne({
      userId: String(doctor._id),
      registrationNumber: "BMDC-RAG-1",
      registrationNumberNormalized: "BMDC-RAG-1",
      bmdcVerification: {
        status: "VERIFIED",
        registrationNumber: "BMDC-RAG-1",
        method: "MANUAL_BMDC_ONLINE_REGISTER",
        reference: "test",
        reason: null,
        decidedAt: new Date(),
        decidedBy: "test-admin",
        automated: false,
      },
    });
    const { insertedId: profileId } = await d.collection("pharmacy_profiles").insertOne({
      userId: String(pharmacy._id),
    });
    for (const provider of [doctor, pharmacy]) {
      const query = () => queryHistory(provider, patientId, "Does this patient use New Synthetic?", "English");
      await expect(query()).rejects.toMatchObject({ status: 403 });
      const collection = d.collection(provider === doctor ? "doctor_access_grants" : "pharmacy_access_grants");
      const grant = await collection.insertOne({
        patientId,
        ...(provider === doctor ? { doctorId: String(provider._id) }
          : { pharmacyUserId: String(provider._id), pharmacyId: String(profileId) }),
        scope: "SELECTED", documentIds: [String(insertedId)], revokedAt: null,
        expiresAt: new Date(Date.now() + 60_000), capabilities: ["QUERY_MEDICAL_HISTORY"],
      });
      expect((await query()).sources).toMatchObject([{ documentId: String(insertedId) }]);
      await collection.updateOne({ _id: grant.insertedId }, { $set: { revokedAt: new Date() } });
      await expect(query()).rejects.toMatchObject({ status: 403 });
    }
    expect(classifyIntent("What medication should I take?")).toBe("UNSAFE");
  });
});
