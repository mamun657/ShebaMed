import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e-telemedicine",
  fullyParallel: false,
  workers: 1,
  timeout: 180000,
  expect: { timeout: 20000 },
  retries: 0,
  use: {
    baseURL: "http://localhost:3100",
    // Kept light for 8 GB machines: two real Chromium participants with fake
    // media already dominate memory. Evidence screenshots are taken explicitly.
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
  },
  outputDir: "test-results/telemedicine/artifacts",
  reporter: [["list"], ["html", { outputFolder: "test-results/telemedicine/report", open: "never" }]],
});
