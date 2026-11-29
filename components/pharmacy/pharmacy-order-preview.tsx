"use client";

import { useState } from "react";
import { ArrowLeft, ArrowRight, Check, Store } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DemoBadge,
  StatusBadge,
  Stepper,
} from "@/components/ui/demo-kit";
import { prescriptionFixtures } from "@/demo/medication-fixtures";
import {
  pharmacyFixtures,
  type PharmacyFixture,
  type PharmacyOrderFixture,
} from "@/demo/pharmacy-fixtures";
import { DEMO_TODAY } from "@/demo/demo-clock";
import { Localize, translate, translateTemplate, useI18n } from "@/lib/i18n";
import { formatDemoDate } from "@/lib/demo-ui";
import { pharmacyLocation } from "./pharmacy-card";

const steps = [
  "Prescription",
  "Pharmacy",
  "Items",
  "Availability",
  "Review",
  "Submit",
  "Confirmation",
];

const orderStatuses = [
  "Draft",
  "Requested",
  "Accepted",
  "Preparing",
  "Ready for Pickup",
  "Completed",
];

export function PharmacyOrderPreview({
  onComplete,
  onBrowsePharmacies,
  initialPharmacy,
}: {
  onComplete: (order: PharmacyOrderFixture) => void;
  onBrowsePharmacies: () => void;
  initialPharmacy?: PharmacyFixture | null;
}) {
  const { locale } = useI18n();
  const [step, setStep] = useState(0);
  const [prescriptionId, setPrescriptionId] = useState(prescriptionFixtures[0].id);
  const [pharmacy, setPharmacy] = useState<PharmacyFixture>(
    initialPharmacy ?? pharmacyFixtures[0],
  );
  const [order, setOrder] = useState<PharmacyOrderFixture | null>(null);
  const selectedPrescription =
    prescriptionFixtures.find((item) => item.id === prescriptionId) ??
    prescriptionFixtures[0];

  function continueStep() {
    if (step < 5) setStep((current) => current + 1);
  }

  function submitOrder(id: string) {
    const newOrder: PharmacyOrderFixture = {
      id,
      pharmacyId: pharmacy.id,
      pharmacyName: pharmacy.name,
      patientName: "Fictional patient",
      date: DEMO_TODAY,
      status: "Requested",
      medicines: selectedPrescription.medicines.map((medicine) => ({
        name: medicine.name,
        strength: medicine.strength,
        quantity: 30,
      })),
      fictional: true,
    };
    onComplete(newOrder);
    setOrder(newOrder);
    setStep(6);
  }

  return (
    <Localize>
      <section className="panel pharm-order-flow">
      <div className="panel-heading">
        <div>
          <h2>Request medicine from a pharmacy</h2>
          <p>Seven-step demo workflow · does not place a real order.</p>
        </div>
        <DemoBadge kind="preview" />
      </div>
      <Stepper steps={steps} currentStep={step} />
      {step === 0 && (
        <div className="pharm-order-step">
          <h3>Select a demo prescription</h3>
          {prescriptionFixtures.map((prescription) => (
            <label className="pharm-option-card" key={prescription.id}>
              <input
                type="radio"
                name="demo-prescription"
                checked={prescriptionId === prescription.id}
                onChange={() => setPrescriptionId(prescription.id)}
              />
              <span>
                <strong className="medical-value">{prescription.title}</strong>
                <small className="medical-value">
                  {prescription.issuedBy} · {formatDemoDate(prescription.date)}
                </small>
              </span>
            </label>
          ))}
        </div>
      )}
      {step === 1 && (
        <div className="pharm-order-step">
          <div className="pharm-order-step-heading">
            <h3>Choose a demo pharmacy</h3>
            <Button variant="outline" size="small" onClick={onBrowsePharmacies}>
              Browse pharmacy directory
            </Button>
          </div>
          <div className="pharm-select-list">
            {pharmacyFixtures.map((item) => (
              <button
                type="button"
                className={pharmacy.id === item.id ? "selected" : ""}
                aria-pressed={pharmacy.id === item.id}
                key={item.id}
                onClick={() => setPharmacy(item)}
              >
                <Store size={18} />
                <span>
                  <strong className="medical-value">{item.name}</strong>
                  <small>{pharmacyLocation(item, locale)}</small>
                </span>
                <small>Fictional</small>
              </button>
            ))}
          </div>
        </div>
      )}
      {step === 2 && (
        <div className="pharm-order-step">
          <h3>Preview medicine items</h3>
          <div className="table-wrap">
            <table className="records-table">
              <thead><tr><th scope="col">Medicine</th><th scope="col">Dose</th><th scope="col">Quantity</th></tr></thead>
              <tbody>
                {selectedPrescription.medicines.map((medicine, index) => (
                  <tr key={`${medicine.name}-${index}`}>
                    <td className="medical-value">{medicine.name} {medicine.strength}</td>
                    <td>
                      {translate(medicine.dosage, locale)} ·{" "}
                      {translate(medicine.frequency, locale)}
                    </td>
                    <td>
                      {translateTemplate(
                        "{days} days",
                        { days: medicine.durationDays },
                        locale,
                      )}{" "}
                      · demo quantity
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {step === 3 && (
        <div className="pharm-order-step">
          <h3>Availability placeholders</h3>
          {selectedPrescription.medicines.map((medicine) => (
            <div className="pharm-availability-row" key={medicine.name}>
              <span className="medical-value">{medicine.name} {medicine.strength}</span>
              <span className="badge neutral">Availability not connected</span>
            </div>
          ))}
          <p className="notice">Availability placeholder — live stock not connected.</p>
        </div>
      )}
      {step === 4 && (
        <div className="pharm-order-step">
          <h3>Review order details</h3>
          <dl className="demo-detail-list">
            <dt>Prescription</dt><dd className="medical-value">{selectedPrescription.title}</dd>
            <dt>Pharmacy</dt><dd className="medical-value">{pharmacy.name}</dd>
            <dt>Items</dt>
            <dd>
              <span className="medical-value">{selectedPrescription.medicines.length}</span>{" "}
              {selectedPrescription.medicines.length === 1
                ? "demo medicine item"
                : "demo medicine items"}
            </dd>
            <dt>Availability</dt><dd>Not connected · placeholder</dd>
            <dt>Payment</dt><dd>Not applicable · no real purchase</dd>
          </dl>
        </div>
      )}
      {step === 5 && (
        <div className="pharm-order-step pharm-submit-step">
          <span className="round-icon"><Check size={20} /></span>
          <h3>Submit demo request?</h3>
          <p>
            This will add a fictional request to local state only. No pharmacy
            will receive this request.
          </p>
          <Button onClick={() => submitOrder(`demo-order-${Date.now()}`)}>
            Submit demo request
          </Button>
        </div>
      )}
      {step === 6 && order && (
        <div className="pharm-order-confirmation" role="status">
          <span className="round-icon"><Check size={22} /></span>
          <h3>Demo medicine request submitted</h3>
          <p className="medical-value">{order.pharmacyName}</p>
          <StatusBadge status={order.status} />
          <DemoBadge kind="preview" />
          <p>Request ID: <span className="medical-value">{order.id}</span></p>
          <p>No real order was placed. This is synthetic demo state.</p>
          <div className="pharm-order-tracker" aria-label="Order status tracker">
            {orderStatuses.map((status) => (
              <span className={status === order.status ? "active" : ""} key={status}>
                {status}
              </span>
            ))}
            <span>Cancelled (terminal)</span>
          </div>
          <Button onClick={onBrowsePharmacies}>View pharmacy directory</Button>
        </div>
      )}
      {step < 6 && step !== 5 && (
        <div className="demo-actions pharm-flow-actions">
          <Button
            variant="outline"
            onClick={() => setStep((current) => Math.max(0, current - 1))}
          >
            <ArrowLeft size={16} /> Back
          </Button>
          <Button onClick={continueStep}>
            Continue <ArrowRight size={16} />
          </Button>
        </div>
      )}
      {step === 6 && (
        <div className="pharm-order-tracker-note">
          <DemoBadge kind="demo" />
          <span>Status progression is illustrative only.</span>
        </div>
      )}
      </section>
    </Localize>
  );
}
