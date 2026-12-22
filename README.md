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

- Personalized medication plans.
- Automatic dose scheduling.
- Upcoming, due, overdue, taken, skipped, and snoozed statuses.
- Medication reminders and in-app notification center.
- Web Push notifications on supported devices.
- Medication history and adherence tracking.
- Prescription-based medication plan creation.
- Offline schedule access and synchronization support.

### 6. Doctor Workspace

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

The `docs/` directory contains detailed technical documentation covering:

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

**Initialize the database:**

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

See the detailed evidence and limitations in the `docs/` directory.

---

## 10. Project Vision

ShebaMed aims to make healthcare more connected by bringing patients, doctors, pharmacies, medical records, AI assistance, and remote consultation into one accessible digital ecosystem.

By combining patient-controlled medical information, real-time communication, intelligent health assistance, and medication management, the project seeks to simplify healthcare interactions and make essential services more convenient.

**ShebaMed — Your Health, Connected.**

