import dns from "node:dns";
import { MongoClient, GridFSBucket, type Collection } from "mongodb";

export class ConfigurationError extends Error {
  constructor(
    message: string,
    public hint: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

let client: MongoClient | undefined;
let dnsApplied = false;

function configuredServers() {
  return (process.env.MONGODB_DNS_SERVERS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

export function configureDns(servers?: string[]) {
  const list = servers ?? configuredServers();
  if (!list.length) return;
  dns.setServers(list);
  dnsApplied = true;
}

function isResolverFailure(error: unknown) {
  const code = (error as { code?: string })?.code || "";
  const message = (error as Error)?.message || "";
  if (
    !["ECONNREFUSED", "ENOTFOUND", "ESERVFAIL", "ENODATA", "ETIMEOUT"].includes(
      code,
    )
  )
    return false;
  return (
    message.includes("querySrv") ||
    message.includes("queryTxt") ||
    message.includes("getaddrinfo")
  );
}

export function connection() {
  if (!process.env.MONGODB_URI)
    throw new ConfigurationError(
      "Database is not configured",
      "Set MONGODB_URI in .env.local and restart the server.",
    );
  return (client ??= new MongoClient(process.env.MONGODB_URI, {
    serverSelectionTimeoutMS: 15000,
    connectTimeoutMS: 15000,
    retryWrites: true,
  }));
}

export async function connect() {
  const current = connection();
  try {
    await current.connect();
    return current;
  } catch (error) {
    if (!isResolverFailure(error)) throw error;
    await current.close().catch(() => {});
    client = undefined;
    if (dnsApplied)
      throw new ConfigurationError(
        "MongoDB host could not be resolved",
        "Set MONGODB_DNS_SERVERS to a reachable DNS resolver in .env.local and restart the server.",
        { cause: error },
      );
    configureDns(["1.1.1.1", "8.8.8.8"]);
    const retry = connection();
    try {
      await retry.connect();
      return retry;
    } catch (retryError) {
      await retry.close().catch(() => {});
      client = undefined;
      throw new ConfigurationError(
        "MongoDB host could not be resolved",
        "The local DNS resolver cannot answer SRV queries for this Atlas cluster. Set MONGODB_DNS_SERVERS=1.1.1.1,8.8.8.8 in .env.local, or point MONGODB_URI at a local MongoDB replica set.",
        { cause: retryError },
      );
    }
  }
}

export async function db() {
  await connect();
  return connection().db(process.env.MONGODB_DB_NAME || "shebamed");
}

export async function bucket() {
  return new GridFSBucket(await db(), { bucketName: "medical_files" });
}

export async function ensureDoctorRegistrationNormalizedIndex(
  doctorProfiles: Collection,
) {
  const field = "registrationNumberNormalized";
  const indexes = await doctorProfiles.listIndexes().toArray();
  const registrationIndexes = indexes.filter(
    (index) =>
      Object.keys(index.key).length === 1 && index.key[field] === 1,
  );
  const desiredIndex = registrationIndexes.find(
    (index) =>
      index.unique === true &&
      Object.keys(index.partialFilterExpression ?? {}).length === 1 &&
      index.partialFilterExpression?.[field]?.$type === "string",
  );
  if (desiredIndex) return;

  const duplicate = await doctorProfiles
    .aggregate([
      { $match: { [field]: { $type: "string" } } },
      { $group: { _id: `$${field}`, count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
      { $limit: 1 },
    ])
    .next();
  if (duplicate)
    throw new ConfigurationError(
      "Doctor profiles contain duplicate registration numbers.",
      "Resolve duplicate registrationNumberNormalized values without deleting patient data, then rerun npm run db:setup.",
    );

  for (const index of registrationIndexes)
    await doctorProfiles.dropIndex(index.name);
  await doctorProfiles.createIndex(
    { [field]: 1 },
    {
      unique: true,
      partialFilterExpression: { [field]: { $type: "string" } },
    },
  );
}

const collections = [
  "users",
  "patient_profiles",
  "doctor_profiles",
  "pharmacy_profiles",
  "organizations",
  "medical_documents",
  "medical_observations",
  "medical_graph_nodes",
  "medical_graph_edges",
  "medical_encounters",
  "document_chunks",
  "doctor_access_requests",
  "doctor_access_grants",
  "pharmacy_access_requests",
  "pharmacy_access_grants",
  "consent_records",
  "sharing_codes",
  "recovery_codes",
  "ai_conversations",
  "ai_messages",
  "processing_jobs",
  "audit_events",
  "system_settings",
  "sessions",
  "presence",
  "platform_settings",
  "rate_limits",
  "schema_migrations",
  "storage_usage",
  "worker_heartbeats",
  "ai_usage_metrics",
  "extraction_cache",
  "doctor_verification_events",
  "medication_plans",
  "medication_dose_events",
  "medication_reminder_preferences",
  "medication_push_subscriptions",
  "medication_notifications",
  "health_measurements",
  "pulse_measurements",
  "doctor_availability",
  "appointments",
  "telemedicine_consents",
  "consultation_sessions",
  "prescriptions",
];

export async function setup() {
  const d = await db();
  await d.command({ ping: 1 });
  for (const name of collections)
    if (!(await d.listCollections({ name }).hasNext()))
      await d.createCollection(name);
  for (const [name, key] of [
    ["users", "phoneE164"],
    ["users", "shebamedId"],
    ["sessions", "tokenHash"],
    ["sharing_codes", "codeHash"],
    ["recovery_codes", "codeHash"],
    ["storage_usage", "key"],
    ["processing_jobs", "documentId"],
  ])
    await d.collection(name).createIndex({ [key]: 1 }, { unique: true });
  await d
    .collection("pharmacy_profiles")
    .createIndex({ registrationNumber: 1 }, { unique: true });
  await ensureDoctorRegistrationNormalizedIndex(
    d.collection("doctor_profiles"),
  );
  await d
    .collection("doctor_profiles")
    .createIndex(
      { "bmdcVerification.registrationNumber": 1 },
      {
        unique: true,
        partialFilterExpression: {
          "bmdcVerification.status": "VERIFIED",
          "bmdcVerification.registrationNumber": { $type: "string" },
        },
      },
    );
  await d
    .collection("doctor_verification_events")
    .createIndex({ doctorId: 1, createdAt: -1 });
  for (const name of ["sessions", "sharing_codes", "rate_limits", "ai_messages"])
    await d
      .collection(name)
      .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await d
    .collection("medical_documents")
    .createIndex({ patientId: 1, reportDate: -1, createdAt: -1 });
  await d
    .collection("medical_documents")
    .createIndex({ patientId: 1, status: 1, contentHash: 1 });
  await d.collection("document_chunks").createIndex({ text: "text" });
  await d
    .collection("document_chunks")
    .createIndex({ patientId: 1, documentId: 1 });
  await d
    .collection("document_chunks")
    .createIndex({ patientId: 1, reportDate: -1 });
  await d
    .collection("document_chunks")
    .createIndex({ chunkId: 1 }, { unique: true, sparse: true });
  await d
    .collection("medical_observations")
    .createIndex({ patientId: 1, documentId: 1 });
  await d
    .collection("medical_observations")
    .createIndex({ patientId: 1, test: 1, reportDate: -1 });
  await d
    .collection("medical_observations")
    .createIndex({ documentId: 1, page: 1 });
  await Promise.all([
    d.collection("medical_graph_nodes").createIndex({
      patientId: 1,
      sourceDocumentId: 1,
      type: 1,
    }),
    d.collection("medical_graph_edges").createIndex({
      patientId: 1,
      sourceDocumentId: 1,
      type: 1,
    }),
    d.collection("medical_graph_edges").createIndex({
      patientId: 1,
      fromNodeId: 1,
    }),
    d.collection("medical_graph_edges").createIndex({
      patientId: 1,
      toNodeId: 1,
    }),
  ]);
  await d
    .collection("doctor_access_grants")
    .createIndex({ patientId: 1, doctorId: 1, expiresAt: 1 });
  await d
    .collection("doctor_access_requests")
    .createIndex({ patientId: 1, status: 1, createdAt: -1 });
  await d
    .collection("pharmacy_access_grants")
    .createIndex({ patientId: 1, pharmacyId: 1, expiresAt: 1 });
  await d
    .collection("pharmacy_access_requests")
    .createIndex({ patientId: 1, status: 1, createdAt: -1 });
  await Promise.all([
    d.collection("doctor_access_requests").createIndex({ doctorId: 1 }),
    d.collection("doctor_access_grants").createIndex({ doctorId: 1, patientId: 1 }),
    d.collection("pharmacy_access_requests").createIndex({ pharmacyUserId: 1 }),
    d.collection("pharmacy_access_grants").createIndex({ pharmacyUserId: 1, patientId: 1 }),
  ]);
  await d
    .collection("processing_jobs")
    .createIndex({ status: 1, leaseUntil: 1 });
  await d.collection("consent_records").createIndex({ patientId: 1 });
  await d.collection("audit_events").createIndex({ createdAt: -1 });
  await d.collection("users").createIndex({ createdAt: -1 });
  await d.collection("users").createIndex({ role: 1, status: 1, createdAt: -1 });
  const presence = d.collection("presence");
  const presenceUserIdIndex = (await presence.listIndexes().toArray()).find(
    (index) =>
      Object.keys(index.key).length === 1 &&
      index.key.userId === 1 &&
      index.unique === true,
  );
  if (presenceUserIdIndex) await presence.dropIndex(presenceUserIdIndex.name);
  await presence.createIndex({ userId: 1 });
  await d.collection("presence").createIndex({ lastSeenAt: -1 });
  await d.collection("presence").createIndex(
    { lastSeenAt: 1 },
    { expireAfterSeconds: 86400 },
  );
  await Promise.all([
    d.collection("health_measurements").createIndex({ patientId: 1, measuredAt: -1 }),
    d.collection("health_measurements").createIndex(
      { patientId: 1, submissionKey: 1 },
      { unique: true },
    ),
    d.collection("pulse_measurements").createIndex({ patientId: 1, measuredAt: -1 }),
    d.collection("pulse_measurements").createIndex(
      { patientId: 1, submissionKey: 1 },
      { unique: true },
    ),
  ]);
  await d
    .collection("ai_messages")
    .createIndex({ cacheKey: 1 }, { unique: true, sparse: true });
  await d
    .collection("ai_usage_metrics")
    .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await d.collection("extraction_cache").createIndex({ key: 1 }, { unique: true });
  await d
    .collection("extraction_cache")
    .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await d
    .collection("worker_heartbeats")
    .createIndex({ lastSeenAt: -1 });
  await Promise.all([
    d.collection("medication_plans").createIndex({ patientId: 1, status: 1, updatedAt: -1 }),
    d.collection("medication_plans").createIndex({ patientId: 1, updatedAt: -1 }),
    d.collection("medication_plans").createIndex(
      { patientId: 1, requestId: 1 },
      { unique: true, partialFilterExpression: { requestId: { $type: "string" } } },
    ),
    d.collection("medication_plans").createIndex({ status: 1, patientId: 1 }),
    d.collection("medication_dose_events").createIndex(
      { planId: 1, medicineId: 1, scheduledAt: 1 },
      { unique: true },
    ),
    d.collection("medication_dose_events").createIndex(
      { patientId: 1, requestId: 1 },
      { unique: true, partialFilterExpression: { requestId: { $type: "string" } } },
    ),
    d.collection("medication_dose_events").createIndex({ patientId: 1, scheduledDate: 1, scheduledAt: 1 }),
    d.collection("medication_dose_events").createIndex({ patientId: 1, status: 1, scheduledAt: 1 }),
    d.collection("medication_dose_events").createIndex({ planId: 1, status: 1, scheduledAt: 1 }),
    d.collection("medication_reminder_preferences").createIndex({ patientId: 1 }, { unique: true }),
    d.collection("medication_push_subscriptions").createIndex({ endpointHash: 1 }, { unique: true }),
    d.collection("medication_push_subscriptions").createIndex({ patientId: 1, createdAt: -1 }),
    d.collection("medication_notifications").createIndex({ key: 1 }, { unique: true }),
    d.collection("medication_notifications").createIndex({ patientId: 1, createdAt: -1 }),
  ]);
  await Promise.all([
    d.collection("doctor_availability").createIndex({ doctorId: 1 }, { unique: true }),
    d.collection("telemedicine_consents").createIndex({ patientId: 1, appointmentId: 1 }),
    d.collection("consultation_sessions").createIndex({ appointmentId: 1 }, { unique: true }),
    d.collection("appointments").createIndex({
      status: 1,
      roomTerminationStatus: 1,
      roomTerminationNextAttemptAt: 1,
    }),
    d.collection("appointments").createIndex({ activeDoctorSlot: 1 }, { unique: true, sparse: true }),
    d.collection("appointments").createIndex({ activePatientSlot: 1 }, { unique: true, sparse: true }),
    d.collection("appointments").createIndex(
      { patientId: 1, idempotencyKey: 1 },
      { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } },
    ),
    d.collection("appointments").createIndex({ doctorId: 1, startAt: 1 }),
    d.collection("appointments").createIndex({ patientId: 1, startAt: 1 }),
    d.collection("appointments").createIndex({ status: 1, startAt: 1 }),
    d.collection("prescriptions").createIndex({ prescriptionNumber: 1 }, { unique: true }),
    d.collection("prescriptions").createIndex({ patientId: 1, issuedAt: -1 }),
    d.collection("prescriptions").createIndex({ appointmentId: 1, version: -1 }),
    d.collection("prescriptions").createIndex({ doctorId: 1, createdAt: -1 }),
    // One draft per appointment at a time.
    d.collection("prescriptions").createIndex(
      { appointmentId: 1 },
      { unique: true, partialFilterExpression: { status: "DRAFT" } },
    ),
  ]);
  await d.collection<{ _id: string; version: number; updatedAt: Date }>("schema_migrations").updateOne(
    { _id: "current" },
    { $set: { version: 6, updatedAt: new Date() } },
    { upsert: true },
  );
  schemaReadyPromise = undefined;
}

let schemaPromise: Promise<void> | undefined;
let schemaReadyPromise: Promise<void> | undefined;
export function ensureSchema() {
  return (schemaPromise ??= setup().catch((error) => {
    schemaPromise = undefined;
    throw error;
  }));
}

export function assertSchemaReady() {
  return (schemaReadyPromise ??= (async () => {
    const migration = await (await db())
      .collection<{ _id: string; version: number }>("schema_migrations")
      .findOne({ _id: "current" }, { projection: { version: 1 } });
    if (migration?.version !== 6)
      throw new ConfigurationError(
        "Database schema is not ready",
        "Run npm run db:setup against the configured database before serving production traffic.",
      );
  })().catch((error) => {
    schemaReadyPromise = undefined;
    throw error;
  }));
}

export function ensureSchemaForRuntime() {
  return process.env.NODE_ENV === "production"
    ? assertSchemaReady()
    : ensureSchema();
}
