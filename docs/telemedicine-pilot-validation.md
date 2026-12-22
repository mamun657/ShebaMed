# Telemedicine pilot validation

## Purpose and evidence boundary

This report documents the project owner's confirmation of a real
doctor–patient interaction through the ShebaMed website, separately from
automated local tests. It avoids participant identifiers and does not imply
that an institution endorsed, hosted, or operated ShebaMed.

The project owner confirms that a real physician associated with Chittagong
Medical College and a real patient used the actual ShebaMed website to exercise
the appointment and consultation workflow and demonstrate two-way real-time
video and audio communication. This is an owner-reported real-world pilot, not
an independently verified study. The physician's reported association is not
evidence of official Chittagong Medical College participation or endorsement.
No participant names, patient identifiers, or medical details are included
here.

## Owner-reported pilot account

| Element | What can be stated | Evidence available in this repository |
|---|---|---|
| Participants | One real physician associated with Chittagong Medical College and one real patient, as confirmed by the project owner | Owner statement only; identities intentionally omitted |
| Application | The interaction took place through the actual ShebaMed website | No deployment ID, timestamped server log, or environment metadata is retained to independently identify the runtime |
| Appointment flow | Patient booking, doctor confirmation, authorized joining, and consultation workflow were exercised | Owner report; no pilot-specific appointment event export is retained |
| Audio/video | The patient and physician connected through a LiveKit room, demonstrated two-way real-time video, and communicated through the website | Owner report; no pilot-specific media logs, recording, or independent observation is present |
| Duration | Not supplied | No duration is claimed |
| Camera/microphone controls | Product controls are implemented and covered by the local E2E workflow | No pilot-specific control log is retained |
| Completion | The appointment and consultation workflow was exercised through completion, as reported by the owner | No pilot-specific lifecycle record or event export is retained |
| Consent | The product requires versioned patient telemedicine consent before booking/token issuance | No pilot-specific consent artifact is included in the repository |
| Recording | The product is designed not to record consultations; no egress/recording service is configured | Repository configuration and product design; not an independent audit of any external setup |

The reported workflow is:

**Patient booking → doctor confirmation → authorized joining → appointment's
LiveKit room → real-time two-way audio/video → consultation completion.**

No call duration, travel avoided, cost difference, measured call quality,
participant satisfaction, or clinical outcome has been supplied. None should
be inferred. This is not a clinical trial, clinical usability study, or safety
assessment.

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
| Website deployment used for pilot | Owner confirms use of the actual ShebaMed website | A real website interaction is reported by the project owner | The repository has no deploy ID/configuration/logs establishing whether that runtime was the production deployment or its availability/security/residency |
| Real-world pilot | Owner-reported physician/patient interaction summarized above | The project owner confirms the actual website, appointment flow, LiveKit room, two-way audio/video, and consultation completion were demonstrated | Independent verification, pilot consent artifact, exact duration, physical device/network details, clinical appropriateness, or outcomes |

The repository currently has no identifiable pilot screenshots. The Playwright
suite writes screenshots under `test-results/telemedicine/` when it runs, but
the checked workspace contains no such captures; generated E2E images would
also show test participants, not the real-world pilot. No screenshot is
reproduced in this report.

## Privacy, consent, and limits

- Do not add a participant name, phone number, patient ID, medical history, or
  screenshot without explicit permission and a privacy review.
- Any additional pilot evidence should use documented consent, remove
  identifying details, and record the evidence's source and date.
- Institutional association must not be presented as institutional approval.
- The application has not been licensed or clinically validated; see the
  compliance checklist in [telemedicine.md](./telemedicine.md).
- A completed video connection is not proof that remote care was clinically
  appropriate or that the patient benefited.

## Evidence required for independent corroboration

With participant consent and appropriate review, a later report could add a
de-identified protocol, verified appointment lifecycle timestamps, duration,
device/network context, separate patient and clinician feedback, and
redacted screenshots. None should be backfilled from memory or inferred from
automated test output.
