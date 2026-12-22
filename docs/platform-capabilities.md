# Platform capabilities and verification

ShebaMed is an implemented, integrated software platform. The matrix below
connects each user-facing module to its backend integration and the available
verification evidence. A module being implemented does not mean every
deployment, external service, clinical claim, or device behavior is fully
validated.

The **22 Dec 2026 unit run** used Vitest directly without loading `.env.local` or
setting a test database URI: 363 tests passed across 30 files; 73 tests in 13
files were skipped. Historical build, lint, typecheck, browser, and live
database results are dated 14 Nov 2026 in
[testing results](./testing-results.md). Additional dates and scope appear in
[benchmark and validation](./benchmark-and-validation.md).

| Module | What users do | Integration and backend | Verification evidence | Status and boundary |
|---|---|---|---|---|
| Patient workspace and dashboard | Patients view records, identity, health summaries, and medication schedule; they navigate between records, access, Pulse, and MedAdhere | Role workspace, patient-only APIs, MongoDB medical and health data | Unit tests are included in the 22 Dec Vitest run; Playwright journeys are defined in `tests/e2e/patient-dashboard.spec.ts` and related workspace tests | Implemented and integrated; health entries are patient-reported, not diagnoses |
| Authentication and authorization | Patients, doctors, and pharmacies register/sign in; approved users enter role-specific workspaces | Argon2id hashes, MongoDB sessions and role profiles, session/capability checks, Origin validation, persisted rate limits | `tests/auth.test.ts` and `tests/security.test.ts` passed in the 22 Dec unit run; historical report records 3 live database tests passed on 14 Nov | Implemented; phone ownership is not verified, and doctor verification is manual |
| Medical record upload and processing | Patients upload PDF/image records, see progress, review extracted fields, correct them, and open authorized originals | API validation, private GridFS originals, `medical_documents`, page-level `document_chunks`, `medical_observations`, durable worker jobs; PDF.js/Tesseract and optional Groq extraction | Document and OCR unit tests ran in the 22 Dec suite; historical 14 Nov report records 8 document tests; 13 Dec synthetic OCR benchmark covers 15 files | Implemented; OCR/AI extraction can be wrong and requires review; no malware scanning |
| Patient-controlled doctor/pharmacy access | Patient creates a short-lived sharing code, reviews a request, grants a scope/capability/expiry, and can revoke access | Separate doctor/pharmacy request and grant collections; authorization checked on protected APIs and file reads | Authorization unit tests ran 22 Dec; historical 14 Nov report records grant scope, expiry, revocation, and post-revocation denial against MongoDB | Implemented; downloaded/viewed copies cannot be recalled |
| Appointment scheduling and telemedicine | Patient requests a slot with consent; doctor confirms; both participants join, use camera/mic controls, and complete the consultation | `doctor_availability`, `appointments`, `telemedicine_consents`, consultation session metadata, server-issued LiveKit tokens and room termination | Seven local Playwright flows are defined; prior telemedicine docs record local LiveKit testing with Chromium fake media. Project owner separately confirms a real website doctor–patient demonstration | Implemented; local fake-media E2E is separate from owner-reported pilot; institutional endorsement and production readiness are not claimed |
| Bilingual AI history assistant / RAG | Patient or authorized care user asks about available records and receives Bangla/English responses with source links | `lib/rag.ts` scopes records, ranks structured observations/page chunks, may call Groq server-side, validates exact citation quotes | RAG unit tests ran 22 Dec; dated 14 Nov manual live-Groq smoke test records 6/6 cited questions. MongoDB comparison integration tests are present but skipped in the 22 Dec run | Implemented; lexical/rules-assisted, not vector search; no standardized answer-quality benchmark |
| AI clinical interview | Patient describes symptoms, answers bounded follow-up questions, and may receive a concise summary or emergency direction | Client sends bounded recent turns; server-side interview retrieves authorized context and calls Groq when required; phrase-based emergency rules | Interview/language tests ran in the 22 Dec unit suite; symptom workflow uses tests under `tests/voice-*` and `tests/ai-conversation.test.ts` | Implemented as health-information assistance; not a diagnosis or comprehensive emergency triage |
| Pulse monitoring | Patient uses the rear camera/torch or ambient fallback, follows placement guidance, and views accepted BPM history | Browser-side RGB PPG and quality gates; patient-only API persists accepted BPM/metrics in `pulse_measurements` | Signal/reference unit tests ran 22 Dec; current synthetic benchmark rerun 22 Dec; owner reports separate doctor-supervised comparison with medical equipment | Implemented wellness estimate; owner-reported real-world evaluation has no retained paired numbers and is not clinical validation |
| MedAdhere medication plans | Patient uses Today's Medicines/My Medicines, tracks taken/skipped doses, snoozes eligible events, and reviews history | Patient-scoped medication APIs and MongoDB plans, dose events, preferences, notifications, and idempotency keys | Domain, Web Push, and reminder tests ran in the 22 Dec unit suite; DB integration tests were skipped without a test URI; E2E specs exist under `tests/e2e/medadhere.spec.ts` | Implemented; adherence is self-reported and does not establish consumption |
| Reminder delivery and offline sync | Patient enables device push, receives in-app or Web Push reminders, and queues selected actions offline | Persistent worker, notification outbox/leases/retries, Web Push service worker, encrypted payload, IndexedDB queue | Unit tests cover signing, encryption, retry, subscription, and state handling in the 22 Dec run | Implemented; no retained real-OS display proof, exact alarm, or guaranteed closed-browser/reboot delivery; no email/SMS |
| Doctor workspace and clinical records | Approved doctors manage appointments, use separately granted records, add permitted clinical documents/encounters, and issue prescriptions | Doctor profile/verification, capability-gated record APIs, `medical_encounters`, appointment and versioned prescription collections | Telemedicine/prescription integration and workflow tests exist; historical pharmacy E2E report records encounter and provenance regression coverage | Implemented; only assigned verified doctors can issue telemedicine prescriptions; no blanket access from booking |
| Pharmacy workspace | Approved pharmacy staff request patient permission, view allowed history, add pharmacy-provenance assistance/dispensing entries, and upload records | `pharmacy_profiles`, separate pharmacy grants, provenance-bearing medical documents and timeline entries | `tests/e2e/pharmacy.spec.ts` covers role, grant, provenance, encounters/dispensing, and revocation; [`PHARMACY_IMPLEMENTATION_PROGRESS.md`](../PHARMACY_IMPLEMENTATION_PROGRESS.md) records 2/2 desktop/mobile workflow runs | Implemented; pharmacy entries are not clinician-verified; no medicine ordering, payment, or delivery |
| Profile and settings | User manages role profile and reminder preferences | Patient/doctor/pharmacy profile collections and session-authenticated APIs | Profile/auth unit tests ran in the 22 Dec suite; profile UI tests are defined under `tests/e2e/` | Implemented; phone ownership remains unverified |
| Database and document storage | Users access persistent records and source documents through the application | MongoDB replica set, explicit schema setup, indexes, GridFS `medical_files`, worker heartbeats | Historical 14 Nov report records `db:check`, `db:setup`, and 3 live MongoDB integration tests passing; current schema marker is version 5 | Implemented; production migration, backup, restore, and retention are operator responsibilities |
| Security and privacy controls | Users see only permitted records; doctors/pharmacies operate within granted capabilities | Hashed sessions/tokens, authorization helpers, exact-Origin checks, validation, audit metadata, no-store responses | Auth/security unit tests passed 22 Dec; historical integration tests include scope/revoke checks | Application controls are implemented; no independent penetration test, security certification, or compliance approval |
| Interoperability | Designers can map internal entities to possible exchange resources | Internal provenance and entity structures only | Documentation mapping in [interoperability readiness](./interoperability.md) | Preparatory only; no FHIR endpoint/export or national EHR integration |

## Connected patient-centered workflow

The integrated flow links a reviewed record to a patient-approved doctor
grant, a separately consented appointment, a LiveKit consultation, a
doctor-authored prescription, and (if the patient chooses) a patient-managed
medication plan. AI answers link back to authorized source records. Pharmacy
activity, patient-entered measurements, and camera-derived pulse estimates
retain their own provenance rather than becoming clinician-verified facts.

## Real-world reports and limits

- The project owner confirms an actual website-based two-way doctor–patient
  LiveKit consultation involving a real patient and a physician associated
  with Chittagong Medical College. This is not institutional endorsement; see
  [telemedicine pilot validation](./telemedicine-pilot-validation.md).
- The project owner reports doctor-supervised Pulse comparison with
  medical pulse-measurement equipment and satisfactory results. No paired
  readings, observation count, device model, or numeric accuracy analysis is
  retained; see [Pulse monitoring](./pulse-monitoring.md).
- Software completion and functional testing do not prove clinical
  effectiveness, diagnostic accuracy, regulatory licensing, production
  readiness, or independent security assurance.
