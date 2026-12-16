import { randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connection, db, setup } from "../lib/db";
import { queryHistory } from "../lib/rag";

const uri = process.env.TEST_MONGODB_URI;

describe.skipIf(!uri)("medical history comparisons", () => {
  const user = { _id: new ObjectId(), role: "PATIENT" };
  const patientId = String(user._id);

  beforeAll(async () => {
    vi.stubEnv("MONGODB_URI", uri!);
    vi.stubEnv("MONGODB_DB_NAME", "shebamed_test_" + randomBytes(6).toString("hex"));
    vi.stubEnv("AUTH_SECRET", randomBytes(32).toString("hex"));
    await setup();
  });

  afterAll(async () => {
    await (await db()).dropDatabase();
    await connection().close();
    vi.unstubAllEnvs();
  });

  it("compares compatible dated results and resolves a follow-up from conversation context", async () => {
    const database = await db();
    const documents = database.collection("medical_documents");
    const observations = database.collection("medical_observations");
    const insertObservation = async (
      filename: string,
      reportDate: string | null,
      test: string,
      result: string,
      unit: string | null,
    ) => {
      const { insertedId } = await documents.insertOne({
        patientId,
        filename,
        category: "LAB_REPORT",
        verification: "PATIENT_CONFIRMED",
        status: "COMPLETED",
        fileId: new ObjectId(),
        reportDate,
        createdAt: new Date(),
      });
      await observations.insertOne({
        patientId,
        documentId: String(insertedId),
        filename,
        category: "LAB_REPORT",
        verification: "PATIENT_CONFIRMED",
        reportDate,
        test,
        result,
        unit,
        page: 2,
      });
    };

    await insertObservation("hba1c-2024.pdf", "2024-01-10", "HbA1c", "6.2", "%");
    await insertObservation("hba1c-2025.pdf", "2025-01-10", "HbA1c", "6.8", "%");
    const firstAnswer = await queryHistory(
      user,
      patientId,
      "What was my HbA1c?",
      "English",
    );
    const followUp = await queryHistory(
      user,
      patientId,
      "How did it change?",
      "English",
      {
        history: [
          { role: "user", text: "What was my HbA1c?" },
          { role: "assistant", text: firstAnswer.answer },
        ],
      },
    );

    expect(followUp.usedModel).toBe(false);
    expect(followUp.answer).toContain("Latest: HbA1c — 6.8 %");
    expect(followUp.answer).toContain("Earlier: HbA1c — 6.2 %");
    expect(followUp.answer).toContain("+0.6 %");
    expect(followUp.sources).toHaveLength(2);

    const explicitYears = await queryHistory(
      user,
      patientId,
      "Compare my HbA1c in 2024 and 2025",
      "English",
    );
    expect(explicitYears.sources).toHaveLength(2);
    expect(explicitYears.answer).toContain("+0.6 %");
  });

  it("does not calculate change across incompatible units", async () => {
    const database = await db();
    const documents = database.collection("medical_documents");
    const observations = database.collection("medical_observations");
    for (const [reportDate, result, unit] of [
      ["2024-01-10", "0.9", "mg/dL"],
      ["2025-01-10", "80", "µmol/L"],
    ]) {
      const filename = `creatinine-${reportDate}.pdf`;
      const { insertedId } = await documents.insertOne({
        patientId,
        filename,
        category: "LAB_REPORT",
        verification: "PATIENT_CONFIRMED",
        status: "COMPLETED",
        fileId: new ObjectId(),
        reportDate,
        createdAt: new Date(),
      });
      await observations.insertOne({
        patientId,
        documentId: String(insertedId),
        filename,
        category: "LAB_REPORT",
        verification: "PATIENT_CONFIRMED",
        reportDate,
        test: "Creatinine",
        result,
        unit,
        page: 1,
      });
    }

    const answer = await queryHistory(user, patientId, "Compare my creatinine", "English");
    expect(answer.answer).toContain("no numerical change was calculated");
    expect(answer.answer).not.toContain("reported numerical difference");
  });

  it("does not infer an earlier and later result from the same date or undated reports", async () => {
    const database = await db();
    const documents = database.collection("medical_documents");
    const observations = database.collection("medical_observations");
    const insert = async (test: string, reportDate: string | null, suffix: string) => {
      const filename = `${test}-${suffix}.pdf`;
      const { insertedId } = await documents.insertOne({
        patientId,
        filename,
        category: "LAB_REPORT",
        verification: "PATIENT_CONFIRMED",
        status: "COMPLETED",
        fileId: new ObjectId(),
        reportDate,
        createdAt: new Date(),
      });
      await observations.insertOne({
        patientId,
        documentId: String(insertedId),
        filename,
        category: "LAB_REPORT",
        verification: "PATIENT_CONFIRMED",
        reportDate,
        test,
        result: suffix === "one" ? "10" : "12",
        unit: "mg/L",
        page: 1,
      });
    };

    await insert("CBC", "2025-03-01", "one");
    await insert("CBC", "2025-03-01", "two");
    await insert("Vitamin D", null, "one");
    await insert("Vitamin D", null, "two");

    const sameDate = await queryHistory(user, patientId, "Compare CBC", "English");
    expect(sameDate.answer).toContain("Fewer than two reliably dated reports");
    expect(sameDate.answer).not.toContain("Latest:");

    const undated = await queryHistory(user, patientId, "Compare Vitamin D", "English");
    expect(undated.answer).toContain("Fewer than two reliably dated reports");
    expect(undated.answer).not.toContain("Latest:");
  });
});
