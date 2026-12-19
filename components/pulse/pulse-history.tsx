"use client";

import { HeartPulse } from "lucide-react";
import { LineChart } from "@/components/ui/charts";
import { Localize } from "@/lib/i18n";
import type { PulseHistoryRecord } from "@/lib/pulse-schemas";

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export function PulseHistory({
  measurements,
  loading,
  error,
}: {
  measurements: PulseHistoryRecord[];
  loading: boolean;
  error: string;
}) {
  const chartData = [...measurements]
    .sort((a, b) => Date.parse(a.measuredAt) - Date.parse(b.measuredAt))
    .map((measurement) => ({
      label: new Intl.DateTimeFormat("en", {
        month: "short",
        day: "numeric",
      }).format(new Date(measurement.measuredAt)),
      value: measurement.bpm,
    }));

  return (
    <Localize>
    <section className="pulse-history-layout">
      <article className="panel">
        <div className="pulse-session-heading">
          <div>
            <h2>Measurement history</h2>
            <p>Only measurements you chose to save are listed here.</p>
          </div>
          <span className="pulse-history-count">{measurements.length} saved</span>
        </div>
        {error ? <p className="pulse-inline-error" role="alert">{error}</p> : null}
        {loading ? <p role="status">Loading your saved pulse measurements…</p> : null}
        {!loading && measurements.length === 0 ? (
          <div className="pulse-history-empty">
            <HeartPulse size={28} />
            <strong>No saved measurements yet</strong>
            <span>Completed measurements appear here only after you choose Save.</span>
          </div>
        ) : null}
        {measurements.length > 0 ? (
          <div className="pulse-history-list">
            {measurements.map((measurement) => (
              <article className="pulse-history-row" key={measurement.id}>
                <span className="pulse-history-icon"><HeartPulse size={18} /></span>
                <div>
                  <strong>{measurement.bpm} BPM</strong>
                  <small>{formatDate(measurement.measuredAt)}</small>
                </div>
                <div>
                  <span className="pulse-result-quality">Good signal</span>
                  <small>{measurement.durationSeconds}s · {measurement.algorithmVersion}</small>
                </div>
              </article>
            ))}
          </div>
        ) : null}
      </article>

      <article className="panel">
        <div className="pulse-session-heading">
          <div>
            <h2>Saved pulse trend</h2>
            <p>Values are shown only from your saved records.</p>
          </div>
        </div>
        {chartData.length >= 2 ? (
          <LineChart
            data={chartData}
            label="Saved camera pulse measurements"
            yDomain={[40, 180]}
            yTicks={[40, 80, 120, 160]}
          />
        ) : (
          <p className="pulse-trend-empty">
            Save at least two measurements to see a trend. This chart does not contain sample data.
          </p>
        )}
      </article>
      <p className="pulse-history-disclaimer">
        Camera PPG results are technical wellness estimates and are not clinically validated.
      </p>
    </section>
    </Localize>
  );
}
