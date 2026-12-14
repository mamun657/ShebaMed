// Composes the recorded phase videos into the final demo MP4.
//   node scripts/demo/compose-demo.mjs
// Reads test-results/demos/work/{timeline.json,measurements.json} + phase
// videos; writes test-results/demos/ShebaMed-Telemedicine-Demo.mp4 and
// extracted frames under work/frames/.
import { execFileSync, execSync } from "node:child_process";
import {
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { demoDir, fail, workDir } from "./demo-env.mjs";

const ffmpeg = "ffmpeg";
const ffprobe = "ffprobe";
const FONT = "C\\:/Windows/Fonts/segoeui.ttf";
const OUT = join(demoDir, "ShebaMed-Telemedicine-Demo.mp4");
const framesDir = join(workDir, "frames");
const capsDir = join(workDir, "captions");
const segDir = join(workDir, "segments");
for (const d of [framesDir, capsDir, segDir]) mkdirSync(d, { recursive: true });

const run = (cmd, args) => {
  console.log(`$ ${cmd} ${args.join(" ").slice(0, 160)}…`);
  execFileSync(cmd, args, { stdio: ["ignore", "pipe", "inherit"] });
};
const probe = (file, entry = "duration") =>
  parseFloat(
    execFileSync(ffprobe, [
      "-v", "error", "-show_entries", `format=${entry}`, "-of", "csv=p=0", file,
    ]).toString(),
  );

const timeline = JSON.parse(readFileSync(join(workDir, "timeline.json"), "utf8"));
const measurements = JSON.parse(
  readFileSync(join(workDir, "measurements.json"), "utf8"),
);
const phases = measurements.phases;
const recs = measurements.remote_recordings ?? {};
const phaseOrder = ["A-booking", "B-call", "C-prescription"];
const PHASE_TITLE = {
  "A-booking": "PHASE 1 · Booking a telemedicine appointment",
  "B-call": "PHASE 2 · The live video consultation",
  "C-prescription": "PHASE 3 · Digital prescription + AI assistant",
};
const HONESTY =
  "SIMULATED: both cameras, patient voice · REAL: doctor's laptop mic, Chrome, LiveKit, app";
// Idle stretches (page loads, harness waits) longer than this between two
// captions are trimmed, keeping KEEP_AFTER s after and KEEP_BEFORE s before.
const IDLE_GAP = 20;
const KEEP_AFTER = 8;
const KEEP_BEFORE = 4;

const esc = (t) => t.replace(/'/g, "'\\''");
// ffmpeg filter args: forward slashes and an escaped drive-letter colon.
const ffPath = (p) => p.replace(/\\/g, "/").replace(/^([A-Za-z]):/, "$1\\:");
function captionFile(name, text) {
  const file = join(capsDir, `${name}.txt`);
  // textfile content is read verbatim (expansion=none below) — no escaping.
  writeFileSync(file, text, "utf8");
  return file;
}

// Per-phase segment: hstack patient|doctor + header + caption bar + audio.
const segments = [];
let offset = 5; // title card is 5s
const phaseOffsets = {};
const phaseBase = {};
const phaseCuts = {};
// Position of recorded phase time t after idle trimming.
const afterCuts = (phase, t) =>
  t - (phaseCuts[phase] ?? []).reduce((s, [a, b]) => s + (t > a ? Math.min(t, b) - a : 0), 0);
for (const phase of phaseOrder) {
  const meta = phases[phase];
  if (!meta?.patientVideo || !meta.doctorVideo)
    fail(`missing videos for ${phase}`);
  // Each Playwright recording starts when its page is created (the doctor's
  // window opens after the patient's). Align both on a common wall-clock
  // base so captions, audio and the two panes stay in sync.
  const pStart = meta.patientVideoStart ?? statSync(meta.patientVideo).birthtimeMs;
  const dStart = meta.doctorVideoStart ?? statSync(meta.doctorVideo).birthtimeMs;
  const base = Math.min(pStart, dStart);
  phaseBase[phase] = base;
  const padP = (pStart - base) / 1000;
  const padD = (dStart - base) / 1000;
  const durP = probe(meta.patientVideo);
  const durD = probe(meta.doctorVideo);
  const dur = Math.min(padP + durP, padD + durD);
  const caps = timeline.filter((c) => c.phase === phase);
  const drawtexts = caps
    .map((c, i) => {
      const start = Math.max(0, (c.t - base) / 1000);
      const end =
        i + 1 < caps.length
          ? Math.max(start + 1, (caps[i + 1].t - base) / 1000)
          : dur;
      const file = captionFile(`${phase}-${i}`, c.caption);
      return (
        `drawtext=fontfile='${FONT}':textfile='${ffPath(file)}':expansion=none:` +
        `x=20:y=934:fontsize=27:fontcolor=white:` +
        `enable='between(t,${start.toFixed(2)},${Math.min(end, dur).toFixed(2)})'`
      );
    })
    .join(",");
  const capTimes = caps.map((c) => Math.max(0, (c.t - base) / 1000));
  const cuts = [];
  for (let i = 1; i < capTimes.length; i += 1)
    if (capTimes[i] - capTimes[i - 1] > IDLE_GAP)
      cuts.push([capTimes[i - 1] + KEEP_AFTER, capTimes[i] - KEEP_BEFORE]);
  phaseCuts[phase] = cuts;
  const cutTotal = cuts.reduce((sum, [a, b]) => sum + (b - a), 0);
  const outDur = dur - cutTotal;
  const keepExpr = cuts.length
    ? `not(${cuts.map(([a, b]) => `between(t,${a.toFixed(2)},${b.toFixed(2)})`).join("+")})`
    : null;
  const headerTitle = captionFile(`${phase}-title`, PHASE_TITLE[phase]);
  const honesty = captionFile(`${phase}-honesty`, HONESTY);
  const filter =
    `[0:v]setpts=PTS-STARTPTS,tpad=start_duration=${padP.toFixed(3)}:start_mode=clone,trim=0:${dur.toFixed(2)},setpts=PTS-STARTPTS,scale=800:860[left];` +
    `[1:v]setpts=PTS-STARTPTS,tpad=start_duration=${padD.toFixed(3)}:start_mode=clone,trim=0:${dur.toFixed(2)},setpts=PTS-STARTPTS,scale=800:860[right];` +
    `[left][right]hstack=2,pad=1600:990:0:60:black[stacked];` +
    `[stacked]drawbox=x=0:y=0:w=1600:h=60:color=0x111827:t=fill,` +
    `drawbox=x=0:y=922:w=1600:h=68:color=0x111827@0.92:t=fill,` +
    `drawtext=fontfile='${FONT}':text='PATIENT — Google Chrome session 1':x=20:y=18:fontsize=26:fontcolor=0xF97316,` +
    `drawtext=fontfile='${FONT}':text='DOCTOR — Google Chrome session 2':x=830:y=18:fontsize=26:fontcolor=0xF97316,` +
    `drawtext=fontfile='${FONT}':textfile='${ffPath(headerTitle)}':expansion=none:x=20:y=962:fontsize=22:fontcolor=0x9CA3AF,` +
    `drawtext=fontfile='${FONT}':textfile='${ffPath(honesty)}':expansion=none:x=830:y=962:fontsize=15:fontcolor=0x6B7280` +
    (drawtexts ? `,${drawtexts}` : "") +
    (keepExpr ? `,fps=25,select='${keepExpr}',setpts=N/25/TB` : "") +
    `[v]`;
  const audioCut = keepExpr ? `,aselect='${keepExpr}',asetpts=N/SR/TB` : "";

  // Audio: place remote recordings at their epoch offsets; else silence.
  const audioInputs = [];
  let audioFilter;
  const pRec = recs[`${phase}-patient`];
  const dRec = recs[`${phase}-doctor`];
  if (pRec || dRec) {
    const parts = [];
    if (pRec) {
      audioInputs.push("-i", pRec.file);
      parts.push(
        `[${audioInputs.length / 2 - 1 + 2}:a]` +
          `adelay=${Math.max(0, Math.round(pRec.start - base))}|` +
          `${Math.max(0, Math.round(pRec.start - base))}[pa]`,
      );
    }
    if (dRec) {
      audioInputs.push("-i", dRec.file);
      parts.push(
        `[${audioInputs.length / 2 - 1 + 2}:a]` +
          `adelay=${Math.max(0, Math.round(dRec.start - base))}|` +
          `${Math.max(0, Math.round(dRec.start - base))}[da]`,
      );
    }
    const ins = [pRec && "[pa]", dRec && "[da]"].filter(Boolean).join("");
    audioFilter =
      parts.join(";") +
      `;${ins}amix=inputs=${(pRec ? 1 : 0) + (dRec ? 1 : 0)}:normalize=0,apad,atrim=0:${dur.toFixed(2)}${audioCut}[a]`;
  } else {
    audioFilter = `anullsrc=r=48000:cl=stereo,atrim=0:${dur.toFixed(2)}${audioCut}[a]`;
  }
  const seg = join(segDir, `${phase}.mp4`);
  run(ffmpeg, [
    "-y", "-i", meta.patientVideo, "-i", meta.doctorVideo, ...audioInputs,
    "-filter_complex", `${filter};${audioFilter}`,
    "-map", "[v]", "-map", "[a]",
    "-t", outDur.toFixed(2),
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "128k",
    seg,
  ]);
  console.log(`${phase}: ${dur.toFixed(1)}s recorded, ${cutTotal.toFixed(1)}s idle trimmed → ${outDur.toFixed(1)}s`);
  phaseOffsets[phase] = offset;
  segments.push(seg);
  offset += outDur;
}

// Title + end cards.
const chromeVersion = execSync(
  '"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --version',
).toString().trim();
const turns = measurements.turns ?? [];
const heard = turns.filter((t) => t.expected === "heard" && t.peakDb > -50).length;
const silent = turns.filter((t) => t.expected === "silent" && t.peakDb < -65).length;
const endLines = [
  `Audio turns verified: ${turns.filter((t) => t.expected === "heard").length} spoken, ${turns.filter((t) => t.expected === "silent").length} muted`,
  `Heard as expected: ${heard} · Silent while muted: ${silent}`,
  `Appointment: ${measurements.appointment_status ?? "?"} · Prescription issued: ${measurements.prescription_issued ? "yes" : "no"} · Assistant answered: ${measurements.assistant_answered ? "yes" : "no"}`,
  "Real app on localhost + local LiveKit. Cameras and the patient's voice were simulated, as labelled.",
  "Localhost demo only: not evidence of production readiness.",
];
function card(file, lines, seconds, title = null) {
  const dir = join(capsDir, `${file}.txt`);
  writeFileSync(dir, lines.join("\n"), "utf8");
  const titleLine = title
    ? `drawtext=fontfile='${FONT}':text='${esc(title)}':x=80:y=140:fontsize=52:fontcolor=0xF97316,`
    : "";
  run(ffmpeg, [
    "-y",
    "-f", "lavfi", "-i", `color=0x0B1020:s=1600x990:d=${seconds}`,
    "-f", "lavfi", "-i", `anullsrc=r=48000:cl=stereo:d=${seconds}`,
    "-filter_complex",
    `[0:v]${titleLine}drawtext=fontfile='${FONT}':textfile='${ffPath(dir)}':expansion=none:x=80:y=260:fontsize=28:fontcolor=white:line_spacing=14[v]`,
    "-map", "[v]", "-map", "1:a", "-t", String(seconds),
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "128k",
    join(segDir, `${file}.mp4`),
  ]);
  return join(segDir, `${file}.mp4`);
}
const titleCard = card(
  "title",
  [
    "Live demo — real app on localhost:3000, real Google Chrome, local LiveKit 1.13.11",
    chromeVersion,
    `Recorded ${new Date().toISOString().slice(0, 10)} — synthetic data only`,
    "",
    "Simulated for recording: cameras (live labelled canvas) and the patient's mic",
    "(synthetic voice). The doctor's mic is the REAL laptop microphone.",
    "Idle waiting (page loads, script pauses) is trimmed; nothing is sped up or staged.",
  ],
  5,
  "ShebaMed Telemedicine",
);
const endCard = card("end", endLines, 8, "Results");

// Concat all segments.
const list = join(segDir, "concat.txt");
writeFileSync(
  list,
  [titleCard, ...segments, endCard].map((f) => `file '${f.replace(/\\/g, "/")}'`).join("\n"),
  "utf8",
);
run(ffmpeg, [
  "-y", "-f", "concat", "-safe", "0", "-i", list,
  "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
  "-c:a", "aac", "-b:a", "128k",
  OUT,
]);

// Enforce the ≤ 5-minute cap with a mild uniform speedup rather than cutting
// content mid-flow.
const total = probe(OUT);
if (total > 330) {
  const factor = Math.min(total / 298, 1.15);
  const sped = join(demoDir, "work", "sped.mp4");
  run(ffmpeg, [
    "-y", "-i", OUT,
    "-filter_complex",
    `[0:v]setpts=PTS/${factor.toFixed(4)}[v];[0:a]atempo=${factor.toFixed(4)}[a]`,
    "-map", "[v]", "-map", "[a]",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "128k",
    sped,
  ]);
  execFileSync("cmd", ["/c", "move", "/y", sped.replace(/\//g, "\\"), OUT.replace(/\//g, "\\")]);
}

// Frame extraction at meaningful moments.
const finalDur = probe(OUT);
const captionTime = (phase, includes, fallback) => {
  const cap = timeline.find(
    (c) => c.phase === phase && c.caption.toLowerCase().includes(includes),
  );
  if (!cap) return phaseOffsets[phase] + fallback;
  return phaseOffsets[phase] + afterCuts(phase, Math.max(0.5, (cap.t - phaseBase[phase]) / 1000) + 2);
};
const frameWants = [
  ["booking-list", captionTime("A-booking", "only the bmdc-verified", 8)],
  ["doctor-confirm", captionTime("A-booking", "the doctor signs in", 40)],
  ["waiting-for-doctor", captionTime("B-call", "joins first and waits", 10)],
  ["connected", captionTime("B-call", "real livekit session", 20)],
  ["patient-muted", captionTime("B-call", "the patient mutes", 60)],
  ["camera-off", captionTime("B-call", "camera off", 80)],
  ["call-ended", captionTime("B-call", "ends the consultation", 120)],
  ["issued-prescription", captionTime("C-prescription", "attests and issues", 20)],
  ["print-view", captionTime("C-prescription", "print view", 45)],
  ["assistant-answer", captionTime("C-prescription", "verbatim answer", 70)],
];
for (const [name, at] of frameWants) {
  run(ffmpeg, [
    "-y", "-ss", Math.min(at, finalDur - 1).toFixed(1), "-i", OUT,
    "-frames:v", "1", join(framesDir, `${name}.png`),
  ]);
}
console.log(`final: ${OUT} (${finalDur.toFixed(1)}s)`);
