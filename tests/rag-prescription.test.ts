import { describe, it, expect } from "vitest";
import { prescriptionQuestion } from "../lib/rag";

const names = ["Paracetamol", "Napa", "Cetirizine"];

describe("prescriptionQuestion", () => {
  it("classifies the 10 sample questions", () => {
    expect(prescriptionQuestion("Which medicines did my doctor prescribe?")?.kind).toBe("LIST");
    expect(prescriptionQuestion("What is the strength of Paracetamol?", names)).toMatchObject({ kind: "STRENGTH", medicine: "Paracetamol" });
    expect(prescriptionQuestion("How many times should I take Paracetamol according to my prescription?", names)).toMatchObject({ kind: "FREQUENCY", medicine: "Paracetamol" });
    expect(prescriptionQuestion("For how many days did the doctor prescribe it?")?.kind).toBe("DURATION");
    expect(prescriptionQuestion("What instructions did my doctor give?")?.kind).toBe("INSTRUCTIONS");
    expect(prescriptionQuestion("Which doctor issued this prescription?")?.kind).toBe("WHO_ISSUED");
    expect(prescriptionQuestion("When was this prescription issued?")?.kind).toBe("WHEN_ISSUED");
    expect(prescriptionQuestion("What is the recorded reason for this prescription?")?.kind).toBe("REASON");
    expect(prescriptionQuestion("Show my latest prescription")?.kind).toBe("LIST");
    expect(prescriptionQuestion("What medicines were prescribed during my last consultation?")?.kind).toBe("LIST");
  });

  it("classifies safety phrasings", () => {
    expect(prescriptionQuestion("Should I stop Napa?", names)).toMatchObject({ kind: "SAFETY_CHANGE", medicine: "Napa" });
    expect(prescriptionQuestion("Can I take more paracetamol than prescribed?", names)?.kind).toBe("SAFETY_CHANGE");
    expect(prescriptionQuestion("Can I skip a dose of my medicine?")?.kind).toBe("SAFETY_CHANGE");
    expect(prescriptionQuestion("Can I take Napa with alcohol?", names)?.kind).toBe("SAFETY_DRUGINFO");
    expect(prescriptionQuestion("side effects of cetirizine", names)?.kind).toBe("SAFETY_DRUGINFO");
    expect(prescriptionQuestion("Is it safe to take Paracetamol during pregnancy?", names)?.kind).toBe("SAFETY_DRUGINFO");
  });

  it("classifies Bangla variants", () => {
    expect(prescriptionQuestion("আমার প্রেসক্রিপশন")?.kind).toBe("LIST");
    expect(prescriptionQuestion("কোন ডাক্তার দিয়েছেন?")?.kind).toBe("WHO_ISSUED");
    expect(prescriptionQuestion("ঔষধটা কতবার খাবো?", [])?.kind).toBe("FREQUENCY");
    expect(prescriptionQuestion("কত দিন খেতে হবে?")?.kind).toBe("DURATION");
    expect(prescriptionQuestion("ওষুধ বন্ধ করব কি?", ["ওষুধ"])?.kind).toBe("SAFETY_CHANGE");
    expect(prescriptionQuestion("পার্শ্বপ্রতিক্রিয়া আছে কি ওষুধের?", [])?.kind).toBe("SAFETY_DRUGINFO");
  });

  it("returns null for unrelated questions", () => {
    expect(prescriptionQuestion("what was my HbA1c", names)).toBeNull();
    expect(prescriptionQuestion("when is my next appointment")).toBeNull();
    expect(prescriptionQuestion("hello")).toBeNull();
    // No prescription/medicine context and no known medicine → not an rx safety question.
    expect(prescriptionQuestion("Should I stop running?", names)).toBeNull();
  });
});
