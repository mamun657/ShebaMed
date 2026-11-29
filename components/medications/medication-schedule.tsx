"use client";

import { useMemo, useState } from "react";
import { Check, Moon, Sun, Sunrise } from "lucide-react";
import { Localize } from "@/lib/i18n";
import {
  DemoBadge,
  EmptyState,
  Tabs,
} from "@/components/ui/demo-kit";
import type {
  MedicationFixture,
  MedicationStatus,
  MedicationTime,
} from "@/demo/medication-fixtures";
import { MedicationCard } from "./medication-card";

const scheduleTabs: { id: MedicationTime | "All"; label: string }[] = [
  { id: "All", label: "All doses" },
  { id: "Morning", label: "Morning" },
  { id: "Afternoon", label: "Afternoon" },
  { id: "Night", label: "Night" },
];

const scheduleIcons = {
  Morning: <Sunrise size={18} />,
  Afternoon: <Sun size={18} />,
  Night: <Moon size={18} />,
};

export function MedicationSchedule({
  medications,
  onStatusChange,
  onSnooze,
}: {
  medications: MedicationFixture[];
  onStatusChange: (id: string, status: MedicationStatus) => void;
  onSnooze: (id: string, minutes: number) => void;
}) {
  const [selected, setSelected] = useState<string>("All");
  const filtered = useMemo(
    () =>
      selected === "All"
        ? medications
        : medications.filter((medication) =>
            medication.times.includes(selected as MedicationTime),
          ),
    [medications, selected],
  );
  const items = scheduleTabs.map(({ id, label }) => ({ id, label }));

  return (
    <Localize>
      <section className="panel med-schedule-panel">
      <div className="panel-heading">
        <div>
          <h2>Today’s medication schedule</h2>
          <p>Track your own dose status. It is not independently verified.</p>
        </div>
        <DemoBadge kind="demo" />
      </div>
      <Tabs
        items={items}
        value={selected}
        onChange={setSelected}
        ariaLabel="Medication schedule time"
      >
        <div className="med-time-summary">
          {(["Morning", "Afternoon", "Night"] as MedicationTime[]).map((time) => {
            const group = medications.filter((medication) =>
              medication.times.includes(time),
            );
            const taken = group.filter((medication) => medication.status === "Taken")
              .length;
            return (
              <div className="med-time-card" key={time}>
                <span className="round-icon">{scheduleIcons[time]}</span>
                <div>
                  <strong>{time}</strong>
                  <small>
                    {taken}/{group.length} taken
                  </small>
                </div>
                <Check size={16} aria-hidden="true" />
              </div>
            );
          })}
        </div>
        <div className="med-dose-list">
          {filtered.length ? (
            filtered.map((medication) => (
              <MedicationCard
                key={medication.id}
                medication={medication}
                onStatusChange={onStatusChange}
                onSnooze={onSnooze}
              />
            ))
          ) : (
            <EmptyState
              title="No doses in this time slot"
              description="Choose another time of day or add a demo medication plan."
            />
          )}
        </div>
      </Tabs>
      </section>
    </Localize>
  );
}
