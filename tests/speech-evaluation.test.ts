import { describe, expect, it } from "vitest";
import {
  evaluateSpeechSamples,
  normalizeSpeechForScoring,
} from "../lib/speech-evaluation";

describe("speech evaluation metrics", () => {
  it("normalizes Unicode, punctuation, and repeated whitespace", () => {
    expect(normalizeSpeechForScoring("  আমার মাথা ব্যথা করছে।  ")).toBe(
      "আমার মাথা ব্যথা করছে",
    );
    expect(normalizeSpeechForScoring("HbA1c,  CBC!")).toBe("hba1c cbc");
  });

  it("calculates grouped WER and CER across Bangla, English, and mixed speech", () => {
    const report = evaluateSpeechSamples([
      {
        group: "bangla",
        reference: "আমার মাথা ব্যথা",
        hypothesis: "আমার মাথা ব্যথা",
      },
      {
        group: "english",
        reference: "I feel weak",
        hypothesis: "I feel sick",
      },
      {
        group: "mixed",
        reference: "আমার HbA1c report",
        hypothesis: "আমার hba1c result",
      },
    ]);

    expect(report.sampleCount).toBe(3);
    expect(report.bangla.wer.rate).toBe(0);
    expect(report.english.wer).toMatchObject({
      errors: 1,
      referenceUnits: 3,
      rate: 1 / 3,
    });
    expect(report.mixed.wer.errors).toBe(1);
    expect(report.overall.wer).toMatchObject({
      errors: 2,
      referenceUnits: 9,
      rate: 2 / 9,
    });
    expect(report.overall.cer.errors).toBeGreaterThan(0);
  });
});
