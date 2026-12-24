"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ConnectionQuality,
  ConnectionState,
  createLocalTracks,
  DisconnectReason,
  type LocalAudioTrack,
  type LocalTrack,
  type LocalVideoTrack,
  type Participant,
  type RemoteParticipant,
  type RemoteTrack,
  Room,
  RoomEvent,
  Track,
  VideoPresets,
} from "livekit-client";
import { api } from "@/lib/client-api";
import { Localize } from "@/lib/i18n";
import { InCallMessaging } from "./in-call-messaging";

type DeviceLists = {
  audioinput: MediaDeviceInfo[];
  videoinput: MediaDeviceInfo[];
  audiooutput: MediaDeviceInfo[];
};

type CallState =
  | "precall"
  | "connecting"
  | "waiting"
  | "connected"
  | "reconnecting"
  | "lost"
  | "ended"
  | "failed";

function mediaError(error: unknown) {
  const name = (error as DOMException)?.name ?? "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return "Camera or microphone permission was denied. Allow access in your browser settings and try again.";
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return "No camera or microphone was found on this device.";
  if (name === "NotReadableError" || name === "AbortError")
    return "The camera or microphone is being used by another app. Close it and try again.";
  return "The camera or microphone could not be started.";
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("");
}

export function ConsultationRoom({
  appointmentId,
  waitingFor,
  role,
  onExit,
}: {
  appointmentId: string;
  waitingFor: string;
  role: "patient" | "doctor";
  onExit: () => void;
}) {
  const [devices, setDevices] = useState<DeviceLists>({
    audioinput: [],
    videoinput: [],
    audiooutput: [],
  });
  const [selection, setSelection] = useState({
    audioinput: "",
    videoinput: "",
    audiooutput: "",
  });
  const [tracks, setTracks] = useState<LocalTrack[]>([]);
  const [audioOnly, setAudioOnly] = useState(false);
  const [mediaErrorText, setMediaErrorText] = useState("");
  const [micLevel, setMicLevel] = useState(0);
  const [state, setState] = useState<CallState>("precall");
  const [stateNote, setStateNote] = useState("");
  const [remoteName, setRemoteName] = useState("");
  const [remoteMicOff, setRemoteMicOff] = useState(false);
  const [remoteCamOff, setRemoteCamOff] = useState(false);
  const [localMicOff, setLocalMicOff] = useState(false);
  const [localCamOff, setLocalCamOff] = useState(false);
  const [needsAudioTap, setNeedsAudioTap] = useState(false);
  const [weakNetwork, setWeakNetwork] = useState(false);
  const [deviceNote, setDeviceNote] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [busy, setBusy] = useState(false);
  const [callRoom, setCallRoom] = useState<Room | null>(null);
  const roomRef = useRef<Room | null>(null);
  const previewRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const audioSinkRef = useRef<HTMLDivElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const meterCtxRef = useRef<AudioContext | null>(null);
  const meterSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const endedByUs = useRef(false);
  const serverEnded = useRef(false);
  const connectedAt = useRef<number | null>(null);
  const remoteAudioEls = useRef(new Map<string, HTMLMediaElement>());
  const selectionRef = useRef(selection);
  const tracksRef = useRef<LocalTrack[]>([]);
  useEffect(() => {
    selectionRef.current = selection;
    tracksRef.current = tracks;
  }, [selection, tracks]);

  const audioTrack = tracks.find(
    (track): track is LocalAudioTrack => track.kind === Track.Kind.Audio,
  );
  const videoTrack = tracks.find(
    (track): track is LocalVideoTrack => track.kind === Track.Kind.Video,
  );

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const list = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    const grouped: DeviceLists = { audioinput: [], videoinput: [], audiooutput: [] };
    for (const device of list)
      if (device.kind in grouped) grouped[device.kind as keyof DeviceLists].push(device);
    setDevices(grouped);
    const current = selectionRef.current;
    const missing = [current.audioinput, current.videoinput, current.audiooutput].filter(
      (id) => id && !list.some((device) => device.deviceId === id),
    );
    setDeviceNote(
      missing.length ? "A selected device was unplugged. Choose another one." : "",
    );
  }, []);

  const stopPreview = useCallback(() => {
    for (const track of tracks) track.stop();
    setTracks([]);
    meterSourceRef.current?.disconnect();
    meterSourceRef.current = null;
    void meterCtxRef.current?.close().catch(() => {});
    meterCtxRef.current = null;
  }, [tracks]);

  const startPreview = useCallback(
    async (sel = selectionRef.current) => {
      setMediaErrorText("");
      try {
        const created = await createLocalTracks({
          audio: {
            ...(sel.audioinput ? { deviceId: sel.audioinput } : {}),
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: {
            ...(sel.videoinput ? { deviceId: sel.videoinput } : {}),
            resolution: VideoPresets.h540.resolution,
          },
        });
        setTracks((previous) => {
          for (const track of previous) track.stop();
          return created;
        });
      } catch (error) {
        setMediaErrorText(mediaError(error));
      } finally {
        // Also after a failure (e.g. camera busy in another app): with
        // permission granted the pickers must list the other devices so the
        // user can switch to one that works.
        await refreshDevices();
      }
    },
    [refreshDevices],
  );

  // Request media only because this screen is open — never earlier.
  useEffect(() => {
    const timer = setTimeout(() => void startPreview(), 0);
    return () => {
      endedByUs.current = true;
      roomRef.current?.disconnect(true).catch(() => {});
      roomRef.current = null;
      for (const track of tracksRef.current) track.stop();
      void meterCtxRef.current?.close().catch(() => {});
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Attach the preview video + build the mic level meter on the preview track.
  useEffect(() => {
    const element = previewRef.current;
    if (videoTrack && element) videoTrack.attach(element);
    if (audioTrack) {
      const context = new AudioContext();
      const source = context.createMediaStreamSource(
        new MediaStream([audioTrack.mediaStreamTrack]),
      );
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      meterCtxRef.current = context;
      meterSourceRef.current = source;
      const data = new Uint8Array(analyser.fftSize);
      let raf = 0;
      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (const value of data) sum += (value - 128) * (value - 128);
        setMicLevel(Math.min(1, Math.sqrt(sum / data.length) / 24));
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
      return () => {
        cancelAnimationFrame(raf);
        source.disconnect();
        void context.close().catch(() => {});
        if (meterCtxRef.current === context) {
          meterCtxRef.current = null;
          meterSourceRef.current = null;
        }
      };
    }
    return undefined;
  }, [audioTrack, videoTrack]);

  // Attach the local (self-view) camera once connected.
  useEffect(() => {
    if (state !== "connected" && state !== "waiting" && state !== "reconnecting")
      return;
    const published = roomRef.current?.localParticipant.getTrackPublication(
      Track.Source.Camera,
    )?.videoTrack;
    if (published && localVideoRef.current) published.attach(localVideoRef.current);
  }, [state, localCamOff]);

  const attachRemote = useCallback(
    (track: RemoteTrack) => {
      if (track.kind === Track.Kind.Video) {
        if (remoteVideoRef.current) track.attach(remoteVideoRef.current);
        setRemoteCamOff(false);
      } else if (track.kind === Track.Kind.Audio) {
        // Exactly one hidden <audio> per remote audio track; local audio is
        // never attached (no local playback/feedback).
        const element = track.attach();
        element.dataset.trackSid = track.sid ?? "";
        audioSinkRef.current?.appendChild(element);
        remoteAudioEls.current.set(track.sid ?? "", element);
        setRemoteMicOff(false);
      }
    },
    [],
  );

  const detachRemote = useCallback((track: RemoteTrack) => {
    if (track.kind === Track.Kind.Audio) {
      remoteAudioEls.current.get(track.sid ?? "")?.remove();
      remoteAudioEls.current.delete(track.sid ?? "");
    }
    track.detach().forEach((element) => element.remove());
  }, []);

  const join = useCallback(async () => {
    if (!audioTrack && !videoTrack) {
      setMediaErrorText("Set up your camera and microphone first.");
      return;
    }
    setBusy(true);
    setStateNote("");
    serverEnded.current = false;
    const room = new Room({
      adaptiveStream: true,
      dynacast: true,
      disconnectOnPageLeave: true,
      publishDefaults: { simulcast: true, dtx: true, red: true },
      audioCaptureDefaults: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    roomRef.current = room;
    setCallRoom(room);
    // Exposed only in e2e builds (NEXT_PUBLIC_E2E=1) for assertions; the UI never reads it.
    if (process.env.NEXT_PUBLIC_E2E === "1")
      (window as unknown as Record<string, unknown>).__shebamedRoom = room;
    room
      .on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => attachRemote(track))
      .on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => detachRemote(track))
      // Local buttons mirror LiveKit's real state too — e.g. when the camera
      // track ends because another app took the device, LiveKit mutes it and
      // the button must say "Turn camera on" again.
      .on(RoomEvent.TrackMuted, (publication, participant) => {
        const setMic = participant.isLocal ? setLocalMicOff : setRemoteMicOff;
        const setCam = participant.isLocal ? setLocalCamOff : setRemoteCamOff;
        if (publication.source === Track.Source.Microphone) setMic(true);
        if (publication.source === Track.Source.Camera) setCam(true);
      })
      .on(RoomEvent.TrackUnmuted, (publication, participant) => {
        const setMic = participant.isLocal ? setLocalMicOff : setRemoteMicOff;
        const setCam = participant.isLocal ? setLocalCamOff : setRemoteCamOff;
        if (publication.source === Track.Source.Microphone) setMic(false);
        if (publication.source === Track.Source.Camera) setCam(false);
      })
      .on(RoomEvent.ParticipantConnected, (participant: RemoteParticipant) => {
        setRemoteName(participant.name || participant.identity);
        connectedAt.current ??= Date.now();
        setState("connected");
      })
      .on(RoomEvent.ParticipantDisconnected, () => setState("waiting"))
      .on(RoomEvent.LocalTrackPublished, (publication) => {
        if (publication.source === Track.Source.Microphone) setLocalMicOff(false);
        if (publication.source === Track.Source.Camera) setLocalCamOff(false);
      })
      .on(RoomEvent.LocalTrackUnpublished, (publication) => {
        if (publication.source === Track.Source.Microphone) setLocalMicOff(true);
        if (publication.source === Track.Source.Camera) setLocalCamOff(true);
      })
      .on(RoomEvent.AudioPlaybackStatusChanged, () =>
        setNeedsAudioTap(!room.canPlaybackAudio),
      )
      .on(RoomEvent.ConnectionQualityChanged, (_quality, participant: Participant) => {
        if (participant.isLocal)
          setWeakNetwork(_quality === ConnectionQuality.Poor);
      })
      .on(RoomEvent.MediaDevicesChanged, () => void refreshDevices())
      .on(RoomEvent.Reconnecting, () => setState("reconnecting"))
      .on(RoomEvent.SignalReconnecting, () => setState("reconnecting"))
      .on(RoomEvent.Reconnected, () => setState("connected"))
      .on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
        serverEnded.current = reason === DisconnectReason.DUPLICATE_IDENTITY
          || reason === DisconnectReason.ROOM_DELETED;
        if (endedByUs.current) {
          setState("ended");
        } else if (reason === DisconnectReason.DUPLICATE_IDENTITY) {
          setState("failed");
          setStateNote("You joined from another tab or device.");
        } else if (reason === DisconnectReason.ROOM_DELETED) {
          setState("failed");
          setStateNote("The doctor ended the consultation.");
        } else {
          setState("lost");
        }
      });
    setState("connecting");
    try {
      const response = await api("telemedicine/token", "POST", { appointmentId });
      await room.connect(response.url, response.token);
      // Publish the SAME pre-call tracks — never acquire media twice.
      if (audioTrack) await room.localParticipant.publishTrack(audioTrack);
      if (videoTrack && !audioOnly)
        await room.localParticipant.publishTrack(videoTrack);
      else if (videoTrack && audioOnly) setLocalCamOff(true);
      setState(room.remoteParticipants.size ? "connected" : "waiting");
      for (const participant of room.remoteParticipants.values()) {
        setRemoteName(participant.name || participant.identity);
        connectedAt.current ??= Date.now();
      }
      setNeedsAudioTap(!room.canPlaybackAudio);
    } catch (error) {
      room.disconnect().catch(() => {});
      roomRef.current = null;
      setCallRoom(null);
      // A server-side disconnect (e.g. duplicate join, deleted room) already
      // set the terminal state — don't clobber it back to the pre-call screen.
      if (!serverEnded.current) {
        setState("precall");
        setMediaErrorText((error as Error).message);
      }
    } finally {
      setBusy(false);
    }
  }, [appointmentId, audioTrack, videoTrack, audioOnly, attachRemote, detachRemote, refreshDevices]);

  // Call duration from when both participants are present.
  useEffect(() => {
    if (state !== "connected" && state !== "reconnecting") return;
    const timer = setInterval(
      () =>
        setElapsed(
          connectedAt.current
            ? Math.floor((Date.now() - connectedAt.current) / 1000)
            : 0,
        ),
      1000,
    );
    return () => clearInterval(timer);
  }, [state]);

  // Offer rejoin when the tab becomes visible again while disconnected.
  useEffect(() => {
    const onVisible = () => {
      const room = roomRef.current;
      if (
        document.visibilityState === "visible" &&
        room &&
        room.state === ConnectionState.Disconnected &&
        !endedByUs.current
      )
        setState((s) => (s === "failed" || s === "ended" ? s : "lost"));
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  const endCall = useCallback(() => {
    endedByUs.current = true;
    roomRef.current?.disconnect(true).catch(() => {});
    roomRef.current = null;
    setCallRoom(null);
    stopPreview();
    setState("ended");
  }, [stopPreview]);

  const rejoin = useCallback(() => {
    endedByUs.current = false;
    connectedAt.current = null;
    void join();
  }, [join]);

  const changeDevice = useCallback(
    async (kind: keyof DeviceLists, deviceId: string) => {
      const next = { ...selectionRef.current, [kind]: deviceId };
      setSelection(next);
      selectionRef.current = next;
      const room = roomRef.current;
      if (room && room.state === ConnectionState.Connected)
        await room.switchActiveDevice(kind, deviceId).catch(() => {});
      else await startPreview(next);
    },
    [startPreview],
  );

  const toggleMic = useCallback(async () => {
    const room = roomRef.current;
    if (!room) return;
    const enabled = room.localParticipant.isMicrophoneEnabled;
    const ok = await room.localParticipant
      .setMicrophoneEnabled(!enabled)
      .then(() => true, () => false);
    setLocalMicOff(!room.localParticipant.isMicrophoneEnabled);
    setDeviceNote(ok ? "" : "The microphone could not be switched. Try again.");
  }, []);

  const toggleCamera = useCallback(async () => {
    const room = roomRef.current;
    if (!room) return;
    const enabled = room.localParticipant.isCameraEnabled;
    const ok = await room.localParticipant
      .setCameraEnabled(!enabled)
      .then(() => true, () => false);
    setLocalCamOff(!room.localParticipant.isCameraEnabled);
    setDeviceNote(
      ok ? "" : "The camera could not be turned on. It may be in use by another app.",
    );
  }, []);

  const switchCamera = useCallback(async () => {
    const room = roomRef.current;
    const list = devices.videoinput;
    if (!room || list.length < 2) return;
    const currentId = list.findIndex(
      (device) => device.deviceId === selectionRef.current.videoinput,
    );
    const next = list[(currentId + 1) % list.length];
    setSelection((previous) => ({ ...previous, videoinput: next.deviceId }));
    await room.switchActiveDevice("videoinput", next.deviceId).catch(() => {});
  }, [devices.videoinput]);

  const testSpeaker = useCallback(async () => {
    // A short generated tone through the selected output device.
    const sampleRate = 22050;
    const seconds = 0.4;
    const count = Math.floor(sampleRate * seconds);
    const buffer = new ArrayBuffer(44 + count * 2);
    const view = new DataView(buffer);
    const write = (offset: number, text: string) => {
      for (let i = 0; i < text.length; i += 1)
        view.setUint8(offset + i, text.charCodeAt(i));
    };
    write(0, "RIFF");
    view.setUint32(4, 36 + count * 2, true);
    write(8, "WAVEfmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    write(36, "data");
    view.setUint32(40, count * 2, true);
    for (let i = 0; i < count; i += 1)
      view.setInt16(
        44 + i * 2,
        Math.sin((2 * Math.PI * 660 * i) / sampleRate) * 12000,
        true,
      );
    const url = URL.createObjectURL(new Blob([buffer], { type: "audio/wav" }));
    const audio = new Audio(url);
    const sink = selectionRef.current.audiooutput;
    if (sink && "setSinkId" in audio)
      await (audio as HTMLAudioElement & { setSinkId: (id: string) => Promise<void> })
        .setSinkId(sink)
        .catch(() => {});
    audio.onended = () => URL.revokeObjectURL(url);
    await audio.play().catch(() => {});
  }, []);

  const inCall = ["connecting", "waiting", "connected", "reconnecting"].includes(state);
  const mm = String(Math.floor(elapsed / 60)).padStart(2, "0");
  const ss = String(elapsed % 60).padStart(2, "0");
  const sinkSupported =
    typeof HTMLAudioElement !== "undefined" &&
    "setSinkId" in HTMLAudioElement.prototype;

  return (
    <Localize>
      <div className="call-sheet" data-call-state={state}>
        <div className="call-head">
          <h2>Video consultation</h2>
          <span className="muted-line">This call is not recorded.</span>
        </div>

        {needsAudioTap && inCall && (
          <button
            className="call-audio-nudge"
            onClick={() => void roomRef.current?.startAudio()}
          >
            Tap to turn on sound
          </button>
        )}
        {weakNetwork && inCall && (
          <div className="notice">Your network connection is weak.</div>
        )}
        {deviceNote && <div className="notice">{deviceNote}</div>}
        {mediaErrorText && <div role="alert" className="error">{mediaErrorText}</div>}

        {state === "precall" && (
          <div className="precall">
            <div className="precall-preview">
              <video ref={previewRef} playsInline muted autoPlay />
              {!videoTrack && !mediaErrorText && (
                <p className="muted-line">Setting up your camera…</p>
              )}
            </div>
            <div className="precall-checks">
              <label>
                Camera
                <select
                  value={selection.videoinput}
                  onChange={(event) =>
                    void changeDevice("videoinput", event.target.value)
                  }
                >
                  {devices.videoinput.map((device) => (
                    <option key={device.deviceId} value={device.deviceId}>
                      {device.label || "Camera"}
                    </option>
                  ))}
                  {!devices.videoinput.length && <option value="">Default camera</option>}
                </select>
              </label>
              <label>
                Microphone
                <select
                  value={selection.audioinput}
                  onChange={(event) =>
                    void changeDevice("audioinput", event.target.value)
                  }
                >
                  {devices.audioinput.map((device) => (
                    <option key={device.deviceId} value={device.deviceId}>
                      {device.label || "Microphone"}
                    </option>
                  ))}
                  {!devices.audioinput.length && <option value="">Default microphone</option>}
                </select>
              </label>
              {sinkSupported && (
                <label>
                  Speaker
                  <select
                    value={selection.audiooutput}
                    onChange={(event) =>
                      setSelection((previous) => ({
                        ...previous,
                        audiooutput: event.target.value,
                      }))
                    }
                  >
                    {devices.audiooutput.map((device) => (
                      <option key={device.deviceId} value={device.deviceId}>
                        {device.label || "Speaker"}
                      </option>
                    ))}
                    {!devices.audiooutput.length && <option value="">Default speaker</option>}
                  </select>
                </label>
              )}
              <div className="mic-meter" aria-label="Microphone level">
                <span style={{ width: `${Math.round(micLevel * 100)}%` }} />
              </div>
              <div className="precall-actions">
                {sinkSupported && (
                  <button className="button outline" onClick={() => void testSpeaker()}>
                    Test speaker
                  </button>
                )}
                <label className="check-line">
                  <input
                    type="checkbox"
                    checked={audioOnly}
                    onChange={(event) => setAudioOnly(event.target.checked)}
                  />
                  Join with audio only
                </label>
              </div>
              <div className="precall-actions">
                <button
                  className="button primary"
                  disabled={busy || (!audioTrack && !videoTrack)}
                  onClick={() => void join()}
                >
                  Join consultation
                </button>
                <button className="button outline" onClick={onExit}>
                  Back
                </button>
              </div>
            </div>
          </div>
        )}

        {inCall && (
          <div className="call-live">
            <p className="call-status" role="status">
              {state === "connecting" && "Connecting…"}
              {state === "waiting" && `Waiting for the ${waitingFor}…`}
              {state === "connected" && `Connected · ${mm}:${ss}`}
              {state === "reconnecting" && "Reconnecting…"}
              {remoteMicOff && <span className="badge">The other side muted their microphone</span>}
            </p>
            <div className="call-videos">
              <div className="remote-frame">
                <video ref={remoteVideoRef} playsInline autoPlay />
                {(state === "waiting" || remoteCamOff) && (
                  <div className="remote-placeholder">
                    <span>{initials(remoteName || "?")}</span>
                    <small>{remoteCamOff ? "Camera is off" : `Waiting for the ${waitingFor}…`}</small>
                  </div>
                )}
              </div>
              <video ref={localVideoRef} className="local-frame" playsInline muted autoPlay />
              {localCamOff && (
                <div className="local-frame off">Camera off</div>
              )}
            </div>
            <div className="call-controls">
              <button className="button outline" onClick={() => void toggleMic()}>
                {localMicOff ? "Unmute microphone" : "Mute microphone"}
              </button>
              <button className="button outline" onClick={() => void toggleCamera()}>
                {localCamOff ? "Turn camera on" : "Turn camera off"}
              </button>
              {devices.videoinput.length > 1 && (
                <button className="button outline" onClick={() => void switchCamera()}>
                  Switch camera
                </button>
              )}
              <button className="button primary danger" onClick={endCall}>
                End call
              </button>
            </div>
            <div ref={audioSinkRef} hidden />
            <InCallMessaging
              room={callRoom}
              appointmentId={appointmentId}
              role={role}
              connected={state === "connected"}
            />
          </div>
        )}

        {state === "lost" && (
          <div className="call-ended">
            <p>Connection lost.</p>
            <div className="precall-actions">
              <button className="button primary" onClick={rejoin}>Rejoin</button>
              <button className="button outline" onClick={onExit}>Leave</button>
            </div>
          </div>
        )}
        {(state === "ended" || state === "failed") && (
          <div className="call-ended">
            <p>{state === "ended" ? "Call ended." : stateNote}</p>
            <button className="button primary" onClick={onExit}>Back</button>
          </div>
        )}
      </div>
    </Localize>
  );
}
