"use client";

import { Button } from "@/components/ui/button";
import { DemoBadge } from "@/components/ui/demo-kit";
import { Localize } from "@/lib/i18n";

const steps = [
  "Place your finger over the rear camera.",
  "Cover the flash area; this preview will not activate a torch.",
  "Apply gentle pressure only.",
  "Keep your hand steady and comfortable.",
  "Continue for approximately 20–30 seconds.",
];

export function MeasurementGuide({ onStart }: { onStart: () => void }) {
  return (
    <Localize>
      <section className="panel pulse-guide">
      <div className="panel-heading">
        <div>
          <h2>How to measure your heart rate</h2>
          <p>Follow these steps for the simulated wellness flow.</p>
        </div>
        <DemoBadge kind="demo" />
      </div>
      <div className="pulse-guide-layout">
        <ol className="pulse-guide-steps">
          {steps.map((step, index) => (
            <li key={step}>
              <span>{index + 1}</span>
              <p>{step}</p>
            </li>
          ))}
        </ol>
        <div className="pulse-phone-illustration" aria-label="CSS illustration of a phone and fingertip">
          <div className="pulse-phone-camera" />
          <div className="pulse-finger">
            <span />
          </div>
          <span className="pulse-phone-label">Illustration only</span>
        </div>
      </div>
      <div className="notice">
        Stop if you feel uncomfortable. This demo does not measure a real pulse.
      </div>
      <Button onClick={onStart}>Start demo measurement</Button>
      </section>
    </Localize>
  );
}
