import { describe, expect, it } from "vitest";
import {
  adherenceSummary,
  formatDemoDate,
  formatDemoDateTime,
  filterDoctors,
  filterPharmacies,
  getDailyMedicationDoses,
  getNextMedicationDose,
  isSlotBookable,
  nextOrderStatus,
  occupiedSlots,
  planDurationDays,
  timesFromFrequency,
  validateMedicationPlan,
  type MedicationPlanDraft,
} from "../lib/demo-ui";
import { doctorFixtures } from "../demo/doctor-fixtures";
import {
  medicationFixtures,
  medicationPlanFixtures,
  weeklyMedicationHistoryFixtures,
} from "../demo/medication-fixtures";
import { pharmacyFixtures } from "../demo/pharmacy-fixtures";
import { pharmacyLocation } from "../components/pharmacy/pharmacy-card";
import { pulseMeasurementFixtures } from "../demo/pulse-fixtures";
import { appointmentFixtures } from "../demo/appointment-fixtures";
import {
  addDaysIso,
  DEMO_TODAY,
  toLocalIsoDate,
  weekdayShort,
} from "../demo/demo-clock";

const validPlan: MedicationPlanDraft = {
  name: "Morning plan",
  startDate: "2026-11-01",
  endDate: "2026-12-01",
  medicines: [
    {
      name: medicationFixtures[0].name,
      strength: medicationFixtures[0].strength,
      dosage: "1 tablet",
      frequency: "Once daily",
      times: { morning: true, afternoon: false, night: false },
    },
  ],
};

describe("demo clock", () => {
  it("formats local calendar dates without UTC shifting", () => {
    expect(toLocalIsoDate(new Date(2026, 0, 1, 0, 30))).toBe("2026-01-01");
  });

  it("adds days using calendar arithmetic across year and leap-day boundaries", () => {
    expect(addDaysIso("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysIso("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDaysIso("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("returns weekday labels from UTC calendar dates", () => {
    expect(weekdayShort("2026-11-29")).toBe("Sun");
  });
});

describe("demo date formatting", () => {
  it("formats dates and date-times using the English day-month-year style", () => {
    expect(formatDemoDate("2026-12-02")).toBe("2 Dec 2026");
    expect(formatDemoDateTime("2026-12-02", "10:00 AM")).toBe(
      "2 Dec 2026, 10:00 AM",
    );
    expect(formatDemoDateTime("2026-11-29T10:24")).toBe(
      "29 Nov 2026, 10:24 AM",
    );
  });
});

describe("synthetic demo fixtures", () => {
  it("labels pharmacy distances as sample estimates without duplicating the unit", () => {
    expect(pharmacyLocation(pharmacyFixtures[0], "en")).toBe(
      "Dhanmondi · 1.2 km · sample estimate",
    );
  });

  it("keeps appointments and plan dates relative to today", () => {
    const activeAppointments = appointmentFixtures.filter(
      (appointment) =>
        appointment.status !== "Completed" &&
        appointment.status !== "Cancelled",
    );
    const pastAppointment = appointmentFixtures.find(
      (appointment) => appointment.status === "Completed",
    );
    const wellnessPlan = medicationPlanFixtures[0];

    expect(activeAppointments.every(({ date }) => date >= DEMO_TODAY)).toBe(true);
    expect(
      pastAppointment !== undefined && pastAppointment.date < DEMO_TODAY,
    ).toBe(true);
    expect(wellnessPlan.startDate <= DEMO_TODAY).toBe(true);
    expect(DEMO_TODAY <= wellnessPlan.endDate).toBe(true);
  });

  it("uses clearly fictional profiles and common generic medicines", () => {
    expect(doctorFixtures.every((doctor) => doctor.fictional)).toBe(true);
    expect(pharmacyFixtures.every((pharmacy) => pharmacy.fictional)).toBe(true);
    expect(medicationFixtures.map((medicine) => medicine.name)).toEqual(
      expect.arrayContaining([
        "Amlodipine",
        "Metformin",
        "Atorvastatin",
        "Pantoprazole",
      ]),
    );
    expect(pulseMeasurementFixtures.length).toBeGreaterThan(0);
    expect(appointmentFixtures.every((appointment) => appointment.fictional)).toBe(
      true,
    );
  });
});

describe("validateMedicationPlan", () => {
  it("accepts a complete plan", () => {
    expect(validateMedicationPlan(validPlan)).toEqual({});
  });

  it("requires a start date", () => {
    expect(
      validateMedicationPlan({ ...validPlan, startDate: "" }),
    ).toHaveProperty("startDate");
  });

  it("reports missing fields, missing schedule, and an end date before start", () => {
    expect(
      validateMedicationPlan({
        name: " ",
        startDate: "2026-12-01",
        endDate: "2026-10-01",
        medicines: [
          {
            name: "",
            strength: "",
            dosage: "",
            frequency: "",
            times: { morning: false, afternoon: false, night: false },
          },
        ],
      }),
    ).toMatchObject({
      name: expect.any(String),
      endDate: expect.any(String),
      "medicines.0.name": expect.any(String),
      "medicines.0.strength": expect.any(String),
      "medicines.0.dosage": expect.any(String),
      "medicines.0.frequency": expect.any(String),
      "medicines.0.times": expect.any(String),
    });
  });

  it("requires at least one medicine", () => {
    expect(validateMedicationPlan({ ...validPlan, medicines: [] })).toHaveProperty(
      "medicines",
    );
  });
});

describe("planDurationDays", () => {
  it("returns calendar-day distance and handles invalid dates", () => {
    expect(planDurationDays("2026-11-29", "2026-12-29")).toBe(30);
    expect(planDurationDays("2026-12-01", "2026-11-30")).toBe(-1);
    expect(planDurationDays("", "2026-12-01")).toBe(0);
  });
});

describe("timesFromFrequency", () => {
  it("uses the matching evening or night slot when no multiple dose frequency is present", () => {
    expect(timesFromFrequency("At BEDTIME")).toEqual({
      morning: false,
      afternoon: false,
      night: true,
    });
    expect(timesFromFrequency("Night")).toEqual({
      morning: false,
      afternoon: false,
      night: true,
    });
    expect(timesFromFrequency("Once daily in the evening")).toEqual({
      morning: false,
      afternoon: false,
      night: true,
    });
  });

  it("maps twice-daily and equivalent abbreviations to morning and night", () => {
    const expected = { morning: true, afternoon: false, night: true };
    expect(timesFromFrequency("Twice daily")).toEqual(expected);
    expect(timesFromFrequency("2 TIMES per day")).toEqual(expected);
    expect(timesFromFrequency("BD")).toEqual(expected);
    expect(timesFromFrequency("bid")).toEqual(expected);
  });

  it("maps three-times-daily frequencies to all slots", () => {
    const expected = { morning: true, afternoon: true, night: true };
    expect(timesFromFrequency("Three times daily")).toEqual(expected);
    expect(timesFromFrequency("3 TIMES")).toEqual(expected);
    expect(timesFromFrequency("TDS")).toEqual(expected);
    expect(timesFromFrequency("tid")).toEqual(expected);
  });

  it("defaults other frequencies to morning only", () => {
    expect(timesFromFrequency("Once daily")).toEqual({
      morning: true,
      afternoon: false,
      night: false,
    });
  });
});

describe("adherenceSummary", () => {
  it("calculates rounded adherence and pending count", () => {
    expect(
      adherenceSummary([
        { status: "Taken" },
        { status: "taken" },
        { status: "Skipped" },
        { status: "Missed" },
        { status: "Pending" },
        { status: "Upcoming" },
      ]),
    ).toEqual({ taken: 2, skipped: 1, missed: 1, pending: 2, rate: 50 });
  });

  it("returns zero rate when no doses are completed", () => {
    expect(adherenceSummary([{ status: "Pending" }])).toEqual({
      taken: 0,
      skipped: 0,
      missed: 0,
      pending: 1,
      rate: 0,
    });
  });
});

describe("scheduled medication doses", () => {
  it("creates one dose entry per scheduled time and selects the next dose", () => {
    const doses = getDailyMedicationDoses(medicationFixtures);
    const metforminDoses = doses.filter(
      (dose) => dose.medicationName === "Metformin",
    );
    expect(doses).toHaveLength(5);
    expect(metforminDoses.map((dose) => dose.time)).toEqual([
      "8:00 AM",
      "8:00 PM",
    ]);
    expect(getNextMedicationDose(doses)?.medicationName).toBe("Pantoprazole");
  });

  it("combines fixture history with today's live dose states", () => {
    const doses = getDailyMedicationDoses(medicationFixtures);
    const history = weeklyMedicationHistoryFixtures.flatMap((day) => day.doses);
    const firstSummary = adherenceSummary([...history, ...doses]);
    const updatedDoses = doses.map((dose) =>
      dose.id === "demo-dose-metformin-morning"
        ? { ...dose, status: "Taken" as const }
        : dose,
    );
    const updatedSummary = adherenceSummary([...history, ...updatedDoses]);
    expect(firstSummary.rate).toBe(79);
    expect(updatedSummary.rate).toBe(80);
  });
});

describe("isSlotBookable", () => {
  it("rejects a booked time without regard to case or whitespace", () => {
    expect(isSlotBookable("11:00 AM", [" 11:00 am "])).toBe(false);
    expect(isSlotBookable("10:00 AM", ["11:00 AM"])).toBe(true);
  });
});

describe("occupiedSlots", () => {
  it("combines static and active appointments, excluding cancelled or selected appointments", () => {
    const doctor = doctorFixtures[0];
    const activeAppointment = {
      ...appointmentFixtures[0],
      date: "2026-12-02",
      time: "10:00 AM",
      status: "Confirmed" as const,
    };
    const otherDoctorAppointment = {
      ...appointmentFixtures[1],
      date: "2026-12-02",
      time: "2:00 PM",
    };
    const cancelledAppointment = {
      ...appointmentFixtures[2],
      doctorId: doctor.id,
      date: "2026-12-02",
      time: "3:00 PM",
      status: "Cancelled" as const,
    };
    const otherActiveAppointment = {
      ...appointmentFixtures[2],
      id: "demo-appointment-same-day",
      doctorId: doctor.id,
      date: "2026-12-02",
      time: "5:00 PM",
      status: "Pending" as const,
    };
    const appointments = [
      activeAppointment,
      otherDoctorAppointment,
      cancelledAppointment,
      otherActiveAppointment,
    ];
    const occupied = occupiedSlots(doctor, "2026-12-02", appointments);

    expect(occupied).toEqual(
      expect.arrayContaining(["11:00 AM", "10:00 AM", "5:00 PM"]),
    );
    expect(occupied).not.toContain("2:00 PM");
    expect(occupied).not.toContain("3:00 PM");
    expect(
      occupiedSlots(
        doctor,
        "2026-12-02",
        appointments,
        activeAppointment.id,
      ),
    ).not.toContain("10:00 AM");
    expect(occupiedSlots(doctor, "2026-12-03", appointments)).not.toContain(
      "10:00 AM",
    );
  });
});

describe("directory filters", () => {
  it("combines doctor query, specialty, mode, and availability filters", () => {
    expect(
      filterDoctors(doctorFixtures, {
        query: "Ahmed",
        specialty: "Cardiology",
        mode: "Video",
        availability: "Monday",
      }).map((doctor) => doctor.id),
    ).toEqual(["demo-doctor-01"]);
    expect(
      filterDoctors(doctorFixtures, {
        query: "no matching profile",
      }),
    ).toEqual([]);
  });

  it("combines pharmacy query and area filters", () => {
    expect(
      filterPharmacies(pharmacyFixtures, {
        query: "healthplus",
        area: "Dhanmondi",
      }).map((pharmacy) => pharmacy.id),
    ).toEqual(["demo-pharmacy-03"]);
    expect(filterPharmacies(pharmacyFixtures, { area: "Nowhere" })).toEqual([]);
  });
});

describe("nextOrderStatus", () => {
  it("advances through the demo request workflow", () => {
    const statuses = ["Draft"];
    let status = nextOrderStatus("Draft");
    while (status !== "Completed") {
      statuses.push(status);
      status = nextOrderStatus(status);
    }
    statuses.push(status);
    expect(statuses).toEqual([
      "Draft",
      "Requested",
      "Accepted",
      "Preparing",
      "Ready for Pickup",
      "Completed",
    ]);
  });

  it("keeps cancelled and completed orders terminal", () => {
    expect(nextOrderStatus("Cancelled")).toBe("Cancelled");
    expect(nextOrderStatus("Completed")).toBe("Completed");
  });
});
