"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/client-api";
import { Localize } from "@/lib/i18n";
import {
  type Appointment,
  badgeClass,
  dhakaDay,
  dhakaSlot,
  dhakaTime,
  nextDays,
  statusLabel,
} from "./shared";

const weekdayNames = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

type WeeklyRow = { weekday: number; start: string; end: string };

type Availability = {
  weekly: WeeklyRow[];
  slotMinutes: 15 | 20 | 30;
  feeBdt: number;
};

const emptyAvailability: Availability = {
  weekly: [],
  slotMinutes: 20,
  feeBdt: 0,
};

export function DoctorAppointments({
  doctorId,
  verified,
}: {
  doctorId: string;
  verified: boolean;
}) {
  const [availability, setAvailability] = useState<Availability>(emptyAvailability);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [rescheduling, setRescheduling] = useState("");
  const [rescheduleDay, setRescheduleDay] = useState("");
  const [rescheduleSlots, setRescheduleSlots] = useState<string[]>([]);
  const days = useMemo(() => nextDays(30), []);

  const load = useCallback(async () => {
    try {
      const [avail, appts] = await Promise.all([
        api("doctor/availability"),
        api("appointments"),
      ]);
      if (avail.availability)
        setAvailability({
          weekly: avail.availability.weekly ?? [],
          slotMinutes: avail.availability.slotMinutes ?? 20,
          feeBdt: avail.availability.feeBdt ?? 0,
        });
      setAppointments(appts.appointments ?? []);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    if (!verified) return;
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [verified, load]);

  useEffect(() => {
    if (!rescheduling || !rescheduleDay) return;
    api(`doctors/${doctorId}/slots?date=${rescheduleDay}`)
      .then((result) => setRescheduleSlots(result.slots ?? []))
      .catch(() => setRescheduleSlots([]));
  }, [rescheduling, rescheduleDay, doctorId]);

  const act = async (
    id: string,
    action: string,
    body: Record<string, unknown> = {},
  ) => {
    setBusy(true);
    setError("");
    try {
      await api(`appointments/${id}/${action}`, "POST", body);
      setNotice(
        action === "confirm"
          ? "Appointment confirmed."
          : action === "reject"
            ? "Appointment rejected."
            : "Appointment updated.",
      );
      setRescheduling("");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveAvailability = async () => {
    setBusy(true);
    setError("");
    try {
      await api("doctor/availability", "PUT", availability);
      setNotice("Availability saved.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const setRow = (index: number, patch: Partial<WeeklyRow>) =>
    setAvailability((previous) => ({
      ...previous,
      weekly: previous.weekly.map((row, i) =>
        i === index ? { ...row, ...patch } : row,
      ),
    }));

  if (!verified)
    return (
      <Localize>
        <div className="panel">
          <p className="muted-line">
            Appointments open once your BMDC registration is manually verified
            and your account is approved.
          </p>
        </div>
      </Localize>
    );

  const requests = appointments.filter(
    (a) => a.status === "REQUESTED" && !a.expired,
  );
  const upcoming = appointments.filter(
    (a) => ["CONFIRMED", "IN_PROGRESS"].includes(a.status) && !a.expired,
  );

  return (
    <Localize>
      <div className="tele-doctor">
        {error && <div role="alert" className="error">{error}</div>}
        {notice && <div role="status" className="notice">{notice}</div>}

        <section className="panel">
          <div className="panel-heading">
            <h2>Weekly availability</h2>
            <p>Times are in Bangladesh time (Asia/Dhaka).</p>
          </div>
          {availability.weekly.map((row, index) => (
            <div className="avail-row" key={index}>
              <select
                value={row.weekday}
                onChange={(e) => setRow(index, { weekday: Number(e.target.value) })}
              >
                {weekdayNames.map((name, weekday) => (
                  <option key={weekday} value={weekday}>{name}</option>
                ))}
              </select>
              <input
                type="time"
                value={row.start}
                onChange={(e) => setRow(index, { start: e.target.value })}
              />
              <span>–</span>
              <input
                type="time"
                value={row.end}
                onChange={(e) => setRow(index, { end: e.target.value })}
              />
              <button
                className="button ghost"
                onClick={() =>
                  setAvailability((previous) => ({
                    ...previous,
                    weekly: previous.weekly.filter((_, i) => i !== index),
                  }))
                }
              >
                Remove
              </button>
            </div>
          ))}
          <div className="avail-row">
            <button
              className="button outline"
              disabled={availability.weekly.length >= 21}
              onClick={() =>
                setAvailability((previous) => ({
                  ...previous,
                  weekly: [
                    ...previous.weekly,
                    { weekday: 0, start: "09:00", end: "10:00" },
                  ],
                }))
              }
            >
              Add time window
            </button>
            <label>
              Slot length
              <select
                value={availability.slotMinutes}
                onChange={(e) =>
                  setAvailability((previous) => ({
                    ...previous,
                    slotMinutes: Number(e.target.value) as 15 | 20 | 30,
                  }))
                }
              >
                {[15, 20, 30].map((m) => (
                  <option key={m} value={m}>{m} min</option>
                ))}
              </select>
            </label>
            <label>
              Fee (৳)
              <input
                type="number"
                min={0}
                max={100000}
                value={availability.feeBdt}
                onChange={(e) =>
                  setAvailability((previous) => ({
                    ...previous,
                    feeBdt: Number(e.target.value),
                  }))
                }
              />
            </label>
          </div>
          <button className="button primary" disabled={busy} onClick={() => void saveAvailability()}>
            Save availability
          </button>
        </section>

        <section className="panel">
          <div className="panel-heading">
            <h2>Appointment requests</h2>
          </div>
          {requests.length === 0 ? (
            <p className="muted-line">No pending requests.</p>
          ) : (
            <ul className="appointment-list">
              {requests.map((a) => (
                <li key={a.id} className="appointment-row">
                  <div>
                    <strong>{a.patientSnapshot?.name ?? "Patient"}</strong>
                    {a.patientSnapshot?.age != null && (
                      <span className="muted-line">Age {a.patientSnapshot.age}</span>
                    )}
                    <span className="muted-line">{dhakaSlot(a.startAt)}</span>
                    <span className="muted-line">{a.reason}</span>
                    <span className={badgeClass(a.status)}>{statusLabel[a.status]}</span>
                  </div>
                  <div className="row-actions">
                    <button
                      className="button primary"
                      disabled={busy}
                      onClick={() => void act(a.id, "confirm")}
                    >
                      Confirm
                    </button>
                    <button
                      className="button outline"
                      disabled={busy}
                      onClick={() => void act(a.id, "reject", { note: "Rejected by doctor" })}
                    >
                      Reject
                    </button>
                    <button
                      className="button outline"
                      disabled={busy}
                      onClick={() => {
                        setRescheduling(rescheduling === a.id ? "" : a.id);
                        setRescheduleDay(days[0]);
                      }}
                    >
                      Reschedule
                    </button>
                  </div>
                  {rescheduling === a.id && (
                    <div className="reschedule-box">
                      <div className="day-chips">
                        {days.map((d) => (
                          <button
                            key={d}
                            className={d === rescheduleDay ? "chip active" : "chip"}
                            onClick={() => setRescheduleDay(d)}
                          >
                            {dhakaDay(`${d}T00:00:00Z`)}
                          </button>
                        ))}
                      </div>
                      <div className="slot-grid">
                        {rescheduleSlots.map((s) => (
                          <button
                            key={s}
                            className="chip"
                            disabled={busy}
                            onClick={() =>
                              void act(a.id, "reschedule", { startAt: s })
                            }
                          >
                            {dhakaTime(s)}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel">
          <div className="panel-heading">
            <h2>Upcoming consultations</h2>
          </div>
          {upcoming.length === 0 ? (
            <p className="muted-line">Nothing scheduled.</p>
          ) : (
            <ul className="appointment-list">
              {upcoming.map((a) => (
                <li key={a.id} className="appointment-row">
                  <div>
                    <strong>{a.patientSnapshot?.name ?? "Patient"}</strong>
                    <span className="muted-line">{dhakaSlot(a.startAt)}</span>
                    <span className={badgeClass(a.status)}>{statusLabel[a.status]}</span>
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
      </div>
    </Localize>
  );
}
