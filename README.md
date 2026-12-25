# ShebaMed
### Connected Healthcare & Patient-Centered Medical Management

**Your Health. Your Records. Your Doctor. One Connected Platform.**

<div align="center">

![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)
![React](https://img.shields.io/badge/React-19-blue?logo=react)
![TypeScript](https://img.shields.io/badge/TypeScript-5-blue?logo=typescript)
![MongoDB](https://img.shields.io/badge/MongoDB-Database-green?logo=mongodb)
![Groq](https://img.shields.io/badge/AI-Groq-orange)
![Graph RAG](https://img.shields.io/badge/AI-Graph%20RAG-purple)
![MCP](https://img.shields.io/badge/Integration-MCP-blue)
![LiveKit](https://img.shields.io/badge/Telemedicine-LiveKit-blue)

**An integrated digital healthcare platform connecting patients, doctors, medical records, AI-powered health assistance, intelligent medical knowledge retrieval, and real-time telemedicine.**

</div>

---

## 1. About ShebaMed

**ShebaMed** is a patient-centered digital healthcare platform designed to make healthcare more accessible, organized, and connected.

It brings essential healthcare services together in one web application, allowing patients to manage their medical records, consult doctors remotely, receive medication reminders, monitor wellness information, and interact with an AI-powered health assistant.

The platform combines conventional medical record management with Graph Retrieval-Augmented Generation (Graph RAG), Model Context Protocol (MCP), and real-time telemedicine.

Its central philosophy is:

**Patient-Controlled Medical Information. Evidence-Grounded AI. Connected Healthcare.**

---

## 2. Core Features

### 1. Real-Time Telemedicine – Patient & Doctor Consultation

ShebaMed integrates a real-time telemedicine system that enables patients and doctors to communicate through secure, two-way video and audio consultations directly within the platform.

**Key Features**

- Real-time video and audio consultations between doctors and patients.
- Online appointment booking and doctor confirmation.
- Appointment-specific LiveKit video rooms.
- Secure, authorized joining for both participants.
- Camera and microphone controls.
- Consultation lifecycle and completion management.
- Doctor-authored digital prescriptions.
- In-call messaging.
- Patient-authorized medical record sharing.

**Patient–Doctor Telemedicine Demonstration**

The following screenshot demonstrates the integrated telemedicine consultation interface of ShebaMed.

<img width="1530" height="838" alt="ShebaMed Real-Time Patient-Doctor Telemedicine Consultation" src="https://github.com/user-attachments/assets/d952caab-5f92-4354-842f-b039382cfeb8" />

**Real-World Pilot Demonstration**

The project owner reports successfully testing the actual ShebaMed website's two-way video consultation workflow with a real patient and a participating physician associated with Chittagong Medical College.

The demonstration involved real-time communication through the platform rather than a static prototype or simulated video interface.

This demonstrates the practical integration of remote patient-doctor consultation into ShebaMed's connected healthcare ecosystem.

**Healthcare Value**

- Reduces the need for unnecessary physical travel.
- Makes remote consultations more accessible.
- Helps patients save consultation-related time and travel expenses.
- Connects medical consultations with digital prescriptions and patient medical records.

Technical references: [Telemedicine Architecture](docs/telemedicine.md) | [Telemedicine Pilot Validation](docs/telemedicine-pilot-validation.md)

### 2. AI Medical Assistant – Hybrid Graph RAG

ShebaMed includes an AI-powered medical assistant designed to understand patient questions and retrieve relevant information from authorized medical history.

The system combines existing lexical retrieval with graph-based medical knowledge retrieval and Groq-powered response generation.

**Key Features**

- Conversational health assistance in Bangla and English.
- Automatic response-language matching.
- Patient-context-aware medical history retrieval.
- Hybrid Graph RAG and lexical retrieval.
- Medical entity and relationship extraction.
- Retrieval of relevant diagnoses, symptoms, medications, laboratory results, and observations.
- Source-document and page-level provenance.
- Citation validation against retrieved evidence.
- Conversational follow-up support.
- Voice conversation with transcription review and consent controls.
- General health, nutrition, food, and wellness information.
- Safety-oriented responses and medical escalation guidance.

**How Graph RAG Works**

1. The patient uploads a medical report or prescription.
2. The document-processing pipeline extracts text and structured medical information.
3. Medical entities and their relationships are validated and projected into graph structures.
4. Graph nodes and edges are stored in patient-scoped MongoDB collections.
5. When a patient asks a question, the system retrieves relevant evidence using lexical and graph-based retrieval.
6. Relevant evidence is combined into a bounded context.
7. Groq generates a contextual response.
8. Supporting evidence and available citations are validated before the answer is returned.

Unlike retrieval based only on isolated text matches, Graph RAG helps the assistant use relationships between medical information across authorized records.

**Clinical Safety**

The assistant provides informational support, not autonomous diagnosis or treatment. It does not prescribe medication and directs patients to qualified healthcare professionals when medical evaluation is necessary.

### 3. Interactive Medical Knowledge Graph

ShebaMed includes an interactive patient-specific Knowledge Graph visualization integrated into the AI Medical Assistant workspace.

It transforms stored medical information into a visual representation of medical entities and their relationships.

**Key Features**

- Interactive node-and-edge visualization using React Flow.
- Patient-specific medical knowledge representation.
- Medical entity search.
- Category-based filters.
- Relationship highlighting.
- Interactive node selection.
- Detailed node information.
- Source-document provenance.
- Links to original medical records.
- Paginated graph retrieval.
- Responsive desktop and mobile controls.
- Clear empty and partial-data states.

The graph visualization uses stored patient-specific graph data rather than a decorative or randomly generated network.

It allows patients to explore connections between diagnoses, symptoms, medications, observations, laboratory information, and medical documents.

### 4. Model Context Protocol (MCP) – Intelligent Medical Tool Integration

ShebaMed implements an authenticated, read-only Model Context Protocol (MCP) server using the official MCP SDK and Streamable HTTP transport.

MCP provides a structured interface through which AI systems can discover and invoke approved medical-data tools.

Instead of allowing the AI model to access the database directly, ShebaMed exposes controlled application-level tools that reuse existing authentication, authorization, and medical-data services.

**Eight Registered MCP Tools**

| MCP Tool | Function |
|---|---|
| `get_patient_profile` | Retrieve authorized patient profile information |
| `search_medical_records` | Search accessible medical records |
| `get_latest_lab_results` | Retrieve recent laboratory results |
| `get_medication_history` | Retrieve medication history |
| `get_prescription_details` | Retrieve prescription information |
| `get_appointment_history` | Retrieve participant-authorized appointment history |
| `get_pulse_history` | Retrieve patient-specific pulse history |
| `search_patient_knowledge_graph` | Search patient-specific graph information |

**Groq + MCP Integration**

The Groq medical-answer adapter exposes a configured subset of five tools:

- `search_medical_records`
- `get_latest_lab_results`
- `get_medication_history`
- `get_prescription_details`
- `search_patient_knowledge_graph`

The assistant can select appropriate tools, retrieve relevant medical information, and use their structured results when generating contextual responses.

**Security and Execution Controls**

- Session-based authentication.
- Server-side caller identity resolution.
- Patient identity pinning.
- Zod input and output validation.
- Existing authorization and consent enforcement.
- Read-only tool execution.
- Rate limiting.
- Bounded tool execution and response sizes.
- Tool execution timeouts.
- Audit logging.
- Protection against unauthorized cross-patient access.

The Groq adapter limits each answer to a maximum of three tool invocations, with a three-second tool-call timeout and a maximum serialized tool-result size of 4,000 characters.

**Architecture distinction:** MCP provides controlled access to medical-data tools. LiveKit handles real-time patient-doctor audio and video communication. MCP does not transport video or audio streams.

### 5. ShebaMed Pulse Monitoring – Camera-Based PPG

ShebaMed Pulse is a camera-based wellness monitoring module that estimates pulse rate using smartphone cameras and photoplethysmography (PPG).

**Key Features**

- Real-time camera-based pulse estimation.
- Torch-assisted PPG with optional ambient-light fallback.
- Live signal-quality monitoring.
- Finger-placement guidance.
- Region-of-interest selection and stabilization.
- Signal filtering and peak detection.
- Pulse interval analysis.
- Channel selection and signal-quality evaluation.
- Automatic rejection of unreliable measurements.
- Patient-specific measurement history.

**Signal Processing Improvements**

The camera PPG pipeline includes exposure-settling handling, frame sampling improvements, ROI stabilization, channel selection, periodicity analysis, and signal-quality checks.

**Synthetic Benchmark – camera-ppg-1.3.0**

| Metric | Result |
|---|---:|
| Reference-rate scenarios | 22 |
| Accepted scenarios | 17 |
| Rejected scenarios | 5 |
| Accepted-only MAE | 0.24 BPM |
| Accepted-only RMSE | 0.49 BPM |
| Accepted scenarios within ±5 BPM | 17/17 |
| No-pulse invalid signal accepted | 0/1 |

These results represent synthetic signal evaluation, not clinical accuracy or independent real-device validation.

### 6. Digital Medical Records & Document Processing

- Upload medical reports, prescriptions, PDFs, and images.
- Camera-based document capture.
- OCR-based document text extraction.
- PDF text extraction and page rendering.
- AI-assisted structured medical information extraction.
- Patient review and correction of extracted information.
- Medical history timeline.
- Search and filtering of historical records.
- Source-document and page-level traceability.
- Private MongoDB GridFS document storage.

### 7. MedAdhere – Medication Management

- Personalized medication plans.
- Automatic dose scheduling.
- Upcoming, due, overdue, taken, skipped, and snoozed statuses.
- Medication history and adherence tracking.
- In-app notification center.
- Web Push reminders on supported devices.
- Prescription-based medication plan creation.
- Offline schedule access and synchronization support.

### 8. Doctor Workspace

- Doctor registration and professional profiles.
- Professional verification workflow.
- Appointment management.
- Patient-authorized medical record access.
- Medical history review.
- Outpatient encounter management.
- Clinical document uploads.
- Digital prescription workflows.
- Telemedicine consultation management.

### 9. Pharmacy Workspace

- Pharmacy profiles and workflows.
- Prescription-related information.
- Medication assistance.
- Pharmacy-specific access permissions.
- Medication request and dispensing workflow support.

Live pharmacy inventory and dispensing services are not currently connected.

### 10. Patient Privacy & Security

- Role-based authentication and authorization.
- Argon2id password hashing.
- Secure session management.
- Patient-controlled medical record sharing.
- Single-use sharing codes.
- Time-limited access permissions.
- Permission revocation.
- Server-side ownership and capability validation.
- API input validation.
- Rate limiting.
- Audit logging.
- Patient-specific data isolation.

---

## 3. Complete System Architecture

ShebaMed integrates document processing, structured medical data, Graph RAG, MCP, Groq, telemedicine, and patient-facing workspaces.

### A. Graph RAG Architecture

```mermaid
flowchart TD
    A[Medical Document Upload] --> B[PDF Extraction / OCR]
    B --> C[Structured Medical Extraction]
    C --> D[Validation and Patient Review]
    D --> E[Medical Entity Extraction]
    E --> F[Graph Node and Relationship Projection]
    F --> G[(MongoDB Graph Collections)]
    H[Patient Question] --> I[Authenticated RAG API]
    I --> J[Authorization Checks]
    J --> K[Lexical Retrieval]
    J --> L[Graph Retrieval]
    G --> L
    K --> M[Evidence Fusion]
    L --> M
    M --> N[Groq AI Generation]
    N --> O[Source and Citation Validation]
    O --> P[Patient Response]
```

### B. MCP Architecture

```mermaid
flowchart TD
    A[Authenticated Patient] --> B[ShebaMed AI Assistant]
    B --> C[Groq Tool Selection]
    C --> D[MCP Adapter]
    D --> E[MCP Server]
    E --> F[Input Validation]
    F --> G[Authentication and Authorization]
    G --> H[Registered Medical Tools]
    H --> I[Existing Medical Services]
    I --> J[(MongoDB)]
    J --> K[Bounded Structured Results]
    K --> D
    D --> B
    B --> L[Validated AI Response]
```

### C. Patient-Doctor Telemedicine Workflow

```mermaid
flowchart TD
    A[Patient] --> B[Appointment Booking]
    B --> C[Doctor Confirmation]
    C --> D[Authorized Consultation]
    D --> E[Appointment-Specific LiveKit Room]
    E --> F[Two-Way Video and Audio]
    F --> G[In-Call Messaging]
    G --> H[Patient-Authorized Medical Records]
    F --> I[Consultation Completion]
    I --> J[Doctor-Authored Prescription]
    J --> K[Patient Medical Records]
    K --> L[AI Medical Assistant / MedAdhere]
```

### D. Complete ShebaMed AI Architecture

```mermaid
flowchart TD
    A[Patient Medical Records] --> B[Document Processing]
    B --> C[Structured Medical Data]
    C --> D[(MongoDB)]
    C --> E[Graph Projection]
    E --> F[Knowledge Graph]
    G[Patient Question] --> H[AI Medical Assistant]
    H --> I[Hybrid Graph RAG]
    H --> J[MCP Tool Integration]
    F --> I
    D --> I
    D --> J
    I --> K[Evidence Context]
    J --> K
    K --> L[Groq]
    L --> M[Citation Validation]
    M --> N[Patient Answer]
    F --> O[Interactive Graph Visualization]
```

---

## 4. Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | Next.js 16, React 19 |
| Programming Language | TypeScript 5 |
| Styling | Tailwind CSS 4, Custom CSS |
| Backend | Next.js Node.js API |
| Database | MongoDB |
| File Storage | MongoDB GridFS |
| Authentication | Argon2id, Secure Sessions |
| AI Model | Groq API |
| AI Retrieval | Hybrid Graph RAG, Lexical Retrieval |
| Graph Storage | MongoDB Graph Collections |
| Graph Visualization | React Flow |
| AI Tool Integration | Model Context Protocol |
| MCP Transport | Streamable HTTP |
| Document Processing | PDF.js, Tesseract OCR |
| Speech Recognition | Groq Whisper |
| Text-to-Speech | Groq TTS, Azure Speech |
| Telemedicine | LiveKit |
| Pulse Processing | Camera PPG, Digital Signal Processing |
| Notifications | Web Push, Service Workers |
| Validation | Zod |
| Testing | Vitest, Playwright |

---

## 5. Benchmarking & Technical Validation

ShebaMed includes automated software tests, integration tests, browser-based testing, and feature-specific synthetic benchmarking.

### Graph RAG – Synthetic Benchmark

| Metric | Documented Result |
|---|---:|
| Entity precision | 1.00 |
| Entity recall | 1.00 |
| Relationship precision | 1.00 |
| Relationship recall | 1.00 |
| Graph provenance coverage | 1.00 |
| Expected source retrieval | 3/3 queries |

**Benchmark configuration**

- Two synthetic medical records.
- Three evaluation queries.
- Retrieval cutoff K=5.
- Lexical-only, graph-only, and hybrid retrieval comparisons.
- Source provenance and expected evidence evaluation.

These results demonstrate strong initial performance on the included deterministic synthetic evaluation cases. The dataset is small and does not establish large-scale retrieval quality or clinical correctness.

### MCP – Functional & Security Verification

Automated tests cover:

- Tool discovery and registration.
- Schema validation.
- Read-only tool execution.
- Patient identity pinning.
- Cross-patient access rejection.
- Appointment participant authorization.
- Pulse-history access restrictions.
- Unauthorized provider access rejection.
- Tool-result validation.
- Audit and authorization behavior.

MCP functional tests are not a throughput or load benchmark. No independent production performance benchmark is claimed.

### Additional Verification

| Component | Verification |
|---|---|
| Graph RAG | Synthetic entity and relationship benchmark |
| MCP | Tool discovery and authorization tests |
| AI Assistant | Retrieval, citations and conversation tests |
| OCR | Synthetic document extraction evaluation |
| Pulse Monitoring | Synthetic signal benchmark |
| Telemedicine | Automated consultation workflow tests |
| MedAdhere | Scheduling, dose tracking and persistence tests |
| Security | Authentication and access-control tests |
| Frontend | Desktop and mobile Playwright tests |

Synthetic benchmarks do not establish real-world medical accuracy. Automated software tests do not replace clinical validation.

See [Benchmark & Validation](docs/benchmark-and-validation.md) for detailed methodologies and limitations.

---

## 6. Installation & Setup

### Requirements

- Node.js 22.13+ or Node.js 24 LTS.
- npm.
- MongoDB replica-set deployment.
- Groq API key for AI features.

### Clone the repository

```bash
git clone <YOUR_REPOSITORY_URL>
cd ShebaMed
```

### Install dependencies

```bash
npm ci
```

### Configure environment variables

**Windows PowerShell**

```powershell
Copy-Item .env.example .env.local
```

**macOS / Linux**

```bash
cp .env.example .env.local
```

Generate an application secret:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Configure the required MongoDB connection, database name, application secret, application URL, and Groq credentials in `.env.local`.

Additional optional configurations for speech, OCR, Web Push, and telemedicine are documented in `.env.example` and `docs/deployment.md`.

Never commit `.env.local` or expose server-side credentials through `NEXT_PUBLIC_` variables.

### Initialize the database

```bash
npm run db:check
npm run db:setup
```

### Start ShebaMed

```bash
npm run dev
```

Open:

```text
http://localhost:3000
```

The development launcher starts the web application and document-processing worker together.

---

## 7. Verification Commands

### Graph RAG Benchmark

```bash
npm run benchmark:graph-rag
```

Use a disposable test database through `TEST_MONGODB_URI`. Never execute benchmarks against production patient data.

### Type checking

```bash
npm run typecheck
```

### Automated tests

```bash
npm test
```

### Lint

```bash
npm run lint
```

### Production build

```bash
npm run build
```

Some integration tests require a separately configured test database. External Groq and LiveKit tests may require their corresponding credentials.

---

## 8. Project Documentation

The `docs/` directory contains detailed technical documentation.

| Document | Description |
|---|---|
| [Documentation Index](docs/README.md) | Main documentation navigation |
| [System Architecture](docs/system-architecture.md) | Overall application architecture |
| [Database Design](docs/database-design.md) | MongoDB collections and relationships |
| [AI & RAG](docs/ai-rag.md) | AI assistant and retrieval architecture |
| [Graph RAG & MCP](docs/graph-rag-mcp.md) | Graph retrieval, MCP tools and security |
| [Benchmark & Validation](docs/benchmark-and-validation.md) | Benchmark methodology and evaluation |
| [Security & Privacy](docs/security-privacy.md) | Authentication, permissions and privacy |
| [Document Processing](docs/document-processing.md) | Upload, extraction and OCR |
| [Telemedicine](docs/telemedicine.md) | LiveKit consultation architecture |
| [Telemedicine Pilot Validation](docs/telemedicine-pilot-validation.md) | Real-world pilot evidence |
| [MedAdhere](docs/medadhere.md) | Medication scheduling and reminders |
| [Pulse Monitoring](docs/pulse-monitoring.md) | Camera PPG and signal processing |
| [Pulse Benchmark](docs/pulse-benchmark-report.md) | Synthetic pulse evaluation |
| [Deployment](docs/deployment.md) | Setup and deployment requirements |
| [Testing Results](docs/testing-results.md) | Software verification records |

---

## 9. Implementation Status & Limitations

ShebaMed integrates multiple healthcare workflows through application APIs, database services, background processing, AI services, and external integrations.

Its implemented capabilities include:

- Patient-controlled medical record management.
- OCR and structured medical information extraction.
- Hybrid Graph RAG retrieval.
- Interactive patient-specific Knowledge Graph visualization.
- Authenticated read-only MCP tools.
- Groq-powered AI assistance.
- Real-time LiveKit telemedicine.
- Medication management and Web Push reminders.
- Camera-based pulse estimation.

The project includes automated software testing, synthetic benchmarks, and owner-reported real-world telemedicine and doctor-supervised Pulse evaluation.

**Important limitations**

- ShebaMed is not a clinically validated medical device.
- Synthetic Graph RAG results do not establish clinical accuracy.
- MCP has functional and security test coverage but no established production load benchmark.
- AI-generated responses can be incomplete or incorrect.
- OCR and extracted medical information require patient review.
- Bengali OCR accuracy has not been independently evaluated.
- Independent penetration testing and security certification have not been completed.
- Formal backup, recovery, retention, monitoring, and identity-verification workflows require further production hardening.
- Revoking access cannot remove information already viewed or downloaded.
- Live pharmacy inventory is not connected.
- Real patient data should not be used with this development MVP.

---

## 10. Future Roadmap

Potential areas for further development include:

- Larger and independently reproducible Graph RAG evaluations.
- Clinical answer faithfulness and citation accuracy testing.
- MCP throughput, latency, and concurrency benchmarking.
- More extensive Bangla document-processing evaluation.
- Stronger document security and malware scanning.
- Formal backup, recovery, and retention procedures.
- FHIR R4 interoperability and conformance validation.
- Real pharmacy inventory integrations.
- Independent security, privacy, usability, and clinical evaluation.

---

## 11. Repository Structure

```text
ShebaMed/
├── app/
│   ├── patient/
│   ├── doctor/
│   ├── api/
│   │   ├── medical-graph/
│   │   └── mcp/
│   └── ...
├── components/
│   ├── pulse/
│   ├── telemedicine/
│   ├── knowledge-graph.tsx
│   └── ...
├── docs/
│   ├── ai-rag.md
│   ├── graph-rag-mcp.md
│   ├── benchmark-and-validation.md
│   ├── system-architecture.md
│   ├── security-privacy.md
│   └── ...
├── lib/
│   ├── medical-graph.ts
│   ├── rag.ts
│   ├── mcp/
│   │   ├── medical-tools.ts
│   │   └── groq-adapter.ts
│   └── ...
├── scripts/
├── tests/
├── demo/
├── images/
├── .env.example
├── package.json
└── README.md
```

---

## 12. Conclusion

ShebaMed brings patient-controlled medical records, AI-assisted health information retrieval, Graph RAG, MCP-powered medical tool integration, real-time telemedicine, medication management, and camera-based wellness monitoring into one connected platform.

Its Graph RAG architecture connects information across medical records, while MCP provides a controlled interface for accessing approved healthcare tools. Together with Groq-powered AI assistance, these components create a structured and context-aware medical information experience.

Real-time LiveKit telemedicine connects patients and doctors through direct video consultations, while digital records and patient-authorized sharing support continuity of care.

ShebaMed is built around three fundamental principles:

**Patient Control. Evidence-Grounded Intelligence. Connected Healthcare.**

# ShebaMed — Your Health, Connected.
