import { demoDate } from "./demo-clock";

export interface PharmacyFixture {
  id: string;
  name: string;
  area: string;
  address: string;
  distance: string;
  openingHours: string;
  availability: string;
  ratingDemo: string;
  fictional: true;
}

export type PharmacyOrderStatus =
  | "Draft"
  | "Requested"
  | "Accepted"
  | "Preparing"
  | "Ready for Pickup"
  | "Completed"
  | "Cancelled";

export interface PharmacyOrderFixture {
  id: string;
  pharmacyId: string;
  pharmacyName: string;
  patientName: string;
  date: string;
  status: PharmacyOrderStatus;
  medicines: Array<{ name: string; strength: string; quantity: number }>;
  fictional: true;
}

export const pharmacyFixtures: PharmacyFixture[] = [
  {
    id: "demo-pharmacy-01",
    name: "Kabir Pharmacy (Demo)",
    area: "Dhanmondi",
    address: "Fictional address, Dhanmondi",
    distance: "1.2 km · demo",
    openingHours: "Placeholder · 8:00 AM–10:00 PM",
    availability: "Availability placeholder — live stock not connected",
    ratingDemo: "4.7 (demo)",
    fictional: true,
  },
  {
    id: "demo-pharmacy-02",
    name: "City Care Pharmacy (Demo)",
    area: "Gulshan",
    address: "Fictional address, Gulshan",
    distance: "2.4 km · demo",
    openingHours: "Placeholder · 9:00 AM–11:00 PM",
    availability: "Availability placeholder — live stock not connected",
    ratingDemo: "4.6 (demo)",
    fictional: true,
  },
  {
    id: "demo-pharmacy-03",
    name: "HealthPlus Pharmacy (Demo)",
    area: "Dhanmondi",
    address: "Fictional address, Dhanmondi",
    distance: "3.1 km · demo",
    openingHours: "Placeholder · 8:00 AM–10:00 PM",
    availability: "Availability placeholder — live stock not connected",
    ratingDemo: "4.5 (demo)",
    fictional: true,
  },
];

export const pharmacyOrderFixtures: PharmacyOrderFixture[] = [
  {
    id: "demo-order-01",
    pharmacyId: "demo-pharmacy-01",
    pharmacyName: "Kabir Pharmacy (Demo)",
    patientName: "Fictional patient",
    date: demoDate(0),
    status: "Requested",
    medicines: [
      { name: "Amlodipine", strength: "5 mg", quantity: 30 },
      { name: "Metformin", strength: "500 mg", quantity: 60 },
    ],
    fictional: true,
  },
  {
    id: "demo-order-02",
    pharmacyId: "demo-pharmacy-02",
    pharmacyName: "City Care Pharmacy (Demo)",
    patientName: "Fictional patient",
    date: demoDate(-2),
    status: "Preparing",
    medicines: [{ name: "Pantoprazole", strength: "40 mg", quantity: 14 }],
    fictional: true,
  },
];
