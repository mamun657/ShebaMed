"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Bell, CalendarDays, ClipboardList, Pause, Pencil, Pill, Play, Plus, RefreshCw, TrendingUp, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, EmptyState, Modal, StatCard, StatusBadge, Tabs, useToast } from "@/components/ui/demo-kit";
import { api } from "@/lib/client-api";
import { Localize, translate, translateTemplate, useI18n } from "@/lib/i18n";
import type {
  AdherenceView,
  DoseView,
  MedicationOverview,
  MedicationPlanView,
  PlanAction,
  PlanInput,
  PrescriptionMedicineView,
  PrescriptionView,
  PrnMedicineView,
  ReminderSettingsView,
} from "@/lib/medadhere";
import { isValidDate } from "@/lib/medadhere";
import { AdherenceChart } from "./adherence-chart";
import {
  describeFailure,
  formatClock,
  formatDate,
  formatNumber,
  formatTime,
  planStatusLabels,
  requestKey,
  timezoneOptions,
  verificationLabels,
  weekdayLabels,
  type LoadFailure,
} from "./medadhere-format";
import { MedicationPlanForm, draftFromPlan, emptyMedicine, emptyPlan, type PlanDraft } from "./medication-plan-form";
import { ReminderSettings } from "./medication-reminder-preview";
import { MedicationSchedule, type ScheduleData } from "./medication-schedule";
import { announceNotificationsChanged } from "./notification-center";
import { PrescriptionReview } from "./prescription-review";

type TabId = "schedule" | "plans" | "prescriptions" | "reminders" | "adherence";

const tabIds: TabId[] = ["schedule", "plans", "prescriptions", "reminders", "adherence"];

function tabFrom(value: string | null): TabId | null {
  return tabIds.find((id) => id === value) ?? null;
}

const tabs: { id: TabId; label: string }[] = [
  { id: "schedule", label: "Today’s Schedule" },
  { id: "plans", label: "Medication Plans" },
  { id: "prescriptions", label: "Prescription Review" },
  { id: "reminders", label: "Reminders" },
  { id: "adherence", label: "Adherence" },
];

interface Confirmation {
  title: string;
  description: string;
  confirmLabel: string;
  action: () => void;
}

interface PlanFormState {
  draft: PlanDraft;
  key: string;
}

export function MedicationsModule() {
  const { locale } = useI18n();
  const { pushToast, toastRegion } = useToast();
  const searchParams = useSearchParams();
  const linkedTab = tabFrom(searchParams.get("tab"));
  const linkedDate = searchParams.get("date");
  const linkedDose = searchParams.get("dose");
  const [tab, setTab] = useState<TabId>(linkedTab ?? "schedule");
  const [revision, setRevision] = useState(0);
  const [date, setDate] = useState<string | null>(linkedDate && isValidDate(linkedDate) ? linkedDate : null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<LoadFailure | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [overview, setOverview] = useState<MedicationOverview | null>(null);
  const [schedule, setSchedule] = useState<ScheduleData | null>(null);
  const [plans, setPlans] = useState<MedicationPlanView[]>([]);
  const [tabFailure, setTabFailure] = useState<LoadFailure | null>(null);
  const [prescriptions, setPrescriptions] = useState<PrescriptionView[] | null>(null);
  const [reminders, setReminders] = useState<ReminderSettingsView | null>(null);
  const [adherenceDays, setAdherenceDays] = useState<7 | 30>(7);
  const [adherenceData, setAdherenceData] = useState<AdherenceView | null>(null);
  const [history, setHistory] = useState<DoseView[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [planForm, setPlanForm] = useState<PlanFormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);

  const refresh = useCallback(() => setRevision((value) => value + 1), [setRevision]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (linkedTab) setTab(linkedTab);
      if (linkedDate && isValidDate(linkedDate)) setDate(linkedDate);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [linkedTab, linkedDate]);

  useEffect(() => {
    if (!linkedDose || !schedule) return;
    const target = document.querySelector(`[data-dose-id="${CSS.escape(linkedDose)}"]`);
    if (target instanceof HTMLElement) {
      target.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      target.classList.add("med-dose-highlight");
      const timer = setTimeout(() => target.classList.remove("med-dose-highlight"), 4000);
      return () => clearTimeout(timer);
    }
  }, [linkedDose, schedule]);

  useEffect(() => {
    window.addEventListener("medadhere-data-changed", refresh);
    return () => window.removeEventListener("medadhere-data-changed", refresh);
  }, [refresh]);

  useEffect(() => {
    const controller = new AbortController();
    const query = date ? `?date=${date}` : "";
    Promise.all([
      api("medadhere/overview", "GET", undefined, controller.signal),
      api(`medadhere/schedule${query}`, "GET", undefined, controller.signal),
      api("medadhere/plans", "GET", undefined, controller.signal),
    ])
      .then(([overviewData, scheduleData, planData]) => {
        setOverview(overviewData as MedicationOverview);
        setSchedule(scheduleData as ScheduleData);
        setPlans((planData as { plans: MedicationPlanView[] }).plans);
        setFailure(null);
        setLoading(false);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const next = describeFailure(error);
        if (next.kind === "session") setSessionExpired(true);
        setFailure(next);
        setLoading(false);
      });
    return () => controller.abort();
  }, [date, revision]);

  useEffect(() => {
    if (tab === "schedule" || tab === "plans") return;
    const controller = new AbortController();
    const load = async () => {
      if (tab === "prescriptions") {
        const data = (await api("medadhere/prescriptions", "GET", undefined, controller.signal)) as { prescriptions: PrescriptionView[] };
        setPrescriptions(data.prescriptions);
      } else if (tab === "reminders") {
        setReminders((await api("medadhere/reminders", "GET", undefined, controller.signal)) as ReminderSettingsView);
      } else {
        const data = (await api(`medadhere/adherence?days=${adherenceDays}`, "GET", undefined, controller.signal)) as AdherenceView;
        const doses = (await api(`medadhere/history?from=${data.from}&to=${data.to}`, "GET", undefined, controller.signal)) as {
          doses: DoseView[];
        };
        setAdherenceData(data);
        setHistory(doses.doses);
      }
      setTabFailure(null);
    };
    load().catch((error: unknown) => {
      if (controller.signal.aborted) return;
      const next = describeFailure(error);
      if (next.kind === "session") setSessionExpired(true);
      setTabFailure(next);
    });
    return () => controller.abort();
  }, [tab, adherenceDays, revision]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, 60000);
    return () => clearInterval(timer);
  }, [refresh]);

  const run = useCallback(
    async (task: () => Promise<unknown>, success: string) => {
      try {
        await task();
        pushToast(translate(success, locale));
        refresh();
        announceNotificationsChanged();
        return true;
      } catch (error) {
        const next = describeFailure(error);
        if (next.kind === "session") setSessionExpired(true);
        else pushToast(translate(next.message, locale));
        return false;
      }
    },
    [locale, pushToast, refresh],
  );

  const ask = (title: string, description: string, confirmLabel: string, action: () => void) =>
    setConfirmation({ title, description, confirmLabel, action });

  async function record(dose: DoseView, status: "TAKEN" | "SKIPPED" | "PENDING") {
    setBusyId(dose.id);
    const messages = {
      TAKEN: "Dose marked as taken (self-reported).",
      SKIPPED: "Dose marked as skipped.",
      PENDING: "Dose entry cleared.",
    };
    await run(() => api(`medadhere/doses/${dose.id}/status`, "POST", { status }), messages[status]);
    setBusyId(null);
  }

  function requestRecord(dose: DoseView, status: "TAKEN" | "SKIPPED" | "PENDING") {
    if (status === "SKIPPED")
      ask("Skip this dose?", "The dose will be recorded as skipped. You can correct it later if this was a mistake.", "Skip dose", () =>
        void record(dose, status),
      );
    else if (status === "PENDING")
      ask("Clear this dose entry?", "Your recorded status for this dose will be removed. The correction is kept in your history.", "Clear entry", () =>
        void record(dose, status),
      );
    else void record(dose, status);
  }

  async function snooze(dose: DoseView, minutes: number) {
    setBusyId(dose.id);
    await run(
      () => api(`medadhere/doses/${dose.id}/snooze`, "POST", { minutes }),
      translateTemplate("Reminder snoozed for {minutes} minutes.", { minutes }, locale),
    );
    setBusyId(null);
  }

  function recordPrn(medicine: PrnMedicineView) {
    void run(
      () => api("medadhere/prn", "POST", { planId: medicine.planId, medicineId: medicine.medicineId }, undefined, { "Idempotency-Key": requestKey() }),
      "As-needed dose recorded.",
    );
  }

  const today = overview?.today ?? schedule?.today ?? "";
  const timezone = overview?.timezone ?? schedule?.timezone ?? "Asia/Dhaka";

  function openNewPlan(medicines?: PlanDraft["medicines"], name = "") {
    setPlanForm({ draft: { ...emptyPlan(today, timezone, medicines), name }, key: requestKey() });
  }

  async function submitPlan(payload: PlanInput) {
    if (!planForm) return;
    const { draft, key } = planForm;
    const save = async () => {
      setSaving(true);
      const ok = draft.id
        ? await run(() => api(`medadhere/plans/${draft.id}`, "PUT", payload), "Medication plan updated.")
        : await run(() => api("medadhere/plans", "POST", payload, undefined, { "Idempotency-Key": key }), "Medication plan saved.");
      setSaving(false);
      if (ok) setPlanForm(null);
    };
    if (draft.id)
      ask(
        "Save schedule changes?",
        "Future unrecorded doses will follow the new schedule. Doses you already recorded stay unchanged in your history.",
        "Save changes",
        () => void save(),
      );
    else await save();
  }

  function changeStatus(plan: MedicationPlanView, action: PlanAction) {
    const messages: Record<PlanAction, string> = {
      pause: "Plan paused. Reminders are stopped until you resume it.",
      resume: "Plan resumed.",
      complete: "Plan marked as completed.",
      cancel: "Plan cancelled.",
    };
    const perform = () => void run(() => api(`medadhere/plans/${plan.id}/status`, "POST", { action }), messages[action]);
    if (action === "cancel")
      ask("Cancel this plan?", "Reminders and future doses for this plan will stop. Recorded history is kept. This cannot be undone.", "Cancel plan", perform);
    else if (action === "complete")
      ask("Mark this plan as completed?", "Reminders and future doses for this plan will stop. Recorded history is kept.", "Complete plan", perform);
    else if (action === "pause")
      ask("Pause this plan?", "Reminders and future doses stop until you resume the plan.", "Pause plan", perform);
    else perform();
  }

  function addFromPrescription(prescription: PrescriptionView, medicines: PrescriptionMedicineView[]) {
    openNewPlan(
      medicines.map((medicine) =>
        emptyMedicine({
          name: medicine.name,
          strength: medicine.strength ?? "",
          dosage: medicine.dosage ?? "",
          frequency: medicine.frequency ?? "",
          sourceDocumentId: prescription.id,
          sourceMedicineIndex: medicine.index,
          sourceText: medicine.sourceText,
        }),
      ),
      prescription.title.slice(0, 120),
    );
  }

  if (sessionExpired)
    return (
      <Localize>
        <section className="med-module">
          <div className="panel med-state-panel" role="alert">
            <h2>Session expired</h2>
            <p>Your session has expired. Sign in again to continue.</p>
            <Link className="button primary" href="/login">
              Sign in again
            </Link>
          </div>
        </section>
      </Localize>
    );

  if (loading)
    return (
      <Localize>
        <section className="med-module" aria-busy="true">
          <p className="sr-only" role="status">
            Loading medications…
          </p>
          <div className="stat-grid med-overview-stats">
            {Array.from({ length: 5 }, (_, index) => (
              <div className="med-skeleton med-skeleton-stat" key={index} />
            ))}
          </div>
          <div className="med-skeleton med-skeleton-panel" />
        </section>
      </Localize>
    );

  if (failure && !overview)
    return (
      <Localize>
        <section className="med-module">
          <div className="panel med-state-panel" role="alert">
            <h2>{failure.kind === "unavailable" ? "MedAdhere is temporarily unavailable" : "Medications could not be loaded"}</h2>
            <p>{failure.message}</p>
            <Button type="button" onClick={refresh}>
              <RefreshCw size={16} /> Try again
            </Button>
          </div>
        </section>
      </Localize>
    );

  const next = overview?.nextDose;

  return (
    <Localize>
      <section className="med-module">
        <div className="demo-module-toolbar">
          <Button type="button" onClick={() => openNewPlan()}>
            <Plus size={17} /> Add medication plan
          </Button>
        </div>
        {failure && (
          <div className="error" role="alert">
            {failure.message}{" "}
            <Button type="button" variant="outline" size="small" onClick={refresh}>
              Try again
            </Button>
          </div>
        )}
        {overview && (
          <div className="stat-grid med-overview-stats">
            <StatCard
              label="Active medications"
              value={formatNumber(overview.activeMedications, locale)}
              detail="In active plans"
              icon={<Pill size={18} />}
            />
            <StatCard
              label="Today’s doses"
              value={translateTemplate(
                "{taken}/{total} taken",
                { taken: formatNumber(overview.todayTaken, locale), total: formatNumber(overview.todayDoses, locale) },
                locale,
              )}
              detail="Self-reported"
              icon={<CalendarDays size={18} />}
            />
            <StatCard
              label="Upcoming reminder"
              value={next ? formatTime(next.scheduledAt, overview.timezone, locale) : translate("No upcoming dose", locale)}
              detail={next ? `${next.name} ${next.strength}` : "Nothing scheduled"}
              icon={<Bell size={18} />}
            />
            <StatCard
              label="Recorded adherence"
              value={overview.weekly.rate === null ? translate("No data", locale) : `${formatNumber(overview.weekly.rate, locale)}%`}
              detail="Last 7 days"
              icon={<TrendingUp size={18} />}
            />
            <StatCard
              label="Active treatment plans"
              value={formatNumber(overview.activePlans, locale)}
              detail={
                overview.scheduledPlans > 0
                  ? translateTemplate("{count} scheduled to start", { count: formatNumber(overview.scheduledPlans, locale) }, locale)
                  : "Active now"
              }
              icon={<ClipboardList size={18} />}
            />
          </div>
        )}
        <Tabs items={tabs} value={tab} onChange={(value) => setTab(value as TabId)} ariaLabel="Medication module">
          {tabFailure && tab !== "schedule" && tab !== "plans" ? (
            <div className="panel med-state-panel" role="alert">
              <p>{tabFailure.message}</p>
              <Button type="button" onClick={refresh}>
                <RefreshCw size={16} /> Try again
              </Button>
            </div>
          ) : tab === "schedule" ? (
            schedule && (
              <MedicationSchedule
                schedule={schedule}
                busyId={busyId}
                onDateChange={setDate}
                onRecord={requestRecord}
                onSnooze={(dose, minutes) => void snooze(dose, minutes)}
                onPrn={recordPrn}
                onCreatePlan={() => openNewPlan()}
              />
            )
          ) : tab === "plans" ? (
            <PlanList
              plans={plans}
              onCreate={() => openNewPlan()}
              onEdit={(plan) => setPlanForm({ draft: draftFromPlan(plan), key: requestKey() })}
              onStatus={changeStatus}
            />
          ) : tab === "prescriptions" ? (
            prescriptions ? (
              <PrescriptionReview prescriptions={prescriptions} onAdd={addFromPrescription} />
            ) : (
              <div className="med-skeleton med-skeleton-panel" aria-busy="true" />
            )
          ) : tab === "reminders" ? (
            reminders ? (
              <ReminderSettings settings={reminders} run={run} />
            ) : (
              <div className="med-skeleton med-skeleton-panel" aria-busy="true" />
            )
          ) : adherenceData && adherenceData.days === adherenceDays ? (
            <AdherenceChart data={adherenceData} history={history} days={adherenceDays} onDaysChange={setAdherenceDays} />
          ) : (
            <div className="med-skeleton med-skeleton-panel" aria-busy="true" />
          )}
        </Tabs>
        <Modal
          open={!!planForm}
          onClose={() => !saving && setPlanForm(null)}
          title={translate(planForm?.draft.id ? "Edit medication plan" : "New medication plan", locale)}
          className="med-plan-modal"
        >
          {planForm && (
            <MedicationPlanForm
              key={planForm.key}
              initial={planForm.draft}
              timezones={timezoneOptions(timezone)}
              saving={saving}
              onSubmit={(payload) => void submitPlan(payload)}
              onCancel={() => setPlanForm(null)}
            />
          )}
        </Modal>
        <ConfirmDialog
          open={!!confirmation}
          title={translate(confirmation?.title ?? "", locale)}
          description={translate(confirmation?.description ?? "", locale)}
          confirmLabel={translate(confirmation?.confirmLabel ?? "Confirm", locale)}
          cancelLabel={translate("Go back", locale)}
          onConfirm={() => {
            const action = confirmation?.action;
            setConfirmation(null);
            action?.();
          }}
          onCancel={() => setConfirmation(null)}
        />
        {toastRegion}
      </section>
    </Localize>
  );
}

function PlanList({
  plans,
  onCreate,
  onEdit,
  onStatus,
}: {
  plans: MedicationPlanView[];
  onCreate: () => void;
  onEdit: (plan: MedicationPlanView) => void;
  onStatus: (plan: MedicationPlanView, action: PlanAction) => void;
}) {
  const { locale } = useI18n();
  if (plans.length === 0)
    return (
      <Localize>
        <section className="panel">
          <EmptyState
            title="No medication plans yet"
            description="Add your medicines with exact dose times, or add medicines from a confirmed prescription."
          >
            <Button type="button" onClick={onCreate}>
              <Plus size={16} /> Create medication plan
            </Button>
          </EmptyState>
        </section>
      </Localize>
    );
  return (
    <Localize>
      <section className="med-plan-grid">
        {plans.map((plan) => {
          const open = plan.status === "ACTIVE" || plan.status === "PAUSED";
          return (
            <article className="panel med-plan" key={plan.id} aria-label={plan.name}>
              <div className="panel-heading">
                <div>
                  <h2 className="medical-content">{plan.name}</h2>
                  <p>
                    {formatDate(plan.startDate, locale)} – {plan.endDate ? formatDate(plan.endDate, locale) : translate("No end date", locale)}
                  </p>
                </div>
                <StatusBadge status={planStatusLabels[plan.displayStatus]} />
              </div>
              <p className="med-meta">
                {plan.sourceType === "PRESCRIPTION" ? "From a confirmed prescription" : "Entered by you"}
                {" · "}
                <span translate="no">{plan.timezone}</span>
              </p>
              {plan.instructions && <p className="medical-content">{plan.instructions}</p>}
              <ul className="med-plan-medicines">
                {plan.medicines.map((medicine) => (
                  <li key={medicine.id}>
                    <strong className="medical-content">
                      {medicine.name} {medicine.strength}
                    </strong>
                    <span className="medical-content">
                      {[medicine.dosage, medicine.route, medicine.frequency].filter(Boolean).join(" · ")}
                    </span>
                    <span>
                      {medicine.asNeeded
                        ? translate("As needed", locale)
                        : medicine.times.map((time) => formatClock(time, locale)).join(", ")}
                      {medicine.weekdays.length < 7 &&
                        ` · ${medicine.weekdays.map((day) => translate(weekdayLabels[day], locale)).join(", ")}`}
                    </span>
                    {medicine.sourceDocumentId && <StatusBadge status={verificationLabels[medicine.verification] ?? medicine.verification} />}
                  </li>
                ))}
              </ul>
              {open && (
                <div className="med-card-actions">
                  <Button type="button" variant="outline" size="small" onClick={() => onEdit(plan)}>
                    <Pencil size={16} /> Edit schedule
                  </Button>
                  {plan.status === "ACTIVE" ? (
                    <Button type="button" variant="outline" size="small" onClick={() => onStatus(plan, "pause")}>
                      <Pause size={16} /> Pause plan
                    </Button>
                  ) : (
                    <Button type="button" variant="outline" size="small" onClick={() => onStatus(plan, "resume")}>
                      <Play size={16} /> Resume plan
                    </Button>
                  )}
                  <Button type="button" variant="ghost" size="small" onClick={() => onStatus(plan, "complete")}>
                    Mark completed
                  </Button>
                  <Button type="button" variant="ghost" size="small" onClick={() => onStatus(plan, "cancel")}>
                    <X size={16} /> Cancel plan
                  </Button>
                </div>
              )}
            </article>
          );
        })}
      </section>
    </Localize>
  );
}
