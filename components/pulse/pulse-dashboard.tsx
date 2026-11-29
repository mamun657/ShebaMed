"use client";

import { useCallback, useState } from "react";
import { HeartPulse, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DemoBadge,
  Tabs,
  useToast,
} from "@/components/ui/demo-kit";
import { LineChart } from "@/components/ui/charts";
import { Localize, translate, useI18n } from "@/lib/i18n";
import { formatDemoDateTime } from "@/lib/demo-ui";
import { demoDate, weekdayShort } from "@/demo/demo-clock";
import { pulseMeasurementFixtures, pulseWeeklyTrend } from "@/demo/pulse-fixtures";
import { DeviceCheck } from "./device-check";
import { MeasurementGuide } from "./measurement-guide";
import { PulseHistory } from "./pulse-history";
import { PulseMeasurement } from "./pulse-measurement";
import { PulseResult } from "./pulse-result";
import { PulseSafety } from "./pulse-safety";

const tabs = [
  { id: "measure", label: "Measure" },
  { id: "history", label: "History" },
  { id: "how", label: "How it works" },
];

type MeasurementStep = "intro" | "device" | "guide" | "measuring" | "result";

export function PulseModule() {
  const { locale } = useI18n();
  const [tab, setTab] = useState("measure");
  const [step, setStep] = useState<MeasurementStep>("intro");
  const [measuredAt, setMeasuredAt] = useState("");
  const { pushToast, toastRegion } = useToast();
  const complete = useCallback((timestamp: string) => {
    setMeasuredAt(timestamp);
    setStep("result");
  }, []);

  function startAgain() {
    setStep("device");
    setTab("measure");
  }

  return (
    <Localize>
      <section className="pulse-module">
      <div className="demo-module-toolbar">
        <DemoBadge kind="demo" />
      </div>
      <div className="notice pulse-wellness-banner">
        <ShieldCheck size={18} />
        Wellness estimate only · no camera, torch, or health sensor is used.
      </div>
      <Tabs
        items={tabs}
        value={tab}
        onChange={(value) => {
          setTab(value);
          if (value !== "measure") setStep("intro");
        }}
        ariaLabel="Pulse monitoring"
      >
        {tab === "history" ? (
          <PulseHistory />
        ) : tab === "how" ? (
          <div className="pulse-how-layout">
            <MeasurementGuide onStart={startAgain} />
            <PulseSafety />
          </div>
        ) : step === "device" ? (
          <DeviceCheck onContinue={() => setStep("guide")} />
        ) : step === "guide" ? (
          <MeasurementGuide onStart={() => setStep("measuring")} />
        ) : step === "measuring" ? (
          <PulseMeasurement
            durationSeconds={30}
            onComplete={complete}
            onCancel={() => setStep("intro")}
          />
        ) : step === "result" ? (
          <div className="pulse-result-layout">
            <PulseResult
              measuredAt={measuredAt}
              onMeasureAgain={startAgain}
              onSavePreview={() =>
                pushToast(translate("Preview only — nothing was saved.", locale))
              }
            />
            <PulseHistory />
          </div>
        ) : (
          <div className="pulse-overview-grid">
            <article className="panel pulse-intro-card">
              <div className="pulse-intro-icon"><HeartPulse size={30} /></div>
              <div>
                <h2>Measure your heart rate</h2>
                <p>
                  PPG estimates pulse from changes in light absorption. This
                  screen is a visual demonstration only.
                </p>
                <ul>
                  <li>Fictional example results</li>
                  <li>Camera and flash are never activated</li>
                  <li>Do not use for diagnosis or treatment decisions</li>
                </ul>
                <Button onClick={() => setStep("device")}>Start measurement</Button>
              </div>
              <div className="pulse-intro-illustration" aria-hidden="true">
                <div className="pulse-phone-camera" />
                <div className="pulse-finger"><span /></div>
              </div>
            </article>
            <article className="panel pulse-last-card">
              <div className="panel-heading">
                <h2>Previous measurement</h2>
                <DemoBadge kind="demo" />
              </div>
              <strong className="medical-value">{pulseMeasurementFixtures[0].bpm} BPM</strong>
              <p>
                Signal quality:{" "}
                <span>
                  {pulseMeasurementFixtures[0].signalQuality
                    .replace(/\s*Quality$/i, "")
                    .trim()}
                </span>{" "}
                quality · synthetic
              </p>
              <small className="medical-value">
                {formatDemoDateTime(pulseMeasurementFixtures[0].measuredAt)}
              </small>
            </article>
            <article className="panel">
              <div className="panel-heading">
                <h2>Weekly trend</h2>
                <DemoBadge kind="demo" />
              </div>
              <LineChart
                data={pulseWeeklyTrend.map((value, index) => ({
                  label: weekdayShort(demoDate(index - 6)),
                  value,
                }))}
                label="Weekly pulse trend, synthetic demo data"
                yDomain={[50, 100]}
                yTicks={[50, 75, 100]}
              />
            </article>
            <PulseSafety />
          </div>
        )}
      </Tabs>
      {toastRegion}
      </section>
    </Localize>
  );
}
