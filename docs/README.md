# ShebaMed documentation

ShebaMed is an integrated digital health platform built around patient-held
medical records and patient-authorized care. This index separates implemented
workflows from experiments, test fixtures, and deployment requirements.

## Start here

- [Platform overview](./shebamed-platform-overview.md) — purpose, users, modules,
  benefits, and evidence boundaries.
- [Platform capabilities](./platform-capabilities.md) — problem-to-solution
  matrix and implementation status.
- [System architecture](./system-architecture.md) — components, data flows,
  and six implementation-aligned diagrams.
- [Benchmark and validation](./benchmark-and-validation.md) — measured results,
  test evidence, and limitations by evidence type.

## Product and engineering

- [Telemedicine](./telemedicine.md) — booking, authorization, LiveKit
  configuration, and deployment constraints.
- [Telemedicine pilot validation](./telemedicine-pilot-validation.md) —
  owner-reported pilot context, evidence inventory, and verification boundaries.
- [AI and RAG](./ai-rag.md) — record retrieval, bilingual responses, grounding,
  and model-processing limits.
- [Pulse monitoring](./pulse-monitoring.md) — camera PPG capture, signal
  processing, rejection criteria, persistence, and validation status.
- [Document processing](./document-processing.md) — uploads, OCR, extraction,
  review states, and worker behavior.
- [MedAdhere](./medadhere.md) — schedules, dose history, reminders, and offline
  behavior.
- [Patient dashboard](./patient-dashboard.md) — patient-reported measurements
  and dashboard data flow.
- [Doctor and pharmacy access](./doctor-access.md) — scoped consent, review,
  revocation, and professional verification.
- [Database design](./database-design.md) — MongoDB collections and ownership
  boundaries.
- [Authentication](./authentication.md) — registration, sessions, recovery, and
  rate limits.
- [Security and privacy](./security-privacy.md) — implemented controls, data
  flows, and known gaps.
- [Interoperability readiness](./interoperability.md) — current limitations and
  candidate FHIR mappings.

## Operations and evaluation

- [Testing results](./testing-results.md) — dated workspace verification
  snapshot; read its date and scope before reusing its results.
- [Deployment](./deployment.md) — database setup, web process, worker, and
  external services.
- [Competition demo](./competition-demo.md) — synthetic-data walkthrough.
- [Problem statement](./problem-statement.md) and
  [proposed solution](./proposed-solution.md) — product motivation and scope.
- [Research gap](./research-gap.md) — evaluation hypothesis, not a proven
  novelty or outcomes claim.
- [Frontend integration plan](./frontend-integration-plan.md) — guest-preview
  boundary and genuinely unimplemented commerce features.

## Evidence conventions

Synthetic fixtures and fake browser media are not patient or device evidence.
Passing unit, integration, or browser tests demonstrate only the behavior those
tests exercise. No clinical validation, regulatory certification, independent
security audit, or production deployment is claimed in this documentation.
