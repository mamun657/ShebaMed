import { describe, expect, it, vi } from "vitest";
import {
  assertRearCamera,
  cameraErrorMessage,
  rearCameraConstraints,
  releaseCameraStream,
  requestRearCamera,
  setCameraTorch,
  watchCameraTrack,
  type TorchTrack,
} from "../components/pulse/camera/camera-controller";

function fakeTrack(capabilities: { torch?: boolean } = {}) {
  return {
    stop: vi.fn(),
    getCapabilities: () => capabilities,
    applyConstraints: vi.fn().mockResolvedValue(undefined),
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
    ).toThrow("requires a rear camera");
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
});
