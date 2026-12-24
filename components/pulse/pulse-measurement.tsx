"use client";

import { Camera, Check, CircleAlert, Flashlight, Info, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Localize } from "@/lib/i18n";
import type { PulseSignalState } from "@/lib/pulse-signal";
import type { PulseCaptureResult } from "./use-camera-ppg";
import { useCameraPpg } from "./use-camera-ppg";

function signalStateLabel(state: PulseSignalState) {
  switch (state) {
    case "position-finger":
      return "Position your finger";
    case "insufficient-coverage":
      return "Insufficient coverage";
    case "poor-lighting":
      return "Poor lighting";
    case "camera-overexposed":
      return "Camera exposure is too high";
    case "camera-exposure-changing":
      return "Camera exposure is changing";
    case "excessive-movement":
      return "Excessive movement";
    case "collecting-signal":
      return "Collecting signal";
    case "signal-stabilizing":
      return "Signal stabilizing";
    case "good-signal":
      return "Good signal";
  }
}

function waveformPath(values: number[]) {
  if (values.length < 2) return "";
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const range = Math.max(maximum - minimum, 0.0001);
  return values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * 420;
      const y = 104 - ((value - minimum) / range) * 96;
      return `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");
}

function torchLabel(
  state: ReturnType<typeof useCameraPpg>["torchState"],
  illuminationMode: ReturnType<typeof useCameraPpg>["illuminationMode"],
) {
  if (state === "on") return "Torch active";
  if (state === "failed") return "Torch activation failed";
  if (state === "unavailable")
    return illuminationMode === "ambient"
      ? "Torch unavailable · ambient-light fallback"
      : "Torch not supported by this camera";
  return "Torch capability not checked yet";
}

export function PulseMeasurement({
  onComplete,
  onCancel,
}: {
  onComplete: (result: PulseCaptureResult) => void;
  onCancel: () => void;
}) {
  const {
    analysis,
    cancel: cancelCapture,
    canvasRef,
    cameraInfo,
    elapsedSeconds,
    error,
    illuminationMode,
    phase,
    roi,
    start,
    stop,
    torchState,
    timestampSource,
    videoRef,
  } = useCameraPpg(onComplete);
  const minCoverage = illuminationMode === "ambient" ? 0.75 : 0.65;
  const minExposure = illuminationMode === "ambient" ? 0.9 : 0.8;
  const fingerDetected = analysis.metrics.coverage >= minCoverage;
  const exposureGood =
    analysis.metrics.exposureFraction >= minExposure &&
    analysis.diagnostics.saturationFraction <= 0.3;
  const path = waveformPath(analysis.waveform);
  const progress = Math.min(100, (elapsedSeconds / 45) * 100);

  function cancel() {
    cancelCapture();
    onCancel();
  }

  return (
    <Localize>
    <section className="pulse-session">
      <div className="pulse-session-heading">
        <div>
          <h2>{phase === "measuring" ? "Live pulse measurement" : "Device preparation"}</h2>
          <p>
            {phase === "measuring"
              ? "Camera-derived signal only. Keep the fingertip still and use gentle pressure."
              : "Camera access starts only after you press Start measurement."}
          </p>
        </div>
        <span className="pulse-private-tag"><ShieldCheck size={16} /> Frames stay on this device</span>
      </div>

      <div className="pulse-session-grid">
        <div className="pulse-camera-card">
          {phase === "measuring" || phase === "starting" ? (
            <video
              ref={videoRef}
              className="pulse-camera-video"
              autoPlay
              muted
              playsInline
              aria-label="Live rear-camera preview"
            />
          ) : (
            <div className="pulse-camera-placeholder">
              <Camera size={38} />
              <strong>Camera preview</strong>
              <span>No camera is active yet</span>
            </div>
          )}
          <canvas ref={canvasRef} className="pulse-analysis-canvas" aria-hidden="true" />
          <div className="pulse-camera-status-list">
            <div>
              <span className="pulse-status-symbol"><Camera size={16} /></span>
              <span><strong>Camera permission</strong><small>
                {phase === "measuring"
                  ? "Granted · live rear-camera stream"
                  : phase === "torch-unavailable"
                    ? "Granted · rear camera released (no torch)"
                  : phase === "starting"
                    ? "Waiting for browser permission"
                    : phase === "error"
                      ? "Unavailable"
                      : "Not requested"}
              </small></span>
              {phase === "measuring" ? <Check size={17} /> : null}
            </div>
            <div>
              <span className="pulse-status-symbol"><Flashlight size={16} /></span>
              <span><strong>Rear-camera torch</strong><small>{torchLabel(torchState, illuminationMode)}</small></span>
              {torchState === "on" ? <Check size={17} /> : null}
            </div>
            <div>
              <span className="pulse-status-symbol"><Camera size={16} /></span>
              <span>
                <strong>Selected rear camera</strong>
                <small>
                  {cameraInfo
                    ? `${cameraInfo.label} · ${cameraInfo.width}×${cameraInfo.height}${cameraInfo.frameRate ? ` · ${cameraInfo.frameRate.toFixed(0)} fps` : ""}`
                    : "Not selected"}
                </small>
              </span>
            </div>
          </div>
        </div>

        <div className="pulse-instructions-card">
          <h3>Finger placement</h3>
          <div className="pulse-finger-illustration" aria-hidden="true">
            <svg viewBox="0 0 220 96" role="presentation">
              <rect x="18" y="10" width="94" height="76" rx="14" fill="#132d47" />
              <rect x="26" y="18" width="46" height="24" rx="8" fill="#244767" />
              <circle cx="40" cy="30" r="7" fill="#0d1b2a" stroke="#7ea2c7" strokeWidth="1.5" />
              <circle cx="59" cy="30" r="5" fill="#ffb74d" />
              <path
                d="M198 44 C150 40 94 20 62 24 C48 26 42 32 48 39 C56 46 88 52 198 62 Z"
                fill="#f6c7a8"
                stroke="#d6946b"
                strokeWidth="1.5"
              />
              <circle cx="59" cy="30" r="14" fill="#ff8a00" opacity="0.22" />
            </svg>
          </div>
          <ol>
            <li>Use a smartphone rear camera with a flashlight.</li>
            <li>
              Gently cover both the camera lens and nearby flashlight with the
              soft pad of your fingertip. Covering only the flashlight can leave
              the lens pointed at the room.
            </li>
            <li>Keep your hand steady; do not press hard.</li>
            <li>
              Warm cold hands first. The flashlight can warm your finger; cancel
              immediately if it feels warm or uncomfortable, and let the phone
              cool before retrying.
            </li>
          </ol>
          <div className="pulse-compatibility-note">
            A red preview can be normal, but does not prove usable coverage or a
            pulse signal. The browser checks camera frames for coverage,
            saturation, and pulse variation. Rear-camera torch support varies;
            desktop webcams and some mobile browsers may not provide a usable
            signal.
          </div>
        </div>
      </div>

      {phase === "measuring" ? (
        <div className="pulse-live-panel">
          <div className="pulse-live-stats">
            <div><small>Elapsed</small><strong>{Math.floor(elapsedSeconds)} s</strong></div>
            <div>
              <small>Stable estimate</small>
              <strong>{analysis.bpm === null ? "--" : `${analysis.bpm} BPM`}</strong>
            </div>
            <div>
              <small>Signal state</small>
              <strong className={`pulse-quality-${analysis.quality.toLowerCase()}`}>
                {signalStateLabel(analysis.signalState)}
              </strong>
            </div>
          </div>

          <div className="pulse-live-details" aria-live="polite">
            <span>
              {fingerDetected
                ? `Fingertip placed (${Math.round(analysis.metrics.coverage * 100)}%)`
                : `Position finger (${Math.round(analysis.metrics.coverage * 100)}%)`}
            </span>
            <span>
              {exposureGood
                ? "Exposure stable"
                : analysis.diagnostics.saturationFraction > 0.3
                  ? "Highlights clipped · ease pressure"
                  : "Adjusting camera exposure"}
            </span>
            <span>
              {illuminationMode === "ambient"
                ? "Ambient-light fallback · stricter checks"
                : "Torch-assisted PPG"}
            </span>
            <span>
              {analysis.signalState === "good-signal"
                ? "Waveform stable"
                : analysis.signalState === "signal-stabilizing"
                  ? "Waveform stabilizing"
                  : "Checking pulse waveform"}
            </span>
          </div>

          <details className="pulse-diagnostics-details">
            <summary>Technical signal diagnostics</summary>
            <div className="pulse-live-details">
              <span>
                {analysis.diagnostics.sampleCount} frames ·{" "}
                {analysis.metrics.sampleRateHz.toFixed(1)} frames/s
              </span>
              <span>
                Largest frame gap{" "}
                {analysis.diagnostics.maxFrameGapMs.toFixed(0)} ms
              </span>
              <span>
                Channel {analysis.channel} · SNR{" "}
                {analysis.metrics.signalToNoiseRatio.toFixed(2)} · Periodicity{" "}
                {(analysis.diagnostics.periodicity * 100).toFixed(0)}%
              </span>
              <span>{analysis.metrics.validIntervals} valid intervals</span>
              <span>
                Brightness variation{" "}
                {(analysis.diagnostics.brightnessVariation * 100).toFixed(1)}%
              </span>
              <span>
                Usable exposure{" "}
                {Math.round(analysis.metrics.exposureFraction * 100)}%
              </span>
              <span>
                {roi
                  ? `ROI ${roi.width}×${roi.height} at (${roi.x}, ${roi.y})`
                  : "Selecting fingertip region"}
              </span>
              {analysis.diagnostics.warmupTrimmedSeconds > 0 ? (
                <span>
                  Warmup trimmed{" "}
                  {analysis.diagnostics.warmupTrimmedSeconds.toFixed(1)} s
                </span>
              ) : null}
              <span>
                Timing:{" "}
                {timestampSource === "video-frame"
                  ? "camera presentation timestamps"
                  : timestampSource === "animation-frame-fallback"
                    ? "animation-frame fallback"
                    : "waiting"}
              </span>
            </div>
            {analysis.diagnostics.rejectionReasons.length > 0 ? (
              <p className="pulse-progress-hint" role="status">
                {analysis.diagnostics.rejectionReasons
                  .map((reason) => {
                    switch (reason) {
                      case "collecting-frames":
                        return "Collecting camera frames";
                      case "low-frame-rate":
                        return "Camera frame rate is too low";
                      case "frame-gaps":
                        return "Camera frames are delayed";
                      case "finger-coverage":
                        return "Cover the camera lens and torch together";
                      case "poor-lighting":
                        return "Frames are too dark";
                      case "camera-overexposure":
                        return "Camera highlights are clipped";
                      case "unstable-exposure":
                        return "Camera exposure is unstable";
                      case "movement":
                        return "Movement artifacts detected";
                      case "low-signal-to-noise":
                        return "Pulse variation is not above camera noise";
                      case "low-pulse-amplitude":
                        return "Pulse variation is too weak";
                      case "too-few-intervals":
                        return "More valid pulse intervals are needed";
                      case "irregular-intervals":
                        return "Pulse intervals are inconsistent";
                    }
                  })
                  .join(" · ")}
              </p>
            ) : null}
          </details>

          <div className="pulse-waveform-panel">
            <div className="pulse-waveform-heading">
              <strong>Camera-derived PPG waveform</strong>
              <small>Channel selected by measured signal-to-noise ratio: {analysis.channel}</small>
            </div>
            <svg
              className="pulse-live-waveform"
              viewBox="0 0 420 112"
              role="img"
              aria-label={path ? "Live waveform extracted from camera frames" : "Waiting for camera signal samples"}
              preserveAspectRatio="none"
            >
              <path className="pulse-wave-grid" d="M0 28H420M0 56H420M0 84H420" />
              {path ? <path className="pulse-live-waveform-line" d={path} /> : null}
            </svg>
            {!path ? <small>Collecting camera frames…</small> : null}
          </div>

          <progress className="pulse-live-progress" max={100} value={progress} aria-label="Acquisition progress" />
          <p className="pulse-progress-hint">
            Collecting for 30–45 seconds. The 30-second minimum is unchanged;
            completion requires a stable signal and enough valid pulse
            intervals. Cancel immediately if the flashlight warms your finger.
          </p>
          <div className="pulse-session-actions">
            <Button variant="outline" onClick={stop}>Stop measurement</Button>
            <Button variant="outline" onClick={cancel}>Cancel measurement</Button>
          </div>
        </div>
      ) : null}

      {phase === "setup" ? (
        <div className="pulse-session-actions">
          <Button onClick={() => void start("torch")}>Start measurement</Button>
          <Button variant="outline" onClick={cancel}>Cancel</Button>
        </div>
      ) : null}

      {phase === "starting" ? (
        <div className="pulse-session-actions">
          <p role="status">Initializing camera · Permission required to access the rear camera…</p>
          <Button variant="outline" onClick={cancel}>Cancel</Button>
        </div>
      ) : null}

      {phase === "torch-unavailable" ? (
        <div className="pulse-torch-notice" role="status">
          <div className="pulse-torch-notice-header">
            <Info size={19} />
            <strong>Rear-camera torch is unavailable on this browser or lens</strong>
          </div>
          <p>{error}</p>
          <ul className="pulse-troubleshooting-list">
            <li>On Android, open ShebaMed in Chrome or Brave over HTTPS and close other apps using the camera.</li>
            <li>Make sure you are using a smartphone rear camera rather than a front webcam or desktop camera.</li>
            <li>Optional: You may attempt an ambient-light measurement under bright, steady lighting. Stricter signal-quality checks apply, and ambient light is less reliable than torch-assisted PPG.</li>
          </ul>
          <div className="pulse-session-actions">
            <Button onClick={() => void start("ambient")}>Try ambient-light measurement</Button>
            <Button variant="outline" onClick={() => void start("torch")}>Retry camera</Button>
            <Button variant="outline" onClick={cancel}>Cancel</Button>
          </div>
        </div>
      ) : null}

      {phase === "error" || phase === "rejected" ? (
        <div className="pulse-capture-error" role="alert">
          <CircleAlert size={19} />
          <span>
            {phase === "rejected" ? <strong>Measurement rejected: </strong> : null}
            {error}
          </span>
          <div className="pulse-session-actions">
            <Button onClick={() => void start(illuminationMode)}>Retry camera</Button>
            <Button variant="outline" onClick={cancel}>Cancel</Button>
          </div>
        </div>
      ) : null}

      <p className="pulse-session-disclaimer">
        This is a technical wellness estimate, not a medical diagnosis or a clinically validated device. Do not use it to make treatment decisions.
      </p>
    </section>
    </Localize>
  );
}
