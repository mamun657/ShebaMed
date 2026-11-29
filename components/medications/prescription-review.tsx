"use client";

import { useState } from "react";
import { Check, Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DemoBadge, StatusBadge } from "@/components/ui/demo-kit";
import { Localize } from "@/lib/i18n";
import {
  prescriptionFixtures,
  type MedicationTime,
} from "@/demo/medication-fixtures";
import { formatDemoDate, timesFromFrequency } from "@/lib/demo-ui";

interface ExtractedMedicine {
  id: string;
  name: string;
  strength: string;
  dosage: string;
  frequency: string;
  times: MedicationTime[];
  durationDays: number;
  verified: boolean;
}

export function PrescriptionReview({
  onAddToPlan,
}: {
  onAddToPlan: (medicine: ExtractedMedicine) => void;
}) {
  const prescription = prescriptionFixtures[0];
  const [medicines, setMedicines] = useState<ExtractedMedicine[]>(
    prescription.medicines.map((medicine, index) => ({
      id: `${prescription.id}-${index}`,
      ...medicine,
      verified: false,
    })),
  );
  const [editing, setEditing] = useState<string | null>(null);

  function updateMedicine(
    id: string,
    key: "name" | "strength" | "dosage" | "frequency",
    value: string,
  ) {
    setMedicines((current) =>
      current.map((medicine) => {
        if (medicine.id !== id) return medicine;
        if (key !== "frequency") return { ...medicine, [key]: value };

        const inferredTimes = timesFromFrequency(value);
        const times: MedicationTime[] = [];
        if (inferredTimes.morning) times.push("Morning");
        if (inferredTimes.afternoon) times.push("Afternoon");
        if (inferredTimes.night) times.push("Night");
        return { ...medicine, frequency: value, times };
      }),
    );
  }

  return (
    <Localize>
      <section className="panel rx-review-panel">
      <div className="panel-heading">
        <div>
          <h2>Prescription review</h2>
          <p>Review the fictional extracted values before adding them to a plan.</p>
        </div>
        <DemoBadge kind="preview" />
      </div>
      <div className="notice">
        Extracted information requires patient or authorized clinician verification.
        No OCR is performed in this preview.
      </div>
      <div className="rx-review-grid">
        <article className="rx-document-preview">
          <span className="rx-document-symbol" aria-hidden="true" translate="no">Rx</span>
          <strong className="medical-value">{prescription.title}</strong>
          <small className="medical-value">
            {prescription.issuedBy} · {formatDemoDate(prescription.date)}
          </small>
          <p>Original document preview placeholder</p>
          <DemoBadge kind="demo" />
        </article>
        <div className="rx-extracted-list">
          {medicines.map((medicine) => (
            <article className="rx-extracted-row" key={medicine.id}>
              <div className="rx-extracted-heading">
                <div>
                  {editing === medicine.id ? (
                    <label>
                      Medicine name
                      <input
                        value={medicine.name}
                        onChange={(event) =>
                          updateMedicine(medicine.id, "name", event.target.value)
                        }
                      />
                    </label>
                  ) : (
                    <h3 className="medical-value">
                      {medicine.name} {medicine.strength}
                    </h3>
                  )}
                  <StatusBadge
                    status={medicine.verified ? "Confirmed (demo)" : "Needs review"}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="small"
                  aria-label={
                    editing === medicine.id
                      ? `Save ${medicine.name} edits`
                      : `Edit ${medicine.name}`
                  }
                  onClick={() =>
                    setEditing((current) =>
                      current === medicine.id ? null : medicine.id,
                    )
                  }
                >
                  {editing === medicine.id ? <Check size={16} /> : <Pencil size={16} />}
                  {editing === medicine.id ? "Save edit" : "Edit"}
                </Button>
              </div>
              {editing === medicine.id ? (
                <div className="rx-edit-fields">
                  {(
                    [
                      ["strength", "Strength"],
                      ["dosage", "Dosage"],
                      ["frequency", "Frequency"],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key}>
                      {label}
                      <input
                        value={medicine[key]}
                        onChange={(event) =>
                          updateMedicine(medicine.id, key, event.target.value)
                        }
                      />
                    </label>
                  ))}
                </div>
              ) : (
                <p className="medical-value">
                  {medicine.dosage} · {medicine.frequency} · {medicine.durationDays} days
                </p>
              )}
              <div className="demo-actions rx-row-actions">
                {!medicine.verified && (
                  <Button
                    type="button"
                    variant="outline"
                    size="small"
                    onClick={() =>
                      setMedicines((current) =>
                        current.map((item) =>
                          item.id === medicine.id
                            ? { ...item, verified: true }
                            : item,
                        ),
                      )
                    }
                  >
                    <Check size={15} /> Confirm row
                  </Button>
                )}
                <Button
                  type="button"
                  size="small"
                  onClick={() => onAddToPlan(medicine)}
                >
                  <Plus size={15} /> Add to plan
                </Button>
              </div>
            </article>
          ))}
        </div>
      </div>
      </section>
    </Localize>
  );
}
