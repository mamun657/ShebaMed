import { expect, test, type Page } from "@playwright/test";

const syntheticPatient = {
  _id: "patient-graph-test",
  name: "Synthetic Graph Patient",
  role: "PATIENT",
  shebamedId: "SM-P-GRAPH01",
  phoneE164: "+8801700000002",
  professionalStatus: null,
  status: "ACTIVE",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const sourceId = "0123456789abcdef01234567";

const graphPage = {
  nodes: [
    {
      id: "patient-root-one",
      type: "PATIENT",
      value: "Patient",
      verificationStatus: "PATIENT_CONFIRMED",
      sourceDocumentId: sourceId,
      sourcePage: null,
      confidence: null,
      extractionMethod: "PATIENT_REVIEW",
    },
    {
      id: "medical-report-one",
      type: "MEDICAL_DOCUMENT",
      value: "Synthetic lab report",
      verificationStatus: "PATIENT_CONFIRMED",
      sourceDocumentId: sourceId,
      sourcePage: 1,
      confidence: null,
      extractionMethod: "PATIENT_REVIEW",
    },
    {
      id: "marker-one",
      type: "BIOMARKER",
      value: "SyntheticMarker 12 mg/L",
      verificationStatus: "AI_EXTRACTED",
      sourceDocumentId: sourceId,
      sourcePage: 3,
      confidence: 0.94,
      extractionMethod: "GROQ_STRUCTURED_EXTRACTION",
    },
    {
      id: "diagnosis-one",
      type: "DIAGNOSIS",
      value: "Synthetic diagnosis",
      verificationStatus: "PATIENT_CONFIRMED",
      sourceDocumentId: sourceId,
      sourcePage: null,
      confidence: null,
      extractionMethod: "PATIENT_REVIEW",
    },
  ],
  edges: [
    {
      id: "patient-report-edge",
      type: "HAS_REPORT",
      fromNodeId: "patient-root-one",
      toNodeId: "medical-report-one",
      verificationStatus: "PATIENT_CONFIRMED",
      sourceDocumentId: sourceId,
      sourcePage: 1,
      confidence: null,
    },
    {
      id: "report-result-edge",
      type: "CONTAINS_RESULT",
      fromNodeId: "medical-report-one",
      toNodeId: "marker-one",
      verificationStatus: "AI_EXTRACTED",
      sourceDocumentId: sourceId,
      sourcePage: 3,
      confidence: 0.94,
    },
    {
      id: "report-diagnosis-edge",
      type: "HAS_DIAGNOSIS",
      fromNodeId: "medical-report-one",
      toNodeId: "diagnosis-one",
      verificationStatus: "PATIENT_CONFIRMED",
      sourceDocumentId: sourceId,
      sourcePage: null,
      confidence: null,
    },
  ],
  sources: [
    {
      id: sourceId,
      filename: "synthetic-lab.pdf",
      reportDate: "2026-04-03T00:00:00.000Z",
      verification: "PATIENT_CONFIRMED",
      category: "LAB_REPORT",
      hasOriginalFile: true,
      recordUrl: `/patient/records/${sourceId}`,
    },
  ],
  nextOffset: null,
  truncated: false,
};

async function mockPatientWorkspace(
  page: Page,
  data: object,
  graphStatus = 200,
) {
  const graphRequests: string[] = [];
  const chatRequests: string[] = [];
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/auth/me") {
      await route.fulfill({ json: { user: syntheticPatient, profile: {} } });
      return;
    }
    if (url.pathname === "/api/access") {
      await route.fulfill({ json: { requests: [], grants: [] } });
      return;
    }
    if (url.pathname === "/api/records") {
      await route.fulfill({ json: { records: [] } });
      return;
    }
    if (url.pathname === "/api/ai/voice-status") {
      await route.fulfill({
        json: {
          available: true,
          ttsAvailable: true,
          ttsLanguages: { English: true, Bangla: true },
        },
      });
      return;
    }
    if (url.pathname === "/api/medical-graph") {
      graphRequests.push(url.toString());
      if (graphStatus !== 200) {
        await route.fulfill({
          status: graphStatus,
          json: { error: "Graph service is temporarily unavailable." },
        });
        return;
      }
      await route.fulfill({ json: data });
      return;
    }
    if (url.pathname === "/api/ai/stream") {
      chatRequests.push(url.toString());
      const answer = "Your conversation is still here.";
      await route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body: [
          `data: ${JSON.stringify({ type: "status", stage: "retrieving" })}\n\n`,
          `data: ${JSON.stringify({ type: "delta", text: answer })}\n\n`,
          `data: ${JSON.stringify({
            type: "answer",
            answer: {
              answer,
              sources: [],
              intent: "HEALTH_INFO",
              pendingDocuments: 0,
              usedModel: true,
            },
          })}\n\n`,
        ].join(""),
      });
      return;
    }
    await route.fulfill({ json: {} });
  });
  return { graphRequests, chatRequests };
}

test("loads real-shaped graph data, highlights relationships, and opens source records", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { graphRequests, chatRequests } = await mockPatientWorkspace(
    page,
    graphPage,
  );

  await page.goto("/patient/ai-assistant");
  await page.getByRole("tab", { name: "Knowledge Graph" }).click();
  await expect(page.getByText("4 entities")).toBeVisible();
  await expect(
    page.getByRole("button", { name: /SyntheticMarker 12 mg\/L/ }),
  ).toBeVisible();
  expect(graphRequests.every((url) => !new URL(url).searchParams.has("patientId"))).toBe(true);

  await page
    .getByRole("button", { name: /SyntheticMarker 12 mg\/L/ })
    .click();
  await expect(
    page
      .locator(".knowledge-graph-details")
      .getByText("AI extracted · not clinician verified"),
  ).toBeVisible();
  await expect(
    page.locator(".react-flow__edge.is-highlighted"),
  ).toHaveCount(1);
  await expect(
    page.getByRole("link", { name: "Open original report" }),
  ).toHaveAttribute(
    "href",
    `/api/records/${sourceId}/file?view=inline#page=3`,
  );
  await expect(
    page.getByRole("link", { name: "Open medical record" }),
  ).toHaveAttribute("href", `/patient/records/${sourceId}`);
  const initialGraphRequestCount = graphRequests.length;
  expect(initialGraphRequestCount).toBeGreaterThan(0);

  const initialViewport = page.viewportSize();
  const filterToggle = page.getByRole("button", { name: /Filters/ });
  if (initialViewport && initialViewport.width <= 850)
    await filterToggle.click();
  const diagnosisNode = page.getByRole("button", {
    name: /Synthetic diagnosis/,
  });
  await expect(diagnosisNode).toBeVisible();
  await page
    .getByRole("searchbox", {
      name: "Search graph entities or source records",
    })
    .fill("SyntheticMarker");
  await expect(
    page.getByRole("button", { name: /SyntheticMarker 12 mg\/L/ }),
  ).toBeVisible();
  await expect(diagnosisNode).toHaveCount(0);
  await page.getByRole("button", { name: "Clear filters" }).click();
  await page
    .getByRole("checkbox", { name: "Conditions & symptoms" })
    .uncheck();
  await expect(diagnosisNode).toHaveCount(0);
  await page
    .getByRole("checkbox", { name: "Conditions & symptoms" })
    .check();
  if (initialViewport && initialViewport.width <= 850)
    await filterToggle.click();

  await page.getByRole("tab", { name: "AI Assistant" }).click();
  await page.locator('summary[aria-label="Voice and language settings"]').click();
  const spokenResponses = page.getByLabel(
    "Enable spoken responses for text chat",
  );
  await spokenResponses.check();

  for (const width of [320, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(
      page.getByRole("tab", { name: "Knowledge Graph" }),
    ).toBeVisible();
    await page.getByRole("tab", { name: "Knowledge Graph" }).click();
    await expect(
      page.getByRole("button", { name: /SyntheticMarker 12 mg\/L/ }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: /SyntheticMarker 12 mg\/L/ })
      .click();
    await page.getByRole("button", { name: "Fit graph to screen" }).click();
    await expect(
      page
        .locator(".knowledge-graph-details")
        .getByText("AI extracted · not clinician verified"),
    ).toBeVisible();
    if (width <= 850) {
      const filterToggle = page.getByRole("button", { name: /Filters/ });
      await expect(filterToggle).toBeVisible();
      const zoomControl = page
        .locator(".react-flow__controls-button")
        .first();
      expect((await zoomControl.boundingBox())?.height).toBeGreaterThanOrEqual(
        44,
      );
      expect(
        (await page
          .getByRole("button", { name: "Fit graph to screen" })
          .boundingBox())?.height,
      ).toBeGreaterThanOrEqual(44);
      expect((await filterToggle.boundingBox())?.height).toBeGreaterThanOrEqual(
        44,
      );
      await filterToggle.click();
      await expect(filterToggle).toHaveAttribute("aria-expanded", "true");
      await filterToggle.click();
    }
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
    ).toBe(true);

    await page.getByRole("tab", { name: "AI Assistant" }).click();
    await expect(
      page.getByRole("textbox", {
        name: "Ask a question about your medical history",
      }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
    ).toBe(true);
    await page.getByRole("tab", { name: "Knowledge Graph" }).click();
  }

  expect(graphRequests).toHaveLength(initialGraphRequestCount);
  expect(chatRequests).toHaveLength(0);
  await page.getByRole("tab", { name: "AI Assistant" }).click();
  await expect(spokenResponses).toBeChecked();
  const composer = page.getByRole("textbox", {
    name: "Ask a question about your medical history",
  });
  await composer.fill("Will this conversation remain available?");
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(page.getByText("Your conversation is still here.")).toBeVisible();
  expect(chatRequests).toHaveLength(1);
  await page.getByRole("tab", { name: "Knowledge Graph" }).click();
  await page.getByRole("tab", { name: "AI Assistant" }).click();
  await expect(page.getByText("Your conversation is still here.")).toBeVisible();
  expect(chatRequests).toHaveLength(1);
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});

test("shows the verified-data empty state without creating illustrative nodes", async ({
  page,
}) => {
  await mockPatientWorkspace(page, {
    nodes: [],
    edges: [],
    sources: [],
    nextOffset: null,
    truncated: false,
  });

  await page.goto("/patient/ai-assistant");
  await page.getByRole("tab", { name: "Knowledge Graph" }).click();
  await expect(
    page.getByRole("heading", {
      name: "No verified graph data is available yet",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /SyntheticMarker/ }),
  ).toHaveCount(0);
});

test("shows a recoverable error state when graph retrieval fails", async ({
  page,
}) => {
  await mockPatientWorkspace(
    page,
    {
      nodes: [],
      edges: [],
      sources: [],
      nextOffset: null,
      truncated: false,
    },
    503,
  );

  await page.goto("/patient/ai-assistant");
  await page.getByRole("tab", { name: "Knowledge Graph" }).click();
  await expect(
    page.getByRole("alert").getByText("Graph service is temporarily unavailable."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /Try again/ })).toBeVisible();
});

test("stops interactive rendering at the graph safety limit", async ({
  page,
}) => {
  const nodes = [
    graphPage.nodes[0],
    ...Array.from({ length: 500 }, (_, index) => ({
      ...graphPage.nodes[1],
      id: `large-graph-node-${index}`,
      type: "DIAGNOSIS",
      value: `Synthetic diagnosis ${index}`,
    })),
  ];
  const largeGraph = {
    ...graphPage,
    nodes,
    edges: [],
    nextOffset: 5,
  };
  const { graphRequests } = await mockPatientWorkspace(page, largeGraph);

  await page.goto("/patient/ai-assistant");
  await page.getByRole("tab", { name: "Knowledge Graph" }).click();
  await expect(page.getByText("500 entities")).toBeVisible();
  await expect(
    page.getByText(/exceeds the interactive view limit/),
  ).toBeVisible();
  expect(graphRequests.length).toBeLessThanOrEqual(2);
  expect(
    graphRequests.every(
      (url) => new URL(url).searchParams.get("offset") === "0",
    ),
  ).toBe(true);
});
