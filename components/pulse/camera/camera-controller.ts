export type CameraStreamRequest = (
  constraints: MediaStreamConstraints,
) => Promise<MediaStream>;

export type CameraDeviceEnumerator = () => Promise<MediaDeviceInfo[]>;

export type TorchTrack = MediaStreamTrack & {
  getCapabilities?: () => MediaTrackCapabilities & { torch?: boolean };
  applyConstraints(
    constraints: MediaTrackConstraints & {
      advanced?: (MediaTrackConstraintSet & { torch?: boolean })[];
    },
  ): Promise<void>;
};

export interface CameraInspection {
  facingMode?: string;
  deviceId?: string;
  torchSupported: boolean;
  torchActive?: boolean;
}

export interface TorchCameraProbe {
  stream: MediaStream;
  track: TorchTrack;
  torchSupported: boolean;
  torchActivationFailed: boolean;
}

const FRONT_LABEL_RE = /\b(front|user|selfie)\b/i;
const SECONDARY_REAR_LABEL_RE = /\b(wide|ultra|tele|zoom|macro|depth|bokeh|ir)\b/i;
const PREFERRED_REAR_LABEL_RE = /\b(back|rear|environment|camera2\s*0)\b/i;

export function rearCameraConstraints(deviceId?: string): MediaStreamConstraints {
  return {
    audio: false,
    video: {
      ...(deviceId
        ? { deviceId: { exact: deviceId } }
        : { facingMode: { ideal: "environment" } }),
      width: { ideal: 640 },
      height: { ideal: 480 },
      frameRate: { ideal: 30, max: 30 },
    },
  };
}

export async function requestRearCamera(
  getUserMedia: CameraStreamRequest,
  deviceId?: string,
) {
  const stream = await getUserMedia(rearCameraConstraints(deviceId));
  const tracks = stream.getVideoTracks();
  if (!tracks.length) {
    stream.getTracks().forEach((track) => track.stop());
    throw new Error("The selected camera did not provide a video track.");
  }
  return { stream, track: tracks[0] as TorchTrack };
}

export function assertRearCamera(track: MediaStreamTrack) {
  let settings: MediaTrackSettings | undefined;
  try {
    settings =
      typeof track.getSettings === "function" ? track.getSettings() : undefined;
  } catch {
    settings = undefined;
  }
  const facingMode = settings?.facingMode;
  const label = track.label ?? "";
  if (facingMode === "user" || FRONT_LABEL_RE.test(label)) {
    throw Object.assign(
      new Error(
        "A front-facing camera was selected. Place your fingertip over the rear camera instead.",
      ),
      { name: "NotSupportedError" },
    );
  }
  if (facingMode !== "environment" && !PREFERRED_REAR_LABEL_RE.test(label)) {
    throw Object.assign(
      new Error(
        "The selected camera could not be verified as rear-facing. Choose a rear camera and try again.",
      ),
      { name: "NotSupportedError" },
    );
  }
}

export function inspectCameraTrack(track: TorchTrack): CameraInspection {
  let settings: (MediaTrackSettings & { torch?: boolean }) | undefined;
  let capabilities: (MediaTrackCapabilities & { torch?: boolean }) | undefined;
  try {
    settings =
      typeof track.getSettings === "function"
        ? (track.getSettings() as MediaTrackSettings & { torch?: boolean })
        : undefined;
  } catch {
    settings = undefined;
  }
  try {
    capabilities =
      typeof track.getCapabilities === "function"
        ? (track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean })
        : undefined;
  } catch {
    capabilities = undefined;
  }
  return {
    facingMode: settings?.facingMode,
    deviceId: settings?.deviceId,
    torchSupported: capabilities?.torch === true,
    torchActive: typeof settings?.torch === "boolean" ? settings.torch : undefined,
  };
}

export function rankRearCameraCandidates(
  devices: MediaDeviceInfo[],
  excludeDeviceId?: string,
): MediaDeviceInfo[] {
  const score = (label: string) => {
    let value = 0;
    if (PREFERRED_REAR_LABEL_RE.test(label)) value += 10;
    if (SECONDARY_REAR_LABEL_RE.test(label)) value -= 5;
    return value;
  };
  return devices
    .filter(
      (device) =>
        device.kind === "videoinput" &&
        Boolean(device.deviceId) &&
        device.deviceId !== excludeDeviceId &&
        !FRONT_LABEL_RE.test(device.label) &&
        PREFERRED_REAR_LABEL_RE.test(device.label),
    )
    .sort((a, b) => score(b.label) - score(a.label));
}

/**
 * Some Android devices have multiple rear lenses where torch capability or
 * activation differs by lens. Probe alternatives sequentially to avoid
 * Camera2 busy errors, and only report torch support after settings confirm it.
 */
export async function probeRearCameraWithTorch(
  initial: { stream: MediaStream; track: TorchTrack },
  getUserMedia: CameraStreamRequest,
  enumerateDevices?: CameraDeviceEnumerator,
  shouldContinue: () => boolean = () => true,
): Promise<TorchCameraProbe> {
  const canEnableTorch = async (track: TorchTrack) => {
    if (!inspectCameraTrack(track).torchSupported) return false;
    try {
      return await setCameraTorch(track, true);
    } catch (error) {
      const name =
        error && typeof error === "object" && "name" in error
          ? String(error.name)
          : "";
      if (
        [
          "NotAllowedError",
          "PermissionDeniedError",
          "SecurityError",
          "NotReadableError",
          "TrackStartError",
        ].includes(name)
      )
        throw error;
      return false;
    }
  };
  const cancelled = () =>
    Object.assign(new Error("Camera selection was cancelled."), {
      name: "AbortError",
    });

  let torchActivationFailed = false;
  try {
    if (await canEnableTorch(initial.track))
      return { ...initial, torchSupported: true, torchActivationFailed: false };
    torchActivationFailed = inspectCameraTrack(initial.track).torchSupported;
  } catch (error) {
    releaseCameraStream(initial.stream);
    throw error;
  }
  if (!shouldContinue())
    return { ...initial, torchSupported: false, torchActivationFailed };
  if (!enumerateDevices)
    return { ...initial, torchSupported: false, torchActivationFailed };

  const initialDeviceId = inspectCameraTrack(initial.track).deviceId;
  const devices = await enumerateDevices().catch(() => [] as MediaDeviceInfo[]);
  if (!shouldContinue())
    return { ...initial, torchSupported: false, torchActivationFailed };
  const candidates = rankRearCameraCandidates(devices, initialDeviceId).slice(0, 3);
  if (candidates.length === 0) {
    return { ...initial, torchSupported: false, torchActivationFailed };
  }

  releaseCameraStream(initial.stream);
  let fallbackDeviceId: string | undefined;

  for (const candidate of candidates) {
    if (!shouldContinue()) {
      throw cancelled();
    }
    try {
      const next = await requestRearCamera(getUserMedia, candidate.deviceId);
      if (!shouldContinue()) {
        releaseCameraStream(next.stream);
        throw cancelled();
      }
      try {
        assertRearCamera(next.track);
      } catch {
        releaseCameraStream(next.stream);
        continue;
      }
      let activated = false;
      try {
        activated = await canEnableTorch(next.track);
      } catch (error) {
        releaseCameraStream(next.stream);
        throw error;
      }
      if (!shouldContinue()) {
        releaseCameraStream(next.stream);
        throw cancelled();
      }
      const candidateSupportsTorch = inspectCameraTrack(next.track).torchSupported;
      if (candidateSupportsTorch && !activated) torchActivationFailed = true;
      if (activated) {
        return {
          stream: next.stream,
          track: next.track,
          torchSupported: true,
          torchActivationFailed,
        };
      }
      if (!fallbackDeviceId) fallbackDeviceId = candidate.deviceId;
      releaseCameraStream(next.stream);
    } catch (error) {
      if (error && typeof error === "object" && "name" in error &&
        String(error.name) === "AbortError")
        throw error;
      if (
        error &&
        typeof error === "object" &&
        "name" in error &&
        ["NotAllowedError", "PermissionDeniedError", "SecurityError"].includes(
          String(error.name),
        )
      ) {
        throw error;
      }
      // Try next rear camera candidate if this lens cannot open.
    }
  }

  if (!shouldContinue()) throw cancelled();
  const fallbackId = fallbackDeviceId ?? initialDeviceId;
  let reopened: Awaited<ReturnType<typeof requestRearCamera>>;
  try {
    reopened = await requestRearCamera(getUserMedia, fallbackId);
  } catch (error) {
    if (!fallbackDeviceId || fallbackDeviceId === initialDeviceId) throw error;
    reopened = await requestRearCamera(getUserMedia, initialDeviceId);
  }
  if (!shouldContinue()) {
    releaseCameraStream(reopened.stream);
    throw cancelled();
  }
  try {
    assertRearCamera(reopened.track);
  } catch (error) {
    releaseCameraStream(reopened.stream);
    throw error;
  }
  return {
    ...reopened,
    torchSupported: false,
    torchActivationFailed,
  };
}

export async function setCameraTorch(track: TorchTrack, enabled: boolean) {
  if (track.readyState !== "live") return false;
  if (typeof track.getCapabilities !== "function") return false;
  const capabilities = track.getCapabilities() as MediaTrackCapabilities & {
    torch?: boolean;
  };
  if (capabilities.torch !== true) return false;
  await track.applyConstraints({ advanced: [{ torch: enabled }] });
  if (track.readyState !== "live") return false;
  let settings: (MediaTrackSettings & { torch?: boolean }) | undefined;
  try {
    settings =
      typeof track.getSettings === "function"
        ? (track.getSettings() as MediaTrackSettings & { torch?: boolean })
        : undefined;
  } catch {
    settings = undefined;
  }
  // Some torch-capable browsers omit torch from settings; a successful constraint
  // application and a live track are the available confirmation in those browsers.
  return typeof settings?.torch === "boolean"
    ? settings.torch === enabled
    : true;
}

export interface CameraControlStatus {
  exposureMode?: string;
  whiteBalanceMode?: string;
  focusMode?: string;
}

export async function stabilizeCameraControls(
  track: TorchTrack,
  lock: boolean,
): Promise<CameraControlStatus> {
  if (track.readyState !== "live" || typeof track.applyConstraints !== "function") {
    return {};
  }
  let capabilities: (MediaTrackCapabilities & {
    exposureMode?: string[];
    whiteBalanceMode?: string[];
    focusMode?: string[];
  }) | undefined;
  let settings: (MediaTrackSettings & {
    exposureMode?: string;
    exposureTime?: number;
    whiteBalanceMode?: string;
    focusMode?: string;
  }) | undefined;
  try {
    capabilities =
      typeof track.getCapabilities === "function"
        ? (track.getCapabilities() as MediaTrackCapabilities & {
            exposureMode?: string[];
            whiteBalanceMode?: string[];
            focusMode?: string[];
          })
        : undefined;
    settings =
      typeof track.getSettings === "function"
        ? (track.getSettings() as MediaTrackSettings & {
            exposureMode?: string;
            exposureTime?: number;
            whiteBalanceMode?: string;
            focusMode?: string;
          })
        : undefined;
  } catch {
    return {};
  }

  const advancedSet: Record<string, unknown> = {};
  if (
    lock &&
    capabilities?.exposureMode?.includes("manual") &&
    typeof settings?.exposureTime === "number" &&
    Number.isFinite(settings.exposureTime) &&
    settings.exposureTime > 0
  ) {
    advancedSet.exposureMode = "manual";
    advancedSet.exposureTime = settings.exposureTime;
  } else if (!lock && capabilities?.exposureMode?.includes("continuous")) {
    advancedSet.exposureMode = "continuous";
  }

  if (lock && capabilities?.whiteBalanceMode?.includes("manual")) {
    advancedSet.whiteBalanceMode = "manual";
  } else if (!lock && capabilities?.whiteBalanceMode?.includes("continuous")) {
    advancedSet.whiteBalanceMode = "continuous";
  }

  if (lock && capabilities?.focusMode?.includes("manual")) {
    advancedSet.focusMode = "manual";
  } else if (!lock && capabilities?.focusMode?.includes("continuous")) {
    advancedSet.focusMode = "continuous";
  }

  if (Object.keys(advancedSet).length === 0) return {};

  try {
    await track.applyConstraints({
      advanced: [advancedSet as MediaTrackConstraintSet],
    });
    const updated =
      typeof track.getSettings === "function"
        ? (track.getSettings() as MediaTrackSettings & {
            exposureMode?: string;
            whiteBalanceMode?: string;
            focusMode?: string;
          })
        : undefined;
    return {
      exposureMode: updated?.exposureMode,
      whiteBalanceMode: updated?.whiteBalanceMode,
      focusMode: updated?.focusMode,
    };
  } catch {
    return {};
  }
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
    return error instanceof Error
      ? error.message
      : "This device cannot provide the required camera and torch.";
  return "The camera could not be started. Check browser permissions and device compatibility.";
}
