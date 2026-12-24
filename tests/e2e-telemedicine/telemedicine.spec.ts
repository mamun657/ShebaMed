// Real two-browser telemedicine E2E against the isolated :3100 server,
// throwaway shebamed_e2e_* DB and the local LiveKit server. Every media
// assertion comes from real Chromium fake-device capture through LiveKit —
// no mocks. Run only through scripts/telemedicine-e2e.mjs.
import { test, expect, chromium, type Browser, type Page } from "@playwright/test";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import dns from "node:dns";
import { join } from "node:path";
import { MongoClient, ObjectId } from "mongodb";
import { RoomServiceClient } from "livekit-server-sdk";

const resultsDir = join(process.cwd(), "test-results", "telemedicine");
const seed = JSON.parse(
  readFileSync(join(resultsDir, "seed.json"), "utf8"),
) as {
  appointmentId: string;
  password: string;
  patientA: { id: string; phone: string };
  patientB: { id: string; phone: string };
  doctorV: { id: string; phone: string };
  doctorU: { id: string; phone: string };
  patientWav: string;
  doctorWav: string;
};

const measurements: Record<string, unknown> = {};
function record(key: string, value: unknown) {
  mkdirSync(resultsDir, { recursive: true });
  const path = join(resultsDir, "measurements.json");
  let existing: Record<string, unknown> = {};
  try {
    existing = JSON.parse(readFileSync(path, "utf8"));
  } catch {}
  measurements[key] = value;
  writeFileSync(
    path,
    JSON.stringify({ ...existing, ...measurements }, null, 2),
  );
}

async function launchParticipant(wav: string): Promise<Browser> {
  return chromium.launch({
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      // LiveKit advertises 127.0.0.1 candidates; Chromium needs this flag to pair them.
      "--allow-loopback-in-peer-connection",
      `--use-file-for-fake-audio-capture=${wav}`,
      "--autoplay-policy=no-user-gesture-required",
    ],
  });
}

async function login(page: Page, phone: string) {
  await page.goto("/login");
  await page.locator('input[name="phone"]').fill(phone);
  await page.locator('input[name="password"]').fill(seed.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/(patient|doctor)\//, { timeout: 30000 });
}

// Dominant frequency (Hz) + peak level (dB) of the remote <audio> element's
// real media stream via AnalyserNode. Samples for `ms` and returns the
// loudest-bin median.
async function measureRemoteAudio(page: Page, ms = 1200) {
  return page.evaluate(async (sampleMs) => {
    const el = document.querySelector<HTMLAudioElement>(".call-live audio");
    if (!el?.srcObject) return { freq: 0, level: -Infinity, error: "no audio element" };
    const stream = el.srcObject as MediaStream;
    const ctx = new AudioContext();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 8192;
    source.connect(analyser);
    const bins = new Float32Array(analyser.frequencyBinCount);
    const freqs: number[] = [];
    let peak = -Infinity;
    const end = Date.now() + sampleMs;
    while (Date.now() < end) {
      await new Promise((r) => setTimeout(r, 50));
      analyser.getFloatFrequencyData(bins);
      let maxI = 0;
      for (let i = 1; i < bins.length; i += 1) if (bins[i] > bins[maxI]) maxI = i;
      peak = Math.max(peak, bins[maxI]);
      if (bins[maxI] > -70) freqs.push((maxI * ctx.sampleRate) / analyser.fftSize);
    }
    await ctx.close();
    freqs.sort((a, b) => a - b);
    return {
      freq: freqs.length ? freqs[Math.floor(freqs.length / 2)] : 0,
      level: peak,
      samples: freqs.length,
    };
  }, ms);
}

async function remoteVideoStats(page: Page) {
  return page.evaluate(async () => {
    const el = document.querySelector<HTMLVideoElement>(".remote-frame video");
    if (!el) return { ok: false as const, error: "no remote video element" };
    const t0 = el.currentTime;
    const w0 = el.videoWidth;
    await new Promise((r) => setTimeout(r, 1200));
    return {
      ok: true as const,
      videoWidth: w0,
      advanced: el.currentTime > t0,
      readyState: el.readyState,
    };
  });
}

async function localTrackSettings(page: Page) {
  return page.evaluate(() => {
    const room = (window as unknown as Record<string, never>).__shebamedRoom as {
      localParticipant: {
        trackPublications: Map<
          string,
          {
            source: string;
            track: { mediaStreamTrack: MediaStreamTrack } | null;
          }
        >;
      };
    } | null;
    if (!room) return { error: "no room" };
    const out: Record<string, unknown>[] = [];
    for (const publication of room.localParticipant.trackPublications.values()) {
      const track = publication.track?.mediaStreamTrack;
      out.push({
        source: publication.source,
        settings: track ? track.getSettings() : null,
      });
    }
    return { publications: out };
  });
}

async function dismissAudioNudge(page: Page) {
  const nudge = page.getByRole("button", { name: "Tap to turn on sound" });
  if (await nudge.isVisible().catch(() => false)) await nudge.click();
}

test("booking: patient books, doctor confirms, patient sees Confirmed", async () => {
  const patientBrowser = await launchParticipant(seed.patientWav);
  const doctorBrowser = await launchParticipant(seed.doctorWav);
  try {
    const patientPage = await patientBrowser.newPage();
    await login(patientPage, seed.patientA.phone);
    await patientPage.goto("/patient/consult");
    // Verified doctor listed with fee + BMDC line; unverified doctor absent.
    const card = patientPage.locator(".doctor-card", { hasText: "E2E Doctor Verified" });
    await expect(card).toContainText("manually verified by ShebaMed");
    await expect(card).toContainText("৳500");
    await expect(patientPage.locator(".doctor-card", { hasText: "E2E Doctor Unverified" })).toHaveCount(0);
    // Book the first free slot on the first day with slots.
    await card.getByRole("button", { name: "Book", exact: true }).click();
    const dayChips = patientPage.locator(".day-chips .chip");
    let slotPicked = false;
    for (let i = 0; i < (await dayChips.count()) && !slotPicked; i += 1) {
      await dayChips.nth(i).click();
      const slots = patientPage.locator(".slot-grid .chip");
      await patientPage.waitForTimeout(1500);
      if (await slots.count()) {
        await slots.first().click();
        slotPicked = true;
      }
    }
    expect(slotPicked, "found a free slot within 14 days").toBe(true);
    await patientPage.getByPlaceholder("Describe your concern in a few words").fill("E2E booking reason");
    await patientPage.getByRole("checkbox").check();
    await patientPage.getByRole("button", { name: "Request this appointment" }).click();
    await expect(patientPage.getByText("Request sent. The doctor will confirm it.")).toBeVisible();

    const doctorPage = await doctorBrowser.newPage();
    await login(doctorPage, seed.doctorV.phone);
    await doctorPage.goto("/doctor/appointments");
    await expect(
      doctorPage.locator("li", { hasText: "E2E Patient A" }).first(),
    ).toBeVisible();
    await doctorPage.getByRole("button", { name: "Confirm", exact: true }).first().click();
    await expect(doctorPage.getByText("Appointment confirmed.")).toBeVisible();

    await patientPage.reload();
    await expect(
      patientPage.locator(".appointment-row", { hasText: "E2E Doctor Verified" }).first(),
    ).toContainText("Confirmed");
    await patientPage.screenshot({ path: join(resultsDir, "booking-patient.png") });
    record("booking", { requestSent: true, confirmed: true });
  } finally {
    await patientBrowser.close();
    await doctorBrowser.close();
  }
});

test("duplicate tab: second join replaces the first", async () => {
  const browser = await launchParticipant(seed.patientWav);
  try {
    const context = await browser.newContext();
    const page1 = await context.newPage();
    await login(page1, seed.patientA.phone);
    await page1.goto(`/patient/consult/call/${seed.appointmentId}`);
    await page1.getByRole("button", { name: "Join consultation" }).click();
    await page1.waitForSelector(".call-live", { timeout: 30000 });

    const page2 = await context.newPage();
    await page2.goto(`/patient/consult/call/${seed.appointmentId}`);
    await page2.getByRole("button", { name: "Join consultation" }).click();

    // Wait for page1's call-state to leave connecting/waiting/connected.
    await page1.waitForFunction(
      () => {
        const el = document.querySelector("[data-call-state]");
        const st = el?.getAttribute("data-call-state");
        return st && !["connecting", "waiting", "connected", "reconnecting"].includes(st);
      },
      null,
      { timeout: 90000 },
    );
    const p1state = await page1.locator("[data-call-state]").getAttribute("data-call-state");
    record("duplicate_tab_page1_state", p1state);
    record(
      "duplicate_tab_page1_room",
      await page1.evaluate(
        () => (window as unknown as Record<string, { state?: string }>).__shebamedRoom?.state,
      ),
    );
    await expect(
      page1.getByText("You joined from another tab or device."),
    ).toBeVisible();
    record("duplicate_tab", "first tab showed DUPLICATE_IDENTITY message");
  } finally {
    await browser.close();
  }
});

test("server-side disconnect + rejoin: kicked patient rejoins and audio resumes", async () => {
  const patientBrowser = await launchParticipant(seed.patientWav);
  const doctorBrowser = await launchParticipant(seed.doctorWav);
  const patientPage = await patientBrowser.newPage();
  const doctorPage = await doctorBrowser.newPage();
  try {
    await login(patientPage, seed.patientA.phone);
    await login(doctorPage, seed.doctorV.phone);
    await patientPage.goto(`/patient/consult/call/${seed.appointmentId}`);
    await doctorPage.goto(`/doctor/consultations/${seed.appointmentId}`);
    await patientPage.getByRole("button", { name: "Join consultation" }).click();
    await doctorPage.getByRole("button", { name: "Join consultation" }).click();
    await expect(patientPage.locator(".call-status")).toHaveText(/Connected/, { timeout: 30000 });
    await expect(doctorPage.locator(".call-status")).toHaveText(/Connected/, { timeout: 30000 });
    await dismissAudioNudge(patientPage);

    // Server-side kick: removes the patient participant for real.
    const rsc = new RoomServiceClient(
      process.env.LIVEKIT_URL!.replace(/^ws/, "http"),
      process.env.LIVEKIT_API_KEY!,
      process.env.LIVEKIT_API_SECRET!,
    );
    await rsc.removeParticipant(
      `shebamed-appt-${seed.appointmentId}`,
      `patient-${seed.patientA.id}`,
    );
    await expect(patientPage.getByText("Connection lost.")).toBeVisible({ timeout: 30000 });
    record("kick_state", await patientPage.locator("[data-call-state]").getAttribute("data-call-state"));

    // Rejoin → new token → connected again, doctor's 880 Hz audible.
    await patientPage.getByRole("button", { name: "Rejoin" }).click();
    await expect(patientPage.locator(".call-status")).toHaveText(/Connected|Waiting/, { timeout: 30000 });
    await expect(patientPage.locator(".call-status")).toHaveText(/Connected/, { timeout: 30000 });
    await dismissAudioNudge(patientPage);
    const heard = await measureRemoteAudio(patientPage, 2000);
    record("patient_hears_after_rejoin", heard);
    await patientPage.screenshot({ path: join(resultsDir, "rejoined-patient.png") });
    expect(heard.freq).toBeGreaterThan(800);
    expect(heard.freq).toBeLessThan(960);

    // Leave cleanly for the following tests.
    await patientPage.getByRole("button", { name: "End call" }).click();
    await doctorPage.getByRole("button", { name: "End call" }).click();
    record("rejoin", "server-side disconnect + rejoin passed");
  } finally {
    await patientBrowser.close();
    await doctorBrowser.close();
  }
});

test("live call: media, controls, network drop, doctor ends", async () => {
  const patientBrowser = await launchParticipant(seed.patientWav);
  const doctorBrowser = await launchParticipant(seed.doctorWav);
  const patientPage = await patientBrowser.newPage();
  const doctorPage = await doctorBrowser.newPage();
  try {
    await login(patientPage, seed.patientA.phone);
    await login(doctorPage, seed.doctorV.phone);

    await patientPage.goto(`/patient/consult/call/${seed.appointmentId}`);
    await doctorPage.goto(`/doctor/consultations/${seed.appointmentId}`);

    // Pre-call: real preview + mic level on both sides.
    for (const [name, page] of [["patient", patientPage], ["doctor", doctorPage]] as const) {
      const preview = page.locator(".precall-preview video");
      await expect(preview).toBeVisible();
      await page.waitForFunction(
        () => (document.querySelector(".precall-preview video") as HTMLVideoElement)?.videoWidth > 0,
        null,
        { timeout: 30000 },
      );
      const width = await page.locator(".mic-meter span").evaluate(
        (el) => (el as HTMLElement).style.width,
      );
      record(`precall_${name}`, { previewStarted: true, micWidth: width });
      await page.screenshot({ path: join(resultsDir, `precall-${name}.png`) });
    }

    // Patient joins first → waiting state before the second participant.
    await patientPage.getByRole("button", { name: "Join consultation" }).click();
    await expect(patientPage.locator(".call-status")).toHaveText(/Waiting for the doctor|Connected/, { timeout: 30000 });
    record("patient_wait_state", await patientPage.locator("[data-call-state]").getAttribute("data-call-state"));

    await doctorPage.getByRole("button", { name: "Join consultation" }).click();
    await expect(doctorPage.locator(".call-status")).toHaveText(/Connected|Waiting for the patient/, { timeout: 30000 });
    await expect(patientPage.locator(".call-status")).toHaveText(/Connected/, { timeout: 30000 });
    await expect(doctorPage.locator(".call-status")).toHaveText(/Connected/, { timeout: 30000 });
    await dismissAudioNudge(patientPage);
    await dismissAudioNudge(doctorPage);

    // Remote video advancing on both sides.
    record("patient_remote_video", await remoteVideoStats(patientPage));
    record("doctor_remote_video", await remoteVideoStats(doctorPage));

    // Two-way audio: patient hears 880 Hz, doctor hears 440 Hz.
    record("patient_hears", await measureRemoteAudio(patientPage, 2000));
    record("doctor_hears", await measureRemoteAudio(doctorPage, 2000));

    // Exactly one remote audio element; no local-audio element is attached.
    record("patient_audio_elements", await patientPage.locator(".call-live audio").count());
    record("doctor_audio_elements", await doctorPage.locator(".call-live audio").count());

    // Local capture settings as Chromium reports them.
    record("patient_tracks", await localTrackSettings(patientPage));
    record("doctor_tracks", await localTrackSettings(doctorPage));

    await patientPage.screenshot({ path: join(resultsDir, "call-patient.png") });
    await doctorPage.screenshot({ path: join(resultsDir, "call-doctor.png") });

    await doctorPage.getByRole("button", { name: "Request Medical Records Access" }).click();
    await expect(patientPage.getByText(/The doctor is requesting access to your medical records/)).toBeVisible();
    await patientPage.getByRole("button", { name: "Create and send sharing code" }).click();
    const sharedCode = (await doctorPage.locator(".in-call-message code").last().textContent())?.trim();
    expect(sharedCode).toBeTruthy();
    await expect(doctorPage.getByText("Delivered").last()).toBeVisible();
    await doctorPage.getByRole("button", { name: "Submit sharing code" }).click();
    await expect(patientPage.getByText("The access request was sent. The patient must approve it.")).toBeVisible();
    const accessBeforeApproval = await patientPage.evaluate(async () => {
      const response = await fetch("/api/access");
      if (!response.ok) throw new Error("Could not load patient access requests");
      return response.json();
    });
    const expectedDoctorId = seed.doctorV.id;
    const pendingRequest = accessBeforeApproval.requests.find(
      (request: { status: string; doctorId: string }) =>
        request.status === "PENDING" && request.doctorId === expectedDoctorId,
    );
    expect(pendingRequest).toBeTruthy();
    expect(accessBeforeApproval.grants).toHaveLength(0);
    await expect(patientPage.getByText("Waiting for patient approval.")).toBeVisible({ timeout: 15000 });
    const approvalResponse = await patientPage.evaluate(async (requestId) => {
      const response = await fetch("/api/access/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId,
          decision: "APPROVE",
          minutes: 30,
          scope: "ALL",
          documentIds: [],
          capabilities: ["READ_RECORDS"],
        }),
      });
      return response.ok;
    }, pendingRequest._id);
    expect(approvalResponse).toBe(true);
    const doctorAccess = await doctorPage.evaluate(async () => {
      const response = await fetch("/api/access");
      if (!response.ok) throw new Error("Could not load doctor access grants");
      return response.json();
    });
    expect(doctorAccess.grants).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ patientId: seed.patientA.id, capabilities: ["READ_RECORDS"] }),
      ]),
    );
    await expect(patientPage.getByText("Medical-record access is approved and active.")).toBeVisible({ timeout: 15000 });
    await expect(doctorPage.getByText("Medical-record access is approved and active.")).toBeVisible({ timeout: 15000 });

    // Mute: doctor mic off → patient sees badge + remote audio goes silent.
    await doctorPage.getByRole("button", { name: "Mute microphone" }).click();
    await expect(patientPage.getByText("The other side muted their microphone")).toBeVisible();
    record("patient_hears_muted", await measureRemoteAudio(patientPage, 1500));
    await doctorPage.getByRole("button", { name: "Unmute microphone" }).click();
    await expect(patientPage.getByText("The other side muted their microphone")).toBeHidden();
    record("patient_hears_unmuted", await measureRemoteAudio(patientPage, 1500));

    // Camera off/on → placeholder then video again.
    await doctorPage.getByRole("button", { name: "Turn camera off" }).click();
    await expect(patientPage.getByText("Camera is off")).toBeVisible();
    await doctorPage.getByRole("button", { name: "Turn camera on" }).click();
    await expect(patientPage.getByText("Camera is off")).toBeHidden();
    await page_waitFrames(patientPage);

    // Camera switching: Chromium's fake device exposes ONE camera — the
    // switch button must be hidden; real switching is NOT testable here.
    record("switch_camera_button_visible", await patientPage.getByRole("button", { name: "Switch camera" }).isVisible());
    record("camera_switching_note", "single fake camera — switch button hidden, real switching untested");

    // Network failure: offline ~8s then back.
    const context = patientPage.context();
    await context.setOffline(true);
    await patientPage.waitForTimeout(8000);
    const offlineState = await patientPage.locator("[data-call-state]").getAttribute("data-call-state");
    record("patient_state_during_offline", offlineState);
    await context.setOffline(false);
    // Either auto-reconnects (reconnecting→connected) or shows Rejoin.
    const rejoin = patientPage.getByRole("button", { name: "Rejoin" });
    await patientPage.waitForTimeout(5000);
    if (await rejoin.isVisible().catch(() => false)) {
      record("recovery", "manual rejoin");
      await rejoin.click();
    } else {
      record("recovery", "auto-reconnect or loopback unaffected");
    }
    await expect(patientPage.locator(".call-status")).toHaveText(/Connected/, { timeout: 60000 });
    record("patient_after_recovery", await remoteVideoStats(patientPage));

    const previouslyIssuedToken = await patientPage.evaluate(
      async (appointmentId) => {
        const response = await fetch("/api/telemedicine/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ appointmentId }),
        });
        if (!response.ok) throw new Error("Could not obtain a pre-termination token");
        const { url, token } = await response.json();
        return { url, token };
      },
      seed.appointmentId,
    );

    // Termination: doctor completes → room deleted → patient sees the message.
    await doctorPage.getByRole("button", { name: "Complete consultation" }).click();
    await doctorPage.getByRole("button", { name: "Complete consultation" }).click(); // confirm step
    await expect(patientPage.getByText("The doctor ended the consultation.")).toBeVisible({ timeout: 30000 });
    await patientPage.screenshot({ path: join(resultsDir, "ended-patient.png") });

    // getUserMedia tracks are unpublished+stopped on disconnect; publications
    // are cleared once the room tears down.
    const tracksEnded = await patientPage.evaluate(() => {
      const room = (window as unknown as Record<string, never>).__shebamedRoom as {
        state: string;
        localParticipant: { trackPublications: Map<string, unknown> };
      } | null;
      return {
        roomState: room?.state,
        publicationsLeft: room?.localParticipant.trackPublications.size,
      };
    });
    record("patient_tracks_after_end", tracksEnded);

    // Server-side: appointment COMPLETED, session ended, no live participants.
    if (process.env.MONGODB_DNS_SERVERS)
      dns.setServers(process.env.MONGODB_DNS_SERVERS.split(","));
    const mongo = new MongoClient(process.env.MONGODB_URI!);
    await mongo.connect();
    const appt = await mongo
      .db(process.env.MONGODB_DB_NAME)
      .collection("appointments")
      .findOne({ _id: new ObjectId(seed.appointmentId) });
    const session = await mongo
      .db(process.env.MONGODB_DB_NAME)
      .collection("consultation_sessions")
      .findOne({ appointmentId: seed.appointmentId });
    await mongo.close();
    record("appointment_status", appt?.status);
    record("session", {
      startedAt: !!session?.startedAt,
      endedAt: !!session?.endedAt,
      doctorJoinedAt: !!session?.doctorJoinedAt,
      patientJoinedAt: !!session?.patientJoinedAt,
      eventCount: session?.events?.length ?? 0,
    });
    const rsc = new RoomServiceClient(
      process.env.LIVEKIT_URL!.replace(/^ws/, "http"),
      process.env.LIVEKIT_API_KEY!,
      process.env.LIVEKIT_API_SECRET!,
    );
    const participants = await rsc
      .listParticipants(`shebamed-appt-${seed.appointmentId}`)
      .catch(() => []);
    const activeRooms = await rsc.listRooms([
      `shebamed-appt-${seed.appointmentId}`,
    ]);
    record("participants_after_end", participants.length);
    record("rooms_after_end", activeRooms.length);
    expect(participants).toHaveLength(0);
    expect(activeRooms).toHaveLength(0);
    const staleTokenRejoined = await patientPage.evaluate(
      async ({ url, token }) => {
        const originalRoom = (
          window as unknown as {
            __shebamedRoom?: {
              constructor: new () => {
                state: string;
                connect(url: string, token: string): Promise<void>;
                disconnect(): Promise<void>;
              };
            };
          }
        ).__shebamedRoom;
        if (!originalRoom) throw new Error("LiveKit room is unavailable in E2E context");
        const retryRoom = new originalRoom.constructor();
        try {
          await retryRoom.connect(url, token);
          return retryRoom.state === "connected";
        } catch {
          return false;
        } finally {
          await retryRoom.disconnect().catch(() => {});
        }
      },
      previouslyIssuedToken,
    );
    record("previous_token_rejoined_after_termination", staleTokenRejoined);
    if (staleTokenRejoined)
      await rsc.deleteRoom(`shebamed-appt-${seed.appointmentId}`).catch(() => {});
    expect(staleTokenRejoined).toBe(false);
    const tokenAfterCompletion = await patientPage.evaluate(
      async (appointmentId) => {
        const response = await fetch("/api/telemedicine/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ appointmentId }),
        });
        return response.status;
      },
      seed.appointmentId,
    );
    record("token_status_after_completion", tokenAfterCompletion);
    expect(tokenAfterCompletion).toBe(409);

    expect((measurements.patient_hears as { freq: number }).freq).toBeGreaterThan(800);
    expect((measurements.patient_hears as { freq: number }).freq).toBeLessThan(960);
    expect((measurements.doctor_hears as { freq: number }).freq).toBeGreaterThan(390);
    expect((measurements.doctor_hears as { freq: number }).freq).toBeLessThan(490);
    expect((measurements.patient_remote_video as { advanced: boolean }).advanced).toBe(true);
    expect((measurements.doctor_remote_video as { advanced: boolean }).advanced).toBe(true);
    expect(appt?.status).toBe("COMPLETED");
  } finally {
    await patientBrowser.close();
    await doctorBrowser.close();
  }
});

async function page_waitFrames(page: Page) {
  await page.waitForFunction(
    () => (document.querySelector(".remote-frame video") as HTMLVideoElement)?.videoWidth > 0,
    null,
    { timeout: 15000 },
  );
}

test("authorization: unrelated patient and unverified doctor get an error, no room", async () => {
  for (const [name, who] of [["patientB", seed.patientB], ["doctorU", seed.doctorU]] as const) {
    const browser = await launchParticipant(seed.patientWav);
    try {
      const page = await browser.newPage();
      await login(page, who.phone);
      await page.goto(
        `${who === seed.patientB ? "/patient/consult/call" : "/doctor/consultations"}/${seed.appointmentId}`,
      );
      await page.waitForSelector(".precall-preview video, [data-call-state]", { timeout: 30000 });
      // Join attempt → token API 404/409 → error shown, never connects.
      const join = page.getByRole("button", { name: "Join consultation" });
      if (await join.isEnabled().catch(() => false)) {
        const [tokenResponse] = await Promise.all([
          page.waitForResponse(
            (r) => r.url().endsWith("/api/telemedicine/token") && r.request().method() === "POST",
            { timeout: 30000 },
          ),
          join.click(),
        ]);
        record(`unauthorized_${name}_token_status`, tokenResponse.status());
        expect([403, 404, 409]).toContain(tokenResponse.status());
      } else record(`unauthorized_${name}_token_status`, "join disabled");
      await expect(page.locator("[role='alert'], .error").first()).toBeVisible({ timeout: 20000 });
      const state = await page.evaluate(
        () =>
          (window as unknown as Record<string, { state?: string }>).__shebamedRoom
            ?.state ?? "none",
      );
      record(`unauthorized_${name}`, { roomState: state });
      expect(state).not.toBe("connected");
    } finally {
      await browser.close();
    }
  }
});

test("webhook rejects an oversized streamed payload", async () => {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(64 * 1024));
      controller.enqueue(new Uint8Array(1));
      controller.close();
    },
  });
  const response = await fetch("http://localhost:3100/api/telemedicine/webhook", {
    method: "POST",
    body,
    duplex: "half",
  } as RequestInit & { duplex: "half" });
  expect(response.status).toBe(413);
});

test("prescription: doctor issues after the call, patient views/prints, reminders prefill, amend", async () => {
  const patientBrowser = await launchParticipant(seed.patientWav);
  const doctorBrowser = await launchParticipant(seed.doctorWav);
  const patientPage = await patientBrowser.newPage();
  const doctorPage = await doctorBrowser.newPage();
  try {
    await login(doctorPage, seed.doctorV.phone);
    await doctorPage.goto(`/doctor/consultations/${seed.appointmentId}`);
    const panel = doctorPage.locator(".consult-call-side");

    // Fill the prescription builder (2 medicines) and issue it.
    const fill = (label: string, value: string, medIndex = 0) =>
      panel
        .locator("fieldset", { hasText: `Medicine ${medIndex + 1}` })
        .locator("label", { hasText: label })
        .locator("input, textarea")
        .first()
        .fill(value);
    await panel
      .locator("label", { hasText: "Chief complaint" })
      .locator("textarea")
      .fill("Fever and sore throat for two days");
    await panel
      .locator("label", { hasText: "Clinical assessment" })
      .locator("textarea")
      .fill("Viral pharyngitis");
    await fill("Name *", "Paracetamol", 0);
    await fill("Strength *", "500 mg", 0);
    await fill("Dose *", "1 tablet", 0);
    await fill("Frequency *", "1+0+1", 0);
    await fill("Duration *", "5 days", 0);
    await panel.getByRole("button", { name: "+ Add medicine" }).click();
    await fill("Name *", "Cetirizine", 1);
    await fill("Strength *", "10 mg", 1);
    await fill("Dose *", "1 tablet", 1);
    await fill("Frequency *", "0+0+1", 1);
    await fill("Duration *", "5 days", 1);
    await panel
      .locator("label", { hasText: "Advice" })
      .locator("textarea")
      .fill("Warm saline gargle, plenty of fluids");
    await doctorPage.screenshot({ path: join(resultsDir, "rx-builder.png") });
    await panel.getByRole("button", { name: "Issue…" }).click();
    await doctorPage
      .getByText("I have personally reviewed this prescription")
      .locator("..")
      .locator("input[type=checkbox]")
      .check();
    await doctorPage.getByRole("button", { name: "Issue prescription" }).click();
    await expect(
      doctorPage.getByText("Prescription issued to the patient."),
    ).toBeVisible({ timeout: 30000 });
    record("prescription_issued", true);

    // Patient: notification written + record row + prescription layout + print.
    await login(patientPage, seed.patientA.phone);
    if (process.env.MONGODB_DNS_SERVERS)
      dns.setServers(process.env.MONGODB_DNS_SERVERS.split(","));
    const mongo = new MongoClient(process.env.MONGODB_URI!);
    await mongo.connect();
    const db = mongo.db(process.env.MONGODB_DB_NAME);
    const notif = await db
      .collection("medication_notifications")
      .findOne({ kind: "PRESCRIPTION_ISSUED" });
    const rxDoc = await db
      .collection("medical_documents")
      .findOne({ documentSource: "TELEMEDICINE_PRESCRIPTION" });
    const rx = await db
      .collection("prescriptions")
      .findOne({ appointmentId: seed.appointmentId, status: "ISSUED" });
    record("prescription_notification", !!notif);
    record("prescription_document", {
      verification: rxDoc?.verification,
      status: rxDoc?.issuedPrescription?.status,
    });
    await mongo.close();
    expect(notif).toBeTruthy();
    expect(rxDoc?.verification).toBe("CLINICIAN_AUTHORED");

    await patientPage.goto("/patient/records");
    await patientPage
      .getByRole("link", { name: "Open Digital prescription" })
      .click();
    await expect(patientPage.locator(".rx-sheet")).toBeVisible();
    await expect(patientPage.locator(".rx-sheet")).toContainText("BMDC reg.");
    await expect(patientPage.locator(".rx-sheet")).toContainText("Paracetamol");
    await expect(patientPage.locator(".rx-sheet")).toContainText("Cetirizine");
    await patientPage.screenshot({ path: join(resultsDir, "rx-patient-view.png") });
    await patientPage.emulateMedia({ media: "print" });
    await patientPage.screenshot({ path: join(resultsDir, "rx-print.png") });
    await patientPage.emulateMedia({ media: "screen" });

    // Add to reminders: prefilled plan form, empty times.
    await patientPage
      .getByRole("link", { name: "Add prescribed medicines to reminders" })
      .click();
    await patientPage.waitForURL(/fromPrescription=/);
    const medName = patientPage.locator(".med-plan-form input.medical-value").first();
    await expect(medName).toHaveValue("Paracetamol", { timeout: 30000 });
    await expect(
      patientPage.getByText("choose your reminder times before saving"),
    ).toBeVisible();
    await patientPage.screenshot({ path: join(resultsDir, "rx-prefill.png") });
    await patientPage.getByRole("button", { name: "Cancel" }).click();

    // Doctor amends → issues v2 → old document shows the amended banner.
    await doctorPage.reload();
    const panel2 = doctorPage.locator(".consult-call-side");
    await panel2.getByRole("button", { name: "Amend" }).click();
    await doctorPage
      .locator("label", { hasText: "Reason (required)" })
      .locator("textarea")
      .fill("Adjusted dose after follow-up question");
    await doctorPage.getByRole("button", { name: "Confirm" }).click();
    await expect(
      panel2.locator("fieldset", { hasText: "Medicine 1" }),
    ).toBeVisible({ timeout: 30000 });
    await panel2.getByRole("button", { name: "Issue…" }).click();
    await doctorPage
      .getByText("I have personally reviewed this prescription")
      .locator("..")
      .locator("input[type=checkbox]")
      .check();
    await doctorPage.getByRole("button", { name: "Issue prescription" }).click();
    await expect(
      doctorPage.getByText("Prescription issued to the patient."),
    ).toBeVisible({ timeout: 30000 });

    await patientPage.goto(`/patient/records/${rxDoc!._id}`);
    await expect(
      patientPage.getByText("replaced by a newer prescription"),
    ).toBeVisible({ timeout: 30000 });
    await patientPage.screenshot({ path: join(resultsDir, "rx-amended-banner.png") });
    await patientPage
      .getByRole("link", { name: "Open the current version" })
      .click();
    await expect(patientPage.locator(".rx-sheet")).toContainText("Version 2");
    record("prescription_amended", true);
    expect(rx?.version).toBe(1);

    // AI assistant answers prescription questions deterministically.
    await patientPage.goto("/patient/ai-assistant");
    const askAssistant = async (question: string) => {
      const box = patientPage.getByLabel(
        "Ask a health or medical-record question",
      );
      await box.fill(question);
      await box.press("Enter");
    };
    const lastAnswer = () =>
      patientPage.locator(".chat-message.assistant").last();
    await askAssistant("Which medicines did my doctor prescribe?");
    await expect(lastAnswer()).toContainText("Paracetamol", {
      timeout: 30000,
    });
    await expect(lastAnswer()).toContainText("Cetirizine");
    await expect(lastAnswer()).toContainText("Dr");
    await expect(
      patientPage.locator(".citation").last(),
    ).toContainText("Doctor-issued prescription");
    await askAssistant(
      "How many times should I take Paracetamol according to my prescription?",
    );
    await expect(lastAnswer()).toContainText("1+0+1", { timeout: 30000 });
    await askAssistant("Should I stop Paracetamol?");
    await expect(lastAnswer()).toContainText(
      "I can't advise starting, stopping",
      { timeout: 30000 },
    );
    await patientPage.screenshot({
      path: join(resultsDir, "rx-assistant.png"),
    });
    record("prescription_assistant", true);
  } finally {
    await patientBrowser.close();
    await doctorBrowser.close();
  }
});
