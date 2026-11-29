"use client";

import { useState } from "react";
import { Stethoscope } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DemoBadge, Tabs, useToast } from "@/components/ui/demo-kit";
import {
  appointmentFixtures,
  type AppointmentFixture,
} from "@/demo/appointment-fixtures";
import type { DoctorFixture } from "@/demo/doctor-fixtures";
import { AppointmentBooking } from "./appointment-booking";
import { AppointmentList, ConsultationHistory } from "./appointment-list";
import { DoctorDirectory } from "./doctor-directory";
import { Localize } from "@/lib/i18n";

const patientTabs = [
  { id: "find", label: "Find a doctor" },
  { id: "appointments", label: "My appointments" },
  { id: "history", label: "Consultation history" },
];

export function ConsultModule() {
  const [tab, setTab] = useState("find");
  const [appointments, setAppointments] =
    useState<AppointmentFixture[]>(appointmentFixtures);
  const [selectedDoctor, setSelectedDoctor] = useState<DoctorFixture | null>(null);
  const { pushToast, toastRegion } = useToast();

  function chooseDoctor(doctor: DoctorFixture) {
    setSelectedDoctor(doctor);
  }

  function addAppointment(appointment: AppointmentFixture) {
    setAppointments((current) => [appointment, ...current]);
    pushToast("Appointment request added to local demo state.");
  }

  function updateAppointment(
    id: string,
    updates: Partial<AppointmentFixture>,
  ) {
    setAppointments((current) =>
      current.map((appointment) =>
        appointment.id === id ? { ...appointment, ...updates } : appointment,
      ),
    );
    pushToast("Appointment updated in this demo view.");
  }

  return (
    <Localize>
      <section className="connect-module">
      <div className="med-module-heading">
        <div>
          <span className="section-kicker">SHEBAMED CONNECT · PATIENT DEMO</span>
          <h2><Stethoscope size={26} /> Consult a doctor</h2>
          <p>Discover fictional demo profiles, request an appointment, and preview a consultation.</p>
        </div>
        <DemoBadge kind="preview" />
      </div>
      {selectedDoctor ? (
        <>
          <div className="connect-selected-doctor-header">
            <Button variant="outline" onClick={() => setSelectedDoctor(null)}>
              Back to doctor search
            </Button>
            <span className="medical-value">{selectedDoctor.name}</span>
          </div>
          <AppointmentBooking
            doctor={selectedDoctor}
            onComplete={addAppointment}
            onCancel={() => {
              setSelectedDoctor(null);
              setTab("appointments");
            }}
          />
        </>
      ) : (
        <Tabs
          items={patientTabs}
          value={tab}
          onChange={setTab}
          ariaLabel="Connect patient sections"
        >
          {tab === "find" ? (
            <DoctorDirectory onBook={chooseDoctor} />
          ) : tab === "appointments" ? (
            <AppointmentList
              appointments={appointments}
              onUpdate={updateAppointment}
            />
          ) : (
            <ConsultationHistory appointments={appointments} />
          )}
        </Tabs>
      )}
      <p className="notice connect-privacy-note">
        <span>Demo only. Booking requests do not contact a real doctor.</span>
      </p>
      {toastRegion}
      </section>
    </Localize>
  );
}
