export type ApiErrorKind = "http" | "timeout" | "network" | "aborted";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public kind: ApiErrorKind = "http",
    public hint?: string,
  ) {
    super(message);
  }
}

type ApiStreamEvent<T> =
  | { type: "status"; stage: string }
  | { type: "delta"; text: string }
  | {
      type: "sentence";
      text: string;
      language: "English" | "Bangla";
      index: number;
    }
  | { type: "answer"; answer: T }
  | { type: "error"; status: number; message: string };

export type ApiStreamCallbacks = {
  onDelta?: (text: string) => void;
  onSentence?: (sentence: {
    text: string;
    language: "English" | "Bangla";
    index: number;
  }) => void;
};

export async function api(
  path: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
  extraHeaders?: Record<string, string>,
) {
  const request = new AbortController();
  const cancel = () => request.abort();
  if (signal?.aborted) cancel();
  else signal?.addEventListener("abort", cancel, { once: true });
  let timedOut = false;
  const timer = method === "GET" ? setTimeout(() => {
    timedOut = true;
    cancel();
  }, 20000) : undefined;
  try {
    const form = body instanceof FormData;
    const response = await fetch("/api/" + path, {
      method,
      signal: request.signal,
      headers: form ? extraHeaders : { "Content-Type": "application/json", ...extraHeaders },
      body: body === undefined ? undefined : form ? body : JSON.stringify(body),
    });
    const result = await response.json().catch((error: unknown) => {
      if (request.signal.aborted || response.ok) throw error;
      return {};
    });
    if (!response.ok)
      throw new ApiError(
        result.error || "Request failed",
        response.status,
        "http",
        typeof result.hint === "string" ? result.hint : undefined,
      );
    return result;
  } catch (error) {
    if (signal?.aborted) throw error;
    if (timedOut)
      throw new ApiError("Request timed out. Please try again.", 0, "timeout");
    if (error instanceof TypeError)
      throw new ApiError(
        "Could not connect. Check your connection and try again.",
        0,
        "network",
      );
    if (request.signal.aborted)
      throw new ApiError("Request cancelled.", 0, "aborted");
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

export async function apiStream<T>(
  path: string,
  body: unknown,
  onStatus: (stage: string) => void,
  signal?: AbortSignal,
  callbacks?: ApiStreamCallbacks,
): Promise<T> {
  const request = new AbortController();
  const cancel = () => request.abort();
  if (signal?.aborted) cancel();
  else signal?.addEventListener("abort", cancel, { once: true });
  let timedOut = false;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  const timer = setTimeout(() => {
    timedOut = true;
    cancel();
  }, 90000);
  try {
    const response = await fetch("/api/" + path, {
      method: "POST",
      headers: {
        Accept: "text/event-stream",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: request.signal,
    });
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw new ApiError(
        result.error || "Request failed",
        response.status,
        "http",
        typeof result.hint === "string" ? result.hint : undefined,
      );
    }
    if (!response.body) throw new ApiError("The assistant returned no response.", 502);
    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let answer: T | undefined;
    const consume = (block: string) => {
      const data = block
        .split(/\r?\n/u)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("\n");
      if (!data) return;
      let event: ApiStreamEvent<T>;
      try {
        event = JSON.parse(data) as ApiStreamEvent<T>;
      } catch {
        throw new ApiError("The assistant returned an invalid streaming response.", 502);
      }
      if (event.type === "status") onStatus(event.stage);
      else if (event.type === "delta") callbacks?.onDelta?.(event.text);
      else if (event.type === "sentence") callbacks?.onSentence?.(event);
      else if (event.type === "answer") answer = event.answer;
      else if (event.type === "error")
        throw new ApiError(event.message, event.status, "http");
      else
        throw new ApiError("The assistant returned an unsupported streaming event.", 502);
    };
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done }).replace(/\r\n/gu, "\n");
      let boundary = buffer.indexOf("\n\n");
      while (boundary >= 0) {
        consume(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf("\n\n");
      }
      if (done) break;
    }
    if (buffer.trim()) consume(buffer);
    if (answer === undefined)
      throw new ApiError("The assistant ended before validating an answer.", 502);
    return answer;
  } catch (error) {
    request.abort();
    if (reader) void reader.cancel().catch(() => undefined);
    if (signal?.aborted)
      throw new ApiError("Request cancelled.", 0, "aborted");
    if (timedOut)
      throw new ApiError("The assistant response timed out. Please try again.", 0, "timeout");
    if (error instanceof TypeError)
      throw new ApiError("Could not connect. Check your connection and try again.", 0, "network");
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}
