"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  LayoutDashboard,
  FolderHeart,
  UploadCloud,
  Clock3,
  MessageSquare,
  ShieldCheck,
  UserRound,
  Settings,
  LogOut,
  ArrowUpRight,
  Plus,
  FileText,
  FlaskConical,
  ClipboardList,
  Copy,
  Search,
  RefreshCw,
  Users,
  Building2,
  Activity,
  Camera,
  Menu,
  X,
  Download,
  Eye,
  RotateCcw,
  Stethoscope,
  Pill,
  HeartPulse,
  CalendarDays,
  Video,
  Store,
  ShoppingBag,
  Boxes,
} from "lucide-react";
import { Brand } from "./brand";
import { CameraCapture } from "./camera-capture";
import { Button } from "./ui/button";
import { api, ApiError } from "@/lib/client-api";
import { useSidebarDrawer } from "@/lib/use-sidebar-drawer";
import {
  DocumentDetail,
  displayTitle,
  statusBadgeClass,
  verificationBadgeClass,
  recordTypeLabel,
  PharmacyRecordDetails,
  type DocumentView,
} from "./document-detail";
import {
  Localize,
  LocaleSwitcher,
  translate,
  useI18n,
} from "@/lib/i18n";
import { loadWorkspace, workspacePlan, type WorkspaceResource } from "@/lib/workspace-load";
import { originalFileUrl } from "@/lib/original-file";
import { formatReportDate, formatUploadTime } from "@/lib/record-dates";
import { GuestWorkspace } from "./guest-workspace";
import { NotificationBell } from "./medications/notification-center";
import { PatientDashboard } from "./patient-dashboard/patient-dashboard";

function SectionLoading() {
  return <div className="panel loading" role="status">Loading…</div>;
}
const AiAssistant = dynamic(
  () => import("./ai-assistant").then((m) => m.AiAssistant),
  { loading: SectionLoading },
);
const MedicationsModule = dynamic(
  () => import("./medications/medication-dashboard").then((m) => m.MedicationsModule),
  { loading: SectionLoading },
);
const PulseModule = dynamic(
  () => import("./pulse/pulse-dashboard").then((m) => m.PulseModule),
  { loading: SectionLoading },
);
const PatientConsult = dynamic(
  () => import("./telemedicine/patient-consult").then((m) => m.PatientConsult),
  { loading: SectionLoading },
);
const DoctorAppointments = dynamic(
  () => import("./telemedicine/doctor-appointments").then((m) => m.DoctorAppointments),
  { loading: SectionLoading },
);
const DoctorConsultations = dynamic(
  () => import("./telemedicine/doctor-consultations").then((m) => m.DoctorConsultations),
  { loading: SectionLoading },
);
const ConsultationRoom = dynamic(
  () => import("./telemedicine/consultation-room").then((m) => m.ConsultationRoom),
  { loading: SectionLoading },
);
const DoctorConsultationCall = dynamic(
  () => import("./telemedicine/doctor-consultations").then((m) => m.DoctorConsultationCall),
  { loading: SectionLoading },
);
const PharmacyModule = dynamic(
  () => import("./pharmacy/pharmacy-module").then((m) => m.PharmacyModule),
  { loading: SectionLoading },
);
const PharmacyOrders = dynamic(
  () => import("./pharmacy/pharmacy-dashboard").then((m) => m.PharmacyOrders),
  { loading: SectionLoading },
);
const PharmacyInventory = dynamic(
  () => import("./pharmacy/pharmacy-inventory").then((m) => m.PharmacyInventory),
  { loading: SectionLoading },
);
type User = {
  _id: string;
  name: string;
  role: string;
  shebamedId: string;
  phoneE164: string;
  professionalStatus: string;
  status: string;
  createdAt: string;
};
type Finding = {
  test: string;
  result: string;
  unit: string | null;
  referenceRange: string | null;
  page: number;
};
type Extraction = {
  title: string;
  category: string;
  reportDate: string | null;
  laboratory: string | null;
  hospital: string | null;
  observations: Finding[];
  medications: string[];
  diagnoses: string[];
};
type RecordItem = DocumentView & {
  patientId: string;
  authorName?: string;
  documentSource?: string;
  organizationName?: string;
  uploadedByStaffName?: string;
  extracted?: Extraction;
  confirmed?: Extraction;
};
type Grant = {
  _id: string;
  patientId: string;
  doctorName?: string;
  pharmacyName?: string;
  providerRole?: string;
  expiresAt: string;
  revokedAt: string | null;
  scope: string;
  capabilities: string[];
};
type RequestItem = {
  _id: string;
  patientId?: string;
  providerRole?: string;
  doctorName?: string;
  doctorShebamedId?: string;
  pharmacyName?: string;
  pharmacyStaffName?: string;
  pharmacyShebamedId?: string;
  status: string;
  createdAt: string;
};
type PharmacyProfile = {
  pharmacyName?: string;
  registrationNumber?: string;
  address?: string;
  credentialDetails?: string;
  bmdcVerification?: {
    status: string;
    reason?: string | null;
    decidedAt?: string | Date | null;
  };
  dateOfBirth?: string;
  gender?: string;
};
type WorkspaceSession = { user: User; profile?: PharmacyProfile };
type WorkspaceData = {
  access?: { requests: RequestItem[]; grants: Grant[] };
  records?: { records: RecordItem[]; worker?: { online: boolean } };
  detail?: { record: RecordItem; worker?: { online: boolean } };
  admin?: AdminData;
};
type WorkspaceLoad = {
  scope: string;
  pending: boolean;
  session?: WorkspaceSession;
  data: WorkspaceData;
  errors: Partial<Record<WorkspaceResource | "session", string>>;
};
const isPendingRecord = (record: RecordItem) =>
  ["UPLOADED", "QUEUED", "PROCESSING"].includes(record.status);
const readWorkspace = (endpoint: string, signal: AbortSignal) =>
  api(endpoint, "GET", undefined, signal);
const date = (v?: string | null) =>
  v
    ? new Date(v).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : "Date not recorded";
const timestamp = (v?: string | Date | null) =>
  v
    ? new Date(v).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "UTC",
      }) + " UTC"
    : "—";
const label = (value?: string | null) => (value || "UNREVIEWED").toLowerCase().replaceAll("_", " ");
const patientNav: [string, string, typeof FileText][] = [
  ["Overview", "dashboard", LayoutDashboard],
  ["My medical records", "records", FolderHeart],
  ["Upload document", "records/upload", UploadCloud],
  ["Medical timeline", "timeline", Clock3],
  ["Medications & Reminders", "medications", Pill],
  ["Pulse monitoring", "pulse", HeartPulse],
  ["Consult doctor", "consult", Stethoscope],
  ["Pharmacy", "pharmacy", Store],
  ["AI medical assistant", "ai-assistant", MessageSquare],
  ["Doctor access", "doctor-access", ShieldCheck],
  ["Doctor-added records", "doctor-records", ClipboardList],
  ["Profile", "profile", UserRound],
  ["Settings", "settings", Settings],
];
const doctorNav: [string, string, typeof FileText][] = [
  ["Overview", "dashboard", LayoutDashboard],
  ["Access requests", "requests", ShieldCheck],
  ["Authorized patients", "patients", Users],
  ["Medical history", "history", Clock3],
  ["AI clinical memory", "ai-assistant", MessageSquare],
  ["Outpatient encounters", "encounters", ClipboardList],
  ["Appointments", "appointments", CalendarDays],
  ["Consultations", "consultations", Video],
  ["Upload records", "upload", UploadCloud],
  ["Profile", "profile", UserRound],
  ["Settings", "settings", Settings],
];
const pharmacyNav: [string, string, typeof FileText][] = [
  ["Overview", "dashboard", LayoutDashboard],
  ["Access Requests", "requests", ShieldCheck],
  ["Authorized Patients", "patients", Users],
  ["Medical History", "history", Clock3],
  ["AI Medical Assistant", "ai-assistant", MessageSquare],
  ["Upload Records", "upload", UploadCloud],
  ["Pharmacy Encounters", "encounters", ClipboardList],
  ["Medicine Dispensing Records", "dispensing", Pill],
  ["Orders & Requests", "orders", ShoppingBag],
  ["Medicine Availability", "inventory", Boxes],
  ["Profile", "profile", UserRound],
  ["Settings", "settings", Settings],
];
const adminNav: [string, string, typeof FileText][] = [
  ["Overview", "dashboard", LayoutDashboard],
  ["Users", "users", Users],
  ["Doctor registrations", "doctors", Stethoscope],
  ["Pharmacy registrations", "pharmacies", Pill],
  ["Organizations", "organizations", Building2],
  ["Audit logs", "audit", ClipboardList],
  ["System health", "system", Activity],
  ["Settings", "settings", Settings],
];
function Empty({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: React.ReactNode;
}) {
  return (
    <Localize>
    <div className="empty-state">
      <span className="round-icon">
        <FolderHeart size={30} />
      </span>
      <h3>{title}</h3>
      <p>{description}</p>
      {children}
    </div>
    </Localize>
  );
}
export function Workspace({ role }: { role: string }) {
  const segments = usePathname().split("/").filter(Boolean);
  if (role === "admin" && segments[1] === "guest") return null;
  if (segments[1] === "guest") return <GuestWorkspace role={role} />;
  return <AuthenticatedWorkspace role={role} />;
}

function AuthenticatedWorkspace({ role }: { role: string }) {
  const router = useRouter();
  const path = usePathname().split("/").filter(Boolean).slice(1).map(decodeURIComponent);
  const route = path.join("/");
  const searchParams = useSearchParams();
  const { locale } = useI18n();
  const [load, setLoad] = useState<WorkspaceLoad>({ scope: "", pending: false, data: {}, errors: {} }),
    [hasSession, setHasSession] = useState(false),
    [selectedPatient, setSelectedPatient] = useState(""),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [menu, setMenu] = useState(false),
    [filter, setFilter] = useState(""),
    [medicineMatch, setMedicineMatch] = useState(""),
    [category, setCategory] = useState("ALL"),
    [year, setYear] = useState("ALL"),
    [code, setCode] = useState(""),
    [openRecord, setOpenRecord] = useState<{ scope: string; id: string } | null>(null),
    [modal, setModal] = useState<{ selection: typeof openRecord; record: RecordItem } | null>(null);
  const { sidebarRef, toggleRef, close: closeMenu } = useSidebarDrawer(menu, setMenu);
  const patientFromUrl = role === "doctor" || role === "pharmacy"
    ? (path[0] === "patients" && path[1]) || searchParams.get("patientId")
    : null;
  const patientId = patientFromUrl || selectedPatient;
  const plan = workspacePlan(role, route, patientId);
  const scope = JSON.stringify([role, route, patientId]);
  const current = load.scope === scope ? load : undefined;
  const user = current?.session?.user;
  const profile = current?.session?.profile ?? {};
  const { access, records: recordList, detail: recordDetail, admin } = current?.data ?? {};
  const records = recordList?.records ?? [];
  const requests = access?.requests ?? [];
  const grants = access?.grants ?? [];
  const detail = recordDetail?.record;
  const workerOnline = (recordDetail?.worker ?? recordList?.worker)?.online ?? true;
  const selectedRecord = openRecord?.scope === scope ? openRecord : null;
  const openedRecord = user && selectedRecord && modal?.selection === selectedRecord ? modal.record : null;
  const section = path[0] || "dashboard";
  const nav =
    role === "patient"
      ? patientNav
      : role === "doctor"
        ? doctorNav
        : role === "pharmacy"
          ? pharmacyNav
          : adminNav;
  const title =
    nav.find((n) => n[1] === path.join("/"))?.[0] ||
    ((section === "consult" && path[1] === "call") ||
    (section === "consultations" && path[1])
      ? "Video consultation"
      : section === "records"
        ? "Medical record"
        : section === "patients"
          ? "Patient workspace"
          : nav.find((n) => n[1] === section)?.[0] || "Overview");
  const target = role === "patient" ? user?._id : patientId;
  const suffix = target ? "?patientId=" + encodeURIComponent(target) : "";
  const controller = useRef<AbortController | null>(null);
  const accountId = useRef("");
  const activeRoute = useRef<string | null>(null);
  const redirecting = useRef(false);
  const clearPrivateState = useCallback(() => {
    controller.current?.abort();
    accountId.current = "";
    setHasSession(false);
    setLoad({ scope, pending: false, data: {}, errors: {} });
    setSelectedPatient("");
    setOpenRecord(null);
    setModal(null);
    setCode("");
    setNotice("");
    setError("");
    setFilter("");
    setMedicineMatch("");
    setCategory("ALL");
    setYear("ALL");
  }, [scope]);
  const redirect = useCallback((url: string) => {
    redirecting.current = true;
    clearPrivateState();
    router.replace(url);
  }, [clearPrivateState, router]);
  const reportError = useCallback((error: unknown) => {
    if (activeRoute.current !== scope || redirecting.current) return;
    if (error instanceof ApiError && error.status === 401) redirect("/login");
    else setError((error as Error).message);
  }, [redirect, scope]);
  const refresh = useCallback(async () => {
    if (activeRoute.current !== scope || redirecting.current) return;
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setError("");
    setLoad({ scope, pending: true, data: {}, errors: {} });
    const update = (apply: (previous: WorkspaceLoad) => WorkspaceLoad) =>
      setLoad((previous) => previous.scope === scope ? apply(previous) : previous);
    await loadWorkspace<WorkspaceSession>({
      role, route, patientId, signal: request.signal, read: readWorkspace,
      onSession: (session) => {
        if (accountId.current && accountId.current !== session.user._id) {
          redirecting.current = true;
          clearPrivateState();
          window.location.reload();
          return;
        }
        accountId.current = session.user._id;
        setHasSession(true);
        update((previous) => ({ ...previous, session }));
      },
      onData: (resource, data) => update((previous) => ({
        ...previous, data: { ...previous.data, [resource]: data },
      })),
      onError: (error, resource) => update((previous) => ({
        ...previous, errors: { ...previous.errors, [resource ?? "session"]: (error as Error).message },
      })),
      onRedirect: redirect,
      onSettled: () => {
        if (controller.current === request && !request.signal.aborted)
          update((previous) => ({ ...previous, pending: false }));
      },
    });
  }, [clearPrivateState, patientId, redirect, role, route, scope]);
  useEffect(() => {
    activeRoute.current = scope;
    let cancelled = false;
    queueMicrotask(() => { if (!cancelled) void refresh(); });
    return () => {
      cancelled = true;
      activeRoute.current = null;
      controller.current?.abort();
    };
  }, [refresh, scope]);
  const pollResource = detail && isPendingRecord(detail) ? "detail"
    : recordList?.records.some(isPendingRecord) ? "records" : null;
  const pollEndpoint = pollResource === "detail" ? "records/" + encodeURIComponent(plan.detail) + suffix : "records" + suffix;
  useEffect(() => {
    if (!pollResource || current?.pending) return;
    const request = new AbortController();
    const loadedBy = controller.current;
    const active = () => !request.signal.aborted && controller.current === loadedBy;
    let delay = pollResource === "detail" ? 1500 : 3000;
    const maxDelay = pollResource === "detail" ? 5000 : 15000;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (document.visibilityState === "visible") {
        try {
          const result = await readWorkspace(pollEndpoint, request.signal);
          if (active()) setLoad((previous) => previous.scope === scope
            ? { ...previous, data: { ...previous.data, [pollResource]: result }, errors: { ...previous.errors, [pollResource]: undefined } }
            : previous);
        } catch (error) {
          if (!active()) return;
          if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
            if (error.status === 401) reportError(error);
            else {
              setLoad((previous) => previous.scope === scope ? {
                ...previous,
                data: { ...previous.data, [pollResource]: undefined },
                errors: { ...previous.errors, [pollResource]: error.message },
              } : previous);
              setOpenRecord(null);
              setModal(null);
            }
            return;
          }
          setLoad((previous) => previous.scope === scope ? {
            ...previous, errors: { ...previous.errors, [pollResource]: (error as Error).message },
          } : previous);
        }
      }
      if (!active()) return;
      delay = Math.min(maxDelay, Math.round(delay * 1.4));
      timer = setTimeout(tick, delay);
    };
    timer = setTimeout(tick, delay);
    return () => { request.abort(); clearTimeout(timer); };
  }, [current?.pending, pollEndpoint, pollResource, reportError, scope]);
  useEffect(() => {
    if (!selectedRecord || !user?._id) return;
    const request = new AbortController();
    queueMicrotask(async () => {
      if (request.signal.aborted) return;
      try {
        const result = await readWorkspace("records/" + encodeURIComponent(selectedRecord.id) + suffix, request.signal);
        if (!request.signal.aborted) setModal({ selection: selectedRecord, record: result.record });
      } catch (error) {
        if (!request.signal.aborted) {
          setOpenRecord(null);
          reportError(error);
        }
      }
    });
    return () => request.abort();
  }, [reportError, selectedRecord, suffix, user?._id]);
  function selectPatient(id: string) {
    setSelectedPatient(id);
    if (patientFromUrl) router.push("/" + role + "/history" + (id ? "?patientId=" + encodeURIComponent(id) : ""));
  }
  async function action(
    work: () => Promise<unknown>,
    message = "Saved successfully",
    refreshAfter = true,
  ) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
      if (activeRoute.current === scope && refreshAfter) {
        await refresh();
        if (activeRoute.current === scope && accountId.current) setNotice(message);
      }
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  }
  const filtered = records.filter(
    (r) =>
      (category === "ALL" || r.category === category) &&
      (year === "ALL" || r.reportDate?.startsWith(year)) &&
      [r.title, r.filename, r.category]
        .join(" ")
        .toLowerCase()
        .includes(filter.toLowerCase()),
  );
  const activeGrants = grants.filter(
    (g) => !g.revokedAt && new Date(g.expiresAt) > new Date(),
  );
  const aiPermissionMissing =
    ["doctor", "pharmacy"].includes(role) &&
    !!patientId &&
    !activeGrants.some(
      (g) =>
        g.patientId === patientId &&
        g.capabilities.includes("QUERY_MEDICAL_HISTORY"),
    );
  function recordsTable(list: RecordItem[]) {
    if (plan.records && !recordList)
      return current?.pending && !current.errors.records ? <SectionLoading /> : null;
    return list.length ? (
      <div className="table-wrap">
        <table className="records-table">
          <thead>
            <tr>
              <th>Document</th>
              <th>Report date</th>
              <th>Created / uploaded</th>
              <th>Category</th>
              <th>Processing</th>
              <th>Extraction</th>
              <th>Review</th>
              <th className="actions-cell">Actions</th>
            </tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={r._id}>
                <td>
                  <Link
                    className="record-name"
                    href={
                      role === "patient" ? "/patient/records/" + r._id : "#"
                    }
                    onClick={
                      role === "doctor" || role === "pharmacy"
                        ? (e) => {
                            e.preventDefault();
                            setOpenRecord({ scope, id: r._id });
                          }
                        : undefined
                    }
                  >
                    <span className="report-icon">
                      <FileText size={18} />
                    </span>
                    <span>
                      <strong className="medical-value">{displayTitle(r)}</strong>
                      <small className="medical-value">
                        {recordTypeLabel(r)}
                        {r.authorName
                          ? ` · ${r.pharmacyEncounter ? "Staff: " : ""}${r.authorName}`
                          : ""}
                        {r.organizationName
                          ? ` · ${r.documentSource === "PHARMACY_UPLOAD" ? "Pharmacy upload" : "Pharmacy"}: ${r.organizationName}`
                          : ""}
                      </small>
                    </span>
                  </Link>
                </td>
                <td data-label="Report date">{formatReportDate(r.reportDate) ?? "Report date not available — review required"}</td>
                <td data-label="Created / uploaded">{formatUploadTime(r.createdAt) ?? "Date not recorded"}</td>
                <td data-label="Category">
                  <span className="badge">
                    {r.category === "PHARMACY_ENCOUNTER" ||
                    r.category === "MEDICINE_DISPENSING"
                      ? recordTypeLabel(r)
                      : label(r.category)}
                  </span>
                </td>
                <td data-label="Processing">
                  <span
                    className={
                      "badge " +
                      (r.category === "PHARMACY_ENCOUNTER" ||
                      r.category === "MEDICINE_DISPENSING"
                        ? "good"
                        : statusBadgeClass(r.status))
                    }
                  >
                    {r.category === "PHARMACY_ENCOUNTER" ||
                    r.category === "MEDICINE_DISPENSING"
                      ? "Recorded"
                      : label(r.status)}
                  </span>
                </td>
                <td data-label="Extraction">
                  <span className="badge">
                    {r.category === "PHARMACY_ENCOUNTER" ||
                    r.category === "MEDICINE_DISPENSING"
                      ? "No OCR required"
                      : label(r.extractionState || "pending")}
                  </span>
                </td>
                <td data-label="Review">
                  <span
                    className={
                      "badge " + verificationBadgeClass(r.verification)
                    }
                  >
                    {label(r.verification)}
                  </span>
                </td>
                <td className="actions-cell" data-label="Actions">
                  <span className="row-actions">
                    {role === "patient" && (
                      <Link
                        aria-label={translate("Open", locale) + " " + r.filename}
                        href={"/patient/records/" + r._id}
                      >
                        <Eye size={17} />
                      </Link>
                    )}
                    {r.fileId && (
                      <a
                        aria-label={
                          translate("Download", locale) + " " + r.filename
                        }
                        href={originalFileUrl(r._id)}
                      >
                        <Download size={17} />
                      </a>
                    )}
                    {role === "patient" &&
                      ["FAILED", "UPLOADED", "QUEUED"].includes(r.status) && (
                        <button
                          aria-label={
                            translate("Retry processing", locale) +
                            " " +
                            r.filename
                          }
                          title="Retry processing"
                          disabled={busy}
                          onClick={() =>
                            void action(
                              () => api("records/" + r._id + "/retry", "POST"),
                              "Queued for processing",
                            )
                          }
                        >
                          <RotateCcw size={17} />
                        </button>
                      )}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ) : (
      <Empty
        title="Your story starts with a record"
        description="Upload a medical report to keep it organized and build your timeline."
      >
        {role === "patient" && (
          <Button asChild>
            <Link href="/patient/records/upload">
              <Plus size={16} /> Upload a report
            </Link>
          </Button>
        )}
      </Empty>
    );
  }

  function filters() {
    return (
      <div className="filters">
        <label className="search-input">
          <Search size={17} />
          <input
            aria-label="Search records"
            placeholder="Search your records…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>
        <select
          aria-label="Filter by category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          {[
            "ALL",
            "LAB",
            "PRESCRIPTION",
            "CLINICAL_NOTE",
            "DIAGNOSTIC",
            "OTHER",
          ].map((v) => (
            <option key={v} value={v}>
              {v === "ALL" ? "All categories" : label(v)}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by year"
          value={year}
          onChange={(e) => setYear(e.target.value)}
        >
          <option value="ALL">All years</option>
          {Array.from(
            new Set(
              records.flatMap((r) =>
                r.reportDate ? [r.reportDate.slice(0, 4)] : [],
              ),
            ),
          )
            .sort()
            .reverse()
            .map((y) => (
              <option key={y}>{y}</option>
            ))}
        </select>
      </div>
    );
  }
  const requiredResource = plan.admin ? "admin" : plan.detail ? "detail" : null;
  const waitingForPage = !current || (current.pending && (
    !user || (requiredResource && !current.data[requiredResource] && !current.errors[requiredResource])
  ));
  const pageFailed = requiredResource && current?.errors[requiredResource];
  return (
    <Localize>
    <div
      className={
        "app-layout" +
        (menu ? " drawer-open" : "") +
        (role === "patient" && section === "dashboard" ? " patient-dashboard-layout" : "")
      }
    >
      <button
        type="button"
        className={"sidebar-backdrop " + (menu ? "visible" : "")}
        aria-label={locale === "bn" ? "নেভিগেশন বন্ধ করুন" : "Close navigation"}
        aria-hidden={!menu}
        tabIndex={-1}
        onClick={closeMenu}
      />
      <aside
        ref={sidebarRef}
        id="workspace-navigation"
        className={"sidebar " + (menu ? "visible" : "")}
        role={menu ? "dialog" : undefined}
        aria-modal={menu || undefined}
        aria-label={locale === "bn" ? "ওয়ার্কস্পেস নেভিগেশন" : "Workspace navigation"}
      >
        <Brand />
        <div className="workspace-label">{role.toUpperCase()} WORKSPACE</div>
        <nav aria-label={locale === "bn" ? "ওয়ার্কস্পেস বিভাগসমূহ" : "Workspace sections"}>
          {nav.map(([name, url, Icon]) => (
            <Link
              key={url}
              href={"/" + role + "/" + url}
              className={path.join("/") === url ? "active" : ""}
              onClick={closeMenu}
            >
              <Icon size={18} />
              {name}
              {["doctor-access", "requests", "patients"].includes(url) &&
                requests.some((r) => r.status === "PENDING") && (
                  <span className="nav-dot" />
                )}
            </Link>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="privacy-note">
            <ShieldCheck size={19} />
            <span>
              Your history.
              <br />
              <strong>Your permission.</strong>
            </span>
          </div>
          <button
            onClick={() =>
              void action(async () => {
                await api("auth/logout", "POST");
                redirect("/login");
              }, "Signed out", false)
            }
          >
            <LogOut size={17} /> Sign out
          </button>
          <small>Controlled MVP · Synthetic data</small>
        </div>
      </aside>
      <div className="workspace-main">
        <header className="app-header">
          <div>
            <button
              ref={toggleRef}
              type="button"
              className="mobile-toggle"
              aria-label="Toggle menu"
              aria-controls="workspace-navigation"
              aria-expanded={menu}
              onClick={() => setMenu((isOpen) => !isOpen)}
            >
              {menu ? <X /> : <Menu />}
            </button>
            <span>Workspace</span>
            <span className="breadcrumb">/</span>
            <strong>{title}</strong>
          </div>
          <div>
            {role === "patient" && hasSession && <NotificationBell />}
            <LocaleSwitcher />
            <span className="private-label">
              <LockIcon /> Private workspace
            </span>
            <span className="avatar">{user?.name.slice(0, 1) || "S"}</span>
            <span className="header-user">
              <span translate="no">{user?.name}</span>
              <small>
                {role === "doctor" || role === "pharmacy"
                  ? label(user?.professionalStatus || "pending")
                  : label(role)}
              </small>
            </span>
          </div>
        </header>
        <main className="workspace-content">
          <div className="page-heading">
            <div>
              <span className="section-kicker">
                {role === "patient"
                  ? "YOUR HEALTH, CONNECTED"
                  : role === "doctor"
                    ? "CARE WITH CONTEXT"
                    : role === "pharmacy"
                      ? "PHARMACY WORKSPACE"
                      : "PLATFORM OPERATIONS"}
              </span>
              <h1>
                {section === "dashboard" && role === "patient"
                  ? <>
                      {locale === "bn" ? "আবার স্বাগতম, " : "Welcome back, "}
                      <span className="medical-value">
                        {user?.name.split(" ")[0] || (locale === "bn" ? "আপনি" : "there")}
                      </span>
                      .
                    </>
                  : title}
              </h1>
              {!(role === "patient" && section === "dashboard") && (
              <p>
                {role === "patient" && section === "medications"
                  ? "See today's medicines, add new ones, and get reminders."
                  : role === "patient" && section === "pulse"
                    ? "Explore a simulated wellness experience. No camera or sensor is used."
                    : role === "patient" && section === "consult"
                      ? "Book a video consultation with a BMDC-verified doctor."
                      : role === "patient" && section === "pharmacy"
                        ? "Explore fictional pharmacies and preview medicine requests."
                        : role === "doctor" && section === "appointments"
                          ? "Set your availability and manage appointment requests."
                          : role === "doctor" && section === "consultations"
                            ? "Join scheduled video consultations."
                            : role === "pharmacy" && section === "orders"
                              ? "Manage synthetic requests and order previews."
                              : role === "pharmacy" && section === "inventory"
                                ? "Preview generic medicine availability using synthetic stock."
                                : role === "patient"
                  ? "A clearer picture of your medical history, all in one place."
                  : role === "doctor"
                    ? "Patient-authorized records and outpatient care."
                    : role === "pharmacy"
                      ? "Support patients with safer, more informed care using only the access they approve."
                      : "Manage accounts and operations without accessing clinical records."}
              </p>
              )}
            </div>
            <Button
              variant="outline"
              size="small"
              onClick={() => {
                if (role === "patient" && section === "dashboard")
                  window.dispatchEvent(new Event("patient-dashboard-refresh"));
                void refresh();
              }}
            >
              <RefreshCw size={15} /> Refresh
            </Button>
          </div>
          {[error, ...Object.values(current?.errors ?? {})].filter(Boolean).map((message, index) => (
            <div role="alert" className="error" key={index}>{message}</div>
          ))}
          {notice && (
            <div role="status" className="notice">
              {notice}
            </div>
          )}
          {!hasSession && waitingForPage ? (
            <div className="panel loading">Loading your workspace…</div>
          ) : waitingForPage ? (
            <SectionLoading />
          ) : (
            user && (
              <>
                {["doctor", "pharmacy"].includes(role) && (
                  <>
                    {user.professionalStatus !== "APPROVED" && (
                      <div className="notice">
                        {role === "pharmacy" ? "Pharmacy" : "Professional"}{" "}
                        review: {label(user.professionalStatus)}. Patient
                        access is available only after admin approval.
                      </div>
                    )}
                    {role === "doctor" && (
                      <div className="notice">
                        {profile.bmdcVerification?.status === "VERIFIED" &&
                        user.professionalStatus === "APPROVED" ? (
                          <>
                            BMDC registration manually verified on{" "}
                            {dhakaDate(profile.bmdcVerification.decidedAt)}.
                          </>
                        ) : profile.bmdcVerification?.status === "REJECTED" ? (
                          <>
                            Your BMDC registration was rejected.
                            {profile.bmdcVerification.reason
                              ? ` Reason: ${profile.bmdcVerification.reason}`
                              : ""}
                          </>
                        ) : (
                          "Your BMDC registration is waiting for manual verification by an administrator. Telemedicine consultations and digital prescriptions stay disabled until it is verified and your account is approved."
                        )}
                      </div>
                    )}
                    {plan.access && (
                      <div className="patient-selector">
                        <label>
                          {role === "pharmacy"
                            ? "Authorized patient workspace"
                            : "Patient workspace"}
                          <select
                            value={patientId}
                            disabled={!access}
                            onChange={(e) => selectPatient(e.target.value)}
                          >
                            <option value="">Choose an authorized patient</option>
                            {Array.from(
                              new Set(activeGrants.map((g) => g.patientId)),
                            ).map((id) => (
                              <option key={id} value={id}>
                                Patient {id.slice(-8)}
                              </option>
                            ))}
                          </select>
                        </label>
                        <span>{!access && current?.pending ? "Loading…" : "Only active grants are listed."}</span>
                      </div>
                    )}
                  </>
                )}
                {pageFailed ? null : role === "admin" &&
                  !["settings", "profile"].includes(section) ? (
                  admin && <AdminPanel
                    section={section}
                    user={user}
                    data={admin}
                    onError={reportError}
                    onChange={refresh}
                  />
                ) : role === "patient" && section === "medications" ? (
                  <MedicationsModule />
                ) : role === "patient" && section === "pulse" ? (
                  <PulseModule />
                ) : role === "patient" &&
                  section === "consult" &&
                  path[1] === "call" &&
                  path[2] ? (
                  <ConsultationRoom
                    appointmentId={path[2]}
                    waitingFor="doctor"
                    onExit={() => router.push("/patient/consult")}
                  />
                ) : role === "patient" && section === "consult" ? (
                  <PatientConsult />
                ) : role === "patient" && section === "pharmacy" ? (
                  <PharmacyModule />
                ) : role === "doctor" && section === "appointments" ? (
                  <DoctorAppointments
                    doctorId={user._id}
                    verified={
                      user.professionalStatus === "APPROVED" &&
                      profile.bmdcVerification?.status === "VERIFIED"
                    }
                  />
                ) : role === "doctor" &&
                  section === "consultations" &&
                  path[1] ? (
                  <DoctorConsultationCall appointmentId={path[1]} />
                ) : role === "doctor" && section === "consultations" ? (
                  <DoctorConsultations
                    verified={
                      user.professionalStatus === "APPROVED" &&
                      profile.bmdcVerification?.status === "VERIFIED"
                    }
                  />
                ) : role === "pharmacy" && section === "orders" ? (
                  <PharmacyOrders />
                ) : role === "pharmacy" && section === "inventory" ? (
                  <PharmacyInventory />
                ) : section === "settings" ? (
                  <div className="panel narrow-panel">
                    <h2>Account security</h2>
                    <p>
                      Changing your password signs out all current sessions.
                    </p>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const body = Object.fromEntries(
                          new FormData(e.currentTarget),
                        );
                        void action(async () => {
                          await api("auth/password", "POST", body);
                          redirect("/login");
                        }, undefined, false);
                      }}
                    >
                      <label>
                        Current password
                        <input
                          name="currentPassword"
                          type="password"
                          required
                          autoComplete="current-password"
                        />
                      </label>
                      <label>
                        New password
                        <input
                          name="password"
                          type="password"
                          minLength={12}
                          required
                          autoComplete="new-password"
                        />
                      </label>
                      <Button disabled={busy}>Change password</Button>
                    </form>
                    <hr />
                    <p>
                      Phone ownership: <strong>Unverified</strong>. Phone-number
                      changes are not supported in this controlled MVP.
                    </p>
                  </div>
                ) : section === "profile" ? (
                  <div className="panel narrow-panel">
                    <h2>Your profile</h2>
                    <div className="id-card">
                      <small>YOUR PERMANENT SHEBAMED ID</small>
                      <strong>{user.shebamedId}</strong>
                      <button
                        aria-label="Copy ShebaMed ID"
                        onClick={() =>
                          void navigator.clipboard
                            .writeText(user.shebamedId)
                            .then(() => setNotice("ID copied"))
                        }
                      >
                        <Copy size={17} />
                      </button>
                    </div>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void action(() =>
                          api(
                            "profile",
                            "PATCH",
                            Object.fromEntries(new FormData(e.currentTarget)),
                          ),
                        );
                      }}
                    >
                      <label>
                        Full name
                        <input name="name" defaultValue={user.name} required />
                      </label>
                      <label>
                        Mobile number
                        <input value={user.phoneE164} readOnly />
                      </label>
                      <p className="notice field-note">
                        Phone ownership unverified · Joined{" "}
                        {date(user.createdAt)}
                      </p>
                      {role === "patient" && (
                        <>
                          <label>
                            Date of birth (optional)
                            <input
                              name="dateOfBirth"
                              type="date"
                              defaultValue={profile.dateOfBirth || ""}
                            />
                          </label>
                          <label>
                            Gender (optional)
                            <input
                              name="gender"
                              defaultValue={profile.gender || ""}
                            />
                          </label>
                        </>
                      )}
                      {role === "pharmacy" && (
                        <>
                          <label>
                            Pharmacy name
                            <input
                              name="pharmacyName"
                              required
                              defaultValue={profile.pharmacyName || ""}
                            />
                          </label>
                          <label>
                            License / registration number
                            <input
                              name="registrationNumber"
                              required
                              defaultValue={profile.registrationNumber || ""}
                            />
                          </label>
                          <label>
                            Pharmacy address
                            <input
                              name="address"
                              required
                              defaultValue={profile.address || ""}
                            />
                          </label>
                          <label>
                            Registration details
                            <textarea
                              name="credentialDetails"
                              required
                              defaultValue={profile.credentialDetails || ""}
                            />
                          </label>
                          <p className="notice">
                            Saving pharmacy registration details requires
                            administrator re-verification.
                          </p>
                        </>
                      )}
                      <Button disabled={busy}>Save profile</Button>
                    </form>
                  </div>
                ) : section === "dashboard" ? (
                  <>
                    {role === "pharmacy" && (
                      <section className="panel pharmacy-summary">
                        <div>
                          <span className="section-kicker">
                            PHARMACY PROFILE
                          </span>
                          <h2>{profile.pharmacyName || "Pharmacy"}</h2>
                          <p>
                            {profile.address || "Address not recorded"}
                            {profile.registrationNumber
                              ? " · License " + profile.registrationNumber
                              : ""}
                          </p>
                        </div>
                        <span
                          className={
                            "badge " +
                            (user.professionalStatus === "APPROVED"
                              ? "good"
                              : "neutral")
                          }
                        >
                          {user.professionalStatus === "APPROVED"
                            ? "Verified"
                            : label(user.professionalStatus)}
                        </span>
                      </section>
                    )}
                    {role === "patient" && (
                      <PatientDashboard
                        key={user._id}
                        patientId={user._id}
                        patientName={user.name}
                        shebamedId={user.shebamedId}
                      />
                    )}
                    <div className="stat-grid">
                      {(role === "patient"
                        ? [
                            [FolderHeart, records.length, "Total records"],
                            [
                              FlaskConical,
                              records.filter((r) => r.category === "LAB")
                                .length,
                              "Lab reports",
                            ],
                            [
                              FileText,
                              records.filter(
                                (r) => r.category === "PRESCRIPTION",
                              ).length,
                              "Prescriptions",
                            ],
                            [
                              ClipboardList,
                              records.filter(
                                (r) => r.category === "CLINICAL_NOTE",
                              ).length,
                              "Clinical notes",
                            ],
                          ]
                        : role === "pharmacy"
                          ? [
                              [
                                Users,
                                new Set(activeGrants.map((g) => g.patientId))
                                  .size,
                                "Authorized patients",
                              ],
                              [
                                ShieldCheck,
                                requests.filter((r) => r.status === "PENDING")
                                  .length,
                                "Pending access requests",
                              ],
                              [
                                UploadCloud,
                                records.filter(
                                  (r) =>
                                    r.documentSource === "PHARMACY_UPLOAD",
                                ).length,
                                "Uploaded records",
                              ],
                              [
                                Pill,
                                records.filter(
                                  (r) =>
                                    r.category === "MEDICINE_DISPENSING",
                                ).length,
                                "Dispensing records",
                              ],
                            ]
                          : [
                            [
                              Users,
                              new Set(activeGrants.map((g) => g.patientId))
                                .size,
                              "Authorized patients",
                            ],
                            [
                              ShieldCheck,
                              requests.filter((r) => r.status === "PENDING")
                                .length,
                              "Pending requests",
                            ],
                            [Clock3, activeGrants.length, "Active permissions"],
                            [
                              FileText,
                              records.length,
                              "Selected patient records",
                            ],
                          ]
                      ).map(([Icon, count, name]) => {
                        const I = Icon as typeof FileText;
                        return (
                          <div className="stat-card" key={String(name)}>
                            <span className="round-icon">
                              <I size={20} />
                            </span>
                            <span className="stat-number">{
                              ((I === ShieldCheck || I === Users || I === Clock3) && plan.access && !access) ||
                              ((I !== ShieldCheck && I !== Users && I !== Clock3) && plan.records && !recordList)
                                ? "—" : String(count)
                            }</span>
                            <small>{String(name)}</small>
                          </div>
                        );
                      })}
                    </div>
                    {role !== "patient" && (
                      <div className="dashboard-grid">
                      <section className="panel">
                        <div className="panel-heading">
                          <div>
                            <h2>
                              {role === "pharmacy"
                                ? "Authorized patient records"
                                : "Recent records"}
                            </h2>
                            <p>
                              {role === "pharmacy"
                                ? "Only records covered by a current patient permission are shown."
                                : "Your latest additions, with their original sources."}
                            </p>
                          </div>
                          <Link
                            className="arrow-link"
                            href={
                              "/" +
                              role +
                              "/" +
                              (role === "patient" ? "records" : "history")
                            }
                          >
                            View all <ArrowUpRight size={16} />
                          </Link>
                        </div>
                        {recordsTable(
                          [...records]
                            .sort((a, b) =>
                              b.createdAt.localeCompare(a.createdAt),
                            )
                            .slice(0, 5),
                        )}
                      </section>
                      <aside className="dashboard-side">
                        <div className="id-card">
                          <span className="id-mark">
                            <ShieldCheck size={22} /> SHEBAMED ID
                          </span>
                          <strong className="medical-value">{user.name}</strong>
                          <code>{user.shebamedId}</code>
                          <div>
                            <span>{role.toUpperCase()}</span>
                            <button
                              aria-label="Copy ID"
                              onClick={() =>
                                void navigator.clipboard
                                  .writeText(user.shebamedId)
                                  .then(() => setNotice("ID copied"))
                              }
                            >
                              <Copy size={15} />
                            </button>
                          </div>
                        </div>
                        <div className="panel tip-card">
                          <MessageSquare size={23} />
                          <h3>
                            {role === "pharmacy"
                              ? "A question about the authorized history?"
                              : "A question about your history?"}
                          </h3>
                          <p>
                            Find a previous test or report, with evidence you
                            can open.
                          </p>
                          <Link href={"/" + role + "/ai-assistant"}>
                            Ask your medical memory <ArrowRightIcon />
                          </Link>
                        </div>
                      </aside>
                      </div>
                    )}
                    {role !== "patient" && <div className="quick-actions">
                      <Link
                        href={
                          "/" +
                          role +
                          "/" +
                          (role === "patient" ? "records/upload" : "upload")
                        }
                      >
                        <UploadCloud />
                        <span>
                          <strong>
                            {role === "pharmacy"
                              ? "Upload an authorized patient record"
                              : "Bring your reports together"}
                          </strong>
                          <small>Upload a PDF or image</small>
                        </span>
                        <ArrowUpRight />
                      </Link>
                      <Link
                        href={
                          "/" +
                          role +
                          "/" +
                          (role === "patient" ? "doctor-access" : "requests")
                        }
                      >
                        <ShieldCheck />
                        <span>
                          <strong>
                            {role === "patient"
                              ? "Share with your doctor or pharmacy"
                              : "Request patient permission"}
                          </strong>
                          <small>Controlled, time-limited access</small>
                        </span>
                        <ArrowUpRight />
                      </Link>
                    </div>}
                  </>
                ) : (section === "records" && path[1] === "upload") ||
                  section === "upload" ? (
                  <UploadPanel
                    target={target}
                    disabled={
                      busy ||
                      (role === "pharmacy" &&
                        user.professionalStatus !== "APPROVED")
                    }
                    onError={reportError}
                    onUploaded={role === "patient" ? (ids) => {
                      if (activeRoute.current === scope) router.push("/patient/records/" + ids[0] +
                        (ids.length > 1 ? "?batch=" + ids.join(",") : ""));
                    } : undefined}
                  />
                ) : detail ? (
                  <DocumentDetail
                    record={detail}
                    busy={busy}
                    workerOnline={workerOnline}
                    canReview={role === "patient"}
                    relatedUploadIds={role === "patient" ? (searchParams.get("batch") ?? "").split(",")
                      .filter((id) => /^[a-f0-9]{24}$/.test(id)).slice(0, 15) : []}
                    backHref={
                      "/" +
                      role +
                      "/" +
                      (role === "patient" ? "records" : "history") +
                      suffix
                    }
                    onSave={(data) =>
                      action(() =>
                        api("records/" + detail._id + "/review", "POST", data),
                      )
                    }
                    onRetry={() =>
                      action(
                        () => api("records/" + detail._id + "/retry", "POST"),
                        "Retry requested",
                      )
                    }
                  />
                ) : ["doctor-access", "requests", "patients"].includes(
                    section,
                  ) && !path[1] ? (
                  <>
                    <div className="panel">
                      <div className="panel-heading">
                        <div>
                          <h2>
                            {role === "patient"
                              ? "You decide who gets access."
                              : "Request patient-authorized access."}
                          </h2>
                          <p>
                            {role === "patient"
                              ? "Create a single-use code, valid for 10 minutes. A code only starts a request."
                              : "Ask the patient for a sharing code. They must approve the request and its permissions."}
                          </p>
                        </div>
                      </div>
                      {role === "patient" ? (
                        <>
                          <Button
                            disabled={busy}
                            onClick={() =>
                              void action(async () => {
                                const r = await api("access/code", "POST");
                                setCode(r.code);
                              }, "Sharing code created")
                            }
                          >
                            <Plus size={17} /> Create sharing code
                          </Button>
                          {code && (
                            <div className="share-code">
                              <code>{code}</code>
                              <button
                                aria-label="Copy sharing code"
                                onClick={() =>
                                  void navigator.clipboard.writeText(code)
                                }
                              >
                                <Copy size={18} />
                              </button>
                              <small>Expires in 10 minutes · Single use</small>
                            </div>
                          )}
                        </>
                      ) : (
                        <form
                          className="inline-form"
                          onSubmit={(e) => {
                            e.preventDefault();
                            const data = Object.fromEntries(
                              new FormData(e.currentTarget),
                            );
                            void action(
                              () => api("access/request", "POST", data),
                              "Request sent. Waiting for the patient.",
                            );
                          }}
                        >
                          <input
                            name="code"
                            aria-label="Sharing code"
                            placeholder="Patient’s sharing code"
                            required
                          />
                          <Button
                            disabled={
                              busy || user.professionalStatus !== "APPROVED"
                            }
                          >
                            Request access
                          </Button>
                        </form>
                      )}
                    </div>
                    <section className="panel">
                      <h2>Access requests</h2>
                      {!access ? (
                        current?.pending && !current.errors.access && <SectionLoading />
                      ) : requests.length ? (
                        requests.map((r) => (
                          <div className="request-row" key={r._id}>
                            <div>
                              <strong>
                                {role === "patient"
                                  ? r.providerRole === "PHARMACY"
                                    ? r.pharmacyName
                                    : r.doctorName
                                  : `Patient ${(r.patientId || "").slice(-8)}`}
                              </strong>
                              <small>
                                {role === "patient" && r.providerRole === "PHARMACY"
                                  ? `${r.pharmacyStaffName || "Pharmacy staff"} · ${r.pharmacyShebamedId || ""}`
                                  : role === "patient"
                                    ? r.doctorShebamedId
                                    : "Access request"}
                                {" · "}
                                {date(r.createdAt)}
                              </small>
                              <span
                                className={
                                  "badge " +
                                  (r.status === "APPROVED"
                                    ? "good"
                                    : r.status === "PENDING"
                                      ? ""
                                      : "bad")
                                }
                              >
                                {label(r.status)}
                              </span>
                            </div>
                            {role === "patient" && r.status === "PENDING" && (
                              <ApprovalForm
                                request={r}
                                records={records}
                                busy={busy}
                                onSubmit={(body) =>
                                  action(
                                    () => api("access/decision", "POST", body),
                                    "Access request updated",
                                  )
                                }
                              />
                            )}
                          </div>
                        ))
                      ) : (
                        <p>No access requests yet.</p>
                      )}
                    </section>
                    <section className="panel">
                      <h2>Permissions</h2>
                      {!access ? (
                        current?.pending && !current.errors.access && <SectionLoading />
                      ) : grants.length ? (
                        grants.map((g) => (
                          <div className="grant-row" key={g._id}>
                            <div>
                              <strong>
                                {role === "patient"
                                  ? g.providerRole === "PHARMACY"
                                    ? g.pharmacyName
                                    : g.doctorName
                                  : "Patient " + g.patientId.slice(-8)}
                              </strong>
                              <small>
                                {label(g.scope)} ·{" "}
                                {g.capabilities.map(label).join(", ")}
                              </small>
                              <span className="grant-status">
                                <span
                                  className={
                                    "badge " +
                                    (g.revokedAt
                                      ? "bad"
                                      : new Date(g.expiresAt) < new Date()
                                        ? "neutral"
                                        : "good")
                                  }
                                >
                                  {g.revokedAt
                                    ? "Revoked"
                                    : new Date(g.expiresAt) < new Date()
                                      ? "Expired"
                                      : "Active"}
                                </span>
                                <span>
                                  {g.revokedAt
                                    ? "Revoked " + timestamp(g.revokedAt)
                                    : new Date(g.expiresAt) < new Date()
                                      ? "Expired " + timestamp(g.expiresAt)
                                      : "Expires " + timestamp(g.expiresAt)}
                                </span>
                              </span>
                            </div>
                            {!g.revokedAt &&
                              new Date(g.expiresAt) > new Date() &&
                              (role === "patient" ? (
                                <Button
                                  variant="outline"
                                  size="small"
                                  disabled={busy}
                                  onClick={() =>
                                    void action(
                                      () =>
                                        api("access/revoke", "POST", {
                                          id: g._id,
                                        }),
                                      "Access revoked",
                                    )
                                  }
                                >
                                  Revoke access
                                </Button>
                              ) : (
                                <Button
                                  variant="outline"
                                  size="small"
                                  onClick={() => {
                                    setSelectedPatient(g.patientId);
                                    router.push(
                                      `/${role}/patients/${g.patientId}/history`,
                                    );
                                  }}
                                >
                                  Open history
                                </Button>
                              ))}
                          </div>
                        ))
                      ) : (
                        <p>No permissions granted yet.</p>
                      )}
                    </section>
                  </>
                ) : section === "ai-assistant" ||
                  path.includes("ai-assistant") ? (
                  plan.access && !access ? (current?.pending && <SectionLoading />) : <AiAssistant
                    suffix={suffix}
                    target={target}
                    disabled={!target}
                    aiPermissionMissing={aiPermissionMissing}
                    role={role}
                    onSessionExpired={() => reportError(new ApiError("Your session has expired", 401))}
                  />
                ) : section === "encounters" || path.includes("encounters") ? (
                  role === "pharmacy" ? (
                    <>
                      <section className="panel">
                        <h2>Related patient tools</h2>
                        <p>
                          Each tool checks its own active patient-approved
                          permission. Selecting a patient does not grant access.
                        </p>
                        <div className="quick-actions">
                          <Link
                            href={"/pharmacy/history" + suffix}
                            aria-disabled={!target}
                          >
                            <Clock3 />
                            <span>
                              <strong>Authorized medical history</strong>
                              <small>Open patient-approved records</small>
                            </span>
                            <ArrowUpRight />
                          </Link>
                          <Link
                            href={"/pharmacy/ai-assistant" + suffix}
                            aria-disabled={!target}
                          >
                            <MessageSquare />
                            <span>
                              <strong>AI Medical Assistant</strong>
                              <small>Ask about authorized history</small>
                            </span>
                            <ArrowUpRight />
                          </Link>
                          <Link
                            href={"/pharmacy/upload" + suffix}
                            aria-disabled={!target}
                          >
                            <UploadCloud />
                            <span>
                              <strong>Upload medical document</strong>
                              <small>Requires separate upload permission</small>
                            </span>
                            <ArrowUpRight />
                          </Link>
                          <Link
                            href={"/pharmacy/dispensing" + suffix}
                            aria-disabled={!target}
                          >
                            <Pill />
                            <span>
                              <strong>Record medicine dispensing</strong>
                              <small>Requires separate dispensing permission</small>
                            </span>
                            <ArrowUpRight />
                          </Link>
                        </div>
                      </section>
                      <div className="panel narrow-panel">
                        <h2>Record pharmacy assistance</h2>
                        <p>
                          Basic support only. This record cannot add a diagnosis
                          or create a prescription.
                        </p>
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            const data = Object.fromEntries(
                              new FormData(e.currentTarget),
                            );
                            void action(
                              () =>
                                api(
                                  "pharmacy/encounters" + suffix,
                                  "POST",
                                  data,
                                ),
                              "Pharmacy encounter added to the patient timeline",
                            );
                          }}
                        >
                          <label>
                            Patient
                            <input
                              value={
                                target ? `Authorized patient ${target.slice(-8)}` : ""
                              }
                              readOnly
                              placeholder="Choose an authorized patient above"
                            />
                          </label>
                          <label>
                            Visit date
                            <input
                              name="visitDate"
                              type="date"
                              required
                              defaultValue={new Date().toISOString().slice(0, 10)}
                            />
                          </label>
                          <label>
                            Pharmacy organization
                            <input
                              value={profile.pharmacyName || ""}
                              readOnly
                            />
                          </label>
                          <label>
                            Patient-reported concern
                            <textarea
                              name="patientReportedConcern"
                              required
                              maxLength={2000}
                            />
                          </label>
                          <label>
                            Relevant history reviewed
                            <textarea
                              name="relevantHistoryReviewed"
                              maxLength={5000}
                            />
                          </label>
                          <label>
                            Basic guidance or service provided
                            <textarea
                              name="guidanceOrService"
                              required
                              maxLength={5000}
                            />
                          </label>
                          <fieldset>
                            <legend>Doctor referral recommended</legend>
                            <label className="checkbox">
                              <input
                                type="radio"
                                name="doctorReferralRecommended"
                                value="YES"
                                required
                              />
                              Yes
                            </label>
                            <label className="checkbox">
                              <input
                                type="radio"
                                name="doctorReferralRecommended"
                                value="NO"
                              />
                              No
                            </label>
                          </fieldset>
                          <label>
                            Notes
                            <textarea name="notes" maxLength={5000} />
                          </label>
                          <Button disabled={busy || !target}>
                            Save pharmacy encounter
                          </Button>
                        </form>
                      </div>
                      <section className="panel">
                        <h2>Previous pharmacy encounters</h2>
                        {recordsTable(
                          records.filter(
                            (record) =>
                              record.category === "PHARMACY_ENCOUNTER",
                          ),
                        )}
                      </section>
                    </>
                  ) : (
                    <div className="panel narrow-panel">
                      <h2>Record an outpatient encounter</h2>
                      <p>
                        Requires separate encounter permission from the patient.
                      </p>
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const data = Object.fromEntries(
                            new FormData(e.currentTarget),
                          );
                          void action(
                            () => api("encounters" + suffix, "POST", data),
                            "Encounter added to the patient timeline",
                          );
                        }}
                      >
                        {[
                          ["date", "Encounter date"],
                          ["organization", "Organization"],
                          ["chiefComplaint", "Chief complaint"],
                          ["notes", "Clinical notes"],
                          ["history", "Relevant history"],
                          ["diagnosis", "Doctor-recorded diagnosis"],
                          ["testOrders", "Test orders"],
                          ["followUp", "Follow-up instructions"],
                        ].map(([key, name]) => (
                          <label key={key}>
                            {name}
                            {key === "date" ? (
                              <input
                                name={key}
                                type="date"
                                required
                                defaultValue={new Date()
                                  .toISOString()
                                  .slice(0, 10)}
                              />
                            ) : (
                              <textarea
                                name={key}
                                required={["chiefComplaint", "notes"].includes(
                                  key,
                                )}
                              />
                            )}
                          </label>
                        ))}
                        <Button disabled={busy || !target}>Save encounter</Button>
                      </form>
                    </div>
                  )
                ) : section === "dispensing" ? (
                  role === "pharmacy" ? (
                    <>
                      <div className="panel narrow-panel">
                        <h2>Medicine dispensing record</h2>
                        <p>
                          Record only medicines actually supplied. Dispensing
                          does not mean the medicine was taken.
                        </p>
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            const data = new FormData(e.currentTarget);
                            void action(
                              () =>
                                api("pharmacy/dispensing" + suffix, "POST", {
                                  ...Object.fromEntries(data),
                                  activeIngredientVerified:
                                    data.get("activeIngredientVerified") ===
                                    "on",
                                }),
                              "Dispensing record added to the patient timeline",
                            );
                          }}
                        >
                          <label>
                            Patient
                            <input
                              value={
                                target ? `Authorized patient ${target.slice(-8)}` : ""
                              }
                              readOnly
                              placeholder="Choose an authorized patient above"
                            />
                          </label>
                          <label>
                            Medicine name
                            <input name="medicineName" required maxLength={160} />
                          </label>
                          <label>
                            Generic / active ingredient (only when verified)
                            <input name="activeIngredient" maxLength={160} />
                          </label>
                          <label className="checkbox">
                            <input name="activeIngredientVerified" type="checkbox" />
                            I verified this active ingredient
                          </label>
                          <label>
                            Strength
                            <input name="strength" maxLength={100} />
                          </label>
                          <label>
                            Quantity supplied
                            <input
                              name="quantitySupplied"
                              required
                              maxLength={100}
                            />
                          </label>
                          <label>
                            Dispensing date
                            <input
                              name="dispensingDate"
                              type="date"
                              required
                              defaultValue={new Date().toISOString().slice(0, 10)}
                            />
                          </label>
                          <label>
                            Prescription reference (optional)
                            <input
                              name="prescriptionReference"
                              maxLength={200}
                            />
                          </label>
                          <Button disabled={busy || !target}>
                            Save dispensing record
                          </Button>
                        </form>
                      </div>
                      <section className="panel">
                        <h2>Medicine history matching</h2>
                        <p>
                          Informational matching only. It does not recommend
                          medicines or approve prescriptions.
                        </p>
                        <label>
                          Search previous medicine records
                          <input
                            value={medicineMatch}
                            onChange={(event) =>
                              setMedicineMatch(event.target.value)
                            }
                            placeholder="Medicine name"
                          />
                        </label>
                        <h3>Previously prescribed</h3>
                        {recordsTable(
                          records.filter(
                            (record) =>
                              record.category === "PRESCRIPTION" &&
                              (!medicineMatch ||
                                `${record.title} ${record.filename} ${record.extracted?.medications.join(" ") || ""} ${record.confirmed?.medications.join(" ") || ""}`
                                  .toLowerCase()
                                  .includes(medicineMatch.toLowerCase())),
                          ),
                        )}
                        <h3>Previously dispensed</h3>
                        {recordsTable(
                          records.filter(
                            (record) =>
                              record.category === "MEDICINE_DISPENSING" &&
                              (!medicineMatch ||
                                `${record.title} ${record.pharmacyDispensing?.medicineName || ""} ${record.pharmacyDispensing?.activeIngredient || ""}`
                                  .toLowerCase()
                                  .includes(medicineMatch.toLowerCase())),
                          ),
                        )}
                        <h3>Patient-reported medicines</h3>
                        <p>
                          No structured patient-reported medicine list is
                          available in this workspace. Prescribed and dispensed
                          records are not treated as patient-reported or
                          consumed.
                        </p>
                      </section>
                    </>
                  ) : (
                    <section className="panel">
                      <h2>Medicine dispensing history</h2>
                      {recordsTable(
                        records.filter(
                          (record) =>
                            record.category === "MEDICINE_DISPENSING",
                        ),
                      )}
                    </section>
                  )
                ) : section === "timeline" ? (
                  <section className="panel">
                    {filters()}
                    <div className="timeline-list">
                      {plan.records && !recordList ? (
                        current?.pending && !current.errors.records && <SectionLoading />
                      ) : filtered.length ? (
                        filtered.map((r) => (
                          <article key={r._id}>
                            <span className="timeline-dot" />
                            <div className="timeline-date">
                              {formatReportDate(r.reportDate) ?? "Report date not available — review required"}
                            </div>
                            <div className="timeline-body">
                              <span className="badge">
                                {recordTypeLabel(r)}
                              </span>
                              <h3>
                                <Link href={"/patient/records/" + r._id}>
                                  {displayTitle(r)}
                                </Link>
                              </h3>
                              <p>
                                {r.pharmacyEncounter
                                  ? `Recorded by ${r.pharmacyEncounter.staffName || r.uploadedByStaffName || r.authorName || "Pharmacy staff"}`
                                  : r.encounter
                                    ? `Recorded by ${r.authorName || "Doctor"}`
                                    : `${label(r.verification)} · ${r.authorName ? "Uploaded" : "Added"}`}{" "}
                                {formatUploadTime(r.createdAt) ?? "Date not recorded"}
                                {r.organizationName
                                  ? ` · ${r.documentSource === "PHARMACY_UPLOAD" ? "Pharmacy upload" : "Pharmacy"}: ${r.organizationName}`
                                  : ""}
                                {r.pharmacyEncounter
                                  ? ` · ${label(r.verification)}`
                                  : ""}
                              </p>
                              {r.fileId && (
                                <a href={originalFileUrl(r._id, true)} target="_blank" rel="noreferrer">
                                  Open original <ArrowUpRight size={15} />
                                </a>
                              )}
                            </div>
                          </article>
                        ))
                      ) : (
                        <Empty
                          title="A timeline takes shape here"
                          description="Your medical report dates will connect your history over time."
                        />
                      )}
                    </div>
                  </section>
                ) : (
                  <section className="panel">
                    <div className="panel-heading">
                      <h2>
                        {section === "doctor-records"
                          ? "Doctor-added records"
                          : "Medical records"}
                      </h2>
                      {role === "patient" && (
                        <Button asChild size="small">
                          <Link href="/patient/records/upload">
                            <Plus size={16} /> Upload
                          </Link>
                        </Button>
                      )}
                    </div>
                    {filters()}
                    {recordsTable(
                      section === "doctor-records"
                        ? filtered.filter(
                            (r) =>
                              r.verification === "CLINICIAN_AUTHORED" ||
                              r.authorName,
                          )
                        : filtered,
                    )}
                  </section>
                )}
              </>
            )
          )}
        </main>
        {user && selectedRecord && !openedRecord && <SectionLoading />}
        {openedRecord && (
          <div className="record-dialog-backdrop">
            <section
              role="dialog"
              aria-modal="true"
              aria-label="Medical record details"
              className="panel record-dialog"
            >
              <Button
                variant="outline"
                size="small"
                onClick={() => { setOpenRecord(null); setModal(null); }}
              >
                Close
              </Button>
              <h2 className="medical-value">{displayTitle(openedRecord)}</h2>
              <p>
                {formatReportDate(openedRecord.reportDate) ?? "Report date not available — review required"} ·{" "}
                {label(openedRecord.verification)}
              </p>
              {openedRecord.encounter ? (
                Object.entries(openedRecord.encounter).map(([k, v]) => (
                  <div key={k}>
                    <strong>{k}</strong>
                    <p>{v || "Not recorded"}</p>
                  </div>
                ))
              ) : openedRecord.pharmacyEncounter ||
                openedRecord.pharmacyDispensing ? (
                <PharmacyRecordDetails
                  record={openedRecord}
                  backHref={"/pharmacy/history" + suffix}
                />
              ) : (
                <>
                  <p>
                    Source: <span className="medical-value">{openedRecord.filename}</span>
                  </p>
                  {(
                    openedRecord.confirmed || openedRecord.extracted
                  )?.observations.map((o, i) => (
                    <p key={i}>
                      {o.test}: {o.result} {o.unit} · Page {o.page}
                    </p>
                  ))}
                </>
              )}
              {openedRecord.fileId && (
                <a
                  className="button primary"
                  href={originalFileUrl(openedRecord._id)}
                >
                  Download original
                </a>
              )}
            </section>
          </div>
        )}
        {role !== "patient" && (
          <footer className="workspace-footer">
            <ShieldCheck size={13} /> Patient-controlled medical memory{" "}
            <span>Controlled MVP · Fictional records only</span>
          </footer>
        )}
      </div>
    </div>
    </Localize>
  );
}
function LockIcon() {
  return <ShieldCheck size={15} />;
}
function ArrowRightIcon() {
  return <ArrowUpRight size={16} />;
}
function UploadPanel({
  target,
  disabled,
  onError,
  onUploaded,
}: {
  target?: string;
  disabled: boolean;
  onError: (error: unknown) => void;
  onUploaded?: (ids: string[]) => void;
}) {
  const { locale } = useI18n();
  const [files, setFiles] = useState<File[]>([]),
    [status, setStatus] = useState(""),
    [progress, setProgress] = useState(0),
    [uploading, setUploading] = useState(false),
    [cameraOpen, setCameraOpen] = useState(false);
  const running = useRef<XMLHttpRequest | null>(null);
  const uploaded = useRef<string[]>([]);
  useEffect(() => () => running.current?.abort(), []);
  async function upload(list: File[]) {
    if (!target) return;
    setUploading(true);
    const ids: string[] = [];
    onError("");
    try {
      for (const file of list) {
        setStatus("Uploading " + file.name);
        setProgress(0);
        const form = new FormData();
        form.set("file", file);
        const id = await new Promise<string>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          running.current = xhr;
          xhr.open("POST", "/api/records/upload?patientId=" + target);
          xhr.timeout = 60000;
          xhr.ontimeout = () => reject(new Error("Request timed out. Please try again."));
          xhr.onabort = () => reject(new DOMException("Upload cancelled", "AbortError"));
          xhr.upload.onprogress = (e) =>
            setProgress(
              e.lengthComputable ? Math.round((e.loaded / e.total) * 100) : 0,
            );
          xhr.onload = () => {
            let result;
            try {
              result = JSON.parse(xhr.responseText);
            } catch {
              reject(new ApiError("Upload failed", xhr.status));
              return;
            }
            if (xhr.status >= 200 && xhr.status < 300 && typeof result.id === "string" && /^[a-f0-9]{24}$/.test(result.id))
              resolve(result.id);
            else reject(new ApiError(result.error || "Upload failed", xhr.status));
          };
          xhr.onerror = () =>
            reject(new Error("Upload interrupted. Try again."));
          xhr.send(form);
        });
        ids.push(id);
      }
      setStatus("Upload complete. OCR processing will start automatically.");
      setFiles([]);
      const completed = [...new Set([...uploaded.current, ...ids])];
      uploaded.current = [];
      if (completed.length) onUploaded?.(completed);
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      onError(e);
      if (ids.length && list[ids.length]) {
        uploaded.current.push(...ids);
        setFiles(list.slice(ids.length));
        setStatus("Some files were uploaded. Retry the remaining files to open the review.");
      }
    } finally {
      running.current = null;
      setUploading(false);
    }
  }
  return (
    <Localize>
    <section className="panel upload-panel">
      <h2>Bring your medical history together.</h2>
      <p>Upload original reports and review the details after processing.</p>
      <div className="upload-tiles">
      <label
        className="dropzone"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          setFiles(Array.from(e.dataTransfer.files));
        }}
      >
        <UploadCloud size={45} />
        <strong>Upload Document</strong>
        <span>or drag files here</span>
        <small>
          PDF, JPG, PNG, WEBP · Default limit 5 MB per file · 10 pages
        </small>
        <input
          aria-label="Select medical reports"
          type="file"
          accept=".pdf,.jpg,.jpeg,.png,.webp"
          multiple
          onChange={(e) => setFiles(Array.from(e.target.files || []))}
        />
      </label>
      <button
        type="button"
        className="camera-tile"
        disabled={disabled || uploading || !target}
        onClick={() => setCameraOpen(true)}
      >
        <Camera size={45} />
        <strong>Open Camera</strong>
        <span>Scan with your camera</span>
      </button>
      </div>
      <CameraCapture
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onCapture={(file) => void upload([file])}
      />
      {files.map((f, i) => (
        <div className="file-preview" key={i}>
          <FileText />
          <span>
            {f.name}
            <small>{(f.size / 1024).toFixed(0)} KB</small>
          </span>
          <button
            aria-label={translate("Remove", locale) + " " + f.name}
            onClick={() => setFiles(files.filter((_, j) => i !== j))}
          >
            <X size={17} />
          </button>
        </div>
      ))}
      <p className="muted-line">
        Scan a prescription, test report or discharge summary. Keep the whole
        page flat, well lit and readable.
      </p>
      <div className="notice">
        By uploading or scanning, you consent to local OCR on our server and
        Groq processing of the extracted text (the image itself is not sent to
        Groq). Use synthetic medical reports only.
      </div>
      <Button
        disabled={!files.length || disabled || uploading || !target}
        onClick={() => void upload(files)}
      >
        <UploadCloud size={17} />
        {uploading ? "Uploading…" : "Upload & process"}
      </Button>
      {uploading && <progress aria-label="Upload progress" max={100} value={progress} />}
      <p role="status">{status}</p>
      <div className="upload-steps">
        <span>1 · Upload or scan</span>
        <span>2 · We read the document</span>
        <span>3 · You review and confirm</span>
      </div>
    </section>
    </Localize>
  );
}
function ApprovalForm({
  request,
  records,
  busy,
  onSubmit,
}: {
  request: RequestItem;
  records: RecordItem[];
  busy: boolean;
  onSubmit: (body: unknown) => Promise<void>;
}) {
  const [scope, setScope] = useState("ALL");
  const pharmacyRequest = request.providerRole === "PHARMACY";
  const availableCapabilities = pharmacyRequest
    ? [
        ["READ_RECORDS", "View authorized medical history and reports"],
        ["QUERY_MEDICAL_HISTORY", "Search authorized history with source citations"],
        ["UPLOAD_PHARMACY_DOCUMENT", "Upload records with separate permission"],
        ["CREATE_PHARMACY_ENCOUNTER", "Record basic pharmacy assistance"],
        ["RECORD_MEDICINE_DISPENSING", "Record medicines actually supplied"],
      ]
    : [
        ["READ_RECORDS", "Open the original reports"],
        ["QUERY_MEDICAL_HISTORY", "Use AI clinical memory over those reports"],
        ["ADD_CLINICAL_DOCUMENT", "Add own notes and documents"],
        ["CREATE_OUTPATIENT_ENCOUNTER", "Write outpatient encounters"],
      ];
  return (
    <Localize>
    <form
      className="approval-form"
      onSubmit={(e) => {
        e.preventDefault();
        const d = new FormData(e.currentTarget);
        void onSubmit({
          requestId: request._id,
          decision: "APPROVE",
          minutes: Number(d.get("minutes")),
          scope,
          documentIds: d.getAll("documentIds"),
          capabilities: d.getAll("capabilities"),
        });
      }}
    >
      <div className="form-row">
        <label>
          Duration
          <select name="minutes">
            <option value="30">30 minutes</option>
            <option value="60">1 hour</option>
          </select>
        </label>
        <label>
          Records
          <select value={scope} onChange={(e) => setScope(e.target.value)}>
            {[
              "ALL",
              "SELECTED",
              "LAB",
              "PRESCRIPTION",
              "CLINICAL_NOTE",
              "PHARMACY_ENCOUNTER",
              "MEDICINE_DISPENSING",
            ].map(
              (s) => (
                <option key={s} disabled={s === "SELECTED" && !records.length}>{s}</option>
              ),
            )}
          </select>
        </label>
      </div>
      {scope === "SELECTED" &&
        records.map((r) => (
          <label className="checkbox" key={r._id}>
            <input name="documentIds" value={r._id} type="checkbox" />
            {displayTitle(r)}
          </label>
        ))}
      <div className="capability-list">
        {availableCapabilities.map(([c, description]) => (
          <label className="checkbox" key={c}>
            <input
              type="checkbox"
              name="capabilities"
              value={c}
              defaultChecked={
                c === "READ_RECORDS" || c === "QUERY_MEDICAL_HISTORY"
              }
            />
            {label(c)}
            <small>{description}</small>
          </label>
        ))}
      </div>
      <p className="approval-hint">
        Reading and AI history search are selected by default. Upload and
        record-writing permissions stay off until you choose them.
      </p>
      <div className="inline-buttons">
        <Button size="small" disabled={busy}>
          Approve
        </Button>
        <Button
          type="button"
          size="small"
          variant="outline"
          disabled={busy}
          onClick={() =>
            void onSubmit({
              requestId: request._id,
              decision: "REJECT",
              minutes: 30,
              scope: "ALL",
              documentIds: [],
              capabilities: ["READ_RECORDS"],
            })
          }
        >
          Reject
        </Button>
      </div>
    </form>
    </Localize>
  );
}
type AdminData = {
  users?: User[] | number;
  patients?: number;
  doctors?:
    | (User & {
        profile?: {
          registrationNumber: string;
          specialization: string;
          workplace: string;
          credentialDetails: string;
          bmdcVerification?: {
            status: string;
            method: string | null;
            reference?: string | null;
            reason?: string | null;
            decidedAt?: string | null;
          };
        };
        bmdcStatus?: "UNVERIFIED" | "VERIFIED" | "REJECTED";
        events?: {
          _id: string;
          action: string;
          adminId: string;
          previousStatus: string;
          newStatus: string;
          method?: string | null;
          reason?: string | null;
          createdAt: string;
        }[];
      })[]
    | number;
  pharmacies?:
    | (User & {
        profile?: {
          pharmacyName: string;
          registrationNumber: string;
          address: string;
          credentialDetails: string;
        };
      })[]
    | number;
  pending?: number;
  failedJobs?: number;
  storage?: { bytes: number };
  events?: {
    _id: string;
    action: string;
    actorId: string;
    targetId: string;
    createdAt: string;
  }[];
  organizations?: { _id: string; name: string; address: string }[];
  database?: string;
  jobs?: { _id: string; status: string; attempts: number; error?: string }[];
};
const bmdcMethodsUi: [string, string][] = [
  [
    "MANUAL_BMDC_ONLINE_REGISTER",
    "Manually checked against the official BMDC online register",
  ],
  [
    "MANUAL_BMDC_CERTIFICATE_REVIEW",
    "Manually reviewed the doctor's BMDC registration certificate",
  ],
];
const bmdcMethodLabel = (method?: string | null) =>
  bmdcMethodsUi.find(([key]) => key === method)?.[1] ?? method ?? "";
const dhakaDate = (value?: string | Date | null) =>
  value
    ? new Date(value).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "Asia/Dhaka",
      })
    : "";

type AdminDoctor = NonNullable<Exclude<AdminData["doctors"], number>>[number];

function DoctorReviewCard({
  doctor: u,
  busy,
  change,
}: {
  doctor: AdminDoctor;
  busy: boolean;
  change: (path: string, body: unknown) => Promise<void>;
}) {
  const bmdc = u.bmdcStatus ?? "UNVERIFIED";
  const verification = u.profile?.bmdcVerification;
  return (
    <article className="doctor-review">
      <h3 className="medical-value">{u.name}</h3>
      <span className="badge">{label(u.professionalStatus)}</span>{" "}
      <span
        className={
          "badge " +
          (bmdc === "VERIFIED" ? "good" : bmdc === "REJECTED" ? "bad" : "warn")
        }
      >
        {bmdc === "VERIFIED"
          ? "Manually verified"
          : bmdc === "REJECTED"
            ? "Rejected"
            : "Unverified"}
      </span>
      <dl>
        <dt>BMDC registration</dt>
        <dd className="medical-value">{u.profile?.registrationNumber}</dd>
        <dt>Specialization</dt>
        <dd className="medical-value">{u.profile?.specialization}</dd>
        <dt>Workplace</dt>
        <dd className="medical-value">{u.profile?.workplace}</dd>
        <dt>Credentials</dt>
        <dd className="medical-value">{u.profile?.credentialDetails}</dd>
      </dl>
      {bmdc === "VERIFIED" && (
        <p className="muted-line">
          Manually verified · {bmdcMethodLabel(verification?.method)} ·{" "}
          {dhakaDate(verification?.decidedAt)} (Asia/Dhaka)
        </p>
      )}
      {bmdc === "REJECTED" && verification?.reason && (
        <p className="muted-line">Rejected: {verification.reason}</p>
      )}
      {u.professionalStatus === "APPROVED" && bmdc !== "VERIFIED" && (
        <div className="notice">
          Approved before BMDC verification was required — not available for
          telemedicine until verified.
        </div>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          void change("doctor-verification", {
            id: u._id,
            decision: "VERIFY",
            method: form.get("method"),
            reference: form.get("reference"),
            attestation: form.get("attestation") === "on",
          });
        }}
      >
        <label>
          BMDC verification method
          <select name="method" required>
            {bmdcMethodsUi.map(([key, text]) => (
              <option key={key} value={key}>
                {text}
              </option>
            ))}
          </select>
        </label>
        <label>
          What you checked
          <textarea
            name="reference"
            required
            minLength={5}
            maxLength={500}
            placeholder="e.g. BMDC online register search for this number, checked on 13 Dec 2026"
          />
        </label>
        <label className="checkbox">
          <input name="attestation" type="checkbox" required />I personally
          checked this registration number against the official BMDC source.
          This is a manual verification.
        </label>
        <Button size="small" disabled={busy}>
          Mark BMDC registration verified
        </Button>
      </form>
      <div className="inline-buttons">
        {bmdc !== "REJECTED" && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              void change("doctor-verification", {
                id: u._id,
                decision: "REJECT",
                reason: form.get("reason"),
              });
            }}
          >
            <input
              aria-label="Rejection reason"
              name="reason"
              placeholder="Reason"
              required
              minLength={5}
              maxLength={500}
            />
            <Button size="small" variant="outline" disabled={busy}>
              Reject registration
            </Button>
          </form>
        )}
        {bmdc !== "UNVERIFIED" && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              void change("doctor-verification", {
                id: u._id,
                decision: "RESET",
                reason: form.get("reason"),
              });
            }}
          >
            <input
              aria-label="Reset reason"
              name="reason"
              placeholder="Reason"
              required
              minLength={5}
              maxLength={500}
            />
            <Button size="small" variant="outline" disabled={busy}>
              Reset to unverified
            </Button>
          </form>
        )}
      </div>
      <div className="inline-buttons">
        <Button
          size="small"
          disabled={busy || bmdc !== "VERIFIED"}
          onClick={() =>
            void change("review", { id: u._id, decision: "APPROVED" })
          }
        >
          Approve
        </Button>
        {bmdc !== "VERIFIED" && (
          <small className="muted-line">Verify BMDC registration first</small>
        )}
        <Button
          size="small"
          variant="outline"
          disabled={busy}
          onClick={() =>
            void change("review", { id: u._id, decision: "REJECTED" })
          }
        >
          Reject
        </Button>
      </div>
      {!!u.events?.length && (
        <ul className="muted-line verification-events">
          {u.events.map((event) => (
            <li key={event._id}>
              {timestamp(event.createdAt)} · {event.action}
              {event.reason ? ` — ${event.reason}` : ""}
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

function AdminPanel({
  section,
  user,
  data,
  onError,
  onChange,
}: {
  section: string;
  user: User;
  data: AdminData;
  onError: (error: unknown) => void;
  onChange: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  async function change(path: string, body: unknown) {
    setBusy(true);
    try {
      await api("admin/" + path, "POST", body);
      await onChange();
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  }
  if (section === "dashboard")
    return (
      <Localize>
      <>
        <div className="stat-grid">
          {[
            ["Total users", data.users],
            ["Patients", data.patients],
            ["Doctors", data.doctors],
            ["Pharmacies", data.pharmacies],
            ["Pending review", data.pending],
          ].map(([name, value]) => (
            <div className="stat-card" key={String(name)}>
              <span className="round-icon">
                <Users size={20} />
              </span>
              <span className="stat-number">
                {typeof value === "number" ? value : 0}
              </span>
              <small>{String(name)}</small>
            </div>
          ))}
        </div>
        <div className="panel">
          <h2>Operations at a glance</h2>
          <p>
            Document storage:{" "}
            {((data.storage?.bytes || 0) / 1024 / 1024).toFixed(2)} MB
          </p>
          <p>Failed processing jobs: {data.failedJobs || 0}</p>
          <Link className="arrow-link" href="/admin/doctors">
            Review doctor registrations <ArrowUpRight size={16} />
          </Link>
          <Link className="arrow-link" href="/admin/pharmacies">
            Review pharmacy registrations <ArrowUpRight size={16} />
          </Link>
        </div>
      </>
      </Localize>
    );
  if (section === "users")
    return (
      <Localize>
      <section className="panel">
        <h2>Registered accounts</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>ShebaMed ID</th>
                <th>Role</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {Array.isArray(data.users) &&
                data.users.map((u) => (
                  <tr key={u._id}>
                    <td className="medical-value">{u.name}</td>
                    <td className="medical-value">{u.shebamedId}</td>
                    <td>{u.role}</td>
                    <td>{u.status}</td>
                    <td>
                      {u.role !== "ADMIN" && u._id !== user._id && (
                        <Button
                          variant="outline"
                          size="small"
                          disabled={busy}
                          onClick={() =>
                            void change("status", {
                              id: u._id,
                              status:
                                u.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE",
                            })
                          }
                        >
                          {u.status === "ACTIVE" ? "Suspend" : "Activate"}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </section>
      </Localize>
    );
  if (section === "doctors")
    return (
      <Localize>
      <section className="panel">
        <h2>Professional review</h2>
        <p>
          BMDC registrations are verified manually by an administrator.
          ShebaMed does not verify registrations automatically.
        </p>
        {Array.isArray(data.doctors) &&
          data.doctors.map((u) => (
            <DoctorReviewCard
              key={u._id}
              doctor={u}
              busy={busy}
              change={change}
            />
          ))}
      </section>
      </Localize>
    );
  if (section === "pharmacies")
    return (
      <Localize>
        <section className="panel">
          <h2>Pharmacy verification</h2>
          <p>
            Review registration details manually. Approval is an internal
            review, not regulatory certification.
          </p>
          {Array.isArray(data.pharmacies) &&
            data.pharmacies.map((u) => (
              <article className="doctor-review" key={u._id}>
                <h3 className="medical-value">
                  {u.profile?.pharmacyName || u.name}
                </h3>
                <p>{u.name} · {u.shebamedId}</p>
                <span className="badge">{label(u.professionalStatus)}</span>
                <dl>
                  <dt>License / registration</dt>
                  <dd className="medical-value">
                    {u.profile?.registrationNumber}
                  </dd>
                  <dt>Address</dt>
                  <dd className="medical-value">{u.profile?.address}</dd>
                  <dt>Registration details</dt>
                  <dd className="medical-value">
                    {u.profile?.credentialDetails}
                  </dd>
                </dl>
                <div className="inline-buttons">
                  <Button
                    size="small"
                    disabled={busy}
                    onClick={() =>
                      void change("pharmacy-review", {
                        id: u._id,
                        decision: "APPROVED",
                      })
                    }
                  >
                    Approve
                  </Button>
                  <Button
                    size="small"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      void change("pharmacy-review", {
                        id: u._id,
                        decision: "REJECTED",
                      })
                    }
                  >
                    Reject
                  </Button>
                </div>
              </article>
            ))}
        </section>
      </Localize>
    );
  if (section === "organizations")
    return (
      <Localize>
      <section className="panel">
        <h2>Organizations</h2>
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            void change(
              "organizations",
              Object.fromEntries(new FormData(e.currentTarget)),
            );
          }}
        >
          <input
            aria-label="Organization name"
            name="name"
            placeholder="Organization name"
            required
          />
          <input
            aria-label="Organization address"
            name="address"
            placeholder="Address"
          />
          <Button disabled={busy}>Add organization</Button>
        </form>
        {data.organizations?.map((o) => (
          <div className="grant-row" key={o._id}>
            <strong className="medical-value">{o.name}</strong>
            <span className="medical-value">{o.address}</span>
          </div>
        ))}
      </section>
      </Localize>
    );
  if (section === "audit")
    return (
      <Localize>
      <section className="panel">
        <h2>Access & activity events</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Event</th>
                <th>Actor</th>
                <th>Target</th>
                <th>Date</th>
              </tr>
            </thead>
            <tbody>
              {data.events?.map((e) => (
                <tr key={e._id}>
                  <td>{label(e.action)}</td>
                  <td>{e.actorId.slice(-8)}</td>
                  <td>{e.targetId.slice(-8)}</td>
                  <td>{timestamp(e.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      </Localize>
    );
  return (
    <Localize>
    <section className="panel">
      <h2>System health</h2>
      <p>
        Database: <strong>{data.database || "Checking…"}</strong>
      </p>
      <p>
        Reserved file storage:{" "}
        {((data.storage?.bytes || 0) / 1024 / 1024).toFixed(2)} MB
      </p>
      <h3>Processing jobs</h3>
      {data.jobs?.map((j) => (
        <div className="grant-row" key={j._id}>
          <strong>{label(j.status)}</strong>
          <span>Attempts: {j.attempts}</span>
          <span>{j.error}</span>
        </div>
      ))}
    </section>
    </Localize>
  );
}
