function formatIsoDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function toLocalIsoDate(date = new Date()): string {
  return formatIsoDate(date);
}

export function addDaysIso(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

export function weekdayShort(
  iso: string,
): "Mon" | "Tue" | "Wed" | "Thu" | "Fri" | "Sat" | "Sun" {
  const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
  return weekdays[new Date(`${iso}T00:00:00Z`).getUTCDay()];
}

export const DEMO_TODAY = toLocalIsoDate();

export function demoDate(offsetDays: number): string {
  return addDaysIso(DEMO_TODAY, offsetDays);
}

export function demoDateTime(offsetDays: number, hhmm: string): string {
  return `${demoDate(offsetDays)}T${hhmm}:00`;
}
