"use client";

import { BarChart, LineChart } from "@/components/ui/charts";
import { Button } from "@/components/ui/button";
import { EmptyState, StatCard, StatusBadge } from "@/components/ui/demo-kit";
import { Localize, translate, translateTemplate, useI18n } from "@/lib/i18n";
import type { AdherenceView, DoseView } from "@/lib/medadhere";
import { doseStatusLabels, formatDate, formatNumber, formatTime } from "./medadhere-format";

export function AdherenceChart({
  data,
  history,
  days,
  onDaysChange,
}: {
  data: AdherenceView;
  history: DoseView[];
  days: 7 | 30;
  onDaysChange: (days: 7 | 30) => void;
}) {
  const { locale } = useI18n();
  const rate = (value: number | null) => (value === null ? translate("No data", locale) : `${formatNumber(value, locale)}%`);
  const chart = data.daily.map((day) => ({
    label: formatDate(day.date, locale, days === 7 ? { weekday: "short" } : { day: "numeric", month: "short" }),
    value: day.summary.rate ?? 0,
  }));
  const recordedHistory = [...history].filter((dose) => !dose.prn || dose.status === "TAKEN").reverse().slice(0, 60);
  const rangeLabel = days === 7 ? "Last 7 days" : "Last 30 days";

  return (
    <Localize>
      <section className="med-adherence-layout">
        <div className="med-range-toggle" role="group" aria-label="Adherence period">
          {([7, 30] as const).map((option) => (
            <Button
              key={option}
              type="button"
              size="small"
              variant={days === option ? "default" : "outline"}
              aria-pressed={days === option}
              onClick={() => onDaysChange(option)}
            >
              {option === 7 ? "Weekly" : "Monthly"}
            </Button>
          ))}
        </div>
        <div className="stat-grid med-adherence-stats">
          <StatCard label="Recorded adherence" value={rate(data.summary.rate)} detail={rangeLabel} />
          <StatCard label="Doses taken" value={formatNumber(data.summary.taken, locale)} />
          <StatCard label="Skipped" value={formatNumber(data.summary.skipped, locale)} />
          <StatCard label="Missed" value={formatNumber(data.summary.missed, locale)} />
        </div>
        <p className="med-self-report">
          Adherence uses doses you recorded. Unrecorded past doses count as missed; upcoming doses are not counted.
        </p>
        {data.summary.scheduled === 0 ? (
          <EmptyState title="No adherence data yet" description="Adherence appears after your scheduled doses are due." />
        ) : (
          <>
            <article className="panel">
              <div className="panel-heading">
                <div>
                  <h2>{days === 7 ? "Weekly adherence" : "Monthly adherence"}</h2>
                  <p>Share of scheduled doses marked as taken each day.</p>
                </div>
              </div>
              {days === 7 ? (
                <BarChart data={chart} label={translate("Daily recorded adherence percentage", locale)} yDomain={[0, 100]} yTicks={[0, 50, 100]} />
              ) : (
                <LineChart data={chart} label={translate("Daily recorded adherence percentage", locale)} yDomain={[0, 100]} yTicks={[0, 50, 100]} />
              )}
            </article>
            <article className="panel">
              <div className="panel-heading">
                <div>
                  <h2>By medicine</h2>
                </div>
              </div>
              <div className="table-scroll">
                <table className="med-table">
                  <thead>
                    <tr>
                      <th scope="col">Medicine</th>
                      <th scope="col">Taken</th>
                      <th scope="col">Skipped</th>
                      <th scope="col">Missed</th>
                      <th scope="col">Rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.byMedicine.map((row) => (
                      <tr key={`${row.planId}-${row.medicineId}`}>
                        <th scope="row" className="medical-content">
                          {row.name} {row.strength}
                        </th>
                        <td data-label="Taken">{formatNumber(row.summary.taken, locale)}</td>
                        <td data-label="Skipped">{formatNumber(row.summary.skipped, locale)}</td>
                        <td data-label="Missed">{formatNumber(row.summary.missed, locale)}</td>
                        <td data-label="Rate">{rate(row.summary.rate)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </article>
          </>
        )}
        <article className="panel">
          <div className="panel-heading">
            <div>
              <h2>Medication history</h2>
              <p>{rangeLabel}</p>
            </div>
          </div>
          {recordedHistory.length === 0 ? (
            <EmptyState title="No dose history yet" description="Doses appear here once they are scheduled or recorded." />
          ) : (
            <ul className="med-history-list">
              {recordedHistory.map((dose) => (
                <li key={dose.id}>
                  <div>
                    <strong className="medical-content">
                      {dose.name} {dose.strength}
                    </strong>
                    <small>
                      {formatDate(dose.scheduledDate, locale)} · {formatTime(dose.scheduledAt, dose.timezone, locale)}
                      {dose.prn ? ` · ${translate("As needed", locale)}` : ""}
                    </small>
                    {dose.recordedAt && (
                      <small>
                        {translateTemplate("Self-reported at {time}", { time: formatTime(dose.recordedAt, dose.timezone, locale) }, locale)}
                      </small>
                    )}
                  </div>
                  <StatusBadge status={doseStatusLabels[dose.displayStatus]} />
                </li>
              ))}
            </ul>
          )}
        </article>
      </section>
    </Localize>
  );
}
