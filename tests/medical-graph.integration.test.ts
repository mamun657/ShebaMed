import { ObjectId } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "../lib/db";
import {
  buildMedicalGraphProjection,
  ingestMedicalGraph,
  retrieveMedicalGraphContext,
  retrieveMedicalGraphVisualizationPage,
} from "../lib/medical-graph";
import { extractionSchema } from "../lib/processing";
import {
  cleanupTestDatabase,
  prepareTestDatabase,
} from "./helpers/test-database";

const enabled = !!process.env.TEST_MONGODB_URI;

describe.skipIf(!enabled)("medical graph persistence and patient isolation", () => {
  beforeAll(async () => {
    await prepareTestDatabase();
  });

  afterAll(async () => {
    await cleanupTestDatabase();
  });

  it("ingests idempotently and only traverses documents supplied by authorized scope", async () => {
    const database = await db();
    const patientId = new ObjectId().toHexString();
    const otherPatientId = new ObjectId().toHexString();
    const documentId = new ObjectId().toHexString();
    const otherDocumentId = new ObjectId().toHexString();
    const extraction = extractionSchema.parse({
      title: "Synthetic lab",
      category: "LAB_REPORT",
      reportDate: "2026-04-03",
      laboratory: null,
      hospital: null,
      observations: [
        {
          test: "SyntheticMarker",
          result: "12",
          unit: "mg/L",
          referenceRange: null,
          page: 3,
        },
      ],
      medications: [],
      diagnoses: [],
    });
    const source = {
      contentHash: "synthetic-content",
      verificationStatus: "PATIENT_CONFIRMED" as const,
      extractionMethod: "PATIENT_REVIEW" as const,
      extraction,
    };

    await ingestMedicalGraph(database, {
      ...source,
      patientId,
      sourceDocumentId: documentId,
    });
    await ingestMedicalGraph(database, {
      ...source,
      patientId,
      sourceDocumentId: documentId,
    });
    await ingestMedicalGraph(database, {
      ...source,
      patientId: otherPatientId,
      sourceDocumentId: otherDocumentId,
    });

    const nodes = await database
      .collection("medical_graph_nodes")
      .countDocuments({ patientId, sourceDocumentId: documentId });
    const edges = await database
      .collection("medical_graph_edges")
      .countDocuments({ patientId, sourceDocumentId: documentId });
    expect(nodes).toBe(buildMedicalGraphProjection({
      ...source,
      patientId,
      sourceDocumentId: documentId,
    }).nodes.length);
    expect(edges).toBe(buildMedicalGraphProjection({
      ...source,
      patientId,
      sourceDocumentId: documentId,
    }).edges.length);

    const context = await retrieveMedicalGraphContext(
      database,
      patientId,
      [{ _id: new ObjectId(documentId), patientId, category: "LAB_REPORT", verification: "PATIENT_CONFIRMED" }],
      "SyntheticMarker",
    );
    expect(context.nodes.length).toBeGreaterThan(0);
    expect(context.nodes.every((node) => node.sourceDocumentId === documentId)).toBe(true);
    expect(context.nodes.some((node) => node.sourceDocumentId === otherDocumentId)).toBe(false);
    expect(context.nodes.some((node) => node.page === 3)).toBe(true);

    const graphPage = await retrieveMedicalGraphVisualizationPage(
      database,
      patientId,
      [
        {
          _id: new ObjectId(documentId),
          patientId,
          category: "LAB_REPORT",
          verification: "PATIENT_CONFIRMED",
          filename: "synthetic-lab.pdf",
          reportDate: "2026-04-03",
          fileId: new ObjectId(),
        },
        {
          _id: new ObjectId(otherDocumentId),
          patientId: otherPatientId,
          category: "LAB_REPORT",
          verification: "PATIENT_CONFIRMED",
          filename: "other-patient.pdf",
        },
      ],
      0,
    );
    expect(graphPage.nodes.length).toBeGreaterThan(0);
    expect(graphPage.nodes.every((node) => node.sourceDocumentId === documentId)).toBe(true);
    expect(graphPage.edges.every((edge) => edge.sourceDocumentId === documentId)).toBe(true);
    expect(graphPage.sources.map((source) => source.id)).toEqual([documentId]);
    expect(graphPage.sources[0]).toMatchObject({
      filename: "synthetic-lab.pdf",
      recordUrl: `/patient/records/${documentId}`,
      hasOriginalFile: true,
    });
  });

  it("paginates graph documents without duplicating or omitting stored relationships", async () => {
    const database = await db();
    const patientId = new ObjectId().toHexString();
    const extraction = extractionSchema.parse({
      title: "Synthetic pagination record",
      category: "LAB_REPORT",
      reportDate: "2026-04-03",
      laboratory: null,
      hospital: null,
      observations: [],
      medications: [],
      diagnoses: [],
    });
    const documents = Array.from({ length: 6 }, () => ({
      _id: new ObjectId(),
      patientId,
      category: "LAB_REPORT",
      verification: "PATIENT_CONFIRMED",
      filename: "synthetic-page.pdf",
    }));

    await Promise.all(
      documents.map((document) =>
        ingestMedicalGraph(database, {
          patientId,
          sourceDocumentId: document._id.toHexString(),
          contentHash: `pagination-${document._id.toHexString()}`,
          verificationStatus: "PATIENT_CONFIRMED",
          extractionMethod: "PATIENT_REVIEW",
          extraction,
        }),
      ),
    );

    const firstPage = await retrieveMedicalGraphVisualizationPage(
      database,
      patientId,
      documents,
      0,
    );
    expect(firstPage.nextOffset).toBe(5);
    const secondPage = await retrieveMedicalGraphVisualizationPage(
      database,
      patientId,
      documents,
      firstPage.nextOffset!,
    );
    const nodes = [...firstPage.nodes, ...secondPage.nodes];
    const edges = [...firstPage.edges, ...secondPage.edges];
    const sources = [...firstPage.sources, ...secondPage.sources];

    expect(secondPage.nextOffset).toBeNull();
    expect(sources).toHaveLength(documents.length);
    expect(new Set(sources.map((source) => source.id)).size).toBe(
      documents.length,
    );
    expect(nodes).toHaveLength(documents.length * 2);
    expect(new Set(nodes.map((node) => node.id)).size).toBe(nodes.length);
    expect(edges).toHaveLength(documents.length);
    expect(new Set(edges.map((edge) => edge.id)).size).toBe(edges.length);
  });
});
