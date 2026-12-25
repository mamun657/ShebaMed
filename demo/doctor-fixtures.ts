export type ConsultationMode = "Video" | "In person";

export interface DoctorFixture {
  id: string;
  name: string;
  specialty: string;
  experienceYears: number;
  qualification: string;
  biography: string;
  education: string[];
  consultationModes: ConsultationMode[];
  availability: "Available today" | "Available tomorrow" | "Limited slots";
  availableDays: string[];
  slots: string[];
  bookedSlots: string[];
  ratingDemo: string;
  consultationFeePlaceholder: string;
  fictional: true;
  credentialPlaceholder: string;
}

export const doctorFixtures: DoctorFixture[] = [
  {
    id: "demo-doctor-01",
    name: "Dr. Ahmed Rahman",
    specialty: "Cardiology",
    experienceYears: 10,
    qualification: "Qualification placeholder",
    biography:
      "A fictional clinician profile for this preview.",
    education: ["Education placeholder", "Not a real license"],
    consultationModes: ["Video", "In person"],
    availability: "Available today",
    availableDays: ["Monday", "Tuesday", "Wednesday", "Thursday", "Sunday"],
    slots: ["10:00 AM", "11:00 AM", "2:00 PM", "3:00 PM", "5:00 PM"],
    bookedSlots: ["11:00 AM"],
    ratingDemo: "4.9",
    consultationFeePlaceholder: "৳800 · placeholder",
    fictional: true,
    credentialPlaceholder: "Fictional profile · credentials not verified",
  },
  {
    id: "demo-doctor-02",
    name: "Dr. Nusrat Jahan",
    specialty: "Internal Medicine",
    experienceYears: 8,
    qualification: "Qualification placeholder",
    biography:
      "A fictional internal medicine profile with synthetic availability.",
    education: ["Education placeholder", "Not a real license"],
    consultationModes: ["Video", "In person"],
    availability: "Available tomorrow",
    availableDays: ["Monday", "Wednesday", "Thursday", "Saturday"],
    slots: ["9:00 AM", "10:30 AM", "1:00 PM", "4:00 PM"],
    bookedSlots: ["1:00 PM"],
    ratingDemo: "4.8",
    consultationFeePlaceholder: "৳600 · placeholder",
    fictional: true,
    credentialPlaceholder: "Fictional profile · credentials not verified",
  },
  {
    id: "demo-doctor-03",
    name: "Dr. Tanvir Hasan",
    specialty: "Endocrinology",
    experienceYears: 12,
    qualification: "Qualification placeholder",
    biography:
      "A fictional specialist profile created only for this frontend preview.",
    education: ["Education placeholder", "Not a real license"],
    consultationModes: ["Video"],
    availability: "Limited slots",
    availableDays: ["Tuesday", "Thursday", "Saturday"],
    slots: ["10:00 AM", "12:00 PM", "4:00 PM"],
    bookedSlots: ["12:00 PM"],
    ratingDemo: "4.7",
    consultationFeePlaceholder: "৳700 · placeholder",
    fictional: true,
    credentialPlaceholder: "Fictional profile · credentials not verified",
  },
];
