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
timestamps are used where supported; an animation-frame timestamp fallback is
used otherwise. At most one sample is captured per 60 ms while the video frame
changes. Each frame is scaled to 160 × 120 pixels. Overlapping 80 × 60 regions
are scored for fingertip-like coverage and clipping, and the best region is
locked for the measurement. A red-dominance check estimates finger coverage;
luminance, brightness variation, and saturation checks classify exposure. The
live screen displays camera identity/resolution, timestamp source, locked
region, coverage, clipping, exposure stability, frame gaps/rate, and signal
rejection reasons. No raw camera frames are sent to the server.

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
minute). The estimator evaluates all three filtered color signals and selects
the channel with the highest estimated signal-to-noise ratio. This filter
range is not the same as a clinical measurement range: the code accepts BPM
values from 40 to 180.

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
frames or measured people. The current algorithm `camera-ppg-1.2.0` covers
variable pulse amplitudes, brightness drift, clipping, irregular intervals,
and prior sampling/artifact cases. Its versioned result is
[`camera-ppg-1.2.0.json`](../scripts/pulse-bench-results/camera-ppg-1.2.0.json);
the run and accepted/rejected scenario counts are in
[benchmark and validation](./benchmark-and-validation.md).
Although doctor-supervised comparison is reported above, no paired reference
dataset or numerical analysis is retained. Device model, capture conditions,
and a reproducible physical-device accuracy study are not documented. Clinical
accuracy results are not independently established. The reported Samsung
Galaxy M31 45-second rejection was not reproduced because no live device frames
or capture diagnostics were available; its specific cause is unconfirmed. The
[Pulse QA report](./pulse-qa-report.md) records historical unit, API,
database-integration, and browser-test evidence; test-environment results do
not fill the physical-device or clinical-evidence gap.

Implementation references: `lib/pulse-signal.ts`,
`components/pulse/use-camera-ppg.ts`,
`components/pulse/camera/camera-controller.ts`, and
`lib/pulse-measurements.ts`.
