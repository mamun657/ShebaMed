"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client-api";
import { Localize } from "@/lib/i18n";
import { PrescriptionSheet, type PrescriptionContent } from "./prescription-view";

type Medicine = {
  name: string;
  genericName: string;
  brandName: string;
  strength: string;
  dose: string;
  route: string;
  frequency: string;
  duration: string;
  quantity: string;
  instructions: string;
  refills: string;
};

type Prescription = {
  id: string;
  prescriptionNumber: string;
  version: number;
  status: string;
  clinical: {
    chiefComplaint: string;
    assessment: string;
    advice: string;
    followUp: string;
  };
  medicines: Medicine[];
  patientSnapshot: Record<string, unknown>;
  doctorSnapshot: Record<string, unknown>;
  issuedAt: string | null;
  supersededByDocumentId?: string | null;
  cancelReason?: string | null;
};

const emptyMedicine: Medicine = {
  name: "",
  genericName: "",
  brandName: "",
  strength: "",
  dose: "",
  route: "Oral",
  frequency: "",
  duration: "",
  quantity: "",
  instructions: "",
  refills: "",
};

const toMed = (m: Partial<Medicine>): Medicine => ({ ...emptyMedicine, ...m });

// Doctor-side prescription drafting/issuing inside the consultation panel.
export function PrescriptionBuilder({
  appointmentId,
  appointmentStatus,
}: {
  appointmentId: string;
  appointmentStatus: string;
}) {
  const [items, setItems] = useState<Prescription[]>([]);
  const [draft, setDraft] = useState<Prescription | null>(null);
  const [clinical, setClinical] = useState({
    chiefComplaint: "",
    assessment: "",
    advice: "",
    followUp: "",
  });
  const [medicines, setMedicines] = useState<Medicine[]>([{ ...emptyMedicine }]);
  const [preview, setPreview] = useState(false);
  const [attesting, setAttesting] = useState(false);
  const [attested, setAttested] = useState(false);
  const [reasonFor, setReasonFor] = useState<{
    kind: "amend" | "cancel";
    id: string;
  } | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const editable = ["IN_PROGRESS", "COMPLETED"].includes(appointmentStatus);

  const load = useCallback(async () => {
    try {
      const result = await api(`appointments/${appointmentId}/prescriptions`);
      const list: Prescription[] = result.prescriptions ?? [];
      setItems(list);
      const open = list.find((p) => p.status === "DRAFT") ?? null;
      setDraft(open);
      if (open) {
        setClinical({ ...open.clinical });
        setMedicines(open.medicines.map(toMed));
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }, [appointmentId]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const setMed = (index: number, key: keyof Medicine, value: string) =>
    setMedicines((list) =>
      list.map((m, i) => (i === index ? { ...m, [key]: value } : m)),
    );

  const payload = () => ({
    clinical,
    medicines: medicines.map((m) => ({
      ...m,
      refills: m.refills === "" ? null : Number(m.refills),
    })),
  });

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    setNote("");
    try {
      await fn();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveDraft = () =>
    run(async () => {
      if (draft)
        await api(`prescriptions/${draft.id}`, "PUT", payload());
      else
        await api(
          `appointments/${appointmentId}/prescription-draft`,
          "POST",
          payload(),
        );
      setNote("Draft saved.");
    });

  const issue = () =>
    run(async () => {
      const id = draft?.id;
      if (!id) return;
      await api(`prescriptions/${id}`, "PUT", payload());
      await api(`prescriptions/${id}/issue`, "POST", { attestation: true });
      setAttesting(false);
      setAttested(false);
      setPreview(false);
      setNote("Prescription issued to the patient.");
    });

  const actWithReason = () =>
    run(async () => {
      if (!reasonFor) return;
      await api(
        `prescriptions/${reasonFor.id}/${reasonFor.kind}`,
        "POST",
        { reason },
      );
      setReasonFor(null);
      setReason("");
    });

  const previewContent: PrescriptionContent = {
    prescriptionNumber: draft?.prescriptionNumber ?? "RX-DRAFT",
    version: draft?.version ?? 1,
    status: "DRAFT",
    issuedAt: draft?.issuedAt ?? null,
    doctorSnapshot:
      (draft?.doctorSnapshot as PrescriptionContent["doctorSnapshot"]) ?? {},
    patientSnapshot:
      (draft?.patientSnapshot as PrescriptionContent["patientSnapshot"]) ?? {},
    clinical,
    medicines: medicines.map((m) => ({
      ...m,
      refills: m.refills === "" ? null : Number(m.refills),
    })),
  };

  return (
    <Localize>
      {error && <div role="alert" className="error">{error}</div>}
      {note && <div role="status" className="notice">{note}</div>}
      {items.filter((p) => p.status !== "DRAFT").length > 0 && (
        <ul className="appointment-list">
          {items
            .filter((p) => p.status !== "DRAFT")
            .map((p) => (
              <li key={p.id} className="appointment-row">
                <div>
                  <strong>
                    {p.prescriptionNumber} · v{p.version}
                  </strong>
                  <span className={`badge ${p.status === "ISSUED" ? "good" : "bad"}`}>
                    {p.status}
                  </span>
                </div>
                <div className="row-actions">
                  {p.status === "ISSUED" && (
                    <>
                      <button
                        className="button outline small"
                        onClick={() => setReasonFor({ kind: "amend", id: p.id })}
                      >
                        Amend
                      </button>
                      <button
                        className="button outline small danger"
                        onClick={() =>
                          setReasonFor({ kind: "cancel", id: p.id })
                        }
                      >
                        Cancel prescription
                      </button>
                    </>
                  )}
                </div>
              </li>
            ))}
        </ul>
      )}
      {reasonFor && (
        <div className="precall-actions" style={{ display: "grid", gap: 8 }}>
          <p>
            {reasonFor.kind === "amend"
              ? "Amend this prescription — a new draft version is created for editing."
              : "Cancel this prescription — the patient is notified."}
          </p>
          <label>
            Reason (required)
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
            />
          </label>
          <div className="precall-actions">
            <button
              className="button primary"
              disabled={busy || reason.trim().length < 5}
              onClick={() => void actWithReason()}
            >
              Confirm
            </button>
            <button
              className="button outline"
              onClick={() => setReasonFor(null)}
            >
              Back
            </button>
          </div>
        </div>
      )}
      {!reasonFor && !editable && !draft && (
        <p className="muted-line">
          Prescriptions can be written while the consultation is in progress or
          completed.
        </p>
      )}
      {!reasonFor && editable && (
        <>
          {preview ? (
            <>
              <PrescriptionSheet content={previewContent} printHint={false} />
              <div className="precall-actions">
                <button
                  className="button outline"
                  onClick={() => setPreview(false)}
                >
                  Back to editing
                </button>
              </div>
            </>
          ) : attesting ? (
            <div style={{ display: "grid", gap: 8 }}>
              <label className="consent-check">
                <input
                  type="checkbox"
                  checked={attested}
                  onChange={(e) => setAttested(e.target.checked)}
                />
                <span>
                  I have personally reviewed this prescription and take
                  clinical responsibility for it.
                </span>
              </label>
              <div className="precall-actions">
                <button
                  className="button primary"
                  disabled={busy || !attested}
                  onClick={() => void issue()}
                >
                  Issue prescription
                </button>
                <button
                  className="button outline"
                  onClick={() => setAttesting(false)}
                >
                  Back
                </button>
              </div>
            </div>
          ) : (
            <div style={{ display: "grid", gap: 10 }}>
              <label>
                Chief complaint *
                <textarea
                  rows={2}
                  value={clinical.chiefComplaint}
                  onChange={(e) =>
                    setClinical({ ...clinical, chiefComplaint: e.target.value })
                  }
                />
              </label>
              <label>
                Clinical assessment / diagnosis *
                <textarea
                  rows={2}
                  value={clinical.assessment}
                  onChange={(e) =>
                    setClinical({ ...clinical, assessment: e.target.value })
                  }
                />
              </label>
              {medicines.map((m, index) => (
                <fieldset key={index} className="panel" style={{ padding: 10 }}>
                  <legend>Medicine {index + 1}</legend>
                  <div style={{ display: "grid", gap: 6 }}>
                    <label>
                      Name *
                      <input
                        value={m.name}
                        onChange={(e) => setMed(index, "name", e.target.value)}
                      />
                    </label>
                    <div className="rx-grid">
                      <label>
                        Generic name
                        <input
                          value={m.genericName}
                          onChange={(e) =>
                            setMed(index, "genericName", e.target.value)
                          }
                        />
                      </label>
                      <label>
                        Brand name
                        <input
                          value={m.brandName}
                          onChange={(e) =>
                            setMed(index, "brandName", e.target.value)
                          }
                        />
                      </label>
                    </div>
                    <div className="rx-grid">
                      <label>
                        Strength *
                        <input
                          value={m.strength}
                          placeholder="500 mg"
                          onChange={(e) =>
                            setMed(index, "strength", e.target.value)
                          }
                        />
                      </label>
                      <label>
                        Dose *
                        <input
                          value={m.dose}
                          placeholder="1 tablet"
                          onChange={(e) =>
                            setMed(index, "dose", e.target.value)
                          }
                        />
                      </label>
                    </div>
                    <div className="rx-grid">
                      <label>
                        Route *
                        <input
                          value={m.route}
                          onChange={(e) =>
                            setMed(index, "route", e.target.value)
                          }
                        />
                      </label>
                      <label>
                        Frequency *
                        <input
                          value={m.frequency}
                          placeholder="1+0+1"
                          onChange={(e) =>
                            setMed(index, "frequency", e.target.value)
                          }
                        />
                      </label>
                    </div>
                    <div className="rx-grid">
                      <label>
                        Duration *
                        <input
                          value={m.duration}
                          placeholder="5 days"
                          onChange={(e) =>
                            setMed(index, "duration", e.target.value)
                          }
                        />
                      </label>
                      <label>
                        Quantity
                        <input
                          value={m.quantity}
                          onChange={(e) =>
                            setMed(index, "quantity", e.target.value)
                          }
                        />
                      </label>
                    </div>
                    <div className="rx-grid">
                      <label>
                        Refills (0–12)
                        <input
                          type="number"
                          min={0}
                          max={12}
                          value={m.refills}
                          onChange={(e) =>
                            setMed(index, "refills", e.target.value)
                          }
                        />
                      </label>
                      <label>
                        Instructions
                        <input
                          value={m.instructions}
                          placeholder="After food"
                          onChange={(e) =>
                            setMed(index, "instructions", e.target.value)
                          }
                        />
                      </label>
                    </div>
                    {medicines.length > 1 && (
                      <button
                        className="button outline small"
                        onClick={() =>
                          setMedicines(medicines.filter((_, i) => i !== index))
                        }
                      >
                        Remove medicine
                      </button>
                    )}
                  </div>
                </fieldset>
              ))}
              {medicines.length < 30 && (
                <button
                  className="button outline small"
                  onClick={() =>
                    setMedicines([...medicines, { ...emptyMedicine }])
                  }
                >
                  + Add medicine
                </button>
              )}
              <label>
                Advice
                <textarea
                  rows={2}
                  value={clinical.advice}
                  onChange={(e) =>
                    setClinical({ ...clinical, advice: e.target.value })
                  }
                />
              </label>
              <label>
                Follow-up
                <input
                  value={clinical.followUp}
                  placeholder="Review after 7 days"
                  onChange={(e) =>
                    setClinical({ ...clinical, followUp: e.target.value })
                  }
                />
              </label>
              <div className="precall-actions">
                <button
                  className="button outline"
                  disabled={busy}
                  onClick={() => void saveDraft()}
                >
                  {draft ? "Save draft" : "Create draft"}
                </button>
                <button
                  className="button outline"
                  onClick={() => setPreview(true)}
                >
                  Preview
                </button>
                <button
                  className="button primary"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      if (!draft)
                        await api(
                          `appointments/${appointmentId}/prescription-draft`,
                          "POST",
                          payload(),
                        );
                      setAttesting(true);
                    })
                  }
                >
                  Issue…
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </Localize>
  );
}
