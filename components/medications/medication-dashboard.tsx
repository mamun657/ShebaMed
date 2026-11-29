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
import {
  Localize,
  translate,
  translateTemplate,
  useI18n,
} from "@/lib/i18n";
import {
  medicationFixtures,
  medicationPlanFixtures,
  weeklyMedicationHistoryFixtures,
  DEMO_TODAY,
  type MedicationFixture,
  type MedicationPlanFixture,
  type MedicationStatus,
  type MedicationTime,
} from "@/demo/medication-fixtures";
import {
  adherenceSummary,
  formatDemoDate,
  getDailyMedicationDoses,
  getNextMedicationDose,
  planDurationDays,
  timesFromFrequency,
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
  const [expandedPlanIds, setExpandedPlanIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [initialDraft, setInitialDraft] = useState<
    Partial<MedicationPlanDraft> | undefined
  >(undefined);
  const { pushToast, toastRegion } = useToast();
  const dailyDoses = useMemo(
    () => getDailyMedicationDoses(medications),
    [medications],
  );
  const todaySummary = useMemo(() => adherenceSummary(dailyDoses), [dailyDoses]);
  const weeklySummary = useMemo(
    () =>
      adherenceSummary([
        ...weeklyMedicationHistoryFixtures.flatMap((day) => day.doses),
        ...dailyDoses,
      ]),
    [dailyDoses],
  );
  const nextDose = useMemo(
    () => getNextMedicationDose(dailyDoses),
    [dailyDoses],
  );

  function changeStatus(id: string, status: MedicationStatus) {
    setMedications((current) =>
      current.map((medicine) =>
        medicine.doses.some((dose) => dose.id === id)
          ? {
              ...medicine,
              doses: medicine.doses.map((dose) =>
                dose.id === id ? { ...dose, status } : dose,
              ),
            }
          : medicine,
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
    times?: MedicationTime[];
  }) {
    const initialMedicine: MedicationPlanMedicineDraft | undefined = medicine
      ? {
          ...medicine,
          times: medicine.times?.length
            ? {
                morning: medicine.times.includes("Morning"),
                afternoon: medicine.times.includes("Afternoon"),
                night: medicine.times.includes("Night"),
              }
            : timesFromFrequency(medicine.frequency),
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
    const planMedicines: MedicationPlanFixture["medicines"] =
      draft.medicines.map((medicine) => ({
        name: medicine.name,
        strength: medicine.strength,
        dosage: medicine.dosage,
        frequency: medicine.frequency,
        times: (Object.keys(medicine.times) as Array<
          keyof MedicationPlanMedicineDraft["times"]
        >)
          .filter((time) => medicine.times[time])
          .map((time) =>
            time === "morning"
              ? "Morning"
              : time === "afternoon"
                ? "Afternoon"
                : "Night",
          ),
      }));
    const includesToday =
      draft.startDate <= DEMO_TODAY &&
      (!draft.endDate || DEMO_TODAY <= draft.endDate);
    setPlans((current) => [
      {
        id,
        name: draft.name,
        startDate: draft.startDate,
        endDate: draft.endDate,
        instructions: draft.instructions ?? "",
        medicineCount: draft.medicines.length,
        medicines: planMedicines,
        status: "Active",
      },
      ...current,
    ]);
    if (includesToday) {
      const times: Record<MedicationTime, string> = {
        Morning: "8:00 AM",
        Afternoon: "2:00 PM",
        Night: "9:00 PM",
      };
      const medicationKey = (name: string, strength: string) =>
        `${name.trim().toLowerCase()}|${strength.trim().toLowerCase()}`;
      const existingMedicationKeys = new Set(
        medications.map((medicine) =>
          medicationKey(medicine.name, medicine.strength),
        ),
      );
      const scheduledMedications: MedicationFixture[] = draft.medicines
        .flatMap((medicine, medicineIndex) =>
          existingMedicationKeys.has(
            medicationKey(medicine.name, medicine.strength),
          )
            ? []
            : [{ medicine, medicineIndex }],
        )
        .map(({ medicine, medicineIndex }) => ({
          id: `${id}-medicine-${medicineIndex + 1}`,
          name: medicine.name,
          strength: medicine.strength,
          dosage: medicine.dosage,
          frequency: medicine.frequency,
          doses: planMedicines[medicineIndex].times.map((timeOfDay) => ({
            id: `${id}-dose-${medicineIndex + 1}-${timeOfDay.toLowerCase()}`,
            timeOfDay,
            time: times[timeOfDay],
            status: "Pending",
          })),
          durationDays: draft.endDate
            ? Math.max(1, planDurationDays(draft.startDate, draft.endDate))
            : 0,
          source: `Demo plan · ${draft.name}`,
          instructions: draft.instructions ?? "",
        }));
      if (scheduledMedications.length) {
        setMedications((current) => [...scheduledMedications, ...current]);
        pushToast(
          translate("Plan saved and added to today's schedule.", locale),
        );
      } else {
        pushToast(
          translate(
            "Plan saved; its medicines are already on today's schedule.",
            locale,
          ),
        );
      }
    } else {
      pushToast(
        translateTemplate(
          "Plan saved; it starts on {date}.",
          { date: formatDemoDate(draft.startDate) },
          locale,
        ),
      );
    }
    setFormOpen(false);
    setInitialDraft(undefined);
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
      <div className="demo-module-toolbar">
        <DemoBadge kind="demo" />
        <Button onClick={() => openPlan()}>
          <Plus size={17} /> Add medication plan
        </Button>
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
          value={translateTemplate(
            "{taken}/{total} taken",
            { taken: todaySummary.taken, total: dailyDoses.length },
            locale,
          )}
          detail="Self-reported"
          icon={<CalendarDays size={18} />}
        />
        <StatCard
          label="Weekly adherence"
          value={`${weeklySummary.rate}%`}
          detail="Demo estimate"
          icon={<TrendingUp size={18} />}
        />
        <StatCard
          label="Next reminder"
          value={nextDose?.time ?? translate("No upcoming dose", locale)}
          detail={nextDose?.medicationName ?? "Preview only"}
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
            doses={dailyDoses}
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
                    {formatDemoDate(plan.startDate)} —{" "}
                    {plan.endDate
                      ? formatDemoDate(plan.endDate)
                      : translate("No end date", locale)}
                  </p>
                  <p>
                    <span className="medical-value">{plan.medicineCount}</span>{" "}
                    {translate(plan.medicineCount === 1 ? "medicine" : "medicines", locale)} ·{" "}
                    <span className="medical-value">{plan.instructions}</span>
                  </p>
                  <Button
                    variant="outline"
                    size="small"
                    aria-expanded={expandedPlanIds.has(plan.id)}
                    aria-controls={`plan-details-${plan.id}`}
                    onClick={() =>
                      setExpandedPlanIds((current) => {
                        const next = new Set(current);
                        if (next.has(plan.id)) next.delete(plan.id);
                        else next.add(plan.id);
                        return next;
                      })
                    }
                  >
                    {translate(
                      expandedPlanIds.has(plan.id) ? "Hide details" : "View details",
                      locale,
                    )}
                  </Button>
                  <div
                    className="med-plan-details"
                    id={`plan-details-${plan.id}`}
                    hidden={!expandedPlanIds.has(plan.id)}
                  >
                    <ul>
                      {plan.medicines.map((medicine) => (
                        <li key={medicine.name}>
                          <span className="medical-value">{medicine.name}</span>
                          {" · "}
                          <span className="medical-value">{medicine.strength}</span>
                          {" · "}
                          {translate(medicine.dosage, locale)} ·{" "}
                          {translate(medicine.frequency, locale)} ·{" "}
                          {medicine.times
                            .map((time) => translate(time, locale))
                            .join(", ")}
                        </li>
                      ))}
                    </ul>
                  </div>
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
                times: medicine.times,
              })
            }
          />
        ) : selectedTab === "reminders" ? (
              <MedicationReminderPreview
                doses={dailyDoses}
                onMarkTaken={(id) => changeStatus(id, "Taken")}
                onSkip={(id) => changeStatus(id, "Skipped")}
                onSnooze={snooze}
              />
        ) : (
          <AdherenceChart doses={dailyDoses} summary={weeklySummary} />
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
