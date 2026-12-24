"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { BrowserQRCodeReader } from "@zxing/browser";
import QRCode from "qrcode";

export function SharingCodeQr({ code }: { code: string }) {
  const [result, setResult] = useState<{
    code: string;
    image?: string;
    error?: boolean;
  }>({ code: "" });

  useEffect(() => {
    let active = true;
    void QRCode.toDataURL(code, {
      errorCorrectionLevel: "M",
      margin: 2,
      width: 220,
    }).then(
      (dataUrl) => {
        if (active) setResult({ code, image: dataUrl });
      },
      () => {
        if (active) setResult({ code, error: true });
      },
    );
    return () => {
      active = false;
    };
  }, [code]);

  if (result.code === code && result.error)
    return <p className="error" role="alert">The QR code could not be generated.</p>;
  if (result.code !== code || !result.image)
    return <p className="muted-line" role="status">Preparing QR code…</p>;
  return (
    <Image
      className="sharing-qr-image"
      src={result.image}
      alt="QR code containing only the temporary sharing credential"
      width={220}
      height={220}
      unoptimized
    />
  );
}

export function SharingCodeScanner({
  onCode,
}: {
  onCode: (code: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    let stopScanner: (() => void) | undefined;
    const reader = new BrowserQRCodeReader();
    void reader.decodeFromVideoDevice(
      undefined,
      videoRef.current ?? undefined,
      (result) => {
        if (!result || !active) return;
        const code = result.getText().trim();
        if (!code) return;
        active = false;
        stopScanner?.();
        onCode(code);
      },
    ).then(
      (controls) => {
        stopScanner = () => controls.stop();
        if (!active) stopScanner();
      },
      (reason: unknown) => {
        if (active)
          setError(
            reason instanceof Error
              ? reason.message
              : "Camera access is unavailable. Enter the sharing code manually.",
          );
      },
    );
    return () => {
      active = false;
      stopScanner?.();
    };
  }, [onCode]);

  return (
    <div className="sharing-qr-scanner">
      <video ref={videoRef} autoPlay muted playsInline aria-label="QR code camera preview" />
      {error && <p className="error" role="alert">Camera access is denied or unavailable. Enter the sharing code manually.</p>}
      {!error && <p className="muted-line">Point the camera at the patient’s QR code.</p>}
    </div>
  );
}
