"use client";

import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Localize, translate, useI18n } from "@/lib/i18n";
import {
  allWeekdays,
  defaultSlotTimes,
  isTimeInSlot,
  isValidDate,
  timeSlotOf,
  timeSlots,
  type MedicationPlanView,
  type PlanInput,
  type PrescriptionView,
  type StoredMedicine,
  type TimeSlot,
} from "@/lib/medadhere";
import type { LoadFailure } from "./medadhere-format";

const slotLabels: Record<TimeSlot, string> = {
  MORNING: "Morning",
  AFTERNOON: "Afternoon",
  NIGHT: "Night",
};

const slotTimeErrors: Record<TimeSlot, string> = {
  MORNING: "Morning time must be between 4:00 AM and 11:59 AM",
  AFTERNOON: "Afternoon time must be between 12:00 PM and 4:59 PM",
  NIGHT: "Night time must be between 5:00 PM and 3:59 AM",
};

function isCustomSchedule(medicine: StoredMedicine) {
  if (medicine.asNeeded || medicine.durationDays || medicine.weekdays.length < 7) return true;
  const slots = new Set(medicine.times.map(timeSlotOf));
  return slots.size !== medicine.times.length;
}

export function medicineToInput(medicine: StoredMedicine) {
  return {
    id: medicine.id,
    name: medicine.name,
    strength: medicine.strength,
    dosage: medicine.dosage,
    route: medicine.route,
    frequency: medicine.frequency,
    times: [...medicine.times],
    weekdays: [...medicine.weekdays],
    durationDays: medicine.durationDays,
    startDate: medicine.startDate,
    endDate: medicine.endDate,
    instructions: medicine.instructions,
    asNeeded: medicine.asNeeded,
    sourceDocumentId: medicine.sourceDocumentId,
    sourceMedicineIndex: medicine.sourceMedicineIndex,
  };
}

export function AddMedicineForm({
  today,
  timezone,
  plan,
  medicine,
  prefill,
  planName,
  notice,
  prescriptions,
  prescriptionsLoading,
  prescriptionsFailure,
  onRetryPrescriptions,
  saving,
  onSubmit,
  onCancel,
}: {
  today: string;
  timezone: string;
  plan?: MedicationPlanView;
  medicine?: StoredMedicine;
  prefill?: StoredMedicine;
  planName?: string;
  notice?: string;
  prescriptions: PrescriptionView[] | null;
  prescriptionsLoading: boolean;
  prescriptionsFailure: LoadFailure | null;
  onRetryPrescriptions: () => void;
  saving: boolean;
  onSubmit: (payload: PlanInput) => void;
  onCancel: () => void;
}) {
  const { locale } = useI18n();
  const formId = useId().replaceAll(":", "");
  const editing = !!(plan && medicine);
  const custom = editing ? isCustomSchedule(medicine!) : false;
  const [name, setName] = useState(medicine?.name ?? prefill?.name ?? "");
  const [strength, setStrength] = useState(medicine?.strength ?? prefill?.strength ?? "");
  const [slotTimes, setSlotTimes] = useState<Record<TimeSlot, string | null>>(() => {
    const initial: Record<TimeSlot, string | null> = { MORNING: null, AFTERNOON: null, NIGHT: null };
    if (medicine && !custom) {
      for (const time of medicine.times) initial[timeSlotOf(time)] = time;
    }
    return initial;
  });
  const [startDate, setStartDate] = useState(plan?.startDate ?? today);
  const [endDate, setEndDate] = useState(plan?.endDate ?? "");
  const [source, setSource] = useState<string>("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const selectedSlots = timeSlots.filter((slot) => slotTimes[slot] !== null);
  const prescriptionOptions = (prescriptions ?? []).flatMap((prescription) =>
    prescription.medicines.map((item) => ({
      key: `${prescription.id}:${item.index}`,
      label: `${item.name}${item.strength ? ` ${item.strength}` : ""}`,
      name: item.name,
      strength: item.strength ?? "",
      sourceDocumentId: prescription.id,
      sourceMedicineIndex: item.index,
    })),
  );

  function toggleSlot(slot: TimeSlot) {
    setSlotTimes((current) => ({
      ...current,
      [slot]: current[slot] === null ? defaultSlotTimes[slot] : null,
    }));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (!name.trim()) next.name = "Medicine name is required.";
    if (!strength.trim()) next.strength = "Strength is required.";
    if (!custom && !selectedSlots.length) next.slots = "Choose when you will take it.";
    for (const slot of selectedSlots) {
      const time = slotTimes[slot]!;
      if (!isTimeInSlot(time, slot)) next[`time-${slot}`] = slotTimeErrors[slot];
    }
    if (!isValidDate(startDate)) next.startDate = "Use a valid date.";
    if (endDate && (!isValidDate(endDate) || endDate < startDate)) next.endDate = "End date must be on or after the start date.";
    setErrors(next);
    if (Object.keys(next).length) return;
    const chosen = source ? prescriptionOptions.find((option) => option.key === source) : undefined;
    const times = selectedSlots.map((slot) => slotTimes[slot]!).sort();
    const base = medicine ?? prefill;
    const updated = {
      ...(medicine ? medicineToInput(medicine) : {}),
      ...(medicine ? { id: medicine.id } : {}),
      name: name.trim(),
      strength: strength.trim(),
      dosage: base?.dosage ?? "",
      route: base?.route ?? "",
      frequency: base?.frequency ?? "",
      times: custom ? [...medicine!.times] : times,
      weekdays: base?.weekdays ?? [...allWeekdays],
      durationDays: base?.durationDays ?? null,
      startDate: null,
      endDate: null,
      instructions: base?.instructions ?? "",
      asNeeded: base?.asNeeded ?? false,
      sourceDocumentId: chosen?.sourceDocumentId ?? base?.sourceDocumentId ?? null,
      sourceMedicineIndex: chosen?.sourceMedicineIndex ?? base?.sourceMedicineIndex ?? null,
    };
    const others = editing ? plan!.medicines.filter((item) => item.id !== medicine!.id).map(medicineToInput) : [];
    onSubmit({
      name: planName ?? (editing && plan!.medicines.length > 1 ? plan!.name : name.trim()),
      startDate,
      endDate: endDate || null,
      timezone: plan?.timezone ?? timezone,
      instructions: plan?.instructions ?? "",
      medicines: [...others, updated],
    });
  }

  const fieldError = (key: string) =>
    errors[key] ? (
      <span className="error field-error" role="alert">
        {translate(errors[key], locale)}
      </span>
    ) : null;

  return (
    <Localize>
      <form className="med-plan-form" onSubmit={submit} noValidate>
        {notice && (
          <p className="med-source-note" role="status">
            {translate(notice, locale)}
          </p>
        )}
        {prescriptionsLoading && (
          <p role="status">{translate("Loading eligible prescriptions…", locale)}</p>
        )}
        {prescriptionsFailure && (
          <div className="error" role="alert">
            {prescriptionsFailure.message}{" "}
            <Button type="button" variant="outline" size="small" onClick={onRetryPrescriptions}>
              {translate("Try again", locale)}
            </Button>
          </div>
        )}
        {prescriptionOptions.length > 0 && !editing && (
          <label htmlFor={`${formId}-source`}>
            Fill from a confirmed prescription (optional)
            <select
              id={`${formId}-source`}
              value={source}
              onChange={(event) => {
                const key = event.target.value;
                setSource(key);
                const option = prescriptionOptions.find((item) => item.key === key);
                if (option) {
                  setName(option.name);
                  setStrength(option.strength);
                }
              }}
            >
              <option value="">Enter the medicine yourself</option>
              {prescriptionOptions.map((option) => (
                <option key={option.key} value={option.key} className="medical-value">
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <label htmlFor={`${formId}-name`}>
          Medicine name
          <input
            id={`${formId}-name`}
            className="medical-value"
            value={name}
            maxLength={120}
            aria-invalid={!!errors.name}
            onChange={(event) => setName(event.target.value)}
          />
          {fieldError("name")}
        </label>
        <label htmlFor={`${formId}-strength`}>
          Dose / strength
          <input
            id={`${formId}-strength`}
            className="medical-value"
            value={strength}
            maxLength={60}
            placeholder="500 mg"
            aria-invalid={!!errors.strength}
            onChange={(event) => setStrength(event.target.value)}
          />
          {fieldError("strength")}
        </label>
        {custom ? (
          <p className="med-source-note">This medicine has a custom schedule. Its dose times stay unchanged.</p>
        ) : (
          <fieldset className="med-slot-picker">
            <legend>When will you take it?</legend>
            {fieldError("slots")}
            <div className="med-slot-toggles" role="group">
              {timeSlots.map((slot) => (
                <button
                  key={slot}
                  type="button"
                  className="med-slot-toggle"
                  aria-pressed={slotTimes[slot] !== null}
                  onClick={() => toggleSlot(slot)}
                >
                  {translate(slotLabels[slot], locale)}
                </button>
              ))}
            </div>
            {selectedSlots.map((slot) => (
              <label key={slot} htmlFor={`${formId}-time-${slot}`} className="med-slot-time">
                {`${translate(slotLabels[slot], locale)} — ${translate("Exact time", locale)}`}
                <input
                  id={`${formId}-time-${slot}`}
                  type="time"
                  step={60}
                  value={slotTimes[slot]!}
                  aria-invalid={!!errors[`time-${slot}`]}
                  onChange={(event) => setSlotTimes((current) => ({ ...current, [slot]: event.target.value }))}
                />
                {fieldError(`time-${slot}`)}
              </label>
            ))}
          </fieldset>
        )}
        <div className="med-date-grid">
          <label htmlFor={`${formId}-start`}>
            Start date
            <input
              id={`${formId}-start`}
              type="date"
              value={startDate}
              aria-invalid={!!errors.startDate}
              onChange={(event) => setStartDate(event.target.value)}
            />
            {fieldError("startDate")}
          </label>
          <label htmlFor={`${formId}-end`}>
            End date (optional)
            <input
              id={`${formId}-end`}
              type="date"
              value={endDate}
              min={startDate || undefined}
              aria-invalid={!!errors.endDate}
              onChange={(event) => setEndDate(event.target.value)}
            />
            {fieldError("endDate")}
          </label>
        </div>
        <div className="demo-actions">
          <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </Localize>
  );
}
