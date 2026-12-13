"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, SwitchCamera, X } from "lucide-react";
import { Localize } from "@/lib/i18n";

const unsupportedMessage =
  "The camera needs a secure (HTTPS) connection and a supported browser. You can take a photo with your phone's camera app instead.";

function cameraError(error: unknown) {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return "Camera permission was denied. Allow camera access in your browser settings, or use your camera app instead.";
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return "No camera was found on this device.";
  if (name === "NotReadableError" || name === "AbortError")
    return "The camera is being used by another app. Close it and try again.";
  return "The camera could not be started.";
}

function scanFilename() {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  const day = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `scan-${day}-${time}.jpg`;
}

async function canvasToJpeg(canvas: HTMLCanvasElement) {
  let quality = 0.9;
  let shot: Blob | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    shot = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", quality),
    );
    if (!shot || shot.size <= 4.5 * 1024 * 1024) break;
    quality -= 0.1;
  }
  return shot;
}

// Phone-camera files are often over the 5 MB server limit; re-encode them the
// same way as a live capture. Unreadable formats (e.g. HEIC) pass through and
// are reported by server validation.
async function normalizedScanFile(file: File) {
  try {
    const bitmap = await createImageBitmap(file, {
      imageOrientation: "from-image",
    });
    const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas
      .getContext("2d")!
      .drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const shot = await canvasToJpeg(canvas);
    return shot
      ? new File([shot], scanFilename(), { type: "image/jpeg" })
      : file;
  } catch {
    return file;
  }
}

export function CameraCapture({
  open,
  onClose,
  onCapture,
}: {
  open: boolean;
  onClose: () => void;
  onCapture: (file: File) => void;
}) {
  const [phase, setPhase] = useState<"live" | "preview" | "error">("live");
  const [error, setError] = useState("");
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [multiCam, setMultiCam] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const blob = useRef<Blob | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const captureButton = useRef<HTMLButtonElement>(null);
  const fallbackInput = useRef<HTMLInputElement>(null);

  // Any stop/start/close invalidates a getUserMedia still in flight: the late
  // stream is stopped instead of leaving the camera on.
  const generation = useRef(0);
  const openRef = useRef(open);

  const stopTracks = useCallback(() => {
    generation.current++;
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
  }, []);

  const close = useCallback(() => {
    stopTracks();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    blob.current = null;
    setPhase("live");
    setError("");
    onClose();
  }, [onClose, previewUrl, stopTracks]);

  const startCamera = useCallback(
    async (mode: "environment" | "user") => {
      stopTracks();
      setError("");
      setPhase("live");
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setError(unsupportedMessage);
        setPhase("error");
        return;
      }
      const gen = ++generation.current;
      try {
        const media = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: mode },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
        });
        if (gen !== generation.current || !openRef.current) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        stream.current = media;
        if (video.current) {
          video.current.srcObject = media;
          await video.current.play().catch(() => {});
        }
        const cameras = (
          await navigator.mediaDevices.enumerateDevices().catch(() => [])
        ).filter((device) => device.kind === "videoinput");
        setMultiCam(cameras.length > 1);
      } catch (cause) {
        setError(cameraError(cause));
        setPhase("error");
      }
    },
    [stopTracks],
  );

  useEffect(() => {
    openRef.current = open;
    if (open)
      void Promise.resolve().then(() => {
        startCamera(facing);
      });
    return stopTracks;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);

  useEffect(() => {
    if (open && phase === "live" && !error) captureButton.current?.focus();
  }, [open, phase, error]);

  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl],
  );

  async function capture() {
    const element = video.current;
    if (!element?.videoWidth || !element.videoHeight) return;
    const scale = Math.min(1, 2400 / Math.max(element.videoWidth, element.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(element.videoWidth * scale);
    canvas.height = Math.round(element.videoHeight * scale);
    canvas
      .getContext("2d")!
      .drawImage(element, 0, 0, canvas.width, canvas.height);
    const shot = await canvasToJpeg(canvas);
    if (!shot) return;
    stopTracks();
    blob.current = shot;
    setPreviewUrl(URL.createObjectURL(shot));
    setPhase("preview");
  }

  function usePhoto() {
    if (!blob.current) return;
    onCapture(
      new File([blob.current], scanFilename(), { type: "image/jpeg" }),
    );
    close();
  }

  if (!open) return null;
  return (
    <Localize>
      <div className="camera-backdrop">
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="camera-title"
          className="camera-sheet"
        >
          <div className="camera-head">
            <button
              type="button"
              className="camera-icon-button"
              aria-label="Close"
              onClick={close}
            >
              <X size={20} />
            </button>
            <h2 id="camera-title">
              {phase === "preview" ? "Review photo" : "Scan document"}
            </h2>
            {phase === "live" && multiCam && (
              <button
                type="button"
                className="camera-icon-button"
                aria-label="Switch camera"
                onClick={() => {
                  const next = facing === "environment" ? "user" : "environment";
                  setFacing(next);
                  void startCamera(next);
                }}
              >
                <SwitchCamera size={20} />
              </button>
            )}
          </div>
          {phase === "error" ? (
            <div className="camera-message">
              <p role="alert">{error}</p>
              <button
                type="button"
                className="button outline"
                onClick={() => fallbackInput.current?.click()}
              >
                <Camera size={16} /> Use camera app
              </button>
              <button type="button" className="button" onClick={close}>
                Close
              </button>
            </div>
          ) : phase === "preview" && previewUrl ? (
            <div className="camera-preview">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={previewUrl} alt="Captured document" />
              <p className="camera-hint">
                Check that all text is sharp and the whole page is visible.
              </p>
              <div className="camera-actions">
                <button
                  type="button"
                  className="button outline"
                  onClick={() => {
                    if (previewUrl) URL.revokeObjectURL(previewUrl);
                    setPreviewUrl(null);
                    blob.current = null;
                    void startCamera(facing);
                  }}
                >
                  Retake
                </button>
                <button type="button" className="button" onClick={usePhoto}>
                  Use Photo
                </button>
              </div>
            </div>
          ) : (
            <div className="camera-live">
              <video ref={video} playsInline muted autoPlay />
              <div className="camera-guides" aria-hidden="true">
                <span className="tl" />
                <span className="tr" />
                <span className="bl" />
                <span className="br" />
              </div>
              <div className="camera-actions">
                <button
                  type="button"
                  ref={captureButton}
                  className="camera-capture-button"
                  aria-label="Take photo"
                  onClick={() => void capture()}
                />
              </div>
            </div>
          )}
          <input
            ref={fallbackInput}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              void normalizedScanFile(file).then((scan) => {
                onCapture(scan);
                close();
              });
            }}
          />
        </section>
      </div>
    </Localize>
  );
}
