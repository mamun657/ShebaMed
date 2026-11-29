export type MedicationTime = "Morning" | "Afternoon" | "Night";
export type MedicationStatus =
  | "Taken"
  | "Pending"
  | "Upcoming"
  | "Skipped"
  | "Missed";

export interface MedicationFixture {
  id: string;
  name: string;
  strength: string;
  dosage: string;
  frequency: string;
  times: MedicationTime[];
  time: string;
  durationDays: number;
  source: string;
  status: MedicationStatus;
  instructions: string;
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
  status: "Active" | "Completed";
}

export const medicationFixtures: MedicationFixture[] = [
  {
    id: "demo-med-amlodipine",
    name: "Amlodipine",
    strength: "5 mg",
    dosage: "1 tablet",
    frequency: "Once daily",
    times: ["Morning"],
    time: "8:00 AM",
    durationDays: 30,
    source: "Demo prescription · 01 Nov 2026",
    status: "Taken",
    instructions: "Take with water after breakfast.",
  },
  {
    id: "demo-med-metformin",
    name: "Metformin",
    strength: "500 mg",
    dosage: "1 tablet",
    frequency: "Twice daily",
    times: ["Morning", "Night"],
    time: "1:00 PM",
    durationDays: 30,
    source: "Demo prescription · 01 Nov 2026",
    status: "Pending",
    instructions: "Take with a meal.",
  },
  {
    id: "demo-med-atorvastatin",
    name: "Atorvastatin",
    strength: "10 mg",
    dosage: "1 tablet",
    frequency: "Once daily",
    times: ["Night"],
    time: "9:00 PM",
    durationDays: 30,
    source: "Demo prescription · 01 Nov 2026",
    status: "Upcoming",
    instructions: "Take in the evening.",
  },
  {
    id: "demo-med-pantoprazole",
    name: "Pantoprazole",
    strength: "40 mg",
    dosage: "1 tablet",
    frequency: "Once daily",
    times: ["Morning"],
    time: "7:30 AM",
    durationDays: 14,
    source: "Demo prescription · 01 Nov 2026",
    status: "Pending",
    instructions: "Take before breakfast.",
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
    status: "Active",
  },
  {
    id: "demo-plan-02",
    name: "Short course",
    startDate: "2026-10-01",
    endDate: "2026-10-15",
    instructions: "Fictional sample plan.",
    medicineCount: 1,
    status: "Completed",
  },
];
