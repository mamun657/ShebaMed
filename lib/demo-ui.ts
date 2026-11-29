import type { DoctorFixture } from "../demo/doctor-fixtures";
import type { AppointmentFixture } from "../demo/appointment-fixtures";
import type {
  MedicationDoseFixture,
  MedicationFixture,
  MedicationStatus,
} from "../demo/medication-fixtures";
import type { PharmacyFixture } from "../demo/pharmacy-fixtures";

export interface MedicationPlanMedicineDraft {
  name: string;
  strength: string;
  dosage: string;
  frequency: string;
  times: {
    morning: boolean;
    afternoon: boolean;
    night: boolean;
  };
}

export interface MedicationPlanDraft {
  name: string;
  startDate: string;
  endDate: string;
  instructions?: string;
  medicines: MedicationPlanMedicineDraft[];
}

export function timesFromFrequency(frequency: string) {
  const value = normalized(frequency);
  const threeTimes = /\bthree\b|\b3\s*times?\b|\btds\b|\btid\b/.test(value);
  if (threeTimes) {
    return { morning: true, afternoon: true, night: true };
  }
  const twice = /\btwice\b|\b2\s*times?\b|\bbd\b|\bbid\b/.test(value);
  if (twice) {
    return { morning: true, afternoon: false, night: true };
  }
  if (/\bnight\b|\bbedtime\b|\bevening\b/.test(value)) {
    return { morning: false, afternoon: false, night: true };
  }
  return { morning: true, afternoon: false, night: false };
}

export interface AdherenceDose {
  status: MedicationStatus | string;
}

export interface ScheduledMedicationDose extends MedicationDoseFixture {
  medicationId: string;
  medicationName: string;
  strength: string;
  dosage: string;
  frequency: string;
  durationDays: number;
  source: string;
  instructions: string;
}

export interface AdherenceSummary {
  taken: number;
  skipped: number;
  missed: number;
  pending: number;
  rate: number;
}

export interface DoctorFilters {
  query?: string;
  specialty?: string;
  mode?: string;
  availability?: string;
}

export interface PharmacyFilters {
  query?: string;
  area?: string;
}

export type DemoOrderStatus =
  | "Draft"
  | "Requested"
  | "Accepted"
  | "Preparing"
  | "Ready for Pickup"
  | "Completed"
  | "Cancelled";

const parseDate = (value: string): number => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return Number.NaN;
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return Number.NaN;
  }
  return date.getTime();
};

function parseDemoDateTime(value: string): Date {
  const hasTimezone = /(?:Z|[+-]\d{2}:\d{2})$/i.test(value);
  const parsed = new Date(
    value.includes("T") && !hasTimezone ? `${value}Z` : value,
  );
  return parsed;
}

function formatDemoTime(value: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "UTC",
  })
    .format(value)
    .toUpperCase();
}

export function formatDemoDate(value: string): string {
  const date = parseDemoDateTime(value);
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export function formatDemoDateTime(value: string, time?: string): string {
  const dateAndTime = time
    ? `${value}T${timeToIsoTime(time)}`
    : value;
  const date = parseDemoDateTime(dateAndTime);
  if (!Number.isFinite(date.getTime())) return time ? `${value}, ${time}` : value;
  return `${formatDemoDate(dateAndTime)}, ${formatDemoTime(date)}`;
}

function timeToIsoTime(value: string): string {
  const match = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(value);
  if (!match) return value;
  const hour = (Number(match[1]) % 12) + (match[3].toUpperCase() === "PM" ? 12 : 0);
  return `${String(hour).padStart(2, "0")}:${match[2]}:00Z`;
}

const normalized = (value: string | undefined): string =>
  (value ?? "").trim().toLocaleLowerCase();

export function validateMedicationPlan(
  draft: MedicationPlanDraft,
): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!draft.name.trim()) errors.name = "Plan name is required.";
  if (!draft.startDate) errors.startDate = "Start date is required.";
  if (draft.startDate && !Number.isFinite(parseDate(draft.startDate))) {
    errors.startDate = "Enter a valid start date.";
  }
  if (draft.endDate && !Number.isFinite(parseDate(draft.endDate))) {
    errors.endDate = "Enter a valid end date.";
  } else if (
    draft.startDate &&
    draft.endDate &&
    planDurationDays(draft.startDate, draft.endDate) < 0
  ) {
    errors.endDate = "End date must be on or after the start date.";
  }
  if (draft.medicines.length === 0) {
    errors.medicines = "Add at least one medicine.";
  }
  draft.medicines.forEach((medicine, index) => {
    const key = `medicines.${index}`;
    if (!medicine.name.trim()) errors[`${key}.name`] = "Medicine name is required.";
    if (!medicine.strength.trim()) errors[`${key}.strength`] = "Strength is required.";
    if (!medicine.dosage.trim()) errors[`${key}.dosage`] = "Dosage is required.";
    if (!medicine.frequency.trim()) errors[`${key}.frequency`] = "Frequency is required.";
    if (!Object.values(medicine.times).some(Boolean)) {
      errors[`${key}.times`] = "Choose at least one time of day.";
    }
  });
  return errors;
}

export function planDurationDays(start: string, end: string): number {
  const startTime = parseDate(start);
  const endTime = parseDate(end);
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime)) return 0;
  return Math.round((endTime - startTime) / 86_400_000);
}

function timeInMinutes(value: string): number {
  const match = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(value);
  if (!match) return Number.POSITIVE_INFINITY;
  const hours = Number(match[1]) % 12;
  const minutes = Number(match[2]);
  return (hours + (match[3].toUpperCase() === "PM" ? 12 : 0)) * 60 + minutes;
}

export function getDailyMedicationDoses(
  medications: MedicationFixture[],
): ScheduledMedicationDose[] {
  return medications
    .flatMap((medication) =>
      medication.doses.map((dose) => ({
        ...dose,
        medicationId: medication.id,
        medicationName: medication.name,
        strength: medication.strength,
        dosage: medication.dosage,
        frequency: medication.frequency,
        durationDays: medication.durationDays,
        source: medication.source,
        instructions: medication.instructions,
      })),
    )
    .sort((first, second) => timeInMinutes(first.time) - timeInMinutes(second.time));
}

export function getNextMedicationDose(
  doses: ScheduledMedicationDose[],
): ScheduledMedicationDose | undefined {
  return [...doses]
    .filter((dose) => dose.status === "Pending" || dose.status === "Upcoming")
    .sort((first, second) => timeInMinutes(first.time) - timeInMinutes(second.time))[0];
}

export function adherenceSummary(
  doses: AdherenceDose[],
): AdherenceSummary {
  const summary = { taken: 0, skipped: 0, missed: 0, pending: 0, rate: 0 };
  for (const dose of doses) {
    switch (dose.status.toLocaleLowerCase()) {
      case "taken":
        summary.taken += 1;
        break;
      case "skipped":
        summary.skipped += 1;
        break;
      case "missed":
        summary.missed += 1;
        break;
      case "pending":
      case "upcoming":
        summary.pending += 1;
        break;
      default:
        break;
    }
  }
  const completed = summary.taken + summary.skipped + summary.missed;
  summary.rate = completed === 0 ? 0 : Math.round((summary.taken / completed) * 100);
  return summary;
}

export function isSlotBookable(slot: string, bookedSlots: string[]): boolean {
  return !bookedSlots.some(
    (booked) => normalized(booked) === normalized(slot),
  );
}

export function occupiedSlots(
  doctor: DoctorFixture,
  date: string,
  appointments: AppointmentFixture[],
  excludeAppointmentId?: string,
): string[] {
  const slots = new Map<string, string>();
  for (const slot of doctor.bookedSlots) {
    slots.set(normalized(slot), slot);
  }
  for (const appointment of appointments) {
    if (
      appointment.doctorId === doctor.id &&
      appointment.date === date &&
      appointment.status !== "Cancelled" &&
      appointment.id !== excludeAppointmentId
    ) {
      slots.set(normalized(appointment.time), appointment.time);
    }
  }
  return [...slots.values()];
}

export function filterDoctors<T extends DoctorFixture>(
  doctors: T[],
  filters: DoctorFilters,
): T[] {
  const query = normalized(filters.query);
  const specialty = normalized(filters.specialty);
  const mode = normalized(filters.mode);
  const availability = normalized(filters.availability);
  return doctors.filter((doctor) => {
    const queryMatches =
      !query ||
      `${doctor.name} ${doctor.specialty} ${doctor.biography}`
        .toLocaleLowerCase()
        .includes(query);
    const specialtyMatches =
      !specialty ||
      specialty === "all" ||
      normalized(doctor.specialty) === specialty;
    const modeMatches =
      !mode ||
      mode === "all" ||
      doctor.consultationModes.some(
        (consultationMode) => normalized(consultationMode) === mode,
      );
    const availabilityMatches =
      !availability ||
      availability === "all" ||
      normalized(doctor.availability).includes(availability) ||
      doctor.availableDays.some(
        (day) => normalized(day) === availability,
      );
    return queryMatches && specialtyMatches && modeMatches && availabilityMatches;
  });
}

export function filterPharmacies<T extends PharmacyFixture>(
  pharmacies: T[],
  filters: PharmacyFilters,
): T[] {
  const query = normalized(filters.query);
  const area = normalized(filters.area);
  return pharmacies.filter((pharmacy) => {
    const queryMatches =
      !query ||
      `${pharmacy.name} ${pharmacy.area} ${pharmacy.address}`
        .toLocaleLowerCase()
        .includes(query);
    const areaMatches =
      !area ||
      area === "all" ||
      normalized(pharmacy.area) === area;
    return queryMatches && areaMatches;
  });
}

const orderStatuses: DemoOrderStatus[] = [
  "Draft",
  "Requested",
  "Accepted",
  "Preparing",
  "Ready for Pickup",
  "Completed",
  "Cancelled",
];

export function nextOrderStatus(status: DemoOrderStatus): DemoOrderStatus {
  if (status === "Completed" || status === "Cancelled") return status;
  const index = orderStatuses.indexOf(status);
  return index < 0 ? status : orderStatuses[index + 1] ?? status;
}
