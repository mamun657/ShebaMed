"use client";

import { HeartPulse, RotateCcw, Save, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Localize } from "@/lib/i18n";
import type { PulseCaptureResult } from "./use-camera-ppg";

export function PulseResult({
  result,
  saveState,
  saveError,
  savedId,
  onSave,
  onMeasureAgain,
}: {
  result: PulseCaptureResult;
  saveState: "idle" | "saving" | "saved";
  saveError: string;
  savedId: string;
  onSave: () => void;
  onMeasureAgain: () => void;
}) {
  const measuredAt = new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(result.measuredAt));

  return (
    <Localize>
    <section className="pulse-result panel">
      <div className="pulse-session-heading">
        <div>
          <h2>Measurement result</h2>
          <p>Actual camera-derived technical estimate. This is not a clinical diagnosis.</p>
        </div>
        <span className="pulse-private-tag"><ShieldCheck size={16} /> Camera released</span>
      </div>
      <div className="pulse-result-value">
        <span className="pulse-result-icon"><HeartPulse size={27} /></span>
        <strong>{result.bpm}<small> BPM</small></strong>
        <span className="pulse-result-quality">Good signal quality</span>
      </div>
      <dl className="pulse-result-details">
        <dt>Measured at</dt><dd>{measuredAt}</dd>
        <dt>Duration</dt><dd>{result.durationSeconds} seconds</dd>
        <dt>Status</dt><dd>Measurement completed · Technical wellness estimate</dd>
        <dt>Valid pulse intervals</dt><dd>{result.qualityMetrics.validIntervals}</dd>
        <dt>Sampling rate</dt><dd>{result.qualityMetrics.sampleRateHz.toFixed(1)} frames/second</dd>
        <dt>Algorithm</dt><dd>{result.algorithmVersion}</dd>
        <dt>Method</dt>
        <dd>
          {result.illuminationMode === "AMBIENT"
            ? "Smartphone camera PPG · ambient-light fallback (browser processed)"
            : "Smartphone camera PPG · torch-assisted (browser processed)"}
        </dd>
      </dl>
      <p className="pulse-result-disclaimer">
        Camera PPG is sensitive to device, movement, exposure, skin contact, and browser behavior. Do not use this estimate for diagnosis, treatment, or emergency decisions.
      </p>
      {saveError ? <p className="pulse-capture-error" role="alert">{saveError}</p> : null}
      {saveState === "saved" ? (
        <p className="pulse-save-confirmation" role="status">Saved to your private pulse history · {savedId}</p>
      ) : null}
      <div className="pulse-session-actions">
        <Button onClick={onSave} disabled={saveState !== "idle"}>
          <Save size={16} />
          {saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved" : "Save measurement"}
        </Button>
        <Button variant="outline" onClick={onMeasureAgain}>
          <RotateCcw size={16} /> Measure again
        </Button>
      </div>
    </section>
    </Localize>
  );
}
