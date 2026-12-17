"use client";

import { Moon, Plus, Sunrise, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, StatusBadge } from "@/components/ui/demo-kit";
import type { LoadFailure } from "./medadhere-format";
import { Localize, translate, translateTemplate, useI18n } from "@/lib/i18n";
import { timeSlotOf, timeSlots, type DoseView, type MedicationOverview, type PrnMedicineView, type TimeSlot } from "@/lib/medadhere";
import { doseStatusLabels, formatClock, formatDate, formatTime } from "./medadhere-format";

export interface ScheduleData {
  date: string;
  today: string;
  timezone: string;
  doses: DoseView[];
  prn: PrnMedicineView[];
}

const slotLabels: Record<TimeSlot, string> = {
  MORNING: "Morning",
  AFTERNOON: "Afternoon",
  NIGHT: "Night",
};

const slotIcons: Record<TimeSlot, typeof Sunrise> = {
  MORNING: Sunrise,
  AFTERNOON: Sun,
  NIGHT: Moon,
};

function nextDoseLine(next: NonNullable<MedicationOverview["nextDose"]>, today: string, timezone: string, locale: "en" | "bn") {
  const name = `${next.name} ${next.strength}`.trim();
  if (next.snoozed)
    return `${name} · ${translateTemplate("Snoozed until {time}", { time: formatTime(next.remindAt, timezone, locale) }, locale)}`;
  const tomorrow = (() => {
    const parsed = new Date(`${today}T00:00:00Z`);
    return new Date(parsed.getTime() + 86400000).toISOString().slice(0, 10);
  })();
  const when =
    next.scheduledDate === today
      ? translate("Today", locale)
      : next.scheduledDate === tomorrow
        ? translate("Tomorrow", locale)
        : formatDate(next.scheduledDate, locale);
  return `${name} · ${when} · ${formatTime(next.remindAt, timezone, locale)}`;
}

export function TodayMedicines({
  schedule,
  overview,
  overviewLoading,
  overviewFailure,
  onRetryOverview,
  busyId,
  onRecord,
  onSnooze,
  onPrn,
  onAdd,
  onBackToToday,
  reminderCard,
}: {
  schedule: ScheduleData;
  overview: MedicationOverview | null;
  overviewLoading: boolean;
  overviewFailure: LoadFailure | null;
  onRetryOverview: () => void;
  busyId: string | null;
  onRecord: (dose: DoseView, status: "TAKEN" | "SKIPPED" | "PENDING") => void;
  onSnooze: (dose: DoseView) => void;
  onPrn: (medicine: PrnMedicineView) => void;
  onAdd: () => void;
  onBackToToday: () => void;
  reminderCard?: React.ReactNode;
}) {
  const { locale } = useI18n();
  const isToday = schedule.date === schedule.today;
  const canRecord = schedule.date <= schedule.today;
  const scheduled = schedule.doses.filter((dose) => !dose.prn);
  const prnTaken = schedule.doses.filter((dose) => dose.prn);
  const taken = scheduled.filter((dose) => dose.status === "TAKEN").length;
  const next = overview?.nextDose ?? null;

  return (
    <Localize>
      <section className="panel med-today">
        <div className="panel-heading">
          <div>
            <h2>{isToday ? "Today’s Medicines" : formatDate(schedule.date, locale)}</h2>
            <p>{formatDate(schedule.date, locale, { dateStyle: "full" })}</p>
          </div>
          {!isToday && (
            <Button type="button" variant="outline" size="small" onClick={onBackToToday}>
              Back to today
            </Button>
          )}
        </div>
        {isToday && (
          <p className="med-progress" role="status">
            {translateTemplate("{taken} of {total} medicines taken today", { taken, total: scheduled.length }, locale)}
          </p>
        )}
        {isToday && (
          <div className="med-next-line">
            <strong>Next medicine: </strong>
            {next ? (
              <span className="medical-content">{nextDoseLine(next, schedule.today, schedule.timezone, locale)}</span>
            ) : overviewLoading || (!overview && !overviewFailure) ? (
              translate("Checking upcoming medicines…", locale)
            ) : overviewFailure ? (
              <span role="alert">
                {overviewFailure.message}{" "}
                <Button type="button" variant="outline" size="small" onClick={onRetryOverview}>
                  Try again
                </Button>
              </span>
            ) : (
              translate("No more medicines scheduled.", locale)
            )}
            {next && overviewFailure && (
              <span className="med-muted" role="alert">
                {" "}{overviewFailure.message}{" "}
                <Button type="button" variant="outline" size="small" onClick={onRetryOverview}>
                  Try again
                </Button>
              </span>
            )}
          </div>
        )}
        {scheduled.length === 0 && schedule.prn.length === 0 ? (
          <EmptyState title="No medicines for today" description="Add a medicine to build today’s schedule.">
            <Button type="button" onClick={onAdd}>
              <Plus size={16} /> Add Medicine
            </Button>
          </EmptyState>
        ) : (
          timeSlots.map((slot) => {
            const doses = scheduled.filter((dose) => timeSlotOf(dose.scheduledTime) === slot);
            const Icon = slotIcons[slot];
            return (
              <section className="med-slot" key={slot} aria-labelledby={`med-slot-${slot}`}>
                <h3 id={`med-slot-${slot}`} className="med-slot-heading">
                  <Icon size={18} aria-hidden="true" /> {slotLabels[slot]}
                </h3>
                {doses.length === 0 ? (
                  <p className="med-muted med-slot-empty">No medicine</p>
                ) : (
                  <ul className="med-dose-list">
                    {doses.map((dose) => {
                      const pending = dose.status === "PENDING";
                      const busy = busyId === dose.id;
                      return (
                        <li key={dose.id} data-dose-id={dose.id}>
                          <article className="med-card" aria-label={`${dose.name} ${formatClock(dose.scheduledTime, locale)}`} data-status={dose.displayStatus}>
                            <div className="med-card-main">
                              <div>
                                <h3 className="medical-content">
                                  {dose.name} <span className="med-strength">{dose.strength}</span>
                                </h3>
                                {dose.dosage && <p className="medical-content">{dose.dosage}</p>}
                                <p className="med-dose-time">{formatClock(dose.scheduledTime, locale)}</p>
                                {dose.displayStatus === "SNOOZED" && dose.snoozedUntil && (
                                  <p className="med-meta">
                                    {translateTemplate("Snoozed until {time}", { time: formatTime(dose.snoozedUntil, dose.timezone, locale) }, locale)}
                                  </p>
                                )}
                              </div>
                              <StatusBadge status={doseStatusLabels[dose.displayStatus]} />
                            </div>
                            {canRecord && (
                              <div className="med-card-actions">
                                {pending ? (
                                  <>
                                    <Button type="button" disabled={busy} onClick={() => onRecord(dose, "TAKEN")}>
                                      Mark as Taken
                                    </Button>
                                    <Button type="button" variant="ghost" size="small" disabled={busy} onClick={() => onRecord(dose, "SKIPPED")}>
                                      Skip
                                    </Button>
                                    <Button type="button" variant="outline" size="small" disabled={busy} onClick={() => onSnooze(dose)}>
                                      Snooze 10 minutes
                                    </Button>
                                  </>
                                ) : (
                                  <Button type="button" variant="ghost" size="small" disabled={busy} onClick={() => onRecord(dose, "PENDING")}>
                                    Undo
                                  </Button>
                                )}
                              </div>
                            )}
                          </article>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })
        )}
        {isToday && schedule.prn.length > 0 && (
          <section className="med-prn" aria-labelledby="med-prn-heading">
            <h3 id="med-prn-heading" className="med-slot-heading">
              As-needed medicines
            </h3>
            <ul className="med-dose-list">
              {schedule.prn.map((medicine) => (
                <li key={`${medicine.planId}-${medicine.medicineId}`} className="med-card">
                  <div className="med-card-main">
                    <div>
                      <h4 className="medical-content">
                        {medicine.name} <span className="med-strength">{medicine.strength}</span>
                      </h4>
                      {medicine.dosage && <p className="medical-content">{medicine.dosage}</p>}
                    </div>
                    <Button type="button" variant="outline" size="small" onClick={() => onPrn(medicine)}>
                      I took it now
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
        <div className="demo-actions">
          <Button type="button" onClick={onAdd}>
            <Plus size={17} /> Add Medicine
          </Button>
        </div>
        {reminderCard}
      </section>
    </Localize>
  );
}
