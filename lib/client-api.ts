export class ApiError extends Error {
  constructor(message: string, public status: number) {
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
    if (!response.ok) throw new ApiError(result.error || "Request failed", response.status);
    return result;
  } catch (error) {
    if (signal?.aborted) throw error;
    if (timedOut) throw new Error("Request timed out. Please try again.");
    if (error instanceof TypeError) throw new Error("Could not connect. Check your connection and try again.");
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}
