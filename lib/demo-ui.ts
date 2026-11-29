import type { DoctorFixture } from "../demo/doctor-fixtures";
import type { MedicationStatus } from "../demo/medication-fixtures";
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

export interface AdherenceDose {
  status: MedicationStatus | string;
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

export function adherenceSummary(
  doses: AdherenceDose[],
): { taken: number; skipped: number; missed: number; pending: number; rate: number } {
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
