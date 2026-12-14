"use client";

import { Pencil, Plus, TrendingUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, StatusBadge } from "@/components/ui/demo-kit";
import { Localize, translate, translateTemplate, useI18n } from "@/lib/i18n";
import { timeSlotOf, timeSlots, type MedicationPlanView, type StoredMedicine, type TimeSlot } from "@/lib/medadhere";
import { formatClock, formatDate, weekdayLabels, type LoadFailure } from "./medadhere-format";

const slotLabels: Record<TimeSlot, string> = {
  MORNING: "Morning",
  AFTERNOON: "Afternoon",
  NIGHT: "Night",
};

function scheduleSummary(medicine: StoredMedicine, locale: "en" | "bn") {
  if (medicine.asNeeded) return translate("As needed", locale);
  const parts = timeSlots
    .map((slot) => {
      const times = medicine.times.filter((time) => timeSlotOf(time) === slot).sort();
      if (!times.length) return null;
      return `${translate(slotLabels[slot], locale)} ${times.map((time) => formatClock(time, locale)).join(", ")}`;
    })
    .filter((part): part is string => !!part);
  const summary = parts.join(" · ");
  if (medicine.weekdays.length < 7)
    return `${summary} · ${medicine.weekdays.map((day) => translate(weekdayLabels[day], locale)).join(", ")}`;
  return summary;
}

export function MyMedicines({
  plans,
  loading,
  failure,
  onRetry,
  onAdd,
  onEdit,
  onToggle,
  onStop,
  onHistory,
}: {
  plans: MedicationPlanView[] | null;
  loading: boolean;
  failure: LoadFailure | null;
  onRetry: () => void;
  onAdd: () => void;
  onEdit: (plan: MedicationPlanView, medicine: StoredMedicine) => void;
  onToggle: (plan: MedicationPlanView) => void;
  onStop: (plan: MedicationPlanView) => void;
  onHistory: () => void;
}) {
  const { locale } = useI18n();
  if (loading && !plans)
    return (
      <Localize>
        <section className="panel" aria-busy="true">
          <p role="status">{translate("Loading medicine plans…", locale)}</p>
        </section>
      </Localize>
    );

  if (failure && !plans)
    return (
      <Localize>
        <section className="panel med-state-panel" role="alert">
          <p>{failure.message}</p>
          <Button type="button" onClick={onRetry}>
            {translate("Try again", locale)}
          </Button>
        </section>
      </Localize>
    );

  const loadedPlans = plans ?? [];
  const open = loadedPlans.filter((plan) => plan.status === "ACTIVE" || plan.status === "PAUSED");
  const stopped = loadedPlans.filter((plan) => plan.status === "COMPLETED" || plan.status === "CANCELLED");

  if (!loadedPlans.length)
    return (
      <Localize>
        <section className="panel">
          <EmptyState title="No medicines yet" description="Add your medicines with dose times to see them here.">
            <Button type="button" onClick={onAdd}>
              <Plus size={16} /> Add Medicine
            </Button>
          </EmptyState>
        </section>
      </Localize>
    );

  return (
    <Localize>
      <section className="med-plan-grid">
        {failure && (
          <div className="error" role="alert">
            {failure.message}{" "}
            <Button type="button" variant="outline" size="small" onClick={onRetry}>
              {translate("Try again", locale)}
            </Button>
          </div>
        )}
        {open.flatMap((plan) =>
          plan.medicines.map((medicine) => (
            <article className="panel med-med-card" key={`${plan.id}-${medicine.id}`} aria-label={medicine.name}>
              <div className="panel-heading">
                <div>
                  <h2 className="medical-content">
                    {medicine.name} <span className="med-strength">{medicine.strength}</span>
                  </h2>
                  <p className="medical-content">{scheduleSummary(medicine, locale)}</p>
                </div>
                <StatusBadge status={plan.status === "ACTIVE" ? "Active" : "Paused"} />
              </div>
              {medicine.dosage && <p className="medical-content">{medicine.dosage}</p>}
              {medicine.verification === "CLINICIAN_AUTHORED" && (
                <p className="med-meta">
                  {translate("Prescribed by doctor (digital prescription)", locale)}
                </p>
              )}
              {plan.medicines.length > 1 && (
                <p className="med-meta">
                  {translate("Part of", locale)} <span className="medical-content">{plan.name}</span>
                </p>
              )}
              <p className="med-meta">
                {formatDate(plan.startDate, locale)} – {plan.endDate ? formatDate(plan.endDate, locale) : translate("No end date", locale)}
              </p>
              <div className="med-med-actions">
                <button
                  type="button"
                  role="switch"
                  aria-checked={plan.status === "ACTIVE"}
                  className="med-switch"
                  onClick={() => onToggle(plan)}
                >
                  <span className="med-switch-track" aria-hidden="true">
                    <span className="med-switch-thumb" />
                  </span>
                  {plan.status === "ACTIVE" ? translate("Active", locale) : translate("Paused", locale)}
                </button>
                <Button type="button" variant="outline" size="small" onClick={() => onEdit(plan, medicine)}>
                  <Pencil size={16} /> Edit
                </Button>
                <Button type="button" variant="ghost" size="small" onClick={() => onStop(plan)}>
                  Stop medicine
                </Button>
              </div>
            </article>
          )),
        )}
        <div className="demo-actions med-med-footer">
          <Button type="button" onClick={onAdd}>
            <Plus size={16} /> Add Medicine
          </Button>
          <Button type="button" variant="outline" onClick={onHistory}>
            <TrendingUp size={16} /> View past 7 days
          </Button>
        </div>
        {stopped.length > 0 && (
          <details className="med-stopped">
            <summary>{translateTemplate("Stopped medicines ({count})", { count: stopped.reduce((sum, plan) => sum + plan.medicines.length, 0) }, locale)}</summary>
            <ul className="med-dose-list">
              {stopped.flatMap((plan) =>
                plan.medicines.map((medicine) => (
                  <li className="med-card" key={`${plan.id}-${medicine.id}`}>
                    <div className="med-card-main">
                      <div>
                        <h3 className="medical-content">
                          {medicine.name} <span className="med-strength">{medicine.strength}</span>
                        </h3>
                        <p className="med-meta">
                          {plan.status === "CANCELLED" ? translate("Stopped", locale) : translate("Completed", locale)}
                          {" · "}
                          {formatDate(plan.startDate, locale)} – {plan.endDate ? formatDate(plan.endDate, locale) : translate("No end date", locale)}
                        </p>
                      </div>
                      <StatusBadge status={plan.status === "CANCELLED" ? "Cancelled" : "Completed"} />
                    </div>
                  </li>
                )),
              )}
            </ul>
          </details>
        )}
      </section>
    </Localize>
  );
}
