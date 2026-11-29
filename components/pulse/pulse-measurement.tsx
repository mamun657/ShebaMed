"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { DemoBadge } from "@/components/ui/demo-kit";
import { Localize, translate, useI18n } from "@/lib/i18n";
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
  const { locale } = useI18n();
  const [remaining, setRemaining] = useState(durationSeconds);
  const completionCalled = useRef(false);
  const progress = durationSeconds
    ? ((durationSeconds - remaining) / durationSeconds) * 100
    : 100;
  const elapsed = durationSeconds - remaining;
  const quality = elapsed < 5 ? "Weak" : elapsed < 10 ? "Fair" : "Good";
  const litBars = quality === "Weak" ? 2 : quality === "Fair" ? 3 : 5;

  useEffect(() => {
    if (remaining === 0) return;
    const timeout = window.setTimeout(
      () => setRemaining((current) => Math.max(0, current - 1)),
      1000,
    );
    return () => window.clearTimeout(timeout);
  }, [remaining]);

  useEffect(() => {
    if (remaining !== 0 || completionCalled.current) return;
    completionCalled.current = true;
    onComplete(new Date().toISOString());
  }, [onComplete, remaining]);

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
          <div className={`pulse-signal-quality signal-${quality.toLowerCase()}`}>
            <span className={`badge ${quality === "Weak" ? "warn" : quality === "Fair" ? "info" : "good"}`}>
              <span className="medical-value">{translate(quality, locale)}</span>{" "}
              signal · simulated
            </span>
            <div aria-hidden="true">
              {Array.from({ length: 5 }, (_, index) => (
                <i className={index < litBars ? "active" : ""} key={index} />
              ))}
            </div>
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
