"use client";

import { useEffect, useRef, useState } from "react";
import { getDocument, PDFWorker, type PDFDocumentProxy, type RenderTask } from "pdfjs-dist";
import { Button } from "./ui/button";
import { PreviewLoading, previewFailure } from "./original-preview";
import { Localize, useI18n, translate } from "@/lib/i18n";

export function PdfPreview({ url, filename, onError }: {
  url: string;
  filename: string;
  onError: (message: string) => void;
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1);
  const [rendered, setRendered] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { locale } = useI18n();
  useEffect(() => {
    let active = true;
    const timeout = setTimeout(() => {
      if (active) onError("Document unavailable.");
    }, 25000);
    let worker: Worker | undefined;
    let task: ReturnType<typeof getDocument> | undefined;
    void (async () => {
      try {
        worker = new Worker(new URL("./pdf-preview-worker.mjs", import.meta.url), { type: "module" });
        worker.addEventListener("error", () => { if (active) onError(previewFailure()); }, { once: true });
        task = getDocument({ url, worker: PDFWorker.create({ port: worker }), useWasm: false });
        const document = await task.promise;
        if (active) setPdf(document);
      } catch (error) {
        if (active) onError(previewFailure((error as { status?: number }).status));
      } finally {
        clearTimeout(timeout);
      }
    })();
    return () => {
      active = false;
      clearTimeout(timeout);
      if (task) void task.destroy().catch(() => {}).finally(() => worker?.terminate());
      else worker?.terminate();
    };
  }, [onError, url]);

  useEffect(() => {
    if (!pdf || !canvas.current) return;
    const target = canvas.current;
    let active = true;
    let render: RenderTask | undefined;
    const timeout = setTimeout(() => { if (active) onError("Document unavailable."); }, 25000);
    void (async () => {
      try {
        const source = await pdf.getPage(page);
        if (!active) return;
        const size = source.getViewport({ scale: 1 });
        const viewport = source.getViewport({ scale: Math.min(1400 / size.width, 1800 / size.height) });
        target.width = Math.ceil(viewport.width);
        target.height = Math.ceil(viewport.height);
        render = source.render({ canvas: target, viewport });
        await render.promise;
        if (active) setRendered(page);
      } catch {
        if (active) onError(previewFailure());
      } finally {
        clearTimeout(timeout);
      }
    })();
    return () => {
      active = false;
      clearTimeout(timeout);
      render?.cancel();
    };
  }, [onError, page, pdf]);

  return (
    <Localize>
      {pdf && pdf.numPages > 1 && (
        <div className="preview-pagination">
          <Button size="small" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous page</Button>
          <output aria-live="polite">{translate("Page", locale)} {page} / {pdf.numPages}</output>
          <Button size="small" variant="outline" disabled={page >= pdf.numPages} onClick={() => setPage(page + 1)}>Next page</Button>
        </div>
      )}
      {rendered !== page && <PreviewLoading />}
      <canvas ref={canvas} className="preview-canvas" hidden={rendered !== page}
        role="img" aria-label={filename + " · " + translate("Page", locale) + " " + page} />
    </Localize>
  );
}
