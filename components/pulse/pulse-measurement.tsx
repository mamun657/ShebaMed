"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { DemoBadge } from "@/components/ui/demo-kit";
import { Localize } from "@/lib/i18n";
import { WaveformPreview } from "./waveform-preview";

export function PulseMeasurement({
  durationSeconds = 30,
  onComplete,
  onCancel,
}: {
  durationSeconds?: number;
  onComplete: (measuredAt: string) => void;
  onCancel: () => void;
}) {
  const [remaining, setRemaining] = useState(durationSeconds);
  const progress = ((durationSeconds - remaining) / durationSeconds) * 100;

  useEffect(() => {
    const interval = window.setInterval(() => {
      setRemaining((current) => {
        if (current <= 1) {
          window.clearInterval(interval);
          onComplete(new Date().toISOString());
          return 0;
        }
        return current - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [onComplete]);

  return (
    <Localize>
      <section className="panel pulse-measurement">
      <div className="panel-heading">
        <div>
          <h2>Measuring heart rate…</h2>
          <p>Keep your hand steady during the simulated countdown.</p>
        </div>
        <DemoBadge kind="demo" />
      </div>
      <div className="pulse-measure-layout">
        <div
          className="pulse-progress-ring"
          role="img"
          aria-label={`${Math.round(progress)}% complete, ${remaining} seconds remaining`}
          style={{ "--pulse-progress": `${progress}%` } as React.CSSProperties}
        >
          <strong>
            <span className="medical-value">{remaining}</span>
            <span translate="no">s</span>
          </strong>
          <small>remaining</small>
        </div>
        <div className="pulse-waveform-wrap">
          <WaveformPreview />
          <div className="pulse-signal-quality">
            <span className="badge good">Good signal · simulated</span>
            <div aria-hidden="true"><i /><i /><i /><i /><i /></div>
          </div>
        </div>
        <div className="pulse-finger-guidance">
          Place your finger gently over the camera area in the illustration.
          No camera is used.
        </div>
      </div>
      <progress
        className="pulse-measure-progress"
        max={durationSeconds}
        value={durationSeconds - remaining}
        aria-label="Measurement progress"
      />
      <p className="notice pulse-simulated-label">
        Demo Mode: simulated signal — camera is not used
      </p>
      <Button variant="outline" onClick={onCancel}>Cancel measurement</Button>
      </section>
    </Localize>
  );
}
