# Three-minute synthetic demo

This is a presentation outline, not a test result or production readiness
claim. Use only synthetic accounts and records; do not display recovery codes
or patient information. For evidence and test scope, see
[benchmark and validation](./benchmark-and-validation.md).

0:00–0:20 — Explain fragmented outpatient records without invented statistics. Show the black–orange landing page.

0:20–0:40 — Register using mobile/password; show the permanent ShebaMed ID. Save recovery codes privately; never display them in the recording.

0:40–1:10 — Upload demo/synthetic-hba1c.pdf. Keep the worker running. Show GridFS-backed original download, NEEDS_REVIEW and patient confirmation. Show historical report date on the timeline.

1:10–1:35 — Ask “Have I done an HbA1c test before?” Show a genuine Groq answer, original filename, page and source quotation. Never substitute hardcoded output if unavailable.

1:35–2:10 — Use a separate browser profile for a reviewed doctor. Patient creates a code, doctor requests, patient approves selected reports for 30 minutes with read/query permissions. Demonstrate that an encounter write fails without permission.

2:10–2:35 — Approve a new grant with separate encounter permission. Doctor adds a synthetic outpatient encounter; patient sees it in the timeline.

2:35–3:00 — Revoke access and demonstrate a denied new file request. State the unverified-phone, synthetic-data, AI and clinical-validation limits.

Before recording, verify the current build, worker status, and any network
services in an isolated environment. The final sentence in the original demo
outline referred to a prior delivery-time run and is not a current test status;
see the dated [testing results](./testing-results.md) and
[benchmark and validation](./benchmark-and-validation.md).
