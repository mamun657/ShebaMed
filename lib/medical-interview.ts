import { Document } from "mongodb";
import { z } from "zod";
import { db } from "./db";
import { allowedRecords, authorize, audit } from "./security";
import { originalFileUrl } from "./original-file";
import { groqJSONStream } from "./processing";
import { resolveAnswerLanguage, type ConversationTurn } from "./ai-conversation";
import {
  AnswerIntent,
  DocumentCategory,
  historyVerification,
  isClinicalCategory,
  isConfirmedHistory,
  normalizeCategory,
  requestedTestNames,
} from "./medical";
import type { AiAnswer, QueryProgress, SourceCard } from "./rag";

export type AssistantMode = "standard" | "voice";
export type InterviewStage = "GREETING" | "GATHERING" | "SUMMARY" | "EMERGENCY";

const interviewAnswerSchema = z.object({
  answer: z.string().min(1).max(6000),
  stage: z.enum(["GREETING", "GATHERING", "SUMMARY"]).optional(),
  citations: z
    .array(
      z.object({
        documentId: z.string(),
        page: z.number().int().positive(),
        quote: z.string().min(1).max(800),
      }),
    )
    .max(12)
    .default([]),
});

const emergencyPatterns: { pattern: RegExp; reason: string }[] = [
  {
    pattern:
      /\b(chest\s+pain|chest\s+pressure|chest\s+tightness|pain\s+radiating\s+to\s+(?:my\s+|the\s+)?(?:left\s+)?(?:arm|jaw|back)|heart\s+attack)\b|বুকে\s*(?:তীব্র\s*)?(?:ব্যথা|চাপ|জ্বালাপোড়া)|\bbuke\s+(?:betha|vyatha|chap)\b/iu,
    reason: "chest pain or pressure",
  },
  {
    pattern:
      /\b(can'?t\s+breathe|cannot\s+breathe|unable\s+to\s+breathe|difficulty\s+breathing|trouble\s+breathing|severe\s+shortness\s+of\s+breath|shortness\s+of\s+breath|gasping\s+for\s+air|choking)\b|শ্বাসকষ্ট|দম\s*বন্ধ|শ্বাস\s*(?:নিতে\s*কষ্ট|আটকে)|\bshash\s*koshto\b/iu,
    reason: "breathing difficulty",
  },
  {
    pattern:
      /\b(stroke|slurred\s+speech|face\s+droop\w*|facial\s+droop\w*|sudden\s+(?:weakness|numbness)\s+(?:on\s+one\s+side|in\s+my\s+(?:arm|leg|face))|one\s+side\s+(?:numb|weak|paralyzed)|sudden\s+vision\s+loss|thunderclap\s+headache|worst\s+headache\s+of\s+my\s+life|seizure|convulsion|unconscious|passed\s+out|fainted)\b|এক\s*পাশ\s*(?:অবশ|দুর্বল)|মুখ\s*বেঁকে|কথা\s*জড়িয়ে|খিঁচুনি|অজ্ঞান/iu,
    reason: "sudden neurological or consciousness symptoms",
  },
  {
    pattern:
      /\b(vomiting\s+blood|coughing\s+up\s+blood|severe\s+bleeding|heavy\s+bleeding|uncontrolled\s+bleeding|throat\s+swelling|tongue\s+swelling|anaphylaxis|severe\s+allergic\s+reaction)\b|রক্তবমি|কাশির\s*সাথে\s*রক্ত|অতিরিক্ত\s*রক্তপাত|গলা\s*ফুলে/iu,
    reason: "severe bleeding or airway swelling",
  },
  {
    pattern:
      /\b(suicide|kill\s+myself|end\s+my\s+life|want\s+to\s+die|self[\s-]harm|hurt\s+myself)\b|আত্মহত্যা|মরে\s+যেতে\s+চাই|নিজেকে\s+শেষ/iu,
    reason: "self-harm or crisis distress",
  },
];

export function detectEmergencySymptoms(text: string): {
  isEmergency: boolean;
  reason?: string;
} {
  const normalized = text.normalize("NFKC").trim();
  for (const entry of emergencyPatterns) {
    if (entry.pattern.test(normalized)) {
      return { isEmergency: true, reason: entry.reason };
    }
  }
  return { isEmergency: false };
}

export function emergencyResponseText(language: "English" | "Bangla"): string {
  if (language === "Bangla") {
    return (
      "আপনি যে লক্ষণগুলোর কথা বলেছেন তা জরুরি চিকিৎসার প্রয়োজন নির্দেশ করতে পারে। " +
      "অনুগ্রহ করে দেরি না করে এখনই ৯৯৯-এ কল করুন অথবা নিকটস্থ হাসপাতালের জরুরি বিভাগে যান। " +
      "শেবামেড জরুরি চিকিৎসাসেবা প্রদান করতে বা রোগ নির্ণয় করতে পারে না।"
    );
  }
  return (
    "The symptoms you described could indicate a medical emergency. " +
    "Please do not wait: call 999 or go to the nearest hospital emergency department immediately. " +
    "ShebaMed cannot provide emergency care or diagnose conditions."
  );
}

export function voiceGreetingText(language: "English" | "Bangla"): string {
  if (language === "Bangla") {
    return "হ্যালো! শেবামেডে স্বাগতম। আজ আপনার শরীর কেমন লাগছে? আপনার স্বাস্থ্য বা আগের মেডিকেল রিপোর্ট নিয়ে কি কোনো বিষয়ে কথা বলতে চান?";
  }
  return "Hello! Welcome to ShebaMed. How are you feeling today? Is there anything about your health that you would like to discuss?";
}

const symptomIndicatorPattern =
  /\b(headaches?|migraines?|pains?|aches?|fevers?|coughs?|colds?|flu|nausea|nauseated|vomit\w*|dizz\w*|vertigo|fatigue|tired\w*|weakness|weak|rash\w*|itch\w*|swelling|swollen|diarrhea|constipat\w*|stomach|abdomen|abdominal|back\s+pain|joint\s+pain|sore\s+throat|ear\s+pain|eye\s+pain|burning|urinat\w*|palpitations?|insomnia|anxious|anxiety|stress|symptoms?|feeling\s+(?:sick|unwell|ill|bad|weird|off)|not\s+feeling\s+well|hurts|hurt|cramp\w*|bleeding|numbness|tingling|allerg\w*)\b|মাথাব্যথা|মাথা\s*ব্যথা|ব্যথা|জ্বর|কাশি|সর্দি|বমি|বমি\s*ভাব|মাথা\s*ঘোর|দুর্বল|ক্লান্ত|চুলকানি|ফোলা|পায়খানা|পেট|গলা\s*ব্যথা|শ্বাস|অস্বস্তি|শরীর\s*খারাপ|খারাপ\s*লাগ|\b(?:matha\s*betha|betha|jor|kashi|bomi|durbol|pet\s*betha|shorir\s*kharap)\b/iu;

const directRecordLookupPattern =
  /\b(hba1c|cbc|creatinine|lipase|bilirubin|cholesterol|hemoglobin|uric\s+acid|esr|crp|tsh|x-?ray|ultrasound|ecg|mri|show\s+(?:me\s+)?(?:the\s+)?original|which\s+(?:medical\s+)?tests?|what\s+was\s+my\s+previous|have\s+i\s+done|did\s+i\s+(?:ever\s+)?do|prescription|prescribed|dispensed|compare|trend|difference)\b/iu;

export function looksLikeSymptomReport(question: string): boolean {
  return symptomIndicatorPattern.test(question.normalize("NFKC"));
}

export function isOngoingInterview(history: ConversationTurn[]): boolean {
  const lastAssistant = [...history]
    .reverse()
    .find((turn) => turn.role === "assistant");
  if (!lastAssistant) return false;
  const text = lastAssistant.text.trim();
  return (
    text.includes("?") ||
    /how are you feeling|how long|where exactly|severity|scale|associated|nausea|medical history|medications|allergies|কেমন লাগছে|কতদিন|কোথায়|তীব্রতা|অন্য কোনো লক্ষণ/iu.test(
      text,
    )
  );
}

export function shouldRouteToMedicalInterview(
  question: string,
  history: ConversationTurn[],
  mode: AssistantMode,
  role: string,
): boolean {
  if (role !== "PATIENT") return false;
  const trimmed = question.trim();
  if (!trimmed) return mode === "voice";
  if (looksLikeSymptomReport(trimmed)) return true;
  if (mode === "voice") {
    if (
      directRecordLookupPattern.test(trimmed) ||
      requestedTestNames(trimmed).length > 0
    ) {
      return false;
    }
    return true;
  }
  return isOngoingInterview(history) && !directRecordLookupPattern.test(trimmed);
}

type InterviewEvidenceItem = {
  documentId: string;
  page: number;
  filename: string;
  reportDate: string | null;
  category: DocumentCategory;
  verification: string;
  documentSource?: string;
  organizationName?: string;
  text: string;
  url: string;
  recordUrl: string;
};

function recordPageUrl(
  user: Document,
  patientId: string,
  documentId: string,
) {
  return user.role === "PATIENT"
    ? `/patient/records/${documentId}`
    : `/${String(user.role).toLowerCase()}/records/${documentId}?patientId=${encodeURIComponent(patientId)}`;
}

function sourceLink(
  user: Document,
  patientId: string,
  documentId: string,
  record?: Document,
) {
  if (record?.fileId) return originalFileUrl(documentId, true);
  return recordPageUrl(user, patientId, documentId);
}

async function buildAuthorizedClinicalContext(
  user: Document,
  patientId: string,
) {
  const docs = await allowedRecords(user, patientId, "QUERY_MEDICAL_HISTORY");
  const d = await db();
  const isDispensing = (doc: Document) =>
    !doc.fileId &&
    doc.documentSource === "PHARMACY_DISPENSING" &&
    !!doc.pharmacyDispensing;

  const confirmedDocs = docs.filter(
    (doc) =>
      (isConfirmedHistory(doc.verification) || isDispensing(doc)) &&
      isClinicalCategory(normalizeCategory(doc.category)) &&
      (doc.documentSource !== "TELEMEDICINE_PRESCRIPTION" ||
        doc.issuedPrescription?.status === "ISSUED"),
  );
  const pendingDocuments = docs.filter((doc) =>
    ["UPLOADED", "QUEUED", "PROCESSING"].includes(doc.status),
  ).length;
  const reviewDocuments = docs.filter(
    (doc) => doc.status === "NEEDS_REVIEW",
  ).length;

  const ids = confirmedDocs.map((doc) => String(doc._id));
  const observations = ids.length
    ? await d
        .collection("medical_observations")
        .find({
          patientId,
          documentId: { $in: ids },
          verification: { $in: [...historyVerification] },
        })
        .sort({ reportDate: -1 })
        .limit(40)
        .toArray()
    : [];

  const chunks = ids.length
    ? await d
        .collection("document_chunks")
        .find({ patientId, documentId: { $in: ids } })
        .sort({ reportDate: -1 })
        .limit(24)
        .toArray()
    : [];

  const docById = new Map(confirmedDocs.map((doc) => [String(doc._id), doc]));
  const evidenceItems: InterviewEvidenceItem[] = [];

  for (const obs of observations.slice(0, 20)) {
    const documentId = String(obs.documentId ?? "");
    const doc = docById.get(documentId);
    if (!doc) continue;
    const page = Number(obs.page ?? 1);
    const quote = `${obs.test}: ${obs.result}${obs.unit ? ` ${obs.unit}` : ""}${obs.referenceRange ? ` (ref: ${obs.referenceRange})` : ""}`;
    evidenceItems.push({
      documentId,
      page,
      filename: doc.filename ?? "Medical record",
      reportDate: obs.reportDate ?? doc.reportDate ?? null,
      category: normalizeCategory(doc.category),
      verification: doc.verification ?? "UNREVIEWED",
      documentSource: doc.documentSource,
      organizationName: doc.organizationName,
      text: quote,
      url: sourceLink(user, patientId, documentId, doc),
      recordUrl: recordPageUrl(user, patientId, documentId),
    });
  }

  for (const doc of confirmedDocs.slice(0, 10)) {
    const documentId = String(doc._id);
    if (doc.documentSource === "TELEMEDICINE_PRESCRIPTION" && doc.issuedPrescription) {
      const rx = doc.issuedPrescription;
      const meds = (rx.medicines ?? [])
        .map(
          (m: Document) =>
            `${m.name} ${m.strength ?? ""} (${m.dose ?? ""}, ${m.frequency ?? ""}, ${m.duration ?? ""})`.trim(),
        )
        .join("; ");
      const quote = [
        `Prescription ${rx.prescriptionNumber ?? ""}`,
        rx.clinical?.chiefComplaint ? `Complaint: ${rx.clinical.chiefComplaint}` : "",
        rx.clinical?.assessment ? `Assessment: ${rx.clinical.assessment}` : "",
        meds ? `Medicines: ${meds}` : "",
      ]
        .filter(Boolean)
        .join(" | ");
      if (quote) {
        evidenceItems.push({
          documentId,
          page: 1,
          filename: doc.filename ?? "Digital prescription",
          reportDate: doc.reportDate ?? null,
          category: normalizeCategory(doc.category),
          verification: doc.verification ?? "CLINICIAN_AUTHORED",
          documentSource: doc.documentSource,
          text: quote.slice(0, 800),
          url: sourceLink(user, patientId, documentId, doc),
          recordUrl: recordPageUrl(user, patientId, documentId),
        });
      }
      continue;
    }

    const confirmed = doc.confirmed;
    if (confirmed) {
      const summaryParts = [
        confirmed.title ? `Title: ${confirmed.title}` : "",
        ...(confirmed.diagnoses ?? []).map((diag: string) => `Diagnosis: ${diag}`),
        ...(confirmed.medications ?? []).map((med: string) => `Medication: ${med}`),
        ...((confirmed.prescription?.medicines ?? []) as Document[]).map(
          (m) => `Medication: ${m.name} ${m.strength ?? ""} ${m.frequency ?? ""}`.trim(),
        ),
      ].filter(Boolean);
      if (summaryParts.length) {
        evidenceItems.push({
          documentId,
          page: 1,
          filename: doc.filename ?? "Medical record",
          reportDate: confirmed.reportDate ?? doc.reportDate ?? null,
          category: normalizeCategory(doc.category),
          verification: doc.verification ?? "PATIENT_CONFIRMED",
          documentSource: doc.documentSource,
          organizationName: doc.organizationName,
          text: summaryParts.join(" | ").slice(0, 800),
          url: sourceLink(user, patientId, documentId, doc),
          recordUrl: recordPageUrl(user, patientId, documentId),
        });
      }
    }
  }

  for (const chunk of chunks.slice(0, 12)) {
    const documentId = String(chunk.documentId ?? "");
    const doc = docById.get(documentId);
    if (!doc || typeof chunk.text !== "string" || !chunk.text.trim()) continue;
    evidenceItems.push({
      documentId,
      page: Number(chunk.page ?? 1),
      filename: doc.filename ?? "Medical record",
      reportDate: chunk.reportDate ?? doc.reportDate ?? null,
      category: normalizeCategory(doc.category),
      verification: doc.verification ?? "UNREVIEWED",
      documentSource: doc.documentSource,
      organizationName: doc.organizationName,
      text: chunk.text.slice(0, 1200),
      url: sourceLink(user, patientId, documentId, doc),
      recordUrl: recordPageUrl(user, patientId, documentId),
    });
  }

  return {
    docs: confirmedDocs,
    evidenceItems,
    pendingDocuments,
    reviewDocuments,
  };
}

/** Splits incremental text into complete speakable sentences, keeping remainder buffered. */
export function createSentenceEmitter(
  language: "English" | "Bangla",
  onSentence: (sentence: {
    text: string;
    language: "English" | "Bangla";
    index: number;
  }) => void,
) {
  let buffer = "";
  let index = 0;

  const flush = (final = false) => {
    const boundary = /([.?!।]\s+|\n+)/u;
    while (true) {
      const match = boundary.exec(buffer);
      if (!match) break;
      const end = match.index + match[0].length;
      const piece = buffer.slice(0, end).trim();
      buffer = buffer.slice(end);
      if (piece.length >= 2) {
        onSentence({ text: piece, language, index: index++ });
      }
    }
    if (final && buffer.trim()) {
      onSentence({ text: buffer.trim(), language, index: index++ });
      buffer = "";
    }
  };

  return {
    push(delta: string) {
      buffer += delta;
      flush(false);
    },
    finish() {
      flush(true);
    },
  };
}

function deterministicInterviewFallback(
  question: string,
  history: ConversationTurn[],
  language: "English" | "Bangla",
  evidenceItems: InterviewEvidenceItem[],
): { answer: string; sources: SourceCard[] } {
  const userTurns = history.filter((t) => t.role === "user").length + 1;
  const recentText = [...history.map((t) => t.text), question].join(" ").toLowerCase();
  const bangla = language === "Bangla";

  if (userTurns >= 4 || /\b(summary|summarize|done|that's all|nothing else|সারসংক্ষেপ|আর কিছু না)\b/iu.test(question)) {
    const recordNote = evidenceItems.length
      ? bangla
        ? `আপনার অনুমোদিত রেকর্ডে ${evidenceItems[0].filename} (${evidenceItems[0].reportDate ?? "তারিখ নেই"}) রয়েছে।`
        : `Your authorized records include ${evidenceItems[0].filename}${evidenceItems[0].reportDate ? ` (${evidenceItems[0].reportDate})` : ""}.`
      : bangla
        ? "আপনার বর্তমান অনুমোদিত রেকর্ডে এই লক্ষণ-সম্পর্কিত কোনো নথি পাওয়া যায়নি।"
        : "No related confirmed records were found in your available history.";
    const answer = bangla
      ? `আপনি যে তথ্যগুলো জানিয়েছেন তা আমি নোট করেছি। ${recordNote} নিশ্চিত রোগ নির্ণয় বা চিকিৎসার জন্য অনুগ্রহ করে একজন যোগ্য চিকিৎসকের সাথে পরামর্শ করুন। কোনো জরুরি লক্ষণ দেখা দিলে সাথে সাথে ৯৯৯-এ যোগাযোগ করুন।`
      : `Thank you for sharing those details. ${recordNote} Because ShebaMed cannot diagnose conditions or prescribe treatment, please share this summary with a qualified clinician for proper evaluation. Seek urgent care or call 999 if your symptoms worsen suddenly.`;
    return {
      answer,
      sources: evidenceItems.slice(0, 2).map((item) => ({
        documentId: item.documentId,
        page: item.page,
        quote: item.text.slice(0, 400),
        filename: item.filename,
        reportDate: item.reportDate,
        category: item.category,
        verification: item.verification,
        documentSource: item.documentSource,
        organizationName: item.organizationName,
        recordUrl: item.recordUrl,
        url: item.url,
      })),
    };
  }

  if (!/(day|week|month|hour|since|yesterday|today|morning|night|দিন|সপ্তাহ|মাস|ঘণ্টা|গতকাল|আজ)/iu.test(recentText)) {
    return {
      answer: bangla
        ? "আমি বুঝতে পেরেছি। এই সমস্যাটি কতদিন ধরে হচ্ছে এবং এটি কি ধীরে ধীরে বাড়ছে?"
        : "I understand. When did this start, and has it been constant or getting better or worse?",
      sources: [],
    };
  }
  if (!/(mild|moderate|severe|1|2|3|4|5|6|7|8|9|10|তীব্র|হালকা|মাঝারি|বেশি|কম)/iu.test(recentText)) {
    return {
      answer: bangla
        ? "ধন্যবাদ। ১ থেকে ১০ স্কেলে এই কষ্টের তীব্রতা কেমন, এবং এটি আপনার দৈনন্দিন কাজে কতটা প্রভাব ফেলছে?"
        : "Thank you. How severe is it on a scale of 1 to 10, and is it affecting your daily activities or sleep?",
      sources: [],
    };
  }
  return {
    answer: bangla
      ? "বুঝতে পেরেছি। এর সাথে কি জ্বর, বমি ভাব, মাথা ঘোরা বা অন্য কোনো লক্ষণ আছে, অথবা আপনি কি বর্তমানে কোনো ওষুধ খাচ্ছেন?"
      : "Got it. Are you having any other symptoms like fever, nausea, or dizziness, and are you currently taking any medications?",
    sources: [],
  };
}

export async function runMedicalInterviewTurn(
  user: Document,
  patientId: string,
  question: string,
  languageSetting: string,
  options: {
    history?: ConversationTurn[];
    mode?: AssistantMode;
    sessionStart?: boolean;
    onProgress?: (stage: QueryProgress) => void;
    onDelta?: (delta: string) => void;
    onSentence?: (sentence: {
      text: string;
      language: "English" | "Bangla";
      index: number;
    }) => void;
    signal?: AbortSignal;
  } = {},
): Promise<AiAnswer & { interviewStage?: InterviewStage; emergency?: boolean }> {
  if (options.signal?.aborted) {
    throw options.signal.reason ?? new Error("Request cancelled");
  }

  const history = (options.history ?? []).slice(-10);
  const trimmedQuestion = question.trim();
  const answerLanguage = resolveAnswerLanguage(
    trimmedQuestion,
    history,
    languageSetting,
  );

  if (options.sessionStart && !question.trim()) {
    const greeting = voiceGreetingText(answerLanguage);
    options.onDelta?.(greeting);
    options.onSentence?.({
      text: greeting,
      language: answerLanguage,
      index: 0,
    });
    return {
      answer: greeting,
      sources: [],
      intent: "GREETING",
      pendingDocuments: 0,
      usedModel: false,
      interviewStage: "GREETING",
      emergency: false,
    };
  }

  const emergency = detectEmergencySymptoms(question);
  if (emergency.isEmergency) {
    const text = emergencyResponseText(answerLanguage);
    options.onDelta?.(text);
    options.onSentence?.({ text, language: answerLanguage, index: 0 });
    return {
      answer: text,
      sources: [],
      intent: "UNSAFE",
      pendingDocuments: 0,
      usedModel: false,
      interviewStage: "EMERGENCY",
      emergency: true,
    };
  }

  options.onProgress?.("retrieving");
  const context = await buildAuthorizedClinicalContext(user, patientId);
  if (options.signal?.aborted) {
    throw options.signal.reason ?? new Error("Request cancelled");
  }

  const system = [
    "You are ShebaMed's conversational AI health information assistant conducting a natural, empathetic medical intake interview and medical-record review.",
    "STRICT CLINICAL SAFETY RULES:",
    "1. NEVER diagnose conditions, claim a confirmed diagnosis, prescribe medicine, recommend starting/stopping/changing medications, or tell a patient to skip clinician care.",
    "2. If the patient mentions any potentially life-threatening symptom (chest pain, difficulty breathing, stroke signs, severe bleeding, seizure, unconsciousness, severe allergic swelling, self-harm), immediately advise calling 999 or going to the nearest emergency department without asking further interview questions.",
    "3. Distinguish clearly between: (a) patient-reported symptoms from this chat, (b) patient-confirmed records (PATIENT_CONFIRMED), (c) clinician-verified/authored records (CLINICIAN_VERIFIED / CLINICIAN_AUTHORED), and (d) unverified/pending records (never state unverified extracted data as confirmed medical fact).",
    "4. Only cite medical record values that appear verbatim in supplied authorizedRecords. Never invent missing test results, medications, or dates.",
    "INTERVIEW BEHAVIOR:",
    "1. Before writing your reply, review EVERY message in conversationHistory and list internally what the patient already told you (location, duration, severity, associated symptoms, triggers, medications). NEVER ask about duration, location, severity, or any symptom detail that the patient ALREADY stated in conversationHistory or latestPatientMessage.",
    "2. While gathering symptom context (chief complaint, onset/duration, location, severity, character/progression, associated symptoms, aggravating/relieving factors, relevant history/medications/allergies), ask ONLY ONE single question per turn (never combine two questions with 'and' or multiple question marks).",
    "3. Briefly acknowledge what the patient just said before asking the next single unanswered question.",
    "4. Cross-reference supplied authorizedRecords when relevant (e.g., past HbA1c, CBC, prescriptions, or diagnoses) and include exact citations for any record claim.",
    "5. Once you have sufficient context (typically after 3-5 patient symptom turns, or if the patient asks for a summary or says they are done), provide a clear structured summary covering: what the patient reported, relevant findings from available records, key information still missing, general possibilities to discuss with a doctor without diagnosing, and appropriate next steps / warning signs.",
    "Always respond in the language used by the patient in their latest meaningful utterance. If the patient speaks Bangla, respond in natural, conversational Bangla. If the patient speaks English, respond in natural English. Do not switch languages unnecessarily. Preserve medical terminology where appropriate and explain technical terms in the patient's language.",
    options.mode === "voice"
      ? "VOICE FORMAT: Write natural, warm spoken sentences suitable for reading aloud. Avoid markdown bolding, bullet asterisks, or raw URLs. Keep follow-up turns concise (2-4 sentences)."
      : "Keep responses clear, supportive, and concise.",
    `Respond in ${answerLanguage}.`,
    'OUTPUT FORMAT: Return valid JSON starting with the "answer" key first: {"answer":string,"stage":"GATHERING"|"SUMMARY","citations":[{"documentId":string,"page":integer,"quote":string}]}.',
    "Every citation quote MUST be an exact substring of the corresponding authorizedRecords item text.",
  ].join(" ");

  const payload = {
    language: answerLanguage,
    latestPatientMessage: question,
    conversationHistory: history.map((turn) => ({
      role: turn.role,
      text: turn.text,
    })),
    pendingDocumentsCount: context.pendingDocuments,
    unreviewedDocumentsCount: context.reviewDocuments,
    authorizedRecords: context.evidenceItems.map((item) => ({
      documentId: item.documentId,
      page: item.page,
      filename: item.filename,
      reportDate: item.reportDate,
      category: item.category,
      verification: item.verification,
      documentSource: item.documentSource,
      text: item.text,
    })),
  };

  const sentenceEmitter = options.onSentence
    ? createSentenceEmitter(answerLanguage, options.onSentence)
    : null;

  let parsedData: z.infer<typeof interviewAnswerSchema> | null = null;
  let usedModel = false;

  try {
    options.onProgress?.("analyzing");
    const response = await groqJSONStream(
      system,
      payload,
      1400,
      "voice-interview",
      {
        signal: options.signal,
        temperature: 0.1,
        onAnswerDelta: (delta) => {
          options.onDelta?.(delta);
          sentenceEmitter?.push(delta);
        },
      },
    );
    options.onProgress?.("validating");
    const parsed = interviewAnswerSchema.safeParse(response.data);
    if (parsed.success) {
      parsedData = parsed.data;
      usedModel = true;
      sentenceEmitter?.finish();
    }
  } catch (error) {
    if (options.signal?.aborted) throw error;
  }

  let finalAnswer: string;
  let stage: InterviewStage = "GATHERING";
  let sources: SourceCard[] = [];

  if (parsedData) {
    finalAnswer = parsedData.answer.trim();
    stage = parsedData.stage ?? "GATHERING";
    const seen = new Set<string>();
    for (const citation of parsedData.citations) {
      const matched = context.evidenceItems.find(
        (item) =>
          item.documentId === citation.documentId &&
          item.page === citation.page &&
          item.text.includes(citation.quote),
      );
      if (!matched) continue;
      const doc = context.docs.find((d) => String(d._id) === matched.documentId);
      if (doc) await authorize(user, patientId, "QUERY_MEDICAL_HISTORY", doc);
      const dedupeKey = `${matched.documentId}:${matched.page}:${citation.quote}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      sources.push({
        documentId: matched.documentId,
        page: matched.page,
        quote: citation.quote,
        filename: matched.filename,
        reportDate: matched.reportDate,
        category: matched.category,
        verification: matched.verification,
        documentSource: matched.documentSource,
        organizationName: matched.organizationName,
        recordUrl: matched.recordUrl,
        url: matched.url,
      });
    }
  } else {
    const fallback = deterministicInterviewFallback(
      question,
      history,
      answerLanguage,
      context.evidenceItems,
    );
    finalAnswer = fallback.answer;
    sources = fallback.sources;
    options.onDelta?.(finalAnswer);
    options.onSentence?.({
      text: finalAnswer,
      language: answerLanguage,
      index: 0,
    });
  }

  await audit(String(user._id), "HISTORY_QUERIED", patientId);
  return {
    answer: finalAnswer,
    sources,
    intent: "HISTORY" as AnswerIntent,
    pendingDocuments: context.pendingDocuments,
    usedModel,
    interviewStage: stage,
    emergency: false,
  };
}
