import { randomInt } from "node:crypto";
import { createCanvas } from "@napi-rs/canvas";
import { expect, test } from "@playwright/test";

test("uploaded medicine correction becomes searchable with its original document citation", async ({ page, baseURL }) => {
  test.skip(process.env.E2E_MEDICATION_WORKFLOW !== "1", "Requires disposable MongoDB and a running OCR worker");
  test.setTimeout(120_000);
  const consoleErrors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") consoleErrors.push(message.text()); });
  page.on("pageerror", (error) => consoleErrors.push(error.message));
  const password = "DisposableSyntheticMedicationWorkflow!";
  const registration = await page.request.post("/api/auth/register", {
    headers: { origin: new URL(baseURL!).origin },
    data: {
      name: "Synthetic Medication Patient", phone: "018" + randomInt(10_000_000, 99_999_999),
      password, confirmPassword: password, role: "PATIENT", consent: true,
    },
  });
  expect(registration.status()).toBe(201);
  const canvas = createCanvas(800, 500);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, 800, 500);
  ctx.fillStyle = "black";
  ctx.font = "34px sans-serif";
  ctx.fillText("PRESCRIPTION", 30, 65);
  ctx.fillText("Rx: Uncorrected Synthetic 10 mg", 30, 130);
  const filename = "synthetic-medication-rag.png";
  await page.goto("/patient/records/upload");
  await page.getByLabel("Select medical reports").setInputFiles({
    name: filename, mimeType: "image/png", buffer: canvas.toBuffer("image/png"),
  });
  await page.getByRole("button", { name: "Upload & process" }).click();
  await expect(page).toHaveURL(/\/patient\/records\/[0-9a-f]{24}$/, { timeout: 30_000 });
  const id = new URL(page.url()).pathname.split("/").at(-1);
  await expect(page.getByText(/Extraction finished/)).toBeVisible({ timeout: 70_000 });
  const review = page.locator(".review-form");
  const names = review.getByLabel("Medicine", { exact: true });
  if (!(await names.count())) await review.getByRole("button", { name: "Add a medicine" }).click();
  await names.first().fill("Aceta Extend");
  await review.getByLabel("Recorded medications (one per line)").fill("Loration 10mg");
  await review.getByRole("button", { name: "Confirm & Save Medical Record" }).click();
  await expect(page.getByText("Saved successfully")).toBeVisible();
  await page.reload();
  await expect(review.getByLabel("Recorded medications (one per line)")).toHaveValue("Loration 10mg");
  await expect(names.first()).toHaveValue("Aceta Extend");

  await page.goto("/patient/ai-assistant");
  await page.getByRole("textbox", { name: "Ask a question about your medical history" }).fill("Does this patient use Aceta Extend?");
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(page.getByText(/Patient-confirmed, not clinician-verified/i)).toBeVisible();
  const source = page.locator(".citation").filter({ hasText: filename });
  await expect(source).toHaveCount(1);
  await expect(source).toContainText("Aceta Extend");
  await expect(source).toContainText("Uploaded");
  await expect(page.locator(".chat-message.assistant").last()).not.toContainText(/Napa|Paracetamol/i);
  await expect(source.getByRole("link", { name: "Open original" })).toHaveAttribute("href", new RegExp(`^/api/records/${id}/file\\?`));
  const recordHref = await source.getByRole("link", { name: "Open medical record" }).getAttribute("href");
  expect(recordHref).toBe(`/patient/records/${id}`);
  expect((await page.request.get(recordHref!)).status()).toBe(200);
  const originalHref = await source.getByRole("link", { name: "Open original" }).getAttribute("href");
  expect(originalHref).toBeTruthy();
  expect((await page.request.get(originalHref!)).status()).toBe(200);

  await page.getByRole("textbox", { name: "Ask a question about your medical history" }).fill("Does this patient have Aceta Extend?");
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(page.getByText(/The patient's confirmed record lists Aceta Extend/)).toBeVisible();
  await expect(page.locator(".chat-message.assistant").last()).not.toContainText(/Napa|Paracetamol/i);
  await expect(page.locator(".chat-message.assistant").last().locator(".citation")).toHaveCount(1);

  await page.goto(recordHref!);
  const medicine = page.locator(".review-form").getByLabel("Medicine", { exact: true }).first();
  await expect(medicine).toHaveValue("Aceta Extend");
  await medicine.fill("Aceta Extend Revised");
  await page.getByRole("button", { name: "Confirm & Save Medical Record" }).click();
  await expect(page.getByText("Saved successfully")).toBeVisible();
  await page.reload();
  await expect(medicine).toHaveValue("Aceta Extend Revised");

  await page.goto("/patient/ai-assistant");
  const question = page.getByRole("textbox", { name: "Ask a question about your medical history" });
  await question.fill("Does this patient use Aceta Extend Revised?");
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(page.getByText(/The patient's confirmed record lists Aceta Extend Revised/)).toBeVisible();
  await question.fill("Does this patient use Aceta Extend?");
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(page.getByText(/could not find Aceta Extend in the available medication records/i)).toBeVisible();
  await expect(page.locator(".chat-message.assistant").last().locator(".citation")).toHaveCount(0);

  for (const width of [320, 360, 375, 390, 430, 768, 1366]) {
    await page.setViewportSize({ width, height: 950 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  expect(consoleErrors).toEqual([]);
});
