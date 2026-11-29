import { demoDateTime } from "./demo-clock";

export interface PulseMeasurementFixture {
  id: string;
  bpm: number;
  signalQuality: "Good" | "Fair";
  measuredAt: string;
  durationSeconds: number;
  resting: boolean;
}

export const pulseMeasurementFixtures: PulseMeasurementFixture[] = [
  {
    id: "demo-pulse-01",
    bpm: 76,
    signalQuality: "Good",
    measuredAt: demoDateTime(0, "10:24"),
    durationSeconds: 30,
    resting: true,
  },
  {
    id: "demo-pulse-02",
    bpm: 72,
    signalQuality: "Good",
    measuredAt: demoDateTime(-1, "08:10"),
    durationSeconds: 30,
    resting: true,
  },
  {
    id: "demo-pulse-03",
    bpm: 78,
    signalQuality: "Fair",
    measuredAt: demoDateTime(-2, "09:02"),
    durationSeconds: 30,
    resting: false,
  },
  {
    id: "demo-pulse-04",
    bpm: 74,
    signalQuality: "Good",
    measuredAt: demoDateTime(-4, "18:30"),
    durationSeconds: 30,
    resting: true,
  },
];

export const pulseWeeklyTrend = [72, 76, 74, 80, 73, 77, 76];
