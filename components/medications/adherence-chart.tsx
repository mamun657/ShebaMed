import { BarChart, LineChart } from "@/components/ui/charts";
import { DemoBadge, StatCard, StatusBadge } from "@/components/ui/demo-kit";
import { Localize } from "@/lib/i18n";
import { medicationFixtures } from "@/demo/medication-fixtures";
import { adherenceSummary } from "@/lib/demo-ui";

const weekly = [
  { label: "Mon", value: 92 },
  { label: "Tue", value: 84 },
  { label: "Wed", value: 92 },
  { label: "Thu", value: 100 },
  { label: "Fri", value: 86 },
  { label: "Sat", value: 92 },
  { label: "Sun", value: 92 },
];
const monthly = [
  { label: "Week 1", value: 82 },
  { label: "Week 2", value: 90 },
  { label: "Week 3", value: 86 },
  { label: "Week 4", value: 94 },
];

export function AdherenceChart() {
  const summary = adherenceSummary(medicationFixtures);
  return (
    <Localize>
      <section className="med-adherence-layout">
      <div className="stat-grid med-adherence-stats">
        <StatCard label="Adherence rate" value="92%" detail="This demo week" />
        <StatCard label="Doses taken" value={summary.taken + 20} />
        <StatCard label="Skipped" value={summary.skipped + 1} />
        <StatCard label="Missed" value={summary.missed} />
      </div>
      <div className="med-chart-grid">
        <article className="panel">
          <div className="panel-heading">
            <h2>Weekly adherence</h2>
            <DemoBadge kind="demo" />
          </div>
          <BarChart data={weekly} label="Weekly adherence percentage, demo data" />
        </article>
        <article className="panel">
          <div className="panel-heading">
            <h2>Monthly trend</h2>
            <DemoBadge kind="demo" />
          </div>
          <LineChart data={monthly} label="Monthly adherence trend, demo data" />
        </article>
      </div>
      <article className="panel">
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
              {medicationFixtures.map((medicine) => (
                <tr key={medicine.id}>
                  <td className="medical-value">
                    {medicine.name} {medicine.strength}
                  </td>
                  <td className="medical-value">{medicine.time}</td>
                  <td>
                    <StatusBadge status={`${medicine.status} · self-reported`} />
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
          <strong className="medical-value">Day 19 of 30</strong>
        </div>
        <progress value={63} max={100} aria-label="Treatment plan progress">
          <span className="medical-value">63%</span>
        </progress>
        <p>Progress display is illustrative and does not indicate clinical outcomes.</p>
      </article>
      </section>
    </Localize>
  );
}
