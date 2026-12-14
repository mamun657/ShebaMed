"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Modal, Tabs, useToast } from "@/components/ui/demo-kit";
import { api } from "@/lib/client-api";
import { Localize, translate, translateTemplate, useI18n } from "@/lib/i18n";
import type {
  AdherenceView,
  DoseView,
  MedicationOverview,
  MedicationPlanView,
  PlanInput,
  PrescriptionView,
  PrnMedicineView,
  ReminderSettingsView,
  StoredMedicine,
} from "@/lib/medadhere";
import { allWeekdays, isValidDate } from "@/lib/medadhere";
import { AdherenceChart } from "./adherence-chart";
import { describeFailure, requestKey, type LoadFailure } from "./medadhere-format";
import { AddMedicineForm, medicineToInput } from "./add-medicine-form";
import { MyMedicines } from "./my-medicines";
import { announceNotificationsChanged } from "./notification-center";
import { ReminderStatus } from "./reminder-status";
import { TodayMedicines, type ScheduleData } from "./today-medicines";

type TabId = "today" | "medicines";

function tabFrom(value: string | null): { tab: TabId; settings: boolean } | null {
  if (value === "today") return { tab: "today", settings: false };
  if (value === "medicines") return { tab: "medicines", settings: false };
  if (value === "schedule") return { tab: "today", settings: false };
  if (value === "reminders") return { tab: "today", settings: true };
  if (value === "plans" || value === "prescriptions" || value === "adherence") return { tab: "medicines", settings: false };
  return null;
}

const tabs: { id: TabId; label: string }[] = [
  { id: "today", label: "Today’s Medicines" },
  { id: "medicines", label: "My Medicines" },
];

interface Confirmation {
  title: string;
  description: string;
  confirmLabel: string;
  action: () => void;
}

interface MedicineFormState {
  plan?: MedicationPlanView;
  medicine?: StoredMedicine;
  prefill?: StoredMedicine;
  planName?: string;
  notice?: string;
  key: string;
}

// "N days|weeks|months" → number of days, else null.
function prescribedDurationDays(duration?: string) {
  const match = /^(\d{1,3})\s*(day|days|week|weeks|month|months)$/i.exec(
    (duration ?? "").trim(),
  );
  if (!match) return null;
  const unit = match[2].toLowerCase();
  const amount = Number(match[1]);
  return amount * (unit.startsWith("week") ? 7 : unit.startsWith("month") ? 30 : 1);
}

export function MedicationsModule() {
  const { locale } = useI18n();
  const { pushToast, toastRegion } = useToast();
  const searchParams = useSearchParams();
  const linked = tabFrom(searchParams.get("tab"));
  const linkedDate = searchParams.get("date");
  const linkedDose = searchParams.get("dose");
  const linkedSettings = searchParams.get("settings") === "reminders";
  const linkedRx = searchParams.get("fromPrescription");
  const [tab, setTab] = useState<TabId>(linked?.tab ?? "today");
  const [revision, setRevision] = useState(0);
  const [date, setDate] = useState<string | null>(linkedDate && isValidDate(linkedDate) ? linkedDate : null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<LoadFailure | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [overview, setOverview] = useState<MedicationOverview | null>(null);
  const [schedule, setSchedule] = useState<ScheduleData | null>(null);
  const [plans, setPlans] = useState<MedicationPlanView[]>([]);
  const [reminders, setReminders] = useState<ReminderSettingsView | null>(null);
  const [prescriptions, setPrescriptions] = useState<PrescriptionView[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [form, setForm] = useState<MedicineFormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(linkedSettings || !!linked?.settings);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [adherenceDays, setAdherenceDays] = useState<7 | 30>(7);
  const [adherenceData, setAdherenceData] = useState<AdherenceView | null>(null);
  const [rxFlow, setRxFlow] = useState<{
    number: string;
    meds: StoredMedicine[];
    index: number;
    plan: MedicationPlanView | null;
  } | null>(null);
  const rxHandled = useRef<string | null>(null);
  const [history, setHistory] = useState<DoseView[]>([]);
  const [historyFailure, setHistoryFailure] = useState<LoadFailure | null>(null);

  const refresh = useCallback(() => setRevision((value) => value + 1), [setRevision]);

  useEffect(() => {
    if (!linkedRx || rxHandled.current === linkedRx) return;
    rxHandled.current = linkedRx;
    void (async () => {
      try {
        const result = await api(`prescriptions/${linkedRx}`);
        const rx = result.prescription;
        if (!rx?.documentId) return;
        const meds: StoredMedicine[] = (rx.medicines ?? []).map(
          (m: Record<string, string | number | null>, index: number) => ({
            id: "",
            name: String(m.name ?? ""),
            strength: String(m.strength ?? ""),
            dosage: String(m.dose ?? ""),
            route: String(m.route ?? ""),
            frequency: String(m.frequency ?? ""),
            times: [],
            weekdays: [...allWeekdays],
            durationDays: prescribedDurationDays(m.duration as string),
            startDate: null,
            endDate: null,
            instructions: String(m.instructions ?? ""),
            asNeeded: false,
            sourceDocumentId: String(rx.documentId),
            sourceMedicineIndex: index,
            sourcePage: null,
            sourceText: null,
            verification: "CLINICIAN_AUTHORED",
          }),
        );
        if (!meds.length) return;
        setTab("medicines");
        setRxFlow({ number: rx.prescriptionNumber, meds, index: 0, plan: null });
        setForm({
          prefill: meds[0],
          planName: `Prescription ${rx.prescriptionNumber}`,
          notice:
            meds.length > 1
              ? `Check every medicine and choose your reminder times before saving. Nothing is marked as taken. (Medicine 1 of ${meds.length})`
              : "Check every medicine and choose your reminder times before saving. Nothing is marked as taken.",
          key: requestKey(),
        });
      } catch {
        pushToast("Could not open the prescription.");
      }
    })();
  }, [linkedRx, pushToast]);

  useEffect(() => {
    const target = tabFrom(searchParams.get("tab"));
    const targetDate = searchParams.get("date");
    const timer = window.setTimeout(() => {
      if (target) setTab(target.tab);
      if (target?.settings || searchParams.get("settings") === "reminders") setSettingsOpen(true);
      if (targetDate && isValidDate(targetDate)) setDate(targetDate);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [searchParams]);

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
      api("medadhere/reminders", "GET", undefined, controller.signal).catch(() => null),
      api("medadhere/prescriptions", "GET", undefined, controller.signal).catch(() => null),
    ])
      .then(([overviewData, scheduleData, planData, reminderData, prescriptionData]) => {
        setOverview(overviewData as MedicationOverview);
        setSchedule(scheduleData as ScheduleData);
        setPlans((planData as { plans: MedicationPlanView[] }).plans);
        if (reminderData) setReminders(reminderData as ReminderSettingsView);
        if (prescriptionData) setPrescriptions((prescriptionData as { prescriptions: PrescriptionView[] }).prescriptions);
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

  function recordPrn(medicine: PrnMedicineView) {
    void run(
      () => api("medadhere/prn", "POST", { planId: medicine.planId, medicineId: medicine.medicineId }, undefined, { "Idempotency-Key": requestKey() }),
      "As-needed dose recorded.",
    );
  }

  const today = overview?.today ?? schedule?.today ?? "";
  const timezone = overview?.timezone ?? schedule?.timezone ?? "Asia/Dhaka";

  async function submitMedicine(payload: PlanInput) {
    if (!form) return;
    const { plan, key } = form;
    if (form.prefill && rxFlow) {
      setSaving(true);
      try {
        const merged = rxFlow.plan
          ? {
              ...payload,
              medicines: [
                ...rxFlow.plan.medicines.map(medicineToInput),
                ...payload.medicines,
              ],
            }
          : payload;
        const result = rxFlow.plan
          ? await api(`medadhere/plans/${rxFlow.plan.id}`, "PUT", merged)
          : await api("medadhere/plans", "POST", merged, undefined, { "Idempotency-Key": key });
        const next = rxFlow.index + 1;
        if (next < rxFlow.meds.length) {
          setRxFlow({ ...rxFlow, index: next, plan: result.plan });
          setForm({
            prefill: rxFlow.meds[next],
            planName: form.planName,
            notice: `Check every medicine and choose your reminder times before saving. Nothing is marked as taken. (Medicine ${next + 1} of ${rxFlow.meds.length})`,
            key: requestKey(),
          });
        } else {
          setRxFlow(null);
          setForm(null);
        }
        refresh();
      } catch (e) {
        pushToast((e as Error).message);
      }
      setSaving(false);
      return;
    }
    const save = async () => {
      setSaving(true);
      const ok = plan
        ? await run(() => api(`medadhere/plans/${plan.id}`, "PUT", payload), "Medicine updated.")
        : await run(() => api("medadhere/plans", "POST", payload, undefined, { "Idempotency-Key": key }), "Medicine saved.");
      setSaving(false);
      if (ok) setForm(null);
    };
    if (plan)
      ask(
        "Save schedule changes?",
        "Future unrecorded doses will follow the new schedule. Doses you already recorded stay unchanged in your history.",
        "Save changes",
        () => void save(),
      );
    else await save();
  }

  function togglePlan(plan: MedicationPlanView) {
    const action = plan.status === "ACTIVE" ? "pause" : "resume";
    const perform = () =>
      void run(
        () => api(`medadhere/plans/${plan.id}/status`, "POST", { action }),
        action === "pause" ? "Medicine paused. Reminders are stopped until you resume." : "Medicine resumed.",
      );
    if (action === "pause")
      ask(
        "Pause this medicine?",
        plan.medicines.length > 1
          ? translateTemplate('All medicines in "{plan}" will be paused. Reminders stop until you resume.', { plan: plan.name }, locale)
          : "Reminders and future doses stop until you resume.",
        "Pause",
        perform,
      );
    else perform();
  }

  function stopPlan(plan: MedicationPlanView) {
    ask(
      "Stop this medicine?",
      plan.medicines.length > 1
        ? translateTemplate('All medicines in "{plan}" will be stopped. Recorded history is kept. This cannot be undone.', { plan: plan.name }, locale)
        : "Reminders and future doses for this medicine will stop. Recorded history is kept. This cannot be undone.",
      "Stop medicine",
      () => void run(() => api(`medadhere/plans/${plan.id}/status`, "POST", { action: "cancel" }), "Medicine stopped."),
    );
  }

  function openHistory() {
    setAdherenceData(null);
    setHistory([]);
    setHistoryFailure(null);
    setHistoryOpen(true);
  }

  useEffect(() => {
    if (!historyOpen) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const data = (await api(`medadhere/adherence?days=${adherenceDays}`, "GET", undefined, controller.signal)) as AdherenceView;
        const doses = (await api(`medadhere/history?from=${data.from}&to=${data.to}`, "GET", undefined, controller.signal)) as {
          doses: DoseView[];
        };
        setAdherenceData(data);
        setHistory(doses.doses);
        setHistoryFailure(null);
      } catch (error) {
        if (!controller.signal.aborted) setHistoryFailure(describeFailure(error));
      }
    })();
    return () => controller.abort();
  }, [historyOpen, adherenceDays]);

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

  return (
    <Localize>
      <section className="med-module">
        {failure && (
          <div className="error" role="alert">
            {failure.message}{" "}
            <Button type="button" variant="outline" size="small" onClick={refresh}>
              Try again
            </Button>
          </div>
        )}
        <Tabs items={tabs} value={tab} onChange={(value) => setTab(value as TabId)} ariaLabel="Medication module">
          {tab === "today"
            ? schedule && (
                <TodayMedicines
                  schedule={schedule}
                  overview={overview}
                  busyId={busyId}
                  onRecord={requestRecord}
                  onPrn={recordPrn}
                  onAdd={() => setForm({ key: requestKey() })}
                  onBackToToday={() => setDate(null)}
                  reminderCard={
                    <ReminderStatus settings={reminders} run={run} settingsOpen={settingsOpen} onSettingsOpen={setSettingsOpen} />
                  }
                />
              )
            : schedule && (
                <MyMedicines
                  plans={plans}
                  onAdd={() => setForm({ key: requestKey() })}
                  onEdit={(plan, medicine) => setForm({ plan, medicine, key: requestKey() })}
                  onToggle={togglePlan}
                  onStop={stopPlan}
                  onHistory={openHistory}
                />
              )}
        </Tabs>
        <Modal
          open={!!form}
          onClose={() => !saving && setForm(null)}
          title={translate(form?.plan ? "Edit medicine" : "Add Medicine", locale)}
          className="med-plan-modal"
        >
          {form && (
            <AddMedicineForm
              key={form.key}
              today={today}
              timezone={timezone}
              plan={form.plan}
              medicine={form.medicine}
              prefill={form.prefill}
              planName={form.planName}
              notice={form.notice}
              prescriptions={prescriptions}
              saving={saving}
              onSubmit={(payload) => void submitMedicine(payload)}
              onCancel={() => setForm(null)}
            />
          )}
        </Modal>
        <Modal open={historyOpen} onClose={() => setHistoryOpen(false)} title={translate("Past 7 days", locale)} className="med-plan-modal">
          {historyFailure ? (
            <div className="med-state-panel" role="alert">
              <p>{historyFailure.message}</p>
              <Button type="button" onClick={openHistory}>
                <RefreshCw size={16} /> Try again
              </Button>
            </div>
          ) : adherenceData && adherenceData.days === adherenceDays ? (
            <AdherenceChart data={adherenceData} history={history} days={adherenceDays} onDaysChange={setAdherenceDays} />
          ) : (
            <div className="med-skeleton med-skeleton-panel" aria-busy="true" />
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
