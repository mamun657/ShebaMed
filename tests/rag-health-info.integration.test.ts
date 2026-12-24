import { randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { db } from "../lib/db";
import { queryHistory } from "../lib/rag";
import {
  cleanupTestDatabase,
  prepareTestDatabase,
} from "./helpers/test-database";

const uri = process.env.TEST_MONGODB_URI;

describe.skipIf(!uri)("general health information answers", () => {
  beforeAll(async () => {
    await prepareTestDatabase();
  });

  beforeEach(() => {
    vi.stubEnv("AUTH_SECRET", randomBytes(32).toString("hex"));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    await cleanupTestDatabase();
  });

  it("uses Groq for general health answers without loading patient records", async () => {
    vi.stubEnv("GROQ_API_KEY", "synthetic-groq-key");
    vi.stubEnv("GROQ_TEXT_MODEL", "openai/gpt-oss-20b");
    const fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  answer: "A consistent sleep schedule can support better sleep.",
                  citations: [],
                }),
              },
            },
          ],
          usage: { prompt_tokens: 100, completion_tokens: 30 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetch);
    const user = { _id: new ObjectId(), role: "PATIENT" };

    const result = await queryHistory(
      user,
      String(user._id),
      "How can I sleep better?",
      "English",
    );

    expect(result.usedModel).toBe(true);
    expect(result.intent).toBe("HEALTH_INFO");
    expect(result.answer).toContain("sleep schedule");
    expect(result.sources).toEqual([]);
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0][0]).toBe(
      "https://api.groq.com/openai/v1/chat/completions",
    );
    const request = JSON.parse(String(fetch.mock.calls[0][1].body));
    const payload = JSON.parse(request.messages[1].content);
    expect(payload.authorizedEvidence).toEqual([]);
    expect(request.messages[0].content).toContain("Never diagnose, prescribe");
    expect(request.messages[0].content).toContain(
      "Groq is the only model generating this answer",
    );
  });

  it("retrieves relevant authorized records for a personal diet question and validates its citation", async () => {
    vi.stubEnv("GROQ_API_KEY", "synthetic-groq-key");
    vi.stubEnv("GROQ_TEXT_MODEL", "openai/gpt-oss-20b");
    const user = { _id: new ObjectId(), role: "PATIENT" };
    const patientId = String(user._id);
    const database = await db();
    const document = {
      patientId,
      filename: "confirmed-history.pdf",
      category: "CLINICAL_NOTE",
      verification: "PATIENT_CONFIRMED",
      status: "COMPLETED",
      fileId: new ObjectId(),
      reportDate: "2026-03-10",
      createdAt: new Date(),
      confirmed: { diagnoses: ["Type 2 diabetes mellitus"] },
    };
    const inserted = await database
      .collection("medical_documents")
      .insertOne(document);
    const evidenceText = "Diagnosis: Type 2 diabetes mellitus";
    await database.collection("document_chunks").insertOne({
      patientId,
      documentId: String(inserted.insertedId),
      filename: document.filename,
      category: document.category,
      verification: document.verification,
      reportDate: document.reportDate,
      page: 1,
      text: evidenceText,
      extractionMethod: "SELECTABLE_TEXT",
    });
    const fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  answer: "Your confirmed record lists diabetes. General food choices vary by your care plan.",
                  citations: [
                    {
                      documentId: String(inserted.insertedId),
                      page: 1,
                      quote: evidenceText,
                    },
                  ],
                }),
              },
            },
          ],
          usage: { prompt_tokens: 120, completion_tokens: 45 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetch);

    const result = await queryHistory(
      user,
      patientId,
      "What fruits are good for me to eat?",
      "English",
    );

    const request = JSON.parse(String(fetch.mock.calls[0][1].body));
    const payload = JSON.parse(request.messages[1].content);
    expect(payload.authorizedEvidence).toContainEqual(
      expect.objectContaining({ quote: evidenceText }),
    );
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0].quote).toBe(evidenceText);
    expect(result.sources[0].documentId).toBe(String(inserted.insertedId));
  });
});
