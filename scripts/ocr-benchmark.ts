/**
 * End-to-end OCR + extraction benchmark on SYNTHETIC documents with known
 * ground truth. Runs the real pipeline (storeDocument -> processNext) against
 * a throwaway database on TEST_MONGODB_URI, records accuracy and the Groq
 * usage written to ai_usage_metrics, then drops the database.
 *
 *   node --env-file=.env.local --import tsx scripts/ocr-benchmark.ts <label> [--no-ai] [--only=a,b]
 *
 * Results: scripts/ocr-bench-results/<label>.json
 */
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createCanvas, type Canvas, type SKRSContext2D } from "@napi-rs/canvas";

const args = process.argv.slice(2);
const label = args.find((arg) => !arg.startsWith("--")) ?? "run";
const noAi = args.includes("--no-ai");
const only = args.find((arg) => arg.startsWith("--only="))?.slice(7).split(",");
if (!process.env.TEST_MONGODB_URI) throw new Error("TEST_MONGODB_URI is required");
process.env.MONGODB_URI = process.env.TEST_MONGODB_URI;
process.env.MONGODB_DB_NAME = "shebamed_bench_" + randomBytes(5).toString("hex");
if (noAi) delete process.env.GROQ_API_KEY;

const { db, setup, connection } = await import("../lib/db");
const { storeDocument, processNext, retryDocument, processingVersion } = await import("../lib/processing");
const { ObjectId } = await import("mongodb");

/** USD per million tokens. Groq list price for openai/gpt-oss-20b (checked 2026-12). */
const pricing: Record<string, { input: number; output: number }> = {
  "openai/gpt-oss-20b": { input: 0.075, output: 0.3 },
  "openai/gpt-oss-120b": { input: 0.15, output: 0.6 },
  "llama-3.3-70b-versatile": { input: 0.59, output: 0.79 },
  "llama-3.1-8b-instant": { input: 0.05, output: 0.08 },
};

type TruthMedicine = { name: string; strength: string; frequency: string[]; duration: string[] };
type Truth = {
  medicines: TruthMedicine[];
  diagnosis?: string;
  reportDate?: string;
  prescriber?: string;
  observations?: { test: string; result: string }[];
};

// ---------------------------------------------------------------- documents
const clinic = "Green Life Medical Centre (Synthetic)";
const doctor = "Dr. Farhana Rahman";
const meds: (TruthMedicine & { line: string; bangla: string })[] = [
  { name: "Napa", strength: "500 mg", frequency: ["1+1+1"], duration: ["5 days"],
    line: "1. Tab. Napa 500 mg      1+1+1   (after meal)   5 days",
    bangla: "1. Tab. Napa 500 mg   ১+১+১   খাবারের পরে   ৫ দিন" },
  { name: "Seclo", strength: "20 mg", frequency: ["1+0+1"], duration: ["14 days"],
    line: "2. Cap. Seclo 20 mg      1+0+1   (before meal)   14 days",
    bangla: "2. Cap. Seclo 20 mg   ১+০+১   খাবারের আগে   ১৪ দিন" },
  { name: "Fexo", strength: "120 mg", frequency: ["0+0+1"], duration: ["7 days"],
    line: "3. Tab. Fexo 120 mg      0+0+1   7 days",
    bangla: "3. Tab. Fexo 120 mg   ০+০+১   ৭ দিন" },
];
const truthMeds = meds.map(({ name, strength, frequency, duration }) => ({ name, strength, frequency, duration }));
const prescriptionTruth: Truth = {
  medicines: truthMeds, diagnosis: "Acute Pharyngitis", reportDate: "2026-11-03", prescriber: "Farhana Rahman",
};

function page(width = 1240, height = 1754) {
  const canvas = createCanvas(width, height);
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, width, height);
  context.fillStyle = "#111";
  return { canvas, context };
}

function header(context: SKRSContext2D, font = "Arial") {
  context.font = `bold 46px ${font}`;
  context.fillText(clinic, 80, 110);
  context.font = `32px ${font}`;
  context.fillText(`${doctor}, MBBS, FCPS (Medicine)`, 80, 170);
  context.fillText("BMDC Reg. No: A-00000 (synthetic)", 80, 215);
  context.fillText("Date: 03 Nov 2026", 820, 170);
  context.fillText("Patient: Synthetic Test Patient    Age: 34    Sex: F", 80, 300);
  context.fillText("Diagnosis: Acute Pharyngitis", 80, 360);
}

function printedPrescription(font = "Arial") {
  const { canvas, context } = page();
  header(context, font);
  context.font = `bold 56px ${font}`;
  context.fillText("Rx", 80, 470);
  context.font = `34px ${font}`;
  meds.forEach((medicine, index) => context.fillText(medicine.line, 100, 560 + index * 80));
  context.fillText("Advice: Drink plenty of warm water. Review after 7 days.", 80, 880);
  context.font = `24px ${font}`;
  context.fillText("Synthetic document generated for software testing only.", 80, 1680);
  return canvas;
}

function banglaPrescription() {
  const { canvas, context } = page();
  header(context, "Nirmala UI");
  context.font = "34px Nirmala UI";
  context.fillText("রোগ নির্ণয়: গলা ব্যথা ও জ্বর", 80, 420);
  context.font = "bold 56px Nirmala UI";
  context.fillText("Rx", 80, 500);
  context.font = "34px Nirmala UI";
  meds.forEach((medicine, index) => context.fillText(medicine.bangla, 100, 590 + index * 80));
  context.fillText("পরামর্শ: প্রচুর পানি পান করবেন। ৭ দিন পর দেখা করবেন।", 80, 880);
  return canvas;
}

function handwrittenPrescription() {
  const { canvas, context } = page();
  header(context);
  context.font = "bold 60px Ink Free";
  context.fillText("Rx", 80, 470);
  context.font = "44px Ink Free";
  const lines = [
    "Tab Napa 500 mg   1+1+1  x 5 days",
    "Cap Seclo 20 mg   1+0+1  x 14 days",
    "Tab Fexo 120 mg   0+0+1  x 7 days",
  ];
  lines.forEach((line, index) => {
    context.save();
    context.translate(110, 570 + index * 100);
    context.rotate((index % 2 ? -1 : 1) * 0.012);
    context.fillText(line, 0, 0);
    context.restore();
  });
  return canvas;
}

function tablePrescription() {
  const { canvas, context } = page();
  header(context);
  const columns = [80, 470, 680, 850, 1030];
  const titles = ["Medicine", "Strength", "Dose", "Duration", ""];
  const rows = [
    ["Tab. Napa", "500 mg", "1+1+1", "5 days"],
    ["Cap. Seclo", "20 mg", "1+0+1", "14 days"],
    ["Tab. Fexo", "120 mg", "0+0+1", "7 days"],
    ["Tab. Monas", "10 mg", "0+0+1", "30 days"],
  ];
  context.font = "bold 32px Arial";
  titles.forEach((title, index) => context.fillText(title, columns[index] + 10, 470));
  context.font = "32px Arial";
  rows.forEach((row, r) => row.forEach((cell, c) => context.fillText(cell, columns[c] + 10, 550 + r * 70)));
  context.strokeStyle = "#555";
  context.lineWidth = 2;
  for (let r = 0; r <= rows.length + 1; r++) {
    context.beginPath();
    context.moveTo(80, 425 + r * 70 + (r ? 10 : 0));
    context.lineTo(1160, 425 + r * 70 + (r ? 10 : 0));
    context.stroke();
  }
  for (const x of [...columns.slice(0, 4), 1160]) {
    context.beginPath();
    context.moveTo(x, 425);
    context.lineTo(x, 425 + (rows.length + 1) * 70 + 10);
    context.stroke();
  }
  return canvas;
}

function labReport() {
  const { canvas, context } = page();
  context.font = "bold 46px Arial";
  context.fillText("Synthetic Diagnostic Laboratory", 80, 110);
  context.font = "32px Arial";
  context.fillText("Complete Blood Count (CBC)      Report date: 2026-10-20", 80, 180);
  context.fillText("Patient: Synthetic Test Patient", 80, 240);
  const rows = [
    ["Hemoglobin", "13.2", "g/dL", "12.0 - 15.5"],
    ["WBC Count", "7.8", "x10^9/L", "4.0 - 11.0"],
    ["Platelet Count", "250", "x10^9/L", "150 - 450"],
    ["ESR", "18", "mm/hr", "0 - 20"],
  ];
  context.font = "bold 32px Arial";
  ["Test", "Result", "Unit", "Reference range"].forEach((title, index) => context.fillText(title, 80 + index * 270, 340));
  context.font = "32px Arial";
  rows.forEach((row, r) => row.forEach((cell, c) => context.fillText(cell, 80 + c * 270, 410 + r * 64)));
  return canvas;
}

const toPng = (canvas: Canvas) => canvas.toBuffer("image/png");
const toJpeg = (canvas: Canvas, quality = 88) => canvas.toBuffer("image/jpeg", quality);

function transform(source: Canvas, options: { rotate?: number; scale?: number; blur?: number; photo?: boolean }) {
  const scale = options.scale ?? 1;
  const radians = ((options.rotate ?? 0) * Math.PI) / 180;
  const w = source.width * scale, h = source.height * scale;
  const outW = Math.round(Math.abs(w * Math.cos(radians)) + Math.abs(h * Math.sin(radians)));
  const outH = Math.round(Math.abs(h * Math.cos(radians)) + Math.abs(w * Math.sin(radians)));
  const canvas = createCanvas(outW, outH);
  const context = canvas.getContext("2d");
  context.fillStyle = options.photo ? "#8a7a66" : "#fff";
  context.fillRect(0, 0, outW, outH);
  context.translate(outW / 2, outH / 2);
  context.rotate(radians);
  if (options.blur) context.filter = `blur(${options.blur}px)`;
  context.drawImage(source, -w / 2, -h / 2, w, h);
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.filter = "none";
  if (options.photo) {
    const shadow = context.createLinearGradient(0, 0, outW, outH);
    shadow.addColorStop(0, "rgba(0,0,0,0)");
    shadow.addColorStop(1, "rgba(0,0,0,0.35)");
    context.fillStyle = shadow;
    context.fillRect(0, 0, outW, outH);
    const image = context.getImageData(0, 0, outW, outH);
    let seed = 7;
    for (let i = 0; i < image.data.length; i += 4) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const noise = (seed % 31) - 15;
      image.data[i] += noise; image.data[i + 1] += noise; image.data[i + 2] += noise;
    }
    context.putImageData(image, 0, 0);
  }
  return canvas;
}

/** JPEG whose pixels are stored sideways with EXIF Orientation=6, as phone cameras do. */
function exifRotatedJpeg(upright: Canvas) {
  const stored = transform(upright, { rotate: -90 });
  const jpeg = toJpeg(stored);
  const tiff = Buffer.from([0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]);
  const payload = Buffer.concat([Buffer.from("Exif\0\0", "binary"), tiff]);
  const segment = Buffer.concat([Buffer.from([0xff, 0xe1, (payload.length + 2) >> 8, (payload.length + 2) & 0xff]), payload]);
  return Buffer.concat([jpeg.subarray(0, 2), segment, jpeg.subarray(2)]);
}

function pdf(pages: ({ kind: "text"; lines: string[] } | { kind: "image"; jpeg: Buffer; width: number; height: number } | { kind: "blank" })[]) {
  const objects: Buffer[] = [];
  const add = (body: Buffer | string) => { objects.push(Buffer.isBuffer(body) ? body : Buffer.from(body, "latin1")); return objects.length; };
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add("PAGES");
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const kids: number[] = [];
  for (const p of pages) {
    let content = "";
    let resources = "<< /Font << /F1 3 0 R >> >>";
    if (p.kind === "text") {
      content = "BT /F1 12 Tf 14 TL 50 790 Td " + p.lines.map((line) => `(${line.replace(/[()\\]/g, "\\$&")}) Tj T*`).join(" ") + " ET";
    } else if (p.kind === "image") {
      const imageId = add(Buffer.concat([
        Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`, "latin1"),
        p.jpeg, Buffer.from("\nendstream", "latin1"),
      ]));
      resources = `<< /XObject << /Im0 ${imageId} 0 R >> >>`;
      content = "q 595 0 0 842 0 0 cm /Im0 Do Q";
    }
    const contentId = add(`<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources ${resources} /Contents ${contentId} 0 R >>`));
  }
  objects[1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map((id) => id + " 0 R").join(" ")}] /Count ${kids.length} >>`, "latin1");
  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  const offsets: number[] = [];
  let length = parts[0].length;
  objects.forEach((body, index) => {
    offsets.push(length);
    const chunk = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`, "latin1"), body, Buffer.from("\nendobj\n", "latin1")]);
    parts.push(chunk);
    length += chunk.length;
  });
  const xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets.map((offset) => String(offset).padStart(10, "0") + " 00000 n \n").join("") +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`;
  parts.push(Buffer.from(xref, "latin1"));
  return Buffer.concat(parts);
}

const repeatedHeader = [clinic, `${doctor}, MBBS, FCPS (Medicine)  |  Hotline 0000-000000 (synthetic)`];
const repeatedFooter = ["This is a synthetic document generated for software testing only. Not valid as a prescription."];
const textPdf = pdf([
  { kind: "text", lines: [...repeatedHeader, "", "Date: 03 Nov 2026", "Patient: Synthetic Test Patient  Age: 34  Sex: F",
    "Chief complaints: sore throat, fever for 3 days", "Diagnosis: Acute Pharyngitis", "", ...repeatedFooter, "Page 1 of 3"] },
  { kind: "text", lines: [...repeatedHeader, "", "Rx", ...meds.map((medicine) => medicine.line), "",
    "Advice: Drink plenty of warm water. Review after 7 days.", "", ...repeatedFooter, "Page 2 of 3"] },
  { kind: "blank" },
]);
const scannedPdf = (() => {
  const rx = transform(printedPrescription(), { scale: 0.8 });
  const blank = page(992, 1403).canvas;
  return pdf([
    { kind: "image", jpeg: toJpeg(rx, 85), width: rx.width, height: rx.height },
    { kind: "image", jpeg: toJpeg(blank, 85), width: blank.width, height: blank.height },
  ]);
})();

const printed = printedPrescription();
type Case = { name: string; file: string; bytes: Buffer; truth?: Truth; patient?: "A" | "B"; expectReject?: boolean; retry?: boolean };
const allCases: Case[] = [
  { name: "printed-clear", file: "printed-clear.png", bytes: toPng(printed), truth: prescriptionTruth },
  { name: "printed-photo-shadow", file: "photo.jpg", bytes: toJpeg(transform(printed, { scale: 0.9, photo: true, rotate: 3 })), truth: prescriptionTruth },
  { name: "printed-blurry", file: "blurry.jpg", bytes: toJpeg(transform(printed, { scale: 0.6, blur: 2.2 })), truth: prescriptionTruth },
  { name: "printed-rotated-90", file: "rotated.png", bytes: toPng(transform(printed, { rotate: 90 })), truth: prescriptionTruth },
  { name: "printed-skewed-6deg", file: "skewed.png", bytes: toPng(transform(printed, { rotate: 6 })), truth: prescriptionTruth },
  { name: "printed-low-res", file: "lowres.jpg", bytes: toJpeg(transform(printed, { scale: 0.4 }), 75), truth: prescriptionTruth },
  { name: "camera-exif-orientation-6", file: "camera.jpg", bytes: exifRotatedJpeg(printed), truth: prescriptionTruth },
  { name: "handwriting-style", file: "handwriting.png", bytes: toPng(handwrittenPrescription()), truth: prescriptionTruth },
  { name: "table-4-medicines", file: "table.png", bytes: toPng(tablePrescription()), truth: {
    ...prescriptionTruth,
    medicines: [...truthMeds, { name: "Monas", strength: "10 mg", frequency: ["0+0+1"], duration: ["30 days"] }],
  } },
  { name: "bangla-english", file: "bangla.png", bytes: toPng(banglaPrescription()), truth: {
    ...prescriptionTruth,
    medicines: meds.map((medicine, index) => ({
      ...truthMeds[index],
      frequency: [...medicine.frequency, medicine.bangla.split(/\s{3}/)[1]],
      duration: [...medicine.duration, medicine.bangla.split(/\s{3}/).at(-1)!],
    })),
  } },
  { name: "pdf-text-3-pages-blank-last", file: "multi.pdf", bytes: textPdf, truth: prescriptionTruth },
  { name: "pdf-scanned-2-pages-blank-last", file: "scanned.pdf", bytes: scannedPdf, truth: prescriptionTruth },
  { name: "lab-report-cbc", file: "cbc.png", bytes: toPng(labReport()), truth: { medicines: [], reportDate: "2026-10-20", observations: [
    { test: "Hemoglobin", result: "13.2" }, { test: "WBC", result: "7.8" }, { test: "Platelet", result: "250" }, { test: "ESR", result: "18" },
  ] } },
  { name: "same-file-other-patient", file: "printed-clear.png", bytes: toPng(printed), truth: prescriptionTruth, patient: "B" },
  { name: "reprocess-unchanged", file: "printed-clear.png", bytes: toPng(printed), truth: prescriptionTruth, retry: true },
  { name: "empty-file", file: "empty.png", bytes: Buffer.alloc(0), expectReject: true },
  { name: "random-bytes", file: "fake.jpg", bytes: randomBytes(4096), expectReject: true },
  { name: "truncated-png", file: "truncated.png", bytes: toPng(printed).subarray(0, 3000) },
];
const cases = only ? allCases.filter((entry) => only.includes(entry.name)) : allCases;

// ------------------------------------------------------------------ scoring
const compact = (value: unknown) => String(value ?? "").toLowerCase().replace(/[\s.,:;()\-–—x×]+/g, "");
type Extracted = {
  name: string; strength: string | null; dosage: string | null; frequency: string | null; duration: string | null;
  review?: string; [key: string]: unknown;
};

function score(truth: Truth, doc: Record<string, any>) {
  const extracted = (doc.extracted ?? {}) as Record<string, any>;
  const medicines: Extracted[] = extracted.prescription?.medicines ?? [];
  const matched = new Set<number>();
  const perMedicine = truth.medicines.map((expected) => {
    const index = medicines.findIndex((medicine, i) => !matched.has(i) &&
      (compact(medicine.name).includes(compact(expected.name)) || (compact(medicine.name).length >= 3 && compact(expected.name).includes(compact(medicine.name)))));
    if (index < 0) return { name: expected.name, found: false, strength: false, frequency: false, duration: false };
    matched.add(index);
    const medicine = medicines[index];
    const everything = compact([medicine.strength, medicine.dosage, medicine.frequency, medicine.duration, medicine.timing, medicine.instructions].join(" "));
    return {
      name: expected.name,
      found: true,
      strength: compact(medicine.strength) === compact(expected.strength) || compact(medicine.name).endsWith(compact(expected.strength)),
      frequency: expected.frequency.some((value) => everything.includes(compact(value))),
      duration: expected.duration.some((value) => everything.includes(compact(value))),
    };
  });
  const medicationStrings: string[] = extracted.medications ?? [];
  const duplicateMedicationStrings = truth.medicines.reduce((sum, expected) =>
    sum + Math.max(0, medicationStrings.filter((line) => compact(line).includes(compact(expected.name))).length - 1), 0);
  const observations: Record<string, any>[] = extracted.observations ?? [];
  return {
    medicinesExpected: truth.medicines.length,
    medicinesFound: perMedicine.filter((entry) => entry.found).length,
    strengthCorrect: perMedicine.filter((entry) => entry.strength).length,
    frequencyCorrect: perMedicine.filter((entry) => entry.frequency).length,
    durationCorrect: perMedicine.filter((entry) => entry.duration).length,
    extraMedicines: medicines.length - matched.size,
    extraMedicineNames: medicines.filter((_, i) => !matched.has(i)).map((medicine) => medicine.name),
    duplicateMedicationStrings,
    diagnosisCorrect: truth.diagnosis ? (extracted.diagnoses ?? []).some((value: string) => compact(value).includes(compact(truth.diagnosis))) : null,
    dateCorrect: truth.reportDate ? (doc.reportDate ?? extracted.reportDate) === truth.reportDate : null,
    prescriberCorrect: truth.prescriber ? compact(extracted.prescription?.prescriber).includes(compact(truth.prescriber)) : null,
    observationsExpected: truth.observations?.length ?? 0,
    observationsCorrect: (truth.observations ?? []).filter((expected) => observations.some((observation) =>
      compact(observation.test).includes(compact(expected.test)) && compact(observation.result) === compact(expected.result))).length,
    perMedicine,
  };
}

// --------------------------------------------------------------------- run
await setup();
const d = await db();
const patients = { A: new ObjectId().toHexString(), B: new ObjectId().toHexString() };
const results: Record<string, unknown>[] = [];
const idByName = new Map<string, string>();
try {
  for (const entry of cases) {
    const patientId = patients[entry.patient ?? "A"];
    const since = new Date();
    const started = Date.now();
    const row: Record<string, any> = { case: entry.name, bytes: entry.bytes.length };
    try {
      let id: string;
      if (entry.retry) {
        id = idByName.get("printed-clear") ?? await storeDocument(entry.bytes, entry.file, patientId, patientId);
        if (!idByName.has("printed-clear")) await processNext("bench");
        await retryDocument(id, patientId);
      } else {
        id = await storeDocument(entry.bytes, entry.file, patientId, patientId);
        if (entry.name === "printed-clear") {
          const again = await storeDocument(entry.bytes, "copy-of-" + entry.file, patientId, patientId);
          row.duplicateUploadReusedId = again === id;
          row.jobsForDocument = await d.collection("processing_jobs").countDocuments({ documentId: id });
        }
      }
      idByName.set(entry.name, id);
      const processingStarted = Date.now();
      while (await processNext("bench")) {
        const job = await d.collection("processing_jobs").findOne({ documentId: id });
        if (job && ["COMPLETED", "FAILED"].includes(job.status)) break;
      }
      row.processingMs = Date.now() - processingStarted;
      const doc = (await d.collection("medical_documents").findOne({ _id: new ObjectId(id) }))!;
      const usage = await d.collection("ai_usage_metrics").find({ createdAt: { $gte: since }, purpose: "extraction" }).toArray();
      const model = usage[0]?.model ?? process.env.GROQ_TEXT_MODEL ?? "unknown";
      const promptTokens = usage.reduce((sum, item) => sum + (item.promptTokens ?? 0), 0);
      const completionTokens = usage.reduce((sum, item) => sum + (item.completionTokens ?? 0), 0);
      const price = pricing[model];
      Object.assign(row, {
        status: doc.status,
        error: doc.error ?? null,
        extractionWarning: doc.extractionWarning ?? null,
        category: doc.category,
        verification: doc.verification,
        pages: doc.pageCount ?? null,
        methods: doc.ocrMethods ?? [],
        ocrConfidence: (doc.ocrConfidence ?? []).map((value: number | null) => value === null ? null : Math.round(value)),
        aiCalls: usage.length,
        aiCallsFailed: usage.filter((item) => !item.success).length,
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
        costUsd: price ? +((promptTokens * price.input + completionTokens * price.output) / 1e6).toFixed(6) : null,
        model,
        aiUsageOnDocument: doc.aiUsage ?? null,
        medicines: (doc.extracted?.prescription?.medicines ?? []).map((medicine: Extracted) => {
          const { sourceText: _sourceText, ...rest } = medicine;
          return rest;
        }),
        ...(entry.truth ? { score: score(entry.truth, doc) } : {}),
        reportDate: doc.reportDate ?? null,
        diagnoses: doc.extracted?.diagnoses ?? [],
        medications: doc.extracted?.medications ?? [],
        unreadable: doc.extracted?.prescription?.unreadable ?? null,
        ocrText: (doc.pageTexts ?? []).map((p: { page: number; text: string }) => `[p${p.page}] ${p.text}`).join("\n").slice(0, 2500),
      });
    } catch (error) {
      row.rejected = true;
      row.error = error instanceof Error ? error.message : String(error);
    }
    row.wallMs = Date.now() - started;
    if (entry.expectReject) row.expectedRejection = !!row.rejected;
    results.push(row);
    await mkdir(resolve(process.cwd(), "scripts/ocr-bench-results"), { recursive: true });
    await writeFile(resolve(process.cwd(), `scripts/ocr-bench-results/${label}.partial.json`), JSON.stringify(results, null, 2));
    const s = row.score;
    console.log(`${entry.name.padEnd(32)} ${String(row.status ?? (row.rejected ? "REJECTED" : "?")).padEnd(13)} ` +
      (s ? `meds ${s.medicinesFound}/${s.medicinesExpected} str ${s.strengthCorrect} freq ${s.frequencyCorrect} dur ${s.durationCorrect} extra ${s.extraMedicines} ` : "") +
      `conf ${JSON.stringify(row.ocrConfidence ?? null)} calls ${row.aiCalls ?? 0} tok ${row.promptTokens ?? 0}+${row.completionTokens ?? 0} ${row.processingMs ?? row.wallMs}ms` +
      (row.error ? ` err: ${row.error}` : ""));
  }
} finally {
  const scored = results.filter((row) => row.score) as { score: ReturnType<typeof score>; promptTokens: number; completionTokens: number; aiCalls: number; processingMs: number; costUsd: number | null }[];
  const sum = (pick: (row: (typeof scored)[number]) => number) => scored.reduce((total, row) => total + pick(row), 0);
  const summary = {
    label, processingVersion, model: process.env.GROQ_TEXT_MODEL, ai: !noAi, at: new Date().toISOString(),
    documents: scored.length,
    medicines: { expected: sum((r) => r.score.medicinesExpected), found: sum((r) => r.score.medicinesFound),
      strength: sum((r) => r.score.strengthCorrect), frequency: sum((r) => r.score.frequencyCorrect),
      duration: sum((r) => r.score.durationCorrect), extra: sum((r) => r.score.extraMedicines),
      duplicateStrings: sum((r) => r.score.duplicateMedicationStrings) },
    diagnosis: `${scored.filter((r) => r.score.diagnosisCorrect).length}/${scored.filter((r) => r.score.diagnosisCorrect !== null).length}`,
    date: `${scored.filter((r) => r.score.dateCorrect).length}/${scored.filter((r) => r.score.dateCorrect !== null).length}`,
    prescriber: `${scored.filter((r) => r.score.prescriberCorrect).length}/${scored.filter((r) => r.score.prescriberCorrect !== null).length}`,
    observations: `${sum((r) => r.score.observationsCorrect)}/${sum((r) => r.score.observationsExpected)}`,
    aiCalls: sum((r) => r.aiCalls), promptTokens: sum((r) => r.promptTokens), completionTokens: sum((r) => r.completionTokens),
    totalTokens: sum((r) => r.promptTokens + r.completionTokens),
    costUsd: +sum((r) => r.costUsd ?? 0).toFixed(6),
    meanProcessingMs: Math.round(sum((r) => r.processingMs) / Math.max(1, scored.length)),
  };
  console.log(JSON.stringify(summary, null, 2));
  const directory = resolve(process.cwd(), "scripts/ocr-bench-results");
  await mkdir(directory, { recursive: true });
  await writeFile(resolve(directory, `${label}.json`), JSON.stringify({ summary, results }, null, 2));
  await d.dropDatabase();
  await connection().close();
}
