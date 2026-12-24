"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client-api";
import { Localize } from "@/lib/i18n";
import { ConsultationRoom } from "./consultation-room";
import { PrescriptionBuilder } from "./prescription-builder";
import {
  type Appointment,
  badgeClass,
  dhakaSlot,
  statusLabel,
} from "./shared";

export function DoctorConsultations({ verified }: { verified: boolean }) {
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!verified) return;
    api("appointments")
      .then((result) => setAppointments(result.appointments ?? []))
      .catch((e) => setError((e as Error).message));
  }, [verified]);

  if (!verified)
    return (
      <Localize>
        <div className="panel">
          <p className="muted-line">
            Consultations open once your BMDC registration is manually verified
            and your account is approved.
          </p>
        </div>
      </Localize>
    );

  const today = new Date().toDateString();
  const active = appointments.filter((a) =>
    ["CONFIRMED", "IN_PROGRESS"].includes(a.status) && !a.expired,
  );
  const todayList = active.filter(
    (a) => new Date(a.startAt).toDateString() === today,
  );
  const later = active.filter((a) => !todayList.includes(a));
  const past = appointments.filter(
    (a) => a.status === "COMPLETED" || a.expired,
  );

  return (
    <Localize>
      <div className="tele-doctor">
        {error && <div role="alert" className="error">{error}</div>}
        <section className="panel">
          <div className="panel-heading">
            <h2>Today&apos;s consultations</h2>
          </div>
          {todayList.length === 0 ? (
            <p className="muted-line">No consultations today.</p>
          ) : (
            <ul className="appointment-list">
              {todayList.map((a) => (
                <li key={a.id} className="appointment-row">
                  <div>
                    <strong>{a.patientSnapshot?.name ?? "Patient"}</strong>
                    <span className="muted-line">{dhakaSlot(a.startAt)}</span>
                    <span className={badgeClass(a.status)}>{statusLabel[a.status]}</span>
                    {(a.prescriptions ?? []).map((p) => (
                      <Link
                        key={p.id}
                        className="muted-line"
                        href={`/doctor/consultations/${a.id}`}
                      >
                        View prescription {p.prescriptionNumber} (v{p.version})
                      </Link>
                    ))}
                  </div>
                  <div className="row-actions">
                    {a.canJoin ? (
                      <Link className="button primary" href={`/doctor/consultations/${a.id}`}>
                        Start consultation
                      </Link>
                    ) : (
                      <span className="muted-line">
                        You can join 10 minutes before the start
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
        {later.length > 0 && (
          <section className="panel">
            <div className="panel-heading">
              <h2>Upcoming</h2>
            </div>
            <ul className="appointment-list">
              {later.map((a) => (
                <li key={a.id} className="appointment-row">
                  <div>
                    <strong>{a.patientSnapshot?.name ?? "Patient"}</strong>
                    <span className="muted-line">{dhakaSlot(a.startAt)}</span>
                    <span className={badgeClass(a.status)}>{statusLabel[a.status]}</span>
                    {(a.prescriptions ?? []).map((p) => (
                      <Link
                        key={p.id}
                        className="muted-line"
                        href={`/doctor/consultations/${a.id}`}
                      >
                        View prescription {p.prescriptionNumber} (v{p.version})
                      </Link>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
        {past.length > 0 && (
          <section className="panel">
            <div className="panel-heading">
              <h2>Completed consultations</h2>
            </div>
            <ul className="appointment-list">
              {past.map((a) => (
                <li key={a.id} className="appointment-row">
                  <div>
                    <strong>{a.patientSnapshot?.name ?? "Patient"}</strong>
                    <span className="muted-line">{dhakaSlot(a.startAt)}</span>
                    <span className={badgeClass(a.status)}>{statusLabel[a.status]}</span>
                    {(a.prescriptions ?? []).map((p) => (
                      <Link
                        key={p.id}
                        className="muted-line"
                        href={`/doctor/consultations/${a.id}`}
                      >
                        View prescription {p.prescriptionNumber} (v{p.version})
                      </Link>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Localize>
  );
}

export function DoctorConsultationCall({
  appointmentId,
}: {
  appointmentId: string;
}) {
  const router = useRouter();
  const [appointment, setAppointment] = useState<Appointment | null>(null);
  const [hasGrant, setHasGrant] = useState(false);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [appts, access] = await Promise.all([
        api("appointments"),
        api("access"),
      ]);
      const found = (appts.appointments ?? []).find(
        (a: Appointment) => a.id === appointmentId,
      );
      setAppointment(found ?? null);
      setHasGrant(
        (access.grants ?? []).some(
          (g: { patientId: string; revokedAt: string | null; expiresAt: string }) =>
            found &&
            g.patientId === found.patientId &&
            !g.revokedAt &&
            new Date(g.expiresAt) > new Date(),
        ),
      );
      if (!found) setError("Appointment not found");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [appointmentId]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  const complete = async () => {
    setBusy(true);
    setError("");
    try {
      await api(`appointments/${appointmentId}/complete`, "POST", {});
      router.push("/doctor/consultations");
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Localize>
      <div className="consult-call-grid">
        <div className="consult-call-main">
          {error && <div role="alert" className="error">{error}</div>}
          <ConsultationRoom
            appointmentId={appointmentId}
            waitingFor="patient"
            role="doctor"
            onExit={() => router.push("/doctor/consultations")}
          />
        </div>
        <aside className="consult-call-side">
          <section className="panel">
            <div className="panel-heading">
              <h2>Patient</h2>
            </div>
            {appointment ? (
              <dl className="detail-rows">
                <dt>Name</dt>
                <dd>{appointment.patientSnapshot?.name ?? "Patient"}</dd>
                <dt>Age</dt>
                <dd>{appointment.patientSnapshot?.age ?? "Not recorded"}</dd>
                <dt>Reason</dt>
                <dd>{appointment.reason}</dd>
              </dl>
            ) : (
              <p className="muted-line">Loading…</p>
            )}
          </section>
          <section className="panel">
            <div className="panel-heading">
              <h2>Medical history</h2>
            </div>
            {hasGrant && appointment ? (
              <p>
                <Link
                  href={`/doctor/history?patientId=${encodeURIComponent(appointment.patientId)}`}
                >
                  Open shared medical history
                </Link>
              </p>
            ) : (
              <p className="muted-line">
                This patient has not shared records with you. Records are
                visible only after the patient shares them through Doctor
                Access.
              </p>
            )}
          </section>
          <section className="panel">
            <div className="panel-heading">
              <h2>Digital prescription</h2>
            </div>
            {appointment ? (
              <PrescriptionBuilder
                appointmentId={appointmentId}
                appointmentStatus={appointment.status}
              />
            ) : (
              <p className="muted-line">Loading…</p>
            )}
          </section>
          {appointment && appointment.status !== "COMPLETED" && (
            <section className="panel">
              {confirming ? (
                <div className="precall-actions">
                  <p>End this consultation for both sides?</p>
                  <button
                    className="button primary danger"
                    disabled={busy}
                    onClick={() => void complete()}
                  >
                    Complete consultation
                  </button>
                  <button
                    className="button outline"
                    onClick={() => setConfirming(false)}
                  >
                    Keep going
                  </button>
                </div>
              ) : (
                <button
                  className="button outline"
                  onClick={() => setConfirming(true)}
                >
                  Complete consultation
                </button>
              )}
            </section>
          )}
        </aside>
      </div>
    </Localize>
  );
}
