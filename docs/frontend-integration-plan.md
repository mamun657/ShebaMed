# Frontend demo modules: future integration plan

All current module data is typed, synthetic, and held in component state. The
following contracts are planning notes only; no endpoint, collection, or
external service is implemented by the demo UI.

## MedAdhere

- Future API: medication plans, patient-confirmed dose events, prescription
  review, reminder preferences, and adherence summaries.
- Candidate collections: `medicationPlans`, `doseEvents`, and references to
  existing patient-authorized prescription records.
- External services: a scheduled reminder worker and opt-in email delivery.
  Web Push would require a separately reviewed consent and service-worker
  design; dose confirmations remain patient-reported unless a clinician
  verification workflow is added.

## ShebaMed Pulse

- Future API: separately consented wellness measurements and user-controlled
  history export, with provenance and device metadata.
- Candidate collection: `wellnessMeasurements`, isolated from clinical
  diagnoses and clearly marked as non-diagnostic.
- External services: compatible device/browser support and a clinically
  validated PPG implementation. Camera/torch access, privacy review, clinical
  validation, and safety escalation rules are prerequisites; the demo makes no
  device requests.

## Connect appointments and consultations

- Future API: searchable clinician profiles, slot availability, appointment
  requests/status transitions, consented history summaries, and consultation
  notes.
- Candidate collections: `doctorAvailability`, `appointments`, and
  `consultationSummaries`, with audit events and existing role/consent checks.
- External services: a video provider such as LiveKit or a reviewed WebRTC
  service, plus separately authorized notification delivery. No video, chat,
  appointment, or clinical write is sent by this preview.

## Patient pharmacy discovery and orders

- Future API: pharmacy directory, pharmacy profile, prescription-backed order
  requests, availability checks, and patient-visible order status.
- Candidate collections: `pharmacyProfiles`, `medicineCatalog`,
  `pharmacyInventory`, and `medicineOrders`, with explicit consent and audit
  history.
- External services: verified pharmacy catalogues and live inventory feeds.
  Payment, purchasing, and medicine dispensing require separate product,
  regulatory, and security review.

## Pharmacy workspace

- Future API: scoped prescription requests, order status transitions,
  patient-pharmacy messages, synthetic inventory replaced by pharmacy-owned
  stock, and dispensing history.
- Candidate collections: `pharmacyOrders`, `pharmacyMessages`, and
  `pharmacyInventory`, protected by the existing pharmacy access grants.
- External services: verified fulfilment, secure communication, and any
  regulatory reporting or dispensing integration. The real Medicine
  Dispensing Records workflow remains separate from this demo.

## Doctor workspace

- Future API: clinician availability, appointment management, consultation
  notes, and a separately authorized prescription workflow.
- Candidate collections: `doctorAvailability`, `appointments`,
  `consultationSummaries`, and clinician-authored prescription records with
  audit history.
- External services: real-time video, notifications, and any e-prescribing
  network. No clinical note or prescription is issued by the current preview.
