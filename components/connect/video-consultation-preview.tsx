"use client";

import { useEffect, useState } from "react";
import {
  Camera,
  CameraOff,
  Check,
  Mic,
  MicOff,
  PhoneOff,
  Send,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  ConfirmDialog,
  DemoBadge,
} from "@/components/ui/demo-kit";
import type { AppointmentFixture } from "@/demo/appointment-fixtures";
import { doctorFixtures } from "@/demo/doctor-fixtures";
import { demoDate } from "@/demo/demo-clock";
import { ConsultationSummary } from "./consultation-summary";
import { Localize, translate, useI18n } from "@/lib/i18n";
import { formatDemoDateTime } from "@/lib/demo-ui";

interface ChatMessage {
  id: number;
  sender: "doctor" | "patient";
  text: string;
}

export function VideoConsultationPreview({
  appointment,
  role = "patient",
  onEnded,
}: {
  appointment?: AppointmentFixture;
  role?: "patient" | "doctor";
  onEnded?: () => void;
}) {
  const { locale } = useI18n();
  const selectedAppointment =
    appointment ??
    ({
      id: "demo-video-appointment",
      doctorId: doctorFixtures[0].id,
      doctorName: doctorFixtures[0].name,
      specialty: doctorFixtures[0].specialty,
      date: demoDate(3),
      time: "10:00 AM",
      mode: "Video",
      reason: "Routine follow-up (fictional)",
      status: "Confirmed",
      fictional: true,
    } satisfies AppointmentFixture);
  const [cameraOn, setCameraOn] = useState(false);
  const [microphoneOn, setMicrophoneOn] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [ended, setEnded] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([
    { id: 1, sender: "doctor", text: "Hello, how can I help today? (demo)" },
    { id: 2, sender: "patient", text: "I would like a follow-up. (demo)" },
  ]);

  useEffect(() => {
    if (ended) return;
    const interval = window.setInterval(() => setSeconds((value) => value + 1), 1000);
    return () => window.clearInterval(interval);
  }, [ended]);

  function sendMessage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!message.trim()) return;
    setMessages((current) => [
      ...current,
      {
        id: Date.now(),
        sender: role === "doctor" ? "doctor" : "patient",
        text: `${message.trim()} (demo)`,
      },
    ]);
    setMessage("");
  }

  function formatDuration() {
    return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  }

  if (ended) {
    return <ConsultationSummary appointment={{ ...selectedAppointment, status: "Completed" }} />;
  }

  return (
    <Localize>
      <section className="connect-video-preview">
      <div className="connect-video-banner">
        VIDEO CONSULTATION PREVIEW — REAL VIDEO CALL INTEGRATION COMING SOON
      </div>
      <div className="connect-video-layout">
        <div className="connect-video-stage">
          <div className="connect-video-tile connect-doctor-tile">
            <span className="connect-avatar connect-avatar-large" aria-hidden="true">
              {selectedAppointment.doctorName.replace("Dr. ", "").split(" ").slice(0, 2).map((part) => part[0]).join("")}
            </span>
            <strong className={role === "doctor" ? "" : "medical-value"}>
              {role === "doctor" ? "You" : selectedAppointment.doctorName}
            </strong>
            <small>{translate(selectedAppointment.specialty, locale)} · demo profile</small>
            <span className="connect-video-placeholder">Clinician video placeholder</span>
          </div>
          <div className="connect-video-tile connect-patient-tile">
            <span className="connect-avatar" aria-hidden="true" translate="no">PD</span>
            <strong>{role === "doctor" ? "Patient (demo)" : "You · demo patient"}</strong>
            <small>Participant tile placeholder</small>
            <span className="connect-video-placeholder">
              {cameraOn ? "Camera toggle on · no camera access" : "Camera preview is off"}
            </span>
          </div>
          <div className="connect-call-controls">
            <button
              type="button"
              className={cameraOn ? "active" : ""}
              aria-label={cameraOn ? "Turn camera preview off" : "Turn camera preview on"}
              aria-pressed={cameraOn}
              title="Local preview toggle only; no camera access"
              onClick={() => setCameraOn((value) => !value)}
            >
              {cameraOn ? <Camera size={19} /> : <CameraOff size={19} />}
            </button>
            <button
              type="button"
              className={microphoneOn ? "active" : ""}
              aria-label={microphoneOn ? "Turn microphone preview off" : "Turn microphone preview on"}
              aria-pressed={microphoneOn}
              title="Local preview toggle only; no microphone access"
              onClick={() => setMicrophoneOn((value) => !value)}
            >
              {microphoneOn ? <Mic size={19} /> : <MicOff size={19} />}
            </button>
            <span className="connect-call-duration" aria-label={`Call duration ${formatDuration()}`}>
              {formatDuration()}
            </span>
            <button
              type="button"
              className="connect-end-call"
              aria-label="End preview call"
              onClick={() => setConfirmEnd(true)}
            >
              <PhoneOff size={19} />
            </button>
          </div>
        </div>
        <aside className="connect-video-sidebar">
          <div className="connect-quality">
            <span className="badge good">Connection quality · simulated</span>
          </div>
          <div className="connect-video-info">
            <h3>Appointment information</h3>
            <p className="medical-value">{selectedAppointment.doctorName}</p>
            <p className="medical-value">
              {formatDemoDateTime(selectedAppointment.date, selectedAppointment.time)}
            </p>
            <p>{translate(selectedAppointment.mode, locale)} · demo</p>
          </div>
          <div className="connect-video-info">
            <h3>Patient history summary</h3>
            <p>Fictional history preview only.</p>
            <p>Medication list and prior visit summary are synthetic.</p>
          </div>
          <div className="connect-chat">
            <h3>Chat · local preview</h3>
            <div className="connect-chat-messages" aria-live="polite">
              {messages.map((item) => (
                <p
                  className={`connect-chat-message ${
                    item.sender === (role === "doctor" ? "doctor" : "patient")
                      ? "is-mine"
                      : ""
                  }`}
                  key={item.id}
                >
                  <strong>
                    {item.sender === (role === "doctor" ? "doctor" : "patient")
                      ? "You"
                      : role === "doctor"
                        ? "Patient (demo)"
                        : "Doctor"}
                  </strong>
                  <span>{item.text}</span>
                </p>
              ))}
            </div>
            <form onSubmit={sendMessage}>
              <label className="demo-visually-hidden" htmlFor="connect-chat-input">Type a demo message</label>
              <input
                id="connect-chat-input"
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                placeholder="Type a message"
              />
              <Button type="submit" size="small" aria-label="Send local demo message" title="Add a local message">
                <Send size={16} />
              </Button>
            </form>
          </div>
        </aside>
      </div>
      <DemoBadge kind="preview" />
      <ConfirmDialog
        open={confirmEnd}
        title="End preview call?"
        description="This ends the local video consultation preview and shows a fictional summary."
        confirmLabel="End call"
        onConfirm={() => {
          setConfirmEnd(false);
          onEnded?.();
          setEnded(true);
        }}
        onCancel={() => setConfirmEnd(false)}
      />
      <span className="demo-visually-hidden"><Check aria-hidden="true" /> Call simulation only</span>
      </section>
    </Localize>
  );
}
