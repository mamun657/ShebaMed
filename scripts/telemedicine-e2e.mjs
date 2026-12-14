// Orchestrates the REAL two-browser telemedicine E2E: isolated throwaway DB,
// local LiveKit (ws://127.0.0.1:7880), a separate `next build`/`next start`
// on :3100 (NEXT_DIST_DIR=.next-e2e so the user's dev server on :3000 is
// untouched), then the Playwright telemedicine suite. Always drops the DB
// and stops the server at the end. Run via:
//   node --env-file=.env.local --import tsx scripts/telemedicine-e2e.mjs
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const resultsDir = join(root, "test-results", "telemedicine");
mkdirSync(resultsDir, { recursive: true });

function fail(message) {
  console.error(`telemedicine-e2e: ${message}`);
  process.exit(1);
}

const testUri = process.env.TEST_MONGODB_URI;
if (!testUri) fail("TEST_MONGODB_URI is not set (load .env.local).");
const dbName = "shebamed_e2e_" + randomBytes(6).toString("hex");
// Hard guard: the e2e DB name must carry the throwaway prefix.
if (!dbName.startsWith("shebamed_e2e_")) fail(`unsafe DB name ${dbName}`);

const devEnvPath = join(root, ".tools/livekit/dev.env");
if (!existsSync(devEnvPath)) fail(".tools/livekit/dev.env not found.");
const devEnv = Object.fromEntries(
  readFileSync(devEnvPath, "utf8")
    .split("\n")
    .filter((line) => line.includes("="))
    .map((line) => {
      const i = line.indexOf("=");
      return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
    }),
);
if (!devEnv.LIVEKIT_URL || !devEnv.LIVEKIT_API_KEY || !devEnv.LIVEKIT_API_SECRET)
  fail(".tools/livekit/dev.env is missing LIVEKIT_* credentials.");

const reachable = await new Promise((resolve) => {
  const { hostname, port } = new URL(devEnv.LIVEKIT_URL.replace(/^ws/, "http"));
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
if (!reachable)
  fail(`LiveKit is not reachable at ${devEnv.LIVEKIT_URL} — start it first.`);

// Two fake-capture WAV files (patient 440 Hz, doctor 880 Hz).
function writeSineWav(path, hz, seconds = 8, sampleRate = 44100) {
  const count = Math.floor(sampleRate * seconds);
  const buffer = new ArrayBuffer(44 + count * 2);
  const view = new DataView(buffer);
  const write = (offset, text) => {
    for (let i = 0; i < text.length; i += 1)
      view.setUint8(offset + i, text.charCodeAt(i));
  };
  write(0, "RIFF");
  view.setUint32(4, 36 + count * 2, true);
  write(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, count * 2, true);
  for (let i = 0; i < count; i += 1)
    view.setInt16(
      44 + i * 2,
      Math.sin((2 * Math.PI * hz * i) / sampleRate) * 14000,
      true,
    );
  writeFileSync(path, Buffer.from(buffer));
}
const patientWav = join(resultsDir, "patient-440hz.wav");
const doctorWav = join(resultsDir, "doctor-880hz.wav");
writeSineWav(patientWav, 440);
writeSineWav(doctorWav, 880);

// Point this process at the throwaway DB BEFORE touching lib/* (db() is lazy).
process.env.MONGODB_URI = testUri;
process.env.MONGODB_DB_NAME = dbName;
process.env.AUTH_SECRET = randomBytes(32).toString("hex");
process.env.TELEMEDICINE_ENABLED = "true";
process.env.LIVEKIT_URL = devEnv.LIVEKIT_URL;
process.env.LIVEKIT_API_KEY = devEnv.LIVEKIT_API_KEY;
process.env.LIVEKIT_API_SECRET = devEnv.LIVEKIT_API_SECRET;

const { db, setup, connection } = await import("../lib/db.ts");
const { register } = await import("../lib/auth.ts");
const { decideBmdcVerification, reviewDoctor } =
  await import("../lib/doctor-verification.ts");
const { saveAvailability, telemedicineConsentVersion, telemedicineConsentHash } =
  await import("../lib/telemedicine.ts");
const { ObjectId } = await import("mongodb");

const password = "SyntheticStrongPass!";
const base = {
  password,
  confirmPassword: password,
  consent: true,
};
await setup();
const adminId = String(new ObjectId());
const d = await db();

const phoneBase = Math.floor(1e5 + Math.random() * 8e5);
const phone = (i) =>
  "013" + String(phoneBase).padStart(6, "0") + String(10 + i);
const phoneA = phone(0), phoneB = phone(1), phoneV = phone(2), phoneU = phone(3);
const patientA = await register({
  ...base,
  name: "E2E Patient A",
  phone: phoneA,
  role: "PATIENT",
});
const patientB = await register({
  ...base,
  name: "E2E Patient B",
  phone: phoneB,
  role: "PATIENT",
});
const doctorV = await register({
  ...base,
  name: "E2E Doctor Verified",
  phone: phoneV,
  role: "DOCTOR",
  registrationNumber: "BMDC-E2E-V",
  specialization: "Synthetic medicine",
  workplace: "Synthetic hospital",
  credentialDetails: "Synthetic credentials for testing only",
});
const doctorU = await register({
  ...base,
  name: "E2E Doctor Unverified",
  phone: phoneU,
  role: "DOCTOR",
  registrationNumber: "BMDC-E2E-U",
  specialization: "Synthetic medicine",
  workplace: "Synthetic hospital",
  credentialDetails: "Synthetic credentials for testing only",
});
await decideBmdcVerification(d, adminId, {
  id: doctorV.id,
  decision: "VERIFY",
  method: "MANUAL_BMDC_ONLINE_REGISTER",
  reference: "E2E BMDC online register check",
  attestation: true,
});
await reviewDoctor(d, adminId, { id: doctorV.id, decision: "APPROVED" });
await saveAvailability(d, doctorV.id, {
  weekly: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    weekday,
    start: "06:00",
    end: "23:00",
  })),
  slotMinutes: 20,
  feeBdt: 500,
});

// A CONFIRMED appointment inside the join window right now (booking itself
// requires a 15-min lead, so it is inserted directly).
const now = new Date();
const startAt = new Date(now.getTime() + 2 * 60000);
const endAt = new Date(now.getTime() + 42 * 60000);
const [patientDoc, doctorDoc, doctorProfile] =
  await Promise.all([
    d.collection("users").findOne({ _id: new ObjectId(patientA.id) }),
    d.collection("users").findOne({ _id: new ObjectId(doctorV.id) }),
    d.collection("doctor_profiles").findOne({ userId: doctorV.id }),
  ]);
const appointmentId = new ObjectId();
const consentId = new ObjectId();
const startIso = startAt.toISOString();
await d.collection("appointments").insertOne({
  _id: appointmentId,
  patientId: patientA.id,
  doctorId: doctorV.id,
  startAt,
  endAt,
  status: "CONFIRMED",
  reason: "E2E consultation reason",
  mode: "VIDEO",
  feeBdt: 500,
  doctorSnapshot: {
    name: doctorDoc.name,
    specialization: doctorProfile?.specialization ?? null,
    workplace: doctorProfile?.workplace ?? null,
    bmdcRegistrationNumber:
      doctorProfile?.bmdcVerification?.registrationNumber ?? null,
  },
  patientSnapshot: { name: patientDoc.name, age: null },
  consentId: String(consentId),
  idempotencyKey: randomUUID(),
  activeDoctorSlot: `${doctorV.id}|${startIso}`,
  activePatientSlot: `${patientA.id}|${startIso}`,
  history: [
    { from: null, to: "REQUESTED", at: now, by: patientA.id },
    { from: "REQUESTED", to: "CONFIRMED", at: now, by: doctorV.id },
  ],
  createdAt: now,
  updatedAt: now,
});
await d.collection("telemedicine_consents").insertOne({
  _id: consentId,
  patientId: patientA.id,
  appointmentId: String(appointmentId),
  version: telemedicineConsentVersion,
  textHash: telemedicineConsentHash,
  acceptedAt: now,
});

const seed = {
  appointmentId: String(appointmentId),
  password,
  patientA: { id: patientA.id, phone: phoneA },
  patientB: { id: patientB.id, phone: phoneB },
  doctorV: { id: doctorV.id, phone: phoneV },
  doctorU: { id: doctorU.id, phone: phoneU },
  patientWav,
  doctorWav,
};
writeFileSync(join(resultsDir, "seed.json"), JSON.stringify(seed, null, 2));
console.log(`seeded ${dbName}: appointment ${seed.appointmentId}`);

const serverEnv = {
  ...process.env,
  MONGODB_URI: testUri,
  MONGODB_DB_NAME: dbName,
  NEXT_DIST_DIR: ".next-e2e",
  NEXT_PUBLIC_E2E: "1",
  NEXT_PUBLIC_APP_URL: "http://localhost:3100",
  NEXT_TELEMETRY_DISABLED: "1",
};
const nextBin = join(root, "node_modules", "next", "dist", "bin", "next");
function run(cmd, args, extra = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: root,
      env: serverEnv,
      stdio: ["ignore", "pipe", "pipe"],
      ...extra,
    });
    child.stdout.on("data", (chunk) => process.stdout.write(chunk));
    child.stderr.on("data", (chunk) => process.stderr.write(chunk));
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}`)),
    );
    child.on("error", reject);
  });
}

let server = null;
async function cleanup(code) {
  if (server && !server.killed) server.kill("SIGTERM");
  try {
    await (await db()).dropDatabase();
    console.log(`dropped ${dbName}`);
  } catch (error) {
    console.error(`drop failed: ${error}`);
  }
  try {
    await connection().close();
  } catch {}
  process.exit(code);
}
process.on("SIGINT", () => void cleanup(130));
process.on("SIGTERM", () => void cleanup(143));

// E2E_REUSE_BUILD=1 skips the (memory-heavy) rebuild when .next-e2e exists —
// only use it when no app code changed since the last build.
if (process.env.E2E_REUSE_BUILD === "1" && existsSync(join(root, ".next-e2e", "BUILD_ID"))) {
  console.log("reusing existing .next-e2e build (E2E_REUSE_BUILD=1)");
} else {
  console.log("building (.next-e2e)…");
  await run(process.execPath, [nextBin, "build"]);
}

server = spawn(process.execPath, [nextBin, "start", "-p", "3100"], {
  cwd: root,
  env: serverEnv,
  stdio: ["ignore", "pipe", "pipe"],
});
server.stdout.on("data", (chunk) => process.stdout.write(chunk));
server.stderr.on("data", (chunk) => process.stderr.write(chunk));

const deadline = Date.now() + 60000;
for (;;) {
  try {
    const response = await fetch("http://localhost:3100/login");
    if (response.ok) break;
  } catch {}
  if (Date.now() > deadline) fail("server on :3100 did not come up.");
  await new Promise((r) => setTimeout(r, 1000));
}
console.log("server up on :3100 — running Playwright…");

const pwBin = join(root, "node_modules", "@playwright", "test", "cli.js");
const pw = spawn(
  process.execPath,
  [pwBin, "test", "--config=playwright.telemedicine.config.ts", ...process.argv.slice(2)],
  {
    cwd: root,
    env: {
      ...process.env,
      MONGODB_URI: testUri,
      MONGODB_DB_NAME: dbName,
      LIVEKIT_URL: devEnv.LIVEKIT_URL,
      LIVEKIT_API_KEY: devEnv.LIVEKIT_API_KEY,
      LIVEKIT_API_SECRET: devEnv.LIVEKIT_API_SECRET,
    },
    stdio: "inherit",
  },
);
const pwCode = await new Promise((resolve) => pw.on("exit", resolve));
await cleanup(pwCode ?? 1);
