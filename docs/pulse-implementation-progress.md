# Camera PPG pulse monitoring

## Status

| Area | Status |
|---|---|
| Browser camera acquisition and cleanup | PASS |
| Camera-derived signal processing and adaptive ROI | PASS |
| Frame-timing and signal-quality diagnostics | PASS |
| Patient-owned persistence and history API | PASS |
| Synthetic algorithm benchmark | RUN; synthetic only |
| Paired physical-reference comparison | NOT VERIFIED |
| Physical smartphone measurement | NOT VERIFIED |
| Production database schema readiness | Previously verified |
| Next.js production build (`npm run build`) | PASS |
| Playwright E2E (`/patient/pulse` desktop & mobile) | PASS |

## Previous implementation

The patient pulse module was a visual simulation. Its countdown advanced once per
second, signal quality changed according to elapsed time, the result reused a
fixture BPM, and history/trends rendered demo fixtures. It never requested
camera access or read camera frames. The existing screen was explicitly marked
Demo Mode and told users that no camera or torch was used. No previous
pulse-specific progress report or supplied project ZIP was present in the
workspace, so comparison against that ZIP could not be performed.

## Implemented

- Camera permission is requested only after the user starts measurement.
- Acquisition prefers the rear-facing camera, rejects an explicitly front-facing
  stream, checks torch capability, and requires the torch to activate.
- A live video preview and adaptive, overlapping-region image sampling use
  actual camera frames. The best covered region is locked for the measurement.
  Raw pixels remain in browser memory and are never sent to the server.
- Camera presentation timestamps are used where supported, with an animation
  frame fallback. The pipeline evaluates RGB channels, coverage, exposure,
  brightness variation, clipping, frame gaps, movement, signal amplitude/SNR,
  detected peaks, and inter-beat stability. The live screen surfaces these
  diagnostics so a failed attempt can explain its quality gates.
- The result is withheld unless the acquisition lasts at least 30 seconds and
  meets quality/interval gates; an attempt is rejected after 45 seconds if it
  remains unreliable. Early stop is rejected.
- Permission denial, missing cameras, unsupported/failed torch, stream
  interruption, tab backgrounding, cancellation, completion, and unmount all
  release available media tracks.
- Only the authenticated patient can access the pulse endpoints. Ownership is
  derived from the session; strict server validation rejects client ownership,
  extra frame/video fields, unsupported quality values, and invalid ranges.
- Saved measurements use a dedicated `pulse_measurements` collection and a
  patient-scoped unique idempotency key. History is private and contains only
  saved database records.
- The UI now has preparation, live-measurement, result, and real-history states;
  empty history contains no sample values. Privacy and non-clinical limitations
  are shown in the interface.
- Synthetic algorithm benchmarking and a local paired-reference/Bland–Altman
  analysis workflow are available. No reference observations were fabricated.

## Signal method

The preview is downsampled to 160×120 pixels. Overlapping 80×60 regions are
scored by fingertip-like coverage and clipping; the best region is then locked
for that capture. The red, green, and blue channels are normalized against
their measured mean.
Each is filtered using a first-order 0.5 Hz high-pass and 3 Hz low-pass filter;
their coefficients are recalculated from measured frame intervals. The selected
channel has the highest measured filtered-signal-to-residual-noise ratio. Local
maxima are separated by a physiologic minimum interval, then inter-beat
intervals outside 40–180 BPM are excluded. The estimate uses the mean of up to
seven corrected intervals: `BPM = 60 / mean(IBI seconds)`.

The signal-quality gates are engineering heuristics, not medically validated
thresholds. They require at least 8 samples/second, no frame gap over 350 ms,
at least 65% estimated fingertip coverage, 80% usable-exposure frames, no more
than 12% movement/drop artifacts, SNR at least 0.65, at least three valid
intervals, and interval variation no greater than 0.20.

## Database and deployment

The existing MongoDB/authentication architecture is preserved. `npm run db:setup`
created the `pulse_measurements` collection and its indexes
(`patientId_1_measuredAt_-1` and unique `patientId_1_submissionKey_1`) on the
configured `shebamed` database, advancing the schema to version 5, and
`npm run db:check` succeeded. The integration test uses `TEST_MONGODB_URI` and
a throwaway database, and an authenticated API/UI walkthrough verified 401/403/400
enforcement, idempotent save (`201` then `200 duplicate: true`), cross-patient
isolation, and live `/patient/pulse` history rendering.

## Changed files

- `components/pulse/pulse-dashboard.tsx`
- `components/pulse/pulse-measurement.tsx`
- `components/pulse/pulse-result.tsx`
- `components/pulse/pulse-history.tsx`
- `components/pulse/pulse-safety.tsx`
- `components/pulse/use-camera-ppg.ts`
- `components/pulse/camera/camera-controller.ts`
- `components/pulse/device-check.tsx` (removed; simulated compatibility checks)
- `components/pulse/measurement-guide.tsx` (removed; simulated flow)
- `components/pulse/waveform-preview.tsx` (removed; animated placeholder)
- `lib/pulse-signal.ts`
- `lib/pulse-schemas.ts`
- `lib/pulse-measurements.ts`
- `lib/pulse-reference.ts`
- `lib/db.ts`
- `app/api/[...path]/route.ts`
- `app/globals.css`
- `lib/i18n.tsx`
- `tests/pulse-signal.test.ts`
- `tests/pulse-camera.test.ts`
- `tests/pulse-measurements.test.ts`
- `tests/pulse-measurements.integration.test.ts`
- `tests/pulse-reference.test.ts`
- `tests/e2e/pulse.spec.ts`
- `tests/e2e/frontend-modules.spec.ts`
- `scripts/pulse-benchmark.ts`
- `scripts/pulse-bench-results/camera-ppg-1.2.0.json`
- `scripts/pulse-reference-analysis.ts`
- `scripts/pulse-bench-results/synthetic-baseline.json`
- `docs/pulse-implementation-progress.md`
- `docs/pulse-benchmark-report.md`
- `docs/pulse-qa-report.md`

No dependency manifest or lockfile changes were needed. A pre-change archive of
the pulse UI, API, database helper, styles, and related tests was created in the
session files directory.

## Limitations

- Browser APIs cannot prove that a saved client-submitted result came from a
  genuine physical camera; this feature is not protected against a modified
  client.
- Torch support, camera exposure, and the pixel-based fingertip heuristic vary
  by device, browser, skin contact, and lighting.
- The reported Samsung Galaxy M31 45-second rejection was not reproduced.
  No live M31 camera frames or diagnostics were available, so its root cause
  remains unconfirmed.
- No Android/iOS device, validated reference instrument, device-level engineering
  study, clinical validation, or medical-device certification was available in
  this work session.
- A valid synthetic benchmark is algorithm verification only; it is not
  evidence of real-world or clinical accuracy.
