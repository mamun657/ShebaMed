"use client";

import Link from "next/link";
import { Localize } from "@/lib/i18n";
import { dhakaSlot } from "./shared";

export type PrescriptionMedicine = {
  name: string;
  genericName?: string;
  brandName?: string;
  strength: string;
  dose: string;
  route: string;
  frequency: string;
  duration: string;
  quantity?: string;
  instructions?: string;
  refills?: number | null;
};

export type PrescriptionContent = {
  prescriptionNumber: string;
  version: number;
  status: string;
  issuedAt: string | null;
  cancelReason?: string | null;
  supersededByDocumentId?: string | null;
  documentId?: string | null;
  doctorSnapshot: {
    name: string;
    specialization?: string | null;
    workplace?: string | null;
    bmdcRegistrationNumber?: string | null;
  };
  patientSnapshot: {
    name: string;
    shebamedId?: string | null;
    age?: number | null;
  };
  clinical: {
    chiefComplaint: string;
    assessment: string;
    advice?: string;
    followUp?: string;
  };
  medicines: PrescriptionMedicine[];
};

// The professional prescription layout shared by the patient record view,
// the doctor's issue preview and print/PDF output.
export function PrescriptionSheet({
  content,
  printHint = true,
}: {
  content: PrescriptionContent;
  printHint?: boolean;
}) {
  const d = content.doctorSnapshot;
  const p = content.patientSnapshot;
  return (
    <Localize>
      <div className="rx-sheet">
        {content.status === "AMENDED" && (
          <div className="notice rx-banner">
            This version was replaced by a newer prescription.{" "}
            {content.supersededByDocumentId && (
              <Link href={`/patient/records/${content.supersededByDocumentId}`}>
                Open the current version
              </Link>
            )}
          </div>
        )}
        {content.status === "CANCELLED" && (
          <div className="error rx-banner">
            Cancelled by the doctor
            {content.cancelReason ? `: ${content.cancelReason}` : "."}
          </div>
        )}
        <header className="rx-head">
          <div>
            <strong className="rx-brand">ShebaMed</strong>
            <span className="muted-line">Digital prescription</span>
          </div>
          <div className="rx-number">
            <span className="medical-value">{content.prescriptionNumber}</span>
            <span className="muted-line">Version {content.version}</span>
          </div>
        </header>
        <div className="rx-parties">
          <div>
            <h3>Prescriber</h3>
            <p>
              <strong>Dr {d.name}</strong>
              {d.specialization && (
                <span className="muted-line">{d.specialization}</span>
              )}
              {d.workplace && <span className="muted-line">{d.workplace}</span>}
              <span className="muted-line">
                BMDC reg. {d.bmdcRegistrationNumber ?? "—"} · manually verified
                by ShebaMed
              </span>
            </p>
          </div>
          <div>
            <h3>Patient</h3>
            <p>
              <strong>{p.name}</strong>
              {p.shebamedId && (
                <span className="muted-line">ShebaMed ID {p.shebamedId}</span>
              )}
              {p.age != null && <span className="muted-line">Age {p.age}</span>}
            </p>
          </div>
          <div>
            <h3>Issued</h3>
            <p>
              {content.issuedAt ? dhakaSlot(content.issuedAt) : "Not issued"}
              <span className="muted-line">Bangladesh time</span>
            </p>
          </div>
        </div>
        <section className="rx-block">
          <h3>Chief complaint</h3>
          <p>{content.clinical.chiefComplaint}</p>
        </section>
        <section className="rx-block">
          <h3>Clinical assessment</h3>
          <p>{content.clinical.assessment}</p>
        </section>
        <section className="rx-block">
          <h3>℞ Medicines</h3>
          <table className="rx-table">
            <thead>
              <tr>
                <th>Medicine</th>
                <th>Strength</th>
                <th>Dose</th>
                <th>Route</th>
                <th>Frequency</th>
                <th>Duration</th>
                <th>Quantity</th>
                <th>Refills</th>
              </tr>
            </thead>
            <tbody>
              {content.medicines.map((m, index) => (
                <tr key={index}>
                  <td>
                    <strong>{m.name}</strong>
                    {m.genericName && (
                      <span className="muted-line">{m.genericName}</span>
                    )}
                    {m.brandName && (
                      <span className="muted-line">{m.brandName}</span>
                    )}
                    {m.instructions && (
                      <span className="muted-line">{m.instructions}</span>
                    )}
                  </td>
                  <td>{m.strength}</td>
                  <td>{m.dose}</td>
                  <td>{m.route}</td>
                  <td>{m.frequency}</td>
                  <td>{m.duration}</td>
                  <td>{m.quantity || "—"}</td>
                  <td>{m.refills ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        {!!content.clinical.advice && (
          <section className="rx-block">
            <h3>Advice</h3>
            <p>{content.clinical.advice}</p>
          </section>
        )}
        {!!content.clinical.followUp && (
          <section className="rx-block">
            <h3>Follow-up</h3>
            <p>{content.clinical.followUp}</p>
          </section>
        )}
        <footer className="rx-footer">
          Issued digitally by the doctor named above through ShebaMed.
        </footer>
        {printHint && (
          <div className="precall-actions rx-actions">
            <button className="button outline" onClick={() => window.print()}>
              Print / Save as PDF
            </button>
          </div>
        )}
      </div>
    </Localize>
  );
}
