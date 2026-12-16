import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, api, apiStream } from "../lib/client-api";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("client API errors", () => {
  it("classifies GET timeouts as recoverable transport errors", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_input: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener(
              "abort",
              () => reject(new DOMException("Aborted", "AbortError")),
              { once: true },
            );
          }),
      ),
    );

    const request = api("medadhere/schedule").then(
      () => {
        throw new Error("Expected the request to time out");
      },
      (error: unknown) => error,
    );
    await vi.advanceTimersByTimeAsync(20000);
    const error = await request;
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ kind: "timeout", status: 0 });
  });

  it("distinguishes network errors from HTTP authentication failures", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new TypeError("fetch failed")));
    await expect(api("medadhere/schedule")).rejects.toMatchObject({
      kind: "network",
      status: 0,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "Please sign in" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    await expect(api("medadhere/schedule")).rejects.toMatchObject({
      kind: "http",
      status: 401,
      message: "Please sign in",
    });
  });

  it("preserves safe server setup hints for medication service failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: "Database schema is not ready",
            hint: "Run npm run db:setup against the configured database before serving production traffic.",
          }),
          { status: 503, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

    const error = await api("medadhere/schedule").catch((value: unknown) => value);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 503,
      hint: "Run npm run db:setup against the configured database before serving production traffic.",
    });
  });

  it("preserves caller cancellation without converting it to a timeout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_input: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener(
              "abort",
              () => reject(new DOMException("Aborted", "AbortError")),
              { once: true },
            );
          }),
      ),
    );
    const controller = new AbortController();
    const request = api("medadhere/schedule", "GET", undefined, controller.signal);
    controller.abort();

    await expect(request).rejects.toMatchObject({ name: "AbortError" });
  });

  it("keeps the existing ApiError constructor status contract", () => {
    expect(new ApiError("Service unavailable", 503)).toMatchObject({
      status: 503,
      kind: "http",
    });
  });

  it("reads progress events and returns only the final answer event", async () => {
    const encoder = new TextEncoder();
    const body = [
      `data: ${JSON.stringify({ type: "status", stage: "retrieving" })}\n\n`,
      `data: ${JSON.stringify({ type: "answer", answer: { answer: "Synthetic answer" } })}\n\n`,
    ].join("");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(encoder.encode(body.slice(0, 40)));
              controller.enqueue(encoder.encode(body.slice(40)));
              controller.close();
            },
          }),
          { headers: { "Content-Type": "text/event-stream" } },
        ),
      ),
    );
    const stages: string[] = [];

    await expect(
      apiStream<{ answer: string }>(
        "ai/stream",
        { question: "Synthetic question" },
        (stage) => stages.push(stage),
      ),
    ).resolves.toEqual({ answer: "Synthetic answer" });
    expect(stages).toEqual(["retrieving"]);
  });

  it("surfaces server errors from the event stream", async () => {
    const body = `data: ${JSON.stringify({
      type: "error",
      status: 403,
      message: "History access is unavailable",
    })}\n\n`;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(body, {
          headers: { "Content-Type": "text/event-stream" },
        }),
      ),
    );

    await expect(
      apiStream("ai/stream", {}, () => {}),
    ).rejects.toMatchObject({
      status: 403,
      message: "History access is unavailable",
    });
  });
});
