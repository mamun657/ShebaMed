import { expect, it } from "vitest";
import { formatReportDate, formatUploadTime, isReportDate } from "../lib/record-dates";

it("keeps report dates unchanged and converts upload instants across Dhaka midnight", () => {
  expect(formatUploadTime("2026-12-02T17:59:00.000Z")).toBe("2 Dec 2026, 23:59 (Asia/Dhaka)");
  expect(formatUploadTime("2026-12-02T18:00:00.000Z")).toBe("3 Dec 2026, 00:00 (Asia/Dhaka)");
  expect(formatUploadTime("2026-12-02T20:22:54.000Z")).toBe("3 Dec 2026, 02:22 (Asia/Dhaka)");
  expect(formatUploadTime("2026-12-03T00:00:00.000Z")).toBe("3 Dec 2026, 06:00 (Asia/Dhaka)");
  expect(formatUploadTime("2026-12-03")).toBeNull();
  expect(formatReportDate("2026-12-03")).toBe("3 Dec 2026");
  expect(formatReportDate(null)).toBeNull();
  expect(isReportDate("2026-02-29")).toBe(false);
  expect(isReportDate("2028-02-29")).toBe(true);
});
