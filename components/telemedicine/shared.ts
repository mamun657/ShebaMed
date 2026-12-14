export const teleTz = "Asia/Dhaka";

export function dhakaDay(value: string | Date) {
  return new Date(value).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: teleTz,
  });
}

export function dhakaDate(value: string | Date) {
  return new Date(value).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: teleTz,
  });
}

export function dhakaTime(value: string | Date) {
  return new Date(value).toLocaleTimeString("en-GB", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: teleTz,
  });
}

export function dhakaSlot(value: string | Date) {
  return `${dhakaDay(value)} · ${dhakaTime(value)}`;
}

export function nextDays(count: number) {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: teleTz,
  }).format(now);
  const days: string[] = [];
  for (let i = 0; i < count; i += 1)
    days.push(
      new Date(Date.parse(`${parts}T00:00:00Z`) + i * 86400000)
        .toISOString()
        .slice(0, 10),
    );
  return days;
}

export type Appointment = {
  id: string;
  patientId: string;
  doctorId: string;
  startAt: string;
  endAt: string;
  status: string;
  reason: string;
  feeBdt: number;
  doctorSnapshot?: { name?: string; specialization?: string | null; workplace?: string | null };
  patientSnapshot?: { name?: string; age?: number | null };
  expired: boolean;
  canJoin: boolean;
  prescriptions?: {
    id: string;
    prescriptionNumber: string;
    version: number;
    status: string;
    documentId: string | null;
  }[];
};

export const statusLabel: Record<string, string> = {
  REQUESTED: "Requested",
  CONFIRMED: "Confirmed",
  IN_PROGRESS: "In progress",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
  REJECTED: "Rejected",
};

export function badgeClass(status: string) {
  if (status === "CONFIRMED" || status === "IN_PROGRESS") return "badge good";
  if (status === "REQUESTED" || status === "COMPLETED") return "badge";
  return "badge bad";
}
