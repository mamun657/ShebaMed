"use client";

import { useEffect, useRef } from "react";
import Image from "next/image";
import {
  AlertTriangle,
  ArrowUpRight,
  FileText,
  MessageSquareText,
  Mic,
  MicOff,
  Pause,
  PhoneOff,
  Play,
  RotateCcw,
  Send,
  ShieldCheck,
  Square,
  X,
} from "lucide-react";
import { Button } from "./ui/button";
import type { ChatSource } from "./ai-assistant";

export type VoiceSessionPhase =
  | "idle"
  | "consent"
  | "requesting"
  | "listening"
  | "hearing"
  | "transcribing"
  | "review"
  | "thinking"
  | "speaking"
  | "paused"
  | "muted"
  | "unavailable"
  | "error";

export type VoiceMessagePreview = {
  id: number;
  role: "user" | "assistant";
  text: string;
  createdAt: number;
  error?: boolean;
  sources?: ChatSource[];
};

function formatDuration(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function VoiceConversationPanel({
  phase,
  durationSeconds,
  micLevel,
  waveformBins,
  muted,
  paused,
  voiceInputAvailable,
  voiceConsent,
  language,
  progressStage,
  streamingText,
  liveTranscript,
  errorMessage,
  speechNotice,
  transcriptDraft,
  messages,
  canRetryTurn,
  onGrantConsentAndStart,
  onRetryMic,
  onToggleMute,
  onTogglePause,
  onInterrupt,
  onFinishSpeaking,
  onRestart,
  onSwitchToText,
  onEndConversation,
  onRetryTurn,
  onLanguageChange,
  onTranscriptDraftChange,
  onSubmitTranscript,
  onDiscardTranscript,
}: {
  phase: VoiceSessionPhase;
  durationSeconds: number;
  micLevel: number;
  waveformBins: number[];
  muted: boolean;
  paused: boolean;
  voiceInputAvailable: boolean;
  voiceConsent: boolean;
  language: "Auto" | "English" | "Bangla";
  progressStage: "retrieving" | "analyzing" | "validating";
  streamingText: string;
  liveTranscript: string;
  errorMessage: string;
  speechNotice: string;
  transcriptDraft: string;
  messages: VoiceMessagePreview[];
  canRetryTurn: boolean;
  onGrantConsentAndStart: () => void;
  onRetryMic: () => void;
  onToggleMute: () => void;
  onTogglePause: () => void;
  onInterrupt: () => void;
  onFinishSpeaking: () => void;
  onRestart: () => void;
  onSwitchToText: () => void;
  onEndConversation: () => void;
  onRetryTurn: () => void;
  onLanguageChange: (language: "Auto" | "English" | "Bangla") => void;
  onTranscriptDraftChange: (text: string) => void;
  onSubmitTranscript: () => void;
  onDiscardTranscript: () => void;
}) {
  const transcriptScrollRef = useRef<HTMLDivElement>(null);
  const shouldAutoScrollRef = useRef(true);
  const previousScrollTopRef = useRef(0);

  function handleTranscriptScroll() {
    const transcript = transcriptScrollRef.current;
    if (!transcript) return;
    const distanceFromBottom =
      transcript.scrollHeight - transcript.clientHeight - transcript.scrollTop;
    if (distanceFromBottom <= 32) shouldAutoScrollRef.current = true;
    else if (transcript.scrollTop < previousScrollTopRef.current)
      shouldAutoScrollRef.current = false;
    previousScrollTopRef.current = transcript.scrollTop;
  }

  useEffect(() => {
    const transcript = transcriptScrollRef.current;
    if (!transcript || !shouldAutoScrollRef.current) return;
    transcript.scrollTo({
      top: transcript.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, streamingText, liveTranscript]);

  const statusInfo = (() => {
    switch (phase) {
      case "consent":
        return {
          badge: "Voice consent required",
          hint: "Review and approve transcription consent to activate your microphone.",
          tone: "neutral",
        };
      case "requesting":
        return {
          badge: "Starting microphone…",
          hint: "Allow microphone access in your browser prompt to begin.",
          tone: "busy",
        };
      case "hearing":
        return {
          badge: "Hearing you…",
          hint: "Speak naturally. Pause briefly when finished, or tap Send turn.",
          tone: "listening",
        };
      case "listening":
        return {
          badge: "Listening",
          hint: "Microphone is active. Speak naturally whenever you are ready.",
          tone: "listening",
        };
      case "transcribing":
        return {
          badge: "Transcribing speech…",
          hint: "Converting your voice securely into text.",
          tone: "busy",
        };
      case "review":
        return {
          badge: "Review your transcription",
          hint: "Edit the recognized text before sending it to the assistant.",
          tone: "neutral",
        };
      case "thinking":
        return {
          badge:
            progressStage === "retrieving"
              ? "Checking records…"
              : progressStage === "validating"
                ? "Validating citations…"
                : "Analyzing…",
          hint: "Preparing your response using authorized records.",
          tone: "busy",
        };
      case "speaking":
        return {
          badge: "AI Speaking",
          hint: "Microphone audio is ignored while the assistant speaks to prevent audio feedback.",
          tone: "speaking",
        };
      case "paused":
        return {
          badge: "Paused",
          hint: "Voice conversation is paused. Resume whenever you are ready.",
          tone: "neutral",
        };
      case "muted":
        return {
          badge: "Microphone muted",
          hint: "Your microphone is muted. Unmute to speak.",
          tone: "muted",
        };
      case "unavailable":
        return {
          badge: "Voice input gated",
          hint: "Server transcription is disabled pending privacy review. Text chat remains active.",
          tone: "muted",
        };
      case "error":
        return {
          badge: "Attention needed",
          hint: errorMessage || "A voice error occurred. You can retry or switch to text.",
          tone: "error",
        };
      default:
        return {
          badge: "Ready",
          hint: "Voice conversation ready.",
          tone: "neutral",
        };
    }
  })();

  return (
    <section
      className={`ai-voice-stage${phase === "consent" ? " is-consent" : ""}${phase === "review" ? " is-review" : ""}`}
      aria-label="Real-time voice medical conversation"
      role="region"
    >
      <header className="ai-voice-stage-top">
        <div className="ai-voice-status-group">
          <span
            className={`ai-voice-status-pill tone-${statusInfo.tone}`}
            role="status"
            aria-live="polite"
          >
            <span className="ai-voice-dot" aria-hidden="true" />
            {statusInfo.badge}
          </span>
          <span
            className="ai-voice-duration"
            aria-label={`Conversation duration ${formatDuration(durationSeconds)}`}
          >
            {formatDuration(durationSeconds)}
          </span>
        </div>

        <div className="ai-voice-top-actions">
          <label className="ai-voice-lang-select">
            <span className="sr-only">Conversation language</span>
            <select
              value={language}
              aria-label="Voice conversation language"
              onChange={(event) =>
                onLanguageChange(
                  event.target.value as "Auto" | "English" | "Bangla",
                )
              }
            >
              <option value="Auto">Auto (EN / BN)</option>
              <option value="English">English</option>
              <option value="Bangla">বাংলা</option>
            </select>
          </label>
          <Button
            type="button"
            variant="outline"
            size="small"
            onClick={onSwitchToText}
          >
            <MessageSquareText size={15} /> Switch to text chat
          </Button>
        </div>
      </header>

      <div className="ai-voice-orb-area">
        <div
          className={`ai-voice-orb state-${phase}`}
          style={{
            transform: `scale(${
              phase === "hearing"
                ? 1 + Math.min(0.14, micLevel * 0.16)
                : phase === "speaking"
                  ? 1.04
                  : 1
            })`,
          }}
        >
          <div className="ai-voice-orb-ring" />
          <div className="ai-voice-orb-core">
            <Image
              className="ai-voice-mascot"
              src="/images/shebamed-assistant.svg"
              alt="ShebaMed voice assistant mascot"
              width={400}
              height={434}
              unoptimized
            />
          </div>
        </div>

        <div
          className={`ai-waveform state-${phase}`}
          role="img"
          aria-label={
            phase === "speaking"
              ? "Animated AI voice waveform"
              : phase === "hearing"
                ? "Active microphone voice waveform"
                : "Voice status indicator"
          }
        >
          {waveformBins.map((bin, idx) => {
            const heightPct =
              phase === "hearing" || phase === "listening"
                ? Math.max(14, Math.round(bin * 100))
                : phase === "speaking"
                  ? Math.max(
                      20,
                      Math.round((0.35 + 0.55 * Math.abs(Math.sin(idx * 0.7))) * 100),
                    )
                  : phase === "thinking" || phase === "transcribing"
                    ? 30
                    : 14;
            return (
              <span
                key={idx}
                className="ai-waveform-bar"
                style={{ height: `${heightPct}%` }}
              />
            );
          })}
        </div>

        <p className="ai-voice-hint">{statusInfo.hint}</p>
      </div>

      <div className="ai-voice-conversation">
        {phase === "consent" && voiceInputAvailable && !voiceConsent && (
          <div className="ai-voice-consent-card">
            <div className="ai-voice-consent-copy">
              <ShieldCheck size={18} />
              <div>
                <strong>Microphone & transcription consent</strong>
                <p>
                  Spoken turns detected by your microphone are sent securely to
                  Groq for speech-to-text transcription. ShebaMed does not store raw
                  audio recordings, and you can mute or end the session anytime.
                </p>
              </div>
            </div>
            <Button type="button" onClick={onGrantConsentAndStart}>
              <Mic size={16} /> Agree &amp; start voice conversation
            </Button>
          </div>
        )}

        {!voiceInputAvailable && (
          <div className="notice ai-voice-privacy-notice">
            Voice transcription is disabled on this server until an operator
            completes the privacy review (`GROQ_STT_ENABLED=true`). You can still
            listen to responses or switch to text chat to type.
          </div>
        )}

        {phase === "review" && (
          <div className="ai-voice-transcript-review">
            <label htmlFor="voice-transcript-draft">
              Recognized text — review and edit before sending
            </label>
            <textarea
              id="voice-transcript-draft"
              value={transcriptDraft}
              onChange={(event) => onTranscriptDraftChange(event.target.value)}
              rows={3}
              aria-label="Review and edit recognized speech"
            />
            <div className="ai-voice-error-actions">
              <Button type="button" onClick={onSubmitTranscript}>
                <Send size={14} /> Send to assistant
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={onDiscardTranscript}
              >
                <X size={14} /> Discard
              </Button>
            </div>
          </div>
        )}

        {errorMessage && (
          <div className="ai-voice-error-banner" role="alert">
            <AlertTriangle size={16} />
            <span>{errorMessage}</span>
            <div className="ai-voice-error-actions">
              {canRetryTurn && (
                <Button
                  type="button"
                  variant="outline"
                  size="small"
                  onClick={onRetryTurn}
                >
                  <RotateCcw size={14} /> Retry
                </Button>
              )}
              {voiceInputAvailable && voiceConsent && (
                <Button
                  type="button"
                  variant="outline"
                  size="small"
                  onClick={onRetryMic}
                >
                  <Mic size={14} /> Restart mic
                </Button>
              )}
            </div>
          </div>
        )}

        {speechNotice && (
          <p className="ai-inline-status" role="status">
            {speechNotice}
          </p>
        )}

        <div
          className="ai-voice-transcript"
          ref={transcriptScrollRef}
          onScroll={handleTranscriptScroll}
          role="log"
          aria-live="polite"
          aria-label="Live voice conversation transcript"
        >
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`ai-voice-turn ${msg.role}${msg.error ? " is-error" : ""}`}
            >
              <span className="ai-voice-turn-label">
                {msg.role === "user" ? "You" : "ShebaMed Assistant"}
              </span>
              <p
                className={msg.role === "user" ? "medical-content" : "assistant-answer"}
                translate="no"
              >
                {msg.text}
              </p>
              {!!msg.sources?.length && (
                <div className="ai-voice-sources">
                  {msg.sources.map((src, idx) => (
                    <a
                      key={`${src.documentId}:${src.page}:${idx}`}
                      href={src.recordUrl ?? src.url}
                      className="ai-voice-source-chip"
                    >
                      <FileText size={13} />
                      <span translate="no">
                        {src.filename}
                        {src.page ? ` · p.${src.page}` : ""}
                      </span>
                      <ArrowUpRight size={13} />
                    </a>
                  ))}
                </div>
              )}
            </div>
          ))}
          {liveTranscript && (
            <div className="ai-voice-turn user is-live">
              <span className="ai-voice-turn-label">You</span>
              <p className="medical-content" translate="no">
                {liveTranscript}
              </p>
            </div>
          )}
          {streamingText && (
            <div className="ai-voice-turn assistant is-live">
              <span className="ai-voice-turn-label">ShebaMed Assistant</span>
              <p className="assistant-answer" translate="no">
                {streamingText}
              </p>
            </div>
          )}
        </div>
      </div>

      <footer className="ai-voice-dock" role="toolbar" aria-label="Voice conversation controls">
        {voiceInputAvailable && voiceConsent && (
          <Button
            type="button"
            variant="outline"
            onClick={onToggleMute}
            aria-pressed={muted}
            aria-label={muted ? "Unmute microphone" : "Mute microphone"}
          >
            {muted ? <MicOff size={17} /> : <Mic size={17} />}
            <span>{muted ? "Unmute" : "Mute"}</span>
          </Button>
        )}

        <Button
          type="button"
          variant="outline"
          onClick={onTogglePause}
          aria-pressed={paused}
          aria-label={paused ? "Resume conversation" : "Pause conversation"}
        >
          {paused ? <Play size={17} /> : <Pause size={17} />}
          <span>{paused ? "Resume" : "Pause"}</span>
        </Button>

        {phase === "hearing" && (
          <Button
            type="button"
            variant="outline"
            onClick={onFinishSpeaking}
            aria-label="Send spoken turn now"
          >
            <Square size={15} />
            <span>Send turn</span>
          </Button>
        )}

        {(phase === "thinking" || phase === "transcribing") && (
          <Button
            type="button"
            variant="outline"
            onClick={onInterrupt}
            aria-label="Interrupt AI and speak"
          >
            <Square size={15} />
            <span>Interrupt</span>
          </Button>
        )}

        <Button
          type="button"
          variant="outline"
          onClick={onRestart}
          aria-label="Restart voice conversation"
        >
          <RotateCcw size={16} />
          <span>Restart</span>
        </Button>

        <Button
          type="button"
          className="ai-voice-end-btn"
          onClick={onEndConversation}
          aria-label="End voice conversation"
        >
          <PhoneOff size={17} />
          <span>End conversation</span>
        </Button>
      </footer>
    </section>
  );
}
