// ---------- demo-harness-only media shim (NOT app code) ----------
// Injected via context.addInitScript. Replaces getUserMedia so the demo can
// show labelled simulated camera frames, script the patient's synthetic
// voice, and force the doctor side onto the REAL laptop microphone. It is
// clearly marked here as demo-harness code: the app itself is unmodified.
export function mediaShim({ label, role, wavs }) {
  const gUM = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  const actx = new AudioContext();
  const buffers = {};
  // ONE persistent synthetic-voice source; every getUserMedia call gets a
  // CLONE of its track. LiveKit may stop the published track (mute, device
  // change, reconnect) — stopping a clone never ends the source, and every
  // live clone carries whatever __demoSpeak plays.
  const dest = actx.createMediaStreamDestination();
  const ensureDest = () => dest;
  const freshDest = () => ({ stream: new MediaStream([dest.stream.getAudioTracks()[0].clone()]) });
  async function decodeAll() {
    await actx.resume();
    for (const [id, b64] of Object.entries(wavs)) {
      if (buffers[id]) continue;
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      buffers[id] = await actx.decodeAudioData(bytes.buffer);
    }
  }
  window.__demoSpeak = async (id) => {
    await decodeAll();
    const source = actx.createBufferSource();
    source.buffer = buffers[id];
    source.connect(ensureDest());
    const ended = new Promise((r) => (source.onended = r));
    source.start();
    await ended;
  };
  function cameraTrack() {
    const canvas = document.createElement("canvas");
    canvas.width = 960;
    canvas.height = 540;
    const g = canvas.getContext("2d");
    // A timer, not requestAnimationFrame: rAF pauses when the window is
    // occluded, which starves captureStream of frames.
    const timer = setInterval(() => draw(), 50);
    function draw() {
      const now = new Date();
      const t = performance.now() / 1000;
      g.fillStyle = "#fff7ed";
      g.fillRect(0, 0, 960, 540);
      g.fillStyle = "#f97316";
      g.fillRect(0, 0, 960, 64);
      g.fillStyle = "#ffffff";
      g.font = "bold 28px 'Segoe UI'";
      g.fillText(`${label} · SIMULATED CAMERA`, 24, 42);
      g.fillStyle = "#0f172a";
      g.font = "26px 'Segoe UI'";
      const clock =
        now.toLocaleTimeString("en-GB") +
        "." +
        String(now.getMilliseconds()).padStart(3, "0");
      g.fillText(clock, 24, 130);
      g.fillStyle = "#f97316";
      g.beginPath();
      g.arc(60 + ((t % 8) / 8) * 840, 460, 24, 0, 7);
      g.fill();
    }
    draw();
    const stream = canvas.captureStream(20);
    const track = stream.getVideoTracks()[0];
    const stop = track.stop.bind(track);
    track.stop = () => {
      clearInterval(timer);
      stop();
    };
    return track;
  }
  // Resolve the REAL microphone (never the virtual iVCam device).
  // Resolved at each request: device labels may be empty at document start.
  async function findRealMic() {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const mic = devices.find(
      (d) => d.kind === "audioinput" && d.deviceId !== "default" && d.deviceId !== "communications" && /Microphone Array|Realtek/i.test(d.label),
    );
    if (!mic) throw new DOMException("Real Realtek microphone not found", "NotFoundError");
    window.__demoMicId = mic.deviceId;
    window.__demoMicLabel = mic.label;
    return mic.deviceId;
  }
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    const wantsVideo = !!constraints?.video;
    const wantsAudio = !!constraints?.audio;
    if (!wantsVideo && !wantsAudio) return gUM(constraints);
    await actx.resume().catch(() => {});
    const tracks = [];
    if (wantsVideo) tracks.push(cameraTrack());
    if (wantsAudio) {
      if (role === "doctor") {
        const micId = await findRealMic();
        const audio =
          typeof constraints.audio === "object"
            ? { ...constraints.audio, deviceId: { exact: micId } }
            : { deviceId: { exact: micId } };
        const real = await gUM({ video: false, audio });
        tracks.push(...real.getAudioTracks());
      } else {
        tracks.push(...freshDest().stream.getAudioTracks());
      }
    }
    return new MediaStream(tracks);
  };
  // Level probe on the remote <audio> element (dBFS).
  window.__demoLevel = async (ms) => {
    const el = document.querySelector(".call-live audio");
    if (!el?.srcObject) return { peakDb: -Infinity, medianDb: -Infinity, error: "no audio element" };
    const ctx2 = new AudioContext();
    const source = ctx2.createMediaStreamSource(el.srcObject);
    const analyser = ctx2.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    const peaks = [];
    const rms = [];
    const end = Date.now() + ms;
    while (Date.now() < end) {
      await new Promise((r) => setTimeout(r, 60));
      analyser.getFloatTimeDomainData(buf);
      let peak = 0;
      let sum = 0;
      for (const v of buf) {
        peak = Math.max(peak, Math.abs(v));
        sum += v * v;
      }
      peaks.push(20 * Math.log10(peak || 1e-9));
      rms.push(10 * Math.log10(sum / buf.length || 1e-18));
    }
    await ctx2.close();
    peaks.sort((a, b) => a - b);
    rms.sort((a, b) => a - b);
    return {
      peakDb: peaks[peaks.length - 1],
      medianDb: rms[Math.floor(rms.length / 2)],
    };
  };
  // Records the remote audio stream for later mixing.
  // Records through a WebAudio mixer that FOLLOWS the remote <audio>
  // element: after a mute/unmute or a LiveKit reconnect the element's
  // stream is replaced, and a MediaRecorder bound to the old stream would
  // go silent. One continuous recording, re-attached whenever it changes.
  window.__demoStartRemoteRecording = () => {
    const el = document.querySelector(".call-live audio");
    if (!el?.srcObject) return false;
    const rctx = new AudioContext();
    const mix = rctx.createMediaStreamDestination();
    let current = null;
    let source = null;
    const follow = () => {
      const stream = document.querySelector(".call-live audio")?.srcObject ?? null;
      const track = stream?.getAudioTracks().find((t) => t.readyState === "live");
      if (!track || track === current) return;
      source?.disconnect();
      source = rctx.createMediaStreamSource(new MediaStream([track]));
      source.connect(mix);
      current = track;
      window.__demoRecAttachments = (window.__demoRecAttachments ?? 0) + 1;
    };
    follow();
    const timer = setInterval(follow, 200);
    const recorder = new MediaRecorder(mix.stream, {
      mimeType: "audio/webm;codecs=opus",
    });
    const chunks = [];
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    window.__demoRec = { recorder, chunks, start: Date.now(), timer, rctx };
    recorder.start(250);
    return true;
  };
  window.__demoStopRemoteRecording = () =>
    new Promise((resolve) => {
      const rec = window.__demoRec;
      if (!rec) return resolve(null);
      clearInterval(rec.timer);
      let done = false;
      const finish = async () => {
        if (done) return;
        done = true;
        void rec.rctx.close().catch(() => {});
        const blob = new Blob(rec.chunks, { type: "audio/webm" });
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let binary = "";
        for (const b of bytes) binary += String.fromCharCode(b);
        resolve({ start: rec.start, base64: btoa(binary), attachments: window.__demoRecAttachments ?? 0 });
      };
      rec.recorder.onstop = finish;
      // Backstop: never let a stalled MediaRecorder hang the run.
      setTimeout(finish, 8000);
      try {
        rec.recorder.stop();
      } catch {
        finish();
      }
    });
}
