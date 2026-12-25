import { z } from "zod";
import type { Document } from "mongodb";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { db } from "../db";
import {
  AppError,
  audit,
  authorize,
  allowedRecords,
  grantsFor,
  grantMatches,
  oid,
} from "../security";
import { isClinicalCategory, isConfirmedHistory, normalizeCategory } from "../medical";
import {
  graphVerificationSchema,
  medicalGraphNodeTypes,
  medicalGraphRelationshipTypes,
  retrieveMedicalGraphContext,
} from "../medical-graph";
import {
  listPulseMeasurements,
  pulseHistoryResponseSchema,
  requirePulsePatient,
} from "../pulse-measurements";
import { listAppointments } from "../telemedicine";

const patientIdSchema = z.string().regex(/^[a-f\d]{24}$/i).optional();
export const mcpToolSchemas = {
  get_patient_profile: z.object({ patientId: patientIdSchema }),
  search_medical_records: z.object({
    patientId: patientIdSchema,
    query: z.string().trim().min(2).max(160),
  }),
  get_latest_lab_results: z.object({ patientId: patientIdSchema }),
  get_medication_history: z.object({ patientId: patientIdSchema }),
  get_prescription_details: z.object({
    patientId: patientIdSchema,
    documentId: z.string().regex(/^[a-f\d]{24}$/i),
  }),
  get_appointment_history: z.object({}).strict(),
  get_pulse_history: z.object({
    days: z.union([z.literal(7), z.literal(30), z.literal(90)]).default(30),
  }).strict(),
  search_patient_knowledge_graph: z.object({
    patientId: patientIdSchema,
    query: z.string().trim().min(2).max(160),
  }),
};

type ToolContext = {
  user: Document;
  fixedPatientId?: string;
};

const readOnlyAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  openWorldHint: false,
};
const citationSchema = z.object({
  documentId: z.string().regex(/^[a-f\d]{24}$/i),
  page: z.number().int().positive(),
  quote: z.string().max(1000),
});
const mcpToolOutputSchemas = {
  get_patient_profile: z.object({
    profile: z.object({
      name: z.string(),
      dateOfBirth: z.union([z.string(), z.null()]),
      gender: z.union([z.string(), z.null()]),
    }).nullable(),
  }),
  search_medical_records: z.object({
    records: z.array(citationSchema.extend({
      filename: z.string(),
      verification: z.string(),
    })).max(8),
  }),
  get_latest_lab_results: z.object({
    results: z.array(citationSchema.extend({
      test: z.string(),
      result: z.string(),
      unit: z.union([z.string(), z.null()]),
      reportDate: z.union([z.string(), z.null()]),
      verification: z.string(),
    })).max(24),
  }),
  get_medication_history: z.object({
    medications: z.array(citationSchema.extend({
      name: z.string(),
      verification: z.string(),
    })).max(40),
  }),
  get_prescription_details: z.object({
    prescription: z.object({
      documentId: z.string().regex(/^[a-f\d]{24}$/i),
      number: z.union([z.string(), z.null()]),
      status: z.string(),
      verification: z.string(),
      quote: z.string(),
      medicines: z.array(z.object({
        name: z.union([z.string(), z.null()]),
        strength: z.union([z.string(), z.null()]),
        dose: z.union([z.string(), z.null()]),
        frequency: z.union([z.string(), z.null()]),
        duration: z.union([z.string(), z.null()]),
        page: z.number().int().positive(),
      })).max(30),
    }),
  }),
  get_appointment_history: z.object({
    appointments: z.array(z.object({
      date: z.union([z.string(), z.null()]),
      status: z.union([z.string(), z.null()]),
      doctorName: z.union([z.string(), z.null()]),
      type: z.union([z.string(), z.null()]),
    })).max(20),
  }),
  get_pulse_history: pulseHistoryResponseSchema,
  search_patient_knowledge_graph: z.object({
    nodes: z.array(z.object({
      type: z.enum(medicalGraphNodeTypes),
      value: z.string(),
      verificationStatus: graphVerificationSchema,
      sourceDocumentId: z.string().regex(/^[a-f\d]{24}$/i),
      page: z.number().int().positive(),
      quote: z.string(),
    })).max(32),
    relationships: z.array(z.object({
      type: z.enum(medicalGraphRelationshipTypes),
      from: z.string(),
      to: z.string(),
      verificationStatus: graphVerificationSchema,
      sourceDocumentId: z.string().regex(/^[a-f\d]{24}$/i),
      page: z.number().int().positive(),
      quote: z.string(),
    })).max(48),
  }),
};

function isDispensingRecord(doc: Document) {
  return (
    !doc.fileId &&
    doc.documentSource === "PHARMACY_DISPENSING" &&
    !!doc.pharmacyDispensing
  );
}

function eligibleDocuments(documents: Document[]) {
  return documents.filter(
    (doc) =>
      (isConfirmedHistory(doc.verification) || isDispensingRecord(doc)) &&
      isClinicalCategory(normalizeCategory(doc.category)) &&
      (doc.documentSource !== "TELEMEDICINE_PRESCRIPTION" ||
        doc.issuedPrescription?.status === "ISSUED"),
  );
}

async function targetPatient(context: ToolContext, requested?: string) {
  const { user, fixedPatientId } = context;
  const ownId = String(user._id);
  if (user.role === "PATIENT" && requested && requested !== ownId)
    throw new AppError(403, "Patients can access only their own records");
  const patientId =
    fixedPatientId ??
    (user.role === "PATIENT" ? ownId : requested);
  if (!patientId) throw new AppError(400, "A patient identifier is required");
  if (!/^[a-f\d]{24}$/i.test(patientId))
    throw new AppError(400, "Invalid patient identifier");
  if (fixedPatientId && requested && requested !== fixedPatientId)
    throw new AppError(403, "The requested patient is outside this session");
  if (user.role === "PATIENT" && patientId !== ownId)
    throw new AppError(403, "Patients can access only their own records");
  await authorize(user, patientId, "QUERY_MEDICAL_HISTORY");
  return patientId;
}

async function requireAllRecordScope(user: Document, patientId: string) {
  if (user.role === "PATIENT" && String(user._id) === patientId) return;
  if (user.role !== "DOCTOR")
    throw new AppError(403, "This resource is not available for this provider role");
  const grants = await grantsFor(user, patientId);
  if (
    !grants.some(
      (grant) =>
        grant.scope === "ALL" &&
        grantMatches(grant, "QUERY_MEDICAL_HISTORY"),
    )
  )
    throw new AppError(
      403,
      "This resource requires an active all-records permission",
    );
}

async function recordDocuments(user: Document, patientId: string) {
  const docs = await allowedRecords(user, patientId, "QUERY_MEDICAL_HISTORY");
  return eligibleDocuments(docs);
}

async function logTool(user: Document, name: string, patientId: string) {
  await audit(String(user._id), `MCP_${name.toUpperCase()}`, patientId);
}

function response<S extends z.ZodType>(
  schema: S,
  data: unknown,
) {
  const parsed = schema.parse(data) as Record<string, unknown>;
  const serialized = JSON.stringify(parsed);
  return {
    content: [{ type: "text" as const, text: serialized }],
    structuredContent: parsed,
  };
}

function isoDate(value: unknown) {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" ? value : null;
}

export function createMedicalMcpServer(context: ToolContext) {
  const server = new McpServer(
    { name: "shebamed-medical-records", version: "1.0.0" },
    { capabilities: { tools: {} } },
  );
  const { user } = context;

  server.registerTool(
    "get_patient_profile",
    {
      title: "Get patient profile",
      description: "Read a minimum patient profile, subject to patient ownership or an active all-records grant.",
      inputSchema: mcpToolSchemas.get_patient_profile,
      outputSchema: mcpToolOutputSchemas.get_patient_profile,
      annotations: readOnlyAnnotations,
    },
    async ({ patientId: requested }) => {
      const patientId = await targetPatient(context, requested);
      await requireAllRecordScope(user, patientId);
      const d = await db();
      const profile = await d.collection("patient_profiles").findOne(
        { userId: patientId },
        { projection: { dateOfBirth: 1, gender: 1 } },
      );
      const account = await d.collection("users").findOne(
        { _id: oid(patientId), status: "ACTIVE" },
        { projection: { name: 1 } },
      );
      await logTool(user, "get_patient_profile", patientId);
      return response(mcpToolOutputSchemas.get_patient_profile, {
        profile: account
          ? {
              name: account.name,
              dateOfBirth: profile?.dateOfBirth ?? null,
              gender: profile?.gender ?? null,
            }
          : null,
      });
    },
  );

  server.registerTool(
    "search_medical_records",
    {
      title: "Search medical records",
      description: "Search page text from records permitted by the caller's current patient grant.",
      inputSchema: mcpToolSchemas.search_medical_records,
      outputSchema: mcpToolOutputSchemas.search_medical_records,
      annotations: readOnlyAnnotations,
    },
    async ({ patientId: requested, query }) => {
      const patientId = await targetPatient(context, requested);
      const docs = await recordDocuments(user, patientId);
      const docById = new Map(docs.map((doc) => [String(doc._id), doc]));
      const ids = [...docById.keys()];
      const terms = query.toLocaleLowerCase().split(/\s+/u).filter(Boolean);
      const chunks = ids.length
        ? await (await db())
            .collection("document_chunks")
            .find({ patientId, documentId: { $in: ids } })
            .limit(300)
            .toArray()
        : [];
      const records = chunks
        .filter((chunk) => terms.some((term) => String(chunk.text ?? "").toLocaleLowerCase().includes(term)))
        .slice(0, 8)
        .flatMap((chunk) => {
          const doc = docById.get(String(chunk.documentId));
          if (!doc) return [];
          return [{
            documentId: String(chunk.documentId),
            page: Number(chunk.page ?? 1),
            filename: String(doc.filename ?? "Medical record"),
            verification: String(doc.verification ?? "UNREVIEWED"),
            quote: String(chunk.text ?? "").slice(0, 1000),
          }];
        });
      await logTool(user, "search_medical_records", patientId);
      return response(mcpToolOutputSchemas.search_medical_records, { records });
    },
  );

  server.registerTool(
    "get_latest_lab_results",
    {
      title: "Get latest lab results",
      description: "Read recent structured laboratory observations from currently authorized records.",
      inputSchema: mcpToolSchemas.get_latest_lab_results,
      outputSchema: mcpToolOutputSchemas.get_latest_lab_results,
      annotations: readOnlyAnnotations,
    },
    async ({ patientId: requested }) => {
      const patientId = await targetPatient(context, requested);
      const docs = await recordDocuments(user, patientId);
      const docById = new Map(docs.map((doc) => [String(doc._id), doc]));
      const ids = [...docById.keys()];
      const observations = ids.length
        ? await (await db())
            .collection("medical_observations")
            .find({
              patientId,
              documentId: { $in: ids },
              verification: { $in: ["PATIENT_CONFIRMED", "CLINICIAN_VERIFIED", "CLINICIAN_AUTHORED"] },
            })
            .sort({ reportDate: -1 })
            .limit(24)
            .toArray()
        : [];
      const results = observations.flatMap((observation) => {
        const doc = docById.get(String(observation.documentId));
        if (!doc) return [];
        const page = Number(observation.page ?? 1);
        const quote = `${observation.test}: ${observation.result}${observation.unit ? ` ${observation.unit}` : ""}`;
        return [{
          documentId: String(observation.documentId),
          page,
          test: String(observation.test ?? ""),
          result: String(observation.result ?? ""),
          unit: observation.unit ?? null,
          reportDate: observation.reportDate ?? null,
          verification: String(observation.verification ?? "UNREVIEWED"),
          quote,
        }];
      });
      await logTool(user, "get_latest_lab_results", patientId);
      return response(mcpToolOutputSchemas.get_latest_lab_results, { results });
    },
  );

  server.registerTool(
    "get_medication_history",
    {
      title: "Get medication history",
      description: "Read medications explicitly present in patient-confirmed or clinician-authored records; this is not a statement of current use.",
      inputSchema: mcpToolSchemas.get_medication_history,
      outputSchema: mcpToolOutputSchemas.get_medication_history,
      annotations: readOnlyAnnotations,
    },
    async ({ patientId: requested }) => {
      const patientId = await targetPatient(context, requested);
      const docs = await recordDocuments(user, patientId);
      const medications = docs.flatMap((doc) => {
        const source = doc.confirmed ?? (doc.verification === "CLINICIAN_VERIFIED" ? doc.extracted : null);
        const names = [
          ...(Array.isArray(source?.medications) ? source.medications : []),
          ...((source?.prescription?.medicines ?? []).map((item: Document) =>
            [item.name, item.strength].filter(Boolean).join(" "),
          )),
        ];
        if (doc.documentSource === "TELEMEDICINE_PRESCRIPTION" && doc.issuedPrescription?.status === "ISSUED")
          names.push(...(doc.issuedPrescription.medicines ?? []).map((item: Document) =>
            [item.name, item.strength].filter(Boolean).join(" "),
          ));
        return [...new Set(names.map((name) => String(name).trim()).filter(Boolean))]
          .slice(0, 20)
          .map((name) => ({
            documentId: String(doc._id),
            page: 1,
            name,
            verification: String(doc.verification ?? "UNREVIEWED"),
            quote: name,
          }));
      });
      await logTool(user, "get_medication_history", patientId);
      return response(mcpToolOutputSchemas.get_medication_history, {
        medications: medications.slice(0, 40),
      });
    },
  );

  server.registerTool(
    "get_prescription_details",
    {
      title: "Get prescription details",
      description: "Read an existing authorized prescription; this tool cannot create or change prescriptions.",
      inputSchema: mcpToolSchemas.get_prescription_details,
      outputSchema: mcpToolOutputSchemas.get_prescription_details,
      annotations: readOnlyAnnotations,
    },
    async ({ patientId: requested, documentId }) => {
      const patientId = await targetPatient(context, requested);
      const docs = await recordDocuments(user, patientId);
      const doc = docs.find((entry) => String(entry._id) === documentId);
      if (!doc) throw new AppError(404, "Authorized prescription record not found");
      await authorize(user, patientId, "QUERY_MEDICAL_HISTORY", doc);
      const prescription =
        doc.documentSource === "TELEMEDICINE_PRESCRIPTION" &&
        doc.issuedPrescription?.status === "ISSUED"
          ? doc.issuedPrescription
          : doc.confirmed?.prescription;
      if (!prescription) throw new AppError(404, "Confirmed prescription details not found");
      const medicines = (prescription.medicines ?? []).slice(0, 30).map((item: Document) => ({
        name: item.name ?? null,
        strength: item.strength ?? null,
        dose: item.dose ?? null,
        frequency: item.frequency ?? null,
        duration: item.duration ?? null,
        page: Number(item.page ?? 1),
      }));
      await logTool(user, "get_prescription_details", patientId);
      return response(mcpToolOutputSchemas.get_prescription_details, {
        prescription: {
          documentId,
          number: prescription.prescriptionNumber ?? null,
          status: prescription.status ?? "PATIENT_CONFIRMED",
          verification: String(doc.verification ?? "UNREVIEWED"),
          medicines,
          quote: medicines.map((item: { name: string | null; strength: string | null }) =>
            [item.name, item.strength].filter(Boolean).join(" "),
          ).join("; "),
        },
      });
    },
  );

  server.registerTool(
    "get_appointment_history",
    {
      title: "Get appointment history",
      description: "Read a bounded list of the authenticated patient's or doctor's own appointments; no arbitrary patient selector is accepted.",
      inputSchema: mcpToolSchemas.get_appointment_history,
      outputSchema: mcpToolOutputSchemas.get_appointment_history,
      annotations: readOnlyAnnotations,
    },
    async () => {
      const appointments = await listAppointments(
        await db(),
        user,
        new Date(),
        undefined,
        { limit: 20, descending: true },
      );
      await logTool(user, "get_appointment_history", String(user._id));
      return response(mcpToolOutputSchemas.get_appointment_history, {
        appointments: appointments.map((appointment) => ({
          date: isoDate(appointment.startAt),
          status: appointment.status ?? null,
          doctorName: appointment.doctorSnapshot?.name ?? null,
          type: appointment.mode ?? null,
        })),
      });
    },
  );

  server.registerTool(
    "get_pulse_history",
    {
      title: "Get pulse history",
      description: "Read the authenticated patient's own completed pulse measurements; follows the existing patient-only Pulse permission.",
      inputSchema: mcpToolSchemas.get_pulse_history,
      outputSchema: mcpToolOutputSchemas.get_pulse_history,
      annotations: readOnlyAnnotations,
    },
    async ({ days }) => {
      requirePulsePatient(String(user.role));
      const patientId = String(user._id);
      const measurements = await listPulseMeasurements(await db(), patientId, days);
      await logTool(user, "get_pulse_history", patientId);
      return response(mcpToolOutputSchemas.get_pulse_history, { measurements });
    },
  );

  server.registerTool(
    "search_patient_knowledge_graph",
    {
      title: "Search patient knowledge graph",
      description: "Search a bounded graph projection derived from authorized records, preserving source and verification provenance.",
      inputSchema: mcpToolSchemas.search_patient_knowledge_graph,
      outputSchema: mcpToolOutputSchemas.search_patient_knowledge_graph,
      annotations: readOnlyAnnotations,
    },
    async ({ patientId: requested, query }) => {
      const patientId = await targetPatient(context, requested);
      const docs = await recordDocuments(user, patientId);
      const graph = await retrieveMedicalGraphContext(
        await db(),
        patientId,
        docs,
        query,
        { depth: 2, maxNodes: 20, maxEdges: 24, timeoutMs: 1000 },
      );
      await logTool(user, "search_patient_knowledge_graph", patientId);
      return response(mcpToolOutputSchemas.search_patient_knowledge_graph, graph);
    },
  );
  return server;
}

