# ShebaMed documentation

ShebaMed is an integrated digital health platform built around patient-held
medical records and patient-authorized care. This index presents the implemented, integrated application and keeps
automated-test evidence, synthetic benchmarks, and project-owner-reported
real-world demonstrations in distinct categories.

## Start here

- [Platform overview](./shebamed-platform-overview.md) — purpose, users, modules,
  benefits, and evidence boundaries.
- [Platform capabilities](./platform-capabilities.md) — problem-to-solution
  matrix and implementation status.
- [System architecture](./system-architecture.md) — components, data flows,
  and implementation-aligned platform diagrams.
- [Benchmark and validation](./benchmark-and-validation.md) — measured results,
  test evidence, and limitations by evidence type.

## Product and engineering

- [Telemedicine](./telemedicine.md) — booking, authorization, LiveKit
  configuration, and deployment constraints.
- [Telemedicine pilot validation](./telemedicine-pilot-validation.md) —
  project-owner-confirmed real website pilot, workflow, and evidence boundaries.
- [AI and RAG](./ai-rag.md) — record retrieval, bilingual responses, grounding,
  and model-processing limits.
- [Graph RAG and MCP](./graph-rag-mcp.md) — five Graph RAG/MCP workflow
  diagrams, implemented versus reserved graph schema, retrieval bounds, all
  eight authenticated tools, the Groq adapter, benchmark evidence, and limits.
- [Pulse monitoring](./pulse-monitoring.md) — camera PPG capture, signal
  processing, rejection criteria, doctor-supervised owner-reported evaluation,
  and synthetic benchmark boundaries.
- [Pulse benchmark report](./pulse-benchmark-report.md),
  [implementation progress](./pulse-implementation-progress.md), and
  [QA report](./pulse-qa-report.md) — benchmark output, implementation notes,
  and verification evidence.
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
tests exercise. The project-owner-reported website pilot is not, by itself,
evidence of production readiness. No clinical validation, regulatory
certification, or independent security audit is claimed in this documentation.
