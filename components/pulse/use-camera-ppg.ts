"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  assertRearCamera,
  cameraErrorMessage,
  probeRearCameraWithTorch,
  releaseCameraStream,
  requestRearCamera,
  setCameraTorch,
  stabilizeCameraControls,
  watchCameraTrack,
  type TorchTrack,
} from "./camera/camera-controller";
import {
  analyzePpgSamples,
  extractPpgFrame,
  PULSE_ALGORITHM_VERSION,
  type PulseAnalysis,
  type PulseIlluminationMode,
  type PulseQualityMetrics,
  type PulseRejectionReason,
  type PpgRoi,
  type PpgSample,
} from "@/lib/pulse-signal";

export interface PulseCaptureResult {
  bpm: number;
  measuredAt: string;
  durationSeconds: number;
  signalQuality: "GOOD";
  qualityMetrics: PulseQualityMetrics;
  algorithmVersion: string;
  measurementMethod: "CAMERA_PPG";
  illuminationMode: "TORCH" | "AMBIENT";
}

type CapturePhase =
  | "setup"
  | "starting"
  | "torch-unavailable"
  | "measuring"
  | "rejected"
  | "error";
type TorchState = "not-checked" | "unavailable" | "on" | "failed";

const emptyAnalysis: PulseAnalysis = {
  bpm: null,
  channel: "red",
  waveform: [],
  quality: "POOR",
  signalState: "position-finger",
  metrics: {
    sampleRateHz: 0,
    coverage: 0,
    exposureFraction: 0,
    signalToNoiseRatio: 0,
    motionArtifactFraction: 0,
    intervalVariation: 1,
    validIntervals: 0,
  },
  diagnostics: {
    sampleCount: 0,
    warmupTrimmedSeconds: 0,
    maxFrameGapMs: 0,
    darkFraction: 0,
    saturationFraction: 0,
    meanLuminance: 0,
    brightnessVariation: 0,
    droppedFrameFraction: 0,
    periodicity: 0,
    channelSnr: { red: 0, green: 0, blue: 0 },
    channelSpread: { red: 0, green: 0, blue: 0 },
    roi: null,
    rejectionReasons: ["collecting-frames"],
  },
  elapsedSeconds: 0,
  accepted: false,
};

export interface PulseCameraInfo {
  label: string;
  width: number;
  height: number;
  frameRate: number | null;
}

export type PulseTimestampSource = "video-frame" | "animation-frame-fallback";

const rejectionGuidance: Record<PulseRejectionReason, string> = {
  "collecting-frames": "Not enough camera frames were collected.",
  "low-frame-rate": "The camera delivered frames too slowly.",
  "frame-gaps": "Some camera frames were missing or delayed.",
  "finger-coverage":
    "Fingertip coverage could not be confirmed. Cover the camera lens and nearby torch together; a red preview alone does not confirm coverage.",
  "poor-lighting": "Too many frames were too dark for analysis.",
  "camera-overexposure":
    "Camera highlights were clipped. Gently reposition your fingertip; do not press harder.",
  "unstable-exposure":
    "Camera exposure was unstable. Wait for the preview brightness to settle.",
  movement: "Movement artifacts were too high. Hold your hand still.",
  "low-signal-to-noise": "No stable pulse variation rose above camera noise.",
  "low-pulse-amplitude": "Pulse variation was too weak to estimate reliably.",
  "too-few-intervals": "Too few valid pulse intervals were captured.",
  "irregular-intervals": "Captured pulse intervals were inconsistent.",
};

function qualityFailureMessage(
  analysis: PulseAnalysis,
  illuminationMode: PulseIlluminationMode,
) {
  const details = analysis.diagnostics.rejectionReasons
    .filter((reason) => reason !== "collecting-frames")
    .slice(0, 3)
    .map((reason) => rejectionGuidance[reason]);
  const fallback =
    illuminationMode === "ambient"
      ? "The ambient-light signal did not meet the stricter quality requirements."
      : "The signal did not meet the quality requirements.";
  return `${fallback} ${details.join(" ")}`.trim();
}

export function useCameraPpg(onComplete: (result: PulseCaptureResult) => void) {
  const [phase, setPhase] = useState<CapturePhase>("setup");
  const [torchState, setTorchState] = useState<TorchState>("not-checked");
  const [illuminationMode, setIlluminationMode] =
    useState<PulseIlluminationMode>("torch");
  const [analysis, setAnalysis] = useState<PulseAnalysis>(emptyAnalysis);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [error, setError] = useState("");
  const [cameraInfo, setCameraInfo] = useState<PulseCameraInfo | null>(null);
  const [roi, setRoi] = useState<PpgRoi | null>(null);
  const [timestampSource, setTimestampSource] =
    useState<PulseTimestampSource | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const trackRef = useRef<TorchTrack | null>(null);
  const frameRef = useRef<number | null>(null);
  const videoFrameRef = useRef<number | null>(null);
  const samplesRef = useRef<PpgSample[]>([]);
  const roiRef = useRef<PpgRoi | null>(null);
  const roiStableCountRef = useRef(0);
  const poorCoverageCountRef = useRef(0);
  const controlsLockedRef = useRef(false);
  const postLockBadFramesRef = useRef(0);
  const illuminationModeRef = useRef<PulseIlluminationMode>("torch");
  const startTimeRef = useRef(0);
  const segmentStartRef = useRef(0);
  const lastFrameRef = useRef(0);
  const lastVideoTimeRef = useRef(-1);
  const lastPresentedFramesRef = useRef(-1);
  const lastAnalysisRef = useRef(0);
  const startingRef = useRef(false);
  const runningRef = useRef(false);
  const mountedRef = useRef(false);
  const cancelledRef = useRef(false);
  const startAttemptRef = useRef(0);
  const completedRef = useRef(false);
  const removeTrackListenersRef = useRef<(() => void) | null>(null);
  const visibilityHandlerRef = useRef<(() => void) | null>(null);
  const callbackRef = useRef(onComplete);

  const release = useCallback(() => {
    runningRef.current = false;
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    if (videoFrameRef.current !== null) {
      videoRef.current?.cancelVideoFrameCallback(videoFrameRef.current);
      videoFrameRef.current = null;
    }
    removeTrackListenersRef.current?.();
    removeTrackListenersRef.current = null;
    if (visibilityHandlerRef.current)
      document.removeEventListener("visibilitychange", visibilityHandlerRef.current);
    visibilityHandlerRef.current = null;
    if (trackRef.current) {
      if (controlsLockedRef.current) {
        void stabilizeCameraControls(trackRef.current, false).catch(() => undefined);
      }
      void setCameraTorch(trackRef.current, false).catch(() => undefined);
      if (illuminationModeRef.current === "torch")
        setTorchState("not-checked");
    }
    controlsLockedRef.current = false;
    releaseCameraStream(streamRef.current);
    streamRef.current = null;
    trackRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  useEffect(() => {
    callbackRef.current = onComplete;
  }, [onComplete]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelledRef.current = true;
      startAttemptRef.current += 1;
      release();
    };
  }, [release]);

  const complete = useCallback(
    (result: PulseAnalysis) => {
      if (completedRef.current || !result.accepted || result.bpm === null) return;
      completedRef.current = true;
      const durationSeconds = Math.round(
        (performance.now() - startTimeRef.current) / 1000,
      );
      const usedAmbient = illuminationModeRef.current === "ambient";
      release();
      callbackRef.current({
        bpm: result.bpm,
        measuredAt: new Date().toISOString(),
        durationSeconds,
        signalQuality: "GOOD",
        qualityMetrics: result.metrics,
        algorithmVersion: PULSE_ALGORITHM_VERSION,
        measurementMethod: "CAMERA_PPG",
        illuminationMode: usedAmbient ? "AMBIENT" : "TORCH",
      });
    },
    [release],
  );

  const stopAsRejected = useCallback(
    (message: string) => {
      release();
      setError(message);
      setPhase("rejected");
    },
    [release],
  );

  const start = useCallback(
    async (mode: PulseIlluminationMode = "torch") => {
      if (startingRef.current || runningRef.current) return;
      const attempt = ++startAttemptRef.current;
      const isCurrentAttempt = () =>
        attempt === startAttemptRef.current &&
        mountedRef.current &&
        !cancelledRef.current;
      let acquiredStream: MediaStream | null = null;
      startingRef.current = true;
      cancelledRef.current = false;
      completedRef.current = false;
      illuminationModeRef.current = mode;
      setIlluminationMode(mode);
      setError("");
      setAnalysis(emptyAnalysis);
      setElapsedSeconds(0);
      setCameraInfo(null);
      setRoi(null);
      setTimestampSource(null);
      roiRef.current = null;
      roiStableCountRef.current = 0;
      poorCoverageCountRef.current = 0;
      controlsLockedRef.current = false;
      postLockBadFramesRef.current = 0;
      setTorchState(mode === "ambient" ? "unavailable" : "not-checked");
      setPhase("starting");

      try {
        if (
          !window.isSecureContext &&
          !["localhost", "127.0.0.1", "::1"].includes(window.location.hostname)
        )
          throw Object.assign(new Error("Secure context required"), {
            name: "SecurityError",
          });
        if (!navigator.mediaDevices?.getUserMedia)
          throw new Error("This browser does not support camera access.");

        const getUserMedia = navigator.mediaDevices.getUserMedia.bind(
          navigator.mediaDevices,
        );
        const enumerateDevices =
          typeof navigator.mediaDevices.enumerateDevices === "function"
            ? navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices)
            : undefined;

        const initial = await requestRearCamera(getUserMedia);
        acquiredStream = initial.stream;
        if (!isCurrentAttempt()) {
          releaseCameraStream(initial.stream);
          return;
        }
        try {
          assertRearCamera(initial.track);
        } catch (cameraError) {
          releaseCameraStream(initial.stream);
          throw cameraError;
        }

        let stream = initial.stream;
        let track = initial.track;
        let torchAvailable = mode === "ambient";
        let torchActivationFailed = false;

        if (mode === "torch") {
          const probed = await probeRearCameraWithTorch(
            initial,
            getUserMedia,
            enumerateDevices,
            isCurrentAttempt,
          );
          stream = probed.stream;
          track = probed.track;
          acquiredStream = stream;
          torchAvailable = probed.torchSupported;
          torchActivationFailed = probed.torchActivationFailed;
          if (!isCurrentAttempt()) {
            releaseCameraStream(stream);
            return;
          }
        }

        streamRef.current = stream;
        trackRef.current = track;
        const video = videoRef.current;
        if (!video) throw new Error("The camera preview could not be initialized.");
        video.srcObject = stream;
        await video.play();

        if (!isCurrentAttempt()) {
          if (streamRef.current === stream) {
            streamRef.current = null;
            trackRef.current = null;
            if (video.srcObject === stream) video.srcObject = null;
          }
          releaseCameraStream(stream);
          return;
        }

        let frameRate: number | null = null;
        try {
          frameRate = track.getSettings().frameRate ?? null;
        } catch {
          frameRate = null;
        }
        setCameraInfo({
          label: track.label.trim() || "Rear camera selected by browser",
          width: video.videoWidth,
          height: video.videoHeight,
          frameRate,
        });

        if (mode === "torch") {
          if (!torchAvailable) {
            release();
            setTorchState(torchActivationFailed ? "failed" : "unavailable");
            setError(
              torchActivationFailed
                ? "The rear camera flashlight did not turn on. Close any other camera apps or try an ambient-light measurement in bright light."
                : "This browser or camera lens does not expose controllable flashlight access. You can retry camera selection or try an ambient-light fallback under bright steady light.",
            );
            setPhase("torch-unavailable");
            return;
          }
          setTorchState("on");
        }

        let interruptedDuringSetup = false;
        removeTrackListenersRef.current = watchCameraTrack(track, (reason) => {
          interruptedDuringSetup = true;
          if (runningRef.current) {
            stopAsRejected(
              reason === "ended"
                ? "The camera was interrupted. Start a new measurement."
                : "The camera feed stopped unexpectedly. Start a new measurement.",
            );
          }
        });
        if (track.readyState !== "live" || interruptedDuringSetup)
          throw Object.assign(new Error("The camera stopped during setup."), {
            name: "NotReadableError",
          });
        const onVisibilityChange = () => {
          if (document.visibilityState === "hidden" && runningRef.current)
            stopAsRejected(
              "Measurement stopped because the page went to the background.",
            );
        };
        visibilityHandlerRef.current = onVisibilityChange;
        document.addEventListener("visibilitychange", onVisibilityChange);

        const canvas = canvasRef.current;
        const context = canvas?.getContext("2d", { willReadFrequently: true });
        if (!canvas || !context)
          throw new Error("This browser cannot process camera frames.");

        samplesRef.current = [];
        startTimeRef.current = performance.now();
        segmentStartRef.current = startTimeRef.current;
        lastFrameRef.current = 0;
        lastVideoTimeRef.current = -1;
        lastPresentedFramesRef.current = -1;
        lastAnalysisRef.current = 0;
        roiStableCountRef.current = 0;
        poorCoverageCountRef.current = 0;
        controlsLockedRef.current = false;
        postLockBadFramesRef.current = 0;
        runningRef.current = true;
        setPhase("measuring");

        const captureFrame = (
          now: number,
          mediaTimeMs: number,
          presentedFrames?: number,
        ) => {
          if (!runningRef.current || !mountedRef.current) return;
          const activeVideo = videoRef.current;
          const isNewFrame =
            typeof presentedFrames === "number"
              ? presentedFrames !== lastPresentedFramesRef.current
              : activeVideo
                ? activeVideo.currentTime !== lastVideoTimeRef.current
                : false;
          if (
            activeVideo &&
            activeVideo.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
            isNewFrame &&
            now - lastFrameRef.current >= 28
          ) {
            const sample = extractPpgFrame(
              activeVideo,
              canvas,
              context,
              mediaTimeMs,
              roiRef.current ?? undefined,
            );
            if (sample) {
              const sessionElapsedSec = (now - startTimeRef.current) / 1000;
              const minCov = illuminationModeRef.current === "ambient" ? 0.75 : 0.65;

              if (!roiRef.current) {
                setRoi(sample.roi ?? null);
                if (sample.coverage >= minCov && sample.exposure === "ok") {
                  roiStableCountRef.current += 1;
                } else {
                  roiStableCountRef.current = 0;
                }
                if (
                  roiStableCountRef.current >= 5 ||
                  (sessionElapsedSec >= 3.5 && sample.coverage >= 0.5)
                ) {
                  roiRef.current = sample.roi ?? null;
                  poorCoverageCountRef.current = 0;
                }
              } else {
                if (sample.coverage < 0.45) {
                  poorCoverageCountRef.current += 1;
                  if (poorCoverageCountRef.current >= 15) {
                    // Recover safely if the user shifted their fingertip away from the locked ROI.
                    roiRef.current = null;
                    roiStableCountRef.current = 0;
                    poorCoverageCountRef.current = 0;
                    samplesRef.current = [];
                    segmentStartRef.current = now;
                  }
                } else {
                  poorCoverageCountRef.current = 0;
                }

                if (
                  !controlsLockedRef.current &&
                  sessionElapsedSec >= 2.5 &&
                  sample.exposure === "ok" &&
                  sample.coverage >= minCov
                ) {
                  controlsLockedRef.current = true;
                  postLockBadFramesRef.current = 0;
                  void stabilizeCameraControls(track, true);
                } else if (controlsLockedRef.current) {
                  if (sample.exposure !== "ok") {
                    postLockBadFramesRef.current += 1;
                    if (postLockBadFramesRef.current >= 8) {
                      controlsLockedRef.current = false;
                      void stabilizeCameraControls(track, false);
                    }
                  } else {
                    postLockBadFramesRef.current = 0;
                  }
                }
              }

              samplesRef.current.push(sample);
              lastVideoTimeRef.current = activeVideo.currentTime;
              if (typeof presentedFrames === "number") {
                lastPresentedFramesRef.current = presentedFrames;
              }
              lastFrameRef.current = now;
            }
          }

          const elapsed = (now - startTimeRef.current) / 1000;
          const segmentElapsed = (now - segmentStartRef.current) / 1000;
          setElapsedSeconds(Math.min(45, elapsed));
          if (now - lastAnalysisRef.current >= 700 && samplesRef.current.length >= 2) {
            lastAnalysisRef.current = now;
            const currentAnalysis = analyzePpgSamples(samplesRef.current, {
              illuminationMode: illuminationModeRef.current,
            });
            setAnalysis(currentAnalysis);
            if (segmentElapsed >= 30 && currentAnalysis.accepted) {
              complete(currentAnalysis);
              return;
            }
            if (elapsed >= 45) {
              stopAsRejected(
                `Measurement rejected after 45 seconds. ${qualityFailureMessage(currentAnalysis, illuminationModeRef.current)} Try the placement and lighting guidance, then retry.`,
              );
              return;
            }
          }
          if (typeof activeVideo?.requestVideoFrameCallback === "function") {
            videoFrameRef.current = activeVideo.requestVideoFrameCallback(
              (frameNow, metadata) =>
                captureFrame(
                  frameNow,
                  metadata.mediaTime * 1000,
                  metadata.presentedFrames,
                ),
            );
          } else {
            frameRef.current = requestAnimationFrame((frameNow) =>
              captureFrame(frameNow, frameNow),
            );
          }
        };
        if (typeof video.requestVideoFrameCallback === "function") {
          setTimestampSource("video-frame");
          videoFrameRef.current = video.requestVideoFrameCallback(
            (frameNow, metadata) =>
              captureFrame(
                frameNow,
                metadata.mediaTime * 1000,
                metadata.presentedFrames,
              ),
          );
        } else {
          setTimestampSource("animation-frame-fallback");
          frameRef.current = requestAnimationFrame((frameNow) =>
            captureFrame(frameNow, frameNow),
          );
        }
      } catch (cameraError) {
        if (!isCurrentAttempt()) {
          if (acquiredStream) releaseCameraStream(acquiredStream);
          if (videoRef.current?.srcObject === acquiredStream)
            videoRef.current.srcObject = null;
          return;
        }
        release();
        const message =
          cameraError instanceof Error &&
          cameraError.message === "This browser does not support camera access."
            ? cameraError.message
            : cameraErrorMessage(cameraError);
        setError(message);
        setPhase("error");
      } finally {
        if (attempt === startAttemptRef.current) startingRef.current = false;
      }
    },
    [complete, release, stopAsRejected],
  );

  const stop = useCallback(() => {
    if (!runningRef.current) return;
    const result = analyzePpgSamples(samplesRef.current, {
      illuminationMode: illuminationModeRef.current,
    });
    const segmentElapsed = (performance.now() - segmentStartRef.current) / 1000;
    if (segmentElapsed >= 30 && result.accepted) {
      complete(result);
      return;
    }
    stopAsRejected(
      segmentElapsed < 30
        ? "A reliable measurement needs at least 30 seconds. Keep your finger still or cancel and try again."
        : qualityFailureMessage(result, illuminationModeRef.current),
    );
  }, [complete, stopAsRejected]);

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    startAttemptRef.current += 1;
    release();
    startingRef.current = false;
    setPhase("setup");
    setError("");
    setElapsedSeconds(0);
    setCameraInfo(null);
    setRoi(null);
    setTimestampSource(null);
    roiRef.current = null;
    setTorchState("not-checked");
    setIlluminationMode("torch");
  }, [release]);

  return {
    analysis,
    cameraInfo,
    cancel,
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
    canvasRef,
  };
}
