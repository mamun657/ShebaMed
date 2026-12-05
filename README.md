 <div align="center">

# ShebaMed

### Patient-Controlled Medical Records & Outpatient History

**Your records. Your permission. More context for every consultation.**

<img src="images/img1.png" alt="ShebaMed patient-controlled medical memory concept illustration" width="90%" />

![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)
![React](https://img.shields.io/badge/React-19-149ECA?logo=react)
![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?logo=typescript)
![MongoDB](https://img.shields.io/badge/Database-MongoDB-47A248?logo=mongodb)
![Groq](https://img.shields.io/badge/AI-Groq-orange)
![Status](https://img.shields.io/badge/Status-Controlled%20MVP-orange)

A web-based medical memory workspace that helps patients organize outpatient reports, review extracted information, ask source-grounded questions about their own history, and share selected records with approved doctors or pharmacies for a limited time.

</div>

---

> **Project status: Controlled MVP — not clinically validated or production-ready.** This repository is intended for development and synthetic-data evaluation. Do not upload real patient records or expose this deployment publicly for real healthcare use.

## 🚨 Problem Statement

Outpatient medical histories are often fragmented across printed laboratory reports, scanned prescriptions, image files, PDFs, and documents issued by different clinics. During a consultation, patients may not have an earlier report available, may struggle to remember dates or previous results, and may have difficulty sharing the right information with a new provider.

This creates practical continuity-of-care problems:

- **Fragmented records:** Medical documents are stored in different places and formats.
- **Difficult retrieval:** Finding a previous test, report date, or result can require manually searching folders and paper files.
- **Limited context during consultations:** A doctor may not have the patient's relevant historical records when they are needed.
- **Unclear sharing boundaries:** Patients need a practical way to decide which provider can access which records and for how long.
- **Unstructured documents:** Scanned reports and images are difficult to search without text extraction and review.

ShebaMed addresses record organization, retrieval, and patient-directed sharing. It does **not** claim access to external hospital systems, and it is not designed to automate diagnosis or clinical decisions.

## 💡 Solution Overview

**ShebaMed** is a patient-controlled outpatient medical memory platform. It brings personal medical documents into one workspace, extracts searchable information from supported files, keeps the original source available, and lets patients explicitly authorize limited access for doctors or pharmacies.

The platform combines:

- Private storage for original medical documents.
- Local OCR and PDF text extraction for searchable report content.
- AI-assisted structured extraction with a patient review step.
- A source-linked medical-history assistant for questions about stored records.
- A consent workflow with single-use sharing codes, scoped permissions, expiry, and revocation.
- Separate patient, doctor, pharmacy, and administrator workspaces.

The central principle is simple: **the patient remains in control of access to their stored history.**

## ⚙️ How It Works

1. **Upload a record** — A patient uploads a supported PDF or image.
2. **Validate and store** — The server checks the file signature and configured limits, stores the original privately in MongoDB GridFS, and creates a durable processing job.
3. **Extract text** — Selectable PDF text is extracted directly; scanned PDF pages are rendered for OCR; image files are passed to local Tesseract OCR.
4. **Structure the information** — The worker can send extracted text to Groq for structured extraction. The response is validated against application schemas.
5. **Review the result** — The patient reviews and may correct extracted information. Original text, AI-extracted information, patient-confirmed information, and clinician-authored notes remain distinct.
6. **Retrieve or share** — The patient can search their timeline or ask a history question. To share records, the patient creates a temporary code and approves a provider's request with specific permissions and an expiry.

```mermaid
flowchart TD
    A[Patient uploads PDF or image] --> B[File signature and size validation]
    B --> C[Private original stored in GridFS]
    C --> D[Durable MongoDB processing job]
    D --> E[PDF text extraction or local Tesseract OCR]
    E --> F[Groq structured extraction]
    F --> G[Schema and source validation]
    G --> H[Patient review and correction]
    H --> I[Searchable patient medical history]
    I --> J[Source-grounded history questions]
    I --> K[Patient-controlled provider sharing]
```

## 🧠 Core Features

### 📁 Patient Medical Records

- Upload PDF, PNG, JPEG, and WEBP documents.
- Keep original files in private MongoDB GridFS storage.
- Browse records through a report-date timeline and record list.
- Search records and filter by category or year.
- Preview supported PDF and image originals in the record viewer, with authorized original-file access.
- Track processing states and retry eligible failed processing jobs.
- Review and correct AI-extracted information before it is treated as patient-confirmed data.

### 🔎 OCR & Document Processing

- Extract text from selectable-text PDFs using PDF.js.
- Render scanned PDF pages and process them with Tesseract.js.
- Run OCR on supported image uploads.
- Store page-aware extracted text for record retrieval and source references.
- Validate structured extraction output with Zod schemas, including document fields, observations, dates, and page references.
- Preserve the original document separately from OCR text, AI extraction, patient confirmation, and clinician-authored entries.

**Language note:** English OCR data is included with the project dependencies. Bengali OCR can be configured with local Tesseract `ben` trained data, but Bengali OCR accuracy has not been evaluated in this project. Do not assume that Bangla UI/AI responses mean Bengali medical-document OCR is validated.

### 🤖 AI Medical-History Assistant

- Ask questions about a patient's currently authorized medical records.
- Retrieve structured observations and relevant text from MongoDB.
- Return answers with source-document and page references where supporting evidence exists.
- Validate cited quotations against the retrieved source passage before returning an answer.
- Resolve supported medication-name questions against current authorized records so patient corrections can be reflected immediately.
- Support English and Bangla answer modes.
- Apply bounded retrieval and request limits, and re-check authorization before returning an answer.

The current retrieval implementation uses MongoDB structured/text search and bounded fallback retrieval. It is **not** a vector-embedding or semantic-search database. Retrieval quality can therefore be limited by wording, synonyms, OCR quality, and the completeness of the stored records.

The assistant is designed for historical record retrieval. It is not a diagnostic engine and must not be used to prescribe medicines, change treatment, or make clinical decisions.

### 🔐 Patient-Controlled Sharing & Consent

- Patients generate a random, single-use sharing code.
- A code expires after **10 minutes**; only its keyed hash is stored.
- Only active, administrator-reviewed doctors and pharmacies can redeem a code.
- Redeeming a code creates a pending request; it does not grant immediate access.
- The patient chooses the record scope and allowed capabilities.
- Access can be granted for **30 or 60 minutes**.
- Every protected server request checks the authenticated role, patient, scope, capability, expiry, and revocation state.
- Doctor and pharmacy requests/grants are stored and authorized separately.

Patients can revoke active grants; subsequent protected requests are denied.

Already downloaded files or information previously viewed by a provider cannot be remotely erased after revocation. An in-progress download that was authorized before revocation may also finish.

### 🩺 Doctor Workspace

- Doctor registration with professional profile details.
- Administrator review before a doctor can request patient access.
- Patient sharing-code redemption and pending access requests.
- Patient-authorized record reading and medical-history queries.
- Capability-gated clinical document uploads and outpatient encounter creation.
- Clinician-authored encounter records are stored separately from AI-extracted or patient-confirmed information.

### 💊 Pharmacy Workspace

- Pharmacy registration with pharmacy name, registration details, address, and review information.
- Administrator approval before patient-record access is available.
- A separate patient-consent and access-grant workflow for pharmacy users.
- Permission-gated record reading, history queries, pharmacy document uploads, assistance encounters, and medicine-dispensing records.
- Pharmacy uploads and activity records retain pharmacy/staff provenance.
- Pharmacy-authored records remain marked **UNREVIEWED**; dispensing records document supply and do not prove that a patient consumed a medicine.
- Pharmacy grants cannot receive doctor-only clinical encounter permissions.

### 🛡️ Administrator Workspace

- Review and approve or reject doctor and pharmacy registrations.
- Manage account status and professional access state.
- Review operational information, processing status, and audit metadata.
- Provision administrators through a private environment-driven script; public administrator registration is not available.
- Administrators do not have a workspace for browsing patients' medical records.

### 🌐 Language & Interface

- Responsive web application with a charcoal-and-orange visual identity.
- A persisted language preference and English/Bangla AI answer modes.
- Bangla interface localization is partial; not every screen and workflow is translated.

## 👥 User Roles & Permission Boundaries

| Role | Main capabilities | Important boundary |
|---|---|---|
| **Patient** | Manage own records, review extraction, ask questions, approve/revoke sharing | Controls access grants for their history |
| **Doctor** | Read/query authorized history, add permitted clinical documents, create permitted outpatient encounters | Requires administrator review and patient-granted capabilities |
| **Pharmacy** | Read/query authorized history, upload pharmacy documents, record assistance and dispensing | Uses a separate grant model; cannot use doctor-only encounter capabilities |
| **Admin** | Review professionals, manage account status, inspect operational/audit metadata | Does not browse clinical records |

## 🧩 Demo & Preview Modules

The workspace also contains additional interface modules that demonstrate possible future product directions. Their current data is synthetic and held in frontend component state; they are **not connected to live backend workflows or external services**.

| Module | Current state |
|---|---|
| Medication adherence, schedules, and reminders (MedAdhere) | Local-state preview with synthetic fixtures |
| ShebaMed Pulse / wellness measurement | Synthetic, non-clinical preview; does not access a camera or measure a real pulse |
| Doctor discovery, appointment booking, and appointment lists | Preview only; does not contact or book a real doctor |
| Video consultation and consultation summaries | Preview only; no live video, chat, or consultation service |
| Patient pharmacy discovery, medicine requests, and order previews | Synthetic preview; no live purchasing or fulfilment |
| Pharmacy inventory and stock availability | Synthetic preview; not connected to pharmacy-owned inventory |
| Doctor availability and consultation management previews | Synthetic preview; not a live clinical workflow |

**Important distinction:** the API-backed pharmacy assistance encounter and medicine-dispensing record workflows are implemented separately from the synthetic pharmacy inventory/order previews.

## 🏗️ System Architecture

ShebaMed uses a Node.js application server and a separate long-running worker. The browser does not connect directly to MongoDB or Groq.

```mermaid
flowchart LR
    UI[Browser / Next.js UI] --> API[Next.js Node.js API]
    API --> AUTH[Session and capability authorization]
    AUTH --> DB[(MongoDB replica set)]
    DB --> GRID[GridFS private originals]
    DB --> JOBS[Durable processing jobs]
    JOBS --> WORKER[Separate Node.js worker]
    WORKER --> PDF[PDF.js / native canvas]
    WORKER --> OCR[Tesseract.js OCR]
    PDF --> EXTRACT[Page text]
    OCR --> EXTRACT
    EXTRACT --> GROQ[Groq API]
    GROQ --> VALIDATE[Zod and evidence checks]
    VALIDATE --> DB
    API --> RAG[Authorized history retrieval]
    RAG --> GROQ
    RAG --> API
    API --> UI
```

### Main Technologies

| Layer | Technology | Purpose |
|---|---|---|
| Web application | Next.js 16 App Router | Routing, server-rendered pages, and Node.js API endpoints |
| UI | React 19, TypeScript 5, Tailwind CSS 4 | Responsive role-based interface |
| Database | MongoDB 6 driver | Users, profiles, records, observations, consent, audit data, and processing jobs |
| File storage | MongoDB GridFS | Private storage and authorized streaming of original documents |
| Authentication | Argon2id, random session tokens, HTTP-only cookies | Password hashing and server-side sessions |
| Document parsing | PDF.js 6, `@napi-rs/canvas` 1.x | PDF text extraction and scanned-page rendering |
| OCR | Tesseract.js 6 | Local text recognition from images and rendered PDF pages |
| AI | Groq API | Server-side structured extraction and history-answer generation |
| Validation | Zod 4 | Runtime validation of API input and extracted structures |
| Unit/integration tests | Vitest | Logic, security, document, and database tests |
| Browser tests | Playwright | Desktop and mobile browser workflows |

MongoDB must run as a **replica set** because transactional workflows are used. The OCR/AI worker is a separate long-running Node.js process; a web process alone will not process queued uploads.

## 📂 Repository Structure

```text
ShebaMed-main/
├── app/
│   ├── [role]/                  # Role-specific workspace routing
│   ├── actions/                 # Server actions, including locale preference
│   └── api/[...path]/           # Authenticated API dispatcher
├── components/
│   ├── connect/                 # Appointment and consultation previews
│   ├── medications/             # Medication adherence previews
│   ├── pharmacy/                # Pharmacy workflows and preview modules
│   ├── pulse/                   # Synthetic Pulse/wellness preview
│   ├── ui/                      # Shared UI and demo components
│   └── workspace.tsx            # Main role-based workspace
├── demo/                        # Synthetic fixtures and sample reports
├── docs/                        # Architecture, security, processing, and test notes
├── images/                      # Project illustrations
├── lib/
│   ├── access.ts                # Sharing codes, consent, and access grants
│   ├── auth.ts                  # Registration, sessions, and recovery
│   ├── db.ts                    # MongoDB connection and collections
│   ├── gridfs-file.ts           # Private original-file delivery
│   ├── processing.ts            # Upload, OCR, extraction, and worker jobs
│   ├── prescription.ts          # Medicine extraction and review grounding
│   ├── rag.ts                   # Authorized medical-history retrieval
│   └── security.ts              # Authorization, validation, and rate limiting
├── scripts/
│   ├── database.ts              # Database setup, demo seed, and admin creation
│   ├── worker.ts                # Background OCR/AI worker
│   └── reconcile.ts             # Processing/storage reconciliation utilities
├── tests/                       # Unit and MongoDB integration tests
├── README.md
└── .env.example
```

## 🚀 Getting Started

### Prerequisites

- Node.js **22.13+** or **24 LTS**.
- npm.
- A MongoDB Atlas cluster or another MongoDB **replica set**.
- A Groq API key and a JSON-capable text model currently available to your Groq account.
- A compatible Windows, macOS, or Linux environment for the native OCR/PDF dependencies.

### 1. Clone and install

```bash
git clone <YOUR_REPOSITORY_URL>
cd ShebaMed-main
npm ci
```

### 2. Configure environment variables

Copy the example file:

**Windows PowerShell**

```powershell
Copy-Item .env.example .env.local
```

**macOS / Linux**

```bash
cp .env.example .env.local
```

Generate a strong secret:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Open `.env.local` and configure the values:

| Variable | Required | Description |
|---|---:|---|
| `MONGODB_URI` | Yes | MongoDB replica-set connection string |
| `MONGODB_DB_NAME` | Yes | Database name; the example uses `shebamed` |
| `AUTH_SECRET` | Yes | Random secret of at least 32 characters for token digests |
| `GROQ_API_KEY` | For AI processing | Server-side Groq API key |
| `GROQ_TEXT_MODEL` | For AI processing | JSON-capable model available to your Groq account |
| `NEXT_PUBLIC_APP_URL` | Yes | Exact application origin, e.g. `http://localhost:3000` |
| `MONGODB_DNS_SERVERS` | Optional | Comma-separated DNS resolver addresses for Atlas SRV lookup issues |
| `MAX_FILE_MB` | Optional | Maximum upload size; default `5` MB |
| `MAX_PAGES` | Optional | Maximum PDF pages; default `10` |
| `PATIENT_STORAGE_MB` | Optional | Per-patient original-file reservation; default `25` MB |
| `TOTAL_STORAGE_MB` | Optional | Total original-file reservation; default `200` MB |
| `OCR_LANGUAGES` | Optional | Tesseract language codes; default `eng` |
| `OCR_LANG_PATH` | Optional | Local directory containing configured Tesseract trained-data files |
| `DEMO_PASSWORD` | For demo seed | Password used for synthetic demo accounts |
| `ADMIN_NAME` | For admin setup | Name for the administrator being provisioned |
| `ADMIN_PHONE` | For admin setup | Mobile number for the administrator account |
| `ADMIN_PASSWORD` | For admin setup | Administrator password (12+ characters) |

Keep `.env.local` private. Never commit database connection strings, authentication secrets, or AI keys. Do not put private credentials in variables prefixed with `NEXT_PUBLIC_`.

**Optional Bengali OCR configuration:** set `OCR_LANGUAGES=eng+ben` and configure `OCR_LANG_PATH` to a local directory containing both English and Bengali Tesseract trained-data files. Both `.traineddata` and `.traineddata.gz` are supported by the processing setup. Bengali OCR has not been accuracy-tested in this project.

### 3. Check and initialize MongoDB

```bash
npm run db:check
npm run db:setup
```

The database must support transactions. A standalone local MongoDB process without replica-set configuration is not sufficient. If an Atlas `mongodb+srv://` connection fails with a DNS `querySrv ECONNREFUSED` error, review `MONGODB_DNS_SERVERS` and `docs/deployment.md`.

### 4. Create an administrator

Set `ADMIN_NAME`, `ADMIN_PHONE`, and `ADMIN_PASSWORD` in `.env.local`, then run:

```bash
npm run admin:create
```

Administrator creation is environment-driven; there is no public admin sign-up. After provisioning, remove the administrator provisioning variables from the environment and store the credentials securely.

### 5. Start the application and worker

```bash
npm run dev:all
```

Open http://localhost:3000.

`dev:all` starts the Next.js development server and the background processing worker together. The worker is required for OCR, extraction, retry recovery, and processing-related expiry events. You can also run them separately:

**Terminal 1 — web application**

```bash
npm run dev:web
```

**Terminal 2 — worker**

```bash
npm run worker
```

Uploads may remain queued if the worker is not running.

### 6. Add synthetic demo data (optional)

Set a strong `DEMO_PASSWORD` in `.env.local`, then run:

```bash
npm run seed:demo
```

The seed script creates fictional patient/provider accounts and synthetic medical documents for controlled testing. It refuses production mode and is designed not to overwrite non-demo accounts. Use a disposable or controlled database only. The seeded mobile numbers are fictional identifiers and are not proof of phone ownership.

## 🧪 Verification & Tests

Available quality and test commands:

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

MongoDB integration tests can use a separate disposable test database through `TEST_MONGODB_URI`:

**Windows PowerShell**

```powershell
$env:TEST_MONGODB_URI="YOUR_TEST_REPLICA_SET_URI"
npm test
```

**macOS / Linux**

```bash
TEST_MONGODB_URI="YOUR_TEST_REPLICA_SET_URI" npm test
```

The integration tests create and remove a randomly named `shebamed_test_*` database. The configured test database user must have permissions to create and drop that test database. Never point integration tests at a database containing important data.

Playwright browser tests:

```bash
npx playwright install chromium
npm run test:e2e
```

Some end-to-end provider workflows require a running app, a worker, a disposable application database, and `E2E_ADMIN_PHONE` / `E2E_ADMIN_PASSWORD`. Live Groq assertions can be enabled with `E2E_LIVE_AI=1` when the AI environment is configured.

> **Testing-report note:** `docs/testing-results.md` records an earlier verification run, while later OCR and pharmacy progress notes record additional changes and some test caveats. Test counts and outcomes in those historical notes are not a guarantee that the current checkout passes in every environment. Run the commands above against your own configured environment before relying on a result.

## 🔒 Security & Privacy Design

The implementation includes several defensive controls:

- Argon2id password hashing.
- Random session, recovery, and sharing tokens; keyed hashes are stored instead of raw tokens.
- HTTP-only, SameSite cookies, with Secure cookies in production.
- Server-side role, patient, scope, capability, expiry, and revocation checks.
- Exact-Origin checks for state-changing requests.
- Persisted rate limits in MongoDB.
- Zod validation for request and extraction data.
- Private GridFS originals with authorization on each download request.
- Non-clinical audit metadata for important actions.
- Professional account review for doctor and pharmacy roles.

These controls do not amount to a completed independent security audit or regulatory certification.

## ⚠️ Known Limitations & Deployment Readiness

This is a controlled MVP. The following limitations are important:

- **No verified phone ownership:** mobile numbers are normalized, but there is no OTP, SMS, or email verification workflow.
- **No clinical validation:** OCR, extraction, retrieval, and user workflows have not been clinically validated or certified.
- **AI provider processing:** extracted evidence and medical questions may be sent to Groq from server-side processing. Review provider terms, data retention, jurisdiction, consent, and operator obligations before any real-data use.
- **No malware scanning:** file signature and size checks are implemented, but uploaded files are not malware-scanned.
- **Bengali OCR is unvalidated:** local model configuration is possible, but Bangla OCR accuracy has not been evaluated.
- **Partial localization:** some screens remain English-only.
- **No external health-system integration:** there is no FHIR endpoint/export, validator-certified FHIR conformance, DGHS integration, or hospital-system connection.
- **Operational lifecycle gaps:** account deletion/export workflows, formal retention automation, backup/restore procedures, monitoring, audit-retention policy, and administrative MFA require further work.
- **Upload recovery:** abrupt failures between GridFS storage and metadata updates can require reconciliation; do not treat the current mechanism as a production-grade backup/recovery strategy.
- **Resource isolation:** comprehensive hostile-document and decompression defenses, OS-level per-job isolation, and malware scanning remain production work.
- **Revocation limits:** access revocation blocks future protected requests but cannot erase information already viewed or downloaded.
- **No guaranteed hosting:** the project has not been deployed as a hosted production service. The architecture requires a Node.js host and a separately supervised long-running worker; static-only/serverless hosting is not suitable for the current OCR and MongoDB driver design.

**Do not use real patient information in this MVP.** Use only the fictional examples in `demo/` or other synthetic records while developing and evaluating the application.

## 🛣️ Roadmap

Potential next steps identified by the repository's design and implementation notes:

- Add independently reviewed identity and phone-verification workflows.
- Complete account deletion, export, retention, backup/restore, and monitoring operations.
- Add malware scanning and stronger document-processing isolation and recovery.
- Improve OCR quality and evaluate Bengali trained data with a documented test set.
- Complete Bangla localization across all application screens.
- Improve retrieval coverage and evaluate answers for source accuracy, unsupported claims, and citation traceability.
- Implement and validate FHIR R4 export and interoperability mappings; current mappings are design candidates only.
- Replace frontend-only medication, Pulse, appointment, telehealth, order, and inventory previews with separately designed and authorized backend services, where appropriate.
- Conduct independent security, privacy, usability, and clinical evaluations before any real-world healthcare deployment.

## 🖼️ Project Visuals

The repository includes concept illustrations rather than a complete set of live application screenshots:

<p align="center">
  <img src="images/record.png" alt="Illustration of a patient and doctor reviewing authorized medical history" width="46%" />
  <img src="images/register.png" alt="Illustration representing healthcare registration and pharmacy interaction" width="46%" />
</p>

## 📚 Documentation

More detailed implementation notes are available in `docs/`:

- `docs/problem-statement.md` — problem framing and evaluation focus.
- `docs/proposed-solution.md` — product approach and system responsibilities.
- `docs/system-architecture.md` — request, storage, worker, OCR, and AI flow.
- `docs/database-design.md` — collections, indexes, provenance, and persistence model.
- `docs/authentication.md` — accounts, sessions, recovery, and rate limiting.
- `docs/doctor-access.md` — doctor and pharmacy consent/access rules.
- `docs/document-processing.md` — file validation, PDF extraction, OCR, and worker states.
- `docs/ai-rag.md` — retrieval, evidence validation, caching, and AI guardrails.
- `docs/security-privacy.md` — implemented controls and outstanding privacy/security work.
- `docs/interoperability.md` — candidate FHIR R4 mappings and current gaps.
- `docs/deployment.md` — local setup, worker requirements, and hosting constraints.
- `docs/testing-results.md` — dated verification report and reproduction guidance.
- `docs/frontend-integration-plan.md` — preview modules and possible future backend integrations.

## 📌 Conclusion

ShebaMed explores a practical way to make outpatient medical history easier to organize, retrieve, and share with patient permission. By preserving original documents, separating extracted information from confirmed records, and enforcing temporary role-specific access, the project establishes a foundation for more continuous and patient-directed care.

Its current scope is a **synthetic-data controlled MVP**, not a clinically validated healthcare product. Security, privacy, identity, clinical, and operational work must be completed before real-world use.

---

<div align="center">

**ShebaMed — Your records. Your permission.**

</div>
