import { expect, test } from "@playwright/test";

const id = "65a000000000000000000125";
const recordPath = "/api/records/" + id;
const extracted = {
  title: "Synthetic medical report", category: "UNKNOWN", reportDate: null,
  laboratory: null, hospital: null, observations: [], medications: [], diagnoses: [],
};

test("review lists preserve typed and pasted newlines through confirmation and reload", async ({ page, context }, testInfo) => {
  const confirmed: { medications: string[]; diagnoses: string[] }[] = [];
  await page.route((url) => url.pathname === "/api/auth/me", (route) => route.fulfill({
    json: { user: { _id: id, role: "PATIENT", name: "Synthetic Patient" } },
  }));
  await page.route((url) => url.pathname === recordPath, (route) => {
    const saved = confirmed.at(-1);
    return route.fulfill({
      json: { record: {
        _id: id, patientId: id, title: extracted.title, category: extracted.category,
        status: saved ? "COMPLETED" : "NEEDS_REVIEW",
        verification: saved ? "PATIENT_CONFIRMED" : "OCR_EXTRACTED",
        extracted, confirmed: saved ? { ...extracted, ...saved } : undefined,
      } },
    });
  });
  await page.route((url) => url.pathname === recordPath + "/review", (route) => {
    expect(route.request().method()).toBe("POST");
    confirmed.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });

  await page.goto("/patient/records/" + id);
  const medications = page.getByLabel("Recorded medications (one per line)");
  const diagnoses = page.getByLabel("Documented diagnoses (one per line)");
  const form = page.locator(".review-form");
  await form.evaluate((element) => element.addEventListener("submit", () =>
    element.setAttribute("data-submitted", "true"),
  ));
  const medicationLines = ["Napa 500 mg", "Omeprazole 20 mg", "Vitamin D3"];
  const diagnosisLines = ["First diagnosis", "Second diagnosis", "Third diagnosis"];
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate((text) => navigator.clipboard.writeText(text), medicationLines.join("\n"));
  await medications.fill("");
  await medications.press("ControlOrMeta+v");
  await expect(medications).toHaveValue(medicationLines.join("\n"));
  await medications.press("Enter");
  await expect(medications).toHaveValue(medicationLines.join("\n") + "\n");

  for (const width of [320, 360, 375, 390, 430, 768, 1366]) {
    await page.setViewportSize({ width, height: 950 });
    for (const [field, [first, second, third]] of [[medications, medicationLines], [diagnoses, diagnosisLines]] as const) {
      await field.fill("");
      if (testInfo.project.use.hasTouch) await field.tap();
      await field.pressSequentially(first);
      await field.press("Enter");
      await expect(field).toHaveValue(first + "\n");
      await field.pressSequentially(second);
      await expect(field).toHaveValue(`${first}\n${second}`);
      await field.press("Shift+Enter");
      await expect(field).toHaveValue(`${first}\n${second}\n`);
      await field.pressSequentially(third);
      await expect(field).toHaveValue(`${first}\n${second}\n${third}`);
      await expect(field).toBeEditable();
    }
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    if (process.env.MULTILINE_SCREENSHOT_DIR &&
        (testInfo.project.use.hasTouch ? width <= 768 : width === 1366)) {
      await medications.screenshot({
        path: `${process.env.MULTILINE_SCREENSHOT_DIR}/review-${width}.png`,
      });
    }
  }

  await medications.press("Enter");
  await expect(medications).toHaveValue(medicationLines.join("\n") + "\n");
  await diagnoses.press("Shift+Enter");
  await expect(diagnoses).toHaveValue(diagnosisLines.join("\n") + "\n");
  await expect(form).not.toHaveAttribute("data-submitted", "true");
  expect(confirmed).toHaveLength(0);

  await form.getByRole("button", { name: "Confirm & Save Medical Record" }).click();
  await expect(page.getByText("Saved successfully")).toBeVisible();
  expect(confirmed).toHaveLength(1);
  expect(confirmed[0]).toMatchObject({ medications: medicationLines, diagnoses: diagnosisLines });
  await page.reload();
  await expect(medications).toHaveValue(medicationLines.join("\n"));
  await expect(diagnoses).toHaveValue(diagnosisLines.join("\n"));
});
