# Benchmark and validation

This report distinguishes deterministic synthetic benchmarks, automated
software tests, live-service smoke tests, and owner-reported real-world context.
Results are not interchangeable. In particular, synthetic signal accuracy is
not physical-device accuracy, and test execution is not clinical validation.

## Evidence summary

| Feature | Evaluation method | Actual result | Evidence | Limitations |
|---|---|---|---|---|
| AI/RAG answer behavior | Historical manual live-Groq smoke test on six questions | The dated workspace report records 6/6 questions answered with validated source citations; an unknown test was correctly reported as unsupported | [Testing results](./testing-results.md), 14 Nov 2026; `tests/rag-comparison.integration.test.ts` | The manual run is not a repeatable standardized benchmark. No retrieval recall/precision, answer rubric, blinded review, comparative baseline, or current-run result is available |
| Retrieval/comparison logic | MongoDB integration cases for dated same-test comparisons, incompatible units, and insufficient dates | Three focused scenarios are encoded as integration tests | `tests/rag-comparison.integration.test.ts` | Requires a disposable MongoDB test URI to execute; these tests do not score broad retrieval quality or semantic relevance |
| Document OCR and extraction | End-to-end processing of synthetic labeled files through OCR, extraction, and Groq; 15 documents | Final snapshot: 41/43 medicine names found, 40/43 strengths, 35/43 frequencies, 37/43 durations; 2 extra medicines. Diagnosis 12/14, date 13/15, prescriber 12/14, observations 4/4. 12 AI calls; mean processing 26,802 ms; recorded cost USD 0.00179 | [`final.json`](../scripts/ocr-bench-results/final.json), generated 13 Dec 2026; [`ocr-benchmark.ts`](../scripts/ocr-benchmark.ts) | Synthetic English and mixed Bangla-English fixtures, one configured model/account, small set, not human clinical adjudication. This does not establish standalone Bengali OCR accuracy; errors and extractions require patient review |
| Pulse algorithm | Current deterministic synthetic signal benchmark, current algorithm version `camera-ppg-1.1.0`, rerun 22 Dec 2026 | 16 expected-rate scenarios: 13 accepted and 3 rejected (18.75% rejection). On the 13 accepted: MAE 0.46 BPM, mean error +0.31 BPM, RMSE 0.68 BPM, 13/13 within ±5 BPM. No-pulse signal accepted: 0/1 | [`pulse-benchmark.ts`](../scripts/pulse-benchmark.ts), [Pulse benchmark report](../PULSE_BENCHMARK_REPORT.md), [QA report](../PULSE_QA_REPORT.md) | Generated signals with known rates; the accepted-only error omits rejected valid-rate scenarios. No real camera frames, reference device, physical-device accuracy, or clinical validation |
| Pulse paired reference analysis | Schema and calculations tested using two synthetic paired observations | Unit test checks error, quality counts, and Bland–Altman calculation; production/reference observations are absent | `tests/pulse-reference.test.ts`; [`pulse-reference.ts`](../lib/pulse-reference.ts) | Two synthetic pairs validate calculation behavior, not measurement accuracy; no paired reference dataset exists |
| Telemedicine workflow | Seven two-browser Playwright flows against isolated MongoDB and local LiveKit | Suite covers booking, confirmation, duplicate tab, disconnect/rejoin, two-way media, controls, offline recovery, authorization, webhook size, and prescription lifecycle; prior [telemedicine documentation](./telemedicine.md) reports local testing | [`telemedicine.spec.ts`](../tests/e2e-telemedicine/telemedicine.spec.ts); [`telemedicine-e2e.mjs`](../scripts/telemedicine-e2e.mjs) | Chromium fake capture and local LiveKit are not physical devices, production TURN, or real patients. No production deployment result or current test rerun is claimed here |
| MongoDB integration | Dated integration-test run against configured Atlas replica set | [Testing results](./testing-results.md) records 3 live database tests passed on 14 Nov 2026 | [`database.integration.test.ts`](../tests/database.integration.test.ts) and related `*.integration.test.ts` suites | Historical workspace result; not a current infrastructure check. The report's live environment is not a public test fixture |
| Medication scheduling/reminders | Domain and database integration tests plus worker logic | Test suites cover schedule generation, dose transitions, idempotency, retries, subscription encryption, and notification handling | [`medadhere.test.ts`](../tests/medadhere.test.ts), [`medadhere.integration.test.ts`](../tests/medadhere.integration.test.ts), [`medadhere-push-client.test.ts`](../tests/medadhere-push-client.test.ts) | This documentation pass did not execute those tests. No retained proof of real OS notification display; a push-service 2xx/201 only indicates provider acceptance |
| Access control and privacy behavior | Unit and integration suites; role/scope checks in server code | Dated report records 30 security tests passed, including authorization boundaries; integration tests cover grant scope/revocation | [Testing results](./testing-results.md), [`security.test.ts`](../tests/security.test.ts), [`doctor-access.md`](./doctor-access.md) | Not an independent penetration test, formal threat-model review, or certification |
| Real-world telemedicine pilot | Owner-reported participation of a physician associated with Chittagong Medical College and a real patient | No pilot-specific screenshots, logs, duration, consent artifact, or independent account are retained in the repository | [Telemedicine pilot validation](./telemedicine-pilot-validation.md) | Owner report only; no institutional endorsement or clinical outcome is inferred |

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

The history assistant uses access-scoped MongoDB observations and text chunks;
there is no vector embedding or external medical knowledge-base retrieval
pipeline in the current implementation. Deterministic matching and ranking
select bounded source material. For model-generated answers, the server
validates that each citation's document, page, and quoted substring match the
retrieved evidence. This verifies citation integrity, not the medical
correctness of the answer.

The OCR benchmark is a different evaluation: generated synthetic documents
with known labels go through the actual processing pipeline. The latest stored
result identifies `processingVersion` 2026-12-13.1 and model
`openai/gpt-oss-20b`. It measures extraction fields, not RAG answer quality.
Do not treat its extraction figures as patient-document performance or as a
clinical safety rate.

## What remains unvalidated

- No clinical trial, clinician adjudication study, or medical-device
  certification.
- No paired physical pulse reference measurements or smartphone fleet study.
- No standardized, reproducible RAG dataset with relevance labels and answer
  correctness rubric.
- No production telemedicine deployment evidence or physical cross-network
  device test.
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

The checked-in `synthetic-baseline.json` was generated with algorithm
`camera-ppg-1.0.0`. The 22 Dec 2026 run above used the current
`camera-ppg-1.1.0` implementation and produced the same summary metrics; the
older JSON snapshot was left unchanged as historical output.

The OCR benchmark is synthetic but uses a throwaway database and, unless
`--no-ai` is set, real Groq calls. Follow the safeguards and prerequisites in
[`AGENTS.md`](../AGENTS.md) and [`ocr-benchmark.ts`](../scripts/ocr-benchmark.ts);
never point it at a production or personal database. Telemedicine E2E requires
the isolated test harness described in [telemedicine.md](./telemedicine.md).
