"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { api, ApiError } from "@/lib/client-api";
import { Localize } from "@/lib/i18n";
import {
  telemedicineConsentText,
  telemedicineConsentVersion,
} from "@/lib/telemedicine-consent";
import {
  type Appointment,
  badgeClass,
  dhakaDay,
  dhakaSlot,
  dhakaTime,
  nextDays,
  statusLabel,
} from "./shared";

type Doctor = {
  id: string;
  name: string;
  specialization: string | null;
  workplace: string | null;
  bmdcRegistrationNumber: string;
  feeBdt: number | null;
  slotMinutes: number | null;
  hasAvailability: boolean;
};

type TelemedicineDiagnostics = {
  enabled: boolean;
  provider: "not_checked" | "available" | "unavailable";
  blockers: string[];
  checkedAt: string;
};

export function PatientConsult() {
  const [doctors, setDoctors] = useState<Doctor[] | null>(null);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [telemedicineOn, setTelemedicineOn] = useState(true);
  const [telemedicineDiagnostics, setTelemedicineDiagnostics] = useState<TelemedicineDiagnostics | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [booking, setBooking] = useState<Doctor | null>(null);
  const [day, setDay] = useState("");
  const [slots, setSlots] = useState<string[] | null>(null);
  const [slot, setSlot] = useState("");
  const [reason, setReason] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const idempotencyKey = useRef("");

  const loadAppointments = useCallback(async () => {
    try {
      const result = await api("appointments");
      setAppointments(result.appointments ?? []);
      setTelemedicineOn(result.telemedicine === true);
      setTelemedicineDiagnostics(result.telemedicineDiagnostics ?? null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      api("doctors")
        .then((result) => setDoctors(result.doctors ?? []))
        .catch((e) => setError((e as Error).message));
      void loadAppointments();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadAppointments]);

  useEffect(() => {
    if (!booking || !day) return;
    const timer = setTimeout(() => {
      setSlots(null);
      api(`doctors/${booking.id}/slots?date=${day}`)
        .then((result) => setSlots(result.slots ?? []))
        .catch((e) => {
          setSlots([]);
          setError((e as Error).message);
        });
    }, 0);
    return () => clearTimeout(timer);
  }, [booking, day]);

  const days = useMemo(() => nextDays(14), []);
  const filtered = (doctors ?? []).filter((doctor) => {
    const text = `${doctor.name} ${doctor.specialization ?? ""}`.toLowerCase();
    return text.includes(query.trim().toLowerCase());
  });
  const active = appointments.filter((a) =>
    ["REQUESTED", "CONFIRMED", "IN_PROGRESS"].includes(a.status) && !a.expired,
  );
  const history = appointments.filter((a) => !active.includes(a));

  const openBooking = (doctor: Doctor) => {
    setBooking(doctor);
    setDay(days[0]);
    setSlot("");
    setReason("");
    setConsent(false);
    setError("");
    setNotice("");
    idempotencyKey.current = crypto.randomUUID();
  };

  const submit = async () => {
    if (!booking || !slot) return;
    setBusy(true);
    setError("");
    try {
      await api("appointments", "POST", {
        doctorId: booking.id,
        startAt: slot,
        reason,
        consentAccepted: true,
        consentVersion: telemedicineConsentVersion,
        idempotencyKey: idempotencyKey.current,
      });
      setNotice("Request sent. The doctor will confirm it.");
      setBooking(null);
      await loadAppointments();
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      setError(
        status === 409
          ? "This time slot is no longer available. Pick another time."
          : (e as Error).message,
      );
      if (status === 409 && booking && day) {
        const fresh = await api(`doctors/${booking.id}/slots?date=${day}`).catch(
          () => null,
        );
        if (fresh) setSlots(fresh.slots ?? []);
        setSlot("");
      }
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (id: string) => {
    setBusy(true);
    try {
      await api(`appointments/${id}/cancel`, "POST", {});
      await loadAppointments();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Localize>
      <div className="tele-consult">
        {error && <div role="alert" className="error">{error}</div>}
        {notice && <div role="status" className="notice">{notice}</div>}
        {!telemedicineOn && (
          <div className="notice">
            <p>Video consultations are not available yet.</p>
            {telemedicineDiagnostics?.blockers.length ? (
              <p>
                Configuration check: {telemedicineDiagnostics.blockers.join("; ")}. Check the production Vercel environment variables and
                LiveKit service, then redeploy.
              </p>
            ) : telemedicineDiagnostics ? (
              <p>Configuration check passed at {new Date(telemedicineDiagnostics.checkedAt).toLocaleString()}, but the video service is not ready.</p>
            ) : (
              <p>Configuration status could not be verified. Reload and check again.</p>
            )}
          </div>
        )}

        <section className="panel">
          <div className="panel-heading">
            <h2>Find a doctor</h2>
            <p>BMDC registrations are checked manually by ShebaMed administrators.</p>
          </div>
          <label className="search-line">
            Search by name or specialty
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search doctors"
            />
          </label>
          {doctors === null ? (
            <p className="muted-line">Loading doctors…</p>
          ) : filtered.length === 0 ? (
            <p className="muted-line">No verified doctors found.</p>
          ) : (
            <ul className="doctor-cards">
              {filtered.map((doctor) => (
                <li key={doctor.id} className="doctor-card">
                  <div>
                    <strong>{doctor.name}</strong>
                    {doctor.specialization && (
                      <span className="muted-line">{doctor.specialization}</span>
                    )}
                    {doctor.workplace && (
                      <span className="muted-line">{doctor.workplace}</span>
                    )}
                    <span className="muted-line">
                      BMDC reg. {doctor.bmdcRegistrationNumber} · manually
                      verified by ShebaMed
                    </span>
                    {doctor.feeBdt !== null && (
                      <span className="fee">৳{doctor.feeBdt}</span>
                    )}
                  </div>
                  {doctor.hasAvailability ? (
                    <button
                      className="button primary"
                      onClick={() => openBooking(doctor)}
                    >
                      Book
                    </button>
                  ) : (
                    <button className="button outline" disabled>
                      No availability yet
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        {booking && (
          <section className="panel" aria-label="Book consultation">
            <div className="panel-heading">
              <h2>Book {booking.name}</h2>
              <p>Pick a time in Bangladesh time.</p>
            </div>
            <div className="day-chips">
              {days.map((d) => (
                <button
                  key={d}
                  className={d === day ? "chip active" : "chip"}
                  onClick={() => {
                    setDay(d);
                    setSlot("");
                  }}
                >
                  {dhakaDay(`${d}T00:00:00Z`)}
                </button>
              ))}
            </div>
            {slots === null ? (
              <p className="muted-line">Checking free times…</p>
            ) : slots.length === 0 ? (
              <p className="muted-line">No free times on this day.</p>
            ) : (
              <div className="slot-grid">
                {slots.map((s) => (
                  <button
                    key={s}
                    className={s === slot ? "chip active" : "chip"}
                    onClick={() => setSlot(s)}
                  >
                    {dhakaTime(s)}
                  </button>
                ))}
              </div>
            )}
            <label>
              Reason for the consultation
              <textarea
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                rows={3}
                maxLength={1000}
                placeholder="Describe your concern in a few words"
              />
            </label>
            <div className="consent-box" tabIndex={0}>
              {telemedicineConsentText.split("\n").map((line, i) => (
                <p key={i}>{line}</p>
              ))}
            </div>
            <label className="check-line">
              <input
                type="checkbox"
                checked={consent}
                onChange={(event) => setConsent(event.target.checked)}
              />
              I have read and agree to the telemedicine consent.
            </label>
            <div className="precall-actions">
              <button
                className="button primary"
                disabled={busy || !slot || reason.trim().length < 5 || !consent}
                onClick={() => void submit()}
              >
                Request this appointment
              </button>
              <button className="button outline" onClick={() => setBooking(null)}>
                Cancel
              </button>
            </div>
          </section>
        )}

        <section className="panel">
          <div className="panel-heading">
            <h2>My appointments</h2>
          </div>
          {active.length === 0 ? (
            <p className="muted-line">No upcoming consultations.</p>
          ) : (
            <ul className="appointment-list">
              {active.map((a) => (
                <li key={a.id} className="appointment-row">
                  <div>
                    <strong>{a.doctorSnapshot?.name ?? "Doctor"}</strong>
                    <span className="muted-line">{dhakaSlot(a.startAt)}</span>
                    <span className={badgeClass(a.status)}>
                      {statusLabel[a.status] ?? a.status}
                    </span>
                    {(a.prescriptions ?? []).map((p) =>
                      p.documentId ? (
                        <Link
                          key={p.id}
                          className="muted-line"
                          href={`/patient/records/${p.documentId}`}
                        >
                          View prescription {p.prescriptionNumber} (v{p.version})
                        </Link>
                      ) : null,
                    )}
                  </div>
                  <div className="row-actions">
                    {a.canJoin ? (
                      <Link
                        className="button primary"
                        href={`/patient/consult/call/${a.id}`}
                      >
                        Join consultation
                      </Link>
                    ) : ["CONFIRMED", "IN_PROGRESS"].includes(a.status) ? (
                      <span className="muted-line">
                        You can join 10 minutes before the start
                      </span>
                    ) : null}
                    {["REQUESTED", "CONFIRMED"].includes(a.status) && (
                      <button
                        className="button outline"
                        disabled={busy}
                        onClick={() => void cancel(a.id)}
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {history.length > 0 && (
          <section className="panel">
            <div className="panel-heading">
              <h2>Consultation history</h2>
            </div>
            <ul className="appointment-list">
              {history.map((a) => (
                <li key={a.id} className="appointment-row">
                  <div>
                    <strong>{a.doctorSnapshot?.name ?? "Doctor"}</strong>
                    <span className="muted-line">{dhakaSlot(a.startAt)}</span>
                    <span className={badgeClass(a.status)}>
                      {statusLabel[a.status] ?? a.status}
                    </span>
                    {(a.prescriptions ?? []).map((p) =>
                      p.documentId ? (
                        <Link
                          key={p.id}
                          className="muted-line"
                          href={`/patient/records/${p.documentId}`}
                        >
                          View prescription {p.prescriptionNumber} (v{p.version})
                        </Link>
                      ) : null,
                    )}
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
