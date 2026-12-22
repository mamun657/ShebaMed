# Camera PPG Pulse Monitoring — QA & Verification Report

> This report summarizes a prior QA run; its execution date is not recorded.
> The project owner separately reports doctor-supervised comparison of
> camera-derived BPM estimates with medical pulse-measurement equipment and
> satisfactory results. That account is not part of this QA report's dataset:
> no paired readings or numerical analysis are available in the repository.

## Status Summary

| Check / Verification Area | Status | Notes |
|---|---|---|
| TypeScript typecheck (`npm run typecheck`) | PASS | Exited 0 after final edits |
| ESLint (`npm run lint`) | PASS | Exited 0 after final edits |
| Next.js production build (`npm run build`) | PASS | Exited 0 (`next build --webpack`) |
| Pulse unit tests (`vitest`) | PASS | 4 files, 30 tests passed (`pulse-camera`, `pulse-signal`, `pulse-measurements`, `pulse-reference`) |
| Pulse MongoDB integration test | PASS | 1 test passed against throwaway DB on `TEST_MONGODB_URI` |
| Synthetic PPG benchmark | PASS (synthetic signal scope only) | 13/16 expected-rate scenarios accepted (MAE 0.46 BPM, RMSE 0.68 BPM), 0/1 no-pulse scenario accepted; not a real-person or device-accuracy result |
| Playwright E2E (`/patient/pulse`, desktop & mobile) | PASS | 4/4 tests passed (320px, 375px, 768px, 1024px, 1440px responsive; denied camera; unsupported torch + track cleanup) |
| Configured DB setup & schema check (`npm run db:setup`, `npm run db:check`) | PASS | `pulse_measurements` collection and indexes (`patientId_1_measuredAt_-1`, unique `patientId_1_submissionKey_1`) verified on `shebamed`; schema version 5 ready |
| Authenticated patient API & UI walkthrough | PASS | Unauth 401, doctor 403, invalid payload 400, save 201, idempotency retry 200 (`duplicate: true`), cross-patient isolation (1 vs 0), and authenticated `/patient/pulse` UI walkthrough with 0 page errors |
| Physical smartphone camera & torch verification in this QA run (Android / iPhone) | BLOCKED | No physical Android or iOS smartphone available in this QA environment; device details for the separately reported owner evaluation are not retained |
| Paired reference-device numerical analysis in this QA run | NOT DOCUMENTED | This report contains no paired readings. The project owner separately reports doctor-supervised equipment comparison, but raw pairs and numeric analysis are unavailable |

The owner-reported comparison does not establish clinical validation,
diagnostic accuracy, or medical-device certification. Its outcomes must not be
inferred from the synthetic benchmark.

## Defects Found and Fixed During QA

1. **Client bundle `mongodb` import error (`npm run build`)**: `components/pulse/pulse-dashboard.tsx` imported `pulseHistoryResponseSchema` from `lib/pulse-measurements.ts`, which imported `lib/security.ts` and `mongodb`. Extracted client-safe Zod schemas and types into `lib/pulse-schemas.ts` and updated client components to import from `lib/pulse-schemas.ts`, resolving the webpack build failure.
2. **Nested `it()` in `tests/pulse-camera.test.ts`**: Fixed a nested `it("rejects a front-facing camera...")` inside `it("requests a rear-facing video stream without audio", ...)` so all 7 camera unit tests execute properly.
3. **Signal-quality state granularity & filter math documentation**: Added mathematical documentation for the variable-rate 0.5–3.0 Hz backward-Euler RC band-pass filter in `lib/pulse-signal.ts`, added explicit `PulseSignalState` states (`position-finger`, `insufficient-coverage`, `poor-lighting`, `adjust-pressure`, `excessive-movement`, `collecting-signal`, `signal-stabilizing`, `good-signal`), added explicit `"Measurement rejected"` prefix and finger-placement SVG illustration in `components/pulse/pulse-measurement.tsx`, and added explicit `"Measurement completed · Technical wellness estimate"` status in `components/pulse/pulse-result.tsx`.
4. **Torch off on release**: `useCameraPpg` now explicitly calls `setCameraTorch(track, false)` before releasing `MediaStreamTrack`s.

## Automated Test Coverage

- `tests/pulse-camera.test.ts` (7 tests): rear camera constraints, front-facing rejection, missing video track rejection, permission/missing camera errors, torch capability gating, stream track release, track interruption/cleanup.
- `tests/pulse-signal.test.ts` (16 tests): 45–150 BPM estimation, sampling jitter, missed beats, motion artifact rejection, dropped-frame rejection, extra oscillation, low-amplitude rejection, sparse coverage rejection, dark exposure rejection, pixel ROI extraction, and all `signalState` transitions.
- `tests/pulse-measurements.test.ts` (5 tests): strict schema validation, client `patientId` / `cameraFrames` rejection, idempotency deduplication, history range validation, patient-only role enforcement.
- `tests/pulse-reference.test.ts` (2 tests): paired observation analysis and Bland–Altman limits of agreement.
- `tests/pulse-measurements.integration.test.ts` (1 test): MongoDB persistence, idempotency, and patient-scoped history isolation.
- `tests/e2e/pulse.spec.ts` (4 tests across desktop & mobile): responsive layout (320px–1440px), empty history state, denied camera permission handling, unsupported torch rejection, and `MediaStreamTrack.stop()` cleanup.
