"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  assertRearCamera,
  cameraErrorMessage,
  releaseCameraStream,
  requestRearCamera,
  setCameraTorch,
  watchCameraTrack,
  type TorchTrack,
} from "./camera/camera-controller";
import {
  analyzePpgSamples,
  extractPpgFrame,
  PULSE_ALGORITHM_VERSION,
  type PulseAnalysis,
  type PulseQualityMetrics,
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
}

type CapturePhase = "setup" | "starting" | "measuring" | "rejected" | "error";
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
  elapsedSeconds: 0,
  accepted: false,
};

export function useCameraPpg(onComplete: (result: PulseCaptureResult) => void) {
  const [phase, setPhase] = useState<CapturePhase>("setup");
  const [torchState, setTorchState] = useState<TorchState>("not-checked");
  const [analysis, setAnalysis] = useState<PulseAnalysis>(emptyAnalysis);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [error, setError] = useState("");
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const trackRef = useRef<TorchTrack | null>(null);
  const frameRef = useRef<number | null>(null);
  const samplesRef = useRef<PpgSample[]>([]);
  const startTimeRef = useRef(0);
  const lastFrameRef = useRef(0);
  const lastVideoTimeRef = useRef(-1);
  const lastAnalysisRef = useRef(0);
  const startingRef = useRef(false);
  const runningRef = useRef(false);
  const mountedRef = useRef(false);
  const cancelledRef = useRef(false);
  const completedRef = useRef(false);
  const removeTrackListenersRef = useRef<(() => void) | null>(null);
  const visibilityHandlerRef = useRef<(() => void) | null>(null);
  const callbackRef = useRef(onComplete);

  const release = useCallback(() => {
    runningRef.current = false;
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    removeTrackListenersRef.current?.();
    removeTrackListenersRef.current = null;
    if (visibilityHandlerRef.current)
      document.removeEventListener("visibilitychange", visibilityHandlerRef.current);
    visibilityHandlerRef.current = null;
    if (trackRef.current) {
      void setCameraTorch(trackRef.current, false).catch(() => undefined);
    }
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
      release();
      callbackRef.current({
        bpm: result.bpm,
        measuredAt: new Date().toISOString(),
        durationSeconds,
        signalQuality: "GOOD",
        qualityMetrics: result.metrics,
        algorithmVersion: PULSE_ALGORITHM_VERSION,
        measurementMethod: "CAMERA_PPG",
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

  const start = useCallback(async () => {
    if (startingRef.current || runningRef.current) return;
    startingRef.current = true;
    cancelledRef.current = false;
    completedRef.current = false;
    setError("");
    setAnalysis(emptyAnalysis);
    setElapsedSeconds(0);
    setTorchState("not-checked");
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

      const { stream, track } = await requestRearCamera(
        navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices),
      );
      if (!mountedRef.current || cancelledRef.current) {
        releaseCameraStream(stream);
        return;
      }
      try {
        assertRearCamera(track);
      } catch (error) {
        releaseCameraStream(stream);
        throw error;
      }

      streamRef.current = stream;
      trackRef.current = track;
      const video = videoRef.current;
      if (!video) throw new Error("The camera preview could not be initialized.");
      video.srcObject = stream;
      await video.play();

      if (!mountedRef.current || cancelledRef.current) {
        release();
        return;
      }

      let torchEnabled: boolean;
      try {
        torchEnabled = await setCameraTorch(track, true);
      } catch {
        setTorchState("failed");
        throw Object.assign(
          new Error("The camera torch could not be activated. This device cannot perform this measurement."),
          { name: "NotSupportedError" },
        );
      }
      if (!torchEnabled) {
        setTorchState("unavailable");
        throw Object.assign(
          new Error("This camera does not provide a controllable torch, so it cannot perform this measurement."),
          { name: "NotSupportedError" },
        );
      }
      setTorchState("on");

      removeTrackListenersRef.current = watchCameraTrack(track, (reason) => {
        if (runningRef.current)
          stopAsRejected(
            reason === "ended"
              ? "The camera was interrupted. Start a new measurement."
              : "The camera feed stopped unexpectedly. Start a new measurement.",
          );
      });
      const onVisibilityChange = () => {
        if (document.visibilityState === "hidden" && runningRef.current)
          stopAsRejected("Measurement stopped because the page went to the background.");
      };
      visibilityHandlerRef.current = onVisibilityChange;
      document.addEventListener("visibilitychange", onVisibilityChange);

      const canvas = canvasRef.current;
      const context = canvas?.getContext("2d", { willReadFrequently: true });
      if (!canvas || !context)
        throw new Error("This browser cannot process camera frames.");

      samplesRef.current = [];
      startTimeRef.current = performance.now();
      lastFrameRef.current = 0;
      lastVideoTimeRef.current = -1;
      lastAnalysisRef.current = 0;
      runningRef.current = true;
      setPhase("measuring");

      const captureFrame = (now: number) => {
        if (!runningRef.current || !mountedRef.current) return;
        const activeVideo = videoRef.current;
        if (
          activeVideo &&
          activeVideo.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
          activeVideo.currentTime !== lastVideoTimeRef.current &&
          now - lastFrameRef.current >= 60
        ) {
          const sample = extractPpgFrame(
            activeVideo,
            canvas,
            context,
            now,
          );
          if (sample) {
            samplesRef.current.push(sample);
            lastVideoTimeRef.current = activeVideo.currentTime;
            lastFrameRef.current = now;
          }
        }

        const elapsed = (now - startTimeRef.current) / 1000;
        setElapsedSeconds(Math.min(45, elapsed));
        if (now - lastAnalysisRef.current >= 700 && samplesRef.current.length >= 2) {
          lastAnalysisRef.current = now;
          const currentAnalysis = analyzePpgSamples(samplesRef.current);
          setAnalysis(currentAnalysis);
          if (elapsed >= 30 && currentAnalysis.accepted) {
            complete(currentAnalysis);
            return;
          }
          if (elapsed >= 45) {
            stopAsRejected(
              "The signal did not meet the quality requirements within 45 seconds. Adjust your finger and try again.",
            );
            return;
          }
        }
        frameRef.current = requestAnimationFrame(captureFrame);
      };
      frameRef.current = requestAnimationFrame(captureFrame);
    } catch (cameraError) {
      release();
      if (mountedRef.current && !cancelledRef.current) {
        const message =
          cameraError instanceof Error &&
          cameraError.message === "This browser does not support camera access."
            ? cameraError.message
            : cameraErrorMessage(cameraError);
        setError(message);
        setPhase("error");
      }
    } finally {
      startingRef.current = false;
    }
  }, [complete, release, stopAsRejected]);

  const stop = useCallback(() => {
    if (!runningRef.current) return;
    const result = analyzePpgSamples(samplesRef.current);
    const elapsed = (performance.now() - startTimeRef.current) / 1000;
    if (elapsed >= 30 && result.accepted) {
      complete(result);
      return;
    }
    stopAsRejected(
      elapsed < 30
        ? "A reliable measurement needs at least 30 seconds. Keep your finger still or cancel and try again."
        : "The signal did not meet the quality requirements. Adjust your finger and try again.",
    );
  }, [complete, stopAsRejected]);

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    release();
    startingRef.current = false;
    setPhase("setup");
    setError("");
    setElapsedSeconds(0);
  }, [release]);

  return {
    analysis,
    cancel,
    elapsedSeconds,
    error,
    phase,
    start,
    stop,
    torchState,
    videoRef,
    canvasRef,
  };
}
