# Camera PPG benchmark report

## Status

The committed JSON files (`synthetic-baseline.json` for `camera-ppg-1.0.0`
and `camera-ppg-1.2.0.json` for `camera-ppg-1.2.0`) are preserved as historical
snapshots. On 25 December 2026 the deterministic benchmark was run against
`camera-ppg-1.3.0`; its output is stored separately in
[`scripts/pulse-bench-results/camera-ppg-1.3.0.json`](../scripts/pulse-bench-results/camera-ppg-1.3.0.json).

| Validation layer | Status |
|---|---|
| Synthetic algorithm verification | RUN; synthetic only |
| Doctor-supervised real-world evaluation | Reported by project owner; numerical data not documented |
| Physical-device engineering validation | NOT VERIFIED; owner-reported evaluation only, with no device details or reproducible evidence retained |
| Paired reference-device comparison | No paired dataset or numerical analysis available for independent verification |
| Clinical validation / certification | NOT VERIFIED |

## Reproducible algorithm benchmark

Command:

```powershell
node --import tsx scripts/pulse-benchmark.ts --out=scripts\pulse-bench-results\camera-ppg-1.3.0.json
```

The runner creates deterministic 30-second camera-like RGB sample series with
known pulse rates, sampling-rate changes (including a simulated 12.1 FPS
Samsung Galaxy M31 AE-warmup/drift trace), timestamp jitter, baseline and
brightness drift, clipped exposure, variable pulse amplitude, noise, missed
beats, extra oscillation, irregular intervals, movement, dropped frames, low
amplitude, and a no-pulse invalid signal. It runs the production signal
analyzer and writes machine-readable JSON to
[`scripts/pulse-bench-results/camera-ppg-1.3.0.json`](../scripts/pulse-bench-results/camera-ppg-1.3.0.json).

### Results (`camera-ppg-1.3.0`)

| Measure | Observed |
|---|---:|
| Scenarios with a reference rate | 22 |
| Accepted reference-rate scenarios | 17 / 22 (77.27%) |
| Rejected reference-rate scenarios | 5 / 22 (22.73%) |
| MAE among accepted reference-rate scenarios | 0.24 BPM |
| Mean error (estimate − known rate) among accepted | +0.24 BPM |
| RMSE among accepted reference-rate scenarios | 0.49 BPM |
| Within ±5 BPM among accepted scenarios | 17 / 17 (100%) |
| Within ±10 BPM among accepted scenarios | 17 / 17 (100%) |
| Invalid no-pulse signals accepted | 0 / 1 (0%) |

### Per-scenario output (`camera-ppg-1.3.0`)

| Scenario | Expected | Result |
|---|---:|---:|
| Clean 45 BPM | 45 | 45 |
| Clean 60 BPM | 60 | 60 |
| Clean 75 BPM | 75 | 75 |
| Clean 90 BPM | 90 | 90 |
| Clean 120 BPM | 120 | 121 |
| Clean 150 BPM | 150 | 150 |
| 8 Hz sampling | 75 | 75 |
| 12.1 Hz M31 warmup + drift (simulated) | 75 | 75 |
| 30 Hz sampling | 75 | 75 |
| Sampling jitter | 75 | 75 |
| Baseline drift | 75 | 75 |
| Slow brightness drift | 75 | 75 |
| Exposure-step clipping | 75 | Rejected |
| Added Gaussian noise | 75 | 75 |
| Lower pulse amplitude | 75 | 76 |
| Higher pulse amplitude | 75 | 75 |
| Missed beats | 75 | 75 |
| Extra oscillation | 75 | 76 |
| Irregular intervals | 75 | Rejected |
| Sustained motion burst | 75 | Rejected |
| Dropped-frame burst | 75 | Rejected |
| Low-amplitude invalid signal | 75 | Rejected |
| No-pulse invalid signal | None | Rejected |

This table reports outputs, not a clinical or device-level pass/fail. MAE,
bias, RMSE, and the ±5/±10 results use accepted reference-rate scenarios only;
rejections are reported separately and are not counted as accurate estimates.
The rates, exposure changes, noise, movement, and frame drops are generated
signals, not patient measurements. The exposure-step clipping,
irregular-interval, motion, dropped-frame, and low-amplitude scenarios were
rejected rather than yielding BPM values.

## Doctor-supervised real-world evaluation and paired-reference workflow

The project owner reports that a doctor examined Pulse estimates and compared
them with medical pulse-measurement equipment, with satisfactory results
reported. No paired readings, observation count, device model, measurement
conditions, or numerical analysis are included in this repository. Therefore
no accuracy metrics can be independently reported from that evaluation. This
owner account is not a clinical validation or medical-device certification.

The automated reference-analysis workflow below accepts actual, consented,
paired observations. No such dataset is currently retained in the repository.
To analyze one when available, prepare a local JSON array with these fields
per observation:

```json
[
  {
    "measuredAt": "<ISO-8601 timestamp>",
    "referenceBpm": 0,
    "estimatedBpm": 0,
    "signalQuality": "GOOD",
    "deviceModel": "<actual device model>",
    "conditions": "<actual matched measurement conditions>"
  }
]
```

The zeroes and angle-bracketed values above are schema placeholders, not
observations. Run:

```powershell
node --import tsx scripts/pulse-reference-analysis.ts <observations.json> [report.json]
```

The analysis reports observation count, absolute/relative differences, MAE,
bias, sample standard deviation, quality counts, and Bland–Altman limits of
agreement (`bias ± 1.96 × sample SD`) when at least two actual pairs are
available. It never manufactures reference results. A paired engineering
comparison is not clinical validation and does not establish medical-device
certification.
