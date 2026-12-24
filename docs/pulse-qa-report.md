# Camera PPG Pulse Monitoring — QA & Verification Report

> Latest verification: the focused Pulse unit tests, full Vitest suite,
> desktop/mobile Pulse Playwright tests, typecheck, lint, and production build
> were rerun after the Pulse diagnostics changes.
> The project owner separately reports doctor-supervised comparison of
> camera-derived BPM estimates with medical pulse-measurement equipment and
> satisfactory results. That account is not part of this QA report's dataset:
> no paired readings or numerical analysis are available in the repository.

## Status Summary

| Check / Verification Area | Status | Notes |
|---|---|---|
| TypeScript typecheck (`npm run typecheck`) | PASS | Exited 0 after final Pulse edits |
| ESLint (`npx eslint` on all Pulse files) | PASS | Exited 0 with 0 errors across all Pulse source, benchmark, and test files (note: full `npm run lint` reports 5 pre-existing unrelated errors in `components/ai-assistant.tsx`) |
| Next.js production build (`npm run build`) | PASS | Exited 0 (`next build --webpack`) |
| Focused Pulse unit tests | PASS | 4 files, 43 tests passed (`pulse-camera`, `pulse-signal`, `pulse-measurements`, `pulse-reference`) |
| Full Vitest suite (`npm test`) | PASS | 45 files, 454 tests passed (0 failed, 0 skipped) using `TEST_MONGODB_URI` throwaway DB |
| Synthetic PPG benchmark (`camera-ppg-1.3.0`) | RUN (synthetic only) | 17/22 reference-rate scenarios accepted; accepted-only MAE 0.24 BPM, mean bias +0.24 BPM, RMSE 0.49 BPM; 0/1 no-pulse scenario accepted |
| Playwright E2E (`/patient/pulse`, desktop & mobile) | PASS | 4/4 tests passed (320px, 375px, 768px, 1024px, 1440px responsive; denied camera; unsupported torch + ambient fallback + track cleanup) |
| Configured DB setup & schema check (`npm run db:setup`, `npm run db:check`) | PRIOR PASS | Previously documented indexes/schema readiness; not rerun in this pass to avoid mutating the configured application database. |
| Authenticated patient API & UI walkthrough | PRIOR PASS | Previously documented auth, validation, idempotency, cross-patient isolation, and UI results; not repeated in this pass. |
| Physical smartphone camera & torch verification (including Samsung Galaxy M31) | NOT VERIFIED | Samsung Galaxy M31 diagnostic root causes were identified and fixed (`camera-ppg-1.3.0`), and simulated 12.1 FPS / warmup / clipping / drift tests pass, but live physical Galaxy M31 re-testing could not be executed in this headless environment |
| Paired reference-device numerical analysis in this QA run | NOT DOCUMENTED | This report contains no paired readings. The project owner separately reports doctor-supervised equipment comparison, but raw pairs and numeric analysis are unavailable |

The owner-reported comparison does not establish clinical validation,
diagnostic accuracy, or medical-device certification. Its outcomes must not be
inferred from the synthetic benchmark.

## Defects Found and Fixed During QA

1. **Client bundle `mongodb` import error (`npm run build`)**: `components/pulse/pulse-dashboard.tsx` imported `pulseHistoryResponseSchema` from `lib/pulse-measurements.ts`, which imported `lib/security.ts` and `mongodb`. Extracted client-safe Zod schemas and types into `lib/pulse-schemas.ts` and updated client components to import from `lib/pulse-schemas.ts`, resolving the webpack build failure.
2. **Nested `it()` in `tests/pulse-camera.test.ts`**: Fixed a nested `it("rejects a front-facing camera...")` inside `it("requests a rear-facing video stream without audio", ...)` so all 7 camera unit tests execute properly.
3. **Signal-quality state granularity, ROI stabilization & Samsung Galaxy M31 fixes (`camera-ppg-1.3.0`)**: Fixed premature frame-1 boundary ROI locking at `(0, 30)` by waiting for consecutive stable frames and penalizing boundary/clipped regions; removed the `< 250` red cap in `warmPixels` so brightly torch-lit skin (`250–254`) counts as coverage while white glare is rejected; fixed `measureNoise` to evaluate `> 3.0 Hz` residual noise rather than slow `< 0.5 Hz` AE drift (which previously depressed Red/Green SNR and allowed noisy Blue `0.60` to win); added 2.5 s AE warmup trimming, periodicity scoring, multi-factor RGB channel selection, `stabilizeCameraControls`, 28 ms frame sampling (`presentedFrames` deduplication), and expandable technical diagnostics in `pulse-measurement.tsx`. Quality thresholds and 30 s minimum / 45 s timeout remain unchanged.
4. **Torch off on release**: `useCameraPpg` now explicitly calls `setCameraTorch(track, false)` before releasing `MediaStreamTrack`s.

## Automated Test Coverage

- `tests/pulse-camera.test.ts` (10 tests): rear camera constraints, front-facing rejection, missing video track rejection, permission/missing camera errors, torch capability gating, rear lens probing, `stabilizeCameraControls`, stream track release, track interruption/cleanup.
- `tests/pulse-signal.test.ts` (24 tests): 45–150 BPM estimation, sampling jitter, 12.1 FPS capture, missed beats, motion artifact rejection, dropped-frame rejection, extra oscillation, low-amplitude rejection, sparse coverage rejection, exposure/clipping diagnostics, bright-red coverage vs white glare, center vs boundary ROI selection, portrait aspect dimensions, Red/Green/Blue channel selection under AE drift & Red clipping, and signal-state transitions.
- `tests/pulse-measurements.test.ts` (5 tests): strict schema validation, client `patientId` / `cameraFrames` rejection, idempotency deduplication, history range validation, patient-only role enforcement.
- `tests/pulse-reference.test.ts` (2 tests): paired observation analysis and Bland–Altman limits of agreement.
- `tests/pulse-measurements.integration.test.ts` (1 test): MongoDB persistence, idempotency, and patient-scoped history isolation.
- `tests/e2e/pulse.spec.ts` (4 tests across desktop & mobile): responsive layout (320px–1440px), empty history state, denied camera permission handling, unsupported torch rejection, and `MediaStreamTrack.stop()` cleanup.
