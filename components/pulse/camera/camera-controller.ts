export type CameraStreamRequest = (
  constraints: MediaStreamConstraints,
) => Promise<MediaStream>;

export type TorchTrack = MediaStreamTrack & {
  getCapabilities: () => MediaTrackCapabilities & { torch?: boolean };
  applyConstraints(
    constraints: MediaTrackConstraints & {
      advanced?: (MediaTrackConstraintSet & { torch?: boolean })[];
    },
  ): Promise<void>;
};

export function rearCameraConstraints(): MediaStreamConstraints {
  return {
    audio: false,
    video: {
      facingMode: { ideal: "environment" },
      width: { ideal: 640 },
      height: { ideal: 480 },
      frameRate: { ideal: 30, max: 30 },
    },
  };
}

export async function requestRearCamera(
  getUserMedia: CameraStreamRequest,
) {
  const stream = await getUserMedia(rearCameraConstraints());
  const tracks = stream.getVideoTracks();
  if (!tracks.length) {
    stream.getTracks().forEach((track) => track.stop());
    throw new Error("The selected camera did not provide a video track.");
  }
  return { stream, track: tracks[0] as TorchTrack };
}

export function assertRearCamera(track: MediaStreamTrack) {
  if (track.getSettings().facingMode === "user")
    throw Object.assign(
      new Error("A front-facing camera was selected. This measurement requires a rear camera with a torch."),
      { name: "NotSupportedError" },
    );
}

export async function setCameraTorch(track: TorchTrack, enabled: boolean) {
  if (typeof track.getCapabilities !== "function") return false;
  const capabilities = track.getCapabilities() as MediaTrackCapabilities & {
    torch?: boolean;
  };
  if (capabilities.torch !== true) return false;
  await track.applyConstraints({ advanced: [{ torch: enabled }] });
  return true;
}

export function releaseCameraStream(stream: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop());
}

export function watchCameraTrack(
  track: MediaStreamTrack,
  onInterrupted: (reason: "ended" | "muted") => void,
) {
  const ended = () => onInterrupted("ended");
  const muted = () => onInterrupted("muted");
  track.addEventListener("ended", ended, { once: true });
  track.addEventListener("mute", muted, { once: true });
  return () => {
    track.removeEventListener("ended", ended);
    track.removeEventListener("mute", muted);
  };
}

export function cameraErrorMessage(error: unknown) {
  const name =
    error && typeof error === "object" && "name" in error
      ? String(error.name)
      : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError")
    return "Camera permission was denied. Allow camera access in your browser settings and try again.";
  if (name === "NotFoundError" || name === "DevicesNotFoundError")
    return "No camera was found on this device.";
  if (name === "NotReadableError" || name === "TrackStartError")
    return "The camera is busy or unavailable. Close other camera apps and try again.";
  if (name === "SecurityError")
    return "Camera access requires HTTPS or localhost.";
  if (name === "NotSupportedError")
    return error instanceof Error ? error.message : "This device cannot provide the required camera and torch.";
  return "The camera could not be started. Check browser permissions and device compatibility.";
}
