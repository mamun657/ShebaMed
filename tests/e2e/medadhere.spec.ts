import { expect, test, type Page } from "@playwright/test";
import { MongoClient } from "mongodb";
import { configureDns } from "../../lib/db";

configureDns();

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

function slotPlan() {
  const { hour } = zoned();
  const slots: { slot: string; time: string; label: string }[] = [];
  if (hour < 12) slots.push({ slot: "MORNING", time: "11:59", label: "Morning" });
  else if (hour < 17) slots.push({ slot: "AFTERNOON", time: "16:59", label: "Afternoon" });
  if (hour < 23) slots.push({ slot: "NIGHT", time: "23:55", label: "Night" });
  return slots.slice(0, 2);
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

test("authenticated patient manages medicines end to end", async ({ page, baseURL }, testInfo) => {
  test.skip(!process.env.E2E_MONGODB_URI, "Configure E2E_MONGODB_URI for the disposable database used by the app server");
  test.skip(testInfo.project.name === "mobile", "The desktop project runs the full journey; responsive coverage runs separately.");
  const slots = slotPlan();
  test.skip(slots.length === 0, "Exact-time doses are scheduled later today in Asia/Dhaka.");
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
    await expect(page.getByRole("heading", { name: "Today’s Medicines", level: 2 })).toBeVisible();
    await expect(page.getByText("No medicines for today")).toBeVisible();

    await page.getByRole("button", { name: "Add Medicine" }).first().click();
    const form = page.getByRole("dialog");
    await expect(form).toBeVisible();
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(form.locator(".field-error").first()).toBeVisible();
    await form.getByLabel("Medicine name").fill("Amlodipine");
    await form.getByLabel("Dose / strength").fill("5 mg");
    const times = form.locator('input[type="time"]');
    for (const [index, slot] of slots.entries()) {
      await form.getByRole("button", { name: slot.label, exact: true }).click();
      await times.nth(index).fill(slot.time);
    }
    await form.getByLabel("Start date").fill(zoned().date);
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Medicine saved.")).toBeVisible();

    for (const slot of slots) {
      const section = page.locator(".med-slot", { has: page.getByRole("heading", { name: slot.label, level: 3 }) });
      await expect(section.getByText("Amlodipine")).toBeVisible();
      await expect(section.getByRole("button", { name: "Mark as Taken" })).toBeVisible();
    }
    await expect(page.getByText(`0 of ${slots.length} medicines taken today`)).toBeVisible();
    const nextLine = page.locator(".med-next-line");
    await expect(nextLine).toContainText("Amlodipine");

    await page.getByRole("button", { name: "Mark as Taken" }).first().click();
    await expect(page.getByText("Dose marked as taken (self-reported).")).toBeVisible();
    await expect(page.getByText(`1 of ${slots.length} medicines taken today`)).toBeVisible();
    await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(1);
    if (slots.length > 1) {
      await expect(nextLine).toContainText(slots[1].label === "Night" ? "11:55 PM" : "4:59 PM");
      await page.getByRole("button", { name: "Skip" }).first().click();
      await confirm(page, "Skip dose");
      await expect(page.getByText("Dose marked as skipped.")).toBeVisible();
    } else {
      await expect(nextLine).toContainText("Tomorrow");
    }

    await page.getByRole("tab", { name: "My Medicines" }).click();
    const card = page.locator(".med-med-card", { hasText: "Amlodipine" });
    await expect(card.getByRole("heading", { name: /Amlodipine 5 mg/ })).toBeVisible();
    const toggle = card.getByRole("switch");
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await toggle.click();
    await confirm(page, "Pause");
    await expect(page.getByText("Medicine paused. Reminders are stopped until you resume.")).toBeVisible();
    await expect(card.getByRole("switch")).toHaveAttribute("aria-checked", "false");
    await card.getByRole("switch").click();
    await expect(page.getByText("Medicine resumed.")).toBeVisible();

    await card.getByRole("button", { name: "Edit" }).click();
    const editForm = page.getByRole("dialog");
    await expect(editForm.getByLabel("Medicine name")).toHaveValue("Amlodipine");
    await editForm.getByLabel("Dose / strength").fill("10 mg");
    await editForm.getByRole("button", { name: "Save", exact: true }).click();
    await confirm(page, "Save changes");
    await expect(page.getByText("Medicine updated.")).toBeVisible();
    await expect(card.getByRole("heading", { name: /Amlodipine 10 mg/ })).toBeVisible();

    await page.getByRole("button", { name: "Add Medicine" }).first().click();
    const prefilled = page.getByRole("dialog");
    await prefilled.getByLabel(/Fill from a confirmed prescription/).selectOption({ label: "Losartan 50 mg" });
    await expect(prefilled.getByLabel("Medicine name")).toHaveValue("Losartan");
    await prefilled.getByRole("button", { name: "Cancel", exact: true }).click();

    await card.getByRole("button", { name: "Stop medicine" }).click();
    await confirm(page, "Stop medicine");
    await expect(page.getByText("Medicine stopped.")).toBeVisible();
    await page.locator(".med-stopped summary").click();
    await expect(page.locator(".med-stopped").getByText("Amlodipine")).toBeVisible();

    await page.getByRole("tab", { name: "Today’s Medicines" }).click();
    await page.getByRole("button", { name: "Reminder settings" }).click();
    const settings = page.getByRole("dialog");
    await expect(settings).toBeVisible();
    await settings.getByLabel("Remind me").selectOption("10");
    await settings.getByLabel("Time zone").selectOption("Asia/Dhaka");
    await settings.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Reminder preferences saved.")).toBeVisible();

    await page.context().clearCookies();
    await signIn(page, patient.phone);
    await openMedAdhere(page);
    await page.goto("/patient/medications?tab=medicines");
    await expect(page.locator(".med-stopped summary")).toBeVisible();
    await page.goto("/patient/medications?tab=today&settings=reminders");
    const reopened = page.getByRole("dialog");
    await expect(reopened).toBeVisible();
    await expect(reopened.getByLabel("Remind me")).toHaveValue("10");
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

  const tabs = ["Today’s Medicines", "My Medicines"];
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
    await page.getByRole("tab", { name: "Today’s Medicines" }).click();
    await page.getByRole("button", { name: "Add Medicine" }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expectLayoutFits(page);
    const save = dialog.getByRole("button", { name: "Save", exact: true });
    await save.scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toBeHidden();
    if (width === 320) {
      await page.getByRole("button", { name: "Reminder settings" }).click();
      const settings = page.getByRole("dialog");
      await expect(settings).toBeVisible();
      await expectLayoutFits(page);
      await settings.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText("Reminder preferences saved.")).toBeVisible();
    }
  }
});
