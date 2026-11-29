"use client";

import { useMemo, useState } from "react";
import { LineChart } from "@/components/ui/charts";
import { DemoBadge } from "@/components/ui/demo-kit";
import { Localize } from "@/lib/i18n";
import {
  pulseMeasurementFixtures,
  pulseWeeklyTrend,
} from "@/demo/pulse-fixtures";
import { formatDemoDate, formatDemoDateTime } from "@/lib/demo-ui";

const weeklyData = pulseWeeklyTrend.map((value, index) => ({
  label: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][index],
  value,
}));
const monthlyData = [74, 77, 72, 78].map((value, index) => ({
  label: `Week ${index + 1}`,
  value,
}));

export function PulseHistory() {
  const [range, setRange] = useState<"7" | "30" | "90">("7");
  const visibleCount = range === "7" ? 2 : range === "30" ? 3 : 4;
  const measurements = useMemo(
    () => pulseMeasurementFixtures.slice(0, visibleCount),
    [visibleCount],
  );
  return (
    <Localize>
      <section className="pulse-history-layout">
      <div className="panel">
        <div className="panel-heading">
          <div>
            <h2>Pulse history</h2>
            <p>All values are synthetic demo data, not real measurements.</p>
          </div>
          <DemoBadge kind="demo" />
        </div>
        <div className="pulse-range-filter" role="group" aria-label="Filter pulse history">
          {(["7", "30", "90"] as const).map((days) => (
            <button
              type="button"
              key={days}
              className={range === days ? "active" : ""}
              aria-pressed={range === days}
              onClick={() => setRange(days)}
            >
              {days} days
            </button>
          ))}
        </div>
        <div className="pulse-history-list">
          {measurements.map((measurement) => (
            <article className="pulse-history-row" key={measurement.id}>
              <span className="round-icon"><span aria-hidden="true">♥</span></span>
              <div>
                <strong>
                  <span className="medical-value">{measurement.bpm} BPM</span>{" "}
                  · demo
                </strong>
                <small className="medical-value">
                  {formatDemoDateTime(measurement.measuredAt)}
                </small>
              </div>
              <div>
                {measurement.resting && (
                  <span className="badge info">Resting · demo</span>
                )}
                <span className="badge info">
                  <span className="medical-value">
                    {measurement.signalQuality.replace(/Quality$/, "")}
                  </span>{" "}
                  quality · synthetic
                </span>
              </div>
            </article>
          ))}
        </div>
      </div>
      <div className="pulse-trend-grid">
        <article className="panel">
          <div className="panel-heading">
            <h2>Weekly trend</h2>
            <DemoBadge kind="demo" />
          </div>
          <LineChart
            data={weeklyData}
            label="Weekly heart rate trend, synthetic demo"
            yDomain={[50, 100]}
            yTicks={[50, 75, 100]}
          />
        </article>
        <article className="panel">
          <div className="panel-heading">
            <h2>Monthly trend</h2>
            <DemoBadge kind="demo" />
          </div>
          <LineChart
            data={monthlyData}
            label="Monthly heart rate trend, synthetic demo"
            yDomain={[50, 100]}
            yTicks={[50, 75, 100]}
          />
        </article>
      </div>
      <article className="panel">
        <h2>Measurement quality history</h2>
        <div className="table-wrap">
          <table className="records-table">
            <thead>
              <tr><th scope="col">Date</th><th scope="col">Quality</th><th scope="col">Type</th></tr>
            </thead>
            <tbody>
              {measurements.map((measurement) => (
                <tr key={measurement.id}>
                  <td className="medical-value">
                    {formatDemoDate(measurement.measuredAt)}
                  </td>
                  <td>
                    <span className="medical-value">
                      {measurement.signalQuality.replace(/Quality$/, "")}
                    </span>{" "}
                    quality · synthetic
                  </td>
                  <td className="medical-value">
                    {measurement.resting ? "Resting · demo" : "Sample · demo"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>
      </section>
    </Localize>
  );
}
