"use client";
import { useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Download,
  FileText,
  RotateCcw,
  ExternalLink,
  AlertTriangle,
  Check,
  Eye,
} from "lucide-react";
import { Button } from "./ui/button";
import { OriginalPreview } from "./original-preview";
import { Localize } from "@/lib/i18n";
import { originalFileUrl } from "@/lib/original-file";
import { formatReportDate, formatUploadTime } from "@/lib/record-dates";
import {
  medicineLine,
  parseTiming,
  reliableOcrConfidence,
  type FieldConfidence,
} from "@/lib/prescription";
import {
  PrescriptionContent,
  PrescriptionSheet,
} from "./telemedicine/prescription-view";

export type ExtractionView = {
  title: string;
  category: string;
  reportDate: string | null;
  laboratory: string | null;
  hospital: string | null;
  observations: {
    test: string;
    result: string;
    unit: string | null;
    referenceRange: string | null;
    page: number;
  }[];
  medications: string[];
  diagnoses: string[];
  prescription?: {
    prescriber: string | null;
    advice?: string | null;
    medicines: MedicineView[];
    unreadable: number;
  };
};

export type MedicineView = {
  name: string;
  strength: string | null;
  dosage: string | null;
  frequency: string | null;
  duration: string | null;
  instructions?: string | null;
  timing?: {
    morning: string | null;
    afternoon: string | null;
    night: string | null;
  } | null;
  confidence?: {
    name?: FieldConfidence | null;
    strength?: FieldConfidence | null;
    dosage?: FieldConfidence | null;
    frequency?: FieldConfidence | null;
    duration?: FieldConfidence | null;
    instructions?: FieldConfidence | null;
  } | null;
  sourceText: string;
  page: number;
  review: "READ_FROM_DOCUMENT" | "NEEDS_REVIEW" | "PATIENT_ENTERED";
};

const medicineStatus: Record<MedicineView["review"], [string, string]> = {
  READ_FROM_DOCUMENT: ["Read from document", "good"],
  NEEDS_REVIEW: ["Needs review", ""],
  PATIENT_ENTERED: ["Entered by patient", "neutral"],
};
const medicineFields = [
  ["name", "Medicine"],
  ["strength", "Strength"],
  ["dosage", "Dose"],
  ["frequency", "Frequency"],
  ["duration", "Duration"],
  ["instructions", "Instructions"],
] as const;

const confidenceLabel: Record<FieldConfidence, string> = {
  HIGH: "High",
  MEDIUM: "Medium",
  LOW: "Low",
};

function ConfidenceChip({ level }: { level?: FieldConfidence | null }) {
  if (!level) return null;
  return (
    <span
      className={"confidence-chip " + level.toLowerCase()}
      title="How clearly the text was read. This is not a medical judgement."
    >
      {confidenceLabel[level]}
    </span>
  );
}

const provenanceChips = [
  "Read by OCR",
  "AI interpreted",
  "Patient confirmed",
  "Clinician verified",
] as const;

function provenanceIndex(verification: string) {
  if (verification === "OCR_EXTRACTED") return 0;
  if (verification === "AI_EXTRACTED") return 1;
  if (verification === "PATIENT_CONFIRMED") return 2;
  if (
    verification === "CLINICIAN_VERIFIED" ||
    verification === "CLINICIAN_AUTHORED"
  )
    return 3;
  return -1;
}

/** Lowest measured OCR confidence, or null when every page had real text. */
export function weakestRead(record: DocumentView) {
  const pages = (record.pageTexts ?? []).filter(
    (page) => page.method !== "SELECTABLE_TEXT",
  );
  if (!pages.length) return null;
  if (pages.some((page) => page.method === "HANDWRITING_AI"))
    return { handwriting: true, confidence: null };
  const confidence = Math.min(...pages.map((page) => page.confidence ?? -1));
  return confidence < reliableOcrConfidence || !Number.isFinite(confidence)
    ? { handwriting: false, confidence: Number.isFinite(confidence) && confidence >= 0 ? Math.round(confidence) : null }
    : null;
}

export type DocumentView = {
  _id: string;
  patientId?: string;
  authorId?: string;
  authorName?: string;
  title: string;
  filename: string;
  mime?: string;
  category: string;
  reportDate: string | null;
  patientMetadata?: {
    reportTitle?: string;
    doctorName?: string;
    facilityName?: string;
    reportDate?: string | null;
    reasonForReport?: string;
    relatedConditions?: string;
    additionalNotes?: string;
    updatedAt?: string;
    updatedBy?: string;
  };
  createdAt: string;
  status: string;
  extractionState?: string;
  verification: string;
  reviewedAt?: string;
  patientCorrected?: boolean;
  fileId?: string;
  error?: string | null;
  attempts?: number;
  pageCount?: number;
  ocrMethods?: string[];
  classificationReason?: string;
  extractionWarning?: string | null;
  authorRole?: string;
  pageTexts?: {
    page: number;
    method: string;
    confidence: number | null;
    text: string;
  }[];
  extracted?: ExtractionView;
  confirmed?: ExtractionView;
  encounter?: { [key: string]: string };
  documentSource?: string;
  issuedPrescription?: {
    prescriptionId: string;
    prescriptionNumber: string;
    version: number;
    status: string;
    appointmentId: string;
    doctorSnapshot: Record<string, unknown>;
    patientSnapshot: Record<string, unknown>;
    clinical: Record<string, unknown>;
    medicines: Record<string, unknown>[];
    issuedAt: string;
    supersededByDocumentId?: string | null;
  };
  organizationId?: string;
  organizationName?: string;
  uploadedByStaffId?: string;
  uploadedByStaffName?: string;
  contentHash?: string;
  processingMs?: number;
  aiUsage?: {
    calls: number;
    promptTokens: number;
    completionTokens: number;
    cachedTokens?: number;
    reasoningTokens?: number;
    model: string;
    cacheHit: boolean;
  } | null;
  pharmacyEncounter?: {
    visitDate?: string;
    patientReportedConcern?: string;
    relevantHistoryReviewed?: string;
    guidanceOrService?: string;
    doctorReferralRecommended?: string;
    notes?: string;
    pharmacyId?: string;
    pharmacyName?: string;
    pharmacyRegistrationNumber?: string;
    staffId?: string;
    staffName?: string;
  };
  pharmacyDispensing?: {
    medicineName?: string;
    activeIngredient?: string | null;
    activeIngredientVerified?: boolean;
    strength?: string | null;
    quantitySupplied?: string;
    dispensingDate?: string;
    prescriptionReference?: string | null;
    pharmacyId?: string;
    pharmacyName?: string;
    pharmacyRegistrationNumber?: string;
    staffId?: string;
    staffName?: string;
  };
};

const label = (value?: string | null) => (value || "UNREVIEWED").toLowerCase().replaceAll("_", " ");
const date = (value?: string | null) => formatReportDate(value) ?? "Date not recorded";
const timestamp = (value?: string | null) => formatUploadTime(value) ?? "—";

const stageOrder = ["Uploaded", "OCR processing", "Extracting information", "Needs review", "Patient confirmed", "Completed"];

const UNINFORMATIVE_TITLE =
  /^(untitled(?: document| report)?|document(?: document)?|report|scanned? document|image document|file|unknown)(?:\.[^.]+)?$|not a medical record|not for treatment/i;
export function displayTitle(record: { title?: string; filename?: string; patientMetadata?: { reportTitle?: string } }) {
  const patientTitle = record.patientMetadata?.reportTitle?.trim();
  if (patientTitle) return patientTitle;
  const title = (record.title || "").trim();
  if (title && !UNINFORMATIVE_TITLE.test(title)) return title;
  const filename = (record.filename || "").trim();
  if (filename && !UNINFORMATIVE_TITLE.test(filename)) return filename;
  return "Untitled report";
}
export function recordTypeLabel(record: DocumentView) {
  if (record.pharmacyEncounter || record.category === "PHARMACY_ENCOUNTER")
    return "Pharmacy Assistance Encounter";
  if (record.pharmacyDispensing || record.category === "MEDICINE_DISPENSING")
    return "Pharmacy Medicine Dispensing";
  if (record.encounter) return "Doctor-authored Clinical Encounter";
  if (record.documentSource === "PHARMACY_UPLOAD")
    return "Pharmacy-uploaded Document";
  if (record.category === "PRESCRIPTION") return "Prescription Record";
  if (record.fileId && record.authorId && record.patientId === record.authorId)
    return "Patient-uploaded Document";
  return record.fileId ? "Uploaded Medical Document" : "Digital Medical Record";
}
export function verificationBadgeClass(verification: string) {
  if (
    verification === "PATIENT_CONFIRMED" ||
    verification === "CLINICIAN_VERIFIED" ||
    verification === "CLINICIAN_AUTHORED"
  )
    return "good";
  return verification === "UNREVIEWED" ? "" : "warn";
}
const medicineSummary = (medicine: MedicineView) =>
  medicineLine(medicine as Parameters<typeof medicineLine>[0]);

export function statusBadgeClass(status: string) {
  if (status === "COMPLETED") return "good";
  if (status === "FAILED") return "bad";
  if (status === "NEEDS_REVIEW") return "warn";
  return "";
}

export function ProcessingStages({ status, extractionState, verification }: {
  status: string;
  extractionState?: string;
  verification?: string;
}) {
  if (status === "FAILED")
    return (
      <Localize>
        <div className="stage-track failed">
          <span className="stage current">Failed</span>
        </div>
      </Localize>
    );
  const currentIndex = status === "COMPLETED" ? 5
    : status === "NEEDS_REVIEW" ? 3
    : status === "PROCESSING" ? extractionState === "OCR_COMPLETED" ? 2 : 1
    : 0;
  return (
    <Localize>
      <ol className="stage-track">
        {stageOrder.map((stage, index) => (index !== 4 || status !== "COMPLETED" || verification === "PATIENT_CONFIRMED") && (
          <li
            key={stage}
            className={
              index < currentIndex
                ? "stage done"
                : index === currentIndex
                  ? "stage current"
                  : "stage"
            }
          >
            {stage}
          </li>
        ))}
      </ol>
    </Localize>
  );
}

export function DocumentDetail({
  record,
  busy,
  onSave,
  onRetry,
  canReview,
  workerOnline = true,
  backHref = "/patient/records",
  relatedUploadIds = [],
}: {
  record: DocumentView;
  busy: boolean;
  workerOnline?: boolean;
  onSave: (data: ExtractionView) => Promise<void>;
  onRetry: () => Promise<void>;
  canReview: boolean;
  backHref?: string;
  relatedUploadIds?: string[];
}) {
  const source = record.confirmed || record.extracted;
  const [values, setValues] = useState<ExtractionView | undefined>(source);
  const [syncedFor, setSyncedFor] = useState(`${record._id}:${record.status}`);
  const [tab, setTab] = useState<"extracted" | "ocr" | "details">("extracted");
  const syncKey = `${record._id}:${record.status}`;
  if (syncedFor !== syncKey) {
    setSyncedFor(syncKey);
    setValues(source);
  }
  const ocrText = record.extracted
    ? "Original OCR text is stored for comparison with your corrections."
    : "";
  const pageTexts = record.pageTexts ?? [];
  const weak = weakestRead(record);
  const prescription = values?.prescription;
  const medications = values?.medications.filter(Boolean) ?? [];
  const diagnoses = values?.diagnoses.filter(Boolean) ?? [];
  const setMedicines = (medicines: MedicineView[]) =>
    values &&
    setValues({
      ...values,
      prescription: {
        prescriber: values.prescription?.prescriber ?? null,
        advice: values.prescription?.advice ?? null,
        unreadable: values.prescription?.unreadable ?? 0,
        medicines,
      },
      medications: [
        ...new Set([
          ...values.medications.filter(
            (line) =>
              !(values.prescription?.medicines ?? []).some(
                (medicine) => medicineSummary(medicine) === line,
              ),
          ),
          ...medicines.filter((m) => m.name.trim()).map(medicineSummary),
        ]),
      ],
    });
  if (record.pharmacyEncounter || record.pharmacyDispensing)
    return <PharmacyRecordDetails record={record} backHref={backHref} />;
  if (record.issuedPrescription)
    return <PrescriptionRecordDetails record={record} backHref={backHref} />;

  return (
    <Localize>
    <section className="panel document-detail">
      <Link className="back-link" href={backHref}>
        <ArrowLeft size={16} /> All records
      </Link>
      {relatedUploadIds.some((id) => id !== record._id) && (
        <nav className="review-batch" aria-label="Uploaded reports">
          {relatedUploadIds.map((id, index) => (
            <Link key={id} className="button outline" aria-current={id === record._id ? "page" : undefined}
              href={"/patient/records/" + id + "?batch=" + relatedUploadIds.join(",")}>
              <span>Uploaded report</span> {index + 1}
            </Link>
          ))}
        </nav>
      )}
      <div className="panel-heading">
        <div>
          <h2>{displayTitle(record)}</h2>
          <p className="record-meta">
            <span
              className={"badge " + verificationBadgeClass(record.verification)}
            >
              {label(record.verification)}
            </span>
            <span className={"badge " + statusBadgeClass(record.status)}>
              {label(record.status)}
            </span>
            <span>
              {record.fileId ? record.filename : recordTypeLabel(record)}
            </span>
          </p>
          <p className="muted-line"><span>Uploaded</span> · {timestamp(record.createdAt)}</p>
          {record.patientCorrected && <span className="badge good">Patient corrected</span>}
        </div>
        {record.fileId && (
          <a
            className="button outline"
            href={originalFileUrl(record._id)}
          >
            <Download size={16} /> Download original document
          </a>
        )}
      </div>
      {record.fileId && <ProcessingStages status={record.status} extractionState={record.extractionState} verification={record.verification} />}
      {record.fileId && (
        <div className="record-information-grid">
          <section>
            <h3>Document Information</h3>
            <dl>
              <dt>Report title</dt><dd>{displayTitle(record)}</dd>
              <dt>Document type</dt><dd>{recordTypeLabel(record)}</dd>
              <dt>Report date</dt><dd>{formatReportDate(record.patientMetadata?.reportDate || record.reportDate) ?? "Date not recorded"}</dd>
              <dt>Uploaded date</dt><dd>{timestamp(record.createdAt)}</dd>
            </dl>
          </section>
          <section>
            <h3>Patient-entered record context</h3>
            <dl>
              <dt>Doctor name</dt><dd>{record.patientMetadata?.doctorName || "Not provided"}</dd>
              <dt>Hospital / Diagnostic Centre</dt><dd>{record.patientMetadata?.facilityName || "Not provided"}</dd>
              <dt>Reason for report</dt><dd>{record.patientMetadata?.reasonForReport || "Not provided"}</dd>
              <dt>Related condition</dt><dd>{record.patientMetadata?.relatedConditions || "Not provided"}</dd>
              <dt>Additional notes</dt><dd>{record.patientMetadata?.additionalNotes || "Not provided"}</dd>
            </dl>
          </section>
        </div>
      )}
      {record.error && (
        <div className="error">
          <AlertTriangle size={15} /> {record.error}
        </div>
      )}
      {record.extractionWarning && (
        <div className="notice">
          <AlertTriangle size={15} /> {record.extractionWarning} Deterministic
          parsing was used for this report, so some fields may need review.
        </div>
      )}
      {record.status === "FAILED" && canReview && (
        <Button onClick={() => void onRetry()} disabled={busy}>
          <RotateCcw size={16} /> Retry processing
        </Button>
      )}
      {record.status === "FAILED" && record.fileId && canReview && !values && (
        <Button type="button" variant="outline" onClick={() => {
          setTab("extracted");
          setValues({
            title: "", category: "UNKNOWN", reportDate: null, hospital: null, laboratory: null,
            observations: [], medications: [], diagnoses: [],
          });
        }}>Enter information manually</Button>
      )}
      {record.status === "NEEDS_REVIEW" && weak && (
        <div className="notice" role="status">
          <AlertTriangle size={15} />{" "}
          {weak.handwriting
            ? "This document was read from handwriting by an AI model. Handwriting is often misread, so every medicine below is marked as needing review."
            : "The text in this document could not be read reliably."}{" "}
          {weak.confidence !== null && (
            <>
              OCR confidence: <strong>{weak.confidence}%</strong>.{" "}
            </>
          )}
          Compare everything with the original before you confirm it, and add
          or correct medicines yourself in the review form.
          {canReview && (
            <button
              type="button"
              className="link-button"
              onClick={() => void onRetry()}
              disabled={busy}
            >
              <RotateCcw size={14} /> Read this document again
            </button>
          )}
        </div>
      )}
      {["QUEUED", "PROCESSING"].includes(record.status) &&
        (record.attempts ?? 0) > 1 && (
          <p className="muted-line">
            <span>
              An earlier attempt did not finish, so this report is being read
              again.
            </span>{" "}
            <span>Attempts:</span> {record.attempts}
          </p>
        )}
      {["UPLOADED", "QUEUED", "PROCESSING"].includes(record.status) &&
        (workerOnline ? (
          <div className="notice" role="status">
            {record.status === "PROCESSING"
              ? record.extractionState === "OCR_COMPLETED" ? "Extracting information…" : "OCR processing…"
              : "This report is queued. It will be read automatically and this page updates on its own."}
          </div>
        ) : (
          <div className="error" role="alert">
            <AlertTriangle size={15} /> Document processing is not running, so
            this report cannot be read yet. Your file is saved and will be
            processed automatically once processing starts again. On a local
            installation, start it with npm run dev or npm run worker.
          </div>
        ))}
      {record.status === "NEEDS_REVIEW" && (
        <div className="notice">
          Extraction finished. Review the detected fields below and confirm or
          correct them before they become part of your medical history.
        </div>
      )}
      {record.category === "NON_MEDICAL" && (
        <div className="notice">
          This document was classified as non-medical. It is excluded from
          clinical retrieval by default. You can reclassify it below.
        </div>
      )}
      {record.encounter ? (
        <div className="encounter-details">
          {Object.entries(record.encounter).map(([key, value]) => (
            <div key={key}>
              <strong>{key}</strong>
              <p className="medical-value">{value || "Not recorded"}</p>
            </div>
          ))}
        </div>
      ) : (
        <div className="document-detail-grid">
          <div className="document-preview">
            <div className="preview-head">
              <FileText size={16} />
              <span>Original document</span>
              {record.fileId && (
                <a
                  href={originalFileUrl(record._id, true)}
                  target="_blank"
                  rel="noreferrer"
                >
                  <ExternalLink size={14} /> Open original report
                </a>
              )}
            </div>
            {record.fileId ? (
              <OriginalPreview key={record._id + ":" + record.fileId} recordId={record._id}
                mime={record.mime} filename={record.filename} />
            ) : (
              <div className="preview-placeholder">
                <Eye size={22} />
                <p>This is a digital medical record with no original file.</p>
              </div>
            )}
          </div>
          <div className="extraction-pane">
            <div className="tab-row" role="tablist">
              {(
                [
                  ["extracted", "Extracted information"],
                  ["ocr", "OCR text"],
                  ["details", "Details"],
                ] as const
              ).map(([key, name]) => (
                <button
                  key={key}
                  role="tab"
                  aria-selected={tab === key}
                  className={tab === key ? "tab active" : "tab"}
                  onClick={() => setTab(key)}
                >
                  {name}
                </button>
              ))}
            </div>
            {tab === "extracted" && (
              <div className="extraction-body">
                <div className="provenance-row">
                  {provenanceChips.map((name, index) => (
                    <span
                      key={name}
                      className={
                        "provenance-chip" +
                        (index === provenanceIndex(record.verification)
                          ? " active"
                          : "")
                      }
                    >
                      {name}
                    </span>
                  ))}
                </div>
                {!values ? (
                  <p className="muted-line">
                    No extraction is available yet. The worker has not finished
                    reading this document.
                  </p>
                ) : (
                  <dl className="extraction-fields">
                    <div>
                      <dt>Document type</dt>
                      <dd>{label(values.category)}</dd>
                    </div>
                    <div>
                      <dt>Report date</dt>
                      <dd>
                        {values.reportDate
                          ? formatReportDate(values.reportDate) ?? "Report date not available — review required"
                          : "Report date not available — review required"}
                      </dd>
                    </div>
                    <div>
                      <dt>Laboratory</dt>
                      <dd>
                        {values.laboratory ? (
                          <span className="medical-value">{values.laboratory}</span>
                        ) : (
                          "Not recorded"
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>Hospital</dt>
                      <dd>
                        {values.hospital ? (
                          <span className="medical-value">{values.hospital}</span>
                        ) : (
                          "Not recorded"
                        )}
                      </dd>
                    </div>
                  </dl>
                )}
                {!!values?.observations.length && (
                  <div className="table-wrap">
                    <table className="observation-table">
                      <thead>
                        <tr>
                          <th>Test</th>
                          <th>Result</th>
                          <th>Unit</th>
                          <th>Reference range</th>
                          <th>Page</th>
                        </tr>
                      </thead>
                      <tbody>
                        {values.observations.map((observation, index) => (
                          <tr key={index}>
                            <td className="medical-value">{observation.test}</td>
                            <td>
                              <strong className="medical-value">{observation.result}</strong>
                            </td>
                            <td className="medical-value">{observation.unit || "—"}</td>
                            <td className="medical-value">
                              {observation.referenceRange || "—"}
                            </td>
                            <td>{observation.page}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {prescription &&
                  (!!prescription.medicines.length ||
                    prescription.unreadable > 0 ||
                    values?.category === "PRESCRIPTION") && (
                    <div className="extraction-block">
                      <h4>Prescribed medicines</h4>
                      {prescription.prescriber && (
                        <p className="muted-line">
                          Prescribed by:{" "}
                          <span className="medical-value">
                            {prescription.prescriber}
                          </span>
                        </p>
                      )}
                      {prescription.advice && (
                        <p className="muted-line">
                          Advice:{" "}
                          <span className="medical-value">
                            {prescription.advice}
                          </span>
                        </p>
                      )}
                      {prescription.medicines.length ? (
                        <ul className="medicine-list">
                          {prescription.medicines.map((medicine, index) => (
                            <li key={index}>
                              <div className="medicine-head">
                                <strong className="medical-value">
                                  {medicine.name}
                                </strong>
                                <ConfidenceChip
                                  level={medicine.confidence?.name}
                                />
                                <span
                                  className={
                                    "badge " +
                                    medicineStatus[medicine.review][1]
                                  }
                                >
                                  {medicineStatus[medicine.review][0]}
                                </span>
                              </div>
                              <dl className="medicine-details">
                                {medicineFields.slice(1).map(([key, name]) => (
                                  <div key={key}>
                                    <dt>
                                      {name}{" "}
                                      <ConfidenceChip
                                        level={medicine.confidence?.[key]}
                                      />
                                    </dt>
                                    <dd>
                                      {medicine[key] ? (
                                        <span className="medical-value">
                                          {medicine[key]}
                                        </span>
                                      ) : (
                                        <span className="muted-line">
                                          Not found
                                        </span>
                                      )}
                                    </dd>
                                  </div>
                                ))}
                                {medicine.timing && (
                                  <div>
                                    <dt>When to take</dt>
                                    <dd>
                                      {(
                                        [
                                          ["Morning", medicine.timing.morning],
                                          [
                                            "Afternoon",
                                            medicine.timing.afternoon,
                                          ],
                                          ["Night", medicine.timing.night],
                                        ] as const
                                      ).map(([part, dose]) => (
                                        <span key={part} className="timing-chip">
                                          {part} {dose ?? "—"}
                                        </span>
                                      ))}
                                    </dd>
                                  </div>
                                )}
                              </dl>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="muted-line">
                          No medicine name could be read from this document.
                          Nothing has been guessed.
                        </p>
                      )}
                      {prescription.unreadable > 0 && (
                        <p className="muted-line">
                          <span>
                            Lines that looked like medicines but could not be
                            read, and were left out:
                          </span>{" "}
                          {prescription.unreadable}
                        </p>
                      )}
                      <p className="muted-line">
                        These are medicines written on this document
                        (prescribed). It does not show whether they were
                        dispensed or taken.
                      </p>
                    </div>
                  )}
                {!!medications.length &&
                  !prescription?.medicines.length && (
                  <div className="extraction-block">
                    <h4>Medications documented</h4>
                    <ul>
                      {medications.map((medication) => (
                        <li className="medical-value" key={medication}>
                          {medication}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {!!diagnoses.length && (
                  <div className="extraction-block">
                    <h4>Diagnoses documented</h4>
                    <ul>
                      {diagnoses.map((diagnosis) => (
                        <li className="medical-value" key={diagnosis}>
                          {diagnosis}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <p className="verification-line">
                  <Check size={14} /> Verification level:{" "}
                  <strong>{label(record.verification)}</strong>. AI extraction is
                  never clinician verification.
                </p>
              </div>
            )}
            {tab === "ocr" && (
              <div className="extraction-body">
                {pageTexts.length ? (
                  pageTexts.map((page) => (
                    <div className="ocr-page" key={page.page}>
                      <div className="ocr-page-head">
                        <span>Page {page.page}</span>
                        <small>
                          {label(page.method)}
                          {page.method !== "SELECTABLE_TEXT" && page.method !== "HANDWRITING_AI" &&
                            typeof page.confidence === "number" && <> · confidence {Math.round(page.confidence)}%</>}
                        </small>
                      </div>
                      <pre className="ocr-text">
                        {page.text.trim() ||
                          "No readable text on this page."}
                      </pre>
                    </div>
                  ))
                ) : (
                  <p className="muted-line">
                    {ocrText ||
                      "OCR text becomes available once the worker finishes extracting this document."}
                  </p>
                )}
                <p className="muted-line">
                  Pages processed: {record.pageCount ?? 0}. Extraction methods:{" "}
                  {record.ocrMethods?.join(", ") || "not recorded"}.
                </p>
              </div>
            )}
            {tab === "details" && (
              <div className="extraction-body">
                <dl className="extraction-fields">
                  <div>
                    <dt>Uploaded</dt>
                    <dd>{timestamp(record.createdAt)}</dd>
                  </div>
                  <div>
                    <dt>Processing status</dt>
                    <dd>{label(record.status)}</dd>
                  </div>
                  <div>
                    <dt>Extraction status</dt>
                    <dd>{label(record.extractionState || "pending")}</dd>
                  </div>
                  <div>
                    <dt>Verification</dt>
                    <dd>{label(record.verification)}</dd>
                  </div>
                  {record.reviewedAt && <div><dt>Confirmed at</dt><dd>{timestamp(record.reviewedAt)}</dd></div>}
                  <div>
                    <dt>Classification reason</dt>
                    <dd>{record.classificationReason || "Not recorded"}</dd>
                  </div>
                  {typeof record.processingMs === "number" && (
                    <div>
                      <dt>Processing time</dt>
                      <dd>{(record.processingMs / 1000).toFixed(1)} s</dd>
                    </div>
                  )}
                  <div>
                    <dt>OCR engine</dt>
                    <dd>Tesseract (on our server)</dd>
                  </div>
                  <div>
                    <dt>AI model</dt>
                    <dd>{record.aiUsage?.model || "Not recorded"}</dd>
                  </div>
                  <div>
                    <dt>AI usage</dt>
                    <dd>
                      {record.aiUsage
                        ? record.aiUsage.cacheHit
                          ? "Saved result reused — no AI call"
                          : `${record.aiUsage.calls} call(s) · ${record.aiUsage.promptTokens + record.aiUsage.completionTokens} tokens`
                        : "Not used"}
                    </dd>
                  </div>
                  {record.contentHash && (
                    <div>
                      <dt>Document fingerprint</dt>
                      <dd>
                        {record.contentHash.slice(0, 8)}…
                        {record.contentHash.slice(-4)}
                      </dd>
                    </div>
                  )}
                </dl>
              </div>
            )}
      {values && canReview && ["NEEDS_REVIEW", "COMPLETED", "FAILED"].includes(record.status) && tab === "extracted" && (
              <form
                className="review-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void onSave({
                    ...values,
                    medications,
                    diagnoses,
                    observations: values.observations.filter((row) => row.test.trim() && row.result.trim()),
                    ...(values.prescription ? { prescription: {
                      ...values.prescription,
                      medicines: values.prescription.medicines.filter((medicine) => medicine.name.trim()),
                    } } : {}),
                  });
                }}
              >
                <h3>Review extracted information</h3>
                <p>
                  Compare these details with the original. Patient confirmation is not
                  clinician verification. The original extracted text is preserved
                  alongside your corrections.
                </p>
                <div className="form-row">
                  <label>
                    Report title
                    <input
                      value={values.title}
                      required
                      onChange={(event) =>
                        setValues({ ...values, title: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    Report date
                    <input
                      type="date"
                      value={values.reportDate || ""}
                      onChange={(event) =>
                        setValues({
                          ...values,
                          reportDate: event.target.value || null,
                        })
                      }
                    />
                  </label>
                </div>
                <div className="form-row">
                  <label>
                    Category
                    <select
                      value={values.category}
                      onChange={(event) =>
                        setValues({ ...values, category: event.target.value })
                      }
                    >
                      {[
                        "LAB_REPORT",
                        "PRESCRIPTION",
                        "DIAGNOSTIC_REPORT",
                        "CLINICAL_NOTE",
                        "DISCHARGE_SUMMARY",
                        "OTHER_MEDICAL",
                        "NON_MEDICAL",
                        "UNKNOWN",
                      ].map((category) => (
                        <option key={category} value={category}>
                          {category}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Laboratory
                    <input
                      value={values.laboratory || ""}
                      onChange={(event) =>
                        setValues({
                          ...values,
                          laboratory: event.target.value || null,
                        })
                      }
                    />
                  </label>
                  <label>
                    Hospital
                    <input
                      value={values.hospital || ""}
                      onChange={(event) =>
                        setValues({
                          ...values,
                          hospital: event.target.value || null,
                        })
                      }
                    />
                  </label>
                </div>
                {values.observations.map((observation, index) => (
                  <fieldset className="observation-form" key={index}>
                    <legend>Finding {index + 1}</legend>
                    {(
                      ["test", "result", "unit", "referenceRange", "page"] as const
                    ).map((key) => (
                      <label key={key}>
                        {label(key)}
                        <input
                          value={observation[key] ?? ""}
                          type={key === "page" ? "number" : "text"}
                          min={1}
                          onChange={(event) =>
                            setValues({
                              ...values,
                              observations: values.observations.map((entry, position) =>
                                position === index
                                  ? {
                                      ...entry,
                                      [key]:
                                        key === "page"
                                          ? Number(event.target.value)
                                          : event.target.value,
                                    }
                                  : entry,
                              ),
                            })
                          }
                        />
                      </label>
                    ))}
                  </fieldset>
                ))}
                <Button type="button" variant="outline" onClick={() => setValues({
                  ...values,
                  observations: [...values.observations, { test: "", result: "", unit: null, referenceRange: null, page: 1 }],
                })}>Add finding</Button>
                <fieldset className="medicine-editor">
                  <legend>Prescribed medicines</legend>
                  <p className="muted-line">
                    Type each medicine exactly as written on the original. Leave a
                    box empty if you cannot read it.
                  </p>
                  {(values.prescription?.medicines ?? []).map((medicine, index) => (
                    <div className="medicine-row" key={index}>
                      {medicineFields.map(([key, name]) => (
                        <label key={key}>
                          {name}
                          <input
                            value={medicine[key] ?? ""}
                            maxLength={key === "name" ? 120 : 60}
                            onChange={(event) =>
                              setMedicines(
                                (values.prescription?.medicines ?? []).map(
                                  (entry, position) => {
                                    if (position !== index) return entry;
                                    const edited: MedicineView = {
                                      ...entry,
                                      [key]:
                                        event.target.value ||
                                        (key === "name" ? "" : null),
                                      review: "PATIENT_ENTERED" as const,
                                    };
                                    if (key === "frequency" || key === "dosage")
                                      edited.timing =
                                        parseTiming(edited.frequency ?? "") ??
                                        parseTiming(edited.dosage ?? "");
                                    return edited;
                                  },
                                ),
                              )
                            }
                          />
                        </label>
                      ))}
                      <button
                        type="button"
                        className="link-button"
                        onClick={() =>
                          setMedicines(
                            (values.prescription?.medicines ?? []).filter(
                              (_, position) => position !== index,
                            ),
                          )
                        }
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="button outline"
                    onClick={() =>
                      setMedicines([
                        ...(values.prescription?.medicines ?? []),
                        {
                          name: "",
                          strength: null,
                          dosage: null,
                          frequency: null,
                          duration: null,
                          sourceText: "",
                          page: 1,
                          review: "PATIENT_ENTERED",
                        },
                      ])
                    }
                  >
                    Add a medicine
                  </button>
                </fieldset>
                <label>
                  Recorded medications (one per line)
                  <textarea
                    value={values.medications.join("\n")}
                    onChange={(event) =>
                      setValues({
                        ...values,
                        medications: event.target.value.split("\n"),
                      })
                    }
                  />
                </label>
                <label>
                  Documented diagnoses (one per line)
                  <textarea
                    value={values.diagnoses.join("\n")}
                    onChange={(event) =>
                      setValues({
                        ...values,
                        diagnoses: event.target.value.split("\n"),
                      })
                    }
                  />
                </label>
                <Button disabled={busy}>
                  <Check size={17} /> Confirm &amp; save to my records
                </Button>
              </form>
            )}
          </div>
        </div>
      )}
    </section>
    </Localize>
  );
}

export function PharmacyRecordDetails({
  record,
  backHref,
}: {
  record: DocumentView;
  backHref: string;
}) {
  const encounter = record.pharmacyEncounter;
  const dispensing = record.pharmacyDispensing;
  const pharmacyName =
    encounter?.pharmacyName ||
    dispensing?.pharmacyName ||
    record.organizationName ||
    "Not recorded";
  const staffName =
    encounter?.staffName ||
    dispensing?.staffName ||
    record.uploadedByStaffName ||
    record.authorName ||
    "Not recorded";
  const value = (text?: string | null) => text?.trim() || "Not recorded";
  const fields: [string, string][] = encounter
    ? [
        ["Patient-reported concern", value(encounter.patientReportedConcern)],
        ["Relevant history reviewed", value(encounter.relevantHistoryReviewed)],
        ["Basic guidance or service provided", value(encounter.guidanceOrService)],
        [
          "Doctor referral recommended",
          encounter.doctorReferralRecommended === "YES"
            ? "Yes"
            : encounter.doctorReferralRecommended === "NO"
              ? "No"
              : "Not recorded",
        ],
        ["Additional notes", value(encounter.notes)],
      ]
    : [
        ["Medicine name", value(dispensing?.medicineName)],
        [
          "Verified generic / active ingredient",
          dispensing?.activeIngredientVerified
            ? value(dispensing.activeIngredient)
            : "Not verified",
        ],
        ["Strength", value(dispensing?.strength)],
        ["Quantity supplied", value(dispensing?.quantitySupplied)],
        [
          "Prescription reference",
          value(dispensing?.prescriptionReference),
        ],
      ];

  return (
    <Localize>
      <section className="panel pharmacy-record-detail">
        <Link className="back-link" href={backHref}>
          <ArrowLeft size={16} /> All records
        </Link>
        <div className="panel-heading">
          <div>
            <span className="section-kicker">{recordTypeLabel(record)}</span>
            <h2>{recordTypeLabel(record)}</h2>
            <p className="record-meta">
              <span className="badge good">Recorded</span>
              <span className="badge">Not clinician-verified</span>
            </p>
          </div>
        </div>
        <div className="notice" role="status">
          Digital Pharmacy Record — No OCR required
        </div>
        <dl className="extraction-fields pharmacy-record-fields">
          <div>
            <dt>Pharmacy organization</dt>
            <dd className="medical-value">{pharmacyName}</dd>
          </div>
          <div>
            <dt>Staff member</dt>
            <dd className="medical-value">{staffName}</dd>
          </div>
          <div>
            <dt>{encounter ? "Visit date" : "Dispensing date"}</dt>
            <dd>
              {date(
                encounter?.visitDate ?? dispensing?.dispensingDate ?? record.reportDate,
              )}
            </dd>
          </div>
          {fields.map(([name, text]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd className="medical-value pharmacy-record-value">{text}</dd>
            </div>
          ))}
          <div>
            <dt>Record creation timestamp</dt>
            <dd>{timestamp(record.createdAt)}</dd>
          </div>
          <div>
            <dt>Review / verification status</dt>
            <dd>Unreviewed — not verified by a doctor</dd>
          </div>
        </dl>
      </section>
    </Localize>
  );
}

function PrescriptionRecordDetails({
  record,
  backHref,
}: {
  record: DocumentView;
  backHref: string;
}) {
  const issued = record.issuedPrescription!;
  return (
    <Localize>
      <section className="medical-record">
        <Link href={backHref} className="back-link">
          ← Back to records
        </Link>
        <PrescriptionSheet
          content={{
            prescriptionNumber: issued.prescriptionNumber,
            version: issued.version,
            status: issued.status,
            issuedAt: issued.issuedAt,
            supersededByDocumentId: issued.supersededByDocumentId ?? null,
            doctorSnapshot:
              issued.doctorSnapshot as unknown as PrescriptionContent["doctorSnapshot"],
            patientSnapshot:
              issued.patientSnapshot as unknown as PrescriptionContent["patientSnapshot"],
            clinical:
              issued.clinical as unknown as PrescriptionContent["clinical"],
            medicines:
              issued.medicines as unknown as PrescriptionContent["medicines"],
          }}
          printHint={false}
        />
        <div className="precall-actions rx-actions">
          {issued.status === "ISSUED" && (
            <Link
              className="button"
              href={`/patient/medications?fromPrescription=${issued.prescriptionId}`}
            >
              Add prescribed medicines to reminders
            </Link>
          )}
          <button className="button outline" onClick={() => window.print()}>
            Print / Save as PDF
          </button>
        </div>
        <div className="notice" role="status">
          Prescribed by doctor (digital prescription) — not editable
        </div>
      </section>
    </Localize>
  );
}
