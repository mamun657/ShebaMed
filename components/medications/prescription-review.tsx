"use client";

import Link from "next/link";
import { FileText, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, StatusBadge } from "@/components/ui/demo-kit";
import { Localize, translateTemplate, useI18n } from "@/lib/i18n";
import type { PrescriptionMedicineView, PrescriptionView } from "@/lib/medadhere";
import { formatDate, verificationLabels } from "./medadhere-format";

export function PrescriptionReview({
  prescriptions,
  onAdd,
}: {
  prescriptions: PrescriptionView[];
  onAdd: (prescription: PrescriptionView, medicines: PrescriptionMedicineView[]) => void;
}) {
  const { locale } = useI18n();
  if (prescriptions.length === 0)
    return (
      <Localize>
        <section className="panel">
          <EmptyState
            title="No reviewed prescriptions yet"
            description="Upload a prescription and confirm the extracted medicines in your records. Confirmed prescriptions appear here so you can add them to a plan."
          >
            <Link className="button outline" href="/patient/records">
              Open health records
            </Link>
          </EmptyState>
        </section>
      </Localize>
    );
  return (
    <Localize>
      <section className="med-prescriptions">
        <p className="med-self-report">
          Only prescriptions you have confirmed are listed. Check each medicine against the original document before adding it.
        </p>
        {prescriptions.map((prescription) => {
          const available = prescription.medicines.filter((medicine) => !medicine.addedToPlanId);
          return (
            <article className="panel med-prescription" key={prescription.id}>
              <div className="panel-heading">
                <div>
                  <h2 className="medical-content">{prescription.title}</h2>
                  <p>
                    {prescription.reportDate ? formatDate(prescription.reportDate, locale) : "Date not recorded"}
                    {prescription.prescriber ? (
                      <>
                        {" · "}
                        <span className="medical-content">{prescription.prescriber}</span>
                      </>
                    ) : null}
                  </p>
                </div>
                <div className="med-card-actions">
                  <StatusBadge status={verificationLabels[prescription.verification] ?? prescription.verification} />
                  <Link className="button outline small" href={`/patient/records/${prescription.id}`}>
                    <FileText size={16} /> View original
                  </Link>
                  {available.length > 0 && (
                    <Button type="button" size="small" onClick={() => onAdd(prescription, available)}>
                      <Plus size={16} /> Add all to plan
                    </Button>
                  )}
                </div>
              </div>
              <ul className="med-dose-list">
                {prescription.medicines.map((medicine) => (
                  <li key={medicine.index} className="med-card">
                    <div className="med-card-main">
                      <div>
                        <h3 className="medical-content">
                          {medicine.name} {medicine.strength && <span className="med-strength">{medicine.strength}</span>}
                        </h3>
                        <p className="medical-content">
                          {[medicine.dosage, medicine.frequency, medicine.duration].filter(Boolean).join(" · ")}
                        </p>
                        <p className="med-meta">
                          {translateTemplate("Page {page}", { page: medicine.page }, locale)}
                          {medicine.sourceText ? (
                            <>
                              {": "}
                              <q className="medical-content">{medicine.sourceText}</q>
                            </>
                          ) : null}
                        </p>
                      </div>
                      <StatusBadge status={verificationLabels[medicine.review] ?? medicine.review} />
                    </div>
                    <div className="med-card-actions">
                      {medicine.addedToPlanId ? (
                        <span className="badge good">Added to a plan</span>
                      ) : (
                        <Button type="button" variant="outline" size="small" onClick={() => onAdd(prescription, [medicine])}>
                          <Plus size={16} /> Add to plan
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </article>
          );
        })}
      </section>
    </Localize>
  );
}
