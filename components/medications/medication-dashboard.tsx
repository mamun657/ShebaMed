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
import { allWeekdays, defaultTimezone, isValidDate, todayIn } from "@/lib/medadhere";
import { AdherenceChart } from "./adherence-chart";
import { describeFailure, requestKey, type LoadFailure } from "./medadhere-format";
import { AddMedicineForm, medicineToInput } from "./add-medicine-form";
import { MyMedicines } from "./my-medicines";
import { announceNotificationsChanged } from "./notification-center";
import { ReminderStatus } from "./reminder-status";
import { TodayMedicines, type ScheduleData } from "./today-medicines";
import {
  cacheMedAdhereSchedule,
  getMedAdhereSyncMetadata,
  pendingMedAdhereOperations,
  queueMedAdhereOperation,
  readCachedMedAdhereSchedule,
  syncPendingMedAdhereOperations,
  type MedAdhereSyncState,
} from "@/lib/medadhere-offline";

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
  const [date, setDate] = useState<string | null>(linkedDate && isValidDate(linkedDate) ? linkedDate : null);
  const [scheduleLoading, setScheduleLoading] = useState(true);
  const [scheduleFailure, setScheduleFailure] = useState<LoadFailure | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [overview, setOverview] = useState<MedicationOverview | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewFailure, setOverviewFailure] = useState<LoadFailure | null>(null);
  const [schedule, setSchedule] = useState<ScheduleData | null>(null);
  const [syncState, setSyncState] = useState<MedAdhereSyncState>("Online");
  const [pendingSync, setPendingSync] = useState(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [plans, setPlans] = useState<MedicationPlanView[] | null>(null);
  const [plansLoading, setPlansLoading] = useState(false);
  const [plansFailure, setPlansFailure] = useState<LoadFailure | null>(null);
  const [reminders, setReminders] = useState<ReminderSettingsView | null>(null);
  const [remindersLoading, setRemindersLoading] = useState(true);
  const [remindersFailure, setRemindersFailure] = useState<LoadFailure | null>(null);
  const [prescriptions, setPrescriptions] = useState<PrescriptionView[] | null>(null);
  const [prescriptionsLoading, setPrescriptionsLoading] = useState(false);
  const [prescriptionsFailure, setPrescriptionsFailure] = useState<LoadFailure | null>(null);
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
  const scheduleController = useRef<AbortController | null>(null);
  const scheduleRequest = useRef<{
    key: string;
    controller: AbortController;
    promise: Promise<boolean>;
  } | null>(null);
  const overviewController = useRef<AbortController | null>(null);
  const plansController = useRef<AbortController | null>(null);
  const remindersController = useRef<AbortController | null>(null);
  const prescriptionsController = useRef<AbortController | null>(null);
  const initialScheduleNeeded = useRef(true);
  const plansRequested = useRef(false);
  const refreshInFlight = useRef(false);
  const refreshQueued = useRef(false);
  const refreshQueuedPlans = useRef(false);
  const scheduleEffectGeneration = useRef(0);

  useEffect(() => () => {
    overviewController.current?.abort();
    plansController.current?.abort();
    remindersController.current?.abort();
    prescriptionsController.current?.abort();
  }, []);

  useEffect(() => {
    let active = true;
    const refreshSyncStatus = async () => {
      const [operations, metadata] = await Promise.all([
        pendingMedAdhereOperations(),
        getMedAdhereSyncMetadata(),
      ]);
      if (!active) return;
      setPendingSync(operations.length);
      setLastSyncedAt(metadata.lastSyncedAt);
      setSyncState(!navigator.onLine ? "Offline" : operations.length ? "Sync Pending" : "Synced");
    };
    const sync = async () => {
      if (!navigator.onLine) {
        setSyncState("Offline");
        return;
      }
      setSyncState("Syncing");
      await syncPendingMedAdhereOperations();
      await refreshSyncStatus();
    };
    const onOnline = () => void sync();
    const onOffline = () => setSyncState("Offline");
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    void refreshSyncStatus();
    if (navigator.onLine) void sync();
    return () => {
      active = false;
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const loadOverview = useCallback(async () => {
    overviewController.current?.abort();
    const controller = new AbortController();
    overviewController.current = controller;
    setOverviewLoading(true);
    setOverviewFailure(null);
    try {
      const data = (await api("medadhere/overview", "GET", undefined, controller.signal)) as MedicationOverview;
      if (controller.signal.aborted) return false;
      setOverview(data);
      return true;
    } catch (error) {
      if (controller.signal.aborted) return false;
      const next = describeFailure(error);
      if (next.kind === "session") setSessionExpired(true);
      setOverviewFailure(next);
      return false;
    } finally {
      if (overviewController.current === controller) {
        overviewController.current = null;
        setOverviewLoading(false);
      }
    }
  }, []);

  const loadSchedule = useCallback((includeUpcoming: boolean) => {
    const params = new URLSearchParams();
    if (date) params.set("date", date);
    if (includeUpcoming) params.set("includeUpcoming", "1");
    const query = params.toString();
    const pending = scheduleRequest.current;
    if (pending?.key === query && !pending.controller.signal.aborted)
      return pending.promise;

    scheduleController.current?.abort();
    const controller = new AbortController();
    scheduleController.current = controller;
    setScheduleLoading(true);
    setScheduleFailure(null);
    const promise = (async () => {
      try {
        const data = (await api(`medadhere/schedule${query ? `?${query}` : ""}`, "GET", undefined, controller.signal)) as ScheduleData;
        if (controller.signal.aborted) return false;
        setSchedule(data);
        void cacheMedAdhereSchedule(data, data.date);
        if (includeUpcoming) initialScheduleNeeded.current = false;
        return true;
      } catch (error) {
        if (controller.signal.aborted) return false;
        const next = describeFailure(error);
        if (next.kind === "session") setSessionExpired(true);
        if (!navigator.onLine) {
          const cached = await readCachedMedAdhereSchedule(date ?? todayIn(defaultTimezone));
          if (cached) {
            setSchedule(cached as ScheduleData);
            setScheduleLoading(false);
            return true;
          }
        }
        setScheduleFailure(next);
        return false;
      } finally {
        if (scheduleController.current === controller) {
          scheduleController.current = null;
          scheduleRequest.current = null;
          setScheduleLoading(false);
        }
      }
    })();
    scheduleRequest.current = { key: query, controller, promise };
    return promise;
  }, [date]);

  const loadPlans = useCallback(async (force = false) => {
    if (plansController.current && !force) return false;
    plansController.current?.abort();
    const controller = new AbortController();
    plansController.current = controller;
    setPlansLoading(true);
    setPlansFailure(null);
    try {
      const data = (await api("medadhere/plans", "GET", undefined, controller.signal)) as { plans: MedicationPlanView[] };
      if (controller.signal.aborted) return false;
      setPlans(data.plans);
      return true;
    } catch (error) {
      if (controller.signal.aborted) return false;
      const next = describeFailure(error);
      if (next.kind === "session") setSessionExpired(true);
      setPlansFailure(next);
      return false;
    } finally {
      if (plansController.current === controller) {
        plansController.current = null;
        setPlansLoading(false);
      }
    }
  }, []);

  const loadReminders = useCallback(async (force = false) => {
    if (remindersController.current && !force) return false;
    remindersController.current?.abort();
    const controller = new AbortController();
    remindersController.current = controller;
    setRemindersLoading(true);
    setRemindersFailure(null);
    try {
      const data = (await api("medadhere/reminders", "GET", undefined, controller.signal)) as ReminderSettingsView;
      if (controller.signal.aborted) return false;
      setReminders(data);
      return true;
    } catch (error) {
      if (controller.signal.aborted) return false;
      const next = describeFailure(error);
      if (next.kind === "session") setSessionExpired(true);
      setRemindersFailure(next);
      return false;
    } finally {
      if (remindersController.current === controller) {
        remindersController.current = null;
        setRemindersLoading(false);
      }
    }
  }, []);

  const loadPrescriptions = useCallback(async (force = false) => {
    if (prescriptions !== null && !force) return true;
    if (prescriptionsController.current && !force) return false;
    prescriptionsController.current?.abort();
    const controller = new AbortController();
    prescriptionsController.current = controller;
    setPrescriptionsLoading(true);
    setPrescriptionsFailure(null);
    try {
      const data = (await api("medadhere/prescriptions", "GET", undefined, controller.signal)) as { prescriptions: PrescriptionView[] };
      if (controller.signal.aborted) return false;
      setPrescriptions(data.prescriptions);
      return true;
    } catch (error) {
      if (controller.signal.aborted) return false;
      const next = describeFailure(error);
      if (next.kind === "session") setSessionExpired(true);
      setPrescriptionsFailure(next);
      return false;
    } finally {
      if (prescriptionsController.current === controller) {
        prescriptionsController.current = null;
        setPrescriptionsLoading(false);
      }
    }
  }, [prescriptions]);

  const refreshDashboard = useCallback(async (includePlans = false, queueIfBusy = true) => {
    if (refreshInFlight.current) {
      if (queueIfBusy) {
        refreshQueued.current = true;
        refreshQueuedPlans.current ||= includePlans;
      }
      return;
    }
    refreshInFlight.current = true;
    try {
      await loadSchedule(true);
      await loadOverview();
      if (includePlans && (plans !== null || tab === "medicines"))
        await loadPlans(true);
    } finally {
      refreshInFlight.current = false;
      if (refreshQueued.current) {
        const reloadPlans = refreshQueuedPlans.current;
        refreshQueued.current = false;
        refreshQueuedPlans.current = false;
        void refreshDashboard(reloadPlans, false);
      }
    }
  }, [loadOverview, loadPlans, loadSchedule, plans, tab]);

  const refresh = useCallback(() => {
    void refreshDashboard(plans !== null);
  }, [plans, refreshDashboard]);

  useEffect(() => {
    if (!linkedRx || rxHandled.current === linkedRx) return;
    rxHandled.current = linkedRx;
    const controller = new AbortController();
    void (async () => {
      try {
        const result = await api(`prescriptions/${linkedRx}`, "GET", undefined, controller.signal);
        if (controller.signal.aborted) return;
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
        if (!controller.signal.aborted) pushToast("Could not open the prescription.");
      }
    })();
    return () => controller.abort();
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
    scheduleEffectGeneration.current += 1;
    const includeUpcoming = initialScheduleNeeded.current;
    let active = true;
    void loadSchedule(includeUpcoming).then((loaded) => {
      if (active && loaded && includeUpcoming) {
        initialScheduleNeeded.current = false;
        void loadOverview();
      }
    });
    return () => {
      active = false;
      const cleanupGeneration = ++scheduleEffectGeneration.current;
      queueMicrotask(() => {
        if (scheduleEffectGeneration.current === cleanupGeneration)
          scheduleController.current?.abort();
      });
    };
  }, [date, loadOverview, loadSchedule]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadReminders(), 0);
    return () => {
      window.clearTimeout(timer);
      remindersController.current?.abort();
    };
  }, [loadReminders]);

  useEffect(() => {
    if (tab !== "medicines" || plansRequested.current) return;
    plansRequested.current = true;
    void loadPlans();
  }, [loadPlans, tab]);

  useEffect(() => {
    if (!form || form.plan || form.prefill || prescriptions !== null) return;
    const timer = window.setTimeout(() => void loadPrescriptions(), 0);
    return () => window.clearTimeout(timer);
  }, [form, loadPrescriptions, prescriptions]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible")
        void refreshDashboard(plans !== null, false);
    }, 60000);
    return () => clearInterval(timer);
  }, [plans, refreshDashboard]);

  const run = useCallback(
    async (task: () => Promise<unknown>, success: string, refreshResource: "doses" | "plans" | "reminders" | "none" = "doses") => {
      try {
        await task();
        pushToast(translate(success, locale));
        if (refreshResource === "doses") void refreshDashboard(false);
        else if (refreshResource === "plans") void refreshDashboard(true);
        else if (refreshResource === "reminders") void loadReminders(true);
        announceNotificationsChanged();
        return true;
      } catch (error) {
        const next = describeFailure(error);
        if (next.kind === "session") setSessionExpired(true);
        else pushToast(translate(next.message, locale));
        return false;
      }
    },
    [loadReminders, locale, pushToast, refreshDashboard],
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
    if (!navigator.onLine) {
      await queueMedAdhereOperation({ type: "DOSE_STATUS", doseId: dose.id, status, notes: "" });
      if ("serviceWorker" in navigator) {
        void navigator.serviceWorker.ready
          .then((registration) => {
            const syncRegistration = registration as ServiceWorkerRegistration & {
              sync?: { register(tag: string): Promise<void> };
            };
            if (syncRegistration.sync) return syncRegistration.sync.register("medadhere-sync");
          })
          .catch(() => undefined);
      }
      setSchedule((current) =>
        current
          ? {
              ...current,
              doses: current.doses.map((item) =>
                item.id === dose.id
                  ? {
                      ...item,
                      status,
                      recordedAt: status === "PENDING" ? null : new Date().toISOString(),
                      takenAt: status === "TAKEN" ? new Date().toISOString() : null,
                    }
                  : item,
              ),
            }
          : current,
      );
      setPendingSync((current) => current + 1);
      setSyncState("Sync Pending");
      pushToast(translate(messages[status], locale));
      setBusyId(null);
      return;
    }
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

  async function snooze(dose: DoseView) {
    setBusyId(dose.id);
    if (!navigator.onLine) {
      await queueMedAdhereOperation({ type: "DOSE_SNOOZE", doseId: dose.id, minutes: 10 });
      setPendingSync((current) => current + 1);
      setSyncState("Sync Pending");
      pushToast("Dose snoozed offline. It will synchronize when you reconnect.");
      setBusyId(null);
      return;
    }
    await run(
      () => api(`medadhere/doses/${dose.id}/snooze`, "POST", { minutes: 10 }),
      "Dose snoozed for 10 minutes.",
    );
    setBusyId(null);
  }

  const timezone = overview?.timezone ?? schedule?.timezone ?? reminders?.preferences.timezone ?? defaultTimezone;
  const today = overview?.today ?? schedule?.today ?? todayIn(timezone);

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
        void refreshDashboard(true);
      } catch (e) {
        pushToast((e as Error).message);
      }
      setSaving(false);
      return;
    }
    const save = async () => {
      setSaving(true);
      const ok = plan
        ? await run(() => api(`medadhere/plans/${plan.id}`, "PUT", payload), "Medicine updated.", "plans")
        : await run(() => api("medadhere/plans", "POST", payload, undefined, { "Idempotency-Key": key }), "Medicine saved.", "plans");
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
        "plans",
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
      () => void run(() => api(`medadhere/plans/${plan.id}/status`, "POST", { action: "cancel" }), "Medicine stopped.", "plans"),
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
        if (controller.signal.aborted) return;
        const doses = (await api(`medadhere/history?from=${data.from}&to=${data.to}`, "GET", undefined, controller.signal)) as {
          doses: DoseView[];
        };
        if (controller.signal.aborted) return;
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

  return (
    <Localize>
      <section className="med-module">
        <div className="med-sync-status" role="status" aria-live="polite" data-state={syncState}>
          <strong>{syncState}</strong>
          {pendingSync > 0 && <span>{pendingSync} operation(s) pending</span>}
          {lastSyncedAt && <span>Last synchronized: {new Date(lastSyncedAt).toLocaleString()}</span>}
        </div>
        <Tabs items={tabs} value={tab} onChange={(value) => setTab(value as TabId)} ariaLabel="Medication module">
          {tab === "today" ? (
            schedule ? (
              <>
                {scheduleFailure && (
                  <div className="error" role="alert">
                    {scheduleFailure.message}{" "}
                    <Button type="button" variant="outline" size="small" onClick={refresh}>
                      {translate("Try again", locale)}
                    </Button>
                  </div>
                )}
                {scheduleLoading && (
                  <p className="med-muted" role="status">
                    {translate("Refreshing today’s schedule…", locale)}
                  </p>
                )}
                <TodayMedicines
                  schedule={schedule}
                  overview={overview}
                  overviewLoading={overviewLoading}
                  overviewFailure={overviewFailure}
                  onRetryOverview={() => void loadOverview()}
                  busyId={busyId}
                  onRecord={requestRecord}
                  onSnooze={(dose) => void snooze(dose)}
                  onPrn={recordPrn}
                  onAdd={() => setForm({ key: requestKey() })}
                  onBackToToday={() => setDate(null)}
                  reminderCard={
                    <ReminderStatus
                      settings={reminders}
                      loading={remindersLoading}
                      failure={remindersFailure}
                      onRetry={() => void loadReminders(true)}
                      run={run}
                      settingsOpen={settingsOpen}
                      onSettingsOpen={setSettingsOpen}
                    />
                  }
                />
              </>
            ) : (
              <section className="panel med-state-panel" aria-busy={scheduleLoading}>
                {scheduleFailure ? (
                  <>
                    <h2>{translate(scheduleFailure.kind === "unavailable" ? "MedAdhere is temporarily unavailable" : "Medications could not be loaded", locale)}</h2>
                    <p>{scheduleFailure.message}</p>
                    <Button type="button" onClick={refresh}>
                      <RefreshCw size={16} /> {translate("Try again", locale)}
                    </Button>
                  </>
                ) : (
                  <p role="status">{translate("Loading today’s medication schedule…", locale)}</p>
                )}
              </section>
            )
          ) : (
                <MyMedicines
                  plans={plans}
                  loading={plansLoading}
                  failure={plansFailure}
                  onRetry={() => void loadPlans(true)}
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
              prescriptionsLoading={prescriptionsLoading}
              prescriptionsFailure={prescriptionsFailure}
              onRetryPrescriptions={() => void loadPrescriptions(true)}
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
