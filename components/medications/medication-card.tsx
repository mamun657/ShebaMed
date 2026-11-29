"use client";

import { useState } from "react";
import { Check, Clock3, Eye, MoreHorizontal, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  ConfirmDialog,
  DemoBadge,
  Modal,
  StatusBadge,
} from "@/components/ui/demo-kit";
import { Localize } from "@/lib/i18n";
import type {
  MedicationFixture,
  MedicationStatus,
} from "@/demo/medication-fixtures";

export function MedicationCard({
  medication,
  onStatusChange,
  onSnooze,
}: {
  medication: MedicationFixture;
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
          <span className="medical-value">{medication.name}</span>{" "}
          <span className="medical-value">{medication.strength}</span>
        </h3>
        <p className="medical-value">
          {medication.dosage} · {medication.frequency} · {medication.durationDays} days
        </p>
        <small className="medical-value">
          {medication.time} · {medication.source}
        </small>
        <small className="medical-value">{medication.instructions}</small>
      </div>
      <div className="med-card-status">
        <StatusBadge status={medication.status} />
        <span className="demo-status-note">Self-reported</span>
      </div>
      <div className="med-card-actions">
        {medication.status !== "Taken" && (
          <Button
            size="small"
            onClick={() => onStatusChange(medication.id, "Taken")}
          >
            <Check size={16} /> Mark as taken
          </Button>
        )}
        <div className="med-action-menu">
          <Button
            variant="outline"
            size="small"
            aria-expanded={snoozeMenuOpen}
            aria-label={`Snooze ${medication.name}`}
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
                    onSnooze(medication.id, minutes);
                    setSnoozeMenuOpen(false);
                  }}
                >
                  {minutes} min
                </button>
              ))}
            </div>
          )}
        </div>
        {medication.status !== "Skipped" && (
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
          aria-label={`View ${medication.name} details`}
          onClick={() => setDetailsOpen(true)}
        >
          <Eye size={16} /> View details
        </Button>
        <button
          type="button"
          className="demo-icon-button med-more-button"
          aria-label={`More options for ${medication.name}`}
          title="View details"
          onClick={() => setDetailsOpen(true)}
        >
          <MoreHorizontal size={18} />
        </button>
      </div>
      <ConfirmDialog
        open={skipOpen}
        title="Mark dose as skipped?"
        description="This demo status is self-reported and is not independently verified."
        confirmLabel="Mark as skipped"
        onConfirm={() => {
          onStatusChange(medication.id, "Skipped");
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
            {medication.name} {medication.strength}
          </dd>
          <dt>Dosage and frequency</dt>
          <dd className="medical-value">
            {medication.dosage} · {medication.frequency}
          </dd>
          <dt>Schedule and duration</dt>
          <dd className="medical-value">
            {medication.times.join(", ")} · {medication.durationDays} days
          </dd>
          <dt>Prescription source</dt>
          <dd className="medical-value">{medication.source}</dd>
          <dt>Status</dt>
          <dd>{medication.status} · self-reported, not verified</dd>
        </dl>
      </Modal>
      </article>
    </Localize>
  );
}
