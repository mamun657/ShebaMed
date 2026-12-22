# Platform capabilities

The table describes implemented workflows, not independently validated
healthcare outcomes. “Implemented” means application code and a related user
workflow exist; deployment and verification conditions remain in the final
column.

| Module | Problem addressed | ShebaMed solution | Main technology | Implementation status |
|---|---|---|---|---|
| Medical records | Paper and image-based reports are difficult to organize and retrieve | Private upload, GridFS originals, page text, extracted observations, patient review, timeline, and source-linked access | Next.js, MongoDB/GridFS, PDF.js, Tesseract, optional Groq extraction | Implemented; OCR/extraction may be imperfect; patient review is required |
| Patient-controlled access | A patient may need to share selected records without giving broad permanent access | Single-use sharing codes, patient-approved scopes/capabilities, expiry, server-side checks, and revocation | MongoDB grants, session authentication, authorization helpers | Implemented; a previously downloaded copy cannot be recalled |
| Telemedicine | Remote access to a doctor may avoid an unnecessary trip when appropriate | Availability, appointment request/confirmation, consent, short-lived room token, two-way call, lifecycle and completion | Next.js APIs, MongoDB, LiveKit, WebRTC | Implemented and locally E2E-tested with fake capture; not production-ready or physically validated |
| AI record assistant | Finding a known historical result across reports takes time | Authorized MongoDB observations/text retrieval, bounded evidence, English/Bangla answers, exact-quote citation validation | MongoDB text index and deterministic scoring, Groq JSON response | Implemented; no vector search or standardized answer-quality benchmark |
| Conversational health interview | Patients may need help organizing symptom details before discussing them with a clinician | Bilingual, bounded symptom interview, follow-up context, authorized history references, emergency phrase response | React assistant, server-side interview pipeline, Groq, rule-based checks | Implemented with safety limits; not diagnosis or comprehensive triage |
| Pulse monitoring | Patients may want a convenient wellness estimate without a separate sensor | Rear-camera RGB PPG estimate, quality checks, rejected-capture guidance, and patient-scoped history | Browser camera APIs, TypeScript signal processing, MongoDB | Implemented; synthetic algorithm benchmark only; not clinical or device validated |
| MedAdhere | Medication schedules and self-reported dose history can be hard to track | Plans, daily schedule, dose states, history, snooze, in-app reminders, optional Web Push | MongoDB, persistent worker, Web Push service worker, IndexedDB | Implemented; background delivery depends on worker/browser/OS; no exact-alarm guarantee |
| Patient dashboard | Personal wellness entries and near-term tasks are spread across the workspace | Self-reported health measurements, BMI/weight summaries, MedAdhere summary, and record navigation | React, patient-only APIs, MongoDB | Implemented; measurements are self-reported and not interpreted as diagnoses |
| Doctor workspace | Doctors need a bounded place to review assigned visits and contribute records | Verified doctor appointment management, authorized records, outpatient encounters, and issued digital prescriptions | Role-based workspace, MongoDB APIs, LiveKit | Implemented; professional verification is manual and organizational endorsement is not implied |
| Pharmacy workspace | Pharmacy assistance should be distinct from clinician authority | Approved pharmacy accounts, patient-granted access, provenance-marked records, assistance and dispensing entries | Pharmacy profiles and grants, MongoDB | Implemented; no inventory-backed ordering, payments, or delivery |
| Interoperability | Future exchange may need standard resource structures | Internal provenance and entity structures identify candidate FHIR mappings | MongoDB domain model | Preparatory only; no FHIR endpoint/export, conformance test, or national exchange |
| Guest preview | A visitor may want to inspect the interface before registration | Fictional, client-side demo data separated from authenticated records | React fixtures | Implemented as a preview only; not connected to real patient data |

## Why the combination matters

The platform's intended value comes from connecting the workflows: a reviewed
record can be found through the patient timeline, selectively shared with an
authorized doctor, referenced during a consented consultation, and used as a
source when the patient asks about history. A doctor-issued prescription can
then be reviewed for a medication plan, while adherence remains a patient
self-report. Pharmacy entries and camera-derived pulse estimates retain their
own provenance and are not silently promoted to clinician-verified facts.

This integration is a software capability, not evidence that the system reduces
costs, improves clinical outcomes, or is ready for unsupervised patient care.
