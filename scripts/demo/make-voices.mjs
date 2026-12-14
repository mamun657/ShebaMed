// Generates the spoken-turn WAVs with Windows SAPI voices into
// test-results/demos/work/voices/. Patient = Zira, Doctor = David.
//   node scripts/demo/make-voices.mjs
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { workDir } from "./demo-env.mjs";

export const LINES = {
  patient: {
    P1: "Hello doctor. Can you hear me?",
    P2: "I have had a fever and a sore throat for two days.",
    P3: "This sentence is spoken while my microphone is muted.",
    P4: "I have unmuted my microphone now.",
    P5: "Thank you, doctor. Goodbye.",
  },
  doctor: {
    D1: "Yes, I can hear you clearly. Please tell me your symptoms.",
    D2: "I see. I will send you a digital prescription after this call.",
    D3: "My microphone is muted now.",
    D4: "My microphone is on again. Take care, goodbye.",
  },
};

const voices = { patient: "Microsoft Zira Desktop", doctor: "Microsoft David Desktop" };
const dir = join(workDir, "voices");
mkdirSync(dir, { recursive: true });

const ps = (script) =>
  execFileSync(
    "powershell",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { stdio: ["ignore", "pipe", "pipe"] },
  );

for (const [role, lines] of Object.entries(LINES)) {
  for (const [id, text] of Object.entries(lines)) {
    const path = join(dir, `${id}.wav`);
    if (existsSync(path)) continue;
    ps(
      `$v = New-Object -ComObject SAPI.SpVoice;` +
        `$v.Voice = $v.GetVoices() | Where-Object { $_.GetDescription() -like '*${voices[role]}*' } | Select-Object -First 1;` +
        `$v.Rate = -1;` +
        `$f = New-Object -ComObject SAPI.SpFileStream;` +
        `$f.Open('${path.replace(/\\/g, "/")}', 3);` +
        `$v.AudioOutputStream = $f;` +
        `null = $v.Speak('${text.replace(/'/g, "''")}');` +
        `$f.Close()`,
    );
    console.log(`${id}.wav (${voices[role]}): ${text}`);
  }
}
console.log(`voices written to ${dir}`);
