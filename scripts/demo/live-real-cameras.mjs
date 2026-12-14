// LIVE session with REAL cameras/microphones — no fake-device flags, no
// media shim. Opens two ordinary Google Chrome windows (separate profiles =
// separate authenticated sessions), signs in Doctor and Patient, opens the
// consultation, selects the physical devices in the app's own pickers,
// verifies the camera feeds are real (changing sensor frames, not a static
// placeholder), joins both and verifies the LiveKit room server-side.
// Chrome stays open afterwards for manual inspection.
//   node --env-file=.env.local --import tsx scripts/demo/live-real-cameras.mjs
// Env overrides (regex on device labels):
//   DOCTOR_CAMERA (default "UVC|HD WebCam|Integrated"), DOCTOR_MIC ("Microphone Array|Realtek")
//   PATIENT_CAMERA ("iVCam"), PATIENT_MIC ("iVCam")
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import dns from "node:dns";
import { chromium } from "@playwright/test";
import { MongoClient, ObjectId } from "mongodb";
import { RoomServiceClient } from "livekit-server-sdk";
import { demoEnv, fail, root, toolsDir } from "./demo-env.mjs";

const env = demoEnv();
const outDir = join(root, "test-results", "demos", "live");
mkdirSync(outDir, { recursive: true });
const chrome = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const devicesWanted = {
  doctor: {
    camera: new RegExp(process.env.DOCTOR_CAMERA || "UVC|HD WebCam|Integrated", "i"),
    mic: new RegExp(process.env.DOCTOR_MIC || "Microphone Array|Realtek", "i"),
  },
  patient: {
    camera: new RegExp(process.env.PATIENT_CAMERA || "iVCam", "i"),
    mic: new RegExp(process.env.PATIENT_MIC || "iVCam", "i"),
  },
};
const report = { startedAt: new Date().toISOString(), roles: {} };
const save = () =>
  writeFileSync(join(outDir, "live-report.json"), JSON.stringify(report, null, 2));
const log = (m) => console.log(`[live] ${m}`);

for (const [name, url] of [
  ["LiveKit", "http://127.0.0.1:7880/"],
  ["demo server", "http://localhost:3000/login"],
]) {
  let ok = false;
  try {
    ok = (await fetch(url)).ok;
  } catch {}
  if (!ok) fail(`${name} is not reachable at ${url}.`);
}

// --attach: continue with the Chrome windows/appointment from the previous
// run (e.g. after the user granted permission late) instead of reseeding.
const attach = process.argv.includes("--attach");
let appointmentId;
if (attach) {
  appointmentId = JSON.parse(readFileSync(join(outDir, "live-report.json"), "utf8")).appointmentId;
  report.appointmentId = appointmentId;
  report.attached = true;
} else {
// Fresh synthetic accounts + a CONFIRMED appointment inside the join window
// (seeded directly so the live test does not wait out the 15-min booking lead).
const seed = spawnSync(
  process.execPath,
  ["--env-file=.env.local", "--import", "tsx", join(root, "scripts/demo/seed-demo.mjs")],
  { cwd: root, stdio: "inherit", env: process.env },
);
if (seed.status !== 0) fail("seeder failed.");
const seeded = JSON.parse(readFileSync(join(toolsDir, "credentials.json"), "utf8"));
if (process.env.MONGODB_DNS_SERVERS)
  dns.setServers(process.env.MONGODB_DNS_SERVERS.split(","));
const mongo = new MongoClient(env.MONGODB_URI);
await mongo.connect();
const d = mongo.db(env.MONGODB_DB_NAME);
if (!d.databaseName.startsWith("shebamed_demo_")) fail("unsafe DB.");
const { telemedicineConsentVersion, telemedicineConsentHash } = await import(
  "../../lib/telemedicine.ts"
);
const [patientDoc, doctorDoc, profile] = await Promise.all([
  d.collection("users").findOne({ _id: new ObjectId(seeded.patient.id) }),
  d.collection("users").findOne({ _id: new ObjectId(seeded.doctor.id) }),
  d.collection("doctor_profiles").findOne({ userId: seeded.doctor.id }),
]);
const now = new Date();
const startAt = new Date(Math.ceil((now.getTime() + 60000) / 60000) * 60000);
const endAt = new Date(startAt.getTime() + 30 * 60000);
appointmentId = new ObjectId();
const consentId = new ObjectId();
await d.collection("appointments").insertOne({
  _id: appointmentId,
  patientId: seeded.patient.id,
  doctorId: seeded.doctor.id,
  startAt,
  endAt,
  status: "CONFIRMED",
  reason: "Live real-camera test (synthetic)",
  mode: "VIDEO",
  feeBdt: 500,
  doctorSnapshot: {
    name: doctorDoc.name,
    specialization: profile?.specialization ?? null,
    workplace: profile?.workplace ?? null,
    bmdcRegistrationNumber: profile?.bmdcVerification?.registrationNumber ?? null,
  },
  patientSnapshot: { name: patientDoc.name, age: null },
  consentId: String(consentId),
  idempotencyKey: crypto.randomUUID(),
  activeDoctorSlot: `${seeded.doctor.id}|${startAt.toISOString()}`,
  activePatientSlot: `${seeded.patient.id}|${startAt.toISOString()}`,
  history: [
    { from: null, to: "REQUESTED", at: now, by: seeded.patient.id },
    { from: "REQUESTED", to: "CONFIRMED", at: now, by: seeded.doctor.id },
  ],
  createdAt: now,
  updatedAt: now,
});
await d.collection("telemedicine_consents").insertOne({
  _id: consentId,
  patientId: seeded.patient.id,
  appointmentId: String(appointmentId),
  version: telemedicineConsentVersion,
  textHash: telemedicineConsentHash,
  acceptedAt: now,
});
await mongo.close();
report.appointmentId = String(appointmentId);
save();
}
const creds = JSON.parse(readFileSync(join(toolsDir, "credentials.json"), "utf8"));

// Two ordinary Chrome processes, detached so they outlive this script.
function launchChrome(role, port, x) {
  const profile = join(toolsDir, `chrome-${role}`);
  mkdirSync(profile, { recursive: true });
  const args = [
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${port}`,
    `--window-position=${x},0`,
    "--window-size=960,1000",
    "--no-first-run",
    "--no-default-browser-check",
    // Both participants share ONE laptop's speakers: muting the patient
    // window's speaker output prevents a feedback loop between the two
    // microphones. The doctor window plays audio normally.
    ...(role === "patient" ? ["--mute-audio"] : []),
    "about:blank",
  ];
  const child = spawn(chrome, args, { detached: true, stdio: "ignore" });
  child.unref();
}
if (!attach) {
  launchChrome("patient", 9333, 0);
  launchChrome("doctor", 9334, 960);
}
const connect = async (port) => {
  for (let i = 0; i < 40; i += 1) {
    try {
      return await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  fail(`could not attach to Chrome on ${port}`);
};
const sessions = {
  patient: await connect(9333),
  doctor: await connect(9334),
};
const pages = {};
for (const [role, browser] of Object.entries(sessions)) {
  const context = browser.contexts()[0];
  const existing = context.pages().find((p) => p.url().includes("localhost:3000"));
  const page = existing ?? context.pages()[0] ?? (await context.newPage());
  pages[role] = page;
  if (attach && existing) continue;
  await page.goto("http://localhost:3000/login");
  await page.locator('input[name="phone"]').fill(creds[role].phone);
  await page.locator('input[name="password"]').fill(creds.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/(patient|doctor)\//, { timeout: 30000 });
}
if (!attach)
  await Promise.all([
    pages.patient.goto(`http://localhost:3000/patient/consult/call/${appointmentId}`),
    pages.doctor.goto(`http://localhost:3000/doctor/consultations/${appointmentId}`),
  ]);
log("Chrome is asking for camera + microphone permission in BOTH windows — click Allow (waiting up to 3 min).");

// Wait until the user has answered Chrome's real permission prompt.
for (const role of ["patient", "doctor"]) {
  try {
    await pages[role].waitForFunction(
      async () => {
        const states = await Promise.all(
          ["camera", "microphone"].map(
            async (name) => (await navigator.permissions.query({ name })).state,
          ),
        );
        if (states.includes("denied")) return "denied";
        return states.every((s) => s === "granted") ? "granted" : false;
      },
      null,
      { timeout: 180000, polling: 1000 },
    );
  } catch {
    fail(`${role}: camera/microphone permission was not granted within 3 minutes.`);
  }
  const denied = await pages[role].evaluate(async () =>
    (await navigator.permissions.query({ name: "camera" })).state === "denied",
  );
  if (denied) {
    const alert = await pages[role].locator("[role=alert]").allTextContents();
    report.roles[role] = { error: "permission denied", alert };
    save();
    fail(`${role}: permission DENIED in Chrome. App message: ${alert.join(" ")}`);
  }
}
async function waitPreview(role) {
  try {
    await pages[role].waitForFunction(
      () => document.querySelector(".precall-preview video")?.videoWidth > 0,
      null,
      { timeout: 30000 },
    );
    return true;
  } catch {
    return false;
  }
}

// Pick the physical devices in the app's own Camera / Microphone pickers.
async function pick(page, label, pattern) {
  const select = page.locator("label", { hasText: label }).locator("select");
  const options = await select.locator("option").evaluateAll((os) =>
    os.map((o) => ({ value: o.value, text: o.textContent ?? "" })),
  );
  const match = options.find((o) => pattern.test(o.text));
  if (!match) return { picked: null, available: options.map((o) => o.text) };
  if ((await select.inputValue()) !== match.value) {
    await select.selectOption(match.value);
    await page.waitForTimeout(2500);
  }
  return { picked: match.text, available: options.map((o) => o.text) };
}

// Real-sensor check: the preview must change frame to frame (sensor noise,
// movement). A static placeholder image (e.g. iVCam with the phone app not
// connected) or a black frame fails.
async function cameraCheck(page, selector) {
  return page.evaluate(async (sel) => {
    const video = document.querySelector(sel);
    if (!video || !video.videoWidth) return { ok: false, error: "no video" };
    const track = video.srcObject?.getVideoTracks?.()[0];
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 90;
    const g = canvas.getContext("2d", { willReadFrequently: true });
    const frames = [];
    for (let i = 0; i < 6; i += 1) {
      g.drawImage(video, 0, 0, 160, 90);
      frames.push(g.getImageData(0, 0, 160, 90).data);
      await new Promise((r) => setTimeout(r, 300));
    }
    const lum = (f) => {
      let s = 0;
      for (let i = 0; i < f.length; i += 4) s += 0.299 * f[i] + 0.587 * f[i + 1] + 0.114 * f[i + 2];
      return s / (f.length / 4);
    };
    let diff = 0;
    for (let k = 1; k < frames.length; k += 1) {
      let s = 0;
      for (let i = 0; i < frames[k].length; i += 4) s += Math.abs(frames[k][i] - frames[k - 1][i]);
      diff += s / (frames[k].length / 4);
    }
    diff /= frames.length - 1;
    const mean = lum(frames[frames.length - 1]);
    return {
      ok: mean > 8 && diff > 0.4,
      trackLabel: track?.label ?? null,
      settings: track?.getSettings?.() ?? null,
      width: video.videoWidth,
      height: video.videoHeight,
      meanLuminance: Number(mean.toFixed(1)),
      meanFrameDiff: Number(diff.toFixed(2)),
    };
  }, selector);
}

for (const role of ["patient", "doctor"]) {
  const page = pages[role];
  const camera = await pick(page, "Camera", devicesWanted[role].camera);
  const mic = await pick(page, "Microphone", devicesWanted[role].mic);
  // If the preview failed earlier (camera busy), selecting a device restarts
  // it; otherwise retry the app's own preview once via re-selecting.
  if (!(await waitPreview(role)) && camera.picked) {
    const select = page.locator("label", { hasText: "Camera" }).locator("select");
    const value = await select.inputValue();
    const other = (await select.locator("option").evaluateAll((os) => os.map((o) => o.value))).find((v) => v !== value);
    if (other) {
      await select.selectOption(other);
      await page.waitForTimeout(1500);
      await select.selectOption(value);
    }
    await waitPreview(role);
  }
  await page.waitForTimeout(1500);
  const check = await cameraCheck(page, ".precall-preview video");
  check.appMessage = (await page.locator("[role=alert]").allTextContents()).join(" ") || null;
  await page.screenshot({ path: join(outDir, `precall-${role}.png`) });
  report.roles[role] = { camera, mic, precallCamera: check };
  save();
  log(`${role}: camera=${camera.picked ?? "NOT FOUND"} mic=${mic.picked ?? "NOT FOUND"} real-frames=${check.ok} (luma ${check.meanLuminance}, frame diff ${check.meanFrameDiff})`);
  if (!camera.picked)
    log(`${role}: wanted camera /${devicesWanted[role].camera.source}/ not found. Available: ${camera.available.join(" | ")}`);
}
const allReal = ["patient", "doctor"].every(
  (r) => report.roles[r].camera.picked && report.roles[r].precallCamera.ok,
);
report.bothCamerasReal = allReal;
save();
if (!allReal) {
  log("NOT joining: at least one camera is missing or not delivering real changing frames. Chrome windows are left open.");
  process.exit(2);
}

// Join: patient first, then doctor.
await pages.patient.getByRole("button", { name: "Join consultation" }).click();
await pages.patient.locator(".call-status").filter({ hasText: /Waiting for the doctor|Connected/ }).waitFor({ timeout: 30000 });
await pages.doctor.getByRole("button", { name: "Join consultation" }).click();
for (const role of ["patient", "doctor"])
  await pages[role].locator(".call-status").filter({ hasText: /Connected/ }).waitFor({ timeout: 45000 });
for (const role of ["patient", "doctor"])
  await pages[role].getByRole("button", { name: "Tap to turn on sound" }).click({ timeout: 1500 }).catch(() => {});
await new Promise((r) => setTimeout(r, 4000));
for (const role of ["patient", "doctor"]) {
  report.roles[role].remoteCamera = await cameraCheck(pages[role], ".remote-frame video");
  report.roles[role].weakNetworkNotice = await pages[role].getByText("Your network connection is weak.").isVisible().catch(() => false);
  await pages[role].screenshot({ path: join(outDir, `incall-${role}.png`) });
}
// Server-side: what LiveKit actually has in the room.
const live = new RoomServiceClient(
  env.LIVEKIT_URL.replace(/^ws/, "http"),
  env.LIVEKIT_API_KEY,
  env.LIVEKIT_API_SECRET,
);
const participants = await live.listParticipants(`shebamed-appt-${appointmentId}`);
report.livekitRoom = participants.map((p) => ({
  identity: p.identity.replace(/-[a-f0-9]{24}$/, ""),
  tracks: p.tracks.map((t) => ({
    source: ["UNKNOWN", "CAMERA", "MICROPHONE", "SCREEN_SHARE", "SCREEN_SHARE_AUDIO"][t.source] ?? t.source,
    type: ["AUDIO", "VIDEO", "DATA"][t.type] ?? t.type,
    width: t.width,
    height: t.height,
    muted: t.muted,
  })),
}));
save();
log(`LiveKit room: ${JSON.stringify(report.livekitRoom)}`);
for (const role of ["patient", "doctor"])
  log(`${role} sees remote camera: real-frames=${report.roles[role].remoteCamera.ok} (${report.roles[role].remoteCamera.width}x${report.roles[role].remoteCamera.height}, diff ${report.roles[role].remoteCamera.meanFrameDiff}); weak-network notice=${report.roles[role].weakNetworkNotice}`);
log(`report: ${join(outDir, "live-report.json")} — Chrome windows stay open.`);
process.exit(0);
