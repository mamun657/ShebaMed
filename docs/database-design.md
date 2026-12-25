# Database design

MongoDB stores application state in separate collections by domain and
ownership boundary. Medical originals are stored in the GridFS bucket
`medical_files`. The application uses transactions for related state changes
that require atomicity; MongoDB therefore must be a replica set.

## Identity, access, and audit

- `users` stores the common identity, role, immutable random ShebaMed ID,
  canonical phone, Argon2id password hash, and account status. Patient, doctor,
  and pharmacy profiles are in `patient_profiles`, `doctor_profiles`, and
  `pharmacy_profiles`.
- `sessions`, `recovery_codes`, and `rate_limits` support authentication,
  recovery, and request throttling.
- `sharing_codes`, separate doctor/pharmacy access-request and grant
  collections, and `consent_records` represent patient-controlled,
  role-specific permissions. Pharmacy grants bind a staff user and pharmacy
  identity to patient, scope, capabilities, and expiry.
- `doctor_verification_events` and `audit_events` preserve administrative
  verification decisions and non-clinical audit metadata.
- `organizations` and `medical_encounters` support outpatient workflow.

## Medical records and AI processing

- `medical_documents` stores patient/author IDs, GridFS reference, report date,
  category, processing state, extracted and patient-confirmed structures,
  verification label, and provenance.
- `document_chunks` stores page-numbered text and has a MongoDB text index;
  `medical_observations` stores extracted structured results and provenance.
  `medical_graph_nodes` and `medical_graph_edges` store a patient-scoped,
  source-linked graph projection with extraction and verification provenance.
- `processing_jobs` stores durable leases, attempts, and retry state.
  `storage_usage` supports atomic patient/global storage reservations.
- `ai_messages` stores answer-cache entries. Cache reads check `expiresAt`, but
  there is no TTL deletion index for that collection; expiry is not a deletion
  guarantee.
- `ai_conversations` and `system_settings` are initialized collections, but
  the repository does not implement a conversation browser or general
  configuration editor.
- `ai_usage_metrics` and `extraction_cache` store usage and extraction cache
  metadata with TTL-related indexes.

## Health, medication, and telemedicine

- `health_measurements` stores patient-entered measurements and versioned
  corrections.
- `pulse_measurements` stores patient-scoped BPM, capture metadata, quality
  metrics, algorithm version, and idempotency key. Raw camera frames are not
  uploaded by the Pulse client.
- `medication_plans` stores patient medication plans; `medication_dose_events`
  stores scheduled/PRN self-reports; reminder preferences,
  push subscriptions, and notifications are stored separately.
- `doctor_availability`, `appointments`, `telemedicine_consents`,
  `consultation_sessions`, and `prescriptions` support booking, consent,
  consultation state, and doctor-issued prescriptions. LiveKit carries media;
  these collections do not store call recordings.
- `worker_heartbeats` reports persistent worker status. It does not prove that
  every external delivery (such as phone notification display) succeeded.

## Indexes and lifecycle

Unique constraints include `users.phoneE164`, `users.shebamedId`, session,
recovery-code and sharing-code digests, `storage_usage.key`,
`processing_jobs.documentId`, pharmacy registration number, selected
verification IDs, appointment slot keys, medication idempotency keys, and
prescription numbers. Domain lookup indexes cover patient ownership, dates,
status, grant expiry, and document/page relationships.

TTL indexes are used for selected expiring data, but access authorization checks
expiry explicitly; TTL cleanup delay is not an authorization boundary. The
`ai_messages` expiry has no TTL deletion index.

`npm run db:setup` creates collections and indexes idempotently and records
schema readiness (currently migration version 6). Production endpoints do not
create or migrate schema during normal requests. The worker backfills graph
projections from existing processed documents without rerunning OCR. GridFS
upload and metadata writes are not one atomic operation;
crash reconciliation and backup/restore operations remain deployment
responsibilities. See [deployment](./deployment.md).

## Interoperability boundary

Some data structures are candidates for FHIR R4 mapping, as described in
[interoperability readiness](./interoperability.md). The internal MongoDB
schema is not proof of FHIR conformance; there is no FHIR endpoint, certified
export, or national EHR connection.
