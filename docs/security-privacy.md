# Security and privacy overview

This document describes controls visible in the repository. It is not a
security certification, legal opinion, or production-readiness statement.

## Identity and sessions

- Passwords are hashed with Argon2id. Session, recovery, and sharing tokens are
  random; the database stores keyed digests rather than the bearer tokens.
- Session cookies are HTTP-only and SameSite=Lax, with production Secure
  behavior and server-side expiry. Logout, password changes, and recovery can
  invalidate sessions server-side.
- Public registration supports patient, doctor, and pharmacy roles. Phone
  ownership is **not verified**; there is no SMS OTP.
- Doctor and pharmacy accounts require administrator review. BMDC verification
  is a manual administrative check and is not an automated connection to
  BMDC.
- Mutating requests use exact-Origin checks, request schemas, and persisted
  rate limits. Patient ownership is derived from the authenticated session
  rather than trusted from caller-supplied patient IDs.

See [authentication](./authentication.md) for token, cookie, and recovery
details.

## Patient records and access permissions

- Medical originals are stored in MongoDB GridFS, not a public static folder.
  The download handler authorizes each request.
- Patient-created sharing codes are short-lived and single-use. Patient
  approval records an explicit scope, capabilities, and expiry for the doctor
  or pharmacy. Server checks enforce those permissions on protected operations.
- Patients can revoke grants. Revocation blocks subsequent authorized
  requests but cannot erase information already viewed or downloaded, nor
  necessarily stop a download already authorized and in progress.
- Booking a telemedicine appointment does not give the doctor record access.
- Medical records, patient measurements, and medication schedules are private
  API responses and are returned with no-store cache policy where implemented.
- Audit events record access and administrative actions; they are not a
  complete medical-record retention or compliance program.

See [doctor and pharmacy access](./doctor-access.md) and
[database design](./database-design.md).

## Graph RAG and MCP boundaries

- Graph nodes and edges carry both `patientId` and `sourceDocumentId`. History
  retrieval receives records from `allowedRecords`, then filters graph reads
  by the authenticated patient's ID and those eligible authorized document
  IDs. It does not retrieve a shared graph or external clinical knowledge
  source.
- The interactive graph endpoint is patient-role only. It derives the patient
  identity from the server session, rejects client-supplied query parameters
  other than the pagination offset, calls the existing
  `QUERY_MEDICAL_HISTORY` authorization path, limits access to authorized
  records, rate-limits at 180 requests per patient per 15-minute window,
  audits graph views, and returns `Cache-Control: private, no-store`.
- Visualization source links identify records already selected by the
  authorized graph query. Opening the record or original file makes a
  separate request through the existing record/file authorization checks.
- `POST /api/mcp` authenticates the ShebaMed session server-side, applies
  same-origin validation when an Origin header is present, and rate-limits
  callers at 120 requests per authenticated user per 15-minute window. Its
  named tools use Zod schemas and existing ownership, provider
  verification, active grant, scope, capability, appointment-participant, or
  patient-only Pulse services as appropriate. MCP inputs do not grant access.
- The Groq MCP adapter exposes five read-only record tools, removes
  `patientId` from model-facing schemas, and injects the authenticated
  patient ID server-side. The model cannot issue raw database queries or
  create/update medical data. Tool results are bounded and citations must
  still match retrieved authorized evidence.
- Successful tools write `MCP_*` audit events without search terms or
  medical text. MCP is not the telemedicine media channel: LiveKit carries
  appointment-scoped WebRTC audio/video.

These are application-level controls, not evidence of an independent security
assessment. The focused graph/MCP tests exercise selected boundaries; they do
not constitute exhaustive testing of every grant, audit, output-validation,
or appointment-participant branch. See
[Graph RAG and MCP](./graph-rag-mcp.md) for the actual test coverage and
limitations.

## Telemedicine controls

- The server creates appointment-bound rooms and signs 60-second LiveKit
  tokens. Callers cannot select their own room or role.
- Token issuance checks the appointment participant, doctor approval and
  verification, appointment status and join window, and patient consent.
- LiveKit API credentials remain server-side. Join tokens are limited to
  camera/microphone permissions; the browser does not receive API secrets.
- Room termination is persisted and retried by the worker after terminal
  appointment actions. LiveKit JWTs are stateless; this lifecycle is not
  equivalent to general token revocation.
- The application does not configure consultation recording or egress.

These are application controls, not proof of end-to-end security of a
particular deployment. Production configuration, TLS/TURN, external service
security, and legal requirements remain to be verified. See
[telemedicine](./telemedicine.md).

## AI and external data processing

Groq is called by server/worker code. Patient questions, bounded source text,
selected observations, and relevant limited conversation context may be sent
to the configured provider. Document extraction sends extracted text; an
optional vision model can receive source images when configured. The
application validates model output and citation quotes but cannot guarantee
that a clinically plausible answer is correct.

Use synthetic documents for demonstrations. Before any real-data deployment,
the operator must review provider terms, retention, jurisdiction, access
controls, data residency, consent language, and applicable law. Review AI
summaries against original records. No HIPAA certification or Bangladesh
regulatory approval is claimed.

The AI answer cache has an expiry check but no configured MongoDB TTL deletion
policy; expiry is not physical deletion. See [AI and RAG](./ai-rag.md).

## Data handling and operational limitations

- Pulse camera frames are processed in the browser; the server receives the
  accepted BPM and quality metadata, not the camera video stream.
- Telemedicine media is routed through LiveKit; appointment, consent, and
  consultation metadata are stored by the application. No recording is
  configured.
- MedAdhere stores patient-managed schedules and self-reported dose events.
  Push-service acceptance does not prove a notification was displayed.
- MongoDB access is controlled by deployment credentials and database network
  configuration, which must be secured by the operator. The repository does
  not provision a production database or hosting environment.
- Backups, restoration exercises, record deletion/export policies, retention
  schedules, administrative MFA, and independent monitoring/security review
  require operational decisions beyond the application code.
- File signature and size checks exist; malware scanning and comprehensive
  resource isolation for hostile documents are not implemented.

## Known gaps and assurance status

No independent penetration test, clinical safety review, medical-device
validation, regulatory certification, or production deployment verification
is present in the repository. Phone ownership remains unverified. Full
account-deletion/export workflows and a complete retention policy are not
implemented. These gaps should be resolved before real patient operations.

Do not commit credentials or secrets. Inject environment values through the
deployment's secret manager; do not expose private keys using `NEXT_PUBLIC_*`.
