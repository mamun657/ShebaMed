"use client";

import { useState } from "react";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DemoBadge, Stepper } from "@/components/ui/demo-kit";
import type { AppointmentFixture } from "@/demo/appointment-fixtures";
import type { ConsultationMode, DoctorFixture } from "@/demo/doctor-fixtures";
import { isSlotBookable } from "@/lib/demo-ui";
import { Localize } from "@/lib/i18n";

const steps = [
  "Doctor",
  "Mode",
  "Date",
  "Time slot",
  "Reason",
  "Preview",
  "Confirmation",
];

export function AppointmentBooking({
  doctor,
  onComplete,
  onCancel,
}: {
  doctor: DoctorFixture;
  onComplete: (appointment: AppointmentFixture) => void;
  onCancel: () => void;
}) {
  const [step, setStep] = useState(0);
  const [mode, setMode] = useState<ConsultationMode>("Video");
  const [date, setDate] = useState("2026-12-03");
  const [slot, setSlot] = useState("");
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState("");
  const [created, setCreated] = useState<AppointmentFixture | null>(null);
  const dateLabel = date
    ? new Date(`${date}T12:00:00`).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : "";

  function continueStep() {
    if (step === 3 && !slot) return;
    if (step === 4) {
      if (reason.trim().length < 5) {
        setReasonError("Enter a consultation reason with at least 5 characters.");
        return;
      }
      setReasonError("");
    }
    setStep((current) => Math.min(current + 1, steps.length - 1));
  }

  function submitRequest() {
    const appointment: AppointmentFixture = {
      id: `demo-appointment-${Date.now()}`,
      doctorId: doctor.id,
      doctorName: doctor.name,
      specialty: doctor.specialty,
      date,
      time: slot,
      mode,
      reason,
      status: "Requested",
      fictional: true,
    };
    setCreated(appointment);
    onComplete(appointment);
    setStep(6);
  }

  return (
    <Localize>
      <section className="panel connect-booking-panel">
      <div className="panel-heading">
        <div>
          <h2>Book an appointment</h2>
          <p>Seven-step local preview · no booking request is sent.</p>
        </div>
        <DemoBadge kind="preview" />
      </div>
      <Stepper steps={steps} currentStep={step} />
      <div className="connect-booking-content">
        {step === 0 && (
          <div className="connect-booking-step">
            <h3>Selected demo doctor</h3>
            <div className="connect-doctor-card compact">
              <span className="connect-avatar" aria-hidden="true" translate="no">DR</span>
              <div>
                <strong className="medical-value">{doctor.name}</strong>
                <p><span className="medical-value">{doctor.specialty}</span> · fictional profile</p>
              </div>
            </div>
          </div>
        )}
        {step === 1 && (
          <fieldset className="connect-choice-group">
            <legend>Select consultation mode</legend>
            {doctor.consultationModes.map((choice) => (
              <label className="connect-choice-card" key={choice}>
                <input
                  type="radio"
                  name="consultation-mode"
                  checked={mode === choice}
                  onChange={() => setMode(choice)}
                />
                <span>{choice}</span>
                <small>Demo option</small>
              </label>
            ))}
          </fieldset>
        )}
        {step === 2 && (
          <label className="connect-date-field">
            Choose appointment date
            <input
              type="date"
              min="2026-11-29"
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </label>
        )}
        {step === 3 && (
          <fieldset className="connect-slot-choice">
            <legend>Available time slots · synthetic</legend>
            <div>
              {doctor.slots.map((time) => {
                const bookable = isSlotBookable(time, doctor.bookedSlots);
                return (
                  <button
                    type="button"
                    key={time}
                    className={slot === time ? "selected" : ""}
                    disabled={!bookable}
                    aria-pressed={slot === time}
                    title={!bookable ? "This demo slot is already booked." : undefined}
                    onClick={() => setSlot(time)}
                  >
                  <span className="medical-value">{time}</span>
                    {!bookable && <small>Booked</small>}
                  </button>
                );
              })}
            </div>
            {!slot && <small>Select an available time to continue.</small>}
          </fieldset>
        )}
        {step === 4 && (
          <label>
            Consultation reason
            <textarea
              value={reason}
              aria-invalid={Boolean(reasonError)}
              aria-describedby={reasonError ? "connect-reason-error" : undefined}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Briefly describe the reason for your demo appointment"
            />
            {reasonError && (
              <small id="connect-reason-error" className="med-field-error">
                {reasonError}
              </small>
            )}
          </label>
        )}
        {step === 5 && (
          <div className="connect-booking-preview">
            <h3>Appointment preview</h3>
            <dl className="demo-detail-list">
              <dt>Doctor</dt><dd className="medical-value">{doctor.name}</dd>
              <dt>Mode</dt><dd className="medical-value">{mode}</dd>
              <dt>Date and time</dt><dd className="medical-value">{dateLabel} · {slot}</dd>
              <dt>Reason</dt><dd className="medical-value">{reason}</dd>
              <dt>Request status</dt><dd>Requested · demo only</dd>
            </dl>
          </div>
        )}
        {step === 6 && (
          <div className="connect-booking-confirmation" role="status">
            <span className="round-icon"><Check size={22} /></span>
            <h3>Demo appointment requested</h3>
            <p>
              {created?.doctorName} · {dateLabel} · {slot}
            </p>
            <span className="badge warn">Requested</span>
            <DemoBadge kind="preview" />
            <p>No appointment was sent or saved outside this view.</p>
            <Button onClick={onCancel}>View my appointments</Button>
          </div>
        )}
      </div>
      {step < 6 && (
        <div className="demo-actions connect-booking-actions">
          <Button variant="outline" onClick={step === 0 ? onCancel : () => setStep((current) => current - 1)}>
            <ArrowLeft size={16} /> {step === 0 ? "Cancel" : "Back"}
          </Button>
          {step === 5 ? (
            <Button onClick={submitRequest}>Submit demo request <ArrowRight size={16} /></Button>
          ) : (
            <Button
              disabled={step === 3 && !slot}
              title={step === 3 && !slot ? "Choose an available time slot." : undefined}
              onClick={continueStep}
            >
              Continue <ArrowRight size={16} />
            </Button>
          )}
        </div>
      )}
      </section>
    </Localize>
  );
}
