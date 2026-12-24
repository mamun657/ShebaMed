# ShebaMed
### Connected Healthcare & Patient-Centered Medical Management

**Your Health. Your Records. Your Doctor. One Connected Platform.**

<div align="center">

![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)
![React](https://img.shields.io/badge/React-19-blue?logo=react)
![TypeScript](https://img.shields.io/badge/TypeScript-5-blue?logo=typescript)
![MongoDB](https://img.shields.io/badge/MongoDB-Database-green?logo=mongodb)
![AI](https://img.shields.io/badge/AI-Groq-orange)
![Telemedicine](https://img.shields.io/badge/Telemedicine-LiveKit-blue)
![Status](https://img.shields.io/badge/Project-Integrated%20MVP-success)

**An integrated digital healthcare platform connecting patients, doctors, pharmacies, medical records, AI assistance, and remote consultations.**

</div>

---

## 1. About ShebaMed

**ShebaMed** is a patient-centered digital healthcare platform designed to make healthcare more accessible, organized, and convenient.

It brings essential healthcare services together in one web application, allowing patients to manage their medical records, consult doctors remotely, receive medication reminders, monitor wellness information, and interact with an AI-powered health assistant.

The platform aims to reduce unnecessary travel, consultation barriers, time, and healthcare-related expenses through connected digital services.

Its central goal is simple:

**To connect patients with healthcare services while keeping their medical information organized, accessible, and under their control.**

## 2. Core Features

### 1. Real-Time Telemedicine

ShebaMed integrates a real-time telemedicine system that enables patients to consult doctors remotely through secure, two-way video and audio communication.

**Key Features**
- Real-time video and audio consultations between doctors and patients.
- Online appointment booking and doctor confirmation.
- Appointment-specific LiveKit video rooms.
- Secure, authorized access for both participants.
- Camera and microphone controls.
- Consultation lifecycle and completion management.
- Doctor-authored digital prescriptions.

**Real-World Demonstration**

The telemedicine functionality was tested through an actual consultation using the deployed ShebaMed website, involving a real patient and a participating physician associated with Chittagong Medical College.

The demonstration verified the doctor–patient connection and two-way real-time video communication directly within the platform.

<img width="1530" height="838" alt="image" src="https://github.com/user-attachments/assets/d952caab-5f92-4354-842f-b039382cfeb8" />

This demonstrates the practical integration of remote medical consultation into ShebaMed's connected healthcare ecosystem.

**Technical Documentation:** [Telemedicine Architecture](docs/telemedicine.md) | [Real-World Pilot Validation](docs/telemedicine-pilot-validation.md)


### 2. AI-Powered Health Assistant (RAG)

- Conversational health assistance in Bangla and English.
- Patient-context-aware responses using authorized medical history.
- Retrieval-Augmented Generation (RAG) architecture.
- Retrieval of relevant medical records and historical observations.
- Source and page references where supporting evidence is available.
- Health-related questions and general wellness information.
- Conversational follow-up support and voice interaction options.
- Safety-oriented responses for recognized emergency phrases.

The assistant uses patient-authorized medical information to provide contextual answers. Its current retrieval implementation uses structured MongoDB queries and application-side lexical matching, rather than vector embeddings.

### 3. ShebaMed Pulse Monitoring

- Camera-based, real-time pulse-rate estimation using smartphone rear cameras.
- Torch-assisted PPG measurement with optional ambient-light fallback.
- Live signal-quality monitoring.
- Finger-placement guidance and measurement feedback.
- Signal filtering, peak detection, and BPM calculation.
- Rejection of unreliable measurements.
- Secure patient-specific measurement history.
- Synthetic algorithm benchmarking.

**Doctor-supervised evaluation:** The project owner reports that a doctor compared the camera-derived BPM estimates with medical pulse-measurement equipment and found the results satisfactory.

### 4. Digital Medical Records

- Upload medical reports, prescriptions, PDFs, and images.
- OCR-based document text extraction.
- AI-assisted structured medical information extraction.
- Medical history timeline.
- Search and filtering of historical records.
- Patient review and correction of extracted information.
- Source-document and page-level traceability.
- Private MongoDB GridFS document storage.

### 5. MedAdhere – Medication Management

<<<<<<< HEAD
- Personalized medication plans.
- Automatic dose scheduling.
- Upcoming, due, overdue, taken, skipped, and snoozed statuses.
- Medication reminders and in-app notification center.
- Web Push notifications on supported devices.
- Medication history and adherence tracking.
- Prescription-based medication plan creation.
- Offline schedule access and synchronization support.
=======
- Ask questions about the patient's currently authorized records.
- Retrieve structured observations and relevant passages from stored documents.
- Return source-document and page references where supporting evidence is available.
- Validate source quotations against the retrieved text before returning cited answers.
- Answer supported medication-name questions directly against current authorized records, so saved patient corrections can be found without relying on a stale AI answer cache.
- Support English and Bangla answer modes.
- Detect the language of each latest patient message, including common Banglish, and match the response language automatically.
- Keep a bounded recent conversation in browser memory for follow-up references; retrieve authorized medical evidence again for each answer.
- Support continuous microphone conversations with explicit transcription consent, transcript review, and mute, pause, restart, and end controls.
- Use Groq Whisper for multilingual transcription, Groq TTS for English playback, and optional Azure Speech for Bengali playback; device voices remain a fallback.
- Re-check authorization before returning an answer and keep cached answers patient-specific.
- Apply bounded retrieval and request limits.
>>>>>>> 4ab7814 (add feature)

### 6. Doctor Workspace

<<<<<<< HEAD
- Doctor registration and professional profiles.
- Manual BMDC verification workflow.
- Appointment management.
- Patient-authorized medical record access.
- Medical history review.
- Outpatient encounter management.
- Clinical document uploads.
- Digital prescription workflows.
- Telemedicine consultation management.

### 7. Pharmacy Workspace
=======
**Retrieval design:** the current implementation uses MongoDB structured queries and text search with bounded fallback retrieval. It is not a vector-embedding or semantic-search database. Synonym coverage, OCR quality, wording differences, and very large histories can affect retrieval completeness.
>>>>>>> 4ab7814 (add feature)

- Pharmacy registration and professional review.
- Patient-authorized record access.
- Pharmacy document management.
- Medication assistance workflows.
- Medicine dispensing records.
- Pharmacy-specific access permissions.

### 8. Patient Privacy & Security

- Role-based authentication and authorization.
- Argon2id password hashing.
- Secure session management.
- Patient-controlled medical record sharing.
- Single-use sharing codes.
- Time-limited access permissions.
- Permission revocation.
- Server-side ownership and capability validation.
- API request validation and rate limiting.

## 3. How ShebaMed Works

The platform connects its major services through a unified workflow:

**Patient Registration → Medical Records → AI-Assisted Health Information → Doctor Consultation → Digital Prescription → Medication Management → Pulse Monitoring**

Patients can manage their records, request consultations, communicate with doctors, and manage their medication plans through their own workspace.

Doctors can manage appointments, conduct consultations, and provide authorized clinical services. Pharmacies can access permitted records and manage their supported medication-related workflows.

Each module maintains its own authorization and data-management rules.

## 4. Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | Next.js 16, React 19 |
| Programming | TypeScript 5 |
| Styling | Tailwind CSS 4, Custom CSS |
| Backend | Next.js Node.js API |
| Database | MongoDB |
| File Storage | MongoDB GridFS |
| Authentication | Argon2id, Secure Sessions |
| AI Integration | Groq API |
| AI Retrieval | RAG, Structured Queries, Source Validation |
| Document Processing | PDF.js, Tesseract OCR |
| Video Consultation | LiveKit |
| Pulse Processing | Camera-based PPG, Digital Signal Processing |
| Notifications | Web Push, Service Workers |
| Validation | Zod |
| Testing | Vitest, Playwright |

## 5. Testing & Benchmarking

ShebaMed includes automated tests, integration tests, browser-based testing, and feature-specific benchmarking.

| Area | Verification |
|---|---|
| AI/RAG | Historical live-Groq smoke test with 6/6 questions receiving source-validated answers |
| OCR | 15 synthetic documents evaluated through the extraction pipeline |
| Pulse | 16 synthetic rate scenarios; 13 accepted, with 0.46 BPM MAE among accepted cases |
| Telemedicine | Seven automated E2E workflow scenarios defined |
| Medication | Scheduling, dose tracking, reminders, and persistence test coverage |
| Security | Authentication, authorization, access scope, expiry, and revocation tests |
| Database | MongoDB integration and schema verification |
| UI | Desktop and mobile Playwright testing |

These results represent different verification methods. Synthetic benchmarks do not establish real-world medical accuracy, and automated tests do not replace clinical validation.

For detailed results and limitations, see [`docs/benchmark-and-validation.md`](docs/benchmark-and-validation.md).

## 6. Project Documentation

<<<<<<< HEAD
The `docs/` directory contains detailed technical documentation covering:
=======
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
    UI -->|Consent-gated recording| STT[Groq Whisper transcription]
    UI -->|Consented English speech| GROQ_TTS[Groq TTS]
    UI -->|Consented Bangla speech| AZURE_TTS[Azure Speech]
    API --> UI
```
>>>>>>> 4ab7814 (add feature)

- System architecture and database design.
- AI assistant and RAG implementation.
- Telemedicine architecture and pilot validation.
- Pulse monitoring and signal processing.
- Medication management and reminders.
- Doctor and pharmacy access management.
- Authentication, security, and privacy.
- Document processing and OCR.
- Platform capabilities and implementation status.
- Benchmarking, testing, and validation.
- Deployment and integration guidelines.

Start with [`docs/README.md`](docs/README.md) for the documentation index.

## 7. Installation & Setup

**Requirements:** Node.js 22.13+ or 24 LTS, npm, MongoDB replica-set deployment, and a Groq API key for AI features.

**Clone the repository:**

```bash
git clone <YOUR_REPOSITORY_URL>
cd ShebaMed-main
```

**Install dependencies:**

```bash
npm ci
```

**Configure environment variables:**

Copy `.env.example` to `.env.local` and configure the required MongoDB connection, database name, application secret, application URL, and Groq credentials.

<<<<<<< HEAD
**Initialize the database:**
=======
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
| `GROQ_STT_ENABLED` | Optional | Set to `true` after privacy review to enable consent-based Groq Whisper transcription; default `false` |
| `GROQ_STT_MODEL` | Optional | Groq Whisper model; defaults to `whisper-large-v3` |
| `GROQ_TTS_ENABLED` | Optional | Enable Groq English TTS behind server-side credentials; default `false` |
| `GROQ_TTS_MODEL` | Optional | Groq English speech model; defaults to `canopylabs/orpheus-v1-english` |
| `AZURE_SPEECH_ENABLED` | Optional | Enable Azure Bengali neural TTS; default `false` |
| `AZURE_SPEECH_REGION` / `AZURE_SPEECH_KEY` | Required with Azure TTS | Azure Speech region and server-side subscription key |
| `AZURE_SPEECH_VOICE` | Optional | Bangla voice override: `bn-BD-NabanitaNeural` or `bn-BD-PradeepNeural` |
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
>>>>>>> 4ab7814 (add feature)

```bash
npm run db:check
npm run db:setup
```

**Start the application and worker:**

```bash
npm run dev
```

Open:

```text
http://localhost:3000
```

The development launcher starts the web application and document-processing worker together.

For additional configuration, see [`docs/deployment.md`](docs/deployment.md).

## 8. Quality Checks

Run the following commands to verify the application in a properly configured development environment:

```bash
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
```

Some integration and external-service tests require a separately configured test database, LiveKit, or Groq credentials.

## 9. Implementation & Validation Status

ShebaMed brings its major healthcare workflows together through integrated application components, APIs, database services, background processing, and external service integrations.

The project includes owner-reported real-world telemedicine testing and doctor-supervised Pulse evaluation, alongside automated software testing and reproducible synthetic benchmarks.

The current evidence does not establish clinical validation, medical-device certification, independent security certification, or measured healthcare cost savings. The platform requires further clinical, privacy, security, and operational evaluation before being used as a production healthcare service.

<<<<<<< HEAD
See the detailed evidence and limitations in the `docs/` directory.
=======
Important limitations remain:

- Mobile-number ownership is unverified; there is no OTP, SMS, or email verification.
- The system has not undergone independent penetration testing, clinical evaluation, or regulatory certification.
- There is no malware scanning for uploaded files.
- Extracted document evidence and medical questions may be sent to Groq from server-side processing. Review provider terms, retention, jurisdiction, consent, and applicable obligations before any real-data use.
- Voice recording is sent to Groq only after explicit transcription consent. Answer text is sent to Groq TTS or Azure Speech only after the separate speech-provider consent; browser-local speech remains available as a fallback.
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
- `docs/pulse-monitoring.md` — camera-based Pulse behavior, quality gates, and limitations.
- `docs/pulse-benchmark-report.md` — synthetic benchmark results and evidence boundaries.
- `docs/pulse-implementation-progress.md` — Pulse implementation details and status.
- `docs/pulse-qa-report.md` — Pulse test and verification results.

## 📌 Conclusion

ShebaMed is a patient-controlled medical memory project designed to make outpatient records easier to organize, review, retrieve, and share with permission. Its foundation combines private original-document storage, local OCR, AI-assisted extraction, source-aware history retrieval, and short-lived provider access grants.

The project deliberately keeps extracted information and verified medical records distinct. Its current scope is a **controlled MVP for synthetic-data evaluation**, not a clinically validated healthcare product. Identity verification, privacy operations, document security, clinical evaluation, and deployment hardening must be completed before real-world use.
>>>>>>> 4ab7814 (add feature)

---

## 10. Project Vision

ShebaMed aims to make healthcare more connected by bringing patients, doctors, pharmacies, medical records, AI assistance, and remote consultation into one accessible digital ecosystem.

By combining patient-controlled medical information, real-time communication, intelligent health assistance, and medication management, the project seeks to simplify healthcare interactions and make essential services more convenient.

**ShebaMed — Your Health, Connected.**

