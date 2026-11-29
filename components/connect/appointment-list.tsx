"use client";

import { useMemo, useState } from "react";
import { CalendarDays, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  ConfirmDialog,
  DemoBadge,
  EmptyState,
  Modal,
  StatusBadge,
  Tabs,
} from "@/components/ui/demo-kit";
import {
  type AppointmentFixture,
} from "@/demo/appointment-fixtures";
import { doctorFixtures } from "@/demo/doctor-fixtures";
import {
  formatDemoDateTime,
  isSlotBookable,
  occupiedSlots,
} from "@/lib/demo-ui";
import { ConsultationSummary } from "./consultation-summary";
import { VideoConsultationPreview } from "./video-consultation-preview";
import { Localize } from "@/lib/i18n";

const appointmentTabs = [
  { id: "upcoming", label: "Upcoming" },
  { id: "past", label: "Past" },
  { id: "requests", label: "Requests" },
];

export function AppointmentList({
  appointments,
  onUpdate,
}: {
  appointments: AppointmentFixture[];
  onUpdate: (id: string, updates: Partial<AppointmentFixture>) => void;
}) {
  const [selectedTab, setSelectedTab] = useState("upcoming");
  const [cancelAppointment, setCancelAppointment] =
    useState<AppointmentFixture | null>(null);
  const [rescheduleAppointment, setRescheduleAppointment] =
    useState<AppointmentFixture | null>(null);
  const [rescheduleSlot, setRescheduleSlot] = useState("");
  const [activeCall, setActiveCall] = useState<AppointmentFixture | null>(null);
  const rescheduleDoctor = doctorFixtures.find(
    (doctor) => doctor.id === rescheduleAppointment?.doctorId,
  );
  const occupiedRescheduleSlots =
    rescheduleDoctor && rescheduleAppointment
      ? occupiedSlots(
          rescheduleDoctor,
          rescheduleAppointment.date,
          appointments,
          rescheduleAppointment.id,
        )
      : [];

  const filtered = useMemo(() => {
    if (selectedTab === "past") {
      return appointments.filter((item) =>
        ["Completed", "Cancelled"].includes(item.status),
      );
    }
    if (selectedTab === "requests") {
      return appointments.filter((item) =>
        ["Requested", "Pending", "Rescheduled"].includes(item.status),
      );
    }
    return appointments.filter((item) =>
      ["Confirmed", "Requested", "Pending", "Rescheduled"].includes(item.status),
    );
  }, [appointments, selectedTab]);

  if (activeCall) {
    return (
      <div className="connect-call-view">
        <Button
          variant="outline"
          onClick={() => setActiveCall(null)}
        >
          Back to appointments
        </Button>
        <VideoConsultationPreview
          appointment={activeCall}
          onEnded={() => onUpdate(activeCall.id, { status: "Completed" })}
        />
      </div>
    );
  }

  return (
    <Localize>
      <section className="panel connect-appointments-panel">
      <div className="panel-heading">
        <div>
          <h2>My appointments</h2>
          <p>Fictional appointments and local preview actions.</p>
        </div>
        <DemoBadge kind="demo" />
      </div>
      <Tabs
        items={appointmentTabs}
        value={selectedTab}
        onChange={setSelectedTab}
        ariaLabel="Appointment status"
      >
        {filtered.length ? (
          <div className="connect-appointment-list">
            {filtered.map((appointment) => {
              const doctor = doctorFixtures.find(
                (item) => item.id === appointment.doctorId,
              );
              return (
                <article className="connect-appointment-card" key={appointment.id}>
                  <span className="connect-avatar" aria-hidden="true" translate="no">DR</span>
                  <div className="connect-appointment-info">
                    <h3 className="medical-value">{appointment.doctorName}</h3>
                    <p>
                      <span>{appointment.specialty}</span>{" "}
                      · {appointment.mode} · fictional
                    </p>
                    <span className="medical-value">
                      <CalendarDays size={15} />{" "}
                      {formatDemoDateTime(appointment.date, appointment.time)}
                    </span>
                    <small>
                      Reason: <span className="medical-value">{appointment.reason}</span>
                    </small>
                  </div>
                  <div className="connect-appointment-actions">
                    <StatusBadge status={appointment.status} />
                    {appointment.mode === "Video" &&
                      !["Cancelled", "Completed"].includes(appointment.status) && (
                        <div className="connect-join-action">
                          <Button
                            size="small"
                            disabled={appointment.status !== "Confirmed"}
                            aria-describedby={
                              appointment.status !== "Confirmed"
                                ? `join-hint-${appointment.id}`
                                : undefined
                            }
                            onClick={() => setActiveCall(appointment)}
                          >
                            <Video size={15} /> Join consultation preview
                          </Button>
                          {appointment.status !== "Confirmed" && (
                            <small id={`join-hint-${appointment.id}`}>
                              Available once the doctor confirms
                            </small>
                          )}
                        </div>
                      )}
                    {!["Cancelled", "Completed"].includes(appointment.status) && (
                      <>
                        <Button
                          variant="outline"
                          size="small"
                          onClick={() => setCancelAppointment(appointment)}
                        >
                          Cancel
                        </Button>
                        <Button
                          variant="outline"
                          size="small"
                          onClick={() => {
                            setRescheduleAppointment(appointment);
                            setRescheduleSlot("");
                          }}
                        >
                          Reschedule
                        </Button>
                      </>
                    )}
                    {appointment.status === "Completed" && (
                      <Button
                        variant="outline"
                        size="small"
                        onClick={() => setSelectedTab("past")}
                      >
                        View summary
                      </Button>
                    )}
                  </div>
                  {appointment.status === "Completed" && (
                    <details className="connect-appointment-summary">
                      <summary>Consultation summary preview</summary>
                      <ConsultationSummary appointment={appointment} />
                    </details>
                  )}
                  {!doctor && <span className="demo-visually-hidden">Doctor profile unavailable</span>}
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState
            title="No appointments in this view"
            description="Book a fictional demo appointment to see it here."
          />
        )}
      </Tabs>
      <ConfirmDialog
        open={Boolean(cancelAppointment)}
        title="Cancel this appointment?"
        description="This updates only the local demo appointment status."
        confirmLabel="Cancel appointment"
        onConfirm={() => {
          if (cancelAppointment) {
            onUpdate(cancelAppointment.id, { status: "Cancelled" });
          }
          setCancelAppointment(null);
        }}
        onCancel={() => setCancelAppointment(null)}
      />
      <Modal
        open={Boolean(rescheduleAppointment)}
        onClose={() => setRescheduleAppointment(null)}
        title="Reschedule appointment"
      >
        <p>Select an available fictional time slot.</p>
        <div className="connect-slot-choice">
          {rescheduleDoctor?.slots.map((slot) => {
              const available = isSlotBookable(slot, occupiedRescheduleSlots);
              return (
                <button
                  type="button"
                  key={slot}
                  disabled={!available}
                  aria-pressed={rescheduleSlot === slot}
                  className={rescheduleSlot === slot ? "selected" : ""}
                  title={!available ? "Booked demo slot" : undefined}
                  onClick={() => setRescheduleSlot(slot)}
                >
                  <span className="medical-value">{slot}</span>{" "}
                  {!available && <small>Booked</small>}
                </button>
              );
            })}
        </div>
        <div className="demo-actions">
          <Button variant="outline" onClick={() => setRescheduleAppointment(null)}>
            Cancel
          </Button>
          <Button
            disabled={!rescheduleSlot}
            title={!rescheduleSlot ? "Choose an available demo slot." : undefined}
            onClick={() => {
              if (rescheduleAppointment) {
                onUpdate(rescheduleAppointment.id, {
                  time: rescheduleSlot,
                  status: "Rescheduled",
                });
              }
              setRescheduleAppointment(null);
            }}
          >
            Save new time
          </Button>
        </div>
      </Modal>
      </section>
    </Localize>
  );
}

export function ConsultationHistory({
  appointments,
}: {
  appointments: AppointmentFixture[];
}) {
  const completed = appointments.filter((item) => item.status === "Completed");
  return (
    <Localize>
      <section className="panel">
      <div className="panel-heading">
        <div>
          <h2>Consultation history</h2>
          <p>All details are fictional and for interface demonstration only.</p>
        </div>
        <DemoBadge kind="preview" />
      </div>
      {completed.length ? (
        <div className="connect-history-list">
          {completed.map((appointment) => (
            <ConsultationSummary appointment={appointment} key={appointment.id} />
          ))}
        </div>
      ) : (
        <EmptyState
          title="No consultation history yet"
          description="Completed demo appointments will appear here."
        />
      )}
      </section>
    </Localize>
  );
}
