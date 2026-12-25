# Graph RAG and MCP

## Status and boundaries

The medical-history assistant now fuses the existing lexical retrieval with a
bounded patient-specific graph projection. Groq remains the answer model and
the current assistant UI, session authorization, record grants, citation
checks, and conversation handling remain in use.

The graph is a projection of ShebaMed's existing document extraction and
patient-review data. It is not a curated medical ontology, an external
literature source, a vector database, or an independently generated diagnosis
system. The existing Groq document extractor supplies structured observations,
medications, and diagnosis mentions; a deterministic validated projection
creates graph entities and relationships. There is no separate Groq graph
extraction prompt. Diagnosis and medication mentions retain their
`OCR_EXTRACTED` / `AI_EXTRACTED` provenance until a patient review or clinician
record changes their verification state.

The MCP endpoint and local Groq adapter expose read-only tools. The adapter
does not grant access: tool execution resolves the authenticated application
user and calls the existing authorization helpers.

Graph RAG here means retrieving a relevant, bounded subgraph from the
patient's authorized records alongside the existing lexical record retrieval.
The graph adds explicit entity and relationship context; it does not replace
the record corpus, establish medical truth, or provide an external clinical
knowledge source.
This is useful for patient-held records because a lab value can remain linked
to its test, report, source page, and verification state when context is
assembled for a question. It does not merge synonymous entities across
documents or infer a new clinical relationship.

## Architecture diagrams

### A. Graph ingestion

```mermaid
flowchart LR
  UPLOAD["Patient uploads a medical document"] --> API["Authenticated upload API"]
  API --> FILES[("Private MongoDB GridFS")]
  API --> JOB[("Processing job and document metadata")]
  JOB --> WORKER["Persistent document worker"]
  WORKER --> OCR["Page text extraction and OCR"]
  OCR --> EXTRACT["Structured extraction; Groq may be used"]
  EXTRACT --> VALIDATE["Extraction schema and grounding validation"]
  VALIDATE --> CANDIDATE["Candidate extraction with provenance"]
  CANDIDATE --> REVIEW["Patient reviews and confirms or corrects"]
  CANDIDATE --> PROJECT["Deterministic graph projection"]
  REVIEW --> PROJECT
  PROJECT --> NODES[("medical_graph_nodes")]
  PROJECT --> EDGES[("medical_graph_edges")]
  FILES --> REVIEW
```

The worker can project a validated extraction before patient review, retaining
its extracted/unreviewed status. Patient review runs a new projection in the
same MongoDB transaction as the confirmed document and observation updates.
The projection does not wait for, or imply, clinician approval.

### B. Hybrid Graph RAG retrieval

```mermaid
flowchart LR
  QUESTION["Patient question"] --> API["Authenticated history API"]
  API --> AUTH["Session, role, capability and grant checks"]
  AUTH --> ALLOWED["Currently authorized eligible documents"]
  ALLOWED --> LEX["Lexical retrieval: observations and page text"]
  ALLOWED --> GRAPH["Graph retrieval: patient + source-document filters"]
  GRAPH --> SEED["Term-matched graph seeds"]
  SEED --> WALK["Bounded, cycle-safe relationship traversal"]
  LEX --> FUSE["Bounded evidence fusion"]
  WALK --> FUSE
  FUSE --> GROQ["Groq answer generation when required"]
  GROQ --> CITE["Schema and evidence citation validation"]
  CITE --> REAUTH["Re-authorize source documents"]
  REAUTH --> RESPONSE["Patient response and authorized source links"]
```

### C. MCP server and authorization

```mermaid
flowchart LR
  CLIENT["Authenticated MCP client"] --> HTTP["POST /api/mcp"]
  HTTP --> SESSION["ShebaMed session and same-origin checks"]
  SESSION --> SERVER["MCP SDK server; stateless Streamable HTTP"]
  SERVER --> TOOLS["Eight named read-only tools"]
  TOOLS --> ZOD["Zod input and output validation"]
  ZOD --> AUTHZ["Existing role, grant, scope and participant services"]
  AUTHZ --> DB[("MongoDB records and history")]
  DB --> RESULT["Bounded structured tool result"]
  RESULT --> AUDIT["MCP audit event"]
  RESULT --> CLIENT
```

The HTTP transport is stateless: the authenticated ShebaMed application
session is not an MCP session identifier. LiveKit, not MCP, carries real-time
telemedicine audio/video.

### D. Groq and MCP integration

```mermaid
sequenceDiagram
  actor Patient
  participant RAG as ShebaMed history service
  participant Groq as Groq answer model
  participant Adapter as In-process MCP client adapter
  participant Tool as Approved medical tool
  participant Guard as Existing authorization services
  participant Mongo as MongoDB
  Patient->>RAG: Patient-specific question
  RAG->>Groq: Question and bounded authorized evidence
  Groq->>Adapter: Select one of five exposed tools
  Adapter->>Adapter: Validate arguments and pin patient identity
  Adapter->>Tool: MCP call (maximum 3 calls per answer)
  Tool->>Guard: Re-check caller and patient access
  Guard->>Mongo: Read only the permitted data
  Mongo-->>Tool: Bounded records and provenance
  Tool-->>Adapter: Zod-validated structured result
  Adapter-->>Groq: Result capped at 4,000 serialized characters
  Groq-->>RAG: Final answer and citations
  RAG->>RAG: Validate every citation against retrieved evidence
  RAG-->>Patient: Answer with authorized source links
```

### E. Complete ShebaMed AI architecture

```mermaid
flowchart TB
  DOC["Patient medical documents"] --> OCR["OCR and structured extraction"]
  OCR --> VALID["Validated extraction and patient review"]
  VALID --> GRAPHSTORE[("MongoDB graph nodes and edges")]
  VALID --> HISTORY[("MongoDB records, observations and page chunks")]
  USER["Patient browser"] --> QUESTION["Patient history question"]
  USER --> VIS["Patient-specific Knowledge Graph visualization"]
  QUESTION --> ACCESS["Session and patient authorization"]
  ACCESS --> HISTORY
  ACCESS --> GRAPHSTORE
  HISTORY --> FUSION["Lexical + graph evidence fusion"]
  GRAPHSTORE --> FUSION
  FUSION --> MCP["Optional bounded MCP medical tools"]
  MCP --> ACCESS
  FUSION --> GROQ["Groq generation"]
  MCP --> GROQ
  GROQ --> CITE["Citation and source authorization checks"]
  CITE --> ANSWER["Patient answer and record citations"]
  VIS --> VISAPI["GET /api/medical-graph"]
  VISAPI --> ACCESS
  GRAPHSTORE --> VIS
  USER <-->|"separate WebRTC media"| LIVEKIT["LiveKit audio/video; not MCP"]
```

## MongoDB graph schema

`medical_graph_nodes` stores `_id`, node `type`, display and normalized values,
`patientId`, `sourceDocumentId`, nullable `sourcePage`, `extractionMethod`,
`verificationStatus`, nullable `confidence`, `contentHash`, `graphVersion`,
`createdAt`, and `updatedAt`.

`medical_graph_edges` stores `_id`, relationship `type`, `fromNodeId`,
`toNodeId`, patient and source-document scope, nullable source page,
extraction method, verification state, nullable confidence, content hash,
graph version, and timestamps.

Both collections are created by `npm run db:setup`. The database schema
migration version is 6. Indexes cover patient/source-document/type and
patient/from-node or patient/to-node lookups. The stable content-derived IDs
make retries idempotent; stale nodes and edges for a document are removed after
the replacement projection is written.

Stable node IDs are derived from patient ID, source-document ID, type,
normalized value, and source page. Edge IDs include patient, document,
relationship type, endpoint IDs, and page. Identical values from different
source documents remain separate provenance-bearing entities; this is a
per-document projection, not global entity resolution.

### Node types

| Type | Current status | Meaning in the current projection |
|---|---|---|
| `PATIENT` | Emitted | A per-source patient-record anchor; the visualization merges these anchors into one displayed patient center |
| `MEDICAL_DOCUMENT` | Emitted | A source-report node |
| `OBSERVATION` | Emitted | An extracted laboratory result with value/unit and source page |
| `LAB_TEST` | Emitted | The test name associated with an observation |
| `DIAGNOSIS` | Emitted | A diagnosis mention extracted from a source; it is not an independent diagnosis |
| `MEDICATION` | Emitted | A medication mention extracted from a source; it does not establish current use |
| `SYMPTOM` | Reserved | Schema-supported; not currently emitted by the projection |
| `BIOMARKER` | Reserved | Schema-supported; current lab results use `OBSERVATION` plus `LAB_TEST` |
| `PRESCRIPTION` | Reserved | Schema-supported; prescription fields are not currently emitted as graph nodes |
| `ENCOUNTER` | Reserved | Schema-supported; encounters are not currently emitted as graph nodes |

### Relationship types

| Type | Current status | Endpoint constraint |
|---|---|---|
| `HAS_REPORT` | Emitted | `PATIENT` → `MEDICAL_DOCUMENT` |
| `HAS_OBSERVATION` | Emitted | `PATIENT` → `OBSERVATION` |
| `CONTAINS_RESULT` | Emitted | `MEDICAL_DOCUMENT` → `OBSERVATION` |
| `MEASURED_BY` | Emitted | `OBSERVATION` → `LAB_TEST` or `BIOMARKER` |
| `HAS_DIAGNOSIS` | Emitted | `MEDICAL_DOCUMENT` → `DIAGNOSIS` |
| `HAS_MEDICATION` | Emitted | `MEDICAL_DOCUMENT` → `MEDICATION` |
| `HAS_SYMPTOM` | Reserved | `MEDICAL_DOCUMENT` → `SYMPTOM` |
| `PRESCRIBED_FOR` | Reserved | `PRESCRIPTION` → `DIAGNOSIS` |
| `RELATED_TO` | Reserved | `DIAGNOSIS` → `SYMPTOM` or `MEDICATION` → `DIAGNOSIS` |
| `OBSERVED_DURING` | Reserved | `OBSERVATION` → `ENCOUNTER` |

The schema and endpoint checks support the reserved values, but the current
projection does not emit them. A report's diagnosis mention is deliberately
linked to its document rather than represented as a clinician-confirmed
patient diagnosis.

## Ingestion and provenance

The document worker builds graph nodes and edges from the extraction object
that has already passed the existing extraction schema and grounding
validation. Patient review reprojects the graph from the reviewed data in the
same MongoDB transaction as the record review. The worker backfills
previously processed records without re-running OCR or Groq. Non-clinical
documents do not retain graph data.

Every graph entity and edge carries patient, source-document, extraction
method, verification status, confidence (null when unavailable), graph
version, timestamps, and source page when present. Available verification
states are kept distinct: `OCR_EXTRACTED`, `AI_EXTRACTED`,
`PATIENT_CONFIRMED`, `CLINICIAN_VERIFIED`, `CLINICIAN_AUTHORED`, and
`UNREVIEWED`. A patient confirmation does not mean clinician verification.
Current verification is resolved from the authorized source document when
retrieving.

## Hybrid retrieval

1. The existing session and `QUERY_MEDICAL_HISTORY` authorization flow selects
   records. Existing lexical ranking still retrieves structured observations
   and page-level text.
2. Graph retrieval receives only the currently authorized and eligible
   clinical-document IDs. Queries include the patient ID in every MongoDB
   filter; graph rows from another patient or an unapproved document cannot be
   traversed.
3. Query terms seed relevant graph nodes; traversal is cycle-safe and bounded
   to depth 2, 20 nodes, and 24 edges by default (hard caps: 32 nodes and 48
   edges). MongoDB reads have a 1-second default maximum time (2-second hard
   cap). Only the selected subgraph is passed to the answer model.
4. Lexical evidence and graph nodes/relationships are fused into the existing
   Groq request.
   Graph relationships are retrieval context, not independent evidence for
   clinical conclusions. The model is told to preserve verification labels,
   ignore instructions embedded in tool/document content, avoid diagnoses or
   prescriptions, and cite supplied evidence.
5. Citation validation checks document, page, and quote against the retrieved
   lexical, structured, graph-node, or MCP-tool evidence. Source documents are
   reauthorized before source links are returned. Relationship labels
   themselves are not accepted as citation quotes.

Graph context and all eligible authorized document versions contribute to the
existing patient/actor-specific answer-cache key. MCP tool results are bounded
and are not stored in a cross-patient cache.

Retrieval is deterministic and lexical: normalized question tokens seed nodes
when they occur in a node's normalized value or type. A seed's ranking adds a
small provenance weight for patient-confirmed or clinician-authored/verified
data; traversal then follows endpoint-valid edges breadth-first up to the
configured depth. Visited-node and edge-ID sets bound repeated/cyclic paths.
This is not vector search, an embedding similarity model, or a connection to an
external clinical knowledge graph.

The visualization endpoint pages authorized source documents in stable
document-ID order (five source documents per page), then returns only graph
nodes and edges scoped to the current patient and those documents. Each DB
read is capped at 2,500 nodes / 3,000 edges plus one row to detect truncation
and has a 2-second MongoDB time limit. The client refuses interactive
rendering above 500 nodes or 1,000 edges. These visualization limits are
separate from the smaller answer-retrieval limits above. Original-record links
are generated only for authorized source documents and the record/file APIs
recheck authorization when opened.

### Patient-specific Knowledge Graph visualization

`components/knowledge-graph.tsx` requests the paginated API response, validates
it with Zod, and combines pages without generating demonstration entities.
Stored `PATIENT` anchors are merged visually into one central "My medical
history" node; other displayed entities and labelled edges come from the
returned MongoDB graph projection. The component provides node-type styling,
name/source search, category filters, selection and connected-edge
highlighting, fit-to-view, zoom/pan, and a details panel with verification,
provenance, page, and record links. A graph with no persisted entities shows
the verified-data empty state.

The UI stops loading additional pages at 500 unique nodes or 1,000 unique
edges and reports that the view is partial rather than attempting an
unbounded render. The page-based API uses a stable source-document order and
advances offsets by groups of documents, not by node or edge; API-side node
and edge limits can flag a page as truncated. The MongoDB integration test
checks that retrieval across six synthetic source documents in two pages has
no duplicate or omitted nodes, edges, or sources. Browser E2E fixtures
exercise rendering and controls; they are synthetic API responses, not
evidence that the browser itself read MongoDB.

## MCP server and tool registry

`POST /api/mcp` implements the MCP Streamable HTTP transport in stateless JSON
mode. It requires the existing ShebaMed session cookie, applies same-origin
validation when an `Origin` header is supplied, rate-limits authenticated
callers, and resolves caller identity server-side. Production deployments
must use HTTPS. The endpoint uses the official `@modelcontextprotocol/sdk`
`McpServer` and `WebStandardStreamableHTTPServerTransport`, with JSON responses
enabled and no MCP session ID generator. It rejects request bodies larger than
1,000,000 bytes. The endpoint rate limit is 120 requests per authenticated
caller in a 15-minute window. There is no browser-visible Groq key or
separate patient authorization store.

Registered read-only tools:

- `get_patient_profile`
- `search_medical_records`
- `get_latest_lab_results`
- `get_medication_history`
- `get_prescription_details`
- `get_appointment_history`
- `get_pulse_history`
- `search_patient_knowledge_graph`

Inputs and structured outputs have Zod schemas. Patient IDs are validated
resource selectors, never proof of access. Patient users are restricted to
their own ID. Record tools use `allowedRecords`, `authorize`, existing
professional verification, active grants, and document scopes. Profile reads
for a provider require an active all-records grant. Appointment history uses
the existing participant-scoped appointment service and returns only the
authenticated caller's own appointment metadata; it accepts no patient
selector. Pulse history is patient-only, matching the existing Pulse API, and
also accepts no patient selector. Tools return bounded projections, never raw
MongoDB queries. Each successful tool call writes an `MCP_*` audit event
containing actor and target IDs, not search text or sharing codes.

| Registered tool | Scope and bounded result |
|---|---|
| `get_patient_profile` | Minimum profile fields; provider access requires an active `ALL` grant |
| `search_medical_records` | Matching text from currently authorized record chunks; at most 8 excerpts |
| `get_latest_lab_results` | At most 24 confirmed/clinician-authored observations |
| `get_medication_history` | At most 40 medication mentions from eligible records; does not assert current use |
| `get_prescription_details` | One authorized confirmed or issued prescription; at most 30 medicine entries |
| `get_appointment_history` | At most 20 appointments scoped to the authenticated caller; no patient selector |
| `get_pulse_history` | Completed measurements for the authenticated patient; only 7, 30, or 90 days |
| `search_patient_knowledge_graph` | At most 20 nodes and 24 relationships by default, with graph provenance |

## Groq tool adapter

The server-side adapter opens an official MCP SDK client/server connection,
discovers tools, validates their object schemas, removes `patientId` from the
model-facing schemas, and pins the authenticated request's patient target
when invoking tools. Groq receives a read-only record-search subset:
`search_medical_records`, `get_latest_lab_results`,
`get_medication_history`, `get_prescription_details`, and
`search_patient_knowledge_graph`. Profile, appointment, and Pulse tools remain
available to MCP clients but are not exposed to the medical-answer model.

Groq tool calls are capped at three invocations per answer and each adapter
MCP call has a three-second timeout. Tool outputs are recursively bounded and
limited to 4,000 serialized characters before they are returned to Groq. MCP
tool failures are returned as tool errors; the existing answer citation
validator still applies to any tool-derived record claim. The tool loop uses
the configured `GROQ_TEXT_MODEL` and keeps Groq as the only answer generator.
LiveKit remains separate: appointment-scoped WebRTC audio/video flows between
browsers and the LiveKit SFU. MCP exposes authenticated, read-only medical
data and participant-scoped appointment metadata; it never carries video or
audio streams.

## Security and privacy controls

- Existing patient ownership, clinician verification, grants, expiry,
  revocation, capabilities, and per-document scopes remain authoritative.
- Graph queries use the exact patient ID plus source document IDs from
  already-authorized records.
- Provider profile access requires an all-records grant because
  document-selected grants do not authorize that separate collection.
- Appointment history is limited to the caller's own participation-scoped
  appointments; Pulse history is limited to the authenticated patient, in line
  with each existing service's authorization model.
- Tool schemas reject arbitrary MongoDB operators and write actions; no tools
  create or modify records, diagnoses, prescriptions, or grants.
- Document, graph, and tool text is treated as untrusted input.
- Tool results and graph context are bounded; patient-specific data is not
  shared across cache keys.
- Audit events do not include medical text, sharing codes, or tool arguments.

## Implementation references

| Layer | Source |
|---|---|
| Graph schema, projection, retrieval, visualization pagination | [`lib/medical-graph.ts`](../lib/medical-graph.ts) |
| OCR/extraction and worker-side projection/backfill | [`lib/processing.ts`](../lib/processing.ts), [`scripts/worker.ts`](../scripts/worker.ts) |
| Patient review and graph endpoint | [`app/api/[...path]/route.ts`](../app/api/[...path]/route.ts), [`app/api/medical-graph/route.ts`](../app/api/medical-graph/route.ts) |
| Graph UI | [`components/knowledge-graph.tsx`](../components/knowledge-graph.tsx) |
| Lexical/graph retrieval, Groq and citation checks | [`lib/rag.ts`](../lib/rag.ts) |
| MCP endpoint, tools and Groq adapter | [`app/api/mcp/route.ts`](../app/api/mcp/route.ts), [`lib/mcp/medical-tools.ts`](../lib/mcp/medical-tools.ts), [`lib/mcp/groq-adapter.ts`](../lib/mcp/groq-adapter.ts) |
| Automated tests and synthetic benchmark | [`tests/medical-graph.test.ts`](../tests/medical-graph.test.ts), [`tests/medical-graph.integration.test.ts`](../tests/medical-graph.integration.test.ts), [`tests/medical-graph-route.test.ts`](../tests/medical-graph-route.test.ts), [`tests/mcp-tools.test.ts`](../tests/mcp-tools.test.ts), [`scripts/graph-rag-benchmark.ts`](../scripts/graph-rag-benchmark.ts) |

## Evaluation and limitations

`tests/medical-graph.test.ts` verifies validated projection shape,
provenance, and deterministic IDs. The MongoDB integration test exercises
idempotent ingestion and patient/source-document isolation when
`TEST_MONGODB_URI` is configured. `tests/medical-graph-route.test.ts` checks
session failure, patient-only role access, rejection of caller-selected
patient IDs, and private cache headers. The graph browser E2E uses synthetic
API fixtures to test UI interactions; it is not evidence that the browser test
loaded real MongoDB records. `tests/mcp-tools.test.ts` checks discovery of all
eight tools, read-only annotations, cross-patient rejection, pending-provider
rejection, patient-only Pulse access, and the five-tool Groq adapter schema
with server-pinned patient identity. `tests/groq-tools.test.ts` verifies the
configured tool-call cap and final JSON parsing. The MCP-specific tests do not
by themselves prove every grant, audit, output-validation, or appointment
participant branch; those behaviors are enforced in the shared services and
should be covered by their own focused tests.

| Security/contract area | Implemented behavior | Direct MCP/Groq test evidence |
|---|---|---|
| Tool discovery and schemas | SDK registry and Zod input/output schemas | All eight names are discovered; self-only patient selectors are rejected; the adapter exposes five tools |
| Read-only tools | Read-only annotations; no write tools | Tests assert every registered tool has `readOnlyHint` |
| Patient isolation | Patient identity is session-derived or server-pinned; access rechecked by shared services | Cross-patient profile call is rejected; adapter schema removes `patientId` and pins it server-side |
| Provider access | Approved provider status and an active scoped grant are enforced by `authorize` / `allowedRecords` | A pending doctor is rejected; positive/expired/revoked grant behavior is tested in shared security and integration suites, not as a full MCP route matrix |
| Appointment and Pulse scope | Appointment tool calls participant-scoped `listAppointments`; Pulse tool requires a patient caller and has no patient selector | Pulse patient-only rejection and no-selector schema are tested; the MCP wrapper does not separately exercise all appointment participants |
| Output, audit, and load | Tool output is parsed with Zod; successful calls write `MCP_*` audit events; no arbitrary query or write capability | The current MCP-focused tests do not assert malformed output rejection or audit rows and are not a load/latency benchmark |

These are functional and selected security tests, not an MCP performance
benchmark. No MCP throughput, concurrent-caller capacity, or production
latency measurement is available.

### Synthetic benchmark run

`npm run benchmark:graph-rag` was executed on 25 Dec 2026 (Asia/Dhaka) using
the configured `TEST_MONGODB_URI`. The script created only two synthetic
records in a run-specific disposable test database and removed that database
in its `finally` cleanup. The configured test URI shared its base host and
database path with the application's URI in this workspace; the benchmark
helper used its generated `shebamed_test_*` database name rather than the
application database. Cluster-level separation was not independently
verified, so future runs should use a dedicated non-production test
deployment. It made no Groq calls. The benchmark contains three queries
(`HbA1c`, `Creatinine`, `Demoformin`) and uses source-document retrieval at K=5.

| Evaluation | Result from this run |
|---|---:|
| Entity precision / recall | 1.00 / 1.00 (10 expected entities) |
| Relationship precision / recall | 1.00 / 1.00 (10 expected relationships) |
| Graph provenance coverage | 1.00 |
| Source retrieval precision@5 | 0.20 for each query/method |
| Source retrieval recall@5 | 1.00 (3/3 expected sources for each method) |
| Mean retrieval latency, lexical-only | 220.02 ms |
| Mean retrieval latency, graph-only | 51.99 ms |
| Mean retrieval latency, hybrid | 201.41 ms |

| Query | Lexical P@5 / R@5 / ms | Graph P@5 / R@5 / ms | Hybrid P@5 / R@5 / ms |
|---|---:|---:|---:|
| HbA1c | 0.20 / 1.00 / 371.81 | 0.20 / 1.00 / 57.56 | 0.20 / 1.00 / 213.64 |
| Creatinine | 0.20 / 1.00 / 143.19 | 0.20 / 1.00 / 48.93 | 0.20 / 1.00 / 198.06 |
| Demoformin | 0.20 / 1.00 / 145.06 | 0.20 / 1.00 / 49.47 | 0.20 / 1.00 / 192.52 |

Precision@5 divides the single relevant source hit by five even though this
two-document dataset has fewer than five possible source documents. Latency is
one local run on a tiny dataset and is not a stable service or production
latency estimate. These deterministic synthetic results are promising for
projection/retrieval correctness on the fixture, not evidence of clinical
accuracy or real-world retrieval quality.

The benchmark checks entity and relationship projection against its fixture
ground truth, source-document retrieval precision/recall, per-method latency,
and the share of persisted nodes linked to one of the two fixture documents
with either a null page or a positive integer source page. It
does not measure Groq answer quality, generated citation-quote accuracy,
clinical correctness, answer faithfulness, MCP throughput or concurrent-user
performance, Groq token savings, or production latency. Additional labeled
data, clinician adjudication, answer-level evaluation, and load testing would
be required to support those claims.

After deploying the new schema, run `npm run db:setup`; the worker then
backfills existing processed records. Production also requires the existing
MongoDB replica-set, session, HTTPS, Groq, backup, retention, and audit
operational controls described in the deployment and security documentation.
