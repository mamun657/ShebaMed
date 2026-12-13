import { z } from "zod";

export const medicineReviewStates = [
  "READ_FROM_DOCUMENT",
  "NEEDS_REVIEW",
  "PATIENT_ENTERED",
] as const;

export const fieldConfidenceLevels = ["HIGH", "MEDIUM", "LOW"] as const;
export type FieldConfidence = (typeof fieldConfidenceLevels)[number];

export const medicineSchema = z.object({
  name: z.string().trim().min(1).max(120),
  strength: z.string().max(60).nullable(),
  dosage: z.string().max(120).nullable(),
  frequency: z.string().max(80).nullable(),
  duration: z.string().max(80).nullable(),
  instructions: z.string().max(300).nullable().optional(),
  timing: z
    .object({
      morning: z.string().max(20).nullable(),
      afternoon: z.string().max(20).nullable(),
      night: z.string().max(20).nullable(),
    })
    .nullable()
    .optional(),
  confidence: z
    .object({
      name: z.enum(fieldConfidenceLevels).nullable(),
      strength: z.enum(fieldConfidenceLevels).nullable(),
      dosage: z.enum(fieldConfidenceLevels).nullable(),
      frequency: z.enum(fieldConfidenceLevels).nullable(),
      duration: z.enum(fieldConfidenceLevels).nullable(),
      instructions: z.enum(fieldConfidenceLevels).nullable(),
    })
    .nullable()
    .optional(),
  sourceText: z.string().max(300),
  page: z.number().int().positive(),
  review: z.enum(medicineReviewStates),
});
export type Medicine = z.infer<typeof medicineSchema>;

export const prescriptionSchema = z.object({
  prescriber: z.string().max(160).nullable(),
  advice: z.string().max(500).nullable().optional(),
  medicines: z.array(medicineSchema).max(60),
  unreadable: z.number().int().min(0).max(200),
});
export type Prescription = z.infer<typeof prescriptionSchema>;

export const reliableOcrConfidence = 75;

export type OcrLine = {
  text: string;
  confidence: number;
  words: { text: string; confidence: number }[];
};

type SourcePage = {
  page: number;
  text: string;
  method: string;
  confidence: number | null;
  lines?: OcrLine[];
};

const compact = (value: string) =>
  value.toLowerCase().replace(/[\s\u200b-\u200d]+/g, "");

const text = (value: unknown, max: number) =>
  typeof value === "string" && value.trim() && !/\[illegible\]/i.test(value)
    ? value.trim().slice(0, max)
    : null;

export function hasReliableText(page: Pick<SourcePage, "method" | "confidence">) {
  return (
    page.method === "SELECTABLE_TEXT" ||
    (page.method !== "HANDWRITING_AI" &&
      page.confidence !== null && page.confidence >= reliableOcrConfidence)
  );
}

const asciiDigits = (value: string) =>
  value.replace(/[০-৯]/g, (digit) => String(digit.charCodeAt(0) - 0x09e6));

const timingPattern =
  /^\s*([0-9০-৯½]+)\s*\+\s*([0-9০-৯½]+)\s*\+\s*([0-9০-৯½]+)\s*$/;

/** Parses a "1+0+1" style schedule into morning/afternoon/night doses. */
export function parseTiming(value: string | null | undefined) {
  const match = value ? timingPattern.exec(value) : null;
  if (!match) return null;
  return {
    morning: asciiDigits(match[1]),
    afternoon: asciiDigits(match[2]),
    night: asciiDigits(match[3]),
  };
}

const plausibleSchedule =
  /^\s*[0-9০-৯½]+\s*(\+\s*[0-9০-৯½]+\s*){2,3}$/;
const strengthPattern =
  /(?:^|[\s(])\d+(?:\.\d+)?\s*(?:mg|mcg|µg|μg|g|ml|iu|%|units?)\b/i;

/** Downgrades implausible readings; never "corrects" the value itself. */
function plausibilityDowngrade(value: string, field: string) {
  if (field === "strength") return !strengthPattern.test(value);
  if (value.includes("+") && !plausibleSchedule.test(value)) return true;
  if (/^\s*\d{4,6}\s*$/.test(asciiDigits(value))) return true;
  return false;
}

/**
 * How trustworthy one grounded field is: selectable text is always HIGH,
 * handwriting AI always LOW, OCR is the worst word confidence of the value's
 * tokens on the medicine's own lines (page confidence when words are absent).
 */
export function fieldConfidence(
  value: string | null,
  page: Pick<SourcePage, "method" | "confidence" | "lines">,
  ownLineIndexes?: number[] | null,
  field = "",
): FieldConfidence | null {
  if (value === null) return null;
  if (plausibilityDowngrade(value, field)) return "LOW";
  if (page.method === "SELECTABLE_TEXT") return "HIGH";
  if (page.method === "HANDWRITING_AI") return "LOW";
  let confidence = page.confidence;
  if (page.lines && ownLineIndexes?.length) {
    const tokens = asciiDigits(value)
      .split(/\s+/)
      .map(compact)
      .filter(Boolean);
    const matches = (word: string) => {
      const compactWord = compact(asciiDigits(word));
      return (
        !!compactWord &&
        tokens.some(
          (token) =>
            compactWord === token ||
            (token.length >= 3 && compactWord.includes(token)) ||
            (compactWord.length >= 3 && token.includes(compactWord)),
        )
      );
    };
    const scores: number[] = [];
    for (const index of ownLineIndexes) {
      const line = page.lines[index];
      if (!line) continue;
      for (const word of line.words)
        if (word.text && matches(word.text)) scores.push(word.confidence);
    }
    if (scores.length) confidence = Math.min(...scores);
  }
  return confidence === null
    ? "LOW"
    : confidence >= 85
      ? "HIGH"
      : confidence >= 70
        ? "MEDIUM"
        : "LOW";
}

/**
 * Keeps only what is literally written in the document text. A medicine whose
 * name is not present verbatim is dropped, and any detail that is not present
 * verbatim is cleared, so a model can never add or "correct" a value.
 */
export function groundPrescription(
  candidate: unknown,
  pages: SourcePage[],
): Prescription {
  const source = (candidate ?? {}) as {
    prescriber?: unknown;
    advice?: unknown;
    medicines?: unknown;
  };
  const compactPages = pages.map((page) => ({
    page,
    compact: compact(page.text),
  }));
  const written = (value: string | null, within?: string) =>
    !!value &&
    (within !== undefined
      ? within.includes(compact(value))
      : compactPages.some((entry) => entry.compact.includes(compact(value))));
  const candidates = (Array.isArray(source.medicines) ? source.medicines : [])
    .map((raw) => (raw ?? {}) as Record<string, unknown>)
    .map((item) => ({ item, name: text(item.name, 120) }));
  const names = candidates
    .map((entry) => (entry.name ? compact(entry.name) : ""))
    .filter((name) => name.length >= 3);
  /**
   * The text a medicine's details may come from: the line carrying its name
   * and up to two continuation lines, stopping at another medicine's line so
   * one medicine can never borrow a neighbour's dose.
   */
  const ownLines = (page: SourcePage, name: string) => {
    const lines = page.text.split(/\r?\n/).map(compact);
    const start = lines.findIndex((line) => line.includes(name));
    if (start < 0) return null;
    let own = lines[start];
    for (
      let index = start + 1;
      index <= start + 2 && index < lines.length;
      index++
    ) {
      if (names.some((other) => other !== name && lines[index].includes(other)))
        break;
      own += lines[index];
    }
    return own;
  };
  const ownLineIndexes = (page: SourcePage, name: string) => {
    if (!page.lines?.length) return null;
    const start = page.lines.findIndex((line) =>
      compact(line.text).includes(name),
    );
    if (start < 0) return null;
    const indexes = [start];
    for (
      let index = start + 1;
      index <= start + 2 && index < page.lines.length;
      index++
    ) {
      const line = compact(page.lines[index].text);
      if (names.some((other) => other !== name && line.includes(other))) break;
      indexes.push(index);
    }
    return indexes;
  };
  const medicines: Medicine[] = [];
  let unreadable = 0;
  const seen = new Set<string>();
  for (const { item, name } of candidates) {
    const home =
      name && name.length >= 3
        ? compactPages.find((entry) => entry.compact.includes(compact(name)))
        : undefined;
    if (!name || !home) {
      unreadable++;
      continue;
    }
    const own = ownLines(home.page, compact(name));
    const lineIndexes = ownLineIndexes(home.page, compact(name));
    const detail = (value: unknown, max: number) => {
      const candidateValue = text(value, max);
      return own !== null && written(candidateValue, own)
        ? candidateValue
        : null;
    };
    const grounded = {
      name,
      strength: detail(item.strength, 60),
      dosage: detail(item.dosage, 120),
      frequency: detail(item.frequency, 80),
      duration: detail(item.duration, 80),
      instructions: detail(item.instructions, 300),
    };
    const modelSourceText = text(item.sourceText, 300);
    const nameLine =
      home.page.text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line && compact(line).includes(compact(name))) ?? null;
    const confidence = {
      name: fieldConfidence(name, home.page, lineIndexes, "name"),
      strength: fieldConfidence(
        grounded.strength,
        home.page,
        lineIndexes,
        "strength",
      ),
      dosage: fieldConfidence(grounded.dosage, home.page, lineIndexes, "dosage"),
      frequency: fieldConfidence(
        grounded.frequency,
        home.page,
        lineIndexes,
        "frequency",
      ),
      duration: fieldConfidence(
        grounded.duration,
        home.page,
        lineIndexes,
        "duration",
      ),
      instructions: fieldConfidence(
        grounded.instructions,
        home.page,
        lineIndexes,
        "instructions",
      ),
    };
    const medicine: Medicine = {
      ...grounded,
      timing:
        parseTiming(grounded.frequency) ?? parseTiming(grounded.dosage) ?? null,
      confidence,
      sourceText:
        nameLine ??
        (written(modelSourceText, home.compact) ? modelSourceText! : name),
      page: home.page.page,
      review:
        own !== null &&
        hasReliableText(home.page) &&
        Object.values(confidence).every((level) => level !== "LOW")
          ? "READ_FROM_DOCUMENT"
          : "NEEDS_REVIEW",
    };
    const key = compact(
      [medicine.name, medicine.strength, medicine.frequency].join("|"),
    );
    if (seen.has(key)) continue;
    seen.add(key);
    medicines.push(medicine);
    if (medicines.length === 60) break;
  }
  const prescriber = text(source.prescriber, 160);
  const advice = text(source.advice, 500);
  return {
    prescriber: written(prescriber) ? prescriber : null,
    advice: written(advice) ? advice : null,
    medicines,
    unreadable,
  };
}

export function medicineLine(medicine: Medicine) {
  const parts = [
    medicine.name,
    medicine.strength,
    medicine.dosage,
    medicine.frequency,
    medicine.duration,
    medicine.instructions,
  ];
  if (medicine.timing)
    parts.push(
      `morning ${medicine.timing.morning}, afternoon ${medicine.timing.afternoon}, night ${medicine.timing.night}`,
    );
  return parts.filter(Boolean).join(" · ");
}

const reviewLabel: Record<Medicine["review"], string> = {
  READ_FROM_DOCUMENT: "read from the document",
  NEEDS_REVIEW: "uncertain reading, not yet confirmed by the patient",
  PATIENT_ENTERED: "typed in by the patient, not verified by a clinician",
};

/** Searchable text for the assistant; every medicine carries its own caveat. */
export function medicineChunkText(prescription: Prescription | undefined) {
  if (!prescription?.medicines.length) return null;
  return [
    "Medicines written on this prescription (prescribed medication list). This does not show whether they were dispensed or taken.",
    ...(prescription.prescriber
      ? [`Prescribed by: ${prescription.prescriber}`]
      : []),
    ...(prescription.advice ? [`Advice: ${prescription.advice}`] : []),
    ...prescription.medicines.map(
      (medicine) =>
        `- ${medicineLine(medicine)} [${reviewLabel[medicine.review]}]`,
    ),
    ...(prescription.unreadable
      ? [
          `${prescription.unreadable} further line(s) on this document could not be read and are not listed.`,
        ]
      : []),
  ].join("\n");
}

/**
 * A patient may correct medicines but cannot upgrade them to "read from the
 * document": anything that is not identical to what was extracted is recorded
 * as patient-entered.
 */
export function reconcileReviewedMedicines(
  reviewed: Prescription | undefined,
  extracted: Prescription | undefined,
  pageCount: number,
): Prescription | undefined {
  if (!reviewed) return undefined;
  const original = new Map(
    (extracted?.medicines ?? []).map((medicine) => [
      medicineLine(medicine),
      medicine,
    ]),
  );
  return {
    prescriber: reviewed.prescriber,
    advice: reviewed.advice ?? extracted?.advice ?? null,
    unreadable: extracted?.unreadable ?? 0,
    medicines: reviewed.medicines.map((medicine) => {
      const match = original.get(medicineLine(medicine));
      if (match)
        return {
          ...match,
          review:
            match.review === "NEEDS_REVIEW"
              ? ("PATIENT_ENTERED" as const)
              : match.review,
          ...(match.review === "NEEDS_REVIEW" ? { confidence: null } : {}),
        };
      return {
        ...medicine,
        confidence: null,
        sourceText: "",
        page: Math.min(medicine.page, Math.max(pageCount, 1)),
        review: "PATIENT_ENTERED" as const,
      };
    }),
  };
}
