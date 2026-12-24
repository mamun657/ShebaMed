# ShebaMed Pulse: camera-based PPG estimate

## Intended use and limitation

ShebaMed Pulse estimates a pulse rate from optical color changes captured by a
phone's rear camera. It is an experimental wellness feature, not a medical
device, diagnostic test, or substitute for a validated pulse oximeter, ECG, or
clinical assessment. A synthetic benchmark does not establish accuracy on any
phone or person.

## Capture and illumination

The browser requests a rear-facing video stream (audio disabled) with ideal
640 × 480 resolution and up to 30 frames per second. It rejects a camera that
is identified as front-facing or cannot be verified as rear-facing. The user
places a fingertip over the rear camera. The preferred mode probes rear-camera
lenses for controllable torch support; alternatives are opened sequentially to
avoid camera-busy conflicts. If the torch cannot be enabled, the UI can offer
an ambient-light retry under bright, steady light. Ambient mode uses stricter
acceptance thresholds.

The camera stream is processed locally in the browser. Camera presentation
timestamps (`requestVideoFrameCallback` `mediaTime` / `presentedFrames`) are used
where supported; an animation-frame timestamp fallback is used otherwise. At most
one sample is captured per 28 ms while the video frame advances (avoiding artificial
frame halving on 24–30 FPS Android cameras). Each frame is scaled proportionally to
the video stream's aspect ratio (~19,200 pixels, e.g., 160 × 120 for 4:3 or 120 × 160
for portrait). Overlapping 50% × 50% regions are scored for red-dominant fingertip
coverage while penalizing clipping and boundary positions. Rather than locking on
frame 1 during auto-exposure settling, the ROI stabilizes across consecutive valid
frames (and recovers safely if the finger moves). Optional browser camera controls
(`exposureMode`, `whiteBalanceMode`, `focusMode`) are stabilized after warmup where
supported, with automatic fallback if unsupported. The live screen displays clear
patient-friendly placement/quality status, with detailed technical diagnostics in an
expandable section. No raw camera frames are sent to the server.

## Signal processing

For each color channel \(c\), the implementation first removes the DC baseline
and normalizes by its mean:

\[
x_c[n] = \frac{c[n] - \bar{c}}{\max(\bar{c}, 1)}
\]

It applies a variable-rate first-order IIR band-pass filter using each measured
frame interval \(\Delta t\). The high-pass stage removes DC and slow baseline
drift with cutoff \(f_h=0.5\) Hz:

\[
\alpha_h = \frac{1}{1+2\pi f_h\Delta t}, \qquad
y_h[n] = \alpha_h\left(y_h[n-1]+x[n]-x[n-1]\right)
\]

The low-pass stage attenuates higher-frequency noise above \(f_l=3.0\) Hz:

\[
\alpha_l = \frac{2\pi f_l\Delta t}{1+2\pi f_l\Delta t}, \qquad
y[n] = y[n-1]+\alpha_l\left(y_h[n]-y[n-1]\right)
\]

Together these stages pass approximately 0.5–3.0 Hz (30–180 cycles per
minute). After optionally trimming an initial ≤2.5 s auto-exposure warmup
transient (when ≥10 s and ≥100 post-warmup samples remain), the analyzer computes
in-band (0.5–3.0 Hz) SNR against >3.0 Hz residual noise—so slow <0.5 Hz baseline
drift is not misclassified as in-band noise—and measures autocorrelation
periodicity across 40–180 BPM lags. All three color channels are evaluated
independently using clipping status, peak spread, valid interval yield,
periodicity, and SNR rather than blindly selecting a noisy non-pulsatile
channel (e.g., Blue). This filter range is not the same as a clinical
measurement range: the code accepts BPM values from 40 to 180.

The peak detector ignores the first 8% of the filtered trace while it settles,
uses a threshold based on the trace mean plus 22% of its spread, and requires
minimum pulse spacing. Valid inter-beat intervals are 60/180 seconds through
3 seconds. With enough intervals, intervals that appear to represent up to
three missed beats may be divided by an integer when they are within 20% of
the median interval. The last seven corrected intervals are averaged:

\[
\widehat{\mathrm{BPM}} = \operatorname{round}\left(\frac{60}{\bar{T}}\right)
\]

where \(\bar{T}\) is the mean of the selected inter-beat intervals in seconds.
The interval-variation metric is the median absolute deviation from that mean,
divided by the mean.

## Signal quality and rejection

The analyzer checks sample rate, largest frame gap, estimated fingertip
coverage, usable exposure fraction, motion/frame-drop fraction, signal-to-noise
ratio, peak spread, valid interval count, and interval variation. Motion is
estimated from successive relative red-channel changes; frame gaps over
250 ms also contribute to the artifact fraction.

| Gate | Torch mode | Ambient mode |
|---|---:|---:|
| Minimum sample rate | 8 Hz | 10 Hz |
| Maximum frame gap | 350 ms | 250 ms |
| Minimum coverage | 0.65 | 0.75 |
| Minimum usable exposure fraction | 0.80 | 0.90 |
| Maximum motion/frame-drop fraction | 0.12 | 0.08 |
| Minimum signal-to-noise ratio | 0.65 | 1.10 |
| Minimum peak spread | 0.003 | 0.0045 |
| Minimum valid intervals | 3 | 5 |
| Maximum interval variation | 0.20 | 0.12 |

Both modes also require at least 100 samples and 10 seconds of captured data
for signal analysis. A measurement is only completed after at least 30 seconds
when the strict quality gate passes; capture is rejected after 45 seconds if
quality is insufficient. A `FAIR` or `POOR` quality result is not persisted as
a completed measurement. Low coverage, dark/saturated exposure, excessive
movement, sparse sampling, and unstable intervals produce guidance or
rejection rather than an accepted BPM.

These are engineering thresholds selected for this algorithm, not validated
clinical criteria. Motion and finger-coverage heuristics can misclassify real
conditions and camera hardware.

## Persistence and history

Only a completed BPM result and quality metadata are submitted. The
patient-only API validates the payload and requires a submission key; a unique
patient/key index makes retries idempotent. MongoDB `pulse_measurements`
records patient ownership, timestamp, duration, signal quality, metrics,
algorithm version, capture method, illumination mode, and completion state.
The history API supports 7-, 30-, or 90-day windows and returns at most 100
records.

Pulse history is kept separate from diagnoses and is not sent to the AI record
assistant. The value is not interpreted as a diagnosis.

## Doctor-Supervised Real-World Pulse Evaluation

The project owner reports that a participating doctor examined ShebaMed Pulse
camera measurements and compared the estimated BPM with medical
pulse-measurement equipment. The stated purpose was to assess whether the
camera-derived estimates were consistent with reference measurements. The
owner reports satisfactory results.

This is a **project-owner-reported doctor-supervised evaluation**. No paired
readings, reference-device make/model, observation count, measurement
conditions, dates, or analysis report are present in the repository.
Accordingly, numerical accuracy metrics from this evaluation have not been
independently documented and must not be inferred. The report does not
establish clinical validation, diagnostic accuracy, or medical-device
certification.

This account is separate from the reproducible synthetic algorithm benchmark
below. The synthetic benchmark must not be used as a substitute for the
doctor-supervised evaluation, nor should the owner-reported evaluation be used
to relabel synthetic measurements as real-patient results.

## Validation and limitations

The deterministic benchmark uses generated 30-second RGB traces, not camera
frames or measured people. The current algorithm `camera-ppg-1.3.0` adds
adaptive aspect-ratio ROI stabilization, bright-red fingertip coverage handling,
auto-exposure warmup trimming, in-band SNR/periodicity evaluation, and
multi-factor RGB channel selection (building on `camera-ppg-1.2.0` scenarios).
Its versioned result is
[`camera-ppg-1.3.0.json`](../scripts/pulse-bench-results/camera-ppg-1.3.0.json)
(historical [`camera-ppg-1.2.0.json`](../scripts/pulse-bench-results/camera-ppg-1.2.0.json)
and [`synthetic-baseline.json`](../scripts/pulse-bench-results/synthetic-baseline.json)
are kept separate); see [Pulse benchmark report](./pulse-benchmark-report.md).

### Samsung Galaxy M31 Root-Cause Diagnosis

Observed production diagnostics on a Samsung Galaxy M31 (`61%` coverage, `76%`
usable exposure, `12.1 FPS`, `Selected channel: Blue`, `SNR: 0.60`,
`0 valid intervals`, `44.9%` brightness variation, `Locked ROI: 80 × 60 at (0, 30)`)
traced to four interacting software defects in `camera-ppg-1.2.0`:

1. **Premature frame-1 ROI boundary lock**: Locking the ROI on frame 1 before
   auto-exposure settled locked `(0, 30)` at the image edge with partial coverage.
2. **Bright-red fingertip exclusion**: Requiring `red < 250` in the coverage
   check excluded brightly torch-illuminated fingertip skin (`250–254`),
   dropping measured coverage to `61%`.
3. **Sub-0.5 Hz drift counted as noise + naive channel selection**: Computing
   SNR from `normalized - filtered` treated slow auto-exposure/baseline drift as
   in-band noise, depressing Red/Green SNR and letting noisy Blue (`0.60`) win
   with `0` valid intervals.
4. **60 ms capture throttle & un-trimmed AE warmup**: Skipping frames arriving
   under 60 ms halved 24–30 FPS streams to `~12.1 FPS`, while keeping the first
   2.5 s AE settling spike inflated `brightnessVariation` to `44.9%`.

Although doctor-supervised comparison is reported above, no paired reference
dataset or numerical analysis is retained. Physical-device re-testing on the
Samsung Galaxy M31 after the `camera-ppg-1.3.0` fix has not yet been executed
in this environment and remains required before claiming physical-device pass.
The [Pulse QA report](./pulse-qa-report.md) records unit, API,
database-integration, and browser-test evidence; test-environment results do
not fill the physical-device or clinical-evidence gap.

Implementation references: `lib/pulse-signal.ts`,
`components/pulse/use-camera-ppg.ts`,
`components/pulse/camera/camera-controller.ts`, and
`lib/pulse-measurements.ts`.
