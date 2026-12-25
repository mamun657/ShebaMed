# AI assistant and record retrieval

## What the assistant does

ShebaMed provides two related but distinct patient-facing AI flows:

1. **Medical-history assistance** answers supported questions using the
   patient's currently authorized records and source-linked observations.
2. **Conversational health interview** gathers symptom context over bounded
   turns, may reference authorized records, and includes a phrase-based
   emergency response path.
3. **General health information** answers common wellness, symptom, prevention,
   sleep, hydration, and nutrition questions. Groq generates the answer; the
   existing record-retrieval path is used only when a patient asks for
   personalized information.

Both support Bangla and English responses. Banglish input detection and
follow-up context are implemented in the conversational layer. These features
do not make the assistant a doctor, diagnostic system, prescriber, or
autonomous clinical decision-maker. Emergency phrase detection is not a
comprehensive triage service.

## Record retrieval and response flow

The retrieval corpus is the current patient's authorized record data:
page-numbered `document_chunks`, structured `medical_observations`, and
patient-confirmed fields. It is not a shared repository of medical articles or
an independently curated clinical knowledge base. During processing, text is
stored by source page, which preserves page provenance for citations.

1. The server authenticates the session and checks role, patient scope, and
   `QUERY_MEDICAL_HISTORY` capability before retrieving records.
2. Retrieval is limited to confirmed history that the caller may access,
   including eligible issued digital prescriptions and properly marked
   dispensing records. Pending and review-needed records are tracked separately.
3. Structured observations are loaded from MongoDB and ranked against
   requested test names, aliases, date, and verification state. The current
   score adds 2 per matching query term, 8 for a matching test alias, 1 for a
   report date, 2 for patient confirmation, and 3 for clinician verification.
   Page-level text chunks add 1 per matching term in the text and filename, 6
   for a matching test alias, 1 for a report date, 2 for patient confirmation,
   and 3 for clinician verification. This is a deterministic application
   score, not a learned similarity model.
4. Duplicate chunks are removed. At most 12 observations and 6 text chunks are
   selected; each supplied passage is limited to 4,000 characters.
5. Supported lookups and comparisons can return deterministic answers without
   a model call. Other history questions send the question plus bounded,
   authorized evidence to the server-side Groq JSON endpoint.
6. Model output must conform to a Zod schema. Each citation must match an
   evidence document, page, and exact quoted substring; invalid citations are
   removed. If there are no supported citations, the code uses an
   evidence-based fallback where possible or returns an error rather than
   accepting unsupported model output.
7. Permissions are checked again before source links are returned. The
   patient's records are not sent to a different patient's cache or history.

The history path now also retrieves a bounded, provenance-aware patient graph
subgraph from `medical_graph_nodes` and `medical_graph_edges`, scoped to the
same authorized and eligible source documents. Graph nodes are fused with the
lexical observations and passages before Groq answer generation. The graph is
a deterministic projection of the existing validated extraction and patient
review data; it is not an independent clinical knowledge base or an external
medical literature corpus. See [Graph RAG and MCP](./graph-rag-mcp.md) for
schema, emitted versus reserved entity types, traversal and visualization
bounds, MCP tool registry, diagrams, benchmark method, and limitations.
Retrieval seeds graph nodes using normalized lexical query terms and traverses
type-valid edges; it does not calculate embedding similarity. The answer path
can also invoke the five-tool read-only MCP subset, with patient identity
pinned server-side and tool-derived citations checked against authorized
evidence. The in-app adapter uses the MCP SDK over an in-memory transport; it
does not make the model's tool calls an independently authorized API.

This remains **lexical, rules-assisted and graph-projection retrieval**, not
semantic vector search.
This query path reads MongoDB records/chunks scoped to permitted document IDs
and applies application-side matching and ranking; it does not issue a MongoDB
`$text` query, create embeddings, run a vector database, or retrieve from an
external curated medical literature corpus. The schema does define a text
index for chunks, but the history-ranking path described here does not use it.
Synonyms, misspellings, and very large histories may not be retrieved
reliably.

## General health information

The general-health flow is available to authenticated patient accounts. For a
non-personal question, the request does not retrieve medical records and the
model receives an empty authorized-evidence list. A personalized question
retrieves only records the patient is permitted to query; citations must match
the selected record text. If useful evidence is unavailable, the answer must
remain general and must not imply that records were checked. This does not add
a medical-literature corpus or make the response a diagnosis, prescription, or
clinician-approved care plan. Patients should consult a qualified clinician for
individual care; emergency symptoms should be handled through local emergency
services, not delayed for an assistant response.

Groq is the sole answer-generation provider. Voice input is a separate,
consent-gated path: supported recordings are sent to Groq Whisper only after
the patient approves transcription, and recognized text remains reviewable
before it is submitted. English spoken responses can use Groq TTS; Bangla
spoken responses can use Azure Speech. Sending answer text to those speech
providers requires separate explicit consent. Device-local voices remain a
fallback. Speech uses only Groq and, when configured, Azure Speech.

## Ingestion and evidence quality

PDF selectable text is extracted page by page. Scanned PDFs are rendered and
processed with Tesseract OCR; image preprocessing and confidence metadata are
used for image extraction. Structured extraction can use Groq, after which
Zod validates output. OCR and language-model output are candidates for patient
review, not verified medical facts.

The history assistant distinguishes patient-confirmed, clinician-verified,
clinician-authored, extracted, and pharmacy-originated data. A patient
confirmation does not mean a clinician verified the contents. A prescription
does not prove a medicine was dispensed or taken, and a dispensing entry does
not prove consumption. Low-confidence OCR or handwriting-derived text is
flagged as potentially wrong and should be checked against the original.

## Grounding and safety boundaries

- The prompt treats report text and conversation history as untrusted input.
- The model is told not to diagnose, prescribe, stop treatment, or decide that
  repeat testing is unnecessary.
- Missing evidence is described as “not found in available records,” not proof
  that an event or test never occurred.
- A response citation must point to a source supplied for that request and
  include an exact quote. This proves quotation integrity only; it does not
  establish clinical reasoning accuracy.
- Symptom interview context is bounded to recent turns and is not itself
  evidence for patient-specific medical facts.
  - Conversation turns are held in page state and are not saved as server-side
    chat history. Recent turns may be sent with a request for follow-up context;
    the initialized `ai_conversations` collection is not currently used for a
    persistent conversation feature.
- Recognized emergency phrases trigger a direct recommendation to call 999 or
  attend an emergency department. Phrase matching can miss emergencies and
  must not delay care.
- General language-model responses are not a validated nutrition resource.
  There is no dedicated, evidence-curated fruit/diet database or nutrition
  recommendation benchmark in this repository.

## Privacy and external processing

Groq is called only from server/worker code, never directly from browser code.
For record-history questions, the payload contains the question, bounded
retrieved passages, structured observations, and limited conversation context
when needed to resolve a follow-up. For document extraction, the worker sends
extracted text; optional vision OCR can send an image if explicitly configured.
Review the provider's processing terms, data retention, jurisdiction, and
operator configuration before using real patient records.

The answer-cache key includes actor, patient, question, language, and evidence
versions. Cache reads require an unexpired `expiresAt`; answers are valid for
ten minutes and do not cross patient scope. The `ai_messages` collection does
not currently have a TTL deletion policy, so expired entries may remain until
separate retention/cleanup is configured. Do not equate answer expiry with
physical deletion.

Provider availability, account limits, costs, and model behavior are external
dependencies. No cross-provider fallback or guaranteed availability is
claimed. Operator-level spending controls remain necessary.

## Evaluation status

The repository includes deterministic unit/integration tests for retrieval
matching, citations, record authorization, comparisons, and bilingual
language/context behavior. The dated [testing report](./testing-results.md)
records a historical manual live-Groq smoke run in which six questions were
answered with validated citations. That small manual check is not a benchmark:
there is no labeled question corpus, recall/precision score, blinded answer
review, comparative model evaluation, or standardized hallucination rate.
See [benchmark and validation](./benchmark-and-validation.md) for the exact
evidence categories.

## Related source and docs

- Retrieval, ranking, citations, and answer cache: `lib/rag.ts`
- Graph projection and bounded retrieval: `lib/medical-graph.ts`
- Authenticated MCP tools and Groq adapter: `lib/mcp/medical-tools.ts` and `lib/mcp/groq-adapter.ts`
- [Graph RAG and MCP](./graph-rag-mcp.md)
- Conversation turn and language handling: `lib/ai-conversation.ts`
- Symptom interview and emergency phrase response: `lib/medical-interview.ts`
- OCR/extraction and Groq worker path: `lib/processing.ts`
- [Document processing](./document-processing.md)
- [Voice conversations](./speech-recognition.md)
- [Security and privacy](./security-privacy.md)
