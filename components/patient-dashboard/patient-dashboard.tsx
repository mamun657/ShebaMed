"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Activity,
  Bed,
  CalendarDays,
  Check,
  Clock3,
  Copy,
  Footprints,
  Heart,
  HeartPulse,
  Pill,
  Plus,
  Ruler,
  Scale,
  ShieldCheck,
} from "lucide-react";
import { api, ApiError } from "@/lib/client-api";
import {
  calculateBmi,
} from "@/lib/health-calculations";
import {
  createHealthMeasurementSchema,
  updateHealthMeasurementSchema,
} from "@/lib/health-validation";
import { Localize, translate, useI18n } from "@/lib/i18n";
import { defaultTimezone, todayIn, zonedParts, zonedTimeToUtc } from "@/lib/medadhere";
import type { DoseView } from "@/lib/medadhere";
import { formatClock, formatDate, formatDateTime, formatNumber, requestKey } from "@/components/medications/medadhere-format";
import { announceNotificationsChanged } from "@/components/medications/notification-center";
import { Modal } from "@/components/ui/demo-kit";
import type { ScheduleData } from "@/components/medications/today-medicines";
import healthIllustration from "../../images/ShebaMed-natural.svg";
import styles from "./patient-dashboard.module.css";

type TimedNumber = { value: number; measuredAt: string };
type MeasurementValues = Partial<{
  systolic: number;
  diastolic: number;
  restingPulse: number;
  sleepHours: number;
  steps: number;
  walkingMinutes: number;
  heightCm: number;
  weightKg: number;
}>;
type HealthSummary = {
  timezone: string;
  today: string;
  bloodPressure: { systolic: number; diastolic: number; measuredAt: string } | null;
  restingPulse: TimedNumber | null;
  sleep: TimedNumber | null;
  steps: TimedNumber | null;
  heightCm: number | null;
  heightMeasuredAt: string | null;
  weightKg: number | null;
  weightMeasuredAt: string | null;
  bmi: number | null;
  weightHistory: { date: string; weightKg: number }[];
  weightChange: { kilograms: number; from: string; to: string } | null;
  lastMeasuredAt: string | null;
  recentMeasurements: {
    id: string;
    version: number;
    measuredAt: string;
    timezone: string;
    values: MeasurementValues;
  }[];
};

type MeasurementForm = {
  date: string;
  time: string;
  systolic: string;
  diastolic: string;
  restingPulse: string;
  sleepHours: string;
  steps: string;
  walkingMinutes: string;
  heightCm: string;
  weightKg: string;
};

function failureMessage(error: unknown) {
  if (error instanceof ApiError && error.status === 401)
    return "Your session has expired. Sign in again to continue.";
  return error instanceof Error ? error.message : "Something went wrong. Try again.";
}

function localDateTime(timezone: string) {
  const now = new Date();
  const parts = zonedParts(now, timezone);
  return { date: parts.date, time: parts.time };
}

function DashboardDate({ timezone }: { timezone: string }) {
  const { locale } = useI18n();
  const [now, setNow] = useState<number | null>(null);
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const update = () => {
      setNow(Date.now());
      setCompact(window.innerWidth <= 540);
    };
    const initial = window.setTimeout(update, 0);
    const timer = window.setInterval(() => setNow(Date.now()), 60000);
    window.addEventListener("resize", update);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
      window.removeEventListener("resize", update);
    };
  }, []);
  return (
    <span className={styles.dateLine}>
      {now === null
        ? "\u00a0"
        : new Intl.DateTimeFormat(locale === "bn" ? "bn-BD" : "en-US", {
            ...(compact ? { dateStyle: "medium" as const } : { dateStyle: "full" as const }),
            timeStyle: "short",
            timeZone: timezone,
          }).format(now)}
    </span>
  );
}

function Metric({
  icon: Icon,
  label,
  value,
  unit,
  measuredAt,
  timezone,
  today,
  locale,
  onLog,
}: {
  icon: typeof HeartPulse;
  label: string;
  value: string;
  unit?: string;
  measuredAt?: string | null;
  timezone: string;
  today: string;
  locale: "en" | "bn";
  onLog: () => void;
}) {
  const older = measuredAt && todayIn(timezone, new Date(measuredAt)) !== today;
  return (
    <article className={styles.metric}>
      <span className={styles.metricIcon} aria-hidden="true"><Icon size={21} /></span>
      <div className={styles.metricInfo}>
        <span className={styles.metricLabel}>{translate(label, locale)}</span>
        <span className={styles.metricValue}>
          {value}
          {unit && <small>{unit}</small>}
        </span>
        {older && measuredAt && (
          <span className={styles.metricMeta}>{formatDateTime(measuredAt, timezone, locale)}</span>
        )}
        {value === "—" && (
          <button type="button" className={styles.inlineLog} onClick={onLog}>
            <Plus size={13} /> {translate("Log measurement", locale)}
          </button>
        )}
      </div>
    </article>
  );
}

function WeightChart({
  history,
  locale,
}: {
  history: HealthSummary["weightHistory"];
  locale: "en" | "bn";
}) {
  if (!history.length)
    return <p className={styles.chartEmpty}>{translate("Weight history will appear after you log measurements.", locale)}</p>;
  const values = history.map((entry) => entry.weightKg);
  const range = Math.max(...values) - Math.min(...values);
  const padding = range ? range * 0.18 : Math.max(values[0] * 0.025, 1);
  const min = Math.min(...values) - padding;
  const max = Math.max(...values) + padding;
  const points = history.map((entry, index) => {
    const x = history.length === 1 ? 160 : 10 + (index / (history.length - 1)) * 300;
    const y = 8 + ((max - entry.weightKg) / (max - min)) * 55;
    return { ...entry, x, y };
  });
  const line = points.map(({ x, y }) => `${x},${y}`).join(" ");
  const area = `${points[0].x},75 ${line} ${points[points.length - 1].x},75`;
  const description = history
    .map((entry) => `${formatDate(entry.date, locale)}: ${formatNumber(entry.weightKg, locale)} kg`)
    .join("; ");
  return (
    <div className={styles.chartWrap}>
      <svg viewBox="0 0 320 80" preserveAspectRatio="none" role="img" aria-label={`${translate("Weight history", locale)}. ${description}`}>
        <defs>
          <linearGradient id="weight-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#f97316" stopOpacity=".22" />
            <stop offset="100%" stopColor="#f97316" stopOpacity="0" />
          </linearGradient>
        </defs>
        <polygon points={area} fill="url(#weight-fill)" />
        <polyline points={line} fill="none" stroke="#f97316" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
        {points.map((point) => (
          <circle key={point.date} cx={point.x} cy={point.y} r="3.2" fill="#f97316">
            <title>{formatDate(point.date, locale)}: {formatNumber(point.weightKg, locale)} kg</title>
          </circle>
        ))}
      </svg>
      <div className={styles.chartDates} aria-hidden="true">
        <span>{formatDate(history[0].date, locale)}</span>
        {history.length > 1 && <span>{formatDate(history[history.length - 1].date, locale)}</span>}
      </div>
    </div>
  );
}

function StatusBadge({ dose, locale }: { dose: DoseView; locale: "en" | "bn" }) {
  const status = dose.displayStatus;
  const labels: Record<string, string> = {
    TAKEN: "Taken",
    SKIPPED: "Skipped",
    MISSED: "Missed",
    DUE: "Due now",
    UPCOMING: "Upcoming",
    SNOOZED: "Snoozed",
  };
  return (
    <span className={`${styles.doseBadge} ${styles[`status${status}`]}`} aria-label={`${translate("Status", locale)}: ${translate(labels[status], locale)}`}>
      {status === "TAKEN" ? <Check size={15} /> : <Clock3 size={15} />}
      {translate(labels[status], locale)}
    </span>
  );
}

export function PatientDashboard({
  patientId,
  patientName,
  shebamedId,
}: {
  patientId: string;
  patientName: string;
  shebamedId: string;
}) {
  const { locale } = useI18n();
  const router = useRouter();
  const [summary, setSummary] = useState<HealthSummary | null>(null);
  const [healthLoading, setHealthLoading] = useState(true);
  const [healthError, setHealthError] = useState("");
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [schedule, setSchedule] = useState<ScheduleData | null>(null);
  const [scheduleLoading, setScheduleLoading] = useState(true);
  const [scheduleError, setScheduleError] = useState("");
  const [measurementOpen, setMeasurementOpen] = useState(false);
  const [focusBodyMeasurements, setFocusBodyMeasurements] = useState(false);
  const [editingMeasurement, setEditingMeasurement] =
    useState<HealthSummary["recentMeasurements"][number] | null>(null);
  const [form, setForm] = useState<MeasurementForm>({
    date: "",
    time: "",
    systolic: "",
    diastolic: "",
    restingPulse: "",
    sleepHours: "",
    steps: "",
    walkingMinutes: "",
    heightCm: "",
    weightKg: "",
  });
  const [savingMeasurement, setSavingMeasurement] = useState(false);
  const [measurementError, setMeasurementError] = useState("");
  const [activeDose, setActiveDose] = useState<DoseView | null>(null);
  const [doseBusy, setDoseBusy] = useState(false);
  const [doseError, setDoseError] = useState("");
  const [doseConfirm, setDoseConfirm] = useState<"SKIPPED" | "PENDING" | null>(null);
  const [idCopyStatus, setIdCopyStatus] = useState<"copied" | "failed" | "">("");
  const bodySectionRef = useRef<HTMLDivElement>(null);
  const submissionKey = useRef("");
  const healthController = useRef<AbortController | null>(null);
  const scheduleController = useRef<AbortController | null>(null);
  const summaryRef = useRef<HealthSummary | null>(null);
  const scheduleRef = useRef<ScheduleData | null>(null);

  const refresh = useCallback(async () => {
    healthController.current?.abort();
    scheduleController.current?.abort();
    const healthRequest = new AbortController();
    const scheduleRequest = new AbortController();
    healthController.current = healthRequest;
    scheduleController.current = scheduleRequest;
    setHealthLoading((loaded) => loaded || !summaryRef.current);
    setScheduleLoading((loaded) => loaded || !scheduleRef.current);
    setHealthError("");
    setScheduleError("");
    const loadHealth = api("health/summary", "GET", undefined, healthRequest.signal)
      .then((data) => {
        if (!healthRequest.signal.aborted) setSummary(data as HealthSummary);
      })
      .catch((error: unknown) => {
        if (healthRequest.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) router.replace("/login");
        else setHealthError(failureMessage(error));
      })
      .finally(() => {
        if (!healthRequest.signal.aborted) setHealthLoading(false);
      });
    const loadSchedule = api("medadhere/schedule?includeUpcoming=1", "GET", undefined, scheduleRequest.signal)
      .then((data) => {
        if (!scheduleRequest.signal.aborted) setSchedule(data as ScheduleData);
      })
      .catch((error: unknown) => {
        if (scheduleRequest.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) router.replace("/login");
        else setScheduleError(failureMessage(error));
      })
      .finally(() => {
        if (!scheduleRequest.signal.aborted) setScheduleLoading(false);
      });
    await Promise.all([loadHealth, loadSchedule]);
  }, [router]);

  useEffect(() => {
    summaryRef.current = summary;
  }, [summary]);
  useEffect(() => {
    scheduleRef.current = schedule;
  }, [schedule]);
  useEffect(() => {
    void refresh();
    const refreshEvent = () => void refresh();
    const onVisibility = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    window.addEventListener("patient-dashboard-refresh", refreshEvent);
    window.addEventListener("medadhere-data-changed", refreshEvent);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", refreshEvent);
    return () => {
      healthController.current?.abort();
      scheduleController.current?.abort();
      window.removeEventListener("patient-dashboard-refresh", refreshEvent);
      window.removeEventListener("medadhere-data-changed", refreshEvent);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", refreshEvent);
    };
  }, [patientId, refresh]);

  const timezone = summary?.timezone ?? schedule?.timezone ?? defaultTimezone;
  const today = schedule?.today ?? summary?.today ?? todayIn(timezone);
  const doses = useMemo(
    () =>
      (schedule?.doses ?? [])
        .filter((dose) => !dose.prn && dose.scheduledDate === today)
        .sort((a, b) => a.scheduledTime.localeCompare(b.scheduledTime)),
    [schedule, today],
  );
  const taken = doses.filter((dose) => dose.status === "TAKEN").length;
  const completion = doses.length ? (taken / doses.length) * 100 : 0;
  const bmiPreview = calculateBmi(
    form.heightCm === "" ? null : Number(form.heightCm),
    form.weightKg === "" ? null : Number(form.weightKg),
  );
  const measurementTimezone = editingMeasurement?.timezone ?? timezone;

  const openMeasurement = (bodyOnly = false) => {
    const local = localDateTime(timezone);
    setForm({
      date: local.date,
      time: local.time,
      systolic: "",
      diastolic: "",
      restingPulse: "",
      sleepHours: "",
      steps: "",
      walkingMinutes: "",
      heightCm: "",
      weightKg: "",
    });
    setEditingMeasurement(null);
    submissionKey.current = requestKey();
    setMeasurementError("");
    setFocusBodyMeasurements(bodyOnly);
    setMeasurementOpen(true);
  };

  function chooseMeasurement(id: string) {
    const selected = summary?.recentMeasurements?.find((measurement) => measurement.id === id);
    setEditingMeasurement(selected ?? null);
    if (!selected) {
      const local = localDateTime(timezone);
      setForm({
        date: local.date,
        time: local.time,
        systolic: "",
        diastolic: "",
        restingPulse: "",
        sleepHours: "",
        steps: "",
        walkingMinutes: "",
        heightCm: "",
        weightKg: "",
      });
      return;
    }
    const local = zonedParts(new Date(selected.measuredAt), selected.timezone);
    const value = (key: keyof MeasurementValues) => {
      const current = selected.values[key];
      return current === undefined ? "" : String(current);
    };
    setForm({
      date: local.date,
      time: local.time,
      systolic: value("systolic"),
      diastolic: value("diastolic"),
      restingPulse: value("restingPulse"),
      sleepHours: value("sleepHours"),
      steps: value("steps"),
      walkingMinutes: value("walkingMinutes"),
      heightCm: value("heightCm"),
      weightKg: value("weightKg"),
    });
  }

  useEffect(() => {
    if (measurementOpen && focusBodyMeasurements)
      bodySectionRef.current?.scrollIntoView({ block: "nearest" });
  }, [focusBodyMeasurements, measurementOpen]);

  function setField<K extends keyof MeasurementForm>(key: K, value: MeasurementForm[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function saveMeasurement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMeasurementError("");
    const measuredAt = zonedTimeToUtc(form.date, form.time, measurementTimezone).toISOString();
    const numeric = (value: string) => value === "" ? undefined : Number(value);
    const values = {
      measuredAt,
      timezone: measurementTimezone,
      systolic: numeric(form.systolic),
      diastolic: numeric(form.diastolic),
      restingPulse: numeric(form.restingPulse),
      sleepHours: numeric(form.sleepHours),
      steps: numeric(form.steps),
      walkingMinutes: numeric(form.walkingMinutes),
      heightCm: numeric(form.heightCm),
      weightKg: numeric(form.weightKg),
    };
    const checked = editingMeasurement
      ? updateHealthMeasurementSchema.safeParse({ ...values, version: editingMeasurement.version })
      : createHealthMeasurementSchema.safeParse({ ...values, submissionKey: submissionKey.current });
    if (!checked.success) {
      setMeasurementError(translate(checked.error.issues[0]?.message ?? "Check the measurement values and try again.", locale));
      return;
    }
    setSavingMeasurement(true);
    try {
      if (editingMeasurement)
        await api(`health/logs/${encodeURIComponent(editingMeasurement.id)}`, "PUT", checked.data);
      else await api("health/logs", "POST", checked.data);
      setMeasurementOpen(false);
      setEditingMeasurement(null);
      setMeasurementError("");
      await refresh();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) router.replace("/login");
      else setMeasurementError(translate(failureMessage(error), locale));
    } finally {
      setSavingMeasurement(false);
    }
  }

  async function updateDose(status: "TAKEN" | "SKIPPED" | "PENDING") {
    if (!activeDose || doseBusy) return;
    setDoseBusy(true);
    setDoseError("");
    try {
      await api(`medadhere/doses/${encodeURIComponent(activeDose.id)}/status`, "POST", {
        status,
        notes: activeDose.notes ?? "",
      });
      setActiveDose(null);
      setDoseConfirm(null);
      announceNotificationsChanged();
      window.dispatchEvent(new Event("medadhere-data-changed"));
      await refresh();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) router.replace("/login");
      else setDoseError(translate(failureMessage(error), locale));
    } finally {
      setDoseBusy(false);
    }
  }

  async function copyShebaMedId() {
    setIdCopyStatus("");
    try {
      if (!shebamedId || typeof navigator.clipboard?.writeText !== "function")
        throw new Error("Clipboard is unavailable.");
      await navigator.clipboard.writeText(shebamedId);
      setIdCopyStatus("copied");
    } catch {
      setIdCopyStatus("failed");
    }
  }

  const dateValue = (value: string) => {
    const date = formatDate(value, locale);
    return date;
  };

  return (
    <Localize>
      <section className={styles.dashboard} aria-label={translate("Patient health dashboard", locale)}>
        <div className={styles.dashboardToolbar}>
          <div className={styles.dashboardDate}>
            <span>{translate("Patient dashboard", locale)}</span>
            <DashboardDate timezone={timezone} />
          </div>
          <div
            className={styles.patientIdCard}
            role="group"
            aria-label={translate("ShebaMed ID", locale)}
          >
            <div className={styles.idMark}>
              <ShieldCheck size={15} aria-hidden="true" />
              <span>{translate("SHEBAMED ID", locale)}</span>
              <small>{translate("Patient", locale)}</small>
            </div>
            <div className={styles.idDetails}>
              <strong translate="no">{patientName}</strong>
              <code>{shebamedId || "—"}</code>
            </div>
            <button
              type="button"
              className={styles.copyIdButton}
              aria-label={translate("Copy ShebaMed ID", locale)}
              title={translate("Copy ShebaMed ID", locale)}
              disabled={!shebamedId}
              onClick={() => void copyShebaMedId()}
            >
              <Copy size={16} aria-hidden="true" />
            </button>
            {idCopyStatus && (
              <span
                className={`${styles.copyIdStatus}${idCopyStatus === "failed" ? ` ${styles.copyIdFailure}` : ""}`}
                role="status"
                aria-live="polite"
              >
                {translate(idCopyStatus === "copied" ? "ID copied" : "Unable to copy ID. Please try again.", locale)}
              </span>
            )}
          </div>
          <button type="button" className={styles.primaryAction} onClick={() => openMeasurement()}>
            <Plus size={18} /> {translate("Log health", locale)}
          </button>
        </div>

        <div className={styles.topGrid}>
          <section className={styles.card} aria-labelledby="health-overview-title">
            <div className={styles.cardHeading}>
              <h2 id="health-overview-title">{translate("Health overview", locale)}</h2>
              <span>
                {summary?.lastMeasuredAt
                  ? `${translate("Last measurement", locale)}: ${formatDateTime(summary.lastMeasuredAt, timezone, locale)}`
                  : translate("No measurements recorded", locale)}
              </span>
            </div>
            {healthLoading && !summary ? (
              <div className={styles.healthLoading} role="status">{translate("Loading health measurements…", locale)}</div>
            ) : healthError && !summary ? (
              <div className={styles.panelMessage} role="alert">
                <p>{healthError}</p>
                <button type="button" className={styles.textAction} onClick={() => void refresh()}>{translate("Try again", locale)}</button>
              </div>
            ) : (
              <div className={styles.healthBody}>
                <div className={styles.avatarFrame}>
                  {avatarFailed && (
                    <div className={styles.avatarFallback} aria-hidden="true">
                      <HeartPulse size={32} />
                      <span>{translate("Health overview", locale)}</span>
                    </div>
                  )}
                  {!avatarFailed && (
                    <Image
                      className={styles.healthAvatar}
                      src={healthIllustration}
                      alt={translate("Human anatomy health illustration", locale)}
                      width={666}
                      height={810}
                      loading="eager"
                      unoptimized
                      onError={() => setAvatarFailed(true)}
                    />
                  )}
                </div>
                <div className={styles.metricGrid}>
                  <Metric
                    icon={HeartPulse}
                    label="Blood pressure"
                    value={summary?.bloodPressure ? `${formatNumber(summary.bloodPressure.systolic, locale)}/${formatNumber(summary.bloodPressure.diastolic, locale)}` : "—"}
                    unit={summary?.bloodPressure ? " mmHg" : undefined}
                    measuredAt={summary?.bloodPressure?.measuredAt}
                    timezone={timezone}
                    today={today}
                    locale={locale}
                    onLog={() => openMeasurement()}
                  />
                  <Metric
                    icon={Heart}
                    label="Resting pulse"
                    value={summary?.restingPulse ? formatNumber(summary.restingPulse.value, locale) : "—"}
                    unit={summary?.restingPulse ? " bpm" : undefined}
                    measuredAt={summary?.restingPulse?.measuredAt}
                    timezone={timezone}
                    today={today}
                    locale={locale}
                    onLog={() => openMeasurement()}
                  />
                  <Metric
                    icon={Bed}
                    label="Sleep"
                    value={summary?.sleep ? formatNumber(summary.sleep.value, locale) : "—"}
                    unit={summary?.sleep ? ` ${translate("h", locale)}` : undefined}
                    measuredAt={summary?.sleep?.measuredAt}
                    timezone={timezone}
                    today={today}
                    locale={locale}
                    onLog={() => openMeasurement()}
                  />
                  <Metric
                    icon={Footprints}
                    label="Steps"
                    value={summary?.steps ? formatNumber(summary.steps.value, locale) : "—"}
                    measuredAt={summary?.steps?.measuredAt}
                    timezone={timezone}
                    today={today}
                    locale={locale}
                    onLog={() => openMeasurement()}
                  />
                </div>
              </div>
            )}
          </section>

          <section className={styles.card} aria-labelledby="today-medicines-title">
            <div className={styles.cardHeading}>
              <h2 id="today-medicines-title">{translate("Today’s medicines", locale)}</h2>
              <Link className={styles.viewAll} href="/patient/medications">{translate("View all", locale)}</Link>
            </div>
            {scheduleLoading && !schedule ? (
              <div className={styles.healthLoading} role="status">{translate("Loading today’s medication schedule…", locale)}</div>
            ) : scheduleError && !schedule ? (
              <div className={styles.panelMessage} role="alert">
                <p>{scheduleError}</p>
                <button type="button" className={styles.textAction} onClick={() => void refresh()}>{translate("Try again", locale)}</button>
              </div>
            ) : doses.length === 0 ? (
              <div className={styles.emptySchedule}>
                <Pill size={27} aria-hidden="true" />
                <strong>{translate("No medicines scheduled today", locale)}</strong>
                <Link href="/patient/medications">{translate("Manage medicines", locale)}</Link>
              </div>
            ) : (
              <>
                <p className={styles.completion}>
                  {translate("{taken} of {total} doses marked taken", locale)
                    .replace("{taken}", formatNumber(taken, locale))
                    .replace("{total}", formatNumber(doses.length, locale))}
                </p>
                <div className={styles.progressTrack} role="progressbar" aria-label={translate("Today’s doses taken", locale)} aria-valuenow={taken} aria-valuemin={0} aria-valuemax={doses.length}>
                  <span style={{ width: `${completion}%` }} />
                </div>
                <ul className={styles.doseList}>
                  {doses.slice(0, 5).map((dose) => (
                    <li key={dose.id}>
                      <button
                        type="button"
                        className={styles.doseRow}
                        aria-label={`${translate("Update dose status", locale)}: ${dose.name}, ${formatClock(dose.scheduledTime, locale)}`}
                        onClick={() => {
                          setActiveDose(dose);
                          setDoseError("");
                          setDoseConfirm(null);
                        }}
                      >
                        <span className={styles.medicineIcon} aria-hidden="true"><Pill size={18} /></span>
                        <span className={styles.doseDetails}>
                          <strong title={`${dose.name} ${dose.strength}`.trim()}>{dose.name}</strong>
                          <small>{dose.strength} · {formatClock(dose.scheduledTime, locale)}</small>
                        </span>
                        <StatusBadge dose={dose} locale={locale} />
                      </button>
                    </li>
                  ))}
                </ul>
                {doses.length > 5 && (
                  <p className={styles.moreDoses}>
                    +{formatNumber(doses.length - 5, locale)}{" "}
                    <Link href="/patient/medications">{translate("View all", locale)}</Link>
                  </p>
                )}
                <button
                  type="button"
                  className={styles.outlineAction}
                  onClick={() => {
                    setActiveDose(doses.find((dose) => dose.status !== "TAKEN") ?? doses[0]);
                    setDoseError("");
                    setDoseConfirm(null);
                  }}
                >
                  {translate("Update dose status", locale)}
                </button>
              </>
            )}
            {scheduleError && schedule && <p className={styles.staleNotice} role="status">{translate("Showing saved schedule; refresh failed.", locale)} {scheduleError}</p>}
          </section>
        </div>

        <section className={`${styles.card} ${styles.weightCard}`} aria-labelledby="weight-bmi-title">
          <div className={styles.cardHeading}>
            <h2 id="weight-bmi-title">{translate("Weight & BMI", locale)}</h2>
            <button type="button" className={styles.editButton} aria-label={translate("Log body measurements", locale)} onClick={() => openMeasurement(true)}>
              <Ruler size={18} />
            </button>
          </div>
          <div className={styles.weightContent}>
            <div className={styles.weightStats}>
              <div><span>{translate("Height", locale)}</span><strong>{summary?.heightCm == null ? "—" : formatNumber(summary.heightCm, locale)} <small>cm</small></strong></div>
              <div><span>{translate("Weight", locale)}</span><strong>{summary?.weightKg == null ? "—" : formatNumber(summary.weightKg, locale)} <small>kg</small></strong></div>
              <div><span>{translate("BMI", locale)}</span><strong>{summary?.bmi == null ? "—" : formatNumber(Number(summary.bmi.toFixed(1)), locale)} <small>kg/m²</small></strong></div>
              <div className={styles.weightChange}>
                <span>{translate("Weight change", locale)}</span>
                <strong>
                  {summary?.weightChange
                    ? `${summary.weightChange.kilograms > 0 ? "+" : summary.weightChange.kilograms < 0 ? "−" : ""}${formatNumber(Math.abs(summary.weightChange.kilograms), locale)} kg`
                    : "—"}
                </strong>
                <small>
                  {summary?.weightChange
                    ? `${dateValue(summary.weightChange.from)} – ${dateValue(summary.weightChange.to)}`
                    : translate("Not enough history yet", locale)}
                </small>
              </div>
            </div>
            <WeightChart history={summary?.weightHistory ?? []} locale={locale} />
          </div>
          {healthError && summary && <p className={styles.staleNotice} role="status">{translate("Showing saved measurements; refresh failed.", locale)} {healthError}</p>}
        </section>

        <Modal open={measurementOpen} onClose={() => !savingMeasurement && setMeasurementOpen(false)} title={translate(editingMeasurement ? "Correct health measurement" : "Log health", locale)} className={styles.healthModal}>
          <form className={styles.measurementForm} onSubmit={(event) => void saveMeasurement(event)}>
            <p className={styles.dialogDescription}>
              {translate(editingMeasurement ? "Correcting a saved measurement." : "Enter only what you measured.", locale)}
            </p>
            {!!summary?.recentMeasurements?.length && (
              <label className={styles.historySelector}>
                <span>{translate("Correct an existing measurement", locale)}</span>
                <select value={editingMeasurement?.id ?? ""} onChange={(event) => chooseMeasurement(event.target.value)}>
                  <option value="">{translate("New measurement", locale)}</option>
                  {summary.recentMeasurements.map((measurement) => (
                    <option value={measurement.id} key={measurement.id}>
                      {formatDateTime(measurement.measuredAt, measurement.timezone, locale)}
                      {measurement.values.weightKg !== undefined ? ` · ${measurement.values.weightKg} kg` : ""}
                      {measurement.values.systolic !== undefined ? ` · ${measurement.values.systolic}/${measurement.values.diastolic} mmHg` : ""}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {editingMeasurement && (
              <p className={styles.editingNotice} role="status">
                {translate("Editing measurement from", locale)} {formatDateTime(editingMeasurement.measuredAt, editingMeasurement.timezone, locale)}
              </p>
            )}
            <div className={styles.dateTimeGrid}>
              <label><span><CalendarDays size={18} /> {translate("Date", locale)}</span><input type="date" required value={form.date} max={todayIn(timezone)} onChange={(event) => setField("date", event.target.value)} /></label>
              <label><span><Clock3 size={18} /> {translate("Time", locale)}</span><input type="time" required value={form.time} onChange={(event) => setField("time", event.target.value)} /></label>
            </div>
            <p className={styles.timezoneNote}>{measurementTimezone} · {translate("Manual entry", locale)}</p>
            <h3>{translate("Blood pressure", locale)}</h3>
            <div className={styles.fieldGrid}>
              <label><span><HeartPulse size={18} /> {translate("Systolic", locale)} <small>mmHg</small></span><input inputMode="numeric" type="number" min="1" max="400" step="1" value={form.systolic} onChange={(event) => setField("systolic", event.target.value)} /></label>
              <label><span><HeartPulse size={18} /> {translate("Diastolic", locale)} <small>mmHg</small></span><input inputMode="numeric" type="number" min="1" max="300" step="1" value={form.diastolic} onChange={(event) => setField("diastolic", event.target.value)} /></label>
              <label><span><Heart size={18} /> {translate("Resting pulse", locale)} <small>bpm</small></span><input inputMode="numeric" type="number" min="1" max="300" step="1" value={form.restingPulse} onChange={(event) => setField("restingPulse", event.target.value)} /></label>
              <label><span><Bed size={18} /> {translate("Sleep", locale)} <small>h</small></span><input inputMode="decimal" type="number" min="0" max="24" step="0.1" value={form.sleepHours} onChange={(event) => setField("sleepHours", event.target.value)} /></label>
              <label><span><Footprints size={18} /> {translate("Steps", locale)}</span><input inputMode="numeric" type="number" min="0" max="1000000" step="1" value={form.steps} onChange={(event) => setField("steps", event.target.value)} /></label>
              <label><span><Activity size={18} /> {translate("Walking", locale)} <small>min</small></span><input inputMode="numeric" type="number" min="0" max="1440" step="1" value={form.walkingMinutes} onChange={(event) => setField("walkingMinutes", event.target.value)} /></label>
            </div>
            <div className={styles.bodyMeasurements} ref={bodySectionRef}>
              <h3>{translate("Body measurements", locale)}</h3>
              <div className={styles.fieldGrid}>
                <label><span><Ruler size={18} /> {translate("Height", locale)} <small>cm</small></span><input autoFocus={focusBodyMeasurements} inputMode="decimal" type="number" min="1" max="300" step="0.1" value={form.heightCm} onChange={(event) => setField("heightCm", event.target.value)} /></label>
                <label><span><Scale size={18} /> {translate("Weight", locale)} <small>kg</small></span><input inputMode="decimal" type="number" min="0.1" max="1000" step="0.1" value={form.weightKg} onChange={(event) => setField("weightKg", event.target.value)} /></label>
              </div>
              <div className={styles.bmiPreview}>
                <span>{translate("Calculated BMI", locale)}</span>
                <strong>{bmiPreview === null ? "—" : `${formatNumber(Number(bmiPreview.toFixed(1)), locale)} kg/m²`}</strong>
              </div>
            </div>
            {measurementError && <p className={styles.formError} role="alert">{measurementError}</p>}
            <div className={styles.modalActions}>
              <button type="button" className={styles.cancelAction} disabled={savingMeasurement} onClick={() => setMeasurementOpen(false)}>{translate("Cancel", locale)}</button>
              <button type="submit" className={styles.primaryAction} disabled={savingMeasurement}>
                {savingMeasurement ? translate("Saving…", locale) : <><Check size={17} /> {translate(editingMeasurement ? "Correct measurement" : "Save measurements", locale)}</>}
              </button>
            </div>
          </form>
        </Modal>

        <Modal open={!!activeDose} onClose={() => !doseBusy && setActiveDose(null)} title={translate("Update dose status", locale)} className={styles.doseModal}>
          {activeDose && (
            <div className={styles.doseDialog}>
              <div className={styles.doseDialogMedicine}>
                <span className={styles.medicineIcon}><Pill size={20} /></span>
                <div><strong>{activeDose.name}</strong><small>{activeDose.strength} · {activeDose.scheduledTime}</small></div>
                <StatusBadge dose={activeDose} locale={locale} />
              </div>
              {doseConfirm ? (
                <>
                  <p>{translate(doseConfirm === "SKIPPED" ? "Record this dose as skipped? You can correct it later." : "Clear this dose entry? The correction is kept in your history.", locale)}</p>
                  <button type="button" className={styles.primaryAction} disabled={doseBusy} onClick={() => void updateDose(doseConfirm)}>{translate(doseConfirm === "SKIPPED" ? "Skip dose" : "Clear entry", locale)}</button>
                  <button type="button" className={styles.cancelAction} onClick={() => setDoseConfirm(null)}>{translate("Cancel", locale)}</button>
                </>
              ) : (
                <>
                  <p>{translate("Dose status is self-reported and can be corrected later.", locale)}</p>
                  <button type="button" className={styles.primaryAction} disabled={doseBusy || activeDose.status === "TAKEN"} onClick={() => void updateDose("TAKEN")}>
                    <Check size={17} /> {translate("Mark as taken", locale)}
                  </button>
                  <button type="button" className={styles.outlineAction} disabled={doseBusy || activeDose.status === "SKIPPED"} onClick={() => setDoseConfirm("SKIPPED")}>{translate("Skip dose", locale)}</button>
                  {activeDose.status !== "PENDING" && <button type="button" className={styles.textAction} disabled={doseBusy} onClick={() => setDoseConfirm("PENDING")}>{translate("Undo / clear entry", locale)}</button>}
                </>
              )}
              {doseError && <p className={styles.formError} role="alert">{doseError}</p>}
            </div>
          )}
        </Modal>
      </section>
    </Localize>
  );
}
