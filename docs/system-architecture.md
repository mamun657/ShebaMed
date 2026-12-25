# System architecture

## Architecture summary

ShebaMed is a full-stack Next.js App Router application. React client
components call same-origin API routes; route handlers resolve the session,
validate inputs, enforce role/capability/consent checks, and use MongoDB for
application state. Private medical originals are stored in the MongoDB
GridFS `medical_files` bucket. Long-running document processing, reminder
dispatch, and failed telemedicine room-termination retries are performed by a
separate persistent Node.js worker.

The browser performs camera-based Pulse signal capture and analysis. Accepted
measurements are submitted to a patient-scoped API and persisted in MongoDB.
During telemedicine, the application issues short-lived LiveKit credentials;
WebRTC media travels between browser clients and the LiveKit SFU, not through
the Next.js request handler.

## Main components

| Component | Responsibility |
|---|---|
| Next.js App Router | Page rendering, role workspaces, catch-all API route, same-origin session-authenticated requests |
| React + TypeScript | User flows, review forms, record views, camera access, call controls, and medication UI |
| Authentication | Argon2id password hashes, random server-side sessions stored by token digest, role checks, rate limits, exact-Origin checks for mutations |
| MongoDB | Users/profiles, grants and consent, documents/observations/chunks, appointments, medication plans/events, health and pulse measurements, audit records, processing jobs, and worker heartbeats |
| MongoDB GridFS | Private original medical document bytes; downloads are checked against the current caller's permissions |
| Processing worker | Leased OCR/extraction jobs, retry/reconciliation work, reminder generation and dispatch, and pending room-termination retries |
| Graph RAG | Deterministic, per-patient/per-document graph projection in MongoDB, retrieved beside lexical record evidence and exposed through a patient-scoped visualization API |
| MCP | Stateless authenticated Streamable HTTP endpoint and in-process Groq adapter exposing named read-only medical tools through existing authorization services |
| Groq API | Optional server-side structured extraction, record-history answer generation, and symptom-interview response generation; not called from browser code |
| LiveKit | Room service and SFU for appointment-scoped WebRTC audio/video; room credentials are signed server-side |
| Browser APIs | Camera and torch access for Pulse, Web Push subscription, IndexedDB offline schedule cache, and call media capture |

MongoDB transactions require a replica set. The production web service does not
replace a persistent worker; the worker must be separately deployed and
supervised. Static-only hosting is not sufficient. See
[deployment](./deployment.md).

## Graph RAG, MCP, and Groq boundaries

The worker projects validated document extraction into `medical_graph_nodes`
and `medical_graph_edges`; patient review reprojects the same source with its
updated verification status. The history service retrieves only nodes and
edges whose patient and source document are within the caller's authorized
record set, and fuses this context with page text and structured observations.
Groq generates the answer when required; returned citations must match supplied
evidence and source documents are authorized again before links are returned.

The separate `/api/mcp` route resolves the ShebaMed session and exposes named
read-only tools through the official MCP SDK. The Groq adapter invokes only
its configured five-tool subset and pins the patient ID on the server. MCP
does not provide arbitrary database access and does not carry telemedicine
media. LiveKit remains the WebRTC audio/video transport.

```mermaid
flowchart LR
  WORKER["OCR / validated extraction / patient review"] --> GRAPH[("Patient-scoped MongoDB graph")]
  WORKER --> RECORDS[("Records, observations and page chunks")]
  USER["Authenticated patient or authorized care user"] --> RAG["History API and permission checks"]
  RAG --> RECORDS
  RAG --> GRAPH
  RECORDS --> FUSION["Lexical + graph evidence fusion"]
  GRAPH --> FUSION
  RAG --> MCP["Optional named read-only MCP tools"]
  MCP --> AUTHZ["Existing grants and authorization"]
  AUTHZ --> RECORDS
  FUSION --> GROQ["Groq answer generation"]
  MCP --> GROQ
  GROQ --> CITE["Citation and source checks"]
  CITE --> USER
  USER --> VIS["Knowledge Graph UI"]
  VIS --> GRAPHAPI["/api/medical-graph; session and patient authorization"]
  GRAPHAPI --> GRAPH
  USER <-->|"separate WebRTC media"| LIVEKIT["LiveKit; not MCP"]
```

See [Graph RAG and MCP](./graph-rag-mcp.md) for the full ingestion, retrieval,
MCP, and Groq sequence diagrams, tool registry, bounds, and synthetic
benchmark. The diagram describes implemented code paths, not a deployed
topology or clinical decision system.

The architecture represents integrated application code and connected
workflows, not proof of a particular production topology. The project owner
separately reports that the actual website was used for a real doctor–patient
telemedicine pilot; see [telemedicine pilot validation](./telemedicine-pilot-validation.md).

## Overall platform architecture

```mermaid
flowchart LR
  subgraph Browser["Patient, doctor, pharmacy, admin browsers"]
    UI["Next.js pages and React workspaces"]
    CAM["Pulse camera capture and local signal analysis"]
    PWA["Service worker, IndexedDB, Web Push"]
    UI --> CAM
    UI --> PWA
  end

  subgraph App["ShebaMed Next.js application"]
    API["App Router API handler"]
    AUTH["Session, role, grant, consent and input checks"]
    DOMAIN["Medical records, appointments, AI, health and medication services"]
    API --> AUTH --> DOMAIN
  end

  DB[("MongoDB replica set")]
  GRID["GridFS: private original files"]
  WORKER["Persistent Node worker"]
  GROQ["Groq API"]
  LK["LiveKit room service and SFU"]

  UI <-->|"HTTPS / JSON, no-store for private APIs"| API
  DOMAIN <--> DB
  DOMAIN <--> GRID
  WORKER <-->|"jobs, schedules, heartbeats, retries"| DB
  WORKER -->|"OCR/extraction requests"| GROQ
  DOMAIN -->|"bounded authorized context"| GROQ
  CAM -->|"validated patient-owned measurement"| API
  PWA <-->|"push subscription and queued operations"| API
  UI <-->|"signed token; WebRTC media"| LK
  DOMAIN -->|"room create/delete, webhooks"| LK
```

The diagram omits hosting and network boundaries not configured by the
repository. In particular, it does not imply that the application or LiveKit
has been deployed to production.

## Medical record access workflow

```mermaid
sequenceDiagram
  autonumber
  actor Patient
  actor Doctor
  participant App as Next.js API
  participant Auth as Session and grant checks
  participant Mongo as MongoDB
  participant Files as GridFS

  Patient->>App: Create short-lived sharing code
  App->>Auth: Verify patient session
  Auth->>Mongo: Store code digest and expiry
  Doctor->>App: Redeem code
  App->>Auth: Verify doctor role and admin review
  Auth->>Mongo: Consume code and create pending request
  Patient->>App: Approve selected scope/capabilities and duration
  App->>Auth: Verify patient owns request
  Auth->>Mongo: Transactionally store grant and consent
  Doctor->>App: Request a record or history query
  App->>Auth: Check session, doctor status, grant, expiry, scope and capability
  Auth->>Mongo: Read only records allowed by active grant
  App->>Files: Stream original only after authorization
  Patient->>App: Revoke grant
  App->>Mongo: Revoke grant and append audit event
```

Booking a visit does not create this grant. Revocation blocks subsequent
authorized reads, but cannot recall a copy already downloaded or erase data
already viewed by a browser.

## AI/RAG request lifecycle

```mermaid
sequenceDiagram
  autonumber
  actor User as Patient or authorized care user
  participant API as Next.js API
  participant Guard as Role and capability authorization
  participant Mongo as MongoDB
  participant Rank as Deterministic retrieval and ranking
  participant Groq as Groq JSON generation

  User->>API: Ask history question and optional recent turns
  API->>Guard: Verify session, patient scope and QUERY_MEDICAL_HISTORY
  Guard->>Mongo: Read permitted confirmed documents and observations
  Mongo-->>Rank: Bounded text chunks and structured observations
  Rank->>Rank: Term/test-alias matching, scoring, dedupe and top-k selection
  alt Deterministic lookup or comparison
    Rank-->>API: Source-linked answer without model call
  else General supported history question
    Rank->>Groq: Question plus bounded authorized evidence
    Groq-->>API: JSON answer and document/page quotes
    API->>API: Validate schema and exact quote against evidence
  end
  API->>Guard: Re-check each source document permission
  Guard-->>User: Answer, validated source links and safety boundary
```

The current retrieval reads authorized observations and page chunks from
MongoDB, then applies application-side lexical matching and ranking. Although
the schema defines a text index, this request path does not use MongoDB `$text`,
embeddings, a vector database, or an indexed medical-literature corpus. The
model output is not treated as trusted until schema and citation checks pass.
Citation validation establishes that a quote matches supplied text, not that
an answer is clinically correct.

## Pulse measurement processing pipeline

```mermaid
flowchart LR
  A["Patient starts rear camera"] --> B{"Torch available and enabled?"}
  B -->|"Yes"| C["Collect RGB frame averages"]
  B -->|"No / user chooses fallback"| D["Ambient-light capture with stricter thresholds"]
  C --> E["Normalize channels and adapt filter to measured frame intervals"]
  D --> E
  E --> F["Estimate exposure, coverage, sample rate, gaps and motion"]
  F --> G["Select best RGB channel by signal-to-noise estimate"]
  G --> H["Detect peaks and derive inter-beat intervals"]
  H --> I{"Duration and quality gates pass?"}
  I -->|"No"| J["Reject measurement and show adjustment guidance"]
  I -->|"Yes"| K["Return BPM and quality metrics"]
  K --> L["Patient-scoped API validates payload and idempotency key"]
  L --> M[("MongoDB pulse_measurements")]
  M --> N["Patient history"]
```

The camera stream is processed in the browser; the API accepts a BPM value and
quality metadata rather than raw camera frames. Accepted output is a wellness
estimate, not a medical diagnosis or validated vital sign. See
[benchmark and validation](./benchmark-and-validation.md).

## Medication reminder lifecycle

```mermaid
sequenceDiagram
  autonumber
  actor Patient
  participant UI as Medication UI
  participant API as MedAdhere API
  participant Mongo as MongoDB
  participant Worker as Persistent worker
  participant Push as Browser push service
  participant SW as Service worker

  Patient->>UI: Save plan or dose status
  UI->>API: Patient session + validated request
  API->>Mongo: Store plan/dose with ownership and idempotency
  Worker->>Mongo: Claim due reminder using unique key and lease
  Worker->>Mongo: Create in-app notification/outbox state
  Worker->>Push: Send encrypted Web Push payload (if enabled)
  Push-->>SW: Deliver if browser/OS permits
  SW-->>Patient: Display notification
  Patient->>UI: Mark dose taken, skipped, or snooze
  UI->>API: Queue/retry operation with idempotency key
  API->>Mongo: Apply patient-owned dose event
```

The worker checks on a schedule and retries push dispatch, but Web Push is not
an exact alarm. Provider acceptance does not prove display to the patient.
IndexedDB provides offline cache/queue behavior, not an operating-system alarm.

## Telemedicine consultation sequence

```mermaid
sequenceDiagram
  autonumber
  actor Patient
  actor Doctor
  participant App as Next.js API
  participant Mongo as MongoDB
  participant LiveKit as LiveKit

  Patient->>App: Request available slot with reason and versioned consent
  App->>Mongo: Check patient, doctor eligibility and slot, then save appointment/consent
  Doctor->>App: Confirm appointment
  App->>Mongo: Update appointment state and history
  Patient->>App: Request join token
  Doctor->>App: Request join token
  App->>Mongo: Re-check owner, status, join window, doctor verification and consent
  App->>LiveKit: Create appointment room if needed
  App-->>Patient: 60-second camera/microphone token
  App-->>Doctor: 60-second camera/microphone token
  Patient<<->>LiveKit: WebRTC audio/video
  Doctor<<->>LiveKit: WebRTC audio/video
  Doctor->>App: Complete consultation
  App->>Mongo: Persist terminal state and room-termination task
  App->>LiveKit: Delete room and retry termination after failure
```

Consultation media flows through LiveKit, while ShebaMed stores appointment,
consent, and session metadata. The system does not configure consultation
recording. LiveKit tokens are stateless; room termination and join guards are
not equivalent to token revocation. See [telemedicine](./telemedicine.md).

## Database and privacy boundaries

- Patient identity is resolved from the server session; API input does not
  choose the owner of patient-specific records.
- Access grants are role-specific and checked on protected reads and writes.
- Medical originals remain in private GridFS; the browser receives content
  only after an authorization check.
- AI requests receive bounded retrieved text and metadata; external Groq
  processing is a data-transfer boundary that requires deployment/operator
  review.
- Pulse frames are analyzed client-side; accepted summaries and quality data
  are stored in the patient's history.
- Consultation audio/video is real-time LiveKit media. Appointment and
  consultation metadata are stored; recording/egress is not configured.
- The database initializes indexes and collections through `npm run db:setup`;
  production serving does not implicitly migrate schema.

See [database design](./database-design.md),
[security and privacy](./security-privacy.md), and
[deployment](./deployment.md) for operational detail.
