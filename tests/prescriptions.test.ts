import { describe, it, expect } from "vitest";
import {
  canonicalPrescription,
  newPrescriptionNumber,
  prescriptionContentHash,
  prescriptionDraftSchema,
  prescriptionReasonSchema,
  issuePrescriptionSchema,
  prescriptionMedicineSchema,
} from "../lib/prescriptions";

const medicine = {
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
};

const draft = {
  clinical: {
    chiefComplaint: "Fever for two days",
    assessment: "Viral fever",
    advice: "Rest",
    followUp: "Review in 5 days",
  },
  medicines: [medicine],
};

describe("prescription schemas", () => {
  it("accepts a valid draft", () => {
    expect(prescriptionDraftSchema.parse(draft).medicines).toHaveLength(1);
  });

  it("rejects missing required fields", () => {
    expect(() =>
      prescriptionDraftSchema.parse({
        clinical: { ...draft.clinical, chiefComplaint: "" },
        medicines: [medicine],
      }),
    ).toThrow();
    expect(() =>
      prescriptionDraftSchema.parse({
        clinical: draft.clinical,
        medicines: [{ ...medicine, strength: "" }],
      }),
    ).toThrow();
    expect(() =>
      prescriptionDraftSchema.parse({ clinical: draft.clinical, medicines: [] }),
    ).toThrow();
  });

  it("bounds refills to 0–12 or null", () => {
    expect(prescriptionMedicineSchema.parse({ ...medicine, refills: 12 }).refills).toBe(12);
    expect(() => prescriptionMedicineSchema.parse({ ...medicine, refills: 13 })).toThrow();
    expect(() => prescriptionMedicineSchema.parse({ ...medicine, refills: -1 })).toThrow();
  });

  it("requires attestation true for issuing", () => {
    expect(issuePrescriptionSchema.parse({ attestation: true }).attestation).toBe(true);
    expect(() => issuePrescriptionSchema.parse({ attestation: false })).toThrow();
  });

  it("requires a 5–500 char reason for amend/cancel", () => {
    expect(() => prescriptionReasonSchema.parse({ reason: "no" })).toThrow();
    expect(prescriptionReasonSchema.parse({ reason: "dose adjusted" }).reason).toBe("dose adjusted");
  });
});

describe("prescriptionNumber", () => {
  it("matches RX-YYYYMMDD-<6 base32>", () => {
    const n = newPrescriptionNumber(new Date("2026-01-05T18:30:00Z"));
    expect(n).toMatch(/^RX-\d{8}-[0-9A-Z]{6}$/);
    expect(n).toContain("RX-20260106-"); // Dhaka is UTC+6
    expect(newPrescriptionNumber()).not.toBe(newPrescriptionNumber());
  });
});

describe("canonicalPrescription / contentHash", () => {
  const doc = {
    prescriptionNumber: "RX-20260106-ABCDEF",
    version: 1,
    patientSnapshot: { name: "P", age: 30 },
    doctorSnapshot: { name: "D" },
    clinical: draft.clinical,
    medicines: [medicine],
    issuedAt: new Date("2026-01-06T10:00:00Z"),
  };

  it("is stable regardless of key order and extra fields", () => {
    const shuffled = {
      medicines: [{ ...medicine }],
      clinical: draft.clinical,
      doctorSnapshot: { name: "D" },
      patientSnapshot: { age: 30, name: "P" },
      version: 1,
      prescriptionNumber: "RX-20260106-ABCDEF",
      issuedAt: "2026-01-06T10:00:00.000Z",
      internal: "ignored",
    };
    expect(canonicalPrescription(shuffled)).toBe(canonicalPrescription(doc));
    expect(prescriptionContentHash(doc)).toBe(prescriptionContentHash(shuffled));
    expect(prescriptionContentHash(doc)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("changes when content changes", () => {
    expect(
      prescriptionContentHash({ ...doc, version: 2 }),
    ).not.toBe(prescriptionContentHash(doc));
  });
});
