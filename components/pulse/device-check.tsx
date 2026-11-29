"use client";

import { useState } from "react";
import { Check, CircleAlert, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DemoBadge } from "@/components/ui/demo-kit";
import { Localize } from "@/lib/i18n";

const checks = [
  ["Camera support", "Supported in this simulation"],
  ["Torch support", "Simulated only · no torch is accessed"],
  ["Browser compatibility", "Compatible for this preview"],
  ["HTTPS availability", "Secure-context check is simulated"],
  ["Device readiness", "Ready for demo mode"],
];

export function DeviceCheck({
  onContinue,
}: {
  onContinue: () => void;
}) {
  const [unsupported, setUnsupported] = useState(false);
  return (
    <Localize>
      <section className="panel pulse-device-check">
      <div className="panel-heading">
        <div>
          <h2>Device compatibility</h2>
          <p>No camera, torch, or browser sensor is accessed.</p>
        </div>
        <DemoBadge kind="demo" />
      </div>
      <div className="pulse-check-list">
        {checks.map(([label, description]) => (
          <div className="pulse-check-row" key={label}>
            <span className="pulse-check-icon">
              {unsupported ? (
                <CircleAlert size={19} />
              ) : (
                <Check size={19} />
              )}
            </span>
            <span>
              <strong>{label}</strong>
              <small>{unsupported ? "Not available in this simulated device." : description}</small>
            </span>
          </div>
        ))}
      </div>
      <div className={unsupported ? "error" : "notice"}>
        <ShieldCheck size={18} />
        {unsupported
          ? "This simulated device cannot continue. Review the compatibility guidance and try a supported device."
          : "Compatibility results are illustrative. The measurement is simulated."}
      </div>
      <label className="med-checkbox-label pulse-unsupported-toggle">
        <input
          type="checkbox"
          checked={unsupported}
          onChange={(event) => setUnsupported(event.target.checked)}
        />
        Simulate unsupported device
      </label>
      <Button disabled={unsupported} title={unsupported ? "A compatible device is required to continue." : undefined} onClick={onContinue}>
        Continue
      </Button>
      </section>
    </Localize>
  );
}
