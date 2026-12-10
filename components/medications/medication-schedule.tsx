"use client";

import { AlarmClock, Check, ChevronLeft, ChevronRight, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, StatusBadge } from "@/components/ui/demo-kit";
import { Localize, translateTemplate, useI18n } from "@/lib/i18n";
import { addDays, maxSnoozes, snoozeOptions, type DoseView, type PrnMedicineView } from "@/lib/medadhere";
import { doseStatusLabels, formatDate, formatTime } from "./medadhere-format";

export interface ScheduleData {
  date: string;
  today: string;
  timezone: string;
  doses: DoseView[];
  prn: PrnMedicineView[];
}

export function MedicationSchedule({
  schedule,
  busyId,
  onDateChange,
  onRecord,
  onSnooze,
  onPrn,
  onCreatePlan,
}: {
  schedule: ScheduleData;
  busyId: string | null;
  onDateChange: (date: string) => void;
  onRecord: (dose: DoseView, status: "TAKEN" | "SKIPPED" | "PENDING") => void;
  onSnooze: (dose: DoseView, minutes: number) => void;
  onPrn: (medicine: PrnMedicineView) => void;
  onCreatePlan: () => void;
}) {
  const { locale } = useI18n();
  const isToday = schedule.date === schedule.today;
  const isFuture = schedule.date > schedule.today;
  const scheduled = schedule.doses.filter((dose) => !dose.prn);
  const prnTaken = schedule.doses.filter((dose) => dose.prn);

  return (
    <Localize>
      <section className="panel med-schedule">
        <div className="panel-heading">
          <div>
            <h2>{isToday ? "Today’s schedule" : "Medication schedule"}</h2>
            <p>{formatDate(schedule.date, locale, { dateStyle: "full" })}</p>
          </div>
          <div className="med-date-nav" role="group" aria-label="Choose schedule date">
            <Button
              type="button"
              variant="outline"
              size="small"
              aria-label="Previous day"
              onClick={() => onDateChange(addDays(schedule.date, -1))}
            >
              <ChevronLeft size={16} />
            </Button>
            <input
              type="date"
              aria-label="Schedule date"
              value={schedule.date}
              max={addDays(schedule.today, 31)}
              onChange={(event) => event.target.value && onDateChange(event.target.value)}
            />
            <Button
              type="button"
              variant="outline"
              size="small"
              aria-label="Next day"
              onClick={() => onDateChange(addDays(schedule.date, 1))}
            >
              <ChevronRight size={16} />
            </Button>
            {!isToday && (
              <Button type="button" variant="ghost" size="small" onClick={() => onDateChange(schedule.today)}>
                Today
              </Button>
            )}
          </div>
        </div>
        <p className="med-self-report">Dose status is self-reported by you and is not verified by a clinician.</p>
        {scheduled.length === 0 ? (
          <EmptyState
            title="No scheduled doses on this day"
            description="Create a medication plan with exact dose times to see your schedule here."
          >
            <Button type="button" onClick={onCreatePlan}>
              Create medication plan
            </Button>
          </EmptyState>
        ) : (
          <ul className="med-dose-list">
            {scheduled.map((dose) => {
              const time = formatTime(dose.scheduledAt, dose.timezone, locale);
              const busy = busyId === dose.id;
              const pending = dose.status === "PENDING";
              const canSnooze = isToday && pending && dose.displayStatus !== "MISSED" && dose.snoozeCount < maxSnoozes;
              return (
                <li key={dose.id} data-dose-id={dose.id}>
                  <article className="med-card" aria-label={`${dose.name} ${time}`} data-status={dose.displayStatus}>
                    <div className="med-card-main">
                      <span className="med-dose-time">{time}</span>
                      <div>
                        <h3 className="medical-content">
                          {dose.name} <span className="med-strength">{dose.strength}</span>
                        </h3>
                        <p className="medical-content">
                          {dose.dosage}
                          {dose.route ? ` · ${dose.route}` : ""}
                        </p>
                        <p className="med-plan-name">
                          <span className="medical-content">{dose.planName}</span>
                        </p>
                        {dose.instructions && <p className="medical-content">{dose.instructions}</p>}
                        {dose.displayStatus === "SNOOZED" && dose.snoozedUntil && (
                          <p className="med-meta">
                            {translateTemplate("Snoozed until {time}", { time: formatTime(dose.snoozedUntil, dose.timezone, locale) }, locale)}
                          </p>
                        )}
                        {dose.recordedAt && (
                          <p className="med-meta">
                            {translateTemplate("Self-reported at {time}", { time: formatTime(dose.recordedAt, dose.timezone, locale) }, locale)}
                          </p>
                        )}
                      </div>
                      <StatusBadge status={doseStatusLabels[dose.displayStatus]} />
                    </div>
                    {!isFuture && (
                      <div className="med-card-actions">
                        {pending ? (
                          <>
                            <Button type="button" size="small" disabled={busy} onClick={() => onRecord(dose, "TAKEN")}>
                              <Check size={16} /> Mark as taken
                            </Button>
                            <Button type="button" variant="outline" size="small" disabled={busy} onClick={() => onRecord(dose, "SKIPPED")}>
                              <X size={16} /> Skip dose
                            </Button>
                          </>
                        ) : (
                          <>
                            <Button
                              type="button"
                              variant="outline"
                              size="small"
                              disabled={busy}
                              onClick={() => onRecord(dose, dose.status === "TAKEN" ? "SKIPPED" : "TAKEN")}
                            >
                              {dose.status === "TAKEN" ? "Change to skipped" : "Change to taken"}
                            </Button>
                            <Button type="button" variant="ghost" size="small" disabled={busy} onClick={() => onRecord(dose, "PENDING")}>
                              <RotateCcw size={16} /> Clear entry
                            </Button>
                          </>
                        )}
                        {canSnooze && (
                          <div className="med-snooze-group" role="group" aria-label="Snooze reminder">
                            <AlarmClock size={16} aria-hidden="true" />
                            {snoozeOptions.map((minutes) => (
                              <Button
                                key={minutes}
                                type="button"
                                variant="ghost"
                                size="small"
                                disabled={busy}
                                aria-label={translateTemplate("Snooze {minutes} minutes", { minutes }, locale)}
                                onClick={() => onSnooze(dose, minutes)}
                              >
                                {translateTemplate("{minutes} min", { minutes }, locale)}
                              </Button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                </li>
              );
            })}
          </ul>
        )}
        {isToday && schedule.prn.length > 0 && (
          <section className="med-prn" aria-labelledby="med-prn-heading">
            <h3 id="med-prn-heading">As-needed medicines</h3>
            <ul className="med-dose-list">
              {schedule.prn.map((medicine) => (
                <li key={`${medicine.planId}-${medicine.medicineId}`} className="med-card">
                  <div className="med-card-main">
                    <div>
                      <h4 className="medical-content">
                        {medicine.name} <span className="med-strength">{medicine.strength}</span>
                      </h4>
                      <p className="medical-content">{medicine.dosage}</p>
                    </div>
                    <Button type="button" size="small" onClick={() => onPrn(medicine)}>
                      Record dose taken
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
            {prnTaken.length > 0 && (
              <ul className="med-prn-log">
                {prnTaken.map((dose) => (
                  <li key={dose.id}>
                    <span className="medical-content">{dose.name}</span>{" "}
                    {translateTemplate("taken at {time}", { time: formatTime(dose.scheduledAt, dose.timezone, locale) }, locale)}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </section>
    </Localize>
  );
}
