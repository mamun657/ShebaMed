"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DemoBadge,
  Modal,
} from "@/components/ui/demo-kit";
import {
  prescriptionFixtures,
  type MedicationTime,
} from "@/demo/medication-fixtures";
import {
  validateMedicationPlan,
  type MedicationPlanDraft,
  type MedicationPlanMedicineDraft,
} from "@/lib/demo-ui";

const blankMedicine = (): MedicationPlanMedicineDraft => ({
  name: "",
  strength: "",
  dosage: "",
  frequency: "",
  times: { morning: false, afternoon: false, night: false },
});

const blankDraft = (): MedicationPlanDraft => ({
  name: "",
  startDate: "",
  endDate: "",
  medicines: [blankMedicine()],
});

const timeKeys: { label: MedicationTime; key: keyof MedicationPlanMedicineDraft["times"] }[] =
  [
    { label: "Morning", key: "morning" },
    { label: "Afternoon", key: "afternoon" },
    { label: "Night", key: "night" },
  ];

export function MedicationPlanForm({
  onClose,
  onSave,
  initialDraft,
}: {
  onClose: () => void;
  onSave: (draft: MedicationPlanDraft) => void;
  initialDraft?: Partial<MedicationPlanDraft>;
}) {
  const [draft, setDraft] = useState<MedicationPlanDraft>(() => ({
    ...blankDraft(),
    ...initialDraft,
    medicines:
      initialDraft?.medicines?.map((medicine) => ({
        ...medicine,
        times: { ...medicine.times },
      })) ?? blankDraft().medicines,
  }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [prescriptionId, setPrescriptionId] = useState("");

  function updateMedicine(
    index: number,
    updater: (medicine: MedicationPlanMedicineDraft) => MedicationPlanMedicineDraft,
  ) {
    setDraft((current) => ({
      ...current,
      medicines: current.medicines.map((medicine, medicineIndex) =>
        medicineIndex === index ? updater(medicine) : medicine,
      ),
    }));
  }

  function selectPrescription(id: string) {
    setPrescriptionId(id);
    const prescription = prescriptionFixtures.find((item) => item.id === id);
    if (!prescription) return;
    setDraft((current) => ({
      ...current,
      medicines: prescription.medicines.map((medicine) => ({
        name: medicine.name,
        strength: medicine.strength,
        dosage: medicine.dosage,
        frequency: medicine.frequency,
        times: {
          morning: medicine.times.includes("Morning"),
          afternoon: medicine.times.includes("Afternoon"),
          night: medicine.times.includes("Night"),
        },
      })),
    }));
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validation = validateMedicationPlan(draft);
    setErrors(validation);
    if (Object.keys(validation).length) return;
    onSave(draft);
  }

  const duration =
    draft.startDate && draft.endDate
      ? Math.max(
          0,
          Math.round(
            (Date.parse(`${draft.endDate}T00:00:00Z`) -
              Date.parse(`${draft.startDate}T00:00:00Z`)) /
              86_400_000,
          ),
        )
      : 0;

  return (
    <Modal
      open
      onClose={onClose}
      title="Create medication plan"
      className="med-plan-modal"
    >
      <form className="med-plan-form" onSubmit={submit} noValidate>
        <DemoBadge kind="preview" />
        <p>
          Add synthetic medicine information to a local plan. Nothing is added
          to your medical record.
        </p>
        <label>
          Plan name
          <input
            value={draft.name}
            aria-invalid={Boolean(errors.name)}
            aria-describedby={errors.name ? "med-plan-name-error" : undefined}
            onChange={(event) =>
              setDraft((current) => ({ ...current, name: event.target.value }))
            }
          />
          {errors.name && (
            <small id="med-plan-name-error" className="med-field-error">
              {errors.name}
            </small>
          )}
        </label>
        <label>
          Prescription selection
          <select
            value={prescriptionId}
            onChange={(event) => selectPrescription(event.target.value)}
          >
            <option value="">Manual entry or select a demo prescription</option>
            {prescriptionFixtures.map((prescription) => (
              <option key={prescription.id} value={prescription.id}>
                {prescription.title} · {prescription.issuedBy}
              </option>
            ))}
          </select>
        </label>
        <div className="med-date-grid">
          <label>
            Start date
            <input
              type="date"
              value={draft.startDate}
              aria-invalid={Boolean(errors.startDate)}
              aria-describedby={
                errors.startDate ? "med-plan-start-error" : undefined
              }
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  startDate: event.target.value,
                }))
              }
            />
            {errors.startDate && (
              <small id="med-plan-start-error" className="med-field-error">
                {errors.startDate}
              </small>
            )}
          </label>
          <label>
            End date
            <input
              type="date"
              value={draft.endDate}
              aria-invalid={Boolean(errors.endDate)}
              aria-describedby={errors.endDate ? "med-plan-end-error" : undefined}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  endDate: event.target.value,
                }))
              }
            />
            {errors.endDate && (
              <small id="med-plan-end-error" className="med-field-error">
                {errors.endDate}
              </small>
            )}
          </label>
        </div>
        <p className="med-duration-copy">Duration: {duration} days</p>
        <div className="med-plan-medicines">
          <div className="med-plan-section-heading">
            <h3>Medicines</h3>
            <Button
              variant="outline"
              size="small"
              type="button"
              onClick={() =>
                setDraft((current) => ({
                  ...current,
                  medicines: [...current.medicines, blankMedicine()],
                }))
              }
            >
              <Plus size={15} /> Add medicine
            </Button>
          </div>
          {errors.medicines && (
            <small className="med-field-error" role="alert">
              {errors.medicines}
            </small>
          )}
          {draft.medicines.map((medicine, index) => (
            <fieldset className="med-plan-medicine" key={index}>
              <legend>Medicine {index + 1}</legend>
              <div className="med-medicine-fields">
                {(
                  [
                    ["name", "Medicine name"],
                    ["strength", "Strength"],
                    ["dosage", "Dosage"],
                    ["frequency", "Frequency"],
                  ] as const
                ).map(([key, label]) => {
                  const errorId = `med-plan-${index}-${key}-error`;
                  const errorKey = `medicines.${index}.${key}`;
                  return (
                    <label key={key}>
                      {label}
                      <input
                        value={medicine[key]}
                        aria-invalid={Boolean(errors[errorKey])}
                        aria-describedby={
                          errors[errorKey] ? errorId : undefined
                        }
                        onChange={(event) =>
                          updateMedicine(index, (item) => ({
                            ...item,
                            [key]: event.target.value,
                          }))
                        }
                      />
                      {errors[errorKey] && (
                        <small id={errorId} className="med-field-error">
                          {errors[errorKey]}
                        </small>
                      )}
                    </label>
                  );
                })}
              </div>
              <fieldset className="med-time-checkboxes">
                <legend>Schedule</legend>
                {timeKeys.map(({ label, key }) => (
                  <label className="med-checkbox-label" key={key}>
                    <input
                      type="checkbox"
                      checked={medicine.times[key]}
                      onChange={(event) =>
                        updateMedicine(index, (item) => ({
                          ...item,
                          times: {
                            ...item.times,
                            [key]: event.target.checked,
                          },
                        }))
                      }
                    />
                    {label}
                  </label>
                ))}
              </fieldset>
              {errors[`medicines.${index}.times`] && (
                <small className="med-field-error" role="alert">
                  {errors[`medicines.${index}.times`]}
                </small>
              )}
              {draft.medicines.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="small"
                  onClick={() =>
                    setDraft((current) => ({
                      ...current,
                      medicines: current.medicines.filter(
                        (_, medicineIndex) => medicineIndex !== index,
                      ),
                    }))
                  }
                >
                  <Trash2 size={15} /> Remove medicine
                </Button>
              )}
            </fieldset>
          ))}
        </div>
        <label>
          Additional instructions
          <textarea
            value={draft.instructions ?? ""}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                instructions: event.target.value,
              }))
            }
          />
        </label>
        <div className="demo-actions">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit">Save plan</Button>
        </div>
      </form>
    </Modal>
  );
}
