"use client";

import { useState } from "react";
import { Bell, Check, Clock3, Mail, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  ConfirmDialog,
  DemoBadge,
} from "@/components/ui/demo-kit";
import { Localize } from "@/lib/i18n";
import { getNextMedicationDose, type ScheduledMedicationDose } from "@/lib/demo-ui";

export function MedicationReminderPreview({
  doses,
  onMarkTaken,
  onSkip,
  onSnooze,
}: {
  doses: ScheduledMedicationDose[];
  onMarkTaken: (id: string) => void;
  onSkip: (id: string) => void;
  onSnooze: (id: string, minutes: number) => void;
}) {
  const nextDose = getNextMedicationDose(doses);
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
              {nextDose?.medicationName} {nextDose?.strength}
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
                logAction(`${nextDose.time} · ${nextDose.medicationName} · Marked taken (self-reported)`);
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
                    logAction(`${nextDose.time} · ${nextDose.medicationName} · Snoozed ${minutes} minutes`);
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
                logAction(`${nextDose.time} · ${nextDose.medicationName} · Skipped (self-reported)`);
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
          {(["In-app", "Web Push", "Email"] as const).map((name) => {
            const preferenceId = `med-preference-${name.toLowerCase().replace(/[\s-]/g, "")}`;
            return (
              <div className="med-preference" key={name}>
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
                  <strong id={preferenceId}>{name}</strong>
                  <small>Preview Only</small>
                </span>
                <button
                  type="button"
                  className="med-preference-switch"
                  role="switch"
                  aria-checked={preferences[name]}
                  aria-labelledby={preferenceId}
                  onClick={() =>
                    setPreferences((current) => ({
                      ...current,
                      [name]: !current[name],
                    }))
                  }
                >
                  <span aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
        <div className="med-channel-previews">
          <article className="med-channel-preview med-in-app-preview">
            <div className="med-preview-heading">
              <strong>
                <Bell size={16} /> In-app reminder preview
              </strong>
              <DemoBadge kind="preview" />
            </div>
            <p>Your scheduled demo dose is ready to review.</p>
          </article>
          <article className="med-channel-preview med-push-preview">
            <div className="med-preview-heading">
              <strong>
                <Smartphone size={16} /> Web Push preview
              </strong>
              <DemoBadge kind="preview" />
            </div>
            <div className="med-phone-alert">
              <div>
                <strong>ShebaMed</strong>
                <small>now · demo</small>
              </div>
              <strong>Medication reminder</strong>
              <p>Your scheduled demo dose is ready to review.</p>
            </div>
          </article>
          <article className="med-channel-preview med-email-preview">
            <div className="med-preview-heading">
              <strong>
                <Mail size={16} /> Email preview
              </strong>
              <DemoBadge kind="preview" />
            </div>
            <dl>
              <dt>From</dt>
              <dd className="medical-value">ShebaMed demo</dd>
              <dt>Subject</dt>
              <dd>Medication reminder</dd>
            </dl>
            <p>Your scheduled demo dose is ready to review.</p>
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
