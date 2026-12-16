<div align="center">

# ShebaMed

### Patient-Controlled Medical Records & Outpatient History

**Your records. Your permission. More context for every consultation.**

<img src="images/img1.png" alt="ShebaMed concept: a patient controls medical-record sharing with a doctor" width="92%" />

![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=next.js&logoColor=white)
![React](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-6.x-47A248?logo=mongodb&logoColor=white)
![Groq](https://img.shields.io/badge/AI-Groq-orange)
![Status](https://img.shields.io/badge/Project-Controlled%20MVP-orange)

A patient-first medical memory workspace for organizing outpatient reports, reviewing extracted information, retrieving source-backed details, and sharing selected records with doctors or pharmacies through time-limited consent.

</div>

---

> **Project status: Controlled MVP — not clinically validated or production-ready.** The project is intended for development, demonstration, and evaluation with synthetic data. Do not upload real patient records or use this version as a live healthcare service.

## 📌 Project Overview

Outpatient medical information often lives in separate paper reports, scanned prescriptions, PDFs, and files issued by different clinics. When a patient visits another provider, finding the right previous report can be difficult. Important dates, test results, and prescription details may be unavailable at the point of consultation.

**ShebaMed** explores a patient-controlled way to organize that history. It stores original documents, extracts searchable text, helps the patient review the extracted information, and provides a permission-based workflow for sharing selected records with a doctor or pharmacy.

The platform is built around four principles:

- **Patient control:** the patient decides whether a provider can access their records.
- **Source traceability:** extracted information and AI answers should point back to the original record and page where possible.
- **Clear provenance:** OCR output, AI extraction, patient-confirmed information, clinician-authored notes, and pharmacy records are kept distinguishable.
- **Limited access:** provider permissions are scoped, time-limited, checked on protected requests, and revocable.

ShebaMed focuses on record organization and historical retrieval. It does not claim access to external hospital systems and is not a diagnostic or treatment-decision system.

## 🚨 Problem Statement

Patients managing outpatient care may accumulate reports from laboratories, diagnostic centres, clinics, hospitals, and pharmacies. These records are commonly spread across paper folders, mobile galleries, messaging apps, and PDF files.

This creates several practical challenges:

- **Fragmented medical history:** documents from different providers are difficult to keep together.
- **Slow report retrieval:** finding an earlier test, report date, or result may require manually checking many files.
- **Limited consultation context:** a relevant previous report may not be available when a patient meets a different provider.
- **Unstructured documents:** scanned reports and images are difficult to search without text extraction.
- **Unclear sharing boundaries:** patients need to control which records a provider can see and for how long.
- **Loss of source context:** a copied value or medicine name can become difficult to verify when it is separated from its original document.

The project addresses document organization, searchable history, traceability, and consent-based sharing. It does not claim that these features have already improved clinical outcomes; that remains an evaluation question.

## 💡 Solution Overview

ShebaMed combines private document storage, local OCR, AI-assisted extraction, patient review, source-grounded historical retrieval, and scoped provider access in one web application.

A patient can upload a medical document and keep the original available while the system extracts text and prepares structured information. The patient can review the extraction and correct supported fields. The resulting history can then be searched directly or queried through the AI medical-history assistant.

When a patient chooses to share records, ShebaMed uses a temporary, single-use code to initiate a provider request. The patient decides whether to approve it, which records are in scope, which actions are allowed, and how long the permission remains active.

## ⚙️ How It Works

```mermaid
flowchart TD
    A[Patient uploads a PDF or image] --> B[File signature and size validation]
    B --> C[Original stored privately in MongoDB GridFS]
    C --> D[Persistent processing job]
    D --> E[PDF text extraction or local OCR]
    E --> F[Groq-assisted structured extraction]
    F --> G[Schema and source-grounding checks]
    G --> H[Patient reviews and corrects information]
    H --> I[Searchable medical-record timeline]
    I --> J[Source-grounded history questions]
    I --> K[Patient-controlled provider sharing]
    K --> L[Scoped, expiring access grant]
```

1. **Upload:** the patient selects a supported PDF or image.
2. **Validate:** the server checks the actual file signature and configured size limits; browser-provided MIME labels are not trusted.
3. **Store:** the original file is stored privately in MongoDB GridFS, with a medical-document record and persistent processing job.
4. **Extract:** selectable PDF text is read directly. Scanned PDF pages are rendered for OCR, while image uploads are processed by Tesseract.
5. **Structure:** extracted text can be sent from the server/worker to Groq for structured extraction. Zod schemas and source-grounding checks validate the returned fields.
6. **Review:** the patient sees processing state, original content, and extracted details, then can confirm or correct the supported information.
7. **Retrieve:** the patient can browse the timeline or ask questions about currently authorized history.
8. **Share:** a patient-generated code starts a provider request; access begins only after the patient approves a scope, capabilities, and duration.

## 🧠 Core Features

### 📁 Patient Medical Records

- Upload PDF, PNG, JPEG, and WEBP files.
- Keep original documents in private MongoDB GridFS storage.
- Browse records through a report-date-oriented medical timeline.
- Search records and filter by category or year.
- View supported original PDF and image previews in the record detail experience.
- Track processing states: `UPLOADED`, `QUEUED`, `PROCESSING`, `NEEDS_REVIEW`, `COMPLETED`, and `FAILED`.
- Retry eligible failed document-processing jobs.
- Keep source files separate from extracted and confirmed data.

### 🔎 OCR & Document Processing

- Extract selectable text from PDFs with PDF.js.
- Render scanned PDF pages with `@napi-rs/canvas` before OCR.
- Run local Tesseract OCR on supported images and rendered PDF pages.
- Apply image preprocessing, including contrast/shadow correction and rotation retries, to help improve OCR input quality.
- Preserve page-level text and page references for later retrieval.
- Use structured extraction schemas to validate report metadata, observations, and prescription details.
- Store medicine fields such as name, strength, dose, frequency, duration, source line, page, prescriber, and review state when they can be grounded in the available text.
- Keep uncertain OCR output visible for review instead of silently treating it as confirmed information.

**OCR limitations:** Tesseract is much more reliable on clear printed text than on handwriting. Low-confidence text and handwriting require careful review. English trained data is included. Bengali (`ben`) OCR can be configured with local Tesseract trained data, but Bengali medical-document OCR accuracy has not been evaluated in this project.

### 🤖 AI Medical-History Assistant

- Ask questions about the patient's currently authorized records.
- Retrieve structured observations and relevant passages from stored documents.
- Return source-document and page references where supporting evidence is available.
- Validate source quotations against the retrieved text before returning cited answers.
- Answer supported medication-name questions directly against current authorized records, so saved patient corrections can be found without relying on a stale AI answer cache.
- Support English and Bangla answer modes.
- Detect the language of each latest patient utterance (including common Banglish) unless the patient explicitly selects a language; match speech playback to the answer language.
- Use echo cancellation, noise suppression, and half-duplex voice activity detection: microphone frames are ignored during transcription and assistant playback, then listening resumes after playback and a 600 ms settling delay.
- Keep a bounded recent conversation in browser memory for follow-up references; retrieve authorized medical evidence again for each answer.
- Offer optional browser-local speech playback. Voice recording/transcription remains disabled unless `GROQ_STT_ENABLED=true`; every recording requires explicit consent.
- Show the Groq retention notice before recording. Groq may retain inference data for up to 30 days for reliability and abuse monitoring unless Zero Data Retention is enabled. ShebaMed does not save raw audio.
- Re-check authorization before returning an answer and keep cached answers patient-specific.
- Apply bounded retrieval and request limits.

The assistant is intended for **historical information retrieval**, not diagnosis, prescribing, dosage changes, treatment decisions, or advice to stop medication. Source-link validation does not prove that an AI answer is clinically correct.

Voice transcription sends the explicitly consented recording to Groq and requires a separate privacy review before enabling the feature. Text-to-speech stays in the browser and only device-local voices are offered; Bengali voice availability depends on the device. Do not enable external transcription for real patient data until privacy, clinical, legal, security, and operational review is complete.

**Retrieval design:** the current implementation uses MongoDB structured queries and text search with bounded fallback retrieval. It is not a vector-embedding or semantic-search database. Synonym coverage, OCR quality, wording differences, and very large histories can affect retrieval completeness.

### 🔐 Patient-Controlled Consent & Record Sharing

- Patients generate a random, single-use sharing code.
- A code is valid for **10 minutes** and is stored as a keyed hash rather than as raw code text.
- A code is consumed when a provider successfully submits a request; submitting it does not itself grant access.
- The patient reviews each pending request and chooses whether to approve or reject it.
- The patient selects the access scope: all records, selected records, or supported record categories.
- The patient chooses a permission duration of **30 or 60 minutes**.
- Protected requests check the provider role, patient relationship, active grant, scope, capability, expiry, and revocation state on the server.
- Patients can revoke an active grant. New protected reads, downloads, and history queries are then denied.

Revocation cannot erase information that a provider has already viewed or downloaded. An already-authorized download in progress may also finish.

### 🩺 Doctor Workspace

- Doctor registration with professional profile information.
- Professional review is required before patient-record access can be requested.
- Submit a patient sharing code and create a pending access request.
- Read only the records included in the patient's approved scope.
- Ask permitted historical questions about the authorized records.
- Add clinical documents when the patient has granted that capability.
- Create outpatient encounter records when the patient has granted that capability.
- Keep clinician-authored encounter information distinct from OCR and AI-extracted material.

The current doctor workflow is focused on authorized record context and outpatient encounter documentation. It is not a complete electronic prescribing, appointment, or telemedicine service.

### 💊 Pharmacy Workspace

- Pharmacy registration with pharmacy name, registration number, address, and profile information.
- Professional review is required before patient-record access can be requested.
- Request patient access through the same patient-controlled, single-use code process.
- Use separate pharmacy access requests and grants.
- Read and query only the records permitted by the patient's pharmacy grant.
- Upload pharmacy documents with pharmacy, staff, source, and timestamp provenance.
- Create pharmacy-assistance encounter records.
- Record medicine-dispensing events in the patient's timeline.
- Keep pharmacy-authored records marked as unreviewed rather than implying clinician verification.

Pharmacy permissions are separate from doctor permissions. A pharmacy grant cannot authorize doctor-only clinical-document or outpatient-encounter capabilities. A dispensing entry records a supply event; it does not prove that the patient consumed the medicine.

### 🔑 Account & Session Security

- Mobile numbers are normalized to E.164 format.
- Passwords are hashed with Argon2id.
- Sessions use random tokens; only keyed token digests are stored in the database.
- Session cookies are HTTP-only and use `SameSite=Lax`; production cookies are Secure.
- Six one-time recovery codes are issued at registration and shown once.
- Mutating requests enforce the configured application Origin.
- Persisted rate limits protect authentication and sensitive API operations.
- Role and patient permissions are enforced on the server, not only hidden in the interface.

**Identity limitation:** mobile-number ownership is currently `UNVERIFIED`. The application does not include OTP, SMS, or email verification.

### 🌐 Language & Interface

- Responsive web interface using a charcoal-and-orange visual system.
- English and Bangla answer modes for the AI medical-history assistant.
- A persisted interface-language preference.
- Hind Siliguri and Manrope fonts are bundled with the project.
- Bangla localization is partial; not every screen and workflow has been translated.

## 👥 User Workspaces

| Workspace | Main capabilities |
|---|---|
| **Patient** | Upload and review records, manage the medical timeline, ask history questions, approve/reject provider requests, and revoke access |
| **Doctor** | Request patient-authorized access, read/query scoped records, add permitted clinical documents, and create permitted outpatient encounters |
| **Pharmacy** | Request patient-authorized access, read/query scoped records, upload pharmacy documents, create assistance encounters, and record dispensing events |

Provider record access remains unavailable until the required professional review and patient consent steps have both been completed.

## 🧾 Data Provenance & Trust Boundaries

ShebaMed deliberately distinguishes different kinds of medical information:

| Information type | Meaning |
|---|---|
| `OCR_EXTRACTED` | Text recognized from the uploaded source document |
| `AI_EXTRACTED` | Structured information proposed by the extraction workflow |
| `PATIENT_CONFIRMED` | Information reviewed or corrected by the patient |
| `CLINICIAN_VERIFIED` | Information carrying a clinician-verification state |
| `CLINICIAN_AUTHORED` | A clinical record authored by a doctor in the application |
| `UNREVIEWED` | A record that has not passed a review/verification step; pharmacy-authored records retain this distinction |

Patient confirmation is **not** the same as clinician verification. An uploaded prescription, extracted medicine, or dispensing record also does not prove that a medicine was taken. The original source remains important for interpreting any extracted value.

## 🏗️ System Architecture

The browser communicates with a Next.js Node.js application. The application handles authentication, access checks, API requests, and authorized data delivery. A separate long-running worker handles document processing and AI extraction.

```mermaid
flowchart LR
    UI[Browser / Next.js UI] --> API[Next.js Node.js API]
    API --> AUTH[Session & capability checks]
    AUTH --> DB[(MongoDB replica set)]
    DB --> GRID[GridFS private originals]
    DB --> JOBS[Persistent processing jobs]
    JOBS --> WORKER[Separate Node.js worker]
    WORKER --> PDF[PDF.js text / page rendering]
    WORKER --> OCR[Tesseract OCR]
    PDF --> TEXT[Page-level extracted text]
    OCR --> TEXT
    TEXT --> GROQ[Groq text model]
    GROQ --> VALIDATE[Zod & source-grounding checks]
    VALIDATE --> DB
    API --> RETRIEVAL[Authorized history retrieval]
    RETRIEVAL --> GROQ
    RETRIEVAL --> API
    UI -->|Consent + enabled flag| STT[Groq Whisper transcription]
    UI -->|Optional local playback| TTS[Browser speech synthesis]
    API --> UI
```

MongoDB transactions are used, so the database must support replica-set transactions. The worker persists job state, claims jobs, reports health, and retries eligible failures. A deployment that starts only the web process will leave uploaded documents waiting for processing.

## ⚙️ Technology Stack

| Layer | Technology | Responsibility |
|---|---|---|
| Web framework | Next.js 16 App Router | Pages, server rendering, and Node.js API routes |
| UI | React 19 | Interactive role-based workspaces |
| Language | TypeScript 5, strict mode | Typed application and API logic |
| Styling | Tailwind CSS 4, custom CSS | Responsive charcoal-and-orange interface |
| Database | MongoDB Node.js driver 6 | Accounts, profiles, records, consent, jobs, and audit metadata |
| Original-file storage | MongoDB GridFS | Private storage and authorized streaming of documents |
| Authentication | Argon2id, random session tokens | Password hashing and server-side sessions |
| PDF processing | PDF.js 6 | PDF text extraction and scanned-page rendering |
| Native canvas | `@napi-rs/canvas` 1.x | Server-side PDF rasterization |
| OCR | Tesseract.js 6 | Local text recognition |
| AI | Groq API | Structured extraction and history-answer generation |
| Validation | Zod 4 | Runtime schema validation and extraction checks |
| Unit/integration tests | Vitest | Application, processing, security, and database tests |
| Browser tests | Playwright | Desktop and mobile user-flow tests |

## 📱 Product Concept Visuals

The repository contains concept illustrations for the product story. These are **illustrations, not captured screenshots of every live application screen**.

### Patient-Controlled Record Sharing

<p align="center">
  <img src="images/img2.png" alt="Concept illustration of a doctor reviewing information with a patient" width="78%" />
</p>

### Medical Record Context

<p align="center">
  <img src="images/record.png" alt="Concept illustration representing a patient history with lab reports, imaging, and clinical notes" width="78%" />
</p>

### Healthcare Interaction

<p align="center">
  <img src="images/register.png" alt="Concept illustration representing a patient and pharmacy interaction" width="78%" />
</p>

## 🧩 Demo Modules & Future Integration

The application includes additional interface explorations. Their current data is typed, synthetic, and held in frontend component state. These screens should not be mistaken for connected production services.

| Module | Current implementation status |
|---|---|
| ShebaMed Pulse / wellness measurement | Non-clinical frontend preview; no actual camera measurement or validated pulse detection |
| Doctor directory and profiles | Demo fixtures; no live provider directory or availability service |
| Appointment booking and appointment lists | Frontend preview; no real booking or scheduling backend |
| Video consultation and consultation summary | Preview only; no live video, chat, or consultation service |
| Patient pharmacy discovery, medicine requests, and order previews | Synthetic frontend preview; no live inventory, payment, ordering, or fulfilment service |
| Pharmacy inventory and stock availability | Synthetic demo data; not connected to pharmacy-owned live stock |

These modules are separate from the implemented API-backed record workflows. In particular, pharmacy assistance encounters and medicine-dispensing records are real application data flows; the pharmacy catalogue, stock, and order screens are previews.

## 🚀 Getting Started

### Prerequisites

- Node.js **22.13+** or **24 LTS**.
- npm.
- MongoDB Atlas or another MongoDB deployment configured as a **replica set**.
- A Groq API key and a JSON-capable text model available to your Groq account for AI extraction and history answers.
- A compatible Windows, macOS, or Linux environment for the native PDF/OCR dependencies.

### 1. Clone the Repository

```bash
git clone <YOUR_REPOSITORY_URL>
cd ShebaMed-main
```

### 2. Install Dependencies

```bash
npm ci
```

### 3. Configure Environment Variables

Copy `.env.example` to `.env.local`.

**Windows PowerShell**

```powershell
Copy-Item .env.example .env.local
```

**macOS / Linux**

```bash
cp .env.example .env.local
```

Generate a strong application secret:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Configure the following values in `.env.local`:

| Variable | Required | Description |
|---|---:|---|
| `MONGODB_URI` | Yes | MongoDB replica-set connection string |
| `MONGODB_DB_NAME` | Yes | Database name; the example uses `shebamed` |
| `AUTH_SECRET` | Yes | Random secret of at least 32 characters for token and code digests |
| `NEXT_PUBLIC_APP_URL` | Yes | Exact application origin, e.g. `http://localhost:3000` |
| `GROQ_API_KEY` | For AI features | Server-side Groq API key |
| `GROQ_TEXT_MODEL` | For AI features | JSON-capable text model available to your Groq account |
| `GROQ_STT_ENABLED` | Optional | Set to `true` only after privacy review to enable consent-based Groq Whisper transcription; default `false` |
| `GROQ_TTS_ENABLED` | Optional | Enable Groq English TTS behind server-side credentials; default `false` |
| `AZURE_SPEECH_ENABLED` | Optional | Enable Azure neural TTS behind server-side credentials; default `false` |
| `AZURE_SPEECH_REGION` / `AZURE_SPEECH_KEY` | Required with Azure TTS | Azure Speech region and server-side subscription key |
| `AZURE_SPEECH_VOICE` | Optional | Verified voice override: Bangla `bn-BD-NabanitaNeural` or `bn-BD-PradeepNeural`; English `en-US-JennyNeural` or `en-US-GuyNeural` |
| `MONGODB_DNS_SERVERS` | Optional | Comma-separated DNS resolver addresses for Atlas SRV lookup issues |
| `MAX_FILE_MB` | Optional | Maximum upload size in MB; default `5` |
| `MAX_PAGES` | Optional | Maximum PDF page count; default `10` |
| `PATIENT_STORAGE_MB` | Optional | Per-patient original-file reservation; default `25` MB |
| `TOTAL_STORAGE_MB` | Optional | Total original-file reservation; default `200` MB |
| `OCR_LANGUAGES` | Optional | Tesseract language codes; default `eng` |
| `OCR_LANG_PATH` | Optional | Local directory containing configured Tesseract trained-data files |
| `WEB_PUSH_VAPID_PUBLIC_KEY` | For push reminders | MedAdhere Web Push public key; see `docs/medadhere.md` |
| `WEB_PUSH_VAPID_PRIVATE_KEY` | For push reminders | MedAdhere Web Push private key; server and worker only |
| `WEB_PUSH_SUBJECT` | For push reminders | `mailto:` or `https:` contact for push services |
| `DEMO_PASSWORD` | For demo seed | Strong password used for synthetic demonstration accounts |

Keep `.env.local` private. Never commit database credentials, application secrets, or AI keys. Do not expose private credentials through variables prefixed with `NEXT_PUBLIC_`.

The example model name in `.env.example` is only a starting point. Confirm that the model is currently available to your Groq account and supports the required JSON response mode. Model availability and account limits can change.

**Optional Bengali OCR:** Bengali OCR can be configured by setting `OCR_LANGUAGES=eng+ben` and pointing `OCR_LANG_PATH` to a local directory containing both English and Bengali Tesseract trained-data files. The required trained data is not downloaded automatically, and Bengali OCR accuracy has not been evaluated in this project.

### 4. Check and Initialize MongoDB

```bash
npm run db:check
npm run db:setup
```

The application uses MongoDB transactions. A standalone local MongoDB process without replica-set configuration is not sufficient. Atlas connection strings use DNS SRV lookups; if your local resolver cannot answer them, configure `MONGODB_DNS_SERVERS` as described in `docs/deployment.md`.

### 5. Start the Application

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

The current `npm run dev` launcher starts the Next.js development server and the processing worker together. The worker must remain active for OCR, AI extraction, retry recovery, and processing-related maintenance. If you intentionally run the web application alone, use:

```bash
npm run dev:web
```

Then start the worker in a second terminal:

```bash
npm run worker
```

Uploaded documents can remain queued if the worker is not running.

### 6. Load Synthetic Demo Data (Optional)

<<<<<<< HEAD
## Guest dashboard preview

Visitors can choose **Explore as Guest** from the homepage or open `/guest` directly, then preview patient, doctor, pharmacy, or admin dashboards. Every guest workspace route is under `/role/guest/` (for example, `/patient/guest/records`) and uses typed, fictional fixtures only. Guest Mode does not create a session, call protected APIs, load database or GridFS data, or display real account details. Protected actions open a sign-in/create-account dialog and do not run; admin previews only link to the private admin sign-in flow.

No SMS, OTP, email verification, paid authentication, vector database or paid queue is required. No FHIR certification, clinical diagnosis engine or official DGHS integration is claimed.
=======
Set `DEMO_PASSWORD` in `.env.local`, then run:
>>>>>>> 140b464335d67199a58f47d8ac570f0d1b1beaac

```bash
npm run seed:demo
```

The seed script creates fictional patient/provider accounts and synthetic medical documents for controlled testing. It refuses to run in production mode and avoids overwriting non-demo accounts. Use a disposable development database and synthetic data only.

## 🧪 Testing & Verification

Run the local quality checks:

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

MongoDB integration tests can use a separate disposable replica-set database through `TEST_MONGODB_URI`:

**Windows PowerShell**

```powershell
$env:TEST_MONGODB_URI="YOUR_TEST_REPLICA_SET_URI"
npm test
```

**macOS / Linux**

```bash
TEST_MONGODB_URI="YOUR_TEST_REPLICA_SET_URI" npm test
```

The integration suite creates and drops a randomly named `shebamed_test_*` database. The configured test database user must have permission to create and drop that test database. Never point integration tests at a database containing important information.

For browser tests:

```bash
npx playwright install chromium
npm run test:e2e
```

Some protected provider workflow tests require a running application, a worker, a disposable application database, and test-only provider/review credentials. Live AI assertions require a working Groq configuration. Tests that do not have their required external environment may be skipped.

**Verification note:** the repository contains dated verification and implementation reports. The later pharmacy implementation report records a successful 89-test Vitest run, successful lint/typecheck/build checks, and passing desktop/mobile pharmacy workflow tests. It also records an outstanding failure in the separate doctor uploaded-file browser workflow in the test runtime. Earlier reports describe different test totals and predate subsequent changes. These are historical results, not a guarantee that every test currently passes in every environment. Re-run the commands above against your own configured setup.

## 🔒 Security, Privacy & Deployment Readiness

Implemented safeguards include:

- Argon2id password hashing.
- Random sessions, recovery codes, and sharing codes with stored keyed digests.
- HTTP-only session cookies and server-side session expiry.
- Role-specific and patient-specific authorization checks.
- Scope, capability, expiry, and revocation checks for provider requests.
- Exact-Origin validation for state-changing requests.
- Persisted rate limiting for sensitive operations.
- Runtime validation of API payloads and extracted structures.
- Private GridFS originals with authorization on each protected file request.
- Non-clinical audit metadata for important actions.

Important limitations remain:

- Mobile-number ownership is unverified; there is no OTP, SMS, or email verification.
- The system has not undergone independent penetration testing, clinical evaluation, or regulatory certification.
- There is no malware scanning for uploaded files.
- Extracted document evidence and medical questions may be sent to Groq from server-side processing. Review provider terms, retention, jurisdiction, consent, and applicable obligations before any real-data use.
- Voice transcription is disabled by default. When enabled, a recording is sent to Groq only after the user opts in for that recording; Groq may retain inference data for up to 30 days for reliability and abuse monitoring unless Zero Data Retention is enabled. Browser speech playback uses device-local voices.
- Bengali OCR quality has not been evaluated; Bangla interface/answer support does not imply validated Bengali document extraction.
- Account deletion/export, formal retention automation, backup/restore, monitoring, and parts of session lifecycle management require further work.
- Upload metadata and GridFS writes are not one atomic operation; crash-safe reconciliation and operational recovery need further hardening.
- Comprehensive hostile-document/decompression defenses and per-job operating-system resource isolation remain production work.
- Revocation prevents future protected requests but cannot remove information already viewed or downloaded.
- There is no FHIR endpoint/export, validator-certified FHIR conformance, DGHS connection, or hospital-system integration in this release.
- No hosted production service is included. The current architecture requires a Node.js environment and a separately supervised long-running worker; static-only hosting is not sufficient.

**Do not use real patient information with this MVP.** Use only the synthetic records supplied in `demo/` or other fictional test data while developing and evaluating the project.

## 🛣️ Future Roadmap

Potential areas for further development include:

- Verified patient/provider identity and stronger account-recovery workflows.
- More complete Bangla localization and evaluated Bengali OCR.
- Stronger document security, malware scanning, resource isolation, and upload recovery.
- Formal account export/deletion, retention, backup/restore, and operational monitoring.
- Improved historical retrieval coverage and systematic evaluation of citation accuracy and unsupported answers.
- FHIR R4 export with terminology mapping and independent conformance validation.
- Real integrations for appointment scheduling, teleconsultation, SMS and email medication reminders, wellness measurements, and pharmacy inventory/order management, each with separate consent and safety review.
- Independent security, privacy, usability, and clinical evaluation before any real-world healthcare deployment.

## 📂 Repository Structure

```text
ShebaMed-main/
├── app/
│   ├── [role]/                  # Role-based workspace routing
│   ├── actions/                 # Server actions, including locale preference
│   └── api/[...path]/           # Node.js API dispatcher
├── components/
│   ├── connect/                 # Appointment and consultation previews
│   ├── medications/             # MedAdhere medication plans, reminders, and adherence
│   ├── pharmacy/                # Pharmacy workflows and preview modules
│   ├── pulse/                   # Wellness/Pulse preview
│   ├── ui/                      # Shared interface components
│   └── workspace.tsx            # Main workspace experience
├── demo/                        # Synthetic reports and fixtures
├── docs/                        # Architecture, security, processing, and test notes
├── images/                      # Project concept illustrations
├── lib/                          # Authentication, access, DB, OCR, AI, and domain logic
├── scripts/                      # Database, worker, and maintenance scripts
├── tests/                        # Unit, integration, and Playwright tests
├── .env.example
├── package.json
└── README.md
```

## 📚 Project Documentation

The `docs/` directory contains deeper implementation notes:

- `docs/problem-statement.md` — problem framing and evaluation hypothesis.
- `docs/proposed-solution.md` — product approach and scope.
- `docs/system-architecture.md` — application, database, worker, OCR, and AI flow.
- `docs/database-design.md` — collections, indexes, provenance, and persistence model.
- `docs/authentication.md` — registration, sessions, recovery, and rate limits.
- `docs/doctor-access.md` — doctor/pharmacy consent and access rules.
- `docs/document-processing.md` — upload validation, PDF extraction, OCR, and processing jobs.
- `docs/ai-rag.md` — retrieval, evidence validation, caching, and AI guardrails.
- `docs/medadhere.md` — medication plans, dose events, reminders, Web Push, and adherence.
- `docs/security-privacy.md` — implemented controls and outstanding privacy work.
- `docs/interoperability.md` — candidate FHIR R4 mappings and current gaps.
- `docs/deployment.md` — local setup, worker requirements, and hosting constraints.
- `docs/testing-results.md` — dated verification report and reproduction guidance.
- `docs/frontend-integration-plan.md` — preview modules and possible future integrations.

## 📌 Conclusion

ShebaMed is a patient-controlled medical memory project designed to make outpatient records easier to organize, review, retrieve, and share with permission. Its foundation combines private original-document storage, local OCR, AI-assisted extraction, source-aware history retrieval, and short-lived provider access grants.

The project deliberately keeps extracted information and verified medical records distinct. Its current scope is a **controlled MVP for synthetic-data evaluation**, not a clinically validated healthcare product. Identity verification, privacy operations, document security, clinical evaluation, and deployment hardening must be completed before real-world use.

---

<div align="center">

**ShebaMed — Your records. Your permission.**

</div>
