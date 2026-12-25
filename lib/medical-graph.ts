import { createHash } from "node:crypto";
import type { ClientSession, Db, Document } from "mongodb";
import { z } from "zod";
import type { Extraction } from "./processing";
import { isClinicalCategory, isConfirmedHistory, normalizeCategory } from "./medical";

export const medicalGraphVersion = 1;
export const medicalGraphNodeTypes = [
  "PATIENT",
  "DIAGNOSIS",
  "SYMPTOM",
  "MEDICATION",
  "LAB_TEST",
  "BIOMARKER",
  "OBSERVATION",
  "PRESCRIPTION",
  "MEDICAL_DOCUMENT",
  "ENCOUNTER",
] as const;
export const medicalGraphRelationshipTypes = [
  "HAS_DIAGNOSIS",
  "HAS_SYMPTOM",
  "HAS_MEDICATION",
  "HAS_OBSERVATION",
  "HAS_REPORT",
  "CONTAINS_RESULT",
  "PRESCRIBED_FOR",
  "RELATED_TO",
  "MEASURED_BY",
  "OBSERVED_DURING",
] as const;
export const graphVerificationSchema = z.enum([
  "OCR_EXTRACTED",
  "AI_EXTRACTED",
  "PATIENT_CONFIRMED",
  "CLINICIAN_VERIFIED",
  "CLINICIAN_AUTHORED",
  "UNREVIEWED",
]);
export const graphExtractionMethodSchema = z.enum([
  "OCR_STRUCTURED_EXTRACTION",
  "GROQ_STRUCTURED_EXTRACTION",
  "PATIENT_REVIEW",
  "CLINICIAN_AUTHORED",
]);

export const medicalGraphNodeSchema = z.object({
  _id: z.string().min(1),
  type: z.enum(medicalGraphNodeTypes),
  value: z.string().trim().min(1).max(1000),
  normalizedValue: z.string().min(1).max(1000),
  patientId: z.string().regex(/^[a-f\d]{24}$/i),
  sourceDocumentId: z.string().regex(/^[a-f\d]{24}$/i),
  sourcePage: z.number().int().positive().nullable(),
  extractionMethod: graphExtractionMethodSchema,
  verificationStatus: graphVerificationSchema,
  confidence: z.number().min(0).max(1).nullable(),
  contentHash: z.string().min(1).max(128),
  graphVersion: z.number().int().positive(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export const medicalGraphEdgeSchema = z.object({
  _id: z.string().min(1),
  type: z.enum(medicalGraphRelationshipTypes),
  fromNodeId: z.string().min(1),
  toNodeId: z.string().min(1),
  patientId: z.string().regex(/^[a-f\d]{24}$/i),
  sourceDocumentId: z.string().regex(/^[a-f\d]{24}$/i),
  sourcePage: z.number().int().positive().nullable(),
  extractionMethod: graphExtractionMethodSchema,
  verificationStatus: graphVerificationSchema,
  confidence: z.number().min(0).max(1).nullable(),
  contentHash: z.string().min(1).max(128),
  graphVersion: z.number().int().positive(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type MedicalGraphNode = z.infer<typeof medicalGraphNodeSchema>;
export type MedicalGraphEdge = z.infer<typeof medicalGraphEdgeSchema>;

const relationshipEndpoints: Record<
  (typeof medicalGraphRelationshipTypes)[number],
  ReadonlyArray<readonly [MedicalGraphNode["type"], MedicalGraphNode["type"]]>
> = {
  HAS_DIAGNOSIS: [["MEDICAL_DOCUMENT", "DIAGNOSIS"]],
  HAS_SYMPTOM: [["MEDICAL_DOCUMENT", "SYMPTOM"]],
  HAS_MEDICATION: [["MEDICAL_DOCUMENT", "MEDICATION"]],
  HAS_OBSERVATION: [["PATIENT", "OBSERVATION"]],
  HAS_REPORT: [["PATIENT", "MEDICAL_DOCUMENT"]],
  CONTAINS_RESULT: [["MEDICAL_DOCUMENT", "OBSERVATION"]],
  PRESCRIBED_FOR: [["PRESCRIPTION", "DIAGNOSIS"]],
  RELATED_TO: [["DIAGNOSIS", "SYMPTOM"], ["MEDICATION", "DIAGNOSIS"]],
  MEASURED_BY: [["OBSERVATION", "LAB_TEST"], ["OBSERVATION", "BIOMARKER"]],
  OBSERVED_DURING: [["OBSERVATION", "ENCOUNTER"]],
};

function normalized(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function stableId(parts: string[]) {
  return createHash("sha256").update(parts.join("\u001f")).digest("hex");
}

function validRelationship(type: MedicalGraphEdge["type"], from: MedicalGraphNode, to: MedicalGraphNode) {
  return relationshipEndpoints[type].some(
    ([fromType, toType]) => from.type === fromType && to.type === toType,
  );
}

export function buildMedicalGraphProjection(input: {
  patientId: string;
  sourceDocumentId: string;
  contentHash: string;
  verificationStatus: MedicalGraphNode["verificationStatus"];
  extractionMethod: MedicalGraphNode["extractionMethod"];
  extraction: Extraction;
  now?: Date;
}) {
  const patientId = z.string().regex(/^[a-f\d]{24}$/i).parse(input.patientId);
  const sourceDocumentId = z.string().regex(/^[a-f\d]{24}$/i).parse(input.sourceDocumentId);
  const now = input.now ?? new Date();
  const nodes = new Map<string, MedicalGraphNode>();
  const edges = new Map<string, MedicalGraphEdge>();
  const addNode = (type: MedicalGraphNode["type"], value: string, page: number | null) => {
    const text = value.trim().slice(0, 1000);
    const key = normalized(text);
    if (!key) return null;
    const id = stableId([patientId, sourceDocumentId, type, key, String(page ?? "")]);
    const parsed = medicalGraphNodeSchema.parse({
      _id: id,
      type,
      value: text,
      normalizedValue: key,
      patientId,
      sourceDocumentId,
      sourcePage: page,
      extractionMethod: input.extractionMethod,
      verificationStatus: input.verificationStatus,
      confidence: null,
      contentHash: input.contentHash,
      graphVersion: medicalGraphVersion,
      createdAt: now,
      updatedAt: now,
    });
    nodes.set(id, parsed);
    return parsed;
  };
  const addEdge = (
    type: MedicalGraphEdge["type"],
    from: MedicalGraphNode | null,
    to: MedicalGraphNode | null,
    page: number | null,
  ) => {
    if (!from || !to || !validRelationship(type, from, to)) return;
    const id = stableId([patientId, sourceDocumentId, type, from._id, to._id, String(page ?? "")]);
    edges.set(
      id,
      medicalGraphEdgeSchema.parse({
        _id: id,
        type,
        fromNodeId: from._id,
        toNodeId: to._id,
        patientId,
        sourceDocumentId,
        sourcePage: page,
        extractionMethod: input.extractionMethod,
        verificationStatus: input.verificationStatus,
        confidence: null,
        contentHash: input.contentHash,
        graphVersion: medicalGraphVersion,
        createdAt: now,
        updatedAt: now,
      }),
    );
  };

  const patient = addNode("PATIENT", "Patient record", null);
  const report = addNode("MEDICAL_DOCUMENT", "Medical document", null);
  addEdge("HAS_REPORT", patient, report, null);

  for (const observation of input.extraction.observations) {
    const page = observation.page;
    const result = `${observation.test}: ${observation.result}${observation.unit ? ` ${observation.unit}` : ""}`;
    const node = addNode("OBSERVATION", result, page);
    const lab = addNode("LAB_TEST", observation.test, page);
    addEdge("HAS_OBSERVATION", patient, node, page);
    addEdge("CONTAINS_RESULT", report, node, page);
    addEdge("MEASURED_BY", node, lab, page);
  }
  for (const diagnosis of new Set(input.extraction.diagnoses)) {
    const node = addNode("DIAGNOSIS", diagnosis, null);
    addEdge("HAS_DIAGNOSIS", report, node, null);
  }
  for (const medication of new Set(input.extraction.medications)) {
    const node = addNode("MEDICATION", medication, null);
    addEdge("HAS_MEDICATION", report, node, null);
  }

  return {
    nodes: [...nodes.values()],
    edges: [...edges.values()],
  };
}

export async function ingestMedicalGraph(
  database: Db,
  input: Parameters<typeof buildMedicalGraphProjection>[0],
  session?: ClientSession,
) {
  const projection = buildMedicalGraphProjection(input);
  const nodes = database.collection<MedicalGraphNode>("medical_graph_nodes");
  const edges = database.collection<MedicalGraphEdge>("medical_graph_edges");
  if (projection.nodes.length) {
    await nodes.bulkWrite(
      projection.nodes.map((node) => ({
        replaceOne: { filter: { _id: node._id }, replacement: node, upsert: true },
      })),
      { ordered: true, session },
    );
  }
  if (projection.edges.length) {
    await edges.bulkWrite(
      projection.edges.map((edge) => ({
        replaceOne: { filter: { _id: edge._id }, replacement: edge, upsert: true },
      })),
      { ordered: true, session },
    );
  }
  const nodeIds = projection.nodes.map((node) => node._id);
  const edgeIds = projection.edges.map((edge) => edge._id);
  await Promise.all([
    nodes.deleteMany({
      patientId: input.patientId,
      sourceDocumentId: input.sourceDocumentId,
      ...(nodeIds.length ? { _id: { $nin: nodeIds } } : {}),
    }, { session }),
    edges.deleteMany({
      patientId: input.patientId,
      sourceDocumentId: input.sourceDocumentId,
      ...(edgeIds.length ? { _id: { $nin: edgeIds } } : {}),
    }, { session }),
  ]);
  return { nodeCount: projection.nodes.length, edgeCount: projection.edges.length };
}

export async function deleteMedicalGraphDocument(
  database: Db,
  patientId: string,
  sourceDocumentId: string,
  session?: ClientSession,
) {
  await Promise.all([
    database.collection("medical_graph_nodes").deleteMany(
      { patientId, sourceDocumentId },
      { session },
    ),
    database.collection("medical_graph_edges").deleteMany(
      { patientId, sourceDocumentId },
      { session },
    ),
  ]);
}

export type GraphContext = {
  nodes: Array<{
    type: MedicalGraphNode["type"];
    value: string;
    verificationStatus: MedicalGraphNode["verificationStatus"];
    sourceDocumentId: string;
    page: number;
    quote: string;
  }>;
  relationships: Array<{
    type: MedicalGraphEdge["type"];
    from: string;
    to: string;
    verificationStatus: MedicalGraphEdge["verificationStatus"];
    sourceDocumentId: string;
    page: number;
    quote: string;
  }>;
};

function provenanceScore(status: MedicalGraphNode["verificationStatus"]) {
  if (status === "CLINICIAN_VERIFIED" || status === "CLINICIAN_AUTHORED") return 3;
  if (status === "PATIENT_CONFIRMED") return 2;
  if (status === "AI_EXTRACTED") return 1;
  return 0;
}

export async function retrieveMedicalGraphContext(
  database: Db,
  patientId: string,
  authorizedDocuments: Document[],
  question: string,
  options: { maxNodes?: number; maxEdges?: number; depth?: number; timeoutMs?: number } = {},
): Promise<GraphContext> {
  const ids = [...new Set(
    authorizedDocuments
      .filter(
        (doc) =>
          isClinicalCategory(normalizeCategory(doc.category)) &&
          (isConfirmedHistory(doc.verification) ||
            (doc.documentSource === "PHARMACY_DISPENSING" && doc.pharmacyDispensing)),
      )
      .map((doc) => String(doc._id))
      .filter((id) => /^[a-f\d]{24}$/i.test(id)),
  )];
  if (!ids.length) return { nodes: [], relationships: [] };
  const maxNodes = Math.min(32, Math.max(1, options.maxNodes ?? 20));
  const maxEdges = Math.min(48, Math.max(1, options.maxEdges ?? 24));
  const depth = Math.min(2, Math.max(1, options.depth ?? 2));
  const maxTimeMS = Math.min(2000, Math.max(100, options.timeoutMs ?? 1000));
  const [storedNodes, storedEdges] = await Promise.all([
    database
      .collection<MedicalGraphNode>("medical_graph_nodes")
      .find({ patientId, sourceDocumentId: { $in: ids }, graphVersion: medicalGraphVersion })
      .maxTimeMS(maxTimeMS)
      .limit(300)
      .toArray(),
    database
      .collection<MedicalGraphEdge>("medical_graph_edges")
      .find({ patientId, sourceDocumentId: { $in: ids }, graphVersion: medicalGraphVersion })
      .maxTimeMS(maxTimeMS)
      .limit(500)
      .toArray(),
  ]);
  const validNodes = storedNodes.map((node) => medicalGraphNodeSchema.safeParse(node))
    .filter((result) => result.success)
    .map((result) => result.data);
  const validEdges = storedEdges.map((edge) => medicalGraphEdgeSchema.safeParse(edge))
    .filter((result) => result.success)
    .map((result) => result.data);
  const nodeById = new Map(validNodes.map((node) => [node._id, node]));
  const documentById = new Map(
    authorizedDocuments.map((document) => [String(document._id), document]),
  );
  const currentVerification = (node: MedicalGraphNode) => {
    const stored = node.verificationStatus;
    const current = documentById.get(node.sourceDocumentId)?.verification;
    return isConfirmedHistory(current) ? current : stored;
  };
  const supportedEdges = validEdges.filter((edge) => {
    const from = nodeById.get(edge.fromNodeId);
    const to = nodeById.get(edge.toNodeId);
    return !!from && !!to && validRelationship(edge.type, from, to);
  });
  const stopWords = new Set([
    "a", "an", "and", "are", "do", "for", "have", "how", "i", "in", "is",
    "me", "medical", "my", "of", "on", "patient", "record", "records",
    "report", "reports", "show", "the", "what", "which", "with", "your",
  ]);
  const terms = new Set(
    question
      .normalize("NFKC")
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((term) => term.length > 2 && !stopWords.has(term)),
  );
  const rank = (node: MedicalGraphNode) => {
    const text = `${node.normalizedValue} ${node.type.toLowerCase()}`;
    let score = [...terms].reduce((sum, term) => sum + (text.includes(term) ? 1 : 0), 0);
    if (score)
      score += provenanceScore(
        graphVerificationSchema.parse(currentVerification(node)),
      );
    return score;
  };
  const seeds = validNodes
    .map((node) => ({ node, score: rank(node) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.node._id.localeCompare(b.node._id))
    .slice(0, maxNodes);
  const visitedNodes = new Set(seeds.map(({ node }) => node._id));
  const selectedEdges = new Map<string, MedicalGraphEdge>();
  let frontier = new Set(visitedNodes);
  for (let level = 0; level < depth && frontier.size && visitedNodes.size < maxNodes; level += 1) {
    const next = new Set<string>();
    for (const edge of supportedEdges) {
      if (selectedEdges.size >= maxEdges) break;
      const touchesFrom = frontier.has(edge.fromNodeId);
      const touchesTo = frontier.has(edge.toNodeId);
      if (!touchesFrom && !touchesTo) continue;
      const otherId = touchesFrom ? edge.toNodeId : edge.fromNodeId;
      if (!nodeById.has(otherId)) continue;
      selectedEdges.set(edge._id, edge);
      if (!visitedNodes.has(otherId)) {
        visitedNodes.add(otherId);
        next.add(otherId);
      }
    }
    frontier = next;
  }
  const selectedNodes = [...visitedNodes]
    .map((id) => nodeById.get(id))
    .filter((node): node is MedicalGraphNode => !!node)
    .slice(0, maxNodes);
  const pageFor = (page: number | null) => page ?? 1;
  const context: GraphContext = { nodes: [], relationships: [] };
  const contextNodeIds = new Set<string>();
  const contextLimit = 6000;
  for (const node of selectedNodes) {
    const value = node.value.slice(0, 300);
    const candidate = {
      type: node.type,
      value,
      verificationStatus: graphVerificationSchema.parse(currentVerification(node)),
      sourceDocumentId: node.sourceDocumentId,
      page: pageFor(node.sourcePage),
      quote: value,
    };
    context.nodes.push(candidate);
    if (JSON.stringify(context).length > contextLimit) {
      context.nodes.pop();
      break;
    }
    contextNodeIds.add(node._id);
  }
  for (const edge of selectedEdges.values()) {
    const from = nodeById.get(edge.fromNodeId)!;
    const to = nodeById.get(edge.toNodeId)!;
    if (!contextNodeIds.has(from._id) || !contextNodeIds.has(to._id)) continue;
    const candidate = {
      type: edge.type,
      from: `${from.type}: ${from.value.slice(0, 300)}`,
      to: `${to.type}: ${to.value.slice(0, 300)}`,
      verificationStatus: graphVerificationSchema.parse(
        currentVerification(from),
      ),
      sourceDocumentId: edge.sourceDocumentId,
      page: pageFor(edge.sourcePage),
      quote: `${from.value.slice(0, 300)} ${edge.type} ${to.value.slice(0, 300)}`,
    };
    context.relationships.push(candidate);
    if (JSON.stringify(context).length > contextLimit) {
      context.relationships.pop();
      break;
    }
  }
  return context;
}

export type MedicalGraphVisualizationSource = {
  id: string;
  filename: string;
  reportDate: string | null;
  verification: string;
  category: string;
  hasOriginalFile: boolean;
  recordUrl: string;
};

export type MedicalGraphVisualizationNode = {
  id: string;
  type: MedicalGraphNode["type"];
  value: string;
  verificationStatus: MedicalGraphNode["verificationStatus"];
  sourceDocumentId: string;
  sourcePage: number | null;
  confidence: number | null;
  extractionMethod: MedicalGraphNode["extractionMethod"];
};

export type MedicalGraphVisualizationEdge = {
  id: string;
  type: MedicalGraphEdge["type"];
  fromNodeId: string;
  toNodeId: string;
  verificationStatus: MedicalGraphEdge["verificationStatus"];
  sourceDocumentId: string;
  sourcePage: number | null;
  confidence: number | null;
};

export type MedicalGraphVisualizationPage = {
  nodes: MedicalGraphVisualizationNode[];
  edges: MedicalGraphVisualizationEdge[];
  sources: MedicalGraphVisualizationSource[];
  nextOffset: number | null;
  truncated: boolean;
};

const visualizationPageSize = 5;
const visualizationNodeLimit = 2500;
const visualizationEdgeLimit = 3000;

function isoDate(value: unknown) {
  const date =
    value instanceof Date
      ? value
      : typeof value === "string"
        ? new Date(value)
        : null;
  return date && Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export async function retrieveMedicalGraphVisualizationPage(
  database: Db,
  patientId: string,
  authorizedDocuments: Document[],
  offset: number,
): Promise<MedicalGraphVisualizationPage> {
  const documents = authorizedDocuments
    .filter(
      (doc) =>
        String(doc.patientId) === patientId &&
        isClinicalCategory(normalizeCategory(doc.category)) &&
        (isConfirmedHistory(doc.verification) ||
          (doc.documentSource === "PHARMACY_DISPENSING" && doc.pharmacyDispensing)),
    )
    .filter((doc) => /^[a-f\d]{24}$/i.test(String(doc._id)))
    .sort((a, b) => String(a._id).localeCompare(String(b._id)));
  const pageDocuments = documents.slice(offset, offset + visualizationPageSize);
  const sourceDocumentIds = pageDocuments.map((doc) => String(doc._id));
  if (!sourceDocumentIds.length)
    return {
      nodes: [],
      edges: [],
      sources: [],
      nextOffset: null,
      truncated: false,
    };

  const filter = {
    patientId,
    sourceDocumentId: { $in: sourceDocumentIds },
    graphVersion: medicalGraphVersion,
  };
  const [storedNodes, storedEdges] = await Promise.all([
    database
      .collection<MedicalGraphNode>("medical_graph_nodes")
      .find(filter)
      .sort({ sourceDocumentId: 1, _id: 1 })
      .maxTimeMS(2000)
      .limit(visualizationNodeLimit + 1)
      .toArray(),
    database
      .collection<MedicalGraphEdge>("medical_graph_edges")
      .find(filter)
      .sort({ sourceDocumentId: 1, _id: 1 })
      .maxTimeMS(2000)
      .limit(visualizationEdgeLimit + 1)
      .toArray(),
  ]);
  const truncated =
    storedNodes.length > visualizationNodeLimit ||
    storedEdges.length > visualizationEdgeLimit;
  const rawNodes = storedNodes.slice(0, visualizationNodeLimit);
  const validNodes = rawNodes
    .map((node) => medicalGraphNodeSchema.safeParse(node))
    .filter((result) => result.success)
    .map((result) => result.data)
    .filter(
      (node) =>
        node.patientId === patientId &&
        sourceDocumentIds.includes(node.sourceDocumentId),
    );
  const nodeById = new Map(validNodes.map((node) => [node._id, node]));
  const documentById = new Map(
    pageDocuments.map((doc) => [String(doc._id), doc]),
  );
  const currentVerification = (
    status: MedicalGraphNode["verificationStatus"],
    sourceDocumentId: string,
  ) => {
    const current = documentById.get(sourceDocumentId)?.verification;
    return graphVerificationSchema.parse(
      isConfirmedHistory(current) ? current : status,
    );
  };
  const nodes: MedicalGraphVisualizationNode[] = validNodes.map((node) => ({
    id: node._id,
    type: node.type,
    value: node.value,
    verificationStatus: currentVerification(
      node.verificationStatus,
      node.sourceDocumentId,
    ),
    sourceDocumentId: node.sourceDocumentId,
    sourcePage: node.sourcePage,
    confidence: node.confidence,
    extractionMethod: node.extractionMethod,
  }));
  const edges: MedicalGraphVisualizationEdge[] = storedEdges
    .slice(0, visualizationEdgeLimit)
    .map((edge) => medicalGraphEdgeSchema.safeParse(edge))
    .filter((result) => result.success)
    .map((result) => result.data)
    .filter((edge) => {
      const from = nodeById.get(edge.fromNodeId);
      const to = nodeById.get(edge.toNodeId);
      return (
        edge.patientId === patientId &&
        sourceDocumentIds.includes(edge.sourceDocumentId) &&
        !!from &&
        !!to &&
        from.sourceDocumentId === edge.sourceDocumentId &&
        to.sourceDocumentId === edge.sourceDocumentId &&
        validRelationship(edge.type, from, to)
      );
    })
    .map((edge) => ({
      id: edge._id,
      type: edge.type,
      fromNodeId: edge.fromNodeId,
      toNodeId: edge.toNodeId,
      verificationStatus: currentVerification(
        edge.verificationStatus,
        edge.sourceDocumentId,
      ),
      sourceDocumentId: edge.sourceDocumentId,
      sourcePage: edge.sourcePage,
      confidence: edge.confidence,
    }));
  const sources: MedicalGraphVisualizationSource[] = pageDocuments.map((doc) => {
    const id = String(doc._id);
    return {
      id,
      filename:
        typeof doc.filename === "string" && doc.filename.trim()
          ? doc.filename
          : "Medical record",
      reportDate: isoDate(doc.reportDate),
      verification:
        typeof doc.verification === "string"
          ? doc.verification
          : "UNREVIEWED",
      category: normalizeCategory(doc.category),
      hasOriginalFile: Boolean(doc.fileId),
      recordUrl: `/patient/records/${encodeURIComponent(id)}`,
    };
  });
  const nextOffset =
    offset + pageDocuments.length < documents.length
      ? offset + pageDocuments.length
      : null;

  return { nodes, edges, sources, nextOffset, truncated };
}
