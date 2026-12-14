// Real-microphone checks on the open live session (attached over CDP):
// two-way audio levels, mute/unmute in both directions, camera off/on.
// The user speaks continuously during the run.
import { chromium } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
const pages = {};
for (const [role, port] of [["patient", 9333], ["doctor", 9334]]) {
  const b = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  pages[role] = b.contexts()[0].pages().find((x) => x.url().includes("localhost:3000"));
}
const level = (page, ms) =>
  page.evaluate(async (ms) => {
    const el = document.querySelector(".call-live audio");
    const track = el?.srcObject?.getAudioTracks?.().find((t) => t.readyState === "live");
    if (!track) return { peakDb: null, error: "no remote audio track" };
    const ctx = new AudioContext();
    const src = ctx.createMediaStreamSource(new MediaStream([track]));
    const an = ctx.createAnalyser();
    an.fftSize = 2048;
    src.connect(an);
    const buf = new Float32Array(an.fftSize);
    let peak = 0, loudFrames = 0, frames = 0;
    const end = Date.now() + ms;
    while (Date.now() < end) {
      await new Promise((r) => setTimeout(r, 50));
      an.getFloatTimeDomainData(buf);
      let p = 0;
      for (const v of buf) p = Math.max(p, Math.abs(v));
      peak = Math.max(peak, p);
      frames += 1;
      if (20 * Math.log10(p || 1e-9) > -45) loudFrames += 1;
    }
    await ctx.close();
    return { peakDb: Number((20 * Math.log10(peak || 1e-9)).toFixed(1)), speechFraction: Number((loudFrames / frames).toFixed(2)) };
  }, ms);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = {};
const resumeDoctor = process.argv.includes("--doctor-mute-only");
if (!resumeDoctor) {
console.log("starting in 10 s — please start talking and keep talking…");
await sleep(10000);
[out.doctorHearsPatient, out.patientHearsDoctor] = await Promise.all([level(pages.doctor, 8000), level(pages.patient, 8000)]);
console.log("two-way:", JSON.stringify(out));
await pages.patient.getByRole("button", { name: "Mute microphone" }).click();
await sleep(1500);
out.doctorHearsPatientWhilePatientMuted = await level(pages.doctor, 5000);
await pages.patient.getByRole("button", { name: "Unmute microphone" }).click();
await sleep(2000);
out.doctorHearsPatientAfterUnmute = await level(pages.doctor, 5000);
console.log("patient mute:", JSON.stringify([out.doctorHearsPatientWhilePatientMuted, out.doctorHearsPatientAfterUnmute]));
}
if (!(await pages.doctor.getByRole("button", { name: "Unmute microphone" }).count())) await pages.doctor.getByRole("button", { name: "Mute microphone" }).click();
await sleep(1500);
out.patientHearsDoctorWhileDoctorMuted = await level(pages.patient, 5000);
await pages.doctor.getByRole("button", { name: "Unmute microphone" }).click();
await sleep(2000);
out.patientHearsDoctorAfterUnmute = await level(pages.patient, 5000);
console.log("doctor mute:", JSON.stringify([out.patientHearsDoctorWhileDoctorMuted, out.patientHearsDoctorAfterUnmute]));
await pages.patient.getByRole("button", { name: "Turn camera off" }).click();
out.doctorSeesCameraOffPlaceholder = await pages.doctor.getByText("Camera is off").waitFor({ timeout: 15000 }).then(() => true, () => false);
await pages.doctor.screenshot({ path: "test-results/demos/live/doctor-sees-patient-camera-off.png" });
await pages.patient.getByRole("button", { name: "Turn camera on" }).click();
out.doctorSeesCameraBack = await pages.doctor.getByText("Camera is off").waitFor({ state: "hidden", timeout: 15000 }).then(() => true, () => false);
out.weakNetworkNotice = {
  patient: await pages.patient.getByText("Your network connection is weak.").isVisible(),
  doctor: await pages.doctor.getByText("Your network connection is weak.").isVisible(),
};
out.callStatus = {
  patient: await pages.patient.locator(".call-status").textContent(),
  doctor: await pages.doctor.locator(".call-status").textContent(),
};
console.log("camera + status:", JSON.stringify({ off: out.doctorSeesCameraOffPlaceholder, back: out.doctorSeesCameraBack, weak: out.weakNetworkNotice, status: out.callStatus }));
const path = "test-results/demos/live/live-report.json";
const report = JSON.parse(readFileSync(path, "utf8"));
report.audioAndControls = { ...(report.audioAndControls ?? {}), at: new Date().toISOString(), ...out };
writeFileSync(path, JSON.stringify(report, null, 2));
process.exit(0);
