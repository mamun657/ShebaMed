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
