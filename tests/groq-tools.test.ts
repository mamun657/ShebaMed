import { afterEach, describe, expect, it, vi } from "vitest";
import { groqJSON } from "../lib/processing";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Groq MCP function-call adapter", () => {
  it("executes only the configured bounded calls and parses the final JSON answer", async () => {
    vi.stubEnv("GROQ_API_KEY", "synthetic-test-key");
    vi.stubEnv("GROQ_TEXT_MODEL", "synthetic-test-model");
    vi.stubEnv("GROQ_TIMEOUT_MS", "5000");
    const requests: Record<string, unknown>[] = [];
    const toolCalls = Array.from({ length: 4 }, (_, index) => ({
      id: `tool-${index}`,
      type: "function",
      function: {
        name: "search_patient_knowledge_graph",
        arguments: JSON.stringify({ query: `synthetic-${index}` }),
      },
    }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        const request = JSON.parse(String(init?.body)) as Record<string, unknown>;
        requests.push(request);
        const choice =
          requests.length === 1
            ? {
                message: {
                  role: "assistant",
                  tool_calls: toolCalls,
                },
              }
            : {
                message: {
                  role: "assistant",
                  content: JSON.stringify({ answer: "Synthetic answer", citations: [] }),
                },
              };
        return new Response(
          JSON.stringify({
            choices: [choice],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );
    const invoked: unknown[] = [];

    const result = await groqJSON(
      "Return a JSON answer.",
      { question: "synthetic" },
      200,
      "answer",
      {
        tools: [
          {
            type: "function",
            function: {
              name: "search_patient_knowledge_graph",
              description: "Search the current patient's graph.",
              parameters: {
                type: "object",
                properties: { query: { type: "string" } },
                required: ["query"],
              },
            },
          },
        ],
        maxToolCalls: 1,
        onToolCall: async (name, args) => {
          invoked.push({ name, args });
          return { nodes: [] };
        },
      },
    );

    expect(result.data).toEqual({ answer: "Synthetic answer", citations: [] });
    expect(invoked).toHaveLength(1);
    expect(requests).toHaveLength(2);
    const secondMessages = requests[1].messages as Array<Record<string, unknown>>;
    expect(secondMessages.filter((message) => message.role === "tool")).toHaveLength(4);
    expect(JSON.stringify(requests[0])).not.toContain("response_format");
  });
});
