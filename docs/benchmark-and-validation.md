# Benchmark and validation

This report distinguishes deterministic synthetic benchmarks, automated
software tests, live-service smoke tests, and owner-reported real-world context.
Results are not interchangeable. In particular, synthetic signal accuracy is
not physical-device accuracy, and test execution is not clinical validation.

## Evidence summary

| Feature | Evaluation method | Actual result | Evidence | Limitations |
|---|---|---|---|---|
| AI/RAG answer behavior | Historical manual live-Groq smoke test on six questions | The dated workspace report records 6/6 questions answered with validated source citations; an unknown test was correctly reported as unsupported | [Testing results](./testing-results.md), 14 Nov 2026; `tests/rag-comparison.integration.test.ts` | The manual run is not a repeatable standardized benchmark. No retrieval recall/precision, answer rubric, blinded review, comparative baseline, or current-run result is available |
| Graph RAG projection and retrieval | Synthetic MongoDB fixture: two documents, three queries, lexical-only / graph-only / hybrid retrieval at K=5 | Fresh run 25 Dec 2026: entity P/R 1.00/1.00 (10/10); relationship P/R 1.00/1.00 (10/10); provenance coverage 1.00; source recall 3/3 for each method; source precision@5 0.20; mean latency 220.02 ms lexical, 51.99 ms graph-only, 201.41 ms hybrid | [`graph-rag-benchmark.ts`](../scripts/graph-rag-benchmark.ts), [Graph RAG and MCP](./graph-rag-mcp.md) | Tiny deterministic synthetic dataset and one local run; not clinical accuracy, production latency, answer quality, or evidence of real-world retrieval performance |
| Retrieval/comparison logic | MongoDB integration cases for dated same-test comparisons, incompatible units, and insufficient dates | Three focused scenarios are encoded as integration tests | `tests/rag-comparison.integration.test.ts` | Requires a disposable MongoDB test URI to execute; these tests do not score broad retrieval quality or semantic relevance |
| Document OCR and extraction | End-to-end processing of synthetic labeled files through OCR, extraction, and Groq; 15 documents | Final snapshot: 41/43 medicine names found, 40/43 strengths, 35/43 frequencies, 37/43 durations; 2 extra medicines. Diagnosis 12/14, date 13/15, prescriber 12/14, observations 4/4. 12 AI calls; mean processing 26,802 ms; recorded cost USD 0.00179 | [`final.json`](../scripts/ocr-bench-results/final.json), generated 13 Dec 2026; [`ocr-benchmark.ts`](../scripts/ocr-benchmark.ts) | Synthetic English and mixed Bangla-English fixtures, one configured model/account, small set, not human clinical adjudication. This does not establish standalone Bengali OCR accuracy; errors and extractions require patient review |
| Pulse algorithm | Current deterministic synthetic signal benchmark, current algorithm version `camera-ppg-1.1.0`, rerun 22 Dec 2026 | 16 expected-rate scenarios: 13 accepted and 3 rejected (18.75% rejection). On the 13 accepted: MAE 0.46 BPM, mean error +0.31 BPM, RMSE 0.68 BPM, 13/13 within ±5 BPM. No-pulse signal accepted: 0/1 | [`pulse-benchmark.ts`](../scripts/pulse-benchmark.ts), [Pulse benchmark report](./pulse-benchmark-report.md), [QA report](./pulse-qa-report.md) | Generated signals with known rates; the accepted-only error omits rejected valid-rate scenarios. No real camera frames, reference device, physical-device accuracy, or clinical validation |
| Pulse paired reference analysis | Schema and calculations tested using two synthetic paired observations | Unit test checks error, quality counts, and Bland–Altman calculation | `tests/pulse-reference.test.ts`; [`pulse-reference.ts`](../lib/pulse-reference.ts) | Synthetic pairs validate calculation behavior only. Separately, the project owner reports doctor-supervised comparison against medical equipment; raw pairs and numeric analysis are not retained |
| Doctor-supervised real-world Pulse evaluation | Project-owner-reported doctor examination of camera BPM estimates compared with medical pulse-measurement equipment | Owner reports satisfactory results; no paired readings, device model, observation count, conditions, date, or analysis are available in the repository | [Pulse monitoring](./pulse-monitoring.md) | Reported evaluation only. Numerical accuracy metrics have not been independently documented; this is not clinical validation, diagnostic accuracy, or certification |
| Telemedicine workflow (automated) | Seven two-browser Playwright flows against isolated MongoDB and local LiveKit | Suite covers booking, confirmation, duplicate tab, disconnect/rejoin, two-way media, controls, offline recovery, authorization, webhook size, and prescription lifecycle; local runs use Chromium fake capture | [`telemedicine.spec.ts`](../tests/e2e-telemedicine/telemedicine.spec.ts); [`telemedicine-e2e.mjs`](../scripts/telemedicine-e2e.mjs) | Simulated camera/microphone and local LiveKit do not represent real patients or production network/device conditions; no current rerun is claimed here |
| MongoDB integration | Dated integration-test run against configured Atlas replica set | [Testing results](./testing-results.md) records 3 live database tests passed on 14 Nov 2026 | [`database.integration.test.ts`](../tests/database.integration.test.ts) and related `*.integration.test.ts` suites | Historical workspace result; not a current infrastructure check. The report's live environment is not a public test fixture |
| Medication scheduling/reminders | Domain and database integration tests plus worker logic | Test suites cover schedule generation, dose transitions, idempotency, retries, subscription encryption, and notification handling | [`medadhere.test.ts`](../tests/medadhere.test.ts), [`medadhere.integration.test.ts`](../tests/medadhere.integration.test.ts), [`medadhere-push-client.test.ts`](../tests/medadhere-push-client.test.ts) | This documentation pass did not execute those tests. No retained proof of real OS notification display; a push-service 2xx/201 only indicates provider acceptance |
| Access control and privacy behavior | Unit and integration suites; role/scope checks in server code | Dated report records 30 security tests passed, including authorization boundaries; integration tests cover grant scope/revocation | [Testing results](./testing-results.md), [`security.test.ts`](../tests/security.test.ts), [`doctor-access.md`](./doctor-access.md) | Not an independent penetration test, formal threat-model review, or certification |
| Real-world telemedicine pilot | Project-owner-confirmed actual website interaction involving a real patient and a physician associated with Chittagong Medical College; appointment, confirmation, authorized joining, LiveKit room, two-way audio/video, and consultation completion were exercised | No pilot date, screenshots, logs, call duration, clinical outcome, or independent account is retained in the repository | [Telemedicine pilot validation](./telemedicine-pilot-validation.md) | Owner report only; the physician's participation is not official institutional endorsement |

## Software verification chronology

| Date | Scope | Result | Evidence boundary |
|---|---|---|---|
| 14 Nov 2026 | TypeScript typecheck, ESLint, production build, unit/integration suite, desktop/mobile Playwright, Atlas connection/setup, six-question live-Groq smoke test | Historical workspace report records each as passing; the general suite reports 41 tests, including 3 live MongoDB cases; browser suite reports 6 passed | See [testing results](./testing-results.md). These are dated historical results, not current reruns or production/clinical verification |
| 22 Dec 2026 | Vitest unit run without loading `.env.local` or setting a test MongoDB URI | 30 files passed; 363 tests passed and 73 tests in 13 files skipped | Database-gated integration cases were not fully exercised in this run. No lint, typecheck, build, or Playwright rerun is implied |
| 22 Dec 2026 | Deterministic Pulse benchmark on `camera-ppg-1.1.0` | 16 synthetic expected-rate scenarios; 13 accepted and 3 rejected; accepted-case MAE 0.46 BPM, mean error +0.31 BPM, RMSE 0.68 BPM, and 13/13 within ±5 BPM; no-pulse accepted 0/1 | Synthetic generated signals only; not camera recordings or real-patient/device observations |
| 13 Dec 2026 | OCR extraction benchmark over 15 synthetic labeled documents | 41/43 medicine names, 40/43 strengths, 35/43 frequencies, 37/43 durations; 12 AI calls | Synthetic document set and configured model/account; not human clinical adjudication |
| Date not retained | Owner-reported real telemedicine pilot and doctor-supervised Pulse comparison | The reported workflow and satisfactory comparison are documented; no independent artifacts or paired numerical observations are retained | Kept distinct from automated tests and synthetic benchmark results |

## Pulse signal methodology

The client samples a rear camera, extracts mean RGB values from a central image
region, normalizes each channel by its average, and applies a variable-rate
0.5–3.0 Hz IIR band-pass filter. The algorithm chooses the channel with the
highest signal-to-noise estimate, detects peaks, derives inter-beat intervals,
and assesses sampling, exposure, coverage, movement/frame gaps, and interval
variation. It only returns an accepted BPM when the stricter quality gates pass.

The synthetic benchmark generates 30-second traces with known rates and
specific artifacts (sampling-rate changes, jitter, baseline drift, noise,
missed beats, an extra oscillation, movement, dropped frames, low amplitude,
and no pulse). Its “within ±5 BPM” result is calculated only over accepted
expected-rate cases. The three rejected expected-rate cases remain a separate
rejection metric; they must not be silently counted as accurate estimates.

## RAG and extraction methodology

The history assistant uses patient-authorized MongoDB observations and text
chunks; retrieval performs application-side lexical matching and ranking,
not vector embeddings or a medical literature knowledge-base lookup. The
server selects bounded source material. For model-generated answers, it
validates that each citation's document, page, and quoted substring match the
retrieved evidence. This verifies citation integrity, not the medical
correctness of the answer. Bangla and English are supported for health-related
conversational assistance; dietary and general wellness guidance remains
dependent on the evidence available and model output, and is not professional
medical advice.

The OCR benchmark is a different evaluation: generated synthetic documents
with known labels go through the actual processing pipeline. The latest stored
result identifies `processingVersion` 2026-12-13.1 and model
`openai/gpt-oss-20b`. It measures extraction fields, not RAG answer quality.
Do not treat its extraction figures as patient-document performance or as a
clinical safety rate.

## Graph RAG synthetic evaluation

The fresh 25 Dec 2026 run of `npm run benchmark:graph-rag` used two synthetic
medical records and three queries (`HbA1c`, `Creatinine`, `Demoformin`).
Retrieval was evaluated at K=5. The benchmark used a run-specific disposable
database created through `TEST_MONGODB_URI`; its `finally` block removed that
database. In this workspace the test URI shared its base host and database
path with the application's URI, although the helper used a unique
`shebamed_test_*` database and did not query or write the application database.
Cluster-level separation was not independently verified; use a dedicated
non-production test deployment for future runs. The script does not invoke
Groq.

| Metric | Fresh result |
|---|---:|
| Entity precision / recall | 1.00 / 1.00 (10 predicted, 10 expected) |
| Relationship precision / recall | 1.00 / 1.00 (10 predicted, 10 expected) |
| Source-document precision@5 | 0.20 per query and retrieval method |
| Source-document recall@5 | 1.00 for 3/3 queries in lexical-only, graph-only, and hybrid retrieval |
| Graph provenance coverage | 1.00 |
| Mean latency: lexical-only / graph-only / hybrid | 220.02 / 51.99 / 201.41 ms |

The per-query latency and precision/recall values appear in
[Graph RAG and MCP](./graph-rag-mcp.md). Precision@5 uses five as the fixed
denominator even though this fixture contains only two possible documents;
thus a single relevant source yields 0.20. Latency is a single local run and
should not be interpreted as a stable comparative performance result.

The benchmark checks deterministic projection against fixture ground truth,
source-document retrieval, and persisted source/page provenance. It does not
measure Groq answer quality, model-generated citation quote accuracy, clinical
correctness, answer faithfulness, MCP throughput, concurrent-user performance,
token savings, or production workload latency. Larger labeled data, clinician
adjudication, answer-level evaluation, and load testing would be needed to
support those claims.

## What remains unvalidated

- No clinical trial, clinician adjudication study, or medical-device
  certification.
- No paired physical pulse readings retained for independent numerical
  analysis or smartphone fleet study. A project-owner-reported
  doctor-supervised equipment comparison is documented separately above.
- No standardized, reproducible RAG dataset with relevance labels and answer
  correctness rubric.
- No independently retained production deployment/configuration evidence or
  physical cross-network device test for telemedicine.
- No real-device proof of push-notification display after backgrounding,
  closing, or reboot.
- No independent penetration test or external security audit.
- No measured healthcare cost savings, reduced travel, or improved clinical
  outcomes.

## Reproduction

The current deterministic Pulse algorithm benchmark can be run without a
database or external AI service:

```powershell
node --import tsx scripts/pulse-benchmark.ts
```

The Graph RAG benchmark requires `TEST_MONGODB_URI` to point to a MongoDB
deployment where a disposable test database may safely be created and dropped.
It generates a unique database name in the `shebamed_test_*` namespace and
refuses a name matching the protected application database. Do not set this
variable to a production database/cluster; use a dedicated test deployment.
Run:

```powershell
npm run benchmark:graph-rag
```

The command records fresh benchmark output in the terminal; it does not write
an output artifact. It uses synthetic data only and makes no Groq calls.

The checked-in `synthetic-baseline.json` was generated with algorithm
`camera-ppg-1.0.0`. The 22 Dec 2026 run above used the current
`camera-ppg-1.1.0` implementation and produced the same summary metrics; the
older JSON snapshot was left unchanged as historical output.

The OCR benchmark is synthetic but uses a throwaway database and, unless
`--no-ai` is set, real Groq calls. Follow the safeguards and prerequisites in
[`AGENTS.md`](../AGENTS.md) and [`ocr-benchmark.ts`](../scripts/ocr-benchmark.ts);
never point it at a production or personal database. Telemedicine E2E requires
the isolated test harness described in [telemedicine.md](./telemedicine.md).
