import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { connect } from "node:net";
import { ObjectId } from "mongodb";
import { AccessToken, TokenVerifier } from "livekit-server-sdk";
import { db, setup, connection } from "../lib/db";
import { register } from "../lib/auth";
import {
  decideBmdcVerification,
  listVerifiedDoctors,
  reviewDoctor,
} from "../lib/doctor-verification";
import { authorize } from "../lib/security";
import { createSharingCode, requestAccess } from "../lib/access";
import { todayIn, weekdayOf, addDays } from "../lib/medadhere";
import {
  actOnAppointment,
  appointmentView,
  bookAppointment,
  issueConsultationToken,
  listAppointments,
  receiveTelemedicineWebhook,
  recordSessionEvent,
  retryPendingRoomTerminations,
  roomNameFor,
  roomTerminationRetryDelaysMs,
  saveAvailability,
  slotsForDate,
  telemedicineConsentVersion,
} from "../lib/telemedicine";

const enabled = !!process.env.TEST_MONGODB_URI;
const adminId = String(new ObjectId());
let livekit: { url: string; key: string; secret: string } | null = null;

async function livekitReachable(url: string) {
  const { hostname, port } = new URL(url.replace(/^ws/, "http"));
  return new Promise<boolean>((resolve) => {
    const socket = connect(Number(port || 7880), hostname);
    socket.setTimeout(2000);
    socket.on("connect", () => {
      socket.end();
      resolve(true);
    });
    socket.on("error", () => resolve(false));
    socket.on("timeout", () => {
      socket.destroy();
      resolve(false);
    });
  });
}

const patientInput = (suffix: string) => ({
  name: "Synthetic Patient",
  phone: "016" + suffix.padStart(8, "2"),
  password: "SyntheticStrongPass!",
  confirmPassword: "SyntheticStrongPass!",
  role: "PATIENT",
  consent: true,
});
const doctorInput = (suffix: string) => ({
  name: "Synthetic Doctor",
  phone: "017" + suffix.padStart(8, "3"),
  password: "SyntheticStrongPass!",
  confirmPassword: "SyntheticStrongPass!",
  role: "DOCTOR",
  consent: true,
  registrationNumber: "BMDC-" + suffix,
  specialization: "Synthetic medicine",
  workplace: "Synthetic hospital",
  credentialDetails: "Synthetic credentials for testing only",
});

describe.skipIf(!enabled)("telemedicine integration", () => {
  beforeAll(async () => {
    process.env.MONGODB_URI = process.env.TEST_MONGODB_URI;
    process.env.MONGODB_DB_NAME =
      "shebamed_test_" + randomBytes(6).toString("hex");
    process.env.AUTH_SECRET = randomBytes(32).toString("hex");
    await setup();
    if (existsSync(".tools/livekit/dev.env")) {
      const env = Object.fromEntries(
        readFileSync(".tools/livekit/dev.env", "utf8")
          .split("\n")
          .filter((line) => line.includes("="))
          .map((line) => {
            const i = line.indexOf("=");
            return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
          }),
      );
      if (
        env.LIVEKIT_URL &&
        env.LIVEKIT_API_KEY &&
        env.LIVEKIT_API_SECRET &&
        (await livekitReachable(env.LIVEKIT_URL))
      ) {
        livekit = {
          url: env.LIVEKIT_URL,
          key: env.LIVEKIT_API_KEY,
          secret: env.LIVEKIT_API_SECRET,
        };
        process.env.TELEMEDICINE_ENABLED = "true";
        process.env.LIVEKIT_URL = env.LIVEKIT_URL;
        process.env.LIVEKIT_API_KEY = env.LIVEKIT_API_KEY;
        process.env.LIVEKIT_API_SECRET = env.LIVEKIT_API_SECRET;
      }
    }
  });
  afterAll(async () => {
    delete process.env.TELEMEDICINE_ENABLED;
    delete process.env.LIVEKIT_URL;
    delete process.env.LIVEKIT_API_KEY;
    delete process.env.LIVEKIT_API_SECRET;
    if (enabled) {
      await (await db()).dropDatabase();
      await connection().close();
    }
  });

  const verifiedDoctor = async (suffix: string) => {
    const reg = await register(doctorInput(suffix));
    await decideBmdcVerification(await db(), adminId, {
      id: reg.id,
      decision: "VERIFY",
      method: "MANUAL_BMDC_ONLINE_REGISTER",
      reference: "BMDC online register search for BMDC-" + suffix,
      attestation: true,
    });
    await reviewDoctor(await db(), adminId, {
      id: reg.id,
      decision: "APPROVED",
    });
    return {
      id: reg.id,
      user: (await (
        await db()
      )
        .collection("users")
        .findOne({ _id: new ObjectId(reg.id) }))!,
    };
  };
  const patient = async (suffix: string) => {
    const reg = await register(patientInput(suffix));
    return {
      id: reg.id,
      user: (await (
        await db()
      )
        .collection("users")
        .findOne({ _id: new ObjectId(reg.id) }))!,
    };
  };
  const nextWeekday = (weekday: number) => {
    let date = todayIn("Asia/Dhaka");
    for (let i = 0; i < 8 && weekdayOf(date) !== weekday; i += 1)
      date = addDays(date, 1);
    if (date <= todayIn("Asia/Dhaka")) date = addDays(date, 7);
    return date;
  };
  const availability = {
    weekly: [{ weekday: 0, start: "09:00", end: "10:00" }],
    slotMinutes: 20,
    feeBdt: 500,
  };
  const book = async (
    p: { user: unknown },
    doctorId: string,
    startAt: Date,
    key = randomUUID(),
  ) =>
    bookAppointment(await db(), p.user as never, {
      doctorId,
      startAt: startAt.toISOString(),
      reason: "Synthetic consultation reason",
      consentAccepted: true,
      consentVersion: telemedicineConsentVersion,
      idempotencyKey: key,
    });

  it("stores availability, lists slots only for verified doctors", async () => {
    const d = await db();
    const doctor = await verifiedDoctor("8101");
    const date = nextWeekday(0);
    const saved = await saveAvailability(d, doctor.id, availability);
    expect(saved?.slotMinutes).toBe(20);
    const result = await slotsForDate(d, doctor.id, date);
    expect(result.feeBdt).toBe(500);
    expect(result.slots).toHaveLength(3);
    const listed = await listVerifiedDoctors(d);
    const row = listed.find((item) => item.id === doctor.id);
    expect(row).toMatchObject({
      feeBdt: 500,
      slotMinutes: 20,
      hasAvailability: true,
    });
    await expect(
      slotsForDate(d, doctor.id, "1999-01-01"),
    ).rejects.toMatchObject({ status: 400 });
    const unverified = await register(doctorInput("8102"));
    await expect(
      saveAvailability(d, unverified.id, availability),
    ).rejects.toMatchObject({ status: 403 });
    await expect(slotsForDate(d, unverified.id, date)).rejects.toMatchObject({
      status: 403,
    });
    expect(
      (await listVerifiedDoctors(d)).find((item) => item.id === unverified.id),
    ).toBeUndefined();
    await d.collection("appointments").deleteMany({});
  });

  it("runs the full book → confirm → join → complete lifecycle", async () => {
    const d = await db();
    const doctor = await verifiedDoctor("8111");
    const p = await patient("8111");
    const date = nextWeekday(0);
    await saveAvailability(d, doctor.id, availability);
    const [slot] = (await slotsForDate(d, doctor.id, date)).slots;
    const { appointment, created } = await book(
      p as never,
      doctor.id,
      new Date(slot),
    );
    const appointmentId = String(appointment._id);
    expect(created).toBe(true);
    expect(appointment.status).toBe("REQUESTED");
    expect(appointment.feeBdt).toBe(500);
    expect(appointment.doctorSnapshot.bmdcRegistrationNumber).toBe("BMDC-8111");
    expect(
      await d.collection("telemedicine_consents").countDocuments({
        patientId: p.id,
        appointmentId,
      }),
    ).toBe(1);
    expect(
      await d.collection("doctor_access_grants").countDocuments({
        patientId: p.id,
      }),
    ).toBe(0);
    // idempotent retry with the same key returns the existing appointment
    const key = appointment.idempotencyKey;
    const retry = await bookAppointment(d, p.user as never, {
      doctorId: doctor.id,
      startAt: slot,
      reason: "Synthetic consultation reason",
      consentAccepted: true,
      consentVersion: telemedicineConsentVersion,
      idempotencyKey: key,
    });
    expect(retry.created).toBe(false);
    expect(String(retry.appointment._id)).toBe(appointmentId);
    await d
      .collection("appointments")
      .deleteMany({ idempotencyKey: { $ne: key } });
    // patient cannot confirm
    await expect(
      actOnAppointment(d, p.user as never, appointmentId, "confirm", {}),
    ).rejects.toMatchObject({ status: 409 });
    const confirmed = await actOnAppointment(
      d,
      doctor.user as never,
      appointmentId,
      "confirm",
      {},
    );
    expect(confirmed?.status).toBe("CONFIRMED");
    expect(
      await d.collection("medication_notifications").countDocuments({
        patientId: p.id,
        kind: "APPOINTMENT_UPDATE",
      }),
    ).toBeGreaterThanOrEqual(1);
    const view = appointmentView(confirmed!, new Date(), !!livekit);
    expect(view.expired).toBe(false);
    expect(
      (await listAppointments(d, p.user as never)).map(
        (a: { id: string }) => a.id,
      ),
    ).toContain(appointmentId);
    if (!livekit) return;
    // force the appointment into the join window for the live token path
    await d.collection("appointments").updateOne(
      { _id: appointment._id },
      {
        $set: {
          startAt: new Date(Date.now() - 5 * 60000),
          endAt: new Date(Date.now() + 15 * 60000),
        },
      },
    );
    const doctorToken = await issueConsultationToken(
      d,
      doctor.user as never,
      appointmentId,
    );
    expect(doctorToken.url).toBe(livekit.url);
    expect(doctorToken.role).toBe("DOCTOR");
    const claims = await new TokenVerifier(livekit.key, livekit.secret).verify(
      doctorToken.token,
    );
    expect(claims.video?.room).toBe(roomNameFor(appointmentId));
    expect(
      (await d.collection("appointments").findOne({ _id: appointment._id }))
        ?.status,
    ).toBe("IN_PROGRESS");
    const session = await d
      .collection("consultation_sessions")
      .findOne({ appointmentId });
    expect(session?.roomName).toBe(roomNameFor(appointmentId));
    const patientToken = await issueConsultationToken(
      d,
      p.user as never,
      appointmentId,
    );
    expect(patientToken.counterpart.name).toBe("Synthetic Doctor");
    const completed = await actOnAppointment(
      d,
      doctor.user as never,
      appointmentId,
      "complete",
      {},
    );
    expect(completed?.status).toBe("COMPLETED");
    expect(
      (await d.collection("consultation_sessions").findOne({ appointmentId }))
        ?.endedBy,
    ).toBe(doctor.id);
    await expect(
      issueConsultationToken(d, p.user as never, appointmentId),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("terminates rooms when appointments are cancelled, rejected, or completed", async () => {
    const d = await db();
    const doctor = await verifiedDoctor("8171");
    const p = await patient("8171");
    const date = nextWeekday(0);
    await saveAvailability(d, doctor.id, availability);
    const slots = (await slotsForDate(d, doctor.id, date)).slots.map(
      (slot) => new Date(slot),
    );
    const [cancelled, rejected, completed] = await Promise.all([
      book(p as never, doctor.id, slots[0]),
      book(p as never, doctor.id, slots[1]),
      book(p as never, doctor.id, slots[2]),
    ]);
    const deletedRooms: string[] = [];
    const roomAdmin = {
      createRoom: async () => undefined,
      deleteRoom: async (room: string) => {
        deletedRooms.push(room);
      },
    };

    await actOnAppointment(
      d,
      p.user as never,
      String(cancelled.appointment._id),
      "cancel",
      {},
      new Date(),
      roomAdmin,
    );
    await actOnAppointment(
      d,
      doctor.user as never,
      String(rejected.appointment._id),
      "reject",
      {},
      new Date(),
      roomAdmin,
    );
    await actOnAppointment(
      d,
      doctor.user as never,
      String(completed.appointment._id),
      "confirm",
      {},
    );
    await d.collection("appointments").updateOne(
      { _id: completed.appointment._id },
      { $set: { status: "IN_PROGRESS" } },
    );
    await actOnAppointment(
      d,
      doctor.user as never,
      String(completed.appointment._id),
      "complete",
      {},
      new Date(),
      roomAdmin,
    );

    expect(deletedRooms).toEqual([
      roomNameFor(String(cancelled.appointment._id)),
      roomNameFor(String(rejected.appointment._id)),
      roomNameFor(String(completed.appointment._id)),
    ]);
    const sessions = await d
      .collection("consultation_sessions")
      .find({ appointmentId: { $in: deletedRooms.map((room) => room.slice("shebamed-appt-".length)) } })
      .toArray();
    expect(sessions).toHaveLength(3);
    expect(sessions.every((session) => session.roomTerminationStatus === "TERMINATED")).toBe(true);
    expect(sessions.every((session) => session.endedAt instanceof Date)).toBe(true);
  });

  it("durably retries a failed room deletion until LiveKit confirms termination", async () => {
    const d = await db();
    const doctor = await verifiedDoctor("8174");
    const p = await patient("8174");
    const date = nextWeekday(0);
    await saveAvailability(d, doctor.id, availability);
    const [slot] = (await slotsForDate(d, doctor.id, date)).slots;
    const { appointment } = await book(p as never, doctor.id, new Date(slot));
    const appointmentId = String(appointment._id);
    const now = new Date();
    let deleteAttempts = 0;
    const roomAdmin = {
      createRoom: async () => undefined,
      deleteRoom: async () => {
        deleteAttempts += 1;
        if (deleteAttempts === 1) throw new Error("temporary LiveKit outage");
      },
    };

    await expect(
      actOnAppointment(
        d,
        p.user as never,
        appointmentId,
        "cancel",
        {},
        now,
        roomAdmin,
      ),
    ).rejects.toMatchObject({ status: 503 });

    const failed = await d
      .collection("appointments")
      .findOne({ _id: appointment._id });
    expect(failed?.status).toBe("CANCELLED");
    expect(failed?.roomTerminationStatus).toBe("FAILED");
    expect(failed?.roomTerminationAttempts).toBe(1);
    expect(failed?.roomTerminationNextAttemptAt).toEqual(
      new Date(now.getTime() + roomTerminationRetryDelaysMs[0]),
    );

    const tooEarly = await retryPendingRoomTerminations(
      d,
      new Date(now.getTime() + roomTerminationRetryDelaysMs[0] - 1),
      roomAdmin,
    );
    expect(tooEarly.attempted).toBe(0);
    expect(deleteAttempts).toBe(1);

    const retried = await retryPendingRoomTerminations(
      d,
      new Date(now.getTime() + roomTerminationRetryDelaysMs[0]),
      roomAdmin,
    );
    expect(retried).toEqual({ attempted: 1, terminated: 1, failed: 0 });
    expect(deleteAttempts).toBe(2);
    const terminated = await d
      .collection("appointments")
      .findOne({ _id: appointment._id });
    expect(terminated?.roomTerminationStatus).toBe("TERMINATED");
    expect(terminated?.roomTerminationNextAttemptAt).toBeUndefined();
  });

  it("serializes concurrent token requests with a concurrent doctor start", async () => {
    const d = await db();
    const doctor = await verifiedDoctor("8172");
    const p = await patient("8172");
    const date = nextWeekday(0);
    await saveAvailability(d, doctor.id, availability);
    const [slot] = (await slotsForDate(d, doctor.id, date)).slots;
    const { appointment } = await book(p as never, doctor.id, new Date(slot));
    const appointmentId = String(appointment._id);
    await actOnAppointment(d, doctor.user as never, appointmentId, "confirm", {});
    const now = new Date();
    await d.collection("appointments").updateOne(
      { _id: appointment._id },
      {
        $set: {
          startAt: new Date(now.getTime() - 5 * 60000),
          endAt: new Date(now.getTime() + 15 * 60000),
        },
      },
    );
    const previousEnv = {
      TELEMEDICINE_ENABLED: process.env.TELEMEDICINE_ENABLED,
      LIVEKIT_URL: process.env.LIVEKIT_URL,
      LIVEKIT_API_KEY: process.env.LIVEKIT_API_KEY,
      LIVEKIT_API_SECRET: process.env.LIVEKIT_API_SECRET,
    };
    process.env.TELEMEDICINE_ENABLED = "true";
    process.env.LIVEKIT_URL = "ws://127.0.0.1:7880";
    process.env.LIVEKIT_API_KEY = "test-key";
    process.env.LIVEKIT_API_SECRET = randomBytes(32).toString("hex");
    const roomAdmin = {
      createRoom: async () => undefined,
      deleteRoom: async () => undefined,
    };
    try {
      const [patientToken, doctorToken] = await Promise.all([
        issueConsultationToken(
          d,
          p.user as never,
          appointmentId,
          now,
          roomAdmin,
        ),
        issueConsultationToken(
          d,
          doctor.user as never,
          appointmentId,
          now,
          roomAdmin,
        ),
      ]);
      expect(patientToken.role).toBe("PATIENT");
      expect(doctorToken.role).toBe("DOCTOR");
      expect(
        (await d.collection("appointments").findOne({ _id: appointment._id }))
          ?.status,
      ).toBe("IN_PROGRESS");
    } finally {
      for (const [key, value] of Object.entries(previousEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it("does not issue a token after cancellation wins during room creation", async () => {
    const d = await db();
    const doctor = await verifiedDoctor("8173");
    const p = await patient("8173");
    const date = nextWeekday(0);
    await saveAvailability(d, doctor.id, availability);
    const [slot] = (await slotsForDate(d, doctor.id, date)).slots;
    const { appointment } = await book(p as never, doctor.id, new Date(slot));
    const appointmentId = String(appointment._id);
    await actOnAppointment(d, doctor.user as never, appointmentId, "confirm", {});
    const now = new Date();
    await d.collection("appointments").updateOne(
      { _id: appointment._id },
      {
        $set: {
          startAt: new Date(now.getTime() - 5 * 60000),
          endAt: new Date(now.getTime() + 15 * 60000),
        },
      },
    );
    const previousEnv = {
      TELEMEDICINE_ENABLED: process.env.TELEMEDICINE_ENABLED,
      LIVEKIT_URL: process.env.LIVEKIT_URL,
      LIVEKIT_API_KEY: process.env.LIVEKIT_API_KEY,
      LIVEKIT_API_SECRET: process.env.LIVEKIT_API_SECRET,
    };
    process.env.TELEMEDICINE_ENABLED = "true";
    process.env.LIVEKIT_URL = "ws://127.0.0.1:7880";
    process.env.LIVEKIT_API_KEY = "test-key";
    process.env.LIVEKIT_API_SECRET = randomBytes(32).toString("hex");
    let notifyCreateStarted!: () => void;
    let finishCreate!: () => void;
    const createStarted = new Promise<void>((resolve) => {
      notifyCreateStarted = resolve;
    });
    const createGate = new Promise<void>((resolve) => {
      finishCreate = resolve;
    });
    const deletedRooms: string[] = [];
    const roomAdmin = {
      createRoom: async () => {
        notifyCreateStarted();
        await createGate;
      },
      deleteRoom: async (room: string) => {
        deletedRooms.push(room);
      },
    };
    try {
      const tokenRequest = issueConsultationToken(
        d,
        p.user as never,
        appointmentId,
        now,
        roomAdmin,
      );
      await createStarted;
      await actOnAppointment(
        d,
        p.user as never,
        appointmentId,
        "cancel",
        {},
        now,
        roomAdmin,
      );
      finishCreate();
      await expect(tokenRequest).rejects.toMatchObject({ status: 409 });
      expect(deletedRooms).toEqual([
        roomNameFor(appointmentId),
        roomNameFor(appointmentId),
      ]);
      expect(
        (await d.collection("appointments").findOne({ _id: appointment._id }))
          ?.status,
      ).toBe("CANCELLED");
    } finally {
      finishCreate();
      for (const [key, value] of Object.entries(previousEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it("rejects tokens for outsiders, wrong state, missing consent and disabled config", async () => {
    const placeholder = !livekit;
    if (placeholder) {
      process.env.TELEMEDICINE_ENABLED = "true";
      process.env.LIVEKIT_URL = "ws://127.0.0.1:1";
      process.env.LIVEKIT_API_KEY = "test-key";
      process.env.LIVEKIT_API_SECRET = randomBytes(32).toString("hex");
    }
    try {
      const d = await db();
      const doctor = await verifiedDoctor("8121");
      const p = await patient("8121");
      const stranger = await patient("8122");
      const date = nextWeekday(0);
      await saveAvailability(d, doctor.id, availability);
      const [slot] = (await slotsForDate(d, doctor.id, date)).slots;
      const { appointment } = await book(p as never, doctor.id, new Date(slot));
      const appointmentId = String(appointment._id);
      await actOnAppointment(
        d,
        doctor.user as never,
        appointmentId,
        "confirm",
        {},
      );
      await d.collection("appointments").updateOne(
        { _id: appointment._id },
        {
          $set: {
            startAt: new Date(Date.now() - 5 * 60000),
            endAt: new Date(Date.now() + 15 * 60000),
          },
        },
      );
      const otherDoctor = await verifiedDoctor("8123");
      let roomCreateCalls = 0;
      const roomAdmin = {
        createRoom: async () => {
          roomCreateCalls += 1;
        },
        deleteRoom: async () => undefined,
      };
      for (const outsider of [stranger.user, otherDoctor.user])
        await expect(
          issueConsultationToken(
            d,
            outsider as never,
            appointmentId,
            new Date(),
            roomAdmin,
          ),
        ).rejects.toMatchObject({ status: 404 });
      expect(roomCreateCalls).toBe(0);
      await expect(
        actOnAppointment(
          d,
          stranger.user as never,
          appointmentId,
          "cancel",
          {},
        ),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        actOnAppointment(
          d,
          otherDoctor.user as never,
          appointmentId,
          "cancel",
          {},
        ),
      ).rejects.toMatchObject({ status: 404 });
      {
        // outside the join window
        const outside = new Date(Date.now() + 40 * 60000);
        await d.collection("appointments").updateOne(
          { _id: appointment._id },
          {
            $set: {
              startAt: outside,
              endAt: new Date(outside.getTime() + 20 * 60000),
            },
          },
        );
        await expect(
          issueConsultationToken(d, p.user as never, appointmentId),
        ).rejects.toMatchObject({ status: 409 });
        // missing consent row
        await d.collection("appointments").updateOne(
          { _id: appointment._id },
          {
            $set: {
              startAt: new Date(Date.now() - 5 * 60000),
              endAt: new Date(Date.now() + 15 * 60000),
            },
          },
        );
        await d
          .collection("telemedicine_consents")
          .deleteOne({ appointmentId });
        await expect(
          issueConsultationToken(d, p.user as never, appointmentId),
        ).rejects.toMatchObject({ status: 409 });
        // doctor loses verification → even the patient is blocked
        await decideBmdcVerification(d, adminId, {
          id: doctor.id,
          decision: "RESET",
          reason: "Sent for re-check",
        });
        await expect(
          issueConsultationToken(d, p.user as never, appointmentId),
        ).rejects.toMatchObject({ status: 409 });
        await decideBmdcVerification(d, adminId, {
          id: doctor.id,
          decision: "VERIFY",
          method: "MANUAL_BMDC_ONLINE_REGISTER",
          reference: "BMDC online register re-check for BMDC-8121",
          attestation: true,
        });
        await d
          .collection("users")
          .updateOne(
            { _id: new ObjectId(doctor.id) },
            { $set: { professionalStatus: "APPROVED" } },
          );
        // disabled configuration → 503
        const flag = process.env.TELEMEDICINE_ENABLED;
        delete process.env.TELEMEDICINE_ENABLED;
        await expect(
          issueConsultationToken(d, p.user as never, appointmentId),
        ).rejects.toMatchObject({ status: 503 });
        process.env.TELEMEDICINE_ENABLED = flag;
        // cancelled appointment → 409
        await actOnAppointment(
          d,
          doctor.user as never,
          appointmentId,
          "cancel",
          {},
          new Date(),
          roomAdmin,
        );
        await expect(
          issueConsultationToken(d, p.user as never, appointmentId),
        ).rejects.toMatchObject({ status: 409 });
        const cancelled = await d
          .collection("appointments")
          .findOne({ _id: appointment._id });
        expect(cancelled?.activeDoctorSlot).toBeUndefined();
      }
    } finally {
      if (placeholder)
        for (const key of [
          "TELEMEDICINE_ENABLED",
          "LIVEKIT_URL",
          "LIVEKIT_API_KEY",
          "LIVEKIT_API_SECRET",
        ])
          delete process.env[key];
    }
  });

  it("prevents double booking, frees cancelled slots, blocks taken reschedules", async () => {
    const d = await db();
    const doctor = await verifiedDoctor("8131");
    const p1 = await patient("8131");
    const p2 = await patient("8132");
    const date = nextWeekday(0);
    await saveAvailability(d, doctor.id, availability);
    const slots = (await slotsForDate(d, doctor.id, date)).slots.map(
      (s) => new Date(s),
    );
    // two patients race for the same slot: exactly one wins
    const results = await Promise.allSettled([
      book(p1 as never, doctor.id, slots[0]),
      book(p2 as never, doctor.id, slots[0]),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const loser = results.find((r) => r.status === "rejected");
    expect((loser as PromiseRejectedResult)?.reason).toMatchObject({
      status: 409,
    });
    const winnerId =
      (await d.collection("appointments").findOne({ doctorId: doctor.id }))
        ?.patientId ?? "";
    const loserPatient = winnerId === p1.id ? p2 : p1;
    // loser can still take another slot
    const second = await book(loserPatient as never, doctor.id, slots[1]);
    expect(second.created).toBe(true);
    // rescheduling the second appointment onto the taken first slot → 409
    await expect(
      actOnAppointment(
        d,
        doctor.user as never,
        String(second.appointment._id),
        "reschedule",
        { startAt: slots[0].toISOString() },
      ),
    ).rejects.toMatchObject({ status: 409 });
    // cancelling frees the slot for rebooking
    await actOnAppointment(
      d,
      loserPatient.user as never,
      String(second.appointment._id),
      "cancel",
      {},
    );
    const freed = await d
      .collection("appointments")
      .findOne({ _id: second.appointment._id });
    expect(freed?.status).toBe("CANCELLED");
    const third = await book(
      (winnerId === p1.id ? p2 : p1) as never,
      doctor.id,
      slots[1],
    );
    expect(third.created).toBe(true);
    // the slot list no longer offers the two taken slots
    const remaining = await slotsForDate(d, doctor.id, date);
    expect(remaining.slots).not.toContain(slots[0].toISOString());
    expect(remaining.slots).not.toContain(slots[1].toISOString());
  });

  it("gates Doctor Access on BMDC verification", async () => {
    const d = await db();
    const p = await patient("8141");
    const pending = await register(doctorInput("8142"));
    await d
      .collection("users")
      .updateOne(
        { _id: new ObjectId(pending.id) },
        { $set: { professionalStatus: "APPROVED" } },
      );
    const approvedUnverified = (await d
      .collection("users")
      .findOne({ _id: new ObjectId(pending.id) }))!;
    const { code } = await createSharingCode(
      (await d.collection("users").findOne({ _id: new ObjectId(p.id) }))!,
    );
    await expect(requestAccess(approvedUnverified, code)).rejects.toMatchObject(
      { status: 403 },
    );
    await expect(
      authorize(approvedUnverified, p.id, "READ_RECORDS"),
    ).rejects.toMatchObject({ status: 403 });
    // a verified doctor with a valid grant still works
    const doctor = await verifiedDoctor("8143");
    await d.collection("doctor_access_grants").insertOne({
      patientId: p.id,
      doctorId: doctor.id,
      scope: "ALL",
      documentIds: [],
      capabilities: ["READ_RECORDS"],
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
    });
    await expect(
      authorize(doctor.user as never, p.id, "READ_RECORDS"),
    ).resolves.toBeUndefined();
    // booking an appointment must not create a record-access grant
    const date = nextWeekday(0);
    await saveAvailability(d, doctor.id, availability);
    const [slot] = (await slotsForDate(d, doctor.id, date)).slots;
    await book(p as never, doctor.id, new Date(slot));
    expect(
      await d
        .collection("doctor_access_grants")
        .countDocuments({ patientId: p.id, doctorId: doctor.id }),
    ).toBe(1); // only the grant inserted above, none from booking
  });

  it("rejects bad webhook signatures and records valid signed events", async () => {
    if (!livekit) return;
    const d = await db();
    const appointmentId = String(new ObjectId());
    const room = roomNameFor(appointmentId);
    const body = JSON.stringify({
      event: "participant_joined",
      room: { name: room },
      participant: { identity: "patient-x" },
    });
    await expect(
      receiveTelemedicineWebhook(body, "Bearer bad-token"),
    ).rejects.toThrow();
    await expect(receiveTelemedicineWebhook(body, null)).rejects.toThrow();
    const sign = async (payload: string) => {
      const token = new AccessToken(livekit!.key, livekit!.secret);
      token.sha256 = createHash("sha256").update(payload).digest("base64");
      return token.toJwt();
    };
    const patientJoin = await receiveTelemedicineWebhook(
      body,
      await sign(body),
    );
    expect(patientJoin.event).toBe("participant_joined");
    await recordSessionEvent(d, patientJoin);
    await recordSessionEvent(d, patientJoin);
    const doctorBody = JSON.stringify({
      event: "participant_joined",
      room: { name: room },
      participant: { identity: "doctor-y" },
    });
    await recordSessionEvent(
      d,
      await receiveTelemedicineWebhook(doctorBody, await sign(doctorBody)),
    );
    const doctorJoin = await receiveTelemedicineWebhook(
      doctorBody,
      await sign(doctorBody),
    );
    await recordSessionEvent(d, doctorJoin);
    const session = await d
      .collection("consultation_sessions")
      .findOne({ appointmentId });
    expect(session?.patientJoinedAt).toBeInstanceOf(Date);
    expect(session?.doctorJoinedAt).toBeInstanceOf(Date);
    expect(session?.startedAt).toBeInstanceOf(Date);
    expect(session?.events).toHaveLength(2);
    await d.collection("consultation_sessions").updateOne(
      { appointmentId },
      { $unset: { startedAt: "" } },
    );
    await recordSessionEvent(d, doctorJoin);
    expect(
      (
        await d
          .collection("consultation_sessions")
          .findOne({ appointmentId })
      )?.startedAt,
    ).toBeInstanceOf(Date);
    // events from other rooms are ignored
    const foreign = JSON.stringify({
      event: "participant_joined",
      room: { name: "someone-else" },
      participant: { identity: "patient-z" },
    });
    await recordSessionEvent(
      d,
      await receiveTelemedicineWebhook(foreign, await sign(foreign)),
    );
    expect(
      await d.collection("consultation_sessions").countDocuments({
        roomName: "someone-else",
      }),
    ).toBe(0);
  });
});
