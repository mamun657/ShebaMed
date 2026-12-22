# Camera PPG benchmark report

## Status

The committed JSON result is a historical snapshot generated with algorithm
version `camera-ppg-1.0.0`. On 22 December 2026 the deterministic benchmark was
rerun against the current `camera-ppg-1.1.0` code; it produced the same summary
metrics shown below. The historical JSON was not overwritten.

| Validation layer | Status |
|---|---|
| Synthetic algorithm verification | PASS |
| Doctor-supervised real-world evaluation | Reported by project owner; numerical data not documented |
| Physical-device engineering validation | Owner-reported evaluation; device details and reproducible evidence not retained |
| Paired reference-device comparison | No paired dataset or numerical analysis available for independent verification |
| Clinical validation / certification | NOT VERIFIED |

## Reproducible algorithm benchmark

Command:

```powershell
node --import tsx scripts/pulse-benchmark.ts --out=scripts/pulse-bench-results/synthetic-baseline.json
```

The runner creates deterministic 30-second camera-like RGB sample series with
known pulse rates, sampling-rate changes, timestamp jitter, baseline drift,
noise, missed beats, an extra oscillation, movement, dropped frames, low
amplitude, and a no-pulse invalid signal. It runs the production signal analyzer
and writes machine-readable JSON to
[`scripts/pulse-bench-results/synthetic-baseline.json`](./scripts/pulse-bench-results/synthetic-baseline.json).

### Results

| Measure | Observed |
|---|---:|
| Expected-rate scenarios | 16 |
| Accepted expected-rate scenarios | 13 |
| Rejected expected-rate scenarios | 3 / 16 (18.75%) |
| MAE among accepted expected-rate scenarios | 0.46 BPM |
| Mean error (estimate − known rate) | +0.31 BPM |
| RMSE among accepted expected-rate scenarios | 0.68 BPM |
| Within ±5 BPM among accepted scenarios | 13 / 13 (100%) |
| Within ±10 BPM among accepted scenarios | 13 / 13 (100%) |
| Invalid no-pulse signals accepted | 0 / 1 (0%) |

### Per-scenario output

| Scenario | Expected | Result | Status |
|---|---:|---:|---|
| Clean 45 BPM | 45 | 45 | PASS |
| Clean 60 BPM | 60 | 60 | PASS |
| Clean 75 BPM | 75 | 76 | PASS |
| Clean 90 BPM | 90 | 89 | PASS |
| Clean 120 BPM | 120 | 121 | PASS |
| Clean 150 BPM | 150 | 150 | PASS |
| 8 Hz sampling | 75 | 75 | PASS |
| 30 Hz sampling | 75 | 75 | PASS |
| Sampling jitter | 75 | 75 | PASS |
| Baseline drift | 75 | 76 | PASS |
| Added Gaussian noise | 75 | 75 | PASS |
| Missed beats | 75 | 76 | PASS |
| Extra oscillation | 75 | 76 | PASS |
| Sustained motion burst | 75 | Rejected | PASS |
| Dropped-frame burst | 75 | Rejected | PASS |
| Low-amplitude signal | 75 | Rejected | PASS |
| No-pulse invalid signal | None | Rejected | PASS |

`PASS` here means the deterministic synthetic case met its benchmark
expectation. For valid-rate cases, the benchmark expects an accepted value
within ±5 BPM; for artifact/invalid cases, it expects rejection. The rates,
noise, motion, and frame drops are generated signals, not patient measurements.
The MAE/bias/RMSE are calculated only for accepted expected-rate cases; the
rejected-rate metric separately includes accepted-but-unreliable scenarios.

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
