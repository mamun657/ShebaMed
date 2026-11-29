"use client";

import { useState } from "react";
import { Check, Clock3, Eye, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  ConfirmDialog,
  DemoBadge,
  Modal,
  StatusBadge,
} from "@/components/ui/demo-kit";
import { Localize } from "@/lib/i18n";
import type { MedicationStatus } from "@/demo/medication-fixtures";
import type { ScheduledMedicationDose } from "@/lib/demo-ui";

export function MedicationCard({
  dose,
  onStatusChange,
  onSnooze,
}: {
  dose: ScheduledMedicationDose;
  onStatusChange: (id: string, status: MedicationStatus) => void;
  onSnooze: (id: string, minutes: number) => void;
}) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [skipOpen, setSkipOpen] = useState(false);
  const [snoozeMenuOpen, setSnoozeMenuOpen] = useState(false);

  return (
    <Localize>
      <article className="med-card">
      <span className="round-icon med-pill-icon">
        <span aria-hidden="true" translate="no">Rx</span>
      </span>
      <div className="med-card-copy">
        <h3>
          <span className="medical-value">{dose.medicationName}</span>{" "}
          <span className="medical-value">{dose.strength}</span>
        </h3>
        <p className="medical-value">
          {dose.dosage} · {dose.frequency} · {dose.durationDays} days
        </p>
        <small className="medical-value">
          {dose.timeOfDay} · {dose.time} · {dose.source}
        </small>
        <small className="medical-value">{dose.instructions}</small>
      </div>
      <div className="med-card-status">
        <StatusBadge status={dose.status} />
        <span className="demo-status-note">Self-reported</span>
      </div>
      <div className="med-card-actions">
        {dose.status !== "Taken" && (
          <Button
            className="med-primary-dose-action"
            size="small"
            onClick={() => onStatusChange(dose.id, "Taken")}
          >
            <Check size={16} /> Mark as taken
          </Button>
        )}
        <div className="med-secondary-dose-actions">
          <div className="med-action-menu">
            <Button
              variant="outline"
              size="small"
              aria-expanded={snoozeMenuOpen}
              aria-label={`Snooze ${dose.medicationName}`}
              onClick={() => setSnoozeMenuOpen((open) => !open)}
            >
              <Clock3 size={15} /> Snooze
            </Button>
            {snoozeMenuOpen && (
              <div className="med-snooze-menu" role="group" aria-label="Snooze duration">
                {[10, 30, 60].map((minutes) => (
                  <button
                    key={minutes}
                    type="button"
                    onClick={() => {
                      onSnooze(dose.id, minutes);
                      setSnoozeMenuOpen(false);
                    }}
                  >
                    {minutes} min
                  </button>
                ))}
              </div>
            )}
          </div>
          {dose.status !== "Skipped" && (
            <Button
              variant="outline"
              size="small"
              onClick={() => setSkipOpen(true)}
            >
              <X size={15} /> Mark as skipped
            </Button>
          )}
          <Button
            variant="ghost"
            size="small"
            aria-label={`View ${dose.medicationName} details`}
            onClick={() => setDetailsOpen(true)}
          >
            <Eye size={16} /> View details
          </Button>
        </div>
      </div>
      <ConfirmDialog
        open={skipOpen}
        title="Mark dose as skipped?"
        description="This demo status is self-reported and is not independently verified."
        confirmLabel="Mark as skipped"
        onConfirm={() => {
          onStatusChange(dose.id, "Skipped");
          setSkipOpen(false);
        }}
        onCancel={() => setSkipOpen(false)}
      />
      <Modal
        open={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        title="Medication details"
      >
        <DemoBadge kind="demo" />
        <dl className="demo-detail-list">
          <dt>Medicine</dt>
          <dd className="medical-value">
            {dose.medicationName} {dose.strength}
          </dd>
          <dt>Dosage and frequency</dt>
          <dd className="medical-value">
            {dose.dosage} · {dose.frequency}
          </dd>
          <dt>Schedule and duration</dt>
          <dd className="medical-value">
            {dose.timeOfDay} at {dose.time} · {dose.durationDays} days
          </dd>
          <dt>Prescription source</dt>
          <dd className="medical-value">{dose.source}</dd>
          <dt>Status</dt>
          <dd>{dose.status} · self-reported, not verified</dd>
        </dl>
      </Modal>
      </article>
    </Localize>
  );
}
