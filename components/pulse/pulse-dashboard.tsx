"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, HeartPulse, ShieldCheck } from "lucide-react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { LineChart } from "@/components/ui/charts";
import { api } from "@/lib/client-api";
import { Localize } from "@/lib/i18n";
import {
  pulseHistoryResponseSchema,
  type PulseHistoryRecord,
} from "@/lib/pulse-schemas";
import type { PulseCaptureResult } from "./use-camera-ppg";
import { PulseHistory } from "./pulse-history";
import { PulseMeasurement } from "./pulse-measurement";
import { PulseResult } from "./pulse-result";
import { PulseSafety } from "./pulse-safety";

type PulseTab = "measure" | "history" | "how";
type PulseStep = "overview" | "capture" | "result";

const savedResponseSchema = z.object({
  id: z.string().min(1),
  duplicate: z.boolean(),
}).strict();

function createSubmissionKey() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "The request could not be completed.";
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export function PulseModule() {
  const [tab, setTab] = useState<PulseTab>("measure");
  const [step, setStep] = useState<PulseStep>("overview");
  const [measurements, setMeasurements] = useState<PulseHistoryRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState("");
  const [captureResult, setCaptureResult] = useState<PulseCaptureResult | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const [saveError, setSaveError] = useState("");
  const [savedId, setSavedId] = useState("");
  const submissionKeyRef = useRef("");

  const loadHistory = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await api("pulse/measurements?days=90", "GET", undefined, signal);
      const parsed = pulseHistoryResponseSchema.parse(response);
      if (!signal?.aborted) {
        setMeasurements(parsed.measurements);
        setHistoryError("");
      }
    } catch (error) {
      if (!signal?.aborted) setHistoryError(errorMessage(error));
    } finally {
      if (!signal?.aborted) setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => loadHistory(controller.signal));
    return () => controller.abort();
  }, [loadHistory]);

  const completeMeasurement = useCallback((result: PulseCaptureResult) => {
    setCaptureResult(result);
    setSaveState("idle");
    setSaveError("");
    setSavedId("");
    submissionKeyRef.current = createSubmissionKey();
    setStep("result");
  }, []);

  async function saveMeasurement() {
    if (!captureResult || saveState !== "idle") return;
    setSaveState("saving");
    setSaveError("");
    try {
      const response = await api("pulse/measurements", "POST", {
        ...captureResult,
        submissionKey: submissionKeyRef.current,
      });
      const saved = savedResponseSchema.parse(response);
      setSavedId(saved.id);
      setSaveState("saved");
      setHistoryLoading(true);
      await loadHistory();
    } catch (error) {
      setSaveState("idle");
      setSaveError(errorMessage(error));
    }
  }

  function startMeasurement() {
    setTab("measure");
    setStep("capture");
    setCaptureResult(null);
    setSaveError("");
  }

  const previous = measurements[0];
  const chartData = [...measurements]
    .sort((a, b) => Date.parse(a.measuredAt) - Date.parse(b.measuredAt))
    .slice(-7)
    .map((measurement) => ({
      label: new Intl.DateTimeFormat("en", {
        month: "short",
        day: "numeric",
      }).format(new Date(measurement.measuredAt)),
      value: measurement.bpm,
    }));

  return (
    <Localize>
    <section className="pulse-module">
      <header className="med-module-heading pulse-page-heading">
        <div>
          <h2><HeartPulse size={27} /> Pulse monitoring</h2>
          <p>Smartphone-camera PPG estimates pulse from real-time changes in fingertip light absorption.</p>
        </div>
      </header>

      <div className="pulse-privacy-banner">
        <ShieldCheck size={19} />
        <span><strong>Private by design:</strong> camera frames are processed in your browser and are never uploaded or stored.</span>
      </div>

      <div className="pulse-tabs" role="tablist" aria-label="Pulse monitoring">
        {([
          ["measure", "Measure"],
          ["history", "History"],
          ["how", "How it works"],
        ] as const).map(([id, label]) => (
          <button
            type="button"
            role="tab"
            id={`pulse-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`pulse-panel-${id}`}
            className={tab === id ? "active" : ""}
            key={id}
            onClick={() => {
              setTab(id);
              if (id !== "measure") setStep("overview");
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "history" ? (
        <div id="pulse-panel-history" role="tabpanel" aria-labelledby="pulse-tab-history">
          <PulseHistory
            measurements={measurements}
            loading={historyLoading}
            error={historyError}
          />
        </div>
      ) : tab === "how" ? (
        <div id="pulse-panel-how" role="tabpanel" aria-labelledby="pulse-tab-how" className="pulse-how-layout">
          <article className="panel pulse-how-card">
            <h2>How camera PPG works</h2>
            <ol>
              <li>Your phone flashlight illuminates the fingertip while its rear camera captures frames.</li>
              <li>The browser samples color changes in a small central region and tracks real frame timestamps.</li>
              <li>Baseline drift is removed, a 0.5–3 Hz band is retained, and plausible pulse peaks are compared across multiple intervals.</li>
              <li>Measurements without stable signal quality are rejected instead of shown as a pulse value.</li>
            </ol>
            <p>Flashlight access varies by camera, operating system, and browser. Desktop webcams are not suitable for this finger-and-torch method.</p>
            <Button onClick={startMeasurement}><Camera size={17} /> Start camera measurement</Button>
          </article>
          <PulseSafety />
        </div>
      ) : step === "capture" ? (
        <div id="pulse-panel-measure" role="tabpanel" aria-labelledby="pulse-tab-measure">
          <PulseMeasurement
            onComplete={completeMeasurement}
            onCancel={() => setStep("overview")}
          />
        </div>
      ) : step === "result" && captureResult ? (
        <div id="pulse-panel-measure" role="tabpanel" aria-labelledby="pulse-tab-measure" className="pulse-result-layout">
          <PulseResult
            result={captureResult}
            saveState={saveState}
            saveError={saveError}
            savedId={savedId}
            onSave={() => void saveMeasurement()}
            onMeasureAgain={startMeasurement}
          />
          <PulseHistory
            measurements={measurements.slice(0, 3)}
            loading={historyLoading}
            error={historyError}
          />
        </div>
      ) : (
        <div id="pulse-panel-measure" role="tabpanel" aria-labelledby="pulse-tab-measure" className="pulse-overview-grid">
          <article className="panel pulse-intro-card">
            <div className="pulse-intro-icon"><HeartPulse size={29} /></div>
            <div>
              <h2>Real-time camera pulse measurement</h2>
              <p>Place a fingertip gently over a compatible smartphone&apos;s rear camera and flashlight. The signal is analyzed on this device.</p>
              <ul>
                <li>Camera access is requested only after you start.</li>
                <li>Good signal and enough pulse intervals are required.</li>
                <li>Desktop webcams and some phones are unsupported.</li>
              </ul>
              <Button onClick={startMeasurement}><Camera size={17} /> Start measurement</Button>
            </div>
          </article>

          <article className="panel pulse-last-card">
            <div className="panel-heading"><h2>Previous saved measurement</h2></div>
            {historyLoading ? <p>Loading saved history…</p> : previous ? (
              <>
                <strong className="medical-value">{previous.bpm} BPM</strong>
                <p>Good signal quality · {previous.durationSeconds} seconds</p>
                <small>{formatDate(previous.measuredAt)}</small>
              </>
            ) : (
              <div className="pulse-overview-empty">
                <HeartPulse size={22} />
                <span>No saved measurements yet. Results are not stored unless you choose Save.</span>
              </div>
            )}
            {historyError ? <p className="pulse-inline-error" role="alert">{historyError}</p> : null}
          </article>

          <article className="panel">
            <div className="panel-heading"><h2>Your saved pulse trend</h2></div>
            {chartData.length >= 2 ? (
              <LineChart
                data={chartData}
                label="Saved camera pulse measurements"
                yDomain={[40, 180]}
                yTicks={[40, 80, 120, 160]}
              />
            ) : (
              <p className="pulse-trend-empty">Your saved measurements will appear here. No sample values are shown.</p>
            )}
          </article>

          <PulseSafety />
        </div>
      )}
    </section>
    </Localize>
  );
}
