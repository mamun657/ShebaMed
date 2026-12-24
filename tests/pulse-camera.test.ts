import { describe, expect, it, vi } from "vitest";
import {
  assertRearCamera,
  cameraErrorMessage,
  probeRearCameraWithTorch,
  rankRearCameraCandidates,
  rearCameraConstraints,
  releaseCameraStream,
  requestRearCamera,
  setCameraTorch,
  stabilizeCameraControls,
  watchCameraTrack,
  type TorchTrack,
} from "../components/pulse/camera/camera-controller";

function fakeTrack(
  capabilities: { torch?: boolean } = {},
  settings: Record<string, unknown> = {},
) {
  let torch = false;
  return {
    stop: vi.fn(),
    getCapabilities: () => capabilities,
    getSettings: () => ({ ...settings, torch }),
    applyConstraints: vi.fn(async (constraints: MediaTrackConstraints & {
      advanced?: (MediaTrackConstraintSet & { torch?: boolean })[];
    }) => {
      const requestedTorch = constraints.advanced?.[0]?.torch;
      if (typeof requestedTorch === "boolean") torch = requestedTorch;
    }),
    readyState: "live",
  } as unknown as TorchTrack;
}

describe("camera PPG device support", () => {
  it("requests a rear-facing video stream without audio", () => {
    expect(rearCameraConstraints()).toMatchObject({
      audio: false,
      video: {
        facingMode: { ideal: "environment" },
        frameRate: { ideal: 30, max: 30 },
      },
    });
  });

  it("rejects a front-facing camera for the flashlight-based measurement", () => {
    expect(() =>
      assertRearCamera({
        getSettings: () => ({ facingMode: "user" }),
      } as MediaStreamTrack),
    ).toThrow("rear camera");
    expect(() =>
      assertRearCamera({
        label: "Front Selfie Camera",
        getSettings: () => ({}),
      } as MediaStreamTrack),
    ).toThrow("rear camera");
    expect(() =>
      assertRearCamera({
        label: "Camera",
        getSettings: () => ({}),
      } as MediaStreamTrack),
    ).toThrow("could not be verified as rear-facing");
    expect(() =>
      assertRearCamera({
        getSettings: () => ({ facingMode: "environment" }),
      } as MediaStreamTrack),
    ).not.toThrow();
  });

  it("returns an acquired camera stream and rejects a stream with no video track", async () => {
    const track = fakeTrack();
    const stream = {
      getVideoTracks: () => [track],
      getTracks: () => [track],
    } as unknown as MediaStream;
    const getUserMedia = vi.fn().mockResolvedValue(stream);
    await expect(requestRearCamera(getUserMedia)).resolves.toMatchObject({ stream, track });
    expect(getUserMedia).toHaveBeenCalledWith(rearCameraConstraints());

    const audioOnlyTrack = { stop: vi.fn() };
    const audioOnlyStream = {
      getVideoTracks: () => [],
      getTracks: () => [audioOnlyTrack],
    } as unknown as MediaStream;
    await expect(
      requestRearCamera(vi.fn().mockResolvedValue(audioOnlyStream)),
    ).rejects.toThrow("did not provide a video track");
    expect(audioOnlyTrack.stop).toHaveBeenCalledOnce();
  });

  it("reports permission denial and a missing camera explicitly", () => {
    expect(
      cameraErrorMessage(Object.assign(new Error(), { name: "NotAllowedError" })),
    ).toContain("permission was denied");
    expect(
      cameraErrorMessage(Object.assign(new Error(), { name: "NotFoundError" })),
    ).toContain("No camera was found");
  });

  it("enables the torch only when the camera reports that capability", async () => {
    const supported = fakeTrack({ torch: true });
    const unsupported = fakeTrack({ torch: false });
    await expect(setCameraTorch(supported, true)).resolves.toBe(true);
    expect(supported.applyConstraints).toHaveBeenCalledWith({
      advanced: [{ torch: true }],
    });
    await expect(setCameraTorch(unsupported, true)).resolves.toBe(false);
    expect(unsupported.applyConstraints).not.toHaveBeenCalled();
    await expect(
      setCameraTorch({ applyConstraints: vi.fn() } as unknown as TorchTrack, true),
    ).resolves.toBe(false);

    const silentFailTrack = {
      stop: vi.fn(),
      getCapabilities: () => ({ torch: true }),
      getSettings: () => ({ torch: false }),
      applyConstraints: vi.fn().mockResolvedValue(undefined),
    } as unknown as TorchTrack;
    await expect(setCameraTorch(silentFailTrack, true)).resolves.toBe(false);
    await expect(
      setCameraTorch({
        readyState: "live",
        getCapabilities: () => ({ torch: true }),
        applyConstraints: vi.fn().mockResolvedValue(undefined),
      } as unknown as TorchTrack, true),
    ).resolves.toBe(true);
  });

  it("ranks primary rear camera candidates first and probes for torch support", async () => {
    const devices = [
      { kind: "videoinput", deviceId: "front-1", label: "camera2 1, facing front" },
      { kind: "videoinput", deviceId: "unknown-3", label: "Camera 3" },
      { kind: "videoinput", deviceId: "wide-2", label: "camera2 2, facing back ultra wide" },
      { kind: "videoinput", deviceId: "main-0", label: "camera2 0, facing back" },
    ] as MediaDeviceInfo[];
    const ranked = rankRearCameraCandidates(devices, "wide-2");
    expect(ranked.map((d) => d.deviceId)).toEqual(["main-0"]);

    const initialTrack = fakeTrack(
      { torch: false },
      { facingMode: "environment", deviceId: "wide-2" },
    );
    const initialStream = {
      getVideoTracks: () => [initialTrack],
      getTracks: () => [initialTrack],
    } as unknown as MediaStream;

    const mainTrack = fakeTrack(
      { torch: true },
      { facingMode: "environment", deviceId: "main-0" },
    );
    const mainStream = {
      getVideoTracks: () => [mainTrack],
      getTracks: () => [mainTrack],
    } as unknown as MediaStream;

    const getUserMedia = vi.fn().mockResolvedValue(mainStream);
    const probed = await probeRearCameraWithTorch(
      { stream: initialStream, track: initialTrack },
      getUserMedia,
      async () => devices,
    );
    expect(initialTrack.stop).toHaveBeenCalledOnce();
    expect(probed.torchSupported).toBe(true);
    expect(probed.track).toBe(mainTrack);
    expect(mainTrack.getSettings?.()).toMatchObject({ torch: true });
  });

  it("tries another rear lens when a torch-capable lens cannot activate its torch", async () => {
    const initialTrack = fakeTrack(
      { torch: true },
      { facingMode: "environment", deviceId: "main-0" },
    );
    vi.mocked(initialTrack.applyConstraints).mockRejectedValue(
      Object.assign(new Error("unsupported constraint"), {
        name: "OverconstrainedError",
      }),
    );
    const initialStream = {
      getVideoTracks: () => [initialTrack],
      getTracks: () => [initialTrack],
    } as unknown as MediaStream;
    const alternateTrack = fakeTrack(
      { torch: true },
      { facingMode: "environment", deviceId: "wide-1" },
    );
    const alternateStream = {
      getVideoTracks: () => [alternateTrack],
      getTracks: () => [alternateTrack],
    } as unknown as MediaStream;
    const devices = [
      { kind: "videoinput", deviceId: "front-0", label: "Front selfie camera" },
      { kind: "videoinput", deviceId: "wide-1", label: "Rear wide camera" },
    ] as MediaDeviceInfo[];

    const probed = await probeRearCameraWithTorch(
      { stream: initialStream, track: initialTrack },
      vi.fn().mockResolvedValue(alternateStream),
      async () => devices,
    );

    expect(initialTrack.stop).toHaveBeenCalledOnce();
    expect(probed.torchSupported).toBe(true);
    expect(probed.track).toBe(alternateTrack);
    expect(alternateTrack.getSettings?.()).toMatchObject({ torch: true });
  });

  it("stops every stream track when releasing camera resources", () => {
    const videoTrack = { stop: vi.fn() };
    const audioTrack = { stop: vi.fn() };
    releaseCameraStream({
      getTracks: () => [videoTrack, audioTrack],
    } as unknown as MediaStream);
    expect(videoTrack.stop).toHaveBeenCalledOnce();
    expect(audioTrack.stop).toHaveBeenCalledOnce();
    releaseCameraStream(null);
  });

  it("reports camera interruption and removes event listeners on cleanup", () => {
    const target = new EventTarget();
    const onInterrupted = vi.fn();
    const removeListeners = watchCameraTrack(
      target as unknown as MediaStreamTrack,
      onInterrupted,
    );
    target.dispatchEvent(new Event("mute"));
    expect(onInterrupted).toHaveBeenCalledWith("muted");
    removeListeners();
    target.dispatchEvent(new Event("ended"));
    expect(onInterrupted).toHaveBeenCalledTimes(1);
  });

  it("stabilizes supported exposure, white balance, and focus controls gracefully", async () => {
    const supportedTrack = {
      readyState: "live",
      getCapabilities: () => ({
        exposureMode: ["continuous", "manual"],
        whiteBalanceMode: ["continuous", "manual"],
        focusMode: ["continuous", "manual"],
      }),
      getSettings: () => ({
        exposureMode: "manual",
        exposureTime: 120,
        whiteBalanceMode: "manual",
        focusMode: "manual",
      }),
      applyConstraints: vi.fn().mockResolvedValue(undefined),
    } as unknown as TorchTrack;

    const locked = await stabilizeCameraControls(supportedTrack, true);
    expect(supportedTrack.applyConstraints).toHaveBeenCalledWith({
      advanced: [
        {
          exposureMode: "manual",
          exposureTime: 120,
          whiteBalanceMode: "manual",
          focusMode: "manual",
        },
      ],
    });
    expect(locked).toEqual({
      exposureMode: "manual",
      whiteBalanceMode: "manual",
      focusMode: "manual",
    });

    const unsupportedTrack = {
      readyState: "live",
      getCapabilities: () => ({}),
      getSettings: () => ({}),
      applyConstraints: vi.fn().mockRejectedValue(new Error("Overconstrained")),
    } as unknown as TorchTrack;
    await expect(stabilizeCameraControls(unsupportedTrack, true)).resolves.toEqual({});
  });
});
