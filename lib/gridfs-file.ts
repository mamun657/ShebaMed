import { ObjectId, type Document } from "mongodb";
import { bucket } from "./db";
import { originalFileExtensions } from "./original-file";
import { AppError, audit, oid } from "./security";

export const privateFileCache = "private, no-store";

export function parseFileRange(value: string, length: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim());
  if (!match || (!match[1] && !match[2]) || length <= 0) return null;
  const first = match[1] ? Number(match[1]) : null;
  const last = match[2] ? Number(match[2]) : null;
  if (first === null) {
    if (last === null || last === 0) return null;
    return { start: Math.max(0, length - last), end: length - 1 };
  }
  if (first >= length || (last !== null && last < first)) return null;
  return { start: first, end: last === null ? length - 1 : Math.min(last, length - 1) };
}

export function fileDisposition(filename: string, extension: string, inline: boolean) {
  const clean = Array.from(filename.replace(/[^\p{L}\p{M}\p{N} ._()-]/gu, "_")
    .trim().replace(/^\.+/, "")).slice(0, 150).join("");
  const original = clean || "report";
  const safe = new RegExp("\\." + (extension === "jpg" ? "jpe?g" : extension) + "$", "i").test(original)
    ? original : original.replace(/\.[^. ]+$/, "") + "." + extension;
  const ascii = safe.replace(/[^\x20-\x7e]/g, "_");
  const unicode = encodeURIComponent(safe).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  return `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${unicode}`;
}

function storedContentType(file: { metadata?: Document; contentType?: unknown }) {
  const value = file.metadata?.contentType ?? file.contentType;
  return typeof value === "string" ? value : null;
}

function diagnostic(stage: string) {
  console.warn("[original-file]", stage);
}

export async function serveOriginalFile(request: Request, record: Document, actorId: string, recordId: string) {
  if (record.fileId == null)
    throw new AppError(404, "No original file exists for this record");
  let id: ObjectId;
  try {
    if (record.fileId instanceof ObjectId) id = record.fileId;
    else if (typeof record.fileId === "string") id = oid(record.fileId);
    else throw new AppError(400, "Invalid identifier");
  } catch {
    diagnostic("invalid-reference");
    throw new AppError(400, "Invalid original file reference");
  }
  const storage = await bucket();
  const file = await storage.find({ _id: id }).limit(1).next();
  if (!file || file.metadata?.patientId !== record.patientId) {
    diagnostic(file ? "owner-mismatch" : "file-missing");
    throw new AppError(404, "Original file is unavailable");
  }
  const length = file.length;
  if (!Number.isSafeInteger(length) || length <= 0 ||
      (typeof record.size === "number" && record.size !== length)) {
    diagnostic("length-mismatch");
    throw new AppError(503, "Original file storage is temporarily unavailable");
  }
  const mime = typeof record.mime === "string" && record.mime;
  if (!mime || !Object.hasOwn(originalFileExtensions, mime) ||
      (storedContentType(file) && storedContentType(file) !== mime)) {
    diagnostic("unsupported-content-type");
    throw new AppError(415, "This original file type is not supported");
  }
  const extension = originalFileExtensions[mime as keyof typeof originalFileExtensions];
  const rangeHeader = request.headers.get("if-range") ? null : request.headers.get("range");
  const range = rangeHeader !== null ? parseFileRange(rangeHeader, length) : null;
  const headers = new Headers({
    "Cache-Control": privateFileCache,
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  if (rangeHeader !== null && !range) {
    headers.set("Content-Range", `bytes */${length}`);
    return Response.json({ error: "Requested byte range is not satisfiable" }, { status: 416, headers });
  }
  const bytes = range ? range.end - range.start + 1 : length;
  if (range) headers.set("Content-Range", `bytes ${range.start}-${range.end}/${length}`);
  headers.set("Content-Length", String(bytes));
  headers.set("Content-Encoding", "identity");
  headers.set("Content-Type", mime);
  headers.set("Content-Disposition", fileDisposition(
    typeof record.filename === "string" ? record.filename : file.filename,
    extension,
    new URL(request.url).searchParams.get("view") === "inline",
  ));
  headers.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  await audit(actorId, "DOCUMENT_DOWNLOADED", recordId);

  const stream = storage.openDownloadStream(id, range ? { start: range.start, end: range.end + 1 } : undefined);
  const chunks = stream[Symbol.asyncIterator]();
  let closed = false;
  function stop() {
    if (closed) return;
    closed = true;
    request.signal.removeEventListener("abort", stop);
    void stream.abort().catch(() => diagnostic("cursor-close-failed"));
  }
  request.signal.addEventListener("abort", stop, { once: true });
  if (request.signal.aborted) stop();
  let first: Awaited<ReturnType<typeof chunks.next>>;
  try {
    first = await chunks.next();
    if (first.done || !first.value?.byteLength || first.value.byteLength > bytes)
      throw new Error("Missing initial bytes");
  } catch (error) {
    stop();
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      diagnostic("file-removed-during-read");
      throw new AppError(404, "Original file is unavailable");
    }
    if (!request.signal.aborted) diagnostic("initial-read-failed");
    throw new AppError(503, "Unable to read the original file. Please try again.");
  }

  let pending: typeof first | undefined = first;
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const chunk = pending ?? await chunks.next();
        pending = undefined;
        if (chunk.done) {
          if (sent !== bytes) throw new Error("Incomplete GridFS file");
          request.signal.removeEventListener("abort", stop);
          closed = true;
          controller.close();
          return;
        }
        sent += chunk.value.byteLength;
        if (sent > bytes) throw new Error("Unexpected GridFS length");
        controller.enqueue(chunk.value);
      } catch {
        if (!request.signal.aborted) diagnostic("stream-interrupted");
        stop();
        controller.error(new Error("Original file transfer interrupted"));
      }
    },
    cancel: stop,
  });
  return new Response(body, { status: range ? 206 : 200, headers });
}
