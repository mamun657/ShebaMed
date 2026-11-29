"use client";

import { useMemo, useState } from "react";
import { Bell, CalendarDays, Pill, Plus, TrendingUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DemoBadge,
  StatCard,
  StatusBadge,
  Tabs,
  useToast,
} from "@/components/ui/demo-kit";
import { Localize, translate, useI18n } from "@/lib/i18n";
import {
  medicationFixtures,
  medicationPlanFixtures,
  type MedicationFixture,
  type MedicationPlanFixture,
  type MedicationStatus,
} from "@/demo/medication-fixtures";
import {
  type MedicationPlanDraft,
  type MedicationPlanMedicineDraft,
} from "@/lib/demo-ui";
import { AdherenceChart } from "./adherence-chart";
import { MedicationPlanForm } from "./medication-plan-form";
import { MedicationReminderPreview } from "./medication-reminder-preview";
import { MedicationSchedule } from "./medication-schedule";
import { PrescriptionReview } from "./prescription-review";

const tabs = [
  { id: "schedule", label: "Today’s schedule" },
  { id: "plans", label: "Medication plans" },
  { id: "prescriptions", label: "Prescription review" },
  { id: "reminders", label: "Reminders" },
  { id: "adherence", label: "Adherence" },
];

export function MedicationsModule() {
  const { locale } = useI18n();
  const [selectedTab, setSelectedTab] = useState("schedule");
  const [medications, setMedications] =
    useState<MedicationFixture[]>(medicationFixtures);
  const [plans, setPlans] =
    useState<MedicationPlanFixture[]>(medicationPlanFixtures);
  const [formOpen, setFormOpen] = useState(false);
  const [initialDraft, setInitialDraft] = useState<
    Partial<MedicationPlanDraft> | undefined
  >(undefined);
  const { pushToast, toastRegion } = useToast();
  const adherence = useMemo(() => {
    const completed = medications.filter((medicine) =>
      ["Taken", "Skipped", "Missed"].includes(medicine.status),
    );
    return completed.length
      ? Math.round(
          (completed.filter((medicine) => medicine.status === "Taken").length /
            completed.length) *
            100,
        )
      : 0;
  }, [medications]);

  function changeStatus(id: string, status: MedicationStatus) {
    setMedications((current) =>
      current.map((medicine) =>
        medicine.id === id ? { ...medicine, status } : medicine,
      ),
    );
    pushToast(
      translate("Dose status updated to {status} (self-reported).", locale)
        .replace("{status}", translate(status, locale)),
    );
  }

  function openPlan(medicine?: {
    name: string;
    strength: string;
    dosage: string;
    frequency: string;
  }) {
    const initialMedicine: MedicationPlanMedicineDraft | undefined = medicine
      ? {
          ...medicine,
          times: { morning: true, afternoon: false, night: false },
        }
      : undefined;
    setInitialDraft(
      initialMedicine
        ? {
            medicines: [initialMedicine],
          }
        : undefined,
    );
    setFormOpen(true);
  }

  function savePlan(draft: MedicationPlanDraft) {
    const id = `demo-plan-${Date.now()}`;
    setPlans((current) => [
      {
        id,
        name: draft.name,
        startDate: draft.startDate,
        endDate: draft.endDate,
        instructions: draft.instructions ?? "",
        medicineCount: draft.medicines.length,
        status: "Active",
      },
      ...current,
    ]);
    setFormOpen(false);
    setInitialDraft(undefined);
    pushToast(translate("Medication plan added to this demo view.", locale));
    setSelectedTab("plans");
  }

  function snooze(_id: string, minutes: number) {
    pushToast(
      translate("Dose reminder snoozed for {minutes} minutes (preview only).", locale)
        .replace("{minutes}", String(minutes)),
    );
  }

  return (
    <Localize>
      <section className="med-module">
      <div className="med-module-heading">
        <div>
          <span className="section-kicker">MEDADHERE · PATIENT DEMO</span>
          <h2>Medications &amp; Reminders</h2>
          <p>Manage your medicines, reminders, and adherence in one place.</p>
        </div>
        <div className="med-module-actions">
          <DemoBadge kind="demo" />
          <Button onClick={() => openPlan()}>
            <Plus size={17} /> Add medication plan
          </Button>
        </div>
      </div>
      <div className="stat-grid med-overview-stats">
        <StatCard
          label="Active medications"
          value={medications.length}
          detail="Fictional sample"
          icon={<Pill size={18} />}
        />
        <StatCard
          label="Today’s doses"
          value={`${medications.filter((medicine) => medicine.status === "Taken").length}/${medications.length} taken`}
          detail="Self-reported"
          icon={<CalendarDays size={18} />}
        />
        <StatCard
          label="Weekly adherence"
          value={`${adherence || 92}%`}
          detail="Demo estimate"
          icon={<TrendingUp size={18} />}
        />
        <StatCard
          label="Next reminder"
          value="2:00 PM"
          detail="Preview only"
          icon={<Bell size={18} />}
        />
        <StatCard
          label="Treatment plans"
          value={plans.length}
          detail="Local demo state"
          icon={<Pill size={18} />}
        />
      </div>
      <div className="notice med-safety-note">
        Medication schedules and dose status are synthetic previews. Dose status
        is self-reported, not verified.
      </div>
      <Tabs
        items={tabs}
        value={selectedTab}
        onChange={setSelectedTab}
        ariaLabel="Medication module"
      >
        {selectedTab === "schedule" ? (
          <MedicationSchedule
            medications={medications}
            onStatusChange={changeStatus}
            onSnooze={snooze}
          />
        ) : selectedTab === "plans" ? (
          <section className="panel">
            <div className="panel-heading">
              <div>
                <h2>Treatment plans</h2>
                <p>Plans exist only in this browser session.</p>
              </div>
              <Button size="small" onClick={() => openPlan()}>
                <Plus size={16} /> Add plan
              </Button>
            </div>
            <div className="med-plan-grid">
              {plans.map((plan) => (
                <article className="med-plan-card" key={plan.id}>
                  <div>
                    <h3 className="medical-value">{plan.name}</h3>
                    <StatusBadge status={plan.status} />
                  </div>
                  <p className="medical-value">
                    {plan.startDate} — {plan.endDate}
                  </p>
                  <p>
                    <span className="medical-value">{plan.medicineCount}</span>{" "}
                    medicines · <span className="medical-value">{plan.instructions}</span>
                  </p>
                  <DemoBadge kind="preview" />
                </article>
              ))}
            </div>
          </section>
        ) : selectedTab === "prescriptions" ? (
          <PrescriptionReview
            onAddToPlan={(medicine) =>
              openPlan({
                name: medicine.name,
                strength: medicine.strength,
                dosage: medicine.dosage,
                frequency: medicine.frequency,
              })
            }
          />
        ) : selectedTab === "reminders" ? (
              <MedicationReminderPreview
                medications={medications}
                onMarkTaken={(id) => changeStatus(id, "Taken")}
                onSkip={(id) => changeStatus(id, "Skipped")}
                onSnooze={snooze}
              />
        ) : (
          <AdherenceChart />
        )}
      </Tabs>
      {formOpen && (
        <MedicationPlanForm
          onClose={() => {
            setFormOpen(false);
            setInitialDraft(undefined);
          }}
          onSave={savePlan}
          initialDraft={initialDraft}
        />
      )}
      {toastRegion}
      </section>
    </Localize>
  );
}
