export type GuestRole = "patient" | "doctor" | "pharmacy";

export type GuestSection = {
  label: string;
  path: string;
};

export const guestWorkspaceFixtures: Record<
  GuestRole,
  {
    name: string;
    description: string;
    sections: GuestSection[];
    stats: [string, string][];
  }
> = {
  patient: {
    name: "Patient Dashboard",
    description: "Explore a sample health record and patient tools.",
    sections: [
      { label: "Overview", path: "dashboard" },
      { label: "My Medical Records", path: "records" },
      { label: "Upload Document", path: "records/upload" },
      { label: "Medical Timeline", path: "timeline" },
      { label: "Medications & Reminders", path: "medications" },
      { label: "Pulse Monitoring", path: "pulse" },
      { label: "Consult Doctor", path: "consult" },
      { label: "Pharmacy", path: "pharmacy" },
      { label: "AI Medical Assistant", path: "ai-assistant" },
      { label: "Doctor Access", path: "doctor-access" },
      { label: "Doctor-added Records", path: "doctor-records" },
      { label: "Profile", path: "profile" },
      { label: "Settings", path: "settings" },
    ],
    stats: [
      ["72 bpm", "Heart rate"],
      ["2", "Upcoming appointments"],
      ["3", "Active medications"],
      ["5", "Medical records"],
    ],
  },
  doctor: {
    name: "Doctor Dashboard",
    description: "Preview patient access and clinical workflow screens.",
    sections: [
      { label: "Overview", path: "dashboard" },
      { label: "Access Requests", path: "requests" },
      { label: "Authorized Patients", path: "patients" },
      { label: "Medical History", path: "history" },
      { label: "AI Clinical Memory", path: "ai-assistant" },
      { label: "Outpatient Encounters", path: "encounters" },
      { label: "Appointments", path: "appointments" },
      { label: "Consultations", path: "consultations" },
      { label: "Upload Records", path: "upload" },
      { label: "Profile", path: "profile" },
      { label: "Settings", path: "settings" },
    ],
    stats: [
      ["4", "Sample patients"],
      ["2", "Appointments today"],
      ["3", "History summaries"],
      ["1", "Pending request"],
    ],
  },
  pharmacy: {
    name: "Pharmacy Dashboard",
    description: "Explore synthetic pharmacy services and order previews.",
    sections: [
      { label: "Overview", path: "dashboard" },
      { label: "Access Requests", path: "requests" },
      { label: "Authorized Patients", path: "patients" },
      { label: "Medical History", path: "history" },
      { label: "AI Medical Assistant", path: "ai-assistant" },
      { label: "Upload Records", path: "upload" },
      { label: "Pharmacy Encounters", path: "encounters" },
      { label: "Medicine Dispensing Records", path: "dispensing" },
      { label: "Orders & Requests", path: "orders" },
      { label: "Medicine Availability", path: "inventory" },
      { label: "Profile", path: "profile" },
      { label: "Settings", path: "settings" },
    ],
    stats: [
      ["6", "Sample orders"],
      ["3", "Available medicines"],
      ["2", "Access requests"],
      ["4", "Dispensing records"],
    ],
  },
};

export const guestMedicalRecords = [
  {
    title: "Synthetic CBC Report",
    category: "Lab report",
    date: "12 Mar 2026",
    status: "Reviewed",
  },
  {
    title: "Synthetic HbA1c Report",
    category: "Lab report",
    date: "04 Feb 2026",
    status: "Reviewed",
  },
  {
    title: "Sample Prescription",
    category: "Prescription",
    date: "21 Jan 2026",
    status: "Sample only",
  },
] as const;

export const guestTimeline = [
  ["12 Mar 2026", "Synthetic CBC Report added"],
  ["04 Feb 2026", "Synthetic HbA1c Report reviewed"],
  ["21 Jan 2026", "Sample appointment completed"],
] as const;
