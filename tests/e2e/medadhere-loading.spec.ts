import { expect, test, type Page, type Route } from "@playwright/test";

const today = new Date().toISOString().slice(0, 10);
const emptySchedule = {
  date: today,
  today,
  timezone: "Asia/Dhaka",
  doses: [],
  prn: [],
};
const emptyOverview = {
  today,
  timezone: "Asia/Dhaka",
  activeMedications: 0,
  activePlans: 0,
  scheduledPlans: 0,
  todayDoses: 0,
  todayTaken: 0,
  nextDose: null,
};
const emptyReminders = {
  preferences: {
    inApp: true,
    webPush: false,
    email: false,
    leadMinutes: 0,
    defaultSnoozeMinutes: 10,
    showMedicineNames: false,
    timezone: "Asia/Dhaka",
  },
  channels: { inApp: true, webPush: false, email: false, workerOnline: true },
  vapidPublicKey: null,
  subscriptions: [],
};

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function mockSession(route: Route) {
  await route.fulfill({
    json: {
      user: {
        _id: "synthetic-patient",
        name: "Synthetic Patient",
        role: "PATIENT",
        shebamedId: "SM-P-SYNTHETIC",
        phoneE164: "+8801700000000",
        professionalStatus: null,
        status: "ACTIVE",
        createdAt: new Date().toISOString(),
      },
      profile: null,
    },
  });
}

async function mockCommonApi(page: Page, handlers: {
  schedule: (route: Route) => Promise<void>;
  overview: (route: Route) => Promise<void>;
  reminders?: (route: Route) => Promise<void>;
  plans?: (route: Route) => Promise<void>;
  prescriptions?: (route: Route) => Promise<void>;
}) {
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api\//, "");
    if (path === "auth/me") return mockSession(route);
    if (path === "medadhere/schedule") return handlers.schedule(route);
    if (path === "medadhere/overview") return handlers.overview(route);
    if (path === "medadhere/reminders")
      return handlers.reminders?.(route) ?? route.fulfill({ json: emptyReminders });
    if (path === "medadhere/plans")
      return handlers.plans?.(route) ?? route.fulfill({ json: { plans: [] } });
    if (path === "medadhere/prescriptions")
      return handlers.prescriptions?.(route) ?? route.fulfill({ json: { prescriptions: [] } });
    if (path === "medadhere/notifications")
      return route.fulfill({ json: { notifications: [], unread: 0 } });
    return route.fulfill({ json: {} });
  });
}

test("schedule renders independently and optional medication resources are lazy", async ({ page }) => {
  const scheduleGate = deferred();
  const overviewGate = deferred();
  const remindersGate = deferred();
  const prescriptionsGate = deferred();
  const plansGate = deferred();
  const counts = { schedule: 0, overview: 0, reminders: 0, prescriptions: 0, plans: 0 };

  await mockCommonApi(page, {
    schedule: async (route) => {
      counts.schedule += 1;
      await scheduleGate.promise;
      await route.fulfill({ json: emptySchedule });
    },
    overview: async (route) => {
      counts.overview += 1;
      await overviewGate.promise;
      await route.fulfill({ status: 503, json: { error: "Unavailable" } });
    },
    reminders: async (route) => {
      counts.reminders += 1;
      await remindersGate.promise;
      await route.fulfill({ json: emptyReminders });
    },
    prescriptions: async (route) => {
      counts.prescriptions += 1;
      await prescriptionsGate.promise;
      await route.fulfill({ json: { prescriptions: [] } });
    },
    plans: async (route) => {
      counts.plans += 1;
      await plansGate.promise;
      await route.fulfill({ json: { plans: [] } });
    },
  });

  await page.goto("/patient/medications");
  await expect(page.getByRole("heading", { name: "Medications & Reminders", level: 1 })).toBeVisible();
  await expect.poll(() => counts.schedule).toBe(1);
  await expect.poll(() => counts.reminders).toBe(1);
  expect(counts.overview).toBe(0);
  expect(counts.plans).toBe(0);
  expect(counts.prescriptions).toBe(0);

  scheduleGate.resolve();
  await expect(page.getByRole("heading", { name: "Today’s Medicines", level: 2 })).toBeVisible();
  await expect(page.getByText("No medicines for today")).toBeVisible();
  await expect(page.locator(".med-next-line")).toContainText("Checking upcoming medicines…");
  await expect.poll(() => counts.overview).toBe(1);
  expect(counts.prescriptions).toBe(0);

  await page.getByRole("button", { name: "Add Medicine" }).first().click();
  const form = page.getByRole("dialog");
  await expect(form.getByLabel("Medicine name")).toBeVisible();
  await expect.poll(() => counts.prescriptions).toBe(1);
  expect(counts.plans).toBe(0);
  prescriptionsGate.resolve();
  await form.getByRole("button", { name: "Cancel" }).click();

  overviewGate.resolve();
  await expect(page.locator(".med-next-line")).toContainText("temporarily unavailable");
  await expect(page.locator(".med-next-line")).not.toContainText("No more medicines scheduled.");
  await expect(page.getByText("No medicines for today")).toBeVisible();

  await page.getByRole("tab", { name: "My Medicines" }).click();
  await expect.poll(() => counts.plans).toBe(1);
  await expect(page.getByText("Loading medicine plans…")).toBeVisible();
  await expect(page.getByText("No medicines yet")).toHaveCount(0);
  plansGate.resolve();
  await expect(page.getByText("No medicines yet")).toBeVisible();

  remindersGate.resolve();
});

test("dashboard refreshes do not overlap or reload optional resources", async ({ page }) => {
  const secondScheduleGate = deferred();
  let scheduleRequests = 0;
  let activeSchedules = 0;
  let maxActiveSchedules = 0;
  let overviewRequests = 0;
  let reminderRequests = 0;
  let plansRequests = 0;
  let prescriptionRequests = 0;

  await mockCommonApi(page, {
    schedule: async (route) => {
      scheduleRequests += 1;
      activeSchedules += 1;
      maxActiveSchedules = Math.max(maxActiveSchedules, activeSchedules);
      if (scheduleRequests === 2) await secondScheduleGate.promise;
      await route.fulfill({ json: emptySchedule });
      activeSchedules -= 1;
    },
    overview: async (route) => {
      overviewRequests += 1;
      await route.fulfill({ json: emptyOverview });
    },
    reminders: async (route) => {
      reminderRequests += 1;
      await route.fulfill({ json: emptyReminders });
    },
    plans: async (route) => {
      plansRequests += 1;
      await route.fulfill({ json: { plans: [] } });
    },
    prescriptions: async (route) => {
      prescriptionRequests += 1;
      await route.fulfill({ json: { prescriptions: [] } });
    },
  });

  await page.goto("/patient/medications");
  await expect(page.getByRole("heading", { name: "Today’s Medicines", level: 2 })).toBeVisible();
  await expect(page.locator(".med-next-line")).toContainText("No more medicines scheduled.");
  await page.evaluate(() => {
    window.dispatchEvent(new Event("medadhere-data-changed"));
    window.dispatchEvent(new Event("medadhere-data-changed"));
  });
  await expect.poll(() => scheduleRequests).toBe(2);
  await page.waitForTimeout(100);
  expect(scheduleRequests).toBe(2);
  secondScheduleGate.resolve();
  await expect.poll(() => scheduleRequests).toBe(3);
  await expect.poll(() => overviewRequests).toBe(3);
  expect(maxActiveSchedules).toBe(1);
  expect(reminderRequests).toBe(1);
  expect(plansRequests).toBe(0);
  expect(prescriptionRequests).toBe(0);
});
