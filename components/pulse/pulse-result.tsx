"use client";

import { HeartPulse, Save, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DemoBadge } from "@/components/ui/demo-kit";
import { Localize } from "@/lib/i18n";
import { pulseMeasurementFixtures } from "@/demo/pulse-fixtures";
import { formatDemoDateTime } from "@/lib/demo-ui";

export function PulseResult({
  measuredAt,
  onMeasureAgain,
  onSavePreview,
}: {
  measuredAt: string;
  onMeasureAgain: () => void;
  onSavePreview: () => void;
}) {
  const sample = pulseMeasurementFixtures[0];
  const dateLabel = formatDemoDateTime(measuredAt);
  return (
    <Localize>
      <section className="panel pulse-result">
      <div className="panel-heading">
        <div>
          <h2>Measurement result</h2>
          <p>This sample is synthetic and is not a clinical measurement.</p>
        </div>
        <DemoBadge kind="demo" />
      </div>
      <div className="pulse-result-warning">DEMO RESULT — NOT A REAL MEASUREMENT</div>
      <div className="pulse-result-value">
        <span className="round-icon"><HeartPulse size={25} /></span>
        <strong className="medical-value">{sample.bpm} <small>BPM</small></strong>
        <span className="badge good">
          Signal quality:{" "}
          <span className="medical-value">
            {sample.signalQuality.replace(/Quality$/, "")}
          </span>{" "}
          quality · synthetic
        </span>
      </div>
      <dl className="demo-detail-list pulse-result-details">
        <dt>Measurement duration</dt>
        <dd>30 seconds (demo countdown)</dd>
        <dt>Measured at</dt>
        <dd className="medical-value">{dateLabel}</dd>
        <dt>Measurement type</dt>
        <dd>Fictional wellness estimate · not clinically validated</dd>
      </dl>
      <div className="demo-actions">
        <Button variant="outline" onClick={onSavePreview}>
          <Save size={16} /> Save to medical timeline
        </Button>
        <Button onClick={onMeasureAgain}>
          <RotateCcw size={16} /> Measure again
        </Button>
      </div>
      </section>
    </Localize>
  );
}
