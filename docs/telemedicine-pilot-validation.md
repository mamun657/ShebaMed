# Telemedicine pilot validation

## Purpose and evidence boundary

This report separates the project-owner's account of a real patient–physician
pilot from the repository's automated local tests. It documents what is known
without publishing patient identifiers or implying that an institution
endorsed, hosted, or operated ShebaMed.

The project owner reports that a participating physician associated with
Chittagong Medical College and a real patient took part in a ShebaMed video
consultation. This is an owner-reported statement; the repository contains no
signed pilot protocol, participant log, timestamped call record, consent
artifact, independent witness report, or production deployment record with
which to verify the event. The physician's reported association is not evidence
of official Chittagong Medical College participation or endorsement. No
participant names, patient identifiers, or medical details are included here.

## Owner-reported pilot account

| Element | What can be stated | Evidence available in this repository |
|---|---|---|
| Participants | One participating physician associated with Chittagong Medical College and one real patient, as reported by the project owner | Owner statement only; identities intentionally omitted |
| Appointment flow | The project describes booking followed by doctor confirmation and joining a video consultation | The application flow exists; no pilot-specific appointment event export is retained |
| Audio/video | A real two-way consultation is reported | No pilot-specific media logs, recording, or independent observation is present |
| Duration | Not supplied | No duration is claimed |
| Camera/microphone controls | Present in the product and exercised in local automated tests | No pilot-specific control log is retained |
| Completion | The platform supports explicit completion and room termination | No pilot-specific lifecycle record is retained |
| Consent | The product requires versioned patient telemedicine consent before booking/token issuance | No pilot consent artifact is included in the repository |
| Recording | The product is designed not to record consultations; no egress/recording service is configured | Repository configuration and product design; not an independent audit of any external setup |

This is not a clinical trial, clinical usability study, safety assessment, or
evidence of patient outcome. The project has not supplied measured consultation
duration, travel avoided, cost difference, call quality, user satisfaction, or
clinical result for this pilot. Those values must not be inferred.

## Product workflow (verified in implementation)

1. A patient views approved, manually BMDC-verified doctors and available
   appointment slots.
2. The patient submits an appointment request, reason, and versioned
   telemedicine consent.
3. The assigned doctor confirms or rejects the request.
4. At join time, the server verifies appointment ownership, status, join
   window, doctor approval/verification, and consent before issuing a
   60-second LiveKit token.
5. Patient and doctor join the appointment-specific LiveKit room. The
   application provides local camera and microphone controls.
6. Completing, cancelling, or rejecting the appointment triggers room
   termination; failed termination is queued for worker retry.
7. Any digital prescription is a separate doctor-authored action with explicit
   attestation and versioned status.

Booking does not grant record access. A separate Doctor Access grant is
required to read or query patient records. The complete implementation and
operational prerequisites are documented in [telemedicine.md](./telemedicine.md).

## Separate verification categories

| Category | Evidence | What it demonstrates | What it does not demonstrate |
|---|---|---|---|
| Automated E2E | `tests/e2e-telemedicine/telemedicine.spec.ts` defines seven flows: booking/confirmation, duplicate-tab handling, server disconnect/rejoin, live media/controls/network recovery, authorization, oversized webhook rejection, and prescription lifecycle | Application behavior against an isolated database and a LiveKit service when the test harness is run | A real patient call, physical-device behavior, production reliability, or clinical benefit |
| Local LiveKit test | `scripts/telemedicine-e2e.mjs` starts an isolated `shebamed_e2e_*` database and a separate app server; Chromium uses generated fake audio/video devices against local LiveKit | Real local LiveKit signalling/media paths and application workflow, with synthetic participants | Physical cameras/microphones, different networks, production TURN, or actual patient experience |
| Demo recording scripts | `scripts/demo/` explicitly label patient voice/camera simulation in the composed demo | A reproducible product walkthrough when the recording is generated | The owner-reported pilot or evidence from a real patient's device |
| Production deployment | No production telemedicine deployment evidence is present in the repository | Nothing beyond documented deployment instructions | Production availability, security, data residency, or service-level reliability |
| Real-world pilot | Owner-reported physician/patient participation summarized above | That the project owner reports a pilot took place | Independently verified identity, consent, duration, call quality, clinical appropriateness, or outcomes |

The repository currently has no identifiable pilot screenshots. The Playwright
suite writes screenshots under `test-results/telemedicine/` when it runs, but
the checked workspace contains no such captures; generated E2E images would
also show test participants, not the real-world pilot. No screenshot is
reproduced in this report.

## Privacy, consent, and limits

- Do not add a participant name, phone number, patient ID, medical history, or
  screenshot without explicit permission and a privacy review.
- Any future pilot evidence should use documented consent, remove identifying
  details, and record the evidence's source and date.
- Institutional association must not be presented as institutional approval.
- The application has not been licensed or clinically validated; see the
  compliance checklist in [telemedicine.md](./telemedicine.md).
- A completed video connection is not proof that remote care was clinically
  appropriate or that the patient benefited.

## Evidence required for a stronger report

With participant consent and appropriate review, a future revision could add a
de-identified protocol, verified appointment lifecycle timestamps, duration,
device/network context, separate patient and clinician feedback, and
redacted screenshots. None should be backfilled from memory or inferred from
automated test output.
