import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  analyzePulseReferenceObservations,
  pulseReferenceObservationsSchema,
} from "../lib/pulse-reference";

const inputPath = process.argv[2];
if (!inputPath) {
  throw new Error(
    "Usage: node --import tsx scripts/pulse-reference-analysis.ts <observations.json> [output.json]",
  );
}

const observations = pulseReferenceObservationsSchema.parse(
  JSON.parse(await readFile(resolve(inputPath), "utf8")),
);
const report = {
  analysis: "paired-camera-ppg-reference-comparison",
  generatedAt: new Date().toISOString(),
  methodology:
    "Bland–Altman difference is camera estimate minus reference. Limits use mean bias ± 1.96 sample standard deviations when at least two paired observations exist.",
  results: analyzePulseReferenceObservations(observations),
};
const outputPath = process.argv[3];
if (outputPath) await writeFile(resolve(outputPath), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
