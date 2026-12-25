import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import { buildMedicalGraphProjection } from "../lib/medical-graph";
import { extractionSchema } from "../lib/processing";

describe("medical graph projection", () => {
  it("preserves source and verification provenance without asserting extracted diagnoses", () => {
    const patientId = new ObjectId().toHexString();
    const sourceDocumentId = new ObjectId().toHexString();
    const extraction = extractionSchema.parse({
      title: "Synthetic report",
      category: "LAB_REPORT",
      reportDate: "2026-04-03",
      laboratory: null,
      hospital: null,
      observations: [
        {
          test: "HbA1c",
          result: "6.1",
          unit: "%",
          referenceRange: null,
          page: 2,
        },
      ],
      medications: ["Synthetic medicine"],
      diagnoses: ["Synthetic finding"],
    });

    const graph = buildMedicalGraphProjection({
      patientId,
      sourceDocumentId,
      contentHash: "synthetic-hash",
      verificationStatus: "AI_EXTRACTED",
      extractionMethod: "GROQ_STRUCTURED_EXTRACTION",
      extraction,
    });

    const observation = graph.nodes.find((node) => node.type === "OBSERVATION");
    expect(observation).toMatchObject({
      patientId,
      sourceDocumentId,
      sourcePage: 2,
      extractionMethod: "GROQ_STRUCTURED_EXTRACTION",
      verificationStatus: "AI_EXTRACTED",
      confidence: null,
    });
    expect(graph.edges.map((edge) => edge.type)).toContain("MEASURED_BY");
    expect(graph.edges.every((edge) => edge.patientId === patientId)).toBe(true);
    expect(
      graph.edges.some(
        (edge) =>
          edge.type === "HAS_DIAGNOSIS" &&
          graph.nodes.find((node) => node._id === edge.toNodeId)?.verificationStatus !==
            "CLINICIAN_VERIFIED",
      ),
    ).toBe(true);
  });

  it("creates deterministic identities for repeated extraction of the same source", () => {
    const patientId = new ObjectId().toHexString();
    const sourceDocumentId = new ObjectId().toHexString();
    const extraction = extractionSchema.parse({
      title: "Synthetic report",
      category: "LAB_REPORT",
      reportDate: null,
      laboratory: null,
      hospital: null,
      observations: [],
      medications: [],
      diagnoses: ["Synthetic finding"],
    });
    const input = {
      patientId,
      sourceDocumentId,
      contentHash: "same-content",
      verificationStatus: "OCR_EXTRACTED" as const,
      extractionMethod: "OCR_STRUCTURED_EXTRACTION" as const,
      extraction,
    };

    expect(buildMedicalGraphProjection(input).nodes.map((node) => node._id)).toEqual(
      buildMedicalGraphProjection(input).nodes.map((node) => node._id),
    );
  });
});
