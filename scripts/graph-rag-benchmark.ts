import { ObjectId } from "mongodb";
import { db } from "../lib/db";
import { extractionSchema } from "../lib/processing";
import {
  ingestMedicalGraph,
  retrieveMedicalGraphContext,
} from "../lib/medical-graph";
import { retrieveEvidence } from "../lib/rag";
import {
  cleanupTestDatabase,
  prepareTestDatabase,
} from "../tests/helpers/test-database";

type SyntheticCase = {
  tag: string;
  filename: string;
  reportDate: string;
  text: string;
  observations: Array<{
    test: string;
    result: string;
    unit: string | null;
    referenceRange: string | null;
    page: number;
  }>;
  diagnoses: string[];
  medications: string[];
};

const cases: SyntheticCase[] = [
  {
    tag: "synthetic-lab-a",
    filename: "synthetic-lab-a.pdf",
    reportDate: "2026-04-03",
    text: "Synthetic test record. HbA1c result 5.8 percent.",
    observations: [
      { test: "HbA1c", result: "5.8", unit: "%", referenceRange: null, page: 1 },
    ],
    diagnoses: ["Synthetic finding"],
    medications: ["Demoformin 500 mg"],
  },
  {
    tag: "synthetic-lab-b",
    filename: "synthetic-lab-b.pdf",
    reportDate: "2026-05-04",
    text: "Synthetic test record. Creatinine result 0.9 mg/dL.",
    observations: [
      {
        test: "Creatinine",
        result: "0.9",
        unit: "mg/dL",
        referenceRange: null,
        page: 1,
      },
    ],
    diagnoses: [],
    medications: [],
  },
];

const queries = [
  { query: "HbA1c", expected: "synthetic-lab-a" },
  { query: "Creatinine", expected: "synthetic-lab-b" },
  { query: "Demoformin", expected: "synthetic-lab-a" },
];

function normalized(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function precisionRecall(results: Set<string>, expected: Set<string>, k = 5) {
  const top = [...results].slice(0, k);
  const relevant = top.filter((id) => expected.has(id)).length;
  return {
    precisionAtK: relevant / k,
    recallAtK: expected.size ? relevant / expected.size : 0,
  };
}

function graphEntityKey(
  sourceDocumentId: string,
  type: string,
  value: string,
  page: number | null,
) {
  return `${sourceDocumentId}|${type}|${normalized(value)}|${page ?? ""}`;
}

function expectedGraph(casesWithIds: Array<{ sourceDocumentId: string; data: SyntheticCase }>) {
  const entities = new Set<string>();
  const relationships = new Set<string>();
  const addNode = (doc: string, type: string, value: string, page: number | null) => {
    const key = graphEntityKey(doc, type, value, page);
    entities.add(key);
    return { type, value, page, key };
  };
  const addEdge = (
    doc: string,
    type: string,
    from: { type: string; value: string; page: number | null },
    to: { type: string; value: string; page: number | null },
    page: number | null,
  ) => {
    relationships.add(
      `${doc}|${type}|${from.type}|${normalized(from.value)}|${to.type}|${normalized(to.value)}|${page ?? ""}`,
    );
  };
  for (const { sourceDocumentId, data } of casesWithIds) {
    const patient = addNode(sourceDocumentId, "PATIENT", "Patient record", null);
    const report = addNode(sourceDocumentId, "MEDICAL_DOCUMENT", "Medical document", null);
    addEdge(sourceDocumentId, "HAS_REPORT", patient, report, null);
    for (const observation of data.observations) {
      const value = `${observation.test}: ${observation.result}${observation.unit ? ` ${observation.unit}` : ""}`;
      const observed = addNode(sourceDocumentId, "OBSERVATION", value, observation.page);
      const lab = addNode(sourceDocumentId, "LAB_TEST", observation.test, observation.page);
      addEdge(sourceDocumentId, "HAS_OBSERVATION", patient, observed, observation.page);
      addEdge(sourceDocumentId, "CONTAINS_RESULT", report, observed, observation.page);
      addEdge(sourceDocumentId, "MEASURED_BY", observed, lab, observation.page);
    }
    for (const diagnosis of data.diagnoses) {
      const node = addNode(sourceDocumentId, "DIAGNOSIS", diagnosis, null);
      addEdge(sourceDocumentId, "HAS_DIAGNOSIS", report, node, null);
    }
    for (const medication of data.medications) {
      const node = addNode(sourceDocumentId, "MEDICATION", medication, null);
      addEdge(sourceDocumentId, "HAS_MEDICATION", report, node, null);
    }
  }
  return { entities, relationships };
}

async function main() {
  const testUri = process.env.TEST_MONGODB_URI;
  if (!testUri)
    throw new Error("Set TEST_MONGODB_URI to a disposable MongoDB test deployment.");
  if (!process.env.SHEBAMED_PROTECTED_DB_NAME)
    process.env.SHEBAMED_PROTECTED_DB_NAME =
      process.env.MONGODB_DB_NAME ||
      decodeURIComponent(new URL(testUri).pathname.slice(1)) ||
      "shebamed";
  await prepareTestDatabase();
  try {
    const database = await db();
    const patientId = new ObjectId().toHexString();
    const casesWithIds: Array<{ sourceDocumentId: string; data: SyntheticCase }> = [];
    for (const data of cases) {
      const sourceDocumentId = new ObjectId().toHexString();
      const extraction = extractionSchema.parse({
        title: data.filename,
        category: "LAB_REPORT",
        reportDate: data.reportDate,
        laboratory: "Synthetic benchmark",
        hospital: null,
        observations: data.observations,
        diagnoses: data.diagnoses,
        medications: data.medications,
      });
      await database.collection("medical_documents").insertOne({
        _id: new ObjectId(sourceDocumentId),
        patientId,
        filename: data.filename,
        category: "LAB_REPORT",
        reportDate: data.reportDate,
        status: "COMPLETED",
        verification: "PATIENT_CONFIRMED",
        contentHash: data.tag,
        processingVersion: "synthetic-benchmark",
        confirmed: extraction,
        createdAt: new Date(),
      });
      if (data.observations.length)
        await database.collection("medical_observations").insertMany(
          data.observations.map((observation) => ({
            ...observation,
            patientId,
            documentId: sourceDocumentId,
            filename: data.filename,
            category: "LAB_REPORT",
            reportDate: data.reportDate,
            verification: "PATIENT_CONFIRMED",
            contentHash: data.tag,
          })),
        );
      await database.collection("document_chunks").insertOne({
        patientId,
        documentId: sourceDocumentId,
        page: 1,
        filename: data.filename,
        reportDate: data.reportDate,
        category: "LAB_REPORT",
        verification: "PATIENT_CONFIRMED",
        extractionMethod: "SELECTABLE_TEXT",
        text: data.text,
      });
      await ingestMedicalGraph(database, {
        patientId,
        sourceDocumentId,
        contentHash: data.tag,
        verificationStatus: "PATIENT_CONFIRMED",
        extractionMethod: "PATIENT_REVIEW",
        extraction,
      });
      casesWithIds.push({ sourceDocumentId, data });
    }

    const user = { _id: new ObjectId(patientId), role: "PATIENT" };
    const sourceDocuments = await database
      .collection("medical_documents")
      .find({ patientId })
      .toArray();
    const perQuery: Array<Record<string, unknown>> = [];
    for (const item of queries) {
      const lexicalStarted = performance.now();
      const lexical = await retrieveEvidence(user, patientId, item.query, {
        includeGraph: false,
      });
      const lexicalMs = performance.now() - lexicalStarted;
      const lexicalIds = new Set([
        ...lexical.observations.map((entry) => entry.documentId),
        ...lexical.passages.map((entry) => entry.documentId),
      ]);
      const graphStarted = performance.now();
      const graph = await retrieveMedicalGraphContext(
        database,
        patientId,
        sourceDocuments,
        item.query,
      );
      const graphMs = performance.now() - graphStarted;
      const graphIds = new Set([
        ...graph.nodes.map((entry) => entry.sourceDocumentId),
        ...graph.relationships.map((entry) => entry.sourceDocumentId),
      ]);
      const hybridStarted = performance.now();
      const hybrid = await retrieveEvidence(user, patientId, item.query);
      const hybridMs = performance.now() - hybridStarted;
      const hybridIds = new Set([
        ...hybrid.observations.map((entry) => entry.documentId),
        ...hybrid.passages.map((entry) => entry.documentId),
        ...hybrid.graphContext.nodes.map((entry) => entry.sourceDocumentId),
        ...hybrid.graphContext.relationships.map((entry) => entry.sourceDocumentId),
      ]);
      const expectedId = casesWithIds.find((entry) => entry.data.tag === item.expected)?.sourceDocumentId;
      if (!expectedId) throw new Error(`Missing synthetic ground truth for ${item.query}`);
      perQuery.push({
        query: item.query,
        expectedSourceDocumentId: expectedId,
        lexical: {
          ...precisionRecall(lexicalIds, new Set([expectedId])),
          latencyMs: Number(lexicalMs.toFixed(2)),
        },
        graphOnly: {
          ...precisionRecall(graphIds, new Set([expectedId])),
          latencyMs: Number(graphMs.toFixed(2)),
        },
        hybrid: {
          ...precisionRecall(hybridIds, new Set([expectedId])),
          latencyMs: Number(hybridMs.toFixed(2)),
        },
      });
    }

    const actualNodes = await database
      .collection("medical_graph_nodes")
      .find({ patientId })
      .toArray();
    const actualEdges = await database
      .collection("medical_graph_edges")
      .find({ patientId })
      .toArray();
    const nodeById = new Map(actualNodes.map((node) => [node._id, node]));
    const expected = expectedGraph(casesWithIds);
    const actualEntityKeys = new Set(
      actualNodes.map((node) =>
        graphEntityKey(
          String(node.sourceDocumentId),
          String(node.type),
          String(node.value),
          typeof node.sourcePage === "number" ? node.sourcePage : null,
        ),
      ),
    );
    const actualRelationshipKeys = new Set(
      actualEdges.flatMap((edge) => {
        const from = nodeById.get(edge.fromNodeId);
        const to = nodeById.get(edge.toNodeId);
        if (!from || !to) return [];
        return [
          `${edge.sourceDocumentId}|${edge.type}|${from.type}|${normalized(from.value)}|${to.type}|${normalized(to.value)}|${edge.sourcePage ?? ""}`,
        ];
      }),
    );
    const scoreSets = (actual: Set<string>, truth: Set<string>) => {
      const matches = [...actual].filter((value) => truth.has(value)).length;
      return {
        precision: actual.size ? matches / actual.size : 0,
        recall: truth.size ? matches / truth.size : 0,
        truePositives: matches,
        predicted: actual.size,
        expected: truth.size,
      };
    };
    const allowedDocumentIds = new Set(casesWithIds.map((entry) => entry.sourceDocumentId));
    const graphCitationProvenance = actualNodes.length
      ? actualNodes.filter(
          (node) =>
            allowedDocumentIds.has(String(node.sourceDocumentId)) &&
            (node.sourcePage === null ||
              (Number.isInteger(node.sourcePage) && Number(node.sourcePage) > 0)),
        ).length / actualNodes.length
      : 0;
    console.log(JSON.stringify({
      dataset: "synthetic-only",
      queryCount: queries.length,
      retrievalAtK: 5,
      entity: scoreSets(actualEntityKeys, expected.entities),
      relationship: scoreSets(actualRelationshipKeys, expected.relationships),
      citationProvenanceCoverage: graphCitationProvenance,
      queries: perQuery,
      notMeasured: {
        citationQuoteAccuracy: "No model-generated citations are evaluated by this retrieval-only benchmark.",
        answerFaithfulness: "No Groq answer generation or clinical review is performed.",
        groqTokens: "No Groq calls are made.",
      },
    }, null, 2));
  } finally {
    await cleanupTestDatabase();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Graph benchmark failed");
  process.exitCode = 1;
});
