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
import {
  Localize,
  translate,
  translateTemplate,
  useI18n,
} from "@/lib/i18n";
import type { MedicationStatus } from "@/demo/medication-fixtures";
import {
  formatDemoDate,
  type ScheduledMedicationDose,
} from "@/lib/demo-ui";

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
  const { locale } = useI18n();
  const [sourceName, sourceDetail] = dose.source.split(" · ");
  const sourceValue =
    sourceName === "Demo prescription" && sourceDetail
      ? formatDemoDate(sourceDetail)
      : sourceDetail;
  const sourceLabel = sourceValue
    ? `${translate(sourceName, locale)} · ${sourceValue}`
    : translate(sourceName, locale);
  const dosage = translate(dose.dosage, locale);
  const frequency = translate(dose.frequency, locale);
  const duration =
    dose.durationDays === 0
      ? translate("Ongoing", locale)
      : translateTemplate(
          "{days} days",
          { days: dose.durationDays },
          locale,
        );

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
        <p>
          {dosage} · {frequency} · {duration}
        </p>
        <small>
          {translate(dose.timeOfDay, locale)} · {dose.time} · {sourceLabel}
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
              aria-label={translateTemplate(
                "Snooze {medicine}",
                { medicine: dose.medicationName },
                locale,
              )}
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
            aria-label={translateTemplate(
              "View {medicine} details",
              { medicine: dose.medicationName },
              locale,
            )}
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
          <dd>
            {dosage} · {frequency}
          </dd>
          <dt>Schedule and duration</dt>
          <dd>
            {translate(dose.timeOfDay, locale)} {translate("at", locale)}{" "}
            {dose.time} · {duration}
          </dd>
          <dt>Prescription source</dt>
          <dd>{sourceLabel}</dd>
          <dt>Status</dt>
          <dd>
            {translate(dose.status, locale)} ·{" "}
            {translate("self-reported, not verified", locale)}
          </dd>
        </dl>
      </Modal>
      </article>
    </Localize>
  );
}
