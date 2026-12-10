"use client";

import { useId, useState, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/demo-kit";
import { Localize, translate, translateTemplate, useI18n } from "@/lib/i18n";
import { allWeekdays, planInputSchema, type MedicationPlanView, type PlanInput } from "@/lib/medadhere";
import { weekdayLabels } from "./medadhere-format";

export interface MedicineDraft {
  key: string;
  id?: string;
  name: string;
  strength: string;
  dosage: string;
  route: string;
  frequency: string;
  times: string[];
  weekdays: number[];
  durationDays: string;
  startDate: string;
  endDate: string;
  instructions: string;
  asNeeded: boolean;
  sourceDocumentId: string | null;
  sourceMedicineIndex: number | null;
  sourceText?: string;
}

export interface PlanDraft {
  id?: string;
  name: string;
  startDate: string;
  endDate: string;
  timezone: string;
  instructions: string;
  medicines: MedicineDraft[];
}

let draftSequence = 0;
const nextKey = () => `medicine-${++draftSequence}`;

export function emptyMedicine(partial: Partial<MedicineDraft> = {}): MedicineDraft {
  return {
    key: nextKey(),
    name: "",
    strength: "",
    dosage: "",
    route: "",
    frequency: "",
    times: ["08:00"],
    weekdays: [...allWeekdays],
    durationDays: "",
    startDate: "",
    endDate: "",
    instructions: "",
    asNeeded: false,
    sourceDocumentId: null,
    sourceMedicineIndex: null,
    ...partial,
  };
}

export function emptyPlan(today: string, timezone: string, medicines?: MedicineDraft[]): PlanDraft {
  return {
    name: "",
    startDate: today,
    endDate: "",
    timezone,
    instructions: "",
    medicines: medicines?.length ? medicines : [emptyMedicine()],
  };
}

export function draftFromPlan(plan: MedicationPlanView): PlanDraft {
  return {
    id: plan.id,
    name: plan.name,
    startDate: plan.startDate,
    endDate: plan.endDate ?? "",
    timezone: plan.timezone,
    instructions: plan.instructions,
    medicines: plan.medicines.map((medicine) => ({
      key: nextKey(),
      id: medicine.id,
      name: medicine.name,
      strength: medicine.strength,
      dosage: medicine.dosage,
      route: medicine.route,
      frequency: medicine.frequency,
      times: [...medicine.times],
      weekdays: [...medicine.weekdays],
      durationDays: medicine.durationDays ? String(medicine.durationDays) : "",
      startDate: medicine.startDate ?? "",
      endDate: medicine.endDate ?? "",
      instructions: medicine.instructions,
      asNeeded: medicine.asNeeded,
      sourceDocumentId: medicine.sourceDocumentId,
      sourceMedicineIndex: medicine.sourceMedicineIndex,
      sourceText: medicine.sourceText ?? undefined,
    })),
  };
}

function toPayload(draft: PlanDraft) {
  return {
    name: draft.name,
    startDate: draft.startDate,
    endDate: draft.endDate || null,
    timezone: draft.timezone,
    instructions: draft.instructions,
    medicines: draft.medicines.map((medicine) => ({
      ...(medicine.id ? { id: medicine.id } : {}),
      name: medicine.name,
      strength: medicine.strength,
      dosage: medicine.dosage,
      route: medicine.route,
      frequency: medicine.frequency,
      times: medicine.asNeeded ? [] : [...medicine.times].sort(),
      weekdays: [...medicine.weekdays].sort(),
      durationDays: medicine.durationDays ? Number(medicine.durationDays) : null,
      startDate: medicine.startDate || null,
      endDate: medicine.endDate || null,
      instructions: medicine.instructions,
      asNeeded: medicine.asNeeded,
      sourceDocumentId: medicine.sourceDocumentId,
      sourceMedicineIndex: medicine.sourceMedicineIndex,
    })),
  };
}

export function MedicationPlanForm({
  initial,
  timezones,
  saving,
  onSubmit,
  onCancel,
}: {
  initial: PlanDraft;
  timezones: string[];
  saving: boolean;
  onSubmit: (payload: PlanInput) => void;
  onCancel: () => void;
}) {
  const { locale } = useI18n();
  const formId = useId().replaceAll(":", "");
  const [draft, setDraft] = useState<PlanDraft>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pendingRemoval, setPendingRemoval] = useState<number | null>(null);
  const zoneChoices = [...new Set([initial.timezone, ...timezones])];

  const updateMedicine = (index: number, patch: Partial<MedicineDraft>) =>
    setDraft((current) => ({
      ...current,
      medicines: current.medicines.map((medicine, position) => (position === index ? { ...medicine, ...patch } : medicine)),
    }));

  const removeMedicine = (index: number) =>
    setDraft((current) => ({ ...current, medicines: current.medicines.filter((_, position) => position !== index) }));

  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = planInputSchema.safeParse(toPayload(draft));
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.map(String).join(".");
        if (!next[key]) next[key] = issue.message;
      }
      setErrors(next);
      return;
    }
    setErrors({});
    onSubmit(parsed.data);
  }

  const fieldError = (key: string) =>
    errors[key] ? (
      <span className="error field-error" role="alert">
        {translate(errors[key], locale)}
      </span>
    ) : null;
  const timeError = (index: number) =>
    errors[`medicines.${index}.times`] ??
    Object.entries(errors).find(([key]) => key.startsWith(`medicines.${index}.times.`))?.[1];

  return (
    <Localize>
      <form className="med-plan-form" onSubmit={submit} noValidate>
        {Object.keys(errors).length > 0 && (
          <div className="error" role="alert">
            Check the highlighted fields before saving.
          </div>
        )}
        <label htmlFor={`${formId}-name`}>
          Plan name
          <input
            id={`${formId}-name`}
            value={draft.name}
            maxLength={120}
            aria-invalid={!!errors.name}
            onChange={(event) => setDraft({ ...draft, name: event.target.value })}
          />
          {fieldError("name")}
        </label>
        <div className="med-date-grid">
          <label htmlFor={`${formId}-start`}>
            Start date
            <input
              id={`${formId}-start`}
              type="date"
              value={draft.startDate}
              aria-invalid={!!errors.startDate}
              onChange={(event) => setDraft({ ...draft, startDate: event.target.value })}
            />
            {fieldError("startDate")}
          </label>
          <label htmlFor={`${formId}-end`}>
            End date (optional)
            <input
              id={`${formId}-end`}
              type="date"
              value={draft.endDate}
              min={draft.startDate || undefined}
              aria-invalid={!!errors.endDate}
              onChange={(event) => setDraft({ ...draft, endDate: event.target.value })}
            />
            {fieldError("endDate")}
          </label>
          <label htmlFor={`${formId}-zone`}>
            Time zone
            <select
              id={`${formId}-zone`}
              value={draft.timezone}
              onChange={(event) => setDraft({ ...draft, timezone: event.target.value })}
            >
              {zoneChoices.map((zone) => (
                <option key={zone} value={zone} translate="no">
                  {zone}
                </option>
              ))}
            </select>
            {fieldError("timezone")}
          </label>
        </div>
        <label htmlFor={`${formId}-instructions`}>
          Plan instructions (optional)
          <textarea
            id={`${formId}-instructions`}
            value={draft.instructions}
            maxLength={500}
            rows={2}
            onChange={(event) => setDraft({ ...draft, instructions: event.target.value })}
          />
        </label>
        {fieldError("medicines")}
        {draft.medicines.map((medicine, index) => {
          const prefix = `${formId}-m${index}`;
          const errorKey = (field: string) => `medicines.${index}.${field}`;
          const timesMessage = timeError(index);
          return (
            <fieldset key={medicine.key} className="med-medicine-fields">
              <legend>{translateTemplate("Medicine {number}", { number: index + 1 }, locale)}</legend>
              {medicine.sourceDocumentId && (
                <p className="med-source-note">
                  From prescription
                  {medicine.sourceText ? (
                    <>
                      {": "}
                      <span className="medical-content">{medicine.sourceText}</span>
                    </>
                  ) : null}
                </p>
              )}
              <div className="med-medicine-grid">
                <label htmlFor={`${prefix}-name`}>
                  Medicine name
                  <input
                    id={`${prefix}-name`}
                    className="medical-value"
                    value={medicine.name}
                    maxLength={120}
                    aria-invalid={!!errors[errorKey("name")]}
                    onChange={(event) => updateMedicine(index, { name: event.target.value })}
                  />
                  {fieldError(errorKey("name"))}
                </label>
                <label htmlFor={`${prefix}-strength`}>
                  Strength
                  <input
                    id={`${prefix}-strength`}
                    className="medical-value"
                    value={medicine.strength}
                    maxLength={60}
                    placeholder="500 mg"
                    aria-invalid={!!errors[errorKey("strength")]}
                    onChange={(event) => updateMedicine(index, { strength: event.target.value })}
                  />
                  {fieldError(errorKey("strength"))}
                </label>
                <label htmlFor={`${prefix}-dosage`}>
                  Dosage
                  <input
                    id={`${prefix}-dosage`}
                    value={medicine.dosage}
                    maxLength={120}
                    placeholder="1 tablet"
                    aria-invalid={!!errors[errorKey("dosage")]}
                    onChange={(event) => updateMedicine(index, { dosage: event.target.value })}
                  />
                  {fieldError(errorKey("dosage"))}
                </label>
                <label htmlFor={`${prefix}-route`}>
                  Route (optional)
                  <input
                    id={`${prefix}-route`}
                    value={medicine.route}
                    maxLength={60}
                    placeholder="By mouth"
                    onChange={(event) => updateMedicine(index, { route: event.target.value })}
                  />
                </label>
                <label htmlFor={`${prefix}-frequency`}>
                  Frequency
                  <input
                    id={`${prefix}-frequency`}
                    value={medicine.frequency}
                    maxLength={80}
                    placeholder="Twice daily"
                    aria-invalid={!!errors[errorKey("frequency")]}
                    onChange={(event) => updateMedicine(index, { frequency: event.target.value })}
                  />
                  {fieldError(errorKey("frequency"))}
                </label>
                <label htmlFor={`${prefix}-duration`}>
                  Duration in days (optional)
                  <input
                    id={`${prefix}-duration`}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={3650}
                    value={medicine.durationDays}
                    aria-invalid={!!errors[errorKey("durationDays")]}
                    onChange={(event) => updateMedicine(index, { durationDays: event.target.value })}
                  />
                  {fieldError(errorKey("durationDays"))}
                </label>
                <label htmlFor={`${prefix}-start`}>
                  Medicine start date (optional)
                  <input
                    id={`${prefix}-start`}
                    type="date"
                    value={medicine.startDate}
                    aria-invalid={!!errors[errorKey("startDate")]}
                    onChange={(event) => updateMedicine(index, { startDate: event.target.value })}
                  />
                  {fieldError(errorKey("startDate"))}
                </label>
                <label htmlFor={`${prefix}-end`}>
                  Medicine end date (optional)
                  <input
                    id={`${prefix}-end`}
                    type="date"
                    value={medicine.endDate}
                    aria-invalid={!!errors[errorKey("endDate")]}
                    onChange={(event) => updateMedicine(index, { endDate: event.target.value })}
                  />
                  {fieldError(errorKey("endDate"))}
                </label>
              </div>
              <label className="med-check" htmlFor={`${prefix}-prn`}>
                <input
                  id={`${prefix}-prn`}
                  type="checkbox"
                  checked={medicine.asNeeded}
                  onChange={(event) => updateMedicine(index, { asNeeded: event.target.checked })}
                />
                Take as needed (PRN)
              </label>
              {!medicine.asNeeded && (
                <fieldset className="med-time-list">
                  <legend>Dose times</legend>
                  {medicine.times.map((time, timeIndex) => (
                    <div className="med-time-row" key={`${medicine.key}-${timeIndex}`}>
                      <input
                        type="time"
                        step={60}
                        value={time}
                        aria-label={translateTemplate("Dose time {number}", { number: timeIndex + 1 }, locale)}
                        aria-invalid={!!timesMessage}
                        onChange={(event) =>
                          updateMedicine(index, {
                            times: medicine.times.map((value, position) => (position === timeIndex ? event.target.value : value)),
                          })
                        }
                      />
                      {medicine.times.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="small"
                          aria-label={translateTemplate("Remove dose time {number}", { number: timeIndex + 1 }, locale)}
                          onClick={() =>
                            updateMedicine(index, { times: medicine.times.filter((_, position) => position !== timeIndex) })
                          }
                        >
                          <Trash2 size={16} />
                        </Button>
                      )}
                    </div>
                  ))}
                  {timesMessage && (
                    <span className="error field-error" role="alert">
                      {translate(timesMessage, locale)}
                    </span>
                  )}
                  {medicine.times.length < 8 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="small"
                      onClick={() => updateMedicine(index, { times: [...medicine.times, ""] })}
                    >
                      <Plus size={16} /> Add time
                    </Button>
                  )}
                </fieldset>
              )}
              <fieldset className="med-weekday-grid">
                <legend>Days of the week</legend>
                {weekdayLabels.map((label, day) => (
                  <label key={label} className="med-check">
                    <input
                      type="checkbox"
                      checked={medicine.weekdays.includes(day)}
                      onChange={(event) =>
                        updateMedicine(index, {
                          weekdays: event.target.checked
                            ? [...medicine.weekdays, day]
                            : medicine.weekdays.filter((value) => value !== day),
                        })
                      }
                    />
                    {label}
                  </label>
                ))}
                {fieldError(errorKey("weekdays"))}
              </fieldset>
              <label htmlFor={`${prefix}-instructions`}>
                Medicine instructions (optional)
                <input
                  id={`${prefix}-instructions`}
                  value={medicine.instructions}
                  maxLength={300}
                  placeholder="After food"
                  onChange={(event) => updateMedicine(index, { instructions: event.target.value })}
                />
              </label>
              {draft.medicines.length > 1 && (
                <Button
                  type="button"
                  variant="outline"
                  size="small"
                  onClick={() => (medicine.id ? setPendingRemoval(index) : removeMedicine(index))}
                >
                  <Trash2 size={16} /> Remove medicine
                </Button>
              )}
            </fieldset>
          );
        })}
        {draft.medicines.length < 20 && (
          <Button
            type="button"
            variant="outline"
            onClick={() => setDraft({ ...draft, medicines: [...draft.medicines, emptyMedicine()] })}
          >
            <Plus size={16} /> Add another medicine
          </Button>
        )}
        <div className="demo-actions">
          <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save plan"}
          </Button>
        </div>
        <ConfirmDialog
          open={pendingRemoval !== null}
          title={translate("Remove this medicine?", locale)}
          description={translate(
            "Future unrecorded doses for this medicine will be removed when you save. Doses you already recorded stay in your history.",
            locale,
          )}
          confirmLabel={translate("Remove medicine", locale)}
          cancelLabel={translate("Cancel", locale)}
          onConfirm={() => {
            if (pendingRemoval !== null) removeMedicine(pendingRemoval);
            setPendingRemoval(null);
          }}
          onCancel={() => setPendingRemoval(null)}
        />
      </form>
    </Localize>
  );
}
