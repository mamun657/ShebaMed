export type MedicationTime = "Morning" | "Afternoon" | "Night";
export type MedicationStatus =
  | "Taken"
  | "Pending"
  | "Upcoming"
  | "Skipped"
  | "Missed";

export interface MedicationDoseFixture {
  id: string;
  timeOfDay: MedicationTime;
  time: string;
  status: MedicationStatus;
}

export interface MedicationFixture {
  id: string;
  name: string;
  strength: string;
  dosage: string;
  frequency: string;
  doses: MedicationDoseFixture[];
  durationDays: number;
  source: string;
  instructions: string;
}

export interface MedicationHistoryDayFixture {
  day: string;
  doses: Array<{ status: MedicationStatus }>;
}

export interface PrescriptionFixture {
  id: string;
  title: string;
  issuedBy: string;
  date: string;
  status: "Needs review" | "Reviewed";
  medicines: Array<{
    name: string;
    strength: string;
    dosage: string;
    frequency: string;
    durationDays: number;
    times: MedicationTime[];
  }>;
}

export interface MedicationPlanFixture {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  instructions: string;
  medicineCount: number;
  medicines: Array<{
    name: string;
    strength: string;
    dosage: string;
    frequency: string;
    times: MedicationTime[];
  }>;
  status: "Active" | "Completed";
}

export const DEMO_TODAY = "2026-11-29";

export const medicationFixtures: MedicationFixture[] = [
  {
    id: "demo-med-amlodipine",
    name: "Amlodipine",
    strength: "5 mg",
    dosage: "1 tablet",
    frequency: "Once daily",
    doses: [
      {
        id: "demo-dose-amlodipine-morning",
        timeOfDay: "Morning",
        time: "8:00 AM",
        status: "Taken",
      },
    ],
    durationDays: 30,
    source: "Demo prescription · 01 Nov 2026",
    instructions: "Take with water after breakfast.",
  },
  {
    id: "demo-med-metformin",
    name: "Metformin",
    strength: "500 mg",
    dosage: "1 tablet",
    frequency: "Twice daily",
    doses: [
      {
        id: "demo-dose-metformin-morning",
        timeOfDay: "Morning",
        time: "8:00 AM",
        status: "Pending",
      },
      {
        id: "demo-dose-metformin-night",
        timeOfDay: "Night",
        time: "8:00 PM",
        status: "Upcoming",
      },
    ],
    durationDays: 30,
    source: "Demo prescription · 01 Nov 2026",
    instructions: "Take with a meal.",
  },
  {
    id: "demo-med-atorvastatin",
    name: "Atorvastatin",
    strength: "10 mg",
    dosage: "1 tablet",
    frequency: "Once daily",
    doses: [
      {
        id: "demo-dose-atorvastatin-night",
        timeOfDay: "Night",
        time: "9:00 PM",
        status: "Upcoming",
      },
    ],
    durationDays: 30,
    source: "Demo prescription · 01 Nov 2026",
    instructions: "Take in the evening.",
  },
  {
    id: "demo-med-pantoprazole",
    name: "Pantoprazole",
    strength: "40 mg",
    dosage: "1 tablet",
    frequency: "Once daily",
    doses: [
      {
        id: "demo-dose-pantoprazole-morning",
        timeOfDay: "Morning",
        time: "7:30 AM",
        status: "Pending",
      },
    ],
    durationDays: 14,
    source: "Demo prescription · 01 Nov 2026",
    instructions: "Take before breakfast.",
  },
];

export const weeklyMedicationHistoryFixtures: MedicationHistoryDayFixture[] = [
  {
    day: "Thu",
    doses: [{ status: "Taken" }, { status: "Taken" }, { status: "Skipped" }],
  },
  {
    day: "Fri",
    doses: [{ status: "Taken" }, { status: "Taken" }, { status: "Missed" }],
  },
  {
    day: "Sat",
    doses: [{ status: "Taken" }, { status: "Taken" }, { status: "Taken" }],
  },
  {
    day: "Sun",
    doses: [{ status: "Taken" }, { status: "Taken" }, { status: "Skipped" }],
  },
  {
    day: "Mon",
    doses: [{ status: "Taken" }, { status: "Taken" }, { status: "Missed" }],
  },
  {
    day: "Tue",
    doses: [{ status: "Taken" }, { status: "Taken" }, { status: "Taken" }],
  },
];

export const prescriptionFixtures: PrescriptionFixture[] = [
  {
    id: "demo-prescription-01",
    title: "Prescription · fictional sample",
    issuedBy: "Dr. Ahmed Rahman (Demo)",
    date: "2026-11-01",
    status: "Needs review",
    medicines: [
      {
        name: "Amlodipine",
        strength: "5 mg",
        dosage: "1 tablet",
        frequency: "Once daily",
        durationDays: 30,
        times: ["Morning"],
      },
      {
        name: "Metformin",
        strength: "500 mg",
        dosage: "1 tablet",
        frequency: "Twice daily",
        durationDays: 30,
        times: ["Morning", "Night"],
      },
      {
        name: "Atorvastatin",
        strength: "10 mg",
        dosage: "1 tablet",
        frequency: "Once daily",
        durationDays: 30,
        times: ["Night"],
      },
    ],
  },
  {
    id: "demo-prescription-02",
    title: "Follow-up prescription · fictional sample",
    issuedBy: "Dr. Nusrat Jahan (Demo)",
    date: "2026-10-22",
    status: "Reviewed",
    medicines: [
      {
        name: "Pantoprazole",
        strength: "40 mg",
        dosage: "1 tablet",
        frequency: "Once daily",
        durationDays: 14,
        times: ["Morning"],
      },
    ],
  },
];

export const medicationPlanFixtures: MedicationPlanFixture[] = [
  {
    id: "demo-plan-01",
    name: "Daily wellness plan",
    startDate: "2026-11-01",
    endDate: "2026-12-01",
    instructions: "Example treatment plan for interface preview only.",
    medicineCount: 3,
    medicines: [
      {
        name: "Amlodipine",
        strength: "5 mg",
        dosage: "1 tablet",
        frequency: "Once daily",
        times: ["Morning"],
      },
      {
        name: "Metformin",
        strength: "500 mg",
        dosage: "1 tablet",
        frequency: "Twice daily",
        times: ["Morning", "Night"],
      },
      {
        name: "Atorvastatin",
        strength: "10 mg",
        dosage: "1 tablet",
        frequency: "Once daily",
        times: ["Night"],
      },
    ],
    status: "Active",
  },
  {
    id: "demo-plan-02",
    name: "Short course",
    startDate: "2026-10-01",
    endDate: "2026-10-15",
    instructions: "Fictional sample plan.",
    medicineCount: 1,
    medicines: [
      {
        name: "Pantoprazole",
        strength: "40 mg",
        dosage: "1 tablet",
        frequency: "Once daily",
        times: ["Morning"],
      },
    ],
    status: "Completed",
  },
];
