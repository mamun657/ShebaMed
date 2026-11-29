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
    measuredAt: "2026-11-29T10:24:00",
    durationSeconds: 30,
    resting: true,
  },
  {
    id: "demo-pulse-02",
    bpm: 72,
    signalQuality: "Good",
    measuredAt: "2026-11-28T08:10:00",
    durationSeconds: 30,
    resting: true,
  },
  {
    id: "demo-pulse-03",
    bpm: 78,
    signalQuality: "Fair",
    measuredAt: "2026-11-27T09:02:00",
    durationSeconds: 30,
    resting: false,
  },
  {
    id: "demo-pulse-04",
    bpm: 74,
    signalQuality: "Good",
    measuredAt: "2026-11-25T18:30:00",
    durationSeconds: 30,
    resting: true,
  },
];

export const pulseWeeklyTrend = [72, 76, 74, 80, 73, 77, 76];
