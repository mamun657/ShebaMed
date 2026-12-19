import { z } from "zod";

export const pulseReferenceObservationSchema = z
  .object({
    measuredAt: z.string().datetime(),
    referenceBpm: z.number().finite().min(30).max(240),
    estimatedBpm: z.number().finite().min(40).max(180),
    signalQuality: z.enum(["GOOD", "FAIR", "POOR"]),
    deviceModel: z.string().trim().min(1).max(120),
    conditions: z.string().trim().min(1).max(500),
  })
  .strict();

export const pulseReferenceObservationsSchema = z
  .array(pulseReferenceObservationSchema)
  .max(10000);

export type PulseReferenceObservation = z.infer<
  typeof pulseReferenceObservationSchema
>;

function average(values: number[]) {
  return values.length
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : null;
}

export function analyzePulseReferenceObservations(
  observations: PulseReferenceObservation[],
) {
  const differences = observations.map(
    (observation) => observation.estimatedBpm - observation.referenceBpm,
  );
  const meanBias = average(differences);
  const standardDeviation =
    differences.length > 1 && meanBias !== null
      ? Math.sqrt(
          differences.reduce(
            (sum, difference) => sum + (difference - meanBias) ** 2,
            0,
          ) /
            (differences.length - 1),
        )
      : null;

  return {
    observationCount: observations.length,
    meanAbsoluteErrorBpm: average(differences.map(Math.abs)),
    meanBiasBpm: meanBias,
    standardDeviationBpm: standardDeviation,
    blandAltmanLimitsOfAgreementBpm:
      meanBias !== null && standardDeviation !== null
        ? {
            lower: meanBias - 1.96 * standardDeviation,
            upper: meanBias + 1.96 * standardDeviation,
          }
        : null,
    within5Bpm:
      observations.length === 0
        ? null
        : differences.filter((difference) => Math.abs(difference) <= 5).length /
          observations.length,
    within10Bpm:
      observations.length === 0
        ? null
        : differences.filter((difference) => Math.abs(difference) <= 10).length /
          observations.length,
    qualityCounts: {
      GOOD: observations.filter((row) => row.signalQuality === "GOOD").length,
      FAIR: observations.filter((row) => row.signalQuality === "FAIR").length,
      POOR: observations.filter((row) => row.signalQuality === "POOR").length,
    },
    deviceModels: [...new Set(observations.map((row) => row.deviceModel))],
    pairedObservations: observations.map((observation, index) => ({
      ...observation,
      absoluteDifferenceBpm: Math.abs(differences[index]),
      relativeDifferencePercent:
        (differences[index] / observation.referenceBpm) * 100,
    })),
    limitation:
      "Engineering comparison only. Results are not clinical validation or medical-device certification.",
  };
}
