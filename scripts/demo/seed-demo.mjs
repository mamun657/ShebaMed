// Seeds the guarded demo database (shebamed_demo_telemedicine on
// TEST_MONGODB_URI) with synthetic users only. Safe to re-run: drops the
// demo DB first. Writes credentials to .tools/demo/credentials.json —
// passwords are never printed or logged.
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { demoEnv, fail, toolsDir, DEMO_DB_NAME } from "./demo-env.mjs";

const env = demoEnv();
process.env.MONGODB_URI = env.MONGODB_URI;
process.env.MONGODB_DB_NAME = env.MONGODB_DB_NAME;
process.env.TELEMEDICINE_ENABLED = env.TELEMEDICINE_ENABLED;
process.env.LIVEKIT_URL = env.LIVEKIT_URL;
process.env.LIVEKIT_API_KEY = env.LIVEKIT_API_KEY;
process.env.LIVEKIT_API_SECRET = env.LIVEKIT_API_SECRET;
process.env.NEXT_PUBLIC_APP_URL = env.NEXT_PUBLIC_APP_URL;

const { db, setup, connection } = await import("../../lib/db.ts");
const { register } = await import("../../lib/auth.ts");
const { decideBmdcVerification, reviewDoctor } = await import(
  "../../lib/doctor-verification.ts"
);
const { saveAvailability } = await import("../../lib/telemedicine.ts");
const { ObjectId } = await import("mongodb");

// Dhaka "today" helpers (slots are Asia/Dhaka local "HH:MM").
const dhakaNow = () =>
  new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Dhaka" }));
const pad = (n) => String(n).padStart(2, "0");
const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

await setup();
const d = await db();
// Guarded drop: demoEnv already verified TEST_MONGODB_URI + the name.
if (!d.databaseName.startsWith("shebamed_demo_"))
  fail(`refusing to drop ${d.databaseName}`);
await d.dropDatabase();
await setup(); // recreate indexes on the fresh demo DB

const password = "Demo!" + randomBytes(9).toString("base64url");
const base = { password, confirmPassword: password, consent: true };
const phoneBase = Math.floor(100000 + Math.random() * 899999);
const phone = (i) => `013${phoneBase}0${i}`;

const patient = await register({
  ...base,
  name: "Demo Patient (synthetic)",
  phone: phone(1),
  role: "PATIENT",
});
const doctor = await register({
  ...base,
  name: "Dr. Demo Physician (synthetic)",
  phone: phone(2),
  role: "DOCTOR",
  registrationNumber: "BMDC-DEMO-0001",
  specialization: "General medicine",
  workplace: "ShebaMed Demo Clinic",
  credentialDetails: "Synthetic credentials for demo recording only",
});
const unverified = await register({
  ...base,
  name: "Dr. Unverified Demo (synthetic)",
  phone: phone(3),
  role: "DOCTOR",
  registrationNumber: "BMDC-DEMO-0002",
  specialization: "General medicine",
  workplace: "ShebaMed Demo Clinic",
  credentialDetails: "Synthetic credentials for demo recording only",
});

const adminId = String(new ObjectId());
await decideBmdcVerification(d, adminId, {
  id: doctor.id,
  decision: "VERIFY",
  method: "MANUAL_BMDC_ONLINE_REGISTER",
  reference: "SYNTHETIC DEMO ACCOUNT – not a real BMDC check",
  attestation: true,
});
await reviewDoctor(d, adminId, { id: doctor.id, decision: "APPROVED" });

// Availability: today (Dhaka) starts ceil-to-minute(now + 18 min) so the
// first bookable slot is ~18 min out (booking needs a 15-min lead and the
// join window opens 10 min before start). Other weekdays 09:00–21:00.
const todayDhaka = dhakaNow();
const firstSlot = new Date(todayDhaka.getTime() + 18 * 60000);
firstSlot.setSeconds(0, 0);
if (firstSlot.getDate() !== todayDhaka.getDate())
  fail("now + 18 min crosses Dhaka midnight — run the demo earlier.");
const todayWeekday = new Date(
  Date.UTC(
    todayDhaka.getFullYear(),
    todayDhaka.getMonth(),
    todayDhaka.getDate(),
  ),
).getUTCDay();
const weekly = [];
for (let weekday = 0; weekday < 7; weekday += 1) {
  weekly.push(
    weekday === todayWeekday
      ? { weekday, start: hm(firstSlot), end: "23:59" }
      : { weekday, start: "09:00", end: "21:00" },
  );
}
await saveAvailability(d, doctor.id, {
  weekly,
  slotMinutes: 15,
  feeBdt: 500,
});

mkdirSync(toolsDir, { recursive: true });
const credentials = {
  note: "Synthetic demo accounts on the shebamed_demo_telemedicine DB only.",
  password,
  patient: { id: patient.id, phone: phone(1), name: "Demo Patient (synthetic)" },
  doctor: {
    id: doctor.id,
    phone: phone(2),
    name: "Dr. Demo Physician (synthetic)",
  },
  unverifiedDoctor: {
    id: unverified.id,
    phone: phone(3),
    name: "Dr. Unverified Demo (synthetic)",
  },
  firstBookableSlotDhaka: `${firstSlot.getFullYear()}-${pad(
    firstSlot.getMonth() + 1,
  )}-${pad(firstSlot.getDate())} ${hm(firstSlot)}`,
};
writeFileSync(
  join(toolsDir, "credentials.json"),
  JSON.stringify(credentials, null, 2),
);
console.log(
  `seeded ${DEMO_DB_NAME}: first bookable slot ${credentials.firstBookableSlotDhaka} Dhaka`,
);
await connection().close();
