import type { ConsultationMode } from "./doctor-fixtures";
import { demoDate } from "./demo-clock";

export type AppointmentStatus =
  | "Requested"
  | "Confirmed"
  | "Pending"
  | "Completed"
  | "Cancelled"
  | "Rescheduled";

export interface AppointmentFixture {
  id: string;
  doctorId: string;
  doctorName: string;
  specialty: string;
  date: string;
  time: string;
  mode: ConsultationMode;
  reason: string;
  status: AppointmentStatus;
  fictional: true;
}

export const appointmentFixtures: AppointmentFixture[] = [
  {
    id: "demo-appointment-01",
    doctorId: "demo-doctor-01",
    doctorName: "Dr. Ahmed Rahman (Demo)",
    specialty: "Cardiology",
    date: demoDate(3),
    time: "10:00 AM",
    mode: "Video",
    reason: "Routine follow-up (fictional)",
    status: "Confirmed",
    fictional: true,
  },
  {
    id: "demo-appointment-02",
    doctorId: "demo-doctor-02",
    doctorName: "Dr. Nusrat Jahan (Demo)",
    specialty: "Internal Medicine",
    date: demoDate(-12),
    time: "1:00 PM",
    mode: "In person",
    reason: "General consultation (fictional)",
    status: "Completed",
    fictional: true,
  },
  {
    id: "demo-appointment-03",
    doctorId: "demo-doctor-03",
    doctorName: "Dr. Tanvir Hasan (Demo)",
    specialty: "Endocrinology",
    date: demoDate(6),
    time: "4:00 PM",
    mode: "Video",
    reason: "Medication review (fictional)",
    status: "Requested",
    fictional: true,
  },
];
