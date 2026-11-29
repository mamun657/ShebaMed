"use client";

import { useMemo, useState } from "react";
import { Check, Moon, Sun, Sunrise } from "lucide-react";
import {
  Localize,
  translate,
  translateTemplate,
  useI18n,
} from "@/lib/i18n";
import {
  DemoBadge,
  EmptyState,
  Tabs,
} from "@/components/ui/demo-kit";
import type { MedicationStatus, MedicationTime } from "@/demo/medication-fixtures";
import type { ScheduledMedicationDose } from "@/lib/demo-ui";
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
  doses,
  onStatusChange,
  onSnooze,
}: {
  doses: ScheduledMedicationDose[];
  onStatusChange: (id: string, status: MedicationStatus) => void;
  onSnooze: (id: string, minutes: number) => void;
}) {
  const [selected, setSelected] = useState<string>("All");
  const { locale } = useI18n();
  const filtered = useMemo(
    () =>
      selected === "All"
        ? doses
        : doses.filter(
            (dose) => dose.timeOfDay === (selected as MedicationTime),
          ),
    [doses, selected],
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
            const group = doses.filter(
              (dose) => dose.timeOfDay === time,
            );
            const taken = group.filter((dose) => dose.status === "Taken")
              .length;
            return (
              <div className="med-time-card" key={time}>
                <span className="round-icon">{scheduleIcons[time]}</span>
                <div>
                  <strong>{time}</strong>
                  <small>
                    {group.length
                      ? translateTemplate(
                          "{taken}/{total} taken",
                          { taken, total: group.length },
                          locale,
                        )
                      : translate("No doses", locale)}
                  </small>
                </div>
                {group.length > 0 && taken === group.length && (
                  <Check size={16} aria-hidden="true" />
                )}
              </div>
            );
          })}
        </div>
        <div className="med-dose-list">
          {filtered.length ? (
            filtered.map((dose) => (
              <MedicationCard
                key={dose.id}
                dose={dose}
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
