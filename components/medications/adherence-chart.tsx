import { BarChart, LineChart } from "@/components/ui/charts";
import { DemoBadge, StatCard, StatusBadge } from "@/components/ui/demo-kit";
import {
  Localize,
  translate,
  translateTemplate,
  useI18n,
} from "@/lib/i18n";
import {
  DEMO_TODAY,
  medicationPlanFixtures,
  weeklyMedicationHistoryFixtures,
} from "@/demo/medication-fixtures";
import {
  adherenceSummary,
  planDurationDays,
  type AdherenceSummary,
  type ScheduledMedicationDose,
} from "@/lib/demo-ui";

export function AdherenceChart({
  doses,
  summary,
}: {
  doses: ScheduledMedicationDose[];
  summary: AdherenceSummary;
}) {
  const { locale } = useI18n();
  const plan = medicationPlanFixtures[0];
  const totalDays = planDurationDays(plan.startDate, plan.endDate) + 1;
  const elapsedDays = Math.max(
    0,
    Math.min(totalDays, planDurationDays(plan.startDate, DEMO_TODAY) + 1),
  );
  const progress = totalDays > 0 ? Math.round((elapsedDays / totalDays) * 100) : 0;
  const weekly = [
    ...weeklyMedicationHistoryFixtures.map((day) => ({
      label: day.day,
      value: adherenceSummary(day.doses).rate,
    })),
    { label: "Today", value: adherenceSummary(doses).rate },
  ];
  const monthly = [
    { label: "Week 1", value: 82 },
    { label: "Week 2", value: 90 },
    { label: "Week 3", value: 86 },
    { label: "Week 4", value: summary.rate },
  ];
  return (
    <Localize>
      <section className="med-adherence-layout">
      <div className="stat-grid med-adherence-stats">
        <StatCard label="Adherence rate" value={`${summary.rate}%`} detail="This demo week" />
        <StatCard label="Doses taken" value={summary.taken} />
        <StatCard label="Skipped" value={summary.skipped} />
        <StatCard label="Missed" value={summary.missed} />
      </div>
      <div className="med-chart-grid">
        <article className="panel">
          <div className="panel-heading">
            <h2>Weekly adherence</h2>
            <DemoBadge kind="demo" />
          </div>
          <BarChart
            data={weekly}
            label="Weekly adherence percentage, demo data"
            yDomain={[0, 100]}
            yTicks={[0, 50, 100]}
          />
        </article>
        <article className="panel">
          <div className="panel-heading">
            <h2>Monthly trend</h2>
            <DemoBadge kind="demo" />
          </div>
          <LineChart
            data={monthly}
            label="Monthly adherence trend, demo data"
            yDomain={[0, 100]}
            yTicks={[0, 50, 100]}
          />
        </article>
      </div>
      <article className="panel med-adherence-history">
        <div className="panel-heading">
          <div>
            <h2>Medication history</h2>
            <p>Example dose activity · all statuses are self-reported.</p>
          </div>
          <DemoBadge kind="preview" />
        </div>
        <div className="table-wrap">
          <table className="records-table">
            <thead>
              <tr>
                <th scope="col">Medicine</th>
                <th scope="col">Scheduled</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {doses.map((dose) => (
                <tr key={dose.id}>
                  <td className="medical-value">
                    {dose.medicationName} {dose.strength}
                  </td>
                  <td>{translate(dose.timeOfDay, locale)} · {dose.time}</td>
                  <td className="med-adherence-status">
                    <StatusBadge status={`${dose.status} · self-reported`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>
      <article className="panel med-progress-card">
        <div className="panel-heading">
          <div>
            <h2>Treatment progress</h2>
            <p className="medical-value">Daily wellness plan · fictional</p>
          </div>
          <strong className="medical-value">
            {translateTemplate(
              "Day {day} of {total}",
              { day: elapsedDays, total: totalDays },
              locale,
            )}
          </strong>
        </div>
        <progress value={progress} max={100} aria-label="Treatment plan progress">
          <span className="medical-value">{progress}%</span>
        </progress>
        <p>Progress display is illustrative and does not indicate clinical outcomes.</p>
      </article>
      </section>
    </Localize>
  );
}
