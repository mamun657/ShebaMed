"use client";

import { useState } from "react";
import { Bell, Check, Clock3, Mail, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  ConfirmDialog,
  DemoBadge,
} from "@/components/ui/demo-kit";
import { Localize } from "@/lib/i18n";
import type { MedicationFixture } from "@/demo/medication-fixtures";

export function MedicationReminderPreview({
  medications,
  onMarkTaken,
  onSkip,
  onSnooze,
}: {
  medications: MedicationFixture[];
  onMarkTaken: (id: string) => void;
  onSkip: (id: string) => void;
  onSnooze: (id: string, minutes: number) => void;
}) {
  const nextDose =
    medications.find((medicine) => medicine.status === "Pending") ?? medications[0];
  const [preferences, setPreferences] = useState({
    "In-app": true,
    "Web Push": false,
    Email: false,
  });
  const [skipOpen, setSkipOpen] = useState(false);
  const [history, setHistory] = useState([
    "8:00 AM · Amlodipine · Marked taken (self-reported)",
    "Yesterday · Metformin · Snoozed 10 minutes",
  ]);

  function logAction(message: string) {
    setHistory((current) => [message, ...current]);
  }

  return (
    <Localize>
      <section className="med-reminder-grid">
      <article className="panel med-next-reminder">
        <div className="panel-heading">
          <div>
            <h2>Next reminder</h2>
            <p>
              Today ·{" "}
              {nextDose ? (
                <span className="medical-value">{nextDose.time}</span>
              ) : (
                "No upcoming dose"
              )}
            </p>
          </div>
          <DemoBadge kind="preview" />
        </div>
        <div className="med-reminder-highlight">
          <span className="round-icon">
            <Bell size={20} />
          </span>
          <div>
            <strong className="medical-value">
              {nextDose?.name} {nextDose?.strength}
            </strong>
            <small className="medical-value">
              {nextDose?.dosage} · {nextDose?.frequency}
            </small>
          </div>
        </div>
        {nextDose && (
          <>
            <Button
              className="full-width"
              onClick={() => {
                onMarkTaken(nextDose.id);
                logAction(`${nextDose.time} · ${nextDose.name} · Marked taken (self-reported)`);
              }}
            >
              <Check size={16} /> Mark as taken
            </Button>
            <div className="demo-actions">
              {[10, 30, 60].map((minutes) => (
                <Button
                  key={minutes}
                  variant="outline"
                  size="small"
                  onClick={() => {
                    onSnooze(nextDose.id, minutes);
                    logAction(`${nextDose.time} · ${nextDose.name} · Snoozed ${minutes} minutes`);
                  }}
                >
                  Snooze {minutes} min
                </Button>
              ))}
              <Button
                variant="outline"
                size="small"
                onClick={() => setSkipOpen(true)}
              >
                Skip dose
              </Button>
            </div>
            <ConfirmDialog
              open={skipOpen}
              title="Skip this dose?"
              description="Dose status is self-reported and is not independently verified."
              confirmLabel="Confirm skip"
              onConfirm={() => {
                onSkip(nextDose.id);
                logAction(`${nextDose.time} · ${nextDose.name} · Skipped (self-reported)`);
                setSkipOpen(false);
              }}
              onCancel={() => setSkipOpen(false)}
            />
          </>
        )}
      </article>
      <article className="panel med-preferences-panel">
        <div className="panel-heading">
          <div>
            <h2>Reminder preferences</h2>
            <p>Preview only · no system alerts are sent.</p>
          </div>
        </div>
        <div className="med-preference-list">
          {(["In-app", "Web Push", "Email"] as const).map((name) => (
            <label className="med-preference" key={name}>
              <span className="med-preference-icon">
                {name === "Email" ? (
                  <Mail size={17} />
                ) : name === "Web Push" ? (
                  <Smartphone size={17} />
                ) : (
                  <Bell size={17} />
                )}
              </span>
              <span>
                <strong>{name}</strong>
                <small>Preview Only</small>
              </span>
              <input
                type="checkbox"
                checked={preferences[name]}
                aria-label={`Preview-only ${name} preference`}
                onChange={(event) =>
                  setPreferences((current) => ({
                    ...current,
                    [name]: event.target.checked,
                  }))
                }
              />
            </label>
          ))}
        </div>
        <div className="med-channel-previews">
          <article>
            <strong>
              <Bell size={16} /> In-app reminder preview
            </strong>
            <p>It’s time for your scheduled demo medicine.</p>
          </article>
          <article>
            <strong>
              <Smartphone size={16} /> Web Push preview
            </strong>
            <p>Preview only · service worker and push delivery are not connected.</p>
          </article>
          <article>
            <strong>
              <Mail size={16} /> Email preview
            </strong>
            <p>Preview only · no email is sent.</p>
          </article>
        </div>
      </article>
      <article className="panel med-reminder-history">
        <div className="panel-heading">
          <div>
            <h2>Reminder history</h2>
            <p>Local demo activity only.</p>
          </div>
          <Clock3 size={18} />
        </div>
        <ul>
          {history.map((entry, index) => (
            <li className="medical-value" key={`${entry}-${index}`}>
              {entry}
            </li>
          ))}
        </ul>
      </article>
      </section>
    </Localize>
  );
}
