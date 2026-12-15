import { ApiError } from "@/lib/client-api";
import type { Locale } from "@/lib/i18n";
import type { DoseDisplayStatus, PlanDisplayStatus } from "@/lib/medadhere";

export const doseStatusLabels: Record<DoseDisplayStatus, string> = {
  TAKEN: "Taken",
  SKIPPED: "Skipped",
  MISSED: "Overdue",
  SNOOZED: "Snoozed",
  DUE: "Due now",
  UPCOMING: "Upcoming",
};

export const planStatusLabels: Record<PlanDisplayStatus, string> = {
  ACTIVE: "Active",
  PAUSED: "Paused",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
  SCHEDULED: "Scheduled",
  ENDED: "Ended",
};

export const verificationLabels: Record<string, string> = {
  READ_FROM_DOCUMENT: "Read from document",
  NEEDS_REVIEW: "Needs review",
  PATIENT_ENTERED: "Patient entered",
  PATIENT_CONFIRMED: "Patient confirmed",
  CLINICIAN_VERIFIED: "Clinician verified",
  CLINICIAN_AUTHORED: "Clinician authored",
};

export const weekdayLabels = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const intlLocale = (locale: Locale) => (locale === "bn" ? "bn-BD" : "en-US");

export function formatTime(iso: string, timezone: string, locale: Locale) {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    hour: "numeric",
    minute: "2-digit",
    timeZone: timezone,
  }).format(new Date(iso));
}

export function formatClock(time: string, locale: Locale) {
  const [hour, minute] = time.split(":").map(Number);
  return new Intl.DateTimeFormat(intlLocale(locale), {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(2000, 0, 1, hour, minute)));
}

export function formatDate(date: string, locale: Locale, options: Intl.DateTimeFormatOptions = { dateStyle: "medium" }) {
  const [year, month, day] = date.split("-").map(Number);
  return new Intl.DateTimeFormat(intlLocale(locale), { ...options, timeZone: "UTC" }).format(
    new Date(Date.UTC(year, month - 1, day)),
  );
}

export function formatDateTime(iso: string, timezone: string, locale: Locale) {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: timezone,
  }).format(new Date(iso));
}

export function formatNumber(value: number, locale: Locale) {
  return new Intl.NumberFormat(intlLocale(locale)).format(value);
}

export type LoadFailure = { kind: "session" | "unavailable" | "error"; message: string };

export function describeFailure(error: unknown): LoadFailure {
  if (error instanceof ApiError) {
    if (error.status === 401) return { kind: "session", message: "Your session has expired. Sign in again to continue." };
    if (error.kind === "timeout" || error.kind === "network")
      return { kind: "error", message: error.message };
    if (error.status >= 500)
      return {
        kind: "unavailable",
        message: error.hint || "MedAdhere data is temporarily unavailable. Your saved medications are safe. Try again shortly.",
      };
    return { kind: "error", message: error.message };
  }
  if (error instanceof Error) return { kind: "error", message: error.message };
  return { kind: "error", message: "Something went wrong. Try again." };
}

export function requestKey() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function browserTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Dhaka";
  } catch {
    return "Asia/Dhaka";
  }
}

export function timezoneOptions(...preferred: (string | null | undefined)[]) {
  return [...new Set([...preferred, "Asia/Dhaka", browserTimezone(), "UTC"].filter((value): value is string => !!value))];
}
