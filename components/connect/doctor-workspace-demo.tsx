"use client";

import { useState } from "react";
import { CalendarDays, Check, Clock3, Plus, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DemoBadge,
  Modal,
  StatCard,
  StatusBadge,
  useToast,
} from "@/components/ui/demo-kit";
import {
  appointmentFixtures,
  type AppointmentFixture,
  type AppointmentStatus,
} from "@/demo/appointment-fixtures";
import { demoDate } from "@/demo/demo-clock";
import { VideoConsultationPreview } from "./video-consultation-preview";
import { Localize, translate, useI18n } from "@/lib/i18n";
import { formatDemoDate, formatDemoDateTime } from "@/lib/demo-ui";

const weekdays = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

function fixtureWeekday(date: string): string {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}

export function DoctorAppointments() {
  const { locale } = useI18n();
  const [appointments, setAppointments] =
    useState<AppointmentFixture[]>(appointmentFixtures);
  const [activeDays, setActiveDays] = useState<string[]>([
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
  ]);
  const [calendarAppointment, setCalendarAppointment] =
    useState<AppointmentFixture | null>(null);
  const [call, setCall] = useState<AppointmentFixture | null>(null);
  const { pushToast, toastRegion } = useToast();
  const todayDate = appointmentFixtures[0]?.date;
  const todayAppointmentCount = appointments.filter(
    (appointment) => appointment.date === todayDate,
  ).length;
  const calendarDates = Array.from({ length: 7 }, (_, index) =>
    demoDate(index),
  );

  function updateStatus(id: string, status: AppointmentStatus) {
    setAppointments((current) =>
      current.map((appointment) =>
        appointment.id === id ? { ...appointment, status } : appointment,
      ),
    );
    pushToast(
      translate("Appointment marked {status} in local demo state.", locale).replace(
        "{status}",
        translate(status, locale),
      ),
    );
  }

  if (call) {
    return (
      <section className="connect-doctor-workspace">
        <Button variant="outline" onClick={() => setCall(null)}>
          Back to doctor appointments
        </Button>
        <VideoConsultationPreview
          appointment={call}
          role="doctor"
          onEnded={() => updateStatus(call.id, "Completed")}
        />
        {toastRegion}
      </section>
    );
  }

  return (
    <Localize>
      <section className="connect-doctor-workspace">
      <div className="demo-module-toolbar">
        <DemoBadge kind="demo" />
      </div>
      <div className="notice">
        Availability and patient appointments are synthetic previews.
      </div>
      <div className="stat-grid">
        <StatCard label="Today’s appointments" value={todayAppointmentCount} detail="Demo calendar" icon={<CalendarDays size={18} />} />
        <StatCard label="Requests" value={appointments.filter((item) => item.status === "Requested").length} detail="Local state" />
        <StatCard label="Video consultations" value="2" detail="Preview only" icon={<Video size={18} />} />
        <StatCard label="Availability" value={activeDays.length ? "On" : "Off"} detail="Synthetic schedule" icon={<Clock3 size={18} />} />
      </div>
      <article className="panel connect-availability-panel">
        <div className="panel-heading">
          <div>
            <h2>Availability management</h2>
            <p>Toggle which weekdays appear available in this demo.</p>
          </div>
          <DemoBadge kind="preview" />
        </div>
        <div className="connect-weekday-list">
          {weekdays.map((day) => (
            <label className="med-checkbox-label" key={day}>
              <input
                type="checkbox"
                checked={activeDays.includes(day)}
                onChange={(event) =>
                  setActiveDays((current) =>
                    event.target.checked
                      ? [...current, day]
                      : current.filter((item) => item !== day),
                  )
                }
              />
              {day}
            </label>
          ))}
        </div>
        <p>
          Available days:{" "}
          {activeDays.length
            ? activeDays.map((day) => translate(day, locale)).join(", ")
            : translate("none selected", locale)}
        </p>
      </article>
      <article className="panel">
        <div className="panel-heading">
          <div>
            <h2>Week appointment calendar</h2>
            <p>Your demo calendar</p>
          </div>
          <DemoBadge kind="demo" />
        </div>
        <div className="connect-week-calendar">
          {calendarDates.map((date) => {
            const day = fixtureWeekday(date);
            const dayAppointments = appointments.filter(
              (appointment) => appointment.date === date,
            );
            const available = activeDays.includes(day);
            return (
              <article className="connect-calendar-day" key={date}>
                <strong>
                  {translate(day, locale)} · {formatDemoDate(date)}
                </strong>
                <small>
                  <span className="medical-value">{dayAppointments.length}</span>{" "}
                  {translate(
                    dayAppointments.length === 1
                      ? "demo appointment"
                      : "demo appointments",
                    locale,
                  )}
                </small>
                <span className={`connect-calendar-availability ${available ? "is-available" : ""}`}>
                  {translate(
                    available ? "Available" : "Unavailable for booking",
                    locale,
                  )}
                </span>
                {dayAppointments.map((appointment) => (
                  <button
                    type="button"
                    key={appointment.id}
                    title="Open demo appointment"
                    onClick={() => setCalendarAppointment(appointment)}
                  >
                    <span className="medical-value">{appointment.time}</span>
                    <StatusBadge status={appointment.status} />
                  </button>
                ))}
              </article>
            );
          })}
        </div>
      </article>
      <article className="panel">
        <div className="panel-heading">
          <div>
            <h2>Patient appointment list</h2>
            <p>Fictional patients and requests.</p>
          </div>
          <DemoBadge kind="preview" />
        </div>
        <div className="table-wrap">
          <table className="records-table">
            <thead>
              <tr><th scope="col">Patient</th><th scope="col">Date &amp; time</th><th scope="col">Status</th><th scope="col">Actions</th></tr>
            </thead>
            <tbody>
              {appointments.map((appointment) => (
                <tr key={appointment.id}>
                  <td>
                    Fictional patient ·{" "}
                    <span>{appointment.specialty}</span>
                  </td>
                  <td className="medical-value">
                    {formatDemoDateTime(appointment.date, appointment.time)}
                  </td>
                  <td><StatusBadge status={appointment.status} /></td>
                  <td className="connect-table-actions">
                    <select
                      aria-label={`Update appointment ${appointment.id} status`}
                      value={appointment.status}
                      onChange={(event) =>
                        updateStatus(
                          appointment.id,
                          event.target.value as AppointmentStatus,
                        )
                      }
                    >
                      {(["Requested", "Confirmed", "Pending", "Completed", "Cancelled", "Rescheduled"] as AppointmentStatus[]).map((status) => (
                        <option key={status} value={status}>{status}</option>
                      ))}
                    </select>
                    {appointment.mode === "Video" && (
                      <div className="connect-join-action">
                        <Button
                          size="small"
                          disabled={appointment.status !== "Confirmed"}
                          aria-describedby={
                            appointment.status !== "Confirmed"
                              ? `doctor-join-hint-${appointment.id}`
                              : undefined
                          }
                          onClick={() => setCall(appointment)}
                        >
                          <Video size={14} /> Consult preview
                        </Button>
                        {appointment.status !== "Confirmed" && (
                          <small id={`doctor-join-hint-${appointment.id}`}>
                            Available once the doctor confirms
                          </small>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>
      <Modal
        open={Boolean(calendarAppointment)}
        onClose={() => setCalendarAppointment(null)}
        title="Appointment details"
      >
        {calendarAppointment && (
          <dl className="demo-detail-list">
            <dt>Doctor</dt>
            <dd className="medical-value">{calendarAppointment.doctorName}</dd>
            <dt>Patient</dt>
            <dd>Fictional patient</dd>
            <dt>Date and time</dt>
            <dd>{formatDemoDateTime(calendarAppointment.date, calendarAppointment.time)}</dd>
            <dt>Mode</dt>
            <dd>{translate(calendarAppointment.mode, locale)}</dd>
            <dt>Status</dt>
            <dd><StatusBadge status={calendarAppointment.status} /></dd>
          </dl>
        )}
      </Modal>
      {toastRegion}
      </section>
    </Localize>
  );
}

interface PrescriptionMedicine {
  name: string;
  strength: string;
  dosage: string;
  frequency: string;
}

const blankPrescriptionMedicine = (): PrescriptionMedicine => ({
  name: "",
  strength: "",
  dosage: "",
  frequency: "",
});

export function DoctorConsultations() {
  const { locale } = useI18n();
  const [selectedAppointment, setSelectedAppointment] =
    useState<AppointmentFixture>(appointmentFixtures[0]);
  const [medicines, setMedicines] = useState<PrescriptionMedicine[]>([
    blankPrescriptionMedicine(),
  ]);
  const [previewMedicines, setPreviewMedicines] = useState<
    PrescriptionMedicine[] | null
  >(null);
  const [errors, setErrors] = useState<string[]>([]);
  const { pushToast, toastRegion } = useToast();

  function savePrescription(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const missing = medicines.flatMap((medicine, index) =>
      Object.values(medicine).some((value) => !value.trim())
        ? [`Medicine row ${index + 1} requires name, strength, dosage, and frequency.`]
        : [],
    );
    setErrors(missing);
    if (missing.length) return;
    pushToast(
      translate("Preview only — not issued. No prescription was saved.", locale),
    );
    setPreviewMedicines(medicines.map((medicine) => ({ ...medicine })));
  }

  return (
    <Localize>
      <section className="connect-doctor-workspace">
      <div className="demo-module-toolbar">
        <DemoBadge kind="preview" />
      </div>
      <div className="notice">
        Consultation tools are local previews with synthetic patient context.
      </div>
      <div className="connect-doctor-consult-grid">
        <div>
          <div className="connect-consult-selector">
            <label>
              Demo appointment
              <select
                value={selectedAppointment.id}
                onChange={(event) => {
                  setSelectedAppointment(
                    appointmentFixtures.find((item) => item.id === event.target.value) ??
                      appointmentFixtures[0],
                  );
                  setMedicines([blankPrescriptionMedicine()]);
                  setPreviewMedicines(null);
                  setErrors([]);
                }}
              >
                {appointmentFixtures.map((appointment) => (
                  <option className="medical-value" value={appointment.id} key={appointment.id}>
                    {formatDemoDate(appointment.date)} · {appointment.doctorName}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <VideoConsultationPreview
            key={selectedAppointment.id}
            appointment={selectedAppointment}
            role="doctor"
          />
        </div>
        <aside className="connect-doctor-tools">
          <article className="panel">
            <div className="panel-heading">
              <h2>Patient history preview</h2>
              <DemoBadge kind="demo" />
            </div>
            <p>Fictional history only. No real patient record is accessed.</p>
            <ul>
              <li>Previous visit · synthetic follow-up</li>
              <li>Medication history · not connected</li>
              <li>Allergies · placeholder, not recorded</li>
            </ul>
          </article>
          <article className="panel">
            <div className="panel-heading">
              <h2>Prescription builder</h2>
              <DemoBadge kind="preview" />
            </div>
            <form onSubmit={savePrescription}>
              {errors.map((error) => (
                <p className="error" role="alert" key={error}>{error}</p>
              ))}
              {medicines.map((medicine, index) => (
                <fieldset className="connect-prescription-row" key={index}>
                  <legend>Medicine {index + 1}</legend>
                  {(
                    [
                      ["name", "Medicine name"],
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
                          setMedicines((current) =>
                            current.map((item, itemIndex) =>
                              itemIndex === index
                                ? { ...item, [key]: event.target.value }
                                : item,
                            ),
                          )
                        }
                      />
                    </label>
                  ))}
                  {medicines.length > 1 && (
                    <Button
                      variant="outline"
                      size="small"
                      type="button"
                      onClick={() =>
                        setMedicines((current) =>
                          current.filter((_, itemIndex) => itemIndex !== index),
                        )
                      }
                    >
                      Remove row
                    </Button>
                  )}
                </fieldset>
              ))}
              <Button
                variant="outline"
                size="small"
                type="button"
                onClick={() =>
                  setMedicines((current) => [
                    ...current,
                    blankPrescriptionMedicine(),
                  ])
                }
              >
                <Plus size={15} /> Add medicine
              </Button>
              <Button type="submit">
                <Check size={16} /> Preview prescription
              </Button>
              <p className="notice">Preview only — not issued</p>
            </form>
            {previewMedicines && (
              <article className="panel">
                <div className="panel-heading">
                  <h3>Prescription preview — not issued</h3>
                  <DemoBadge kind="preview" />
                </div>
                <ul>
                  {previewMedicines.map((medicine, index) => (
                    <li key={`${medicine.name}-${index}`}>
                      <span className="medical-value">
                        {medicine.name} · {medicine.strength}
                      </span>{" "}
                      · {medicine.dosage} · {medicine.frequency}
                    </li>
                  ))}
                </ul>
                <Button
                  variant="outline"
                  onClick={() => {
                    setMedicines([blankPrescriptionMedicine()]);
                    setPreviewMedicines(null);
                    setErrors([]);
                  }}
                >
                  Start new draft
                </Button>
              </article>
            )}
          </article>
        </aside>
      </div>
      {toastRegion}
      </section>
    </Localize>
  );
}
