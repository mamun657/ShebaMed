# ShebaMed platform overview

**Your Health, Connected.**

ShebaMed is an integrated digital healthcare platform with implemented modules,
connected workflows, extensive software verification, and real-world pilot
testing reported by the project owner. It brings patient-held medical records,
patient-authorized doctor access, telemedicine, bilingual AI-assisted record
retrieval, medication management, and camera-based pulse estimation into one
web application.

## Vision and context

Patients in Bangladesh may need to present paper reports or image files across
separate clinics and consultations. Those records can be difficult to organize
and retrieve later. ShebaMed addresses this continuity problem with a private
record workspace and explicit, time-limited permissions for sharing selected
information. It also provides online booking and video consultation workflows
where an appropriate, verified clinician and working telemedicine service are
available.

The platform is designed for:

- **Patients**, who own and organize their account's records, review extracted
  information, control access, manage medication schedules, and use self-service
  health tools.
- **Doctors**, whose professional accounts require administrator review and
  manual BMDC verification for telemedicine and related clinician workflows.
- **Pharmacies**, whose approved staff accounts can access only information a
  patient explicitly shares for pharmacy capabilities.
- **Administrators**, who review professional accounts and operate platform
  controls.

The intended benefits include fewer avoidable trips when remote care is
clinically appropriate, easier access to consultations, and less time spent
searching for old reports. These are product goals, not measured savings or
proven clinical outcomes. Telemedicine is not a substitute for emergency or
in-person care when that is needed.

## Platform modules

### 1. Digital medical records

Patients can upload PDF, PNG, JPEG, and WEBP records. The application stores
private originals in MongoDB GridFS, extracts selectable PDF text or runs OCR
for images/scanned pages, and can request structured extraction from a
server-side language model. Processing is asynchronous; patients can review
the result and correct extracted fields. A patient confirmation is not the
same as clinician verification.

Page-level text chunks and extracted observations support a dated history
timeline and source-linked answers. Original downloads are authorized on each
request. Patients may grant a doctor or pharmacy specific records, scopes,
capabilities, and an expiry; they can revoke a grant. A booking by itself does
not grant record access. See [document processing](./document-processing.md),
[doctor and pharmacy access](./doctor-access.md), and
[security and privacy](./security-privacy.md).

### 2. Real-time telemedicine

Patients can find eligible doctors, select available appointment slots, enter a
short reason, accept versioned telemedicine consent, and submit an appointment
request. Doctors can manage availability and confirm or reject requests. The
application issues short-lived, appointment-bound LiveKit tokens only after
server-side checks for patient/doctor identity, doctor approval and manual
BMDC verification, appointment status and join window, and patient consent.

LiveKit carries real-time WebRTC audio/video; ShebaMed coordinates booking,
authorization, token issuance, appointment state, room termination, and
consultation events. The call UI provides local camera and microphone controls.
Consultations are not recorded by the current deployment design. Prescriptions
are a separate doctor-authored workflow with explicit issuance attestation.

The appointment, authorization, and LiveKit consultation workflows are
implemented. Production availability and readiness depend on a deployed and
correctly configured LiveKit service, HTTPS/TURN reachability, jurisdictional
review, and outstanding compliance work. The repository has a two-browser
local LiveKit test using Chromium fake capture; that is not physical-device or
production evidence. The
[telemedicine pilot report](./telemedicine-pilot-validation.md) distinguishes
the owner-reported patient/physician pilot context from automated tests and
retained evidence.

### 3. Bilingual AI health assistance and record retrieval

The patient-facing assistant supports English and Bangla responses. Its
record-history mode retrieves only documents the caller is allowed to query,
prioritizes confirmed clinical records, and can use observations and page-level
text to answer history questions. Some questions (including supported test
lookups and comparisons) are handled deterministically; other supported
history questions may be sent to Groq from server code with a bounded evidence
payload.

The response pipeline requires citations to identify supplied document/page
evidence and validates the quoted text before returning sources. The assistant
is not a doctor, diagnostic system, prescriber, or autonomous clinical
decision-maker. Citations show that a source quote exists; they do not prove
that a clinical interpretation is correct. The project uses application-side lexical matching over permitted MongoDB
records rather than a vector database or semantic embedding index. It has no
dedicated clinical knowledge-base benchmark or validated
nutrition engine; general dietary suggestions should not be treated as
clinically reviewed recommendations.

The separate conversational interview can gather patient-reported symptoms,
resolve follow-ups from bounded conversation context, reference authorized
records where relevant, and direct recognized emergency phrases to emergency
care guidance. Phrase detection is not comprehensive emergency triage. See
[AI and RAG](./ai-rag.md).

The assistant's conversational context is short-lived page state, limited to
recent turns that the client sends with a request; it is not a persistent
server-side longitudinal clinical memory. An `ai_conversations` collection is
initialized in the database but is not used for persistent conversation
history.

### 4. Camera-based pulse estimate

ShebaMed Pulse uses a browser-accessible rear camera to collect RGB frame
averages from a small region of the image. A controllable rear-camera torch is
preferred; an ambient-light path has stricter quality thresholds. The client
filters and analyzes the signal, rejects low-quality captures, and stores an
accepted BPM estimate in a patient-scoped history. The feature is a technical
wellness estimate, not a diagnosis, medical-device reading, or validated
measurement.

The repeatable benchmark uses generated signals. Its measured error describes
the algorithm on those synthetic inputs only; no paired reference-device
dataset or numerical results from physical-device testing are retained. The
project owner separately reports doctor-supervised comparison against medical
pulse-measurement equipment with satisfactory results; this has no independent
numeric documentation and is not clinical validation. Details and current
metrics are in
[benchmark and validation](./benchmark-and-validation.md) and the root
[Pulse benchmark report](../PULSE_BENCHMARK_REPORT.md). The full signal path
and acceptance thresholds are in [Pulse monitoring](./pulse-monitoring.md).

### 5. MedAdhere medication management

Authenticated patients can use **Today's Medicines** and **My Medicines** to
view schedules and plans, record dose status, snooze eligible reminders, and
review adherence history. Dose entries are self-reports and do not verify
consumption or recommend a dose. A background worker creates in-app reminders
and can request Web Push delivery. Offline schedule viewing and queued updates
use browser storage and synchronize when connectivity returns.

Web Push acceptance by a push service does not prove that a device displayed a
notification. Exact alarms, closed-browser delivery, reboot recovery, and
physical Android/iOS delivery are not guaranteed. Email and SMS reminders are
not implemented. See [MedAdhere](./medadhere.md).

## Connected workflows

The modules share patient identity, access policy, record provenance, and
audit-aware server APIs rather than operating as unrelated demos:

1. A patient uploads a record; a durable worker extracts page text and
   candidate data; the patient reviews it.
2. The patient can authorize a verified doctor to read/query selected records
   for a limited time. Appointment booking alone does not grant this access.
3. During a separately consented consultation, audio/video flows through
   LiveKit while appointment state and room access remain controlled by the
   application.
4. An issued digital prescription can be reviewed and, when eligible, used to
   prefill a patient-managed medication plan. Prescription, dispensing, and
   patient-reported use remain distinct facts.
5. The assistant can retrieve authorized history and link answers back to
   source records; Pulse measurements and other self-reported health logs are
   stored separately and are not represented as clinical diagnoses.

## Other implemented areas

- **Patient dashboard:** identity card, self-reported health logs, weight/BMI
  summaries, daily schedule summary, and record navigation. See
  [patient dashboard](./patient-dashboard.md).
- **Doctor workspace:** appointment and consultation workflows, scoped patient
  record access, encounters, and digital prescription lifecycle.
- **Pharmacy workspace:** approved pharmacy identity, patient-authorized record
  access, pharmacy assistance and dispensing timeline entries, and upload
  provenance. Pharmacy records remain unverified as clinical evidence; there is
  no medicine purchasing, delivery, or payment workflow.
- **Outpatient encounters:** structured records and timeline entries linked to
  patient and author.
- **User profile and settings:** role-specific profile information, account
  settings, and device-specific reminder preferences.
- **Interoperability groundwork:** internal fields can map to candidate FHIR
  R4 resources, but no FHIR export, conformance validation, or DGHS connection
  is implemented. See [interoperability readiness](./interoperability.md).

## Implementation Completion and Real-World Verification

> ShebaMed has been developed as an integrated digital healthcare platform,
> bringing together patient medical records, doctor–patient telemedicine,
> bilingual AI-powered health assistance, camera-based pulse monitoring,
> medication adherence and connected healthcare workflows.
>
> The implemented core modules have undergone software-level testing and
> integration verification. The telemedicine functionality has also been
> demonstrated through a real doctor–patient video consultation reported by
> the project owner. Additionally, the Pulse Monitoring feature has undergone
> doctor-supervised evaluation against medical pulse-measurement equipment, as
> reported by the project owner.
>
> The project demonstrates the integration of modern web technologies,
> healthcare workflows, AI-assisted information retrieval and real-time
> communication into a unified patient-centered platform.

### Completion and verification record

- **Core implementation:** patient and doctor workspaces, authentication and
  authorization, record upload/OCR/review, patient-controlled access,
  appointment scheduling, LiveKit telemedicine, bilingual AI assistance and
  history retrieval, symptom interview, Pulse, MedAdhere, pharmacy workflows,
  outpatient encounters, patient dashboard, MongoDB/GridFS storage, and
  security controls are implemented in the application.
- **Connected workflows:** records, doctor grants, appointments, consultation
  state, prescriptions, medication plans, reminder jobs, and patient
  measurements are linked through server APIs and database services. Booking
  does not implicitly grant access to medical records.
- **Automated verification:** the 22 Dec 2026 Vitest run passed 363 tests in
  30 files; 73 tests in 13 files were skipped because no test database URI was
  supplied. Historical typecheck, lint, production build, and desktop/mobile
  E2E results are dated 14 Nov 2026 in
  [testing results](./testing-results.md). Local telemedicine E2E uses
  Chromium fake capture and is distinct from the real-world pilot.
- **Real-world telemedicine pilot:** the project owner confirms that a real
  patient and a physician associated with Chittagong Medical College used the
  actual ShebaMed website to exercise appointment booking, doctor
  confirmation, authorized joining, a LiveKit room, two-way real-time audio
  and video, and consultation completion. This does not imply official
  institutional endorsement.
- **Doctor-supervised Pulse evaluation:** the project owner reports that a
  doctor compared camera-estimated BPM with medical pulse-measurement
  equipment and found the results satisfactory. No paired values or numerical
  accuracy analysis are retained; the synthetic benchmark remains a separate
  result.
- **Remaining evidence and regulatory boundaries:** no independently
  documented clinical validation, medical-device certification, patient
  outcomes, pulse accuracy metrics from paired real-world measurements,
  independent security audit, or regulatory licence is claimed. Production
  deployment configuration and compliance must be assessed separately from
  software completion. See [benchmark and validation](./benchmark-and-validation.md),
  [telemedicine](./telemedicine.md), and
  [security and privacy](./security-privacy.md).
