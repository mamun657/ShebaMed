import { describe, expect, it } from "vitest";
import {
  analyzePulseReferenceObservations,
  pulseReferenceObservationsSchema,
} from "../lib/pulse-reference";

const observations = pulseReferenceObservationsSchema.parse([
  {
    measuredAt: "2026-12-19T10:00:00.000Z",
    referenceBpm: 70,
    estimatedBpm: 72,
    signalQuality: "GOOD",
    deviceModel: "Synthetic reference model",
    conditions: "Synthetic unit test only",
  },
  {
    measuredAt: "2026-12-19T10:01:00.000Z",
    referenceBpm: 80,
    estimatedBpm: 77,
    signalQuality: "FAIR",
    deviceModel: "Synthetic reference model",
    conditions: "Synthetic unit test only",
  },
]);

describe("paired pulse reference analysis", () => {
  it("calculates errors and Bland–Altman limits from supplied paired observations", () => {
    const report = analyzePulseReferenceObservations(observations);
    expect(report.observationCount).toBe(2);
    expect(report.meanAbsoluteErrorBpm).toBe(2.5);
    expect(report.meanBiasBpm).toBe(-0.5);
    expect(report.blandAltmanLimitsOfAgreementBpm?.lower).toBeCloseTo(-7.43);
    expect(report.blandAltmanLimitsOfAgreementBpm?.upper).toBeCloseTo(6.43);
    expect(report.qualityCounts).toEqual({ GOOD: 1, FAIR: 1, POOR: 0 });
  });

  it("does not invent Bland–Altman limits without sufficient observations", () => {
    const report = analyzePulseReferenceObservations([]);
    expect(report.observationCount).toBe(0);
    expect(report.meanAbsoluteErrorBpm).toBeNull();
    expect(report.blandAltmanLimitsOfAgreementBpm).toBeNull();
  });
});
