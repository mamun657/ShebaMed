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

The schema validates these node types: `PATIENT`, `DIAGNOSIS`, `SYMPTOM`,
`MEDICATION`, `LAB_TEST`, `BIOMARKER`, `OBSERVATION`, `PRESCRIPTION`,
`MEDICAL_DOCUMENT`, and `ENCOUNTER`. The current ingestion projection emits
patient, report, observation, lab-test, diagnosis-mention, and medication
nodes. Other types are reserved and are not represented as implemented
extraction.

Relationship schemas and endpoint validation include
`HAS_DIAGNOSIS`, `HAS_SYMPTOM`, `HAS_MEDICATION`, `HAS_OBSERVATION`,
`HAS_REPORT`, `CONTAINS_RESULT`, `PRESCRIBED_FOR`, `RELATED_TO`, `MEASURED_BY`,
and `OBSERVED_DURING`. Current ingestion emits only relationships supported by
its input fields: `HAS_REPORT`, `HAS_OBSERVATION`, `CONTAINS_RESULT`,
`MEASURED_BY`, `HAS_DIAGNOSIS`, and `HAS_MEDICATION`. It does not infer a
patient diagnosis from a report mention.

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
4. Lexical evidence and graph nodes are fused into the existing Groq request.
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

## MCP server and tool registry

`POST /api/mcp` implements the MCP Streamable HTTP transport in stateless JSON
mode. It requires the existing ShebaMed session cookie, applies same-origin
validation when an `Origin` header is supplied, rate-limits authenticated
callers, and resolves caller identity server-side. Production deployments
must use HTTPS. There is no browser-visible Groq key or separate patient
authorization store.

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

## Groq tool adapter

The server-side adapter opens an official MCP SDK client/server connection,
discovers tools, validates their object schemas, removes `patientId` from the
model-facing schemas, and pins the authenticated request's patient target
when invoking tools. Groq receives a read-only record-search subset:
`search_medical_records`, `get_latest_lab_results`,
`get_medication_history`, `get_prescription_details`, and
`search_patient_knowledge_graph`. Profile, appointment, and Pulse tools remain
available to MCP clients but are not exposed to the medical-answer model.

Groq tool calls are capped at three invocations per answer and each MCP call
has a three-second timeout. Tool outputs are recursively bounded and limited
to 4,000 serialized characters before they are returned to Groq. MCP tool
failures are returned as tool errors; the existing answer citation validator
still applies to any tool-derived record claim. The tool loop uses the
configured `GROQ_TEXT_MODEL` and keeps Groq as the only answer generator.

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

## Evaluation and limitations

`tests/medical-graph.test.ts` verifies validated projection shape,
provenance, and deterministic IDs. The MongoDB integration test exercises
idempotent ingestion and patient/source-document isolation when
`TEST_MONGODB_URI` is configured. MCP unit tests exercise SDK tool discovery,
read-only annotations, cross-patient rejection, and Groq schema mapping.

`npm run benchmark:graph-rag` creates synthetic records only in an isolated
test database and compares lexical-only, graph-only, and hybrid retrieval at
K=5. It reports entity and relationship precision/recall, source-document
retrieval precision/recall, retrieval latency, and graph citation provenance
coverage. The run in this change used two synthetic records and three queries:
entity and relationship precision/recall were 1.0 (10 expected of each), graph
provenance coverage was 1.0, and lexical-only, graph-only, and hybrid retrieval
each recalled the expected source document for all three queries at K=5.
These small synthetic results do not establish clinical validity. The
benchmark does not call Groq and therefore does not measure generated citation
quote accuracy, answer faithfulness, or Groq token usage; no token-saving
percentage is claimed. Current extraction covers only fields already produced
by ShebaMed's document pipeline; graph traversal may miss synonyms or entities
not present in those fields. This is not a clinical knowledge graph and does
not provide diagnostic or treatment recommendations.

After deploying the new schema, run `npm run db:setup`; the worker then
backfills existing processed records. Production also requires the existing
MongoDB replica-set, session, HTTPS, Groq, backup, retention, and audit
operational controls described in the deployment and security documentation.
