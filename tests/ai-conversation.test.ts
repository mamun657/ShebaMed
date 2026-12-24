import { describe, expect, it } from "vitest";
import {
  boundConversationHistory,
  contextualQuestion,
  detectAnswerLanguage,
  isFollowUpQuestion,
  resolveAnswerLanguage,
} from "../lib/ai-conversation";

describe("AI conversation context", () => {
  it("bounds turn count and text size before sending recent context", () => {
    const history = Array.from({ length: 10 }, (_, index) => ({
      role: index % 2 ? "assistant" as const : "user" as const,
      text: `${index}: ${"x".repeat(1200)}`,
    }));

    const bounded = boundConversationHistory(history);
    expect(bounded).toHaveLength(8);
    expect(bounded[0].text).toMatch(/^2:/u);
    expect(bounded.every(({ text }) => text.length <= 1000)).toBe(true);
  });

  it("uses prior turns only to resolve follow-up references", () => {
    const history = [
      { role: "user" as const, text: "What was my previous HbA1c result?" },
      { role: "assistant" as const, text: "A result was found in an authorized report." },
    ];

    expect(contextualQuestion("Compare it with the latest.", history)).toContain(
      "What was my previous HbA1c result?",
    );
    expect(contextualQuestion("Show my latest CBC report.", history)).toBe(
      "Show my latest CBC report.",
    );
  });

  it.each([
    ["এটার মানে কী?", true],
    ["Amar ager CBC report ta dekhao", true],
    ["Compare the latest two results", true],
    ["What is my HbA1c?", false],
  ])("detects follow-up wording in %s", (question, expected) => {
    expect(isFollowUpQuestion(question)).toBe(expected);
  });

  it.each([
    ["আমার আগের HbA1c কত ছিল?", "Bangla"],
    ["Amar HbA1c koto chilo?", "Bangla"],
    ["Amar ager CBC report ta dekhao", "Bangla"],
    ["Ki fol khabo?", "Bangla"],
    ["Amar fever hocche, matha betha kortese", "Bangla"],
    ["What was my previous CBC result?", "English"],
  ] as const)("detects the response language for %s", (question, expected) => {
    expect(detectAnswerLanguage(question)).toBe(expected);
  });

  it.each([
    ["আমার মাথাব্যথা আছে, CBC রিপোর্টও দেখুন", [], "Auto", "Bangla"],
    ["Amar matha betha, please CBC report dekhao", [], "Auto", "Bangla"],
    ["Matha betha korche", [], "Auto", "Bangla"],
    ["I have had a headache for three days", [], "Auto", "English"],
    [
      "Yes",
      [{ role: "user" as const, text: "আমার মাথাব্যথা আছে" }],
      "Auto",
      "Bangla",
    ],
    ["আমার মাথাব্যথা আছে", [], "English", "English"],
    ["I have a headache", [], "Bangla", "Bangla"],
  ] as const)(
    "resolves current and previous language evidence for %s",
    (text, history, setting, expected) => {
      expect(resolveAnswerLanguage(text, [...history], setting)).toBe(expected);
    },
  );
});
