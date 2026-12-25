"use client";

import { useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import {
  Activity,
  ArrowRight,
  CalendarDays,
  ClipboardList,
  FileText,
  FolderHeart,
  HeartPulse,
  LayoutDashboard,
  LockKeyhole,
  Menu,
  MessageSquare,
  Pill,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Stethoscope,
  Store,
  Users,
  X,
} from "lucide-react";
import { Brand } from "./brand";
import { Button } from "./ui/button";
import { LocaleSwitcher, Localize, translate, useI18n } from "@/lib/i18n";
import {
  guestMedicalRecords,
  guestTimeline,
  guestWorkspaceFixtures,
  type GuestRole,
} from "@/demo/guest-workspace-fixtures";
import { GuestAuthPrompt } from "./guest-auth-prompt";
import { useSidebarDrawer } from "@/lib/use-sidebar-drawer";

const icons = {
  dashboard: LayoutDashboard,
  records: FolderHeart,
  upload: FileText,
  timeline: Activity,
  medications: Pill,
  pulse: HeartPulse,
  consult: Stethoscope,
  pharmacy: Store,
  "ai-assistant": MessageSquare,
  "doctor-access": ShieldCheck,
  "doctor-records": ClipboardList,
  requests: ShieldCheck,
  patients: Users,
  history: FolderHeart,
  encounters: ClipboardList,
  appointments: CalendarDays,
  consultations: MessageSquare,
  dispensing: Pill,
  orders: ShoppingBag,
  inventory: Store,
  profile: Users,
  settings: Settings,
  users: Users,
  doctors: Stethoscope,
  pharmacies: Store,
  organizations: Store,
  audit: ClipboardList,
  system: Activity,
} as const;

const roleOptions: {
  role: GuestRole;
  icon: typeof Users;
}[] = [
  { role: "patient", icon: Users },
  { role: "doctor", icon: Stethoscope },
  { role: "pharmacy", icon: Store },
];

const sectionDescriptions: Record<string, string> = {
  dashboard: "A synthetic snapshot of the workspace.",
  records: "Fictional documents created for this preview only.",
  upload: "Document uploads are protected and unavailable in Guest Mode.",
  timeline: "A sample timeline built entirely from fictional events.",
  medications: "Sample medication reminders. No treatment guidance is provided.",
  pulse: "A simulated wellness preview. No camera or sensor is used.",
  consult: "Preview fictional clinicians and appointment options.",
  pharmacy: "Explore fictional pharmacies and sample order details.",
  "ai-assistant": "AI requests use private records and are disabled in this preview.",
  "doctor-access": "Access grants and sharing actions require an account.",
  "doctor-records": "Sample clinician-added entries, not real medical records.",
  requests: "Sample requests are shown for layout preview only.",
  patients: "Only fictional patient examples appear in this preview.",
  history: "This synthetic clinical history contains no real patient data.",
  encounters: "Clinical encounter creation is protected.",
  appointments: "Sample appointment details for layout preview only.",
  consultations: "Consultation and prescription actions require sign-in.",
  dispensing: "Fictional dispensing records for layout preview only.",
  orders: "Order placement and updates require an account.",
  inventory: "Sample stock information; no real inventory is connected.",
  profile: "This is a safe profile preview, not an account profile.",
  settings: "Account settings are not available in Guest Mode.",
  users: "Synthetic account summaries only; no real user data is loaded.",
  doctors: "Fictional registration examples only.",
  pharmacies: "Fictional registration examples only.",
  organizations: "Sample organization names only.",
  audit: "Synthetic operational events; no real audit data is loaded.",
  system: "Static system-health illustration, not live service monitoring.",
};

function getSectionIcon(path: string) {
  const key = path.split("/")[0] as keyof typeof icons;
  return icons[key] ?? FileText;
}

function SyntheticRows({ section }: { section: string }) {
  if (section === "timeline") {
    return (
      <ol className="guest-timeline">
        {guestTimeline.map(([date, event]) => (
          <li key={date}>
            <time>{date}</time>
            <span>{event}</span>
          </li>
        ))}
      </ol>
    );
  }

  if (section === "records" || section === "history" || section === "doctor-records") {
    return (
      <div className="guest-data-list">
        {guestMedicalRecords.map((record) => (
          <div className="guest-data-row" key={record.title}>
            <FileText size={19} />
            <div>
              <strong>{record.title}</strong>
              <small>{record.category} · {record.date}</small>
            </div>
            <span className="badge good">{record.status}</span>
          </div>
        ))}
      </div>
    );
  }

  const sampleRows =
    section === "medications"
      ? [
          ["Sample Vitamin D", "Once daily · Reminder at 9:00 AM"],
          ["Sample medication", "As prescribed · Sample plan only"],
        ]
      : section === "appointments" || section === "consultations" || section === "consult"
        ? [
            ["Sample Appointment", "Sample Doctor 001 · 18 Mar 2026"],
            ["Sample Follow-up", "Sample Doctor 002 · 24 Mar 2026"],
          ]
        : section === "inventory" || section === "pharmacy" || section === "orders"
          ? [
              ["Sample Pharmacy 001", "Fictional location · 3 sample items"],
              ["Sample medicine", "Availability shown for preview only"],
            ]
          : section === "users" || section === "patients"
            ? [
                ["Sample Patient 001", "Synthetic account · Preview only"],
                ["Sample Patient 002", "Synthetic account · Preview only"],
              ]
            : section === "doctors" || section === "requests"
              ? [
                  ["Sample Doctor 001", "Sample request · Pending preview"],
                  ["Sample Doctor 002", "Fictional profile · Preview only"],
                ]
              : section === "pharmacies" || section === "dispensing"
                ? [
                    ["Sample Pharmacy 001", "Synthetic record · Preview only"],
                    ["Sample dispensing record", "Fictional entry · 12 Mar 2026"],
                  ]
                : section === "organizations"
                  ? [
                      ["Sample Health Centre", "Synthetic organization"],
                      ["Sample Community Clinic", "Synthetic organization"],
                    ]
                  : section === "audit"
                    ? [
                        ["Sample event", "Synthetic access review · Today"],
                        ["Sample activity", "Fictional registration update · Yesterday"],
                      ]
                    : [
                        ["Sample Patient 001", "Synthetic sample · Details are illustrative"],
                        ["Sample entry", "Read-only sample content"],
                      ];

  return (
    <div className="guest-data-list">
      {sampleRows.map(([name, detail]) => (
        <div className="guest-data-row" key={name}>
          <FileText size={19} />
          <div>
            <strong>{name}</strong>
            <small>{detail}</small>
          </div>
          <span className="badge">Preview</span>
        </div>
      ))}
    </div>
  );
}

export function GuestWorkspace({ role }: { role: string }) {
  const pathname = usePathname();
  const { locale } = useI18n();
  const activeRole = role as GuestRole;
  const fixture = guestWorkspaceFixtures[activeRole];
  const [menu, setMenu] = useState(false);
  const [authPrompt, setAuthPrompt] = useState(false);
  const [query, setQuery] = useState("");
  const { sidebarRef, toggleRef, close: closeMenu } = useSidebarDrawer(menu, setMenu);

  const path = pathname.split("/").filter(Boolean).slice(2);
  const route = path.join("/") || "dashboard";
  const section =
    route === "records/upload"
      ? "upload"
      : route.startsWith("records/")
        ? "records"
        : path[0] || "dashboard";
  const entry = fixture.sections.find((item) => item.path === route);
  const title = entry?.label ?? fixture.sections.find((item) => item.path === section)?.label ?? "Overview";
  const sampleIdentity = translate(
    `Sample ${activeRole[0].toUpperCase() + activeRole.slice(1)} 001`,
    locale,
  );
  const prompt = () => setAuthPrompt(true);
  const filteredRecords = useMemo(
    () => guestMedicalRecords.filter((record) =>
      `${record.title} ${record.category}`.toLowerCase().includes(query.toLowerCase()),
    ),
    [query],
  );

  if (!fixture) return null;

  const registerPath =
    activeRole === "doctor"
      ? "/register/doctor"
      : activeRole === "pharmacy"
        ? "/register/pharmacy"
        : "/register";

  return (
    <Localize>
      <div className={"app-layout guest-layout" + (menu ? " drawer-open" : "")}>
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
          aria-label={locale === "bn" ? "অতিথি নেভিগেশন" : "Guest navigation"}
        >
          <Brand />
          <div className="workspace-label">{activeRole.toUpperCase()} WORKSPACE</div>
          <nav aria-label="Guest dashboard navigation">
            {fixture.sections.map(({ label, path: sectionPath }) => {
              const Icon = getSectionIcon(sectionPath);
              const selected = route === sectionPath ||
                (sectionPath === "records" && route.startsWith("records/"));
              return (
                <Link
                  key={sectionPath}
                  href={`/${activeRole}/guest/${sectionPath}`}
                  className={selected ? "active" : ""}
                  aria-current={selected ? "page" : undefined}
                  onClick={closeMenu}
                >
                  <Icon size={18} />
                  {label}
                </Link>
              );
            })}
          </nav>
          <div className="sidebar-bottom">
            <div className="privacy-note">
              <ShieldCheck size={19} />
              <span>
                Synthetic data.
                <br />
                <strong>Read-only preview.</strong>
              </span>
            </div>
            <Link className="guest-sidebar-auth" href="/login">
              <LockKeyhole size={17} /> Sign In
            </Link>
            <small>Guest Preview · Synthetic Data Only</small>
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
              <LocaleSwitcher />
              <span className="guest-preview-pill">
                <ShieldCheck size={15} /> Guest Preview
              </span>
              <span className="avatar">G</span>
              <span className="header-user">
                <span>Sample {activeRole[0].toUpperCase() + activeRole.slice(1)} 001</span>
                <small>Synthetic preview</small>
              </span>
            </div>
          </header>
          <main className="workspace-content guest-content">
            <div className="guest-banner">
              <div>
                <strong>Guest Preview — Synthetic Data Only</strong>
                <p>
                  These fictional examples are sample records, not real
                  medical records or clinical advice.
                </p>
              </div>
              <Button asChild size="small">
                <Link href={registerPath}>Create Account <ArrowRight size={15} /></Link>
              </Button>
            </div>
            <div className="page-heading">
              <div>
                <span className="section-kicker">{fixture.name}</span>
                <h1>{section === "dashboard" ? <>{translate("Welcome to ShebaMed", locale)}, {sampleIdentity}</> : title}</h1>
                <p>{sectionDescriptions[section] ?? fixture.description}</p>
              </div>
              <Button variant="outline" size="small" onClick={() => setAuthPrompt(true)}>
                <LockKeyhole size={15} /> Sign In to Your Account
              </Button>
            </div>

            {section === "dashboard" && (
              <>
                <div className="stat-grid guest-stat-grid">
                  {fixture.stats.map(([value, label]) => (
                    <article className="stat-card" key={label}>
                      <strong>{value}</strong>
                      <span>{label}</span>
                    </article>
                  ))}
                </div>
                <div className="guest-role-switch">
                  <div>
                    <h2>Switch Preview Role</h2>
                    <p>Explore each dashboard using synthetic sample data.</p>
                  </div>
                  <div className="guest-role-switch-options">
                    {roleOptions.map(({ role: optionRole, icon: Icon }) => (
                      <Link
                        key={optionRole}
                        className={activeRole === optionRole ? "active" : ""}
                        href={`/${optionRole}/guest/dashboard`}
                      >
                        <Icon size={17} /> {guestWorkspaceFixtures[optionRole].name.replace(" Dashboard", "")}
                      </Link>
                    ))}
                  </div>
                </div>
              </>
            )}

            <section className="panel guest-preview-panel">
              <div className="panel-heading">
                <div>
                  <h2>{section === "dashboard" ? "Synthetic Activity" : title}</h2>
                  <p>{sectionDescriptions[section] ?? fixture.description}</p>
                </div>
                <span className="badge good">Read-only preview</span>
              </div>

              {section === "records" && route === "records" && (
                <label className="guest-search">
                  Search synthetic records
                  <input
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search reports"
                  />
                </label>
              )}

              {section === "records" && route.startsWith("records/") ? (
                <div className="guest-record-detail">
                  <FileText size={32} />
                  <h3>{route.includes("cbc") ? "Synthetic CBC Report" : "Synthetic HbA1c Report"}</h3>
                  <p>Fictional sample document · Not for clinical use</p>
                  <div className="guest-detail-finding">
                    <span>Sample finding</span>
                    <strong>{route.includes("cbc") ? "Hemoglobin — 13.8 g/dL" : "HbA1c — 5.4%"}</strong>
                  </div>
                  <Button variant="outline" onClick={prompt}>
                    <LockKeyhole size={16} /> Access Original File
                  </Button>
                </div>
              ) : section === "upload" ? (
                <div className="guest-action-card">
                  <FileText size={30} />
                  <div>
                    <h3>Upload a medical document</h3>
                    <p>Document uploads are available after signing in. No file is selected or sent in this preview.</p>
                  </div>
                  <Button onClick={prompt}>Sign In to Upload</Button>
                </div>
              ) : section === "ai-assistant" ? (
                <form
                  className="guest-ai-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    prompt();
                  }}
                >
                  <label htmlFor="guest-ai-question">Ask about your medical history</label>
                  <textarea id="guest-ai-question" placeholder="For example: What do my recent reports show?" />
                  <p>Questions are not sent from Guest Mode.</p>
                  <Button type="submit">Ask the Assistant</Button>
                </form>
              ) : section === "profile" || section === "settings" ? (
                <div className="guest-safe-profile">
                  <p><strong>Preview identity:</strong> {sampleIdentity}</p>
                  <p><strong>Account details:</strong> Hidden in Guest Mode</p>
                  <p><strong>Preferences:</strong> Sample settings only</p>
                  <Button variant="outline" onClick={prompt}>Sign In to Manage Account</Button>
                </div>
              ) : (
                <>
                  {section === "records" ? (
                    <div className="guest-data-list">
                      {filteredRecords.map((record) => (
                        <div className="guest-data-row" key={record.title}>
                          <FileText size={19} />
                          <div>
                            <strong>{record.title}</strong>
                            <small>{record.category} · {record.date}</small>
                          </div>
                          <Link
                            className="guest-open-link"
                            href={`/${activeRole}/guest/records/${record.title.includes("CBC") ? "synthetic-cbc-report" : "synthetic-hba1c-report"}`}
                          >
                            View sample
                          </Link>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <SyntheticRows section={section} />
                  )}
                  {section === "timeline" && (
                    <p className="guest-clinical-disclaimer">
                      Sample timeline only — not clinical advice.
                    </p>
                  )}
                </>
              )}

              {section === "medications" && (
                <div className="guest-protected-actions">
                  <Button variant="outline" onClick={prompt}>Mark as Taken</Button>
                  <Button variant="outline" onClick={prompt}>Snooze Reminder</Button>
                </div>
              )}
              {["appointments", "consult", "consultations"].includes(section) && (
                <div className="guest-protected-actions">
                  <Button onClick={prompt}>Book Appointment</Button>
                  <Button variant="outline" onClick={prompt}>Update Appointment</Button>
                </div>
              )}
              {["pharmacy", "orders", "inventory"].includes(section) && (
                <div className="guest-protected-actions">
                  <Button onClick={prompt}>Place Sample Order</Button>
                  <Button variant="outline" onClick={prompt}>Update Availability</Button>
                </div>
              )}
              {["doctor", "pharmacy"].includes(activeRole) &&
                ["requests", "patients", "encounters", "dispensing", "upload"].includes(section) && (
                  <div className="guest-protected-actions">
                    <Button onClick={prompt}>Request Access</Button>
                    <Button variant="outline" onClick={prompt}>Save Record</Button>
                  </div>
                )}
              {activeRole === "patient" &&
                ["doctor-access", "doctor-records"].includes(section) && (
                  <div className="guest-protected-actions">
                    <Button onClick={prompt}>Create Sharing Code</Button>
                    <Button variant="outline" onClick={prompt}>Manage Access</Button>
                  </div>
                )}
            </section>

            <footer className="guest-conversion-footer">
              <ShieldCheck size={22} />
              <span>Enjoying the preview? Create your free ShebaMed account to manage your own health records.</span>
              <Link href={registerPath}>Create Account</Link>
            </footer>
          </main>
        </div>
        <GuestAuthPrompt
          open={authPrompt}
          onClose={() => setAuthPrompt(false)}
          role={activeRole}
        />
      </div>
    </Localize>
  );
}
