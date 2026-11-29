export type WeekdayShort =
  | "Mon"
  | "Tue"
  | "Wed"
  | "Thu"
  | "Fri"
  | "Sat"
  | "Sun";

function formatIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function toLocalIsoDate(date = new Date()): string {
  return formatIsoDate(date);
}

export function addDaysIso(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  const nextYear = date.getUTCFullYear();
  const nextMonth = String(date.getUTCMonth() + 1).padStart(2, "0");
  const nextDay = String(date.getUTCDate()).padStart(2, "0");
  return `${nextYear}-${nextMonth}-${nextDay}`;
}

export function weekdayShort(iso: string): WeekdayShort {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    timeZone: "UTC",
  }).format(new Date(`${iso}T00:00:00Z`)) as WeekdayShort;
}

export const DEMO_TODAY = toLocalIsoDate();

export function demoDate(offsetDays: number): string {
  return addDaysIso(DEMO_TODAY, offsetDays);
}

export function demoDateTime(offsetDays: number, hhmm: string): string {
  return `${demoDate(offsetDays)}T${hhmm}:00`;
}
