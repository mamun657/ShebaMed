import { expect, test, type Page } from "@playwright/test";
import { MongoClient } from "mongodb";

const timezone = "Asia/Dhaka";
const password = "SyntheticMedAdherePassword!";

const viewportMatrix = [
  [320, 568],
  [360, 640],
  [375, 812],
  [390, 844],
  [414, 896],
  [430, 932],
  [600, 960],
  [620, 900],
  [650, 900],
  [651, 900],
  [700, 900],
  [768, 1024],
  [800, 900],
  [900, 900],
  [1024, 768],
  [1440, 900],
] as const;

test.use({ timezoneId: timezone, locale: "en-US" });

function zoned(offsetDays = 0) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(Date.now() + offsetDays * 86400000))
      .map((part) => [part.type, part.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

async function signIn(page: Page, phone: string) {
  await page.goto("/login");
  await page.locator('input[name="phone"]').fill(phone);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login$/);
}

async function openMedAdhere(page: Page) {
  await page.goto("/patient/medications");
  await expect(page.getByRole("heading", { name: "Medications & Reminders", level: 1 })).toBeVisible();
}

async function confirm(page: Page, name: string) {
  const dialog = page.getByRole("dialog").last();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name, exact: true }).click();
}

async function registerPatient(page: Page, baseURL: string) {
  const phone = "017" + String(Date.now()).slice(-8);
  const response = await page.request.post("/api/auth/register", {
    headers: { origin: new URL(baseURL).origin },
    data: {
      name: "Synthetic MedAdhere Patient",
      phone,
      password,
      confirmPassword: password,
      role: "PATIENT",
      consent: true,
    },
  });
  expect(response.status()).toBe(201);
  await page.context().clearCookies();
  return { phone, id: String((await response.json()).id) };
}

async function expectLayoutFits(page: Page) {
  const issues = await page.evaluate(() => {
    const found: string[] = [];
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth + 1) found.push(`page overflow ${root.scrollWidth}>${root.clientWidth}`);
    const selectors =
      ".med-module .panel, .med-module button, .med-module input, .med-module select, [role=dialog] button, [role=dialog] input, [role=dialog] select";
    for (const element of Array.from(document.querySelectorAll<HTMLElement>(selectors))) {
      const box = element.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      if (element.closest(".table-scroll, [role=tablist]")) continue;
      if (box.right > root.clientWidth + 1 || box.left < -1)
        found.push(
          `${element.tagName.toLowerCase()} "${(element.textContent || element.getAttribute("aria-label") || "").trim().slice(0, 30)}" outside viewport`,
        );
    }
    const groups = Array.from(document.querySelectorAll<HTMLElement>(".med-module .demo-actions, [role=dialog] .demo-actions"));
    for (const group of groups) {
      const boxes = Array.from(group.querySelectorAll<HTMLElement>("button, a"))
        .map((element) => element.getBoundingClientRect())
        .filter((box) => box.width && box.height);
      for (let i = 0; i < boxes.length; i += 1)
        for (let j = i + 1; j < boxes.length; j += 1) {
          const a = boxes[i];
          const b = boxes[j];
          if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)
            found.push("overlapping buttons");
        }
    }
    return found;
  });
  expect(issues).toEqual([]);
}

test("authenticated patient manages persistent medication plans end to end", async ({ page, baseURL }, testInfo) => {
  test.skip(!process.env.E2E_MONGODB_URI, "Configure E2E_MONGODB_URI for the disposable database used by the app server");
  test.skip(testInfo.project.name === "mobile", "The desktop project runs the full journey; responsive coverage runs separately.");
  test.skip(zoned().hour >= 23, "Exact-time doses are scheduled later today in Asia/Dhaka.");
  test.setTimeout(300_000);

  const client = new MongoClient(process.env.E2E_MONGODB_URI!);
  await client.connect();
  try {
    const db = client.db(process.env.E2E_MONGODB_DB_NAME || undefined);
    const patient = await registerPatient(page, baseURL!);
    await db.collection("medical_documents").insertOne({
      patientId: patient.id,
      status: "COMPLETED",
      verification: "PATIENT_CONFIRMED",
      filename: "synthetic-prescription.pdf",
      title: "Synthetic prescription",
      pageCount: 1,
      createdAt: new Date(),
      confirmed: {
        prescription: {
          prescriber: "Synthetic Clinician",
          medicines: [
            {
              name: "Losartan",
              strength: "50 mg",
              dosage: "1 tablet",
              frequency: "Once daily",
              page: 1,
              sourceText: "Losartan 50 mg 1+0+0",
              review: "READ_FROM_DOCUMENT",
            },
          ],
        },
      },
    });

    await signIn(page, patient.phone);
    await openMedAdhere(page);
    await expect(page.getByText("No scheduled doses on this day")).toBeVisible();
    await page.getByRole("tab", { name: "Medication Plans" }).click();
    await expect(page.getByText("No medication plans yet")).toBeVisible();

    await page.getByRole("button", { name: "Add medication plan" }).click();
    const form = page.getByRole("dialog");
    await form.getByRole("button", { name: "Save plan" }).click();
    await expect(form.locator(".field-error").first()).toBeVisible();
    await form.getByLabel("Plan name").fill("Synthetic evening plan");
    await form.getByLabel("Start date").first().fill(zoned().date);
    await form.getByLabel("Medicine name").first().fill("Amlodipine");
    await form.getByLabel("Strength").first().fill("5 mg");
    await form.getByLabel("Dosage").first().fill("1 tablet");
    await form.getByLabel("Frequency").first().fill("Twice daily");
    await form.getByLabel("Dose time 1", { exact: true }).first().fill("23:55");
    await form.getByRole("button", { name: "Add time" }).first().click();
    await form.getByLabel("Dose time 2", { exact: true }).first().fill("23:56");
    await form.getByRole("button", { name: "Add another medicine" }).click();
    await form.getByLabel("Medicine name").nth(1).fill("Metformin");
    await form.getByLabel("Strength").nth(1).fill("500 mg");
    await form.getByLabel("Dosage").nth(1).fill("1 tablet");
    await form.getByLabel("Frequency").nth(1).fill("Once daily");
    await form.getByLabel("Dose time 1", { exact: true }).nth(1).fill("23:57");
    await form.getByRole("button", { name: "Save plan" }).click();
    await expect(page.getByText("Medication plan saved.")).toBeVisible();

    await page.reload();
    await expect(page.getByRole("heading", { name: "Medications & Reminders", level: 1 })).toBeVisible();
    await page.getByRole("tab", { name: "Medication Plans" }).click();
    await expect(page.getByText("Synthetic evening plan")).toBeVisible();
    await expect(page.getByText("Amlodipine").first()).toBeVisible();
    await expect(page.getByText("Metformin").first()).toBeVisible();

    await page.getByRole("tab", { name: "Today’s Schedule" }).click();
    await expect(page.getByRole("button", { name: "Mark as taken" })).toHaveCount(3);
    await page.getByRole("button", { name: "Mark as taken" }).first().click();
    await expect(page.getByText("Dose marked as taken (self-reported).")).toBeVisible();
    await expect(page.getByRole("button", { name: "Change to skipped" })).toHaveCount(1);
    await page.getByRole("button", { name: "Skip dose" }).first().click();
    await confirm(page, "Skip dose");
    await expect(page.getByText("Dose marked as skipped.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Change to taken" })).toHaveCount(1);
    await page.getByRole("button", { name: "Snooze 10 minutes" }).first().click();
    await expect(page.getByText("Reminder snoozed for 10 minutes.")).toBeVisible();
    await expect(page.getByText(/Snoozed until/).first()).toBeVisible();

    await page.getByRole("tab", { name: "Medication Plans" }).click();
    await page.getByRole("button", { name: "Edit schedule" }).click();
    const editForm = page.getByRole("dialog");
    await editForm.getByLabel("Dose time 1", { exact: true }).nth(1).fill("23:58");
    await editForm.getByRole("button", { name: "Save plan" }).click();
    await confirm(page, "Save changes");
    await expect(page.getByText("Medication plan updated.")).toBeVisible();

    await page.getByRole("button", { name: "Pause plan" }).click();
    await confirm(page, "Pause plan");
    await expect(page.getByText("Plan paused. Reminders are stopped until you resume it.")).toBeVisible();
    await page.getByRole("button", { name: "Resume plan" }).click();
    await expect(page.getByText("Plan resumed.")).toBeVisible();
    await page.getByRole("button", { name: "Cancel plan" }).click();
    await confirm(page, "Cancel plan");
    await expect(page.getByText("Plan cancelled.")).toBeVisible();

    await page.getByRole("tab", { name: "Prescription Review" }).click();
    await expect(page.getByText("Losartan 50 mg 1+0+0").first()).toBeVisible();
    await page.getByRole("button", { name: "Add to plan" }).first().click();
    const prescriptionForm = page.getByRole("dialog");
    await expect(prescriptionForm.getByLabel("Medicine name").first()).toHaveValue("Losartan");
    await prescriptionForm.getByLabel("Plan name").fill("Synthetic prescription plan");
    await prescriptionForm.getByLabel("Dose time 1", { exact: true }).first().fill("23:59");
    await prescriptionForm.getByRole("button", { name: "Save plan" }).click();
    await expect(page.getByText("Medication plan saved.")).toBeVisible();

    await page.getByRole("tab", { name: "Adherence" }).click();
    await expect(page.getByRole("columnheader", { name: "Medicine" })).toBeVisible();
    await expect(page.getByRole("row", { name: "Amlodipine 5 mg 1 1 0 50%" })).toBeVisible();

    await page.getByRole("tab", { name: "Reminders" }).click();
    await expect(page.getByRole("heading", { name: "Reminder delivery" })).toBeVisible();
    await page.getByLabel("Remind me").selectOption("10");
    await page.getByLabel("Default snooze").selectOption("30");
    await page.getByRole("button", { name: "Save preferences" }).click();
    await expect(page.getByText("Reminder preferences saved.")).toBeVisible();

    await page.context().clearCookies();
    await signIn(page, patient.phone);
    await openMedAdhere(page);
    await page.getByRole("tab", { name: "Medication Plans" }).click();
    await expect(page.getByText("Synthetic evening plan")).toBeVisible();
    await expect(page.getByText("Synthetic prescription plan")).toBeVisible();
    await page.getByRole("tab", { name: "Reminders" }).click();
    await expect(page.getByRole("heading", { name: "Reminder delivery" })).toBeVisible();
    await expect(page.getByLabel("Remind me")).toHaveValue("10");
    await expect(page.getByLabel("Default snooze")).toHaveValue("30");
  } finally {
    await client.close();
  }
});

test("authenticated MedAdhere fits the 16-viewport matrix", async ({ page, baseURL }, testInfo) => {
  test.skip(!process.env.E2E_MONGODB_URI, "Configure E2E_MONGODB_URI for the disposable database used by the app server");
  test.skip(testInfo.project.name === "mobile", "The desktop project runs the explicit viewport matrix.");
  test.setTimeout(420_000);

  const patient = await registerPatient(page, baseURL!);
  await signIn(page, patient.phone);
  const origin = new URL(baseURL!).origin;
  const created = await page.request.post("/api/medadhere/plans", {
    headers: { origin, "Idempotency-Key": "responsive-" + patient.id },
    data: {
      name: "Synthetic responsive plan with a deliberately long descriptive name for wrapping",
      startDate: zoned().date,
      endDate: zoned(30).date,
      timezone,
      instructions: "",
      medicines: [
        {
          name: "Amlodipine besylate extended release",
          strength: "5 mg",
          dosage: "1 tablet",
          route: "By mouth",
          frequency: "Twice daily",
          times: ["08:00", "20:00"],
          weekdays: [0, 1, 2, 3, 4, 5, 6],
          asNeeded: false,
          instructions: "After food",
        },
        {
          name: "Paracetamol",
          strength: "500 mg",
          dosage: "1 tablet",
          route: "By mouth",
          frequency: "As needed",
          times: [],
          weekdays: [0, 1, 2, 3, 4, 5, 6],
          asNeeded: true,
          instructions: "",
        },
      ],
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  await openMedAdhere(page);

  const tabs = ["Today’s Schedule", "Medication Plans", "Prescription Review", "Reminders", "Adherence"];
  for (const [width, height] of viewportMatrix) {
    await page.setViewportSize({ width, height });
    for (const name of tabs) {
      const tab = page.getByRole("tab", { name });
      await tab.scrollIntoViewIfNeeded();
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      await page.waitForTimeout(200);
      await expectLayoutFits(page);
      const box = await tab.boundingBox();
      expect(box?.height ?? 0, `${name} tab height at ${width}px`).toBeGreaterThanOrEqual(36);
    }
    await page.getByRole("tab", { name: "Medication Plans" }).click();
    await page.getByRole("button", { name: "Add medication plan" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expectLayoutFits(page);
    const save = dialog.getByRole("button", { name: "Save plan" });
    await save.scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toBeHidden();
  }
});
