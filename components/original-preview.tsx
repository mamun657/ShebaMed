"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { Button } from "./ui/button";
import { originalFileExtensions, originalFileUrl } from "@/lib/original-file";
import { Localize } from "@/lib/i18n";

const PdfPreview = dynamic(() => import("./pdf-preview").then((m) => m.PdfPreview), {
  ssr: false,
  loading: () => <PreviewLoading />,
});

export function PreviewLoading() {
  return <Localize><div className="preview-placeholder preview-loading" role="status">Loading document…</div></Localize>;
}

export function previewFailure(status?: number) {
  if (status === 401) return "Session expired. Sign in again to open this document.";
  if (status === 403) return "Access denied.";
  if (status === 400 || status === 404 || status === 503)
    return "Document unavailable.";
  return "Unable to preview this file.";
}

function ImagePreview({ url, filename, onError }: {
  url: string;
  filename: string;
  onError: (message: string) => void;
}) {
  const [src, setSrc] = useState("");
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const request = new AbortController();
    const timer = setTimeout(() => {
      request.abort();
      onError("Document unavailable.");
    }, 20000);
    let objectUrl = "";
    void (async () => {
      try {
        const response = await fetch(url, { signal: request.signal, cache: "no-store" });
        if (!response.ok) {
          onError(previewFailure(response.status));
          return;
        }
        const file = await response.blob();
        if (request.signal.aborted) return;
        objectUrl = URL.createObjectURL(file);
        setSrc(objectUrl);
      } catch {
        if (!request.signal.aborted) onError("Document unavailable.");
      } finally {
        clearTimeout(timer);
      }
    })();
    return () => {
      request.abort();
      clearTimeout(timer);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [onError, url]);

  return (
    <>
      {!ready && <PreviewLoading />}
      {src && (
        // eslint-disable-next-line @next/next/no-img-element -- Private authenticated blob, not a public optimization URL.
        <img className="preview-image" hidden={!ready} src={src} alt={filename}
          onLoad={() => setReady(true)} onError={() => onError(previewFailure())} />
      )}
    </>
  );
}

export function OriginalPreview({ recordId, mime, filename }: { recordId: string; mime?: string; filename: string }) {
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const supported = !!mime && Object.hasOwn(originalFileExtensions, mime);
  if (!supported || error) return (
    <Localize><div className="preview-placeholder">
      <p role="status">{error || previewFailure()}</p>
      {supported && <Button variant="outline" size="small" onClick={() => {
        setError("");
        setAttempt((value) => value + 1);
      }}>Retry</Button>}
    </div></Localize>
  );
  const url = originalFileUrl(recordId, true);
  return mime === "application/pdf"
    ? <PdfPreview key={attempt} url={url} filename={filename} onError={setError} />
    : <ImagePreview key={attempt} url={url} filename={filename} onError={setError} />;
}
