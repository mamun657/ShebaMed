// Records the real ShebaMed telemedicine flow in two real Google Chrome
// windows against the demo server on :3000 and the local LiveKit server.
//   node --env-file=.env.local --import tsx scripts/demo/record-telemedicine-demo.mjs
// Writes test-results/demos/work/{timeline.json,measurements.json} and the
// per-phase Playwright videos under test-results/demos/work/<phase>/<role>/.
import { spawn, spawnSync, execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import dns from "node:dns";
import { MongoClient } from "mongodb";
import { demoEnv, fail, root, toolsDir, workDir } from "./demo-env.mjs";
import { LINES } from "./make-voices.mjs";
import { mediaShim } from "./media-shim.mjs";

const env = demoEnv();
const voicesDir = join(workDir, "voices");
const sessionDir = join(toolsDir, "sessions");
mkdirSync(sessionDir, { recursive: true });
const stateFile = (role) => join(sessionDir, `${role}.json`);

// ---------- preflight ----------
for (const [name, url] of [
  ["LiveKit", "http://127.0.0.1:7880/"],
  ["demo server", "http://localhost:3000/login"],
]) {
  let ok = false;
  try {
    ok = (await fetch(url)).ok;
  } catch {}
  if (!ok) fail(`${name} is not reachable at ${url} — aborting.`);
}
for (const id of [...Object.keys(LINES.patient), ...Object.keys(LINES.doctor)])
  if (!existsSync(join(voicesDir, `${id}.wav`)))
    fail(`missing voice ${id}.wav — run make-voices.mjs first.`);

// Seed fresh so the "today" availability window is ~18 min out.
const seed = spawnSync(
  process.execPath,
  ["--env-file=.env.local", "--import", "tsx", join(root, "scripts/demo/seed-demo.mjs")],
  { cwd: root, stdio: "inherit", env: process.env },
);
if (seed.status !== 0) fail("seeder failed.");
const creds = JSON.parse(
  readFileSync(join(toolsDir, "credentials.json"), "utf8"),
);

// ---------- timeline + measurements ----------
const timeline = [];
const measurements = { turns: [] };
let currentPhase = "";
function caption(text) {
  timeline.push({ phase: currentPhase, t: Date.now(), caption: text });
  console.log(`[caption] ${text}`);
  flush();
}
function measure(entry) {
  entry.t = Date.now();
  measurements.turns.push(entry);
  console.log(`[turn] ${entry.turn} ${entry.speaker}→${entry.listener}: peak ${entry.peakDb?.toFixed?.(1)} dB median ${entry.medianDb?.toFixed?.(1)} (${entry.expected})`);
  flush();
}
function record(key, value) {
  measurements[key] = value;
  flush();
}
function flush() {
  writeFileSync(join(workDir, "timeline.json"), JSON.stringify(timeline, null, 2));
  writeFileSync(
    join(workDir, "measurements.json"),
    JSON.stringify(measurements, null, 2),
  );
}
const phaseMeta = {};

// wav durations (ms) via ffprobe.
const wavMs = {};
for (const id of Object.keys({ ...LINES.patient, ...LINES.doctor })) {
  const out = execFileSync("ffprobe", [
    "-v", "error", "-show_entries", "format=duration",
    "-of", "csv=p=0", join(voicesDir, `${id}.wav`),
  ]).toString().trim();
  wavMs[id] = Math.ceil(parseFloat(out) * 1000);
}

// Demo-harness-only media shim lives in ./media-shim.mjs (NOT app code).

// ---------- helpers ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function playAloud(id) {
  // REAL acoustic path: plays the WAV through the laptop speakers; the
  // doctor's real microphone picks it up. Blocking PowerShell SoundPlayer.
  const wav = join(voicesDir, `${id}.wav`).replace(/\//g, "\\");
  const child = spawn(
    "powershell",
    ["-NoProfile", "-NonInteractive", "-Command",
     `(New-Object System.Media.SoundPlayer '${wav}').PlaySync()`],
    { stdio: "ignore" },
  );
  return new Promise((resolve, reject) => {
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`sound failed ${code}`))));
    child.on("error", reject);
  });
}

const recordings = {}; // "<phase>-<side>" -> {start, file}

async function launchRole(role, phaseDir, { storage } = {}) {
  const isDoctor = role === "doctor";
  const args = [
    `--window-position=${isDoctor ? 820 : 0},0`,
    "--window-size=800,940",
    "--allow-loopback-in-peer-connection",
    "--autoplay-policy=no-user-gesture-required",
    // Keep rendering/timers running even if another window covers Chrome.
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "--disable-background-timer-throttling",
    ...(isDoctor
      ? []
      : [
          "--use-fake-device-for-media-stream",
          "--use-fake-ui-for-media-stream",
          // Deliberate: both participants share one laptop — muting the
          // patient's speaker output prevents an acoustic feedback loop
          // into the real doctor microphone.
          "--mute-audio",
        ]),
  ];
  const browser = await chromium.launch({ channel: "chrome", headless: false, args });
  const dir = join(phaseDir, role);
  mkdirSync(dir, { recursive: true });
  const context = await browser.newContext({
    baseURL: "http://localhost:3000",
    viewport: { width: 800, height: 860 },
    recordVideo: { dir, size: { width: 800, height: 860 } },
    permissions: ["camera", "microphone"],
    ...(storage ? { storageState: storage } : {}),
  });
  await context.grantPermissions(["camera", "microphone"], {
    origin: "http://localhost:3000",
  });
  const wavs = {};
  if (!isDoctor)
    for (const id of Object.keys(LINES.patient))
      wavs[id] = readFileSync(join(voicesDir, `${id}.wav`)).toString("base64");
  await context.addInitScript(mediaShim, {
    label: isDoctor ? "DOCTOR" : "PATIENT",
    role,
    wavs,
  });
  const page = await context.newPage();
  page.on("console", (msg) => {
    if (["error", "warning"].includes(msg.type()) || /signal|connection state|livekit/i.test(msg.text()))
      console.log(`[${role} console] ${msg.type()} ${msg.text().replace(/access_token=[^&\s]+/g, "access_token=<redacted>").slice(0, 240)}`);
  });
  page.on("pageerror", (e) => console.log(`[${role} pageerror] ${e.message.slice(0, 240)}`));
  // Playwright starts this page's recording now — the compositor aligns on it.
  if (phaseMeta[currentPhase])
    phaseMeta[currentPhase][`${role}VideoStart`] = Date.now();
  return { browser, context, page, role };
}

async function closeSession(session, phase, side) {
  const { context, page } = session;
  const video = page.video();
  await context.close();
  await session.browser.close();
  const path = video ? await video.path() : null;
  phaseMeta[phase][`${side}Video`] = path;
  flush();
}

async function login(page, phone) {
  await page.goto("/login");
  await page.locator('input[name="phone"]').fill(phone);
  await page.locator('input[name="password"]').fill(creds.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/(patient|doctor)\//, { timeout: 30000 });
}

async function turn(id, speaker, expected, pages) {
  const listenerPage = speaker === "patient" ? pages.doctor : pages.patient;
  const listener = speaker === "patient" ? "doctor" : "patient";
  // Wait until the listener's remote audio element is attached so the
  // measurement never races a mute/unmute re-publication.
  await listenerPage.waitForSelector(".call-live audio", { state: "attached", timeout: 15000 });
  const speak =
    speaker === "patient"
      ? pages.patient.evaluate((i) => window.__demoSpeak(i), id)
      : playAloud(id);
  const levelP = listenerPage.evaluate(
    (ms) => window.__demoLevel(ms),
    wavMs[id] + 1500,
  );
  // While the PATIENT speaks, also probe the patient's own remote audio:
  // the only way P's voice can come back is via the doctor's real mic —
  // this measures real acoustic-echo leakage.
  const echoP =
    speaker === "patient"
      ? pages.patient.evaluate((ms) => window.__demoLevel(ms), wavMs[id] + 1500)
      : null;
  const [, level0, echo] = await Promise.all([speak, levelP, echoP]);
  // The remote <audio> element is recreated after a mute/unmute cycle —
  // retry once so we measure the new stream rather than reporting -Infinity.
  const level = level0?.error
    ? await listenerPage.evaluate((ms) => window.__demoLevel(ms), 3000)
    : level0;
  measure({
    turn: id, speaker, listener,
    peakDb: level.peakDb, medianDb: level.medianDb, expected,
    text: (LINES[speaker] ?? {})[id],
  });
  if (echo) {
    measurements[`echo_${id}`] = echo;
    flush();
  }
  return level;
}

// ---------- run ----------
let appointmentId = null;

async function phaseA() {
  currentPhase = "A-booking";
  phaseMeta[currentPhase] = { startEpoch: Date.now() };
  const patient = await launchRole("patient", join(workDir, currentPhase));
  const doctor = await launchRole("doctor", join(workDir, currentPhase));
  try {
    caption("The patient signs in — a synthetic demo account in a separate demo database");
    await login(patient.page, creds.patient.phone);
    await patient.page.goto("/patient/consult");
    await sleep(2500);
    caption("Consult doctor — only the BMDC-verified doctor is listed; the seeded unverified doctor is hidden");
    const card = patient.page.locator(".doctor-card", {
      hasText: "Dr. Demo Physician",
    });
    await card.waitFor({ state: "visible", timeout: 20000 });
    const unverifiedCount = await patient.page
      .locator(".doctor-card", { hasText: "Dr. Unverified Demo" })
      .count();
    record("booking_unverified_hidden", unverifiedCount === 0);
    await sleep(3000);
    caption("Doctor profile: specialty, fee and 'manually verified by ShebaMed'");
    await card.getByRole("button", { name: "Book", exact: true }).click();
    await sleep(2500);
    caption("The first bookable slot is ~18 minutes out — booking needs a 15-minute lead");
    const dayChips = patient.page.locator(".day-chips .chip");
    let picked = false;
    for (let i = 0; i < (await dayChips.count()) && !picked; i += 1) {
      await dayChips.nth(i).click();
      await patient.page.waitForTimeout(1500);
      const slots = patient.page.locator(".slot-grid .chip");
      if (await slots.count()) {
        await slots.first().click();
        picked = true;
      }
    }
    if (!picked) fail("no free slot found — aborting recording.");
    await sleep(2000);
    caption("Reason for the visit, then informed consent for the video consultation");
    await patient.page
      .getByPlaceholder("Describe your concern in a few words")
      .fill("Fever and sore throat for two days");
    await sleep(1500);
    await patient.page.getByRole("checkbox").check();
    await sleep(1200);
    await patient.page
      .getByRole("button", { name: "Request this appointment" })
      .click();
    await patient.page
      .getByText("Request sent. The doctor will confirm it.")
      .waitFor({ timeout: 30000 });
    caption("Appointment requested — over to the doctor's screen");
    await sleep(2000);

    caption("The doctor signs in on the right and confirms the request");
    await login(doctor.page, creds.doctor.phone);
    await doctor.page.goto("/doctor/appointments");
    await doctor.page
      .locator("li", { hasText: "Demo Patient" })
      .first()
      .waitFor({ timeout: 30000 });
    await sleep(2500);
    await doctor.page
      .getByRole("button", { name: "Confirm", exact: true })
      .first()
      .click();
    await doctor.page
      .getByText("Appointment confirmed.")
      .waitFor({ timeout: 30000 });
    caption("Confirmed — after a refresh, the patient's appointment list shows the confirmation");
    await patient.page.reload();
    await patient.page
      .locator(".appointment-row", { hasText: "Dr. Demo Physician" })
      .first()
      .waitFor({ timeout: 30000 });
    await sleep(3500);
  } finally {
    await patient.context.storageState({ path: stateFile("patient") });
    await doctor.context.storageState({ path: stateFile("doctor") });
    await closeSession(patient, currentPhase, "patient");
    await closeSession(doctor, currentPhase, "doctor");
  }
  record("booking", { requestSent: true, confirmed: true });
}

async function findAppointment() {
  if (process.env.MONGODB_DNS_SERVERS)
    dns.setServers(process.env.MONGODB_DNS_SERVERS.split(","));
  const mongo = new MongoClient(env.MONGODB_URI);
  await mongo.connect();
  const appt = await mongo
    .db(env.MONGODB_DB_NAME)
    .collection("appointments")
    .findOne(
      { patientId: creds.patient.id, doctorId: creds.doctor.id },
      { sort: { startAt: 1 } },
    );
  await mongo.close();
  return appt;
}

async function phaseB() {
  currentPhase = "B-call";
  phaseMeta[currentPhase] = { startEpoch: Date.now() };
  const patient = await launchRole("patient", join(workDir, currentPhase), {
    storage: stateFile("patient"),
  });
  const doctor = await launchRole("doctor", join(workDir, currentPhase), {
    storage: stateFile("doctor"),
  });
  const pages = { patient: patient.page, doctor: doctor.page };
  try {
    await Promise.all([
      patient.page.goto(`/patient/consult/call/${appointmentId}`),
      doctor.page.goto(`/doctor/consultations/${appointmentId}`),
    ]);
    caption("Pre-call device check — camera preview, mic level and device pickers on both sides");
    for (const page of [patient.page, doctor.page])
      await page
        .waitForFunction(
          () =>
            document.querySelector(".precall-preview video")?.videoWidth > 0,
          null,
          { timeout: 30000 },
        );
    await sleep(3500);
    // Doctor must be on the REAL microphone — never the virtual iVCam.
    for (let i = 0; i < 20; i += 1) {
      const label = await doctor.page.evaluate(() => window.__demoMicLabel);
      if (label) {
        record("doctor_microphone", label);
        break;
      }
      if (i === 19)
        fail("real Realtek microphone not found on the doctor side — aborting rather than using a wrong device.");
      await sleep(500);
    }
    caption("The patient joins first and waits");
    await patient.page.getByRole("button", { name: "Join consultation" }).click();
    await patient.page
      .locator(".call-status")
      .filter({ hasText: /Waiting for the doctor|Connected/ })
      .waitFor({ timeout: 30000 });
    await sleep(2500);
    caption("The doctor joins — a real LiveKit session on this machine");
    await doctor.page.getByRole("button", { name: "Join consultation" }).click();
    await patient.page.locator(".call-status").filter({ hasText: /Connected/ }).waitFor({ timeout: 30000 });
    await doctor.page.locator(".call-status").filter({ hasText: /Connected/ }).waitFor({ timeout: 30000 });
    const nudge = (p) =>
      p.getByRole("button", { name: "Tap to turn on sound" })
        .click({ timeout: 1500 })
        .catch(() => {});
    await nudge(patient.page);
    await nudge(doctor.page);
    caption("Connected — live video and two-way audio through LiveKit");
    // Remote-audio recordings start now (for the video soundtrack).
    const started = {
      patient: await patient.page.evaluate(() => window.__demoStartRemoteRecording()),
      doctor: await doctor.page.evaluate(() => window.__demoStartRemoteRecording()),
    };
    if (!started.patient || !started.doctor)
      fail("remote audio recorder could not attach — aborting.");
    await sleep(2000);

    caption(`Patient speaks (synthetic voice): “${LINES.patient.P1}”`);
    const d1 = await turn("P1", "patient", "heard", pages);
    if (d1.peakDb <= -50)
      fail("doctor did not hear the patient turn — aborting (real audio failed).");
    caption(`Doctor replies through the REAL laptop microphone: “${LINES.doctor.D1}”`);
    const p1 = await turn("D1", "doctor", "heard", pages);
    if (p1.peakDb <= -50)
      fail("patient did not hear the doctor's real microphone — aborting (speaker/volume issue).");
    caption(`Patient describes the problem: “${LINES.patient.P2}”`);
    await turn("P2", "patient", "heard", pages);
    caption(`Doctor responds: “${LINES.doctor.D2}”`);
    await turn("D2", "doctor", "heard", pages);

    caption("The patient mutes — the doctor's side goes silent in real time");
    await patient.page.getByRole("button", { name: "Mute microphone" }).click();
    await sleep(1500);
    await turn("P3", "patient", "silent", pages);
    await patient.page.getByRole("button", { name: "Unmute microphone" }).click();
    await sleep(1000);
    caption("Unmuted — the patient is audible again");
    await turn("P4", "patient", "heard", pages);

    caption("Now the doctor mutes — silence on the patient's side");
    await doctor.page.getByRole("button", { name: "Mute microphone" }).click();
    await sleep(1500);
    await turn("D3", "doctor", "silent", pages);
    await doctor.page.getByRole("button", { name: "Unmute microphone" }).click();
    await sleep(1000);
    caption("Doctor unmuted");
    await turn("D4", "doctor", "heard", pages);

    caption("Camera off — the other side shows a placeholder");
    await patient.page.getByRole("button", { name: "Turn camera off" }).click();
    await doctor.page.getByText("Camera is off").waitFor({ timeout: 20000 });
    await sleep(2500);
    await patient.page.getByRole("button", { name: "Turn camera on" }).click();
    await doctor.page.getByText("Camera is off").waitFor({ state: "hidden", timeout: 20000 });
    await sleep(1500);
    caption("Camera off on the doctor's side too");
    await doctor.page.getByRole("button", { name: "Turn camera off" }).click();
    await patient.page.getByText("Camera is off").waitFor({ timeout: 20000 });
    await sleep(2500);
    await doctor.page.getByRole("button", { name: "Turn camera on" }).click();
    await patient.page.getByText("Camera is off").waitFor({ state: "hidden", timeout: 20000 });
    await sleep(1500);

    caption(`Patient wraps up: “${LINES.patient.P5}”`);
    await turn("P5", "patient", "heard", pages);

    // Save the remote recordings for the soundtrack.
    for (const [side, page] of [
      ["patient", patient.page],
      ["doctor", doctor.page],
    ]) {
      const rec = await page.evaluate(() => window.__demoStopRemoteRecording());
      if (rec) {
        const file = join(workDir, currentPhase, `remote-${side}.webm`);
        writeFileSync(file, Buffer.from(rec.base64, "base64"));
        recordings[`${currentPhase}-${side}`] = { start: rec.start, file, attachments: rec.attachments };
      }
    }
    record("remote_recordings", recordings);

    caption("The doctor ends the consultation — the appointment is completed");
    await doctor.page.getByRole("button", { name: "Complete consultation" }).click();
    await doctor.page.getByRole("button", { name: "Complete consultation" }).click();
    await patient.page
      .getByText("The doctor ended the consultation.")
      .waitFor({ timeout: 30000 });
    await sleep(3500);
  } finally {
    await closeSession(patient, currentPhase, "patient");
    await closeSession(doctor, currentPhase, "doctor");
  }
  record("call", { connected: true, ended: true });
}

async function phaseC() {
  currentPhase = "C-prescription";
  phaseMeta[currentPhase] = { startEpoch: Date.now() };
  const patient = await launchRole("patient", join(workDir, currentPhase), {
    storage: stateFile("patient"),
  });
  const doctor = await launchRole("doctor", join(workDir, currentPhase), {
    storage: stateFile("doctor"),
  });
  try {
    caption("Back on the consultation page, the doctor writes the digital prescription");
    await doctor.page.goto(`/doctor/consultations/${appointmentId}`);
    const panel = doctor.page.locator(".consult-call-side");
    await panel.waitFor({ timeout: 30000 });
    const fill = (label, value, i = 0) =>
      panel
        .locator("fieldset", { hasText: `Medicine ${i + 1}` })
        .locator("label", { hasText: label })
        .locator("input, textarea")
        .first()
        .fill(value);
    await panel.locator("label", { hasText: "Chief complaint" }).locator("textarea")
      .fill("Fever and sore throat for two days");
    await panel.locator("label", { hasText: "Clinical assessment" }).locator("textarea")
      .fill("Viral pharyngitis (synthetic demo)");
    await fill("Name *", "Paracetamol");
    await fill("Strength *", "500 mg");
    await fill("Dose *", "1 tablet");
    await fill("Frequency *", "1+0+1");
    await fill("Duration *", "5 days");
    caption("Two medicines — typed by the doctor, no AI auto-fill anywhere");
    await panel.getByRole("button", { name: "+ Add medicine" }).click();
    await fill("Name *", "Cetirizine", 1);
    await fill("Strength *", "10 mg", 1);
    await fill("Dose *", "1 tablet", 1);
    await fill("Frequency *", "0+0+1", 1);
    await fill("Duration *", "5 days", 1);
    await sleep(2000);
    caption("The doctor attests and issues the prescription");
    await panel.getByRole("button", { name: "Issue…" }).click();
    await doctor.page
      .getByText("I have personally reviewed this prescription")
      .locator("..")
      .locator("input[type=checkbox]")
      .check();
    await sleep(1500);
    await doctor.page.getByRole("button", { name: "Issue prescription" }).click();
    await doctor.page
      .getByText("Prescription issued to the patient.")
      .waitFor({ timeout: 30000 });
    record("prescription_issued", true);
    await sleep(2500);

    caption("The issued prescription appears in the patient's My medical records");
    await patient.page.goto("/patient/records");
    await patient.page
      .getByRole("link", { name: "Open Digital prescription" })
      .click();
    await patient.page.locator(".rx-sheet").waitFor({ timeout: 30000 });
    await sleep(3500);
    caption("Print view — Chrome's Print dialog can save this as PDF");
    await patient.page.emulateMedia({ media: "print" });
    await sleep(4000);
    await patient.page.emulateMedia({ media: "screen" });
    await sleep(1500);

    caption("The AI Medical Assistant answers strictly from the issued prescription — no external AI call");
    await patient.page.goto("/patient/ai-assistant");
    const box = patient.page.getByLabel("Ask a question about your medical history");
    await box.fill("What is the strength of Paracetamol in my prescription?");
    await box.press("Enter");
    await patient.page
      .locator(".chat-message.assistant")
      .last()
      .filter({ hasText: "500 mg" })
      .waitFor({ timeout: 30000 });
    await sleep(3000);
    caption("Verbatim answer, sourced to the doctor-issued prescription");
    await box.fill("How many times a day should I take it?");
    await box.press("Enter");
    await patient.page
      .locator(".chat-message.assistant")
      .last()
      .filter({ hasText: "1+0+1" })
      .waitFor({ timeout: 30000 });
    record("assistant_answered", true);
    await sleep(4000);
  } finally {
    await closeSession(patient, currentPhase, "patient");
    await closeSession(doctor, currentPhase, "doctor");
  }
}

try {
  await phaseA();
  const appt = await findAppointment();
  if (!appt) fail("booked appointment not found in the demo DB.");
  appointmentId = String(appt._id);
  const joinAt = new Date(appt.startAt).getTime() - 10 * 60000 + 30000;
  const wait = joinAt - Date.now();
  record("join_window_wait_seconds", Math.max(0, Math.round(wait / 1000)));
  if (wait > 0) {
    console.log(`waiting ${Math.round(wait / 1000)}s for the join window (not recorded)…`);
    await sleep(wait);
  }
  timeline.push({
    phase: "B-call",
    t: Date.now(),
    caption: `≈${Math.max(1, Math.round(wait / 60000))} minutes later — the join window opens 10 minutes before the appointment (wait cut)`,
  });
  await phaseB();
  await phaseC();
  record("appointment_status", (await findAppointment())?.status ?? null);
  record("phases", phaseMeta);
  record("remote_recordings", recordings);
  console.log("recording done.");
} catch (error) {
  console.error(`recording aborted: ${error?.stack ?? error}`);
  process.exit(1);
}
