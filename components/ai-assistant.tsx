"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  AudioLines,
  Copy,
  FileText,
  Loader2,
  Mic,
  Pause,
  Play,
  RotateCcw,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import { Button } from "./ui/button";
import { api, apiStream, ApiError } from "@/lib/client-api";
import { originalFileUrl } from "@/lib/original-file";
import { formatReportDate, formatUploadTime } from "@/lib/record-dates";
import { Localize, translate, useI18n } from "@/lib/i18n";
import {
  boundConversationHistory,
  resolveAnswerLanguage,
  type ConversationTurn,
} from "@/lib/ai-conversation";
import {
  isSubstantiveVoiceTranscript,
  pickSpeechVoice,
  prepareSpeechSegments,
  VadTurnDetector,
  VOICE_AUDIO_SETTLE_MS,
  type SpeechPlaybackState,
} from "@/lib/voice-audio";
import {
  VoiceConversationPanel,
  type VoiceSessionPhase,
} from "./voice-conversation-panel";

export type ChatSource = {
  documentId: string;
  page: number | null;
  quote: string;
  filename: string;
  reportDate: string | null;
  category: string;
  verification: string;
  documentSource?: string;
  organizationName?: string;
  uploadedAt?: string | null;
  recordUrl?: string;
  url: string;
};

export type ChatAnswer = {
  answer: string;
  sources: ChatSource[];
  intent: string;
  pendingDocuments: number;
  usedModel: boolean;
  interviewStage?: string;
  emergency?: boolean;
};

type AnswerLanguage = "Auto" | "English" | "Bangla";
type ProgressStage = "retrieving" | "analyzing" | "validating";
type VoiceState = "idle" | "requesting" | "recording" | "transcribing" | "failed";
type ChatMessage = {
  id: number;
  role: "user" | "assistant";
  text: string;
  createdAt: number;
  sources?: ChatSource[];
  intent?: string;
  pendingDocuments?: number;
  error?: boolean;
  language?: "English" | "Bangla";
};
type FailedRequest = {
  question: string;
  history: ConversationTurn[];
  cancelled?: boolean;
};
type VoiceSettings = {
  enabled: boolean;
  autoPlay: boolean;
  voiceURI: string;
  rate: number;
};

const defaultVoiceSettings: VoiceSettings = {
  enabled: false,
  autoPlay: false,
  voiceURI: "",
  rate: 1,
};
const exampleQuestions = [
  "Have I done an HbA1c test before?",
  "Which medical tests did I perform in 2026?",
  "What was my previous CBC result?",
  "Show me the original report.",
];
const WAVEFORM_BARS = 20;
const emptyWaveform = Array.from({ length: WAVEFORM_BARS }, () => 0.14);
const label = (value: string) => value.toLowerCase().replaceAll("_", " ");
const date = (value?: string | null) =>
  formatReportDate(value) ?? "Report date not available";
const messageTime = (value: number) =>
  new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(value);

function messageHistory(messages: ChatMessage[]): ConversationTurn[] {
  return boundConversationHistory(
    messages
      .filter((message) => !message.error)
      .map(({ role, text }) => ({ role, text })),
  );
}

function speechSupportSnapshot() {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

function subscribeToSpeechSupport(onChange: () => void) {
  if (!speechSupportSnapshot()) return () => {};
  window.speechSynthesis.addEventListener("voiceschanged", onChange);
  return () =>
    window.speechSynthesis.removeEventListener("voiceschanged", onChange);
}

export function AiAssistant({
  suffix,
  target,
  disabled,
  aiPermissionMissing,
  role,
  onSessionExpired,
}: {
  suffix: string;
  target?: string;
  disabled: boolean;
  aiPermissionMissing: boolean;
  role?: string;
  onSessionExpired: () => void;
}) {
  const { locale } = useI18n();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState("");
  const [language, setLanguage] = useState<AnswerLanguage>("Auto");
  const [voiceSettings, setVoiceSettings] = useState(defaultVoiceSettings);
  const [preferencesKeyLoaded, setPreferencesKeyLoaded] = useState("");
  const [busy, setBusy] = useState(false);
  const [progressStage, setProgressStage] =
    useState<ProgressStage>("retrieving");
  const [failedRequest, setFailedRequest] = useState<FailedRequest | null>(
    null,
  );
  const [copyStatus, setCopyStatus] = useState("");
  const [voiceError, setVoiceError] = useState("");
  const [voiceAvailable, setVoiceAvailable] = useState(false);
  const [ttsAvailable, setTtsAvailable] = useState(false);
  const [voiceStatusScope, setVoiceStatusScope] = useState("");
  const [voiceConsent, setVoiceConsent] = useState(false);
  const [voiceState, setVoiceState] = useState<VoiceState>("idle");
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordedAudio, setRecordedAudio] = useState<Blob | null>(null);
  const [speechState, setSpeechState] = useState<SpeechPlaybackState>("idle");
  const [speechNotice, setSpeechNotice] = useState("");
  const [availableVoices, setAvailableVoices] = useState<
    SpeechSynthesisVoice[]
  >([]);
  const [clearConfirmation, setClearConfirmation] = useState(false);

  // Real-time Voice Conversation Mode state
  const [voiceModeOpen, setVoiceModeOpen] = useState(false);
  const [voicePhase, setVoicePhase] = useState<VoiceSessionPhase>("idle");
  const [voiceDuration, setVoiceDuration] = useState(0);
  const [micMuted, setMicMuted] = useState(false);
  const [voicePaused, setVoicePaused] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [waveformBins, setWaveformBins] = useState<number[]>(emptyWaveform);
  const [streamingText, setStreamingText] = useState("");
  const [liveTranscript, setLiveTranscript] = useState("");
  const [voiceSessionError, setVoiceSessionError] = useState("");
  const [lastFailedVoiceClip, setLastFailedVoiceClip] = useState<Blob | null>(
    null,
  );

  const scrollRef = useRef<HTMLDivElement>(null);
  const questionRef = useRef<HTMLTextAreaElement>(null);
  const nextId = useRef(1);
  const busyRef = useRef(false);
  const messagesRef = useRef<ChatMessage[]>([]);
  const languageRef = useRef<AnswerLanguage>(language);
  const voiceModeOpenRef = useRef(false);
  const voicePausedRef = useRef(false);
  const micMutedRef = useRef(false);
  const voiceInputAvailableRef = useRef(false);
  const turnSeqRef = useRef(0);

  const activeRequestRef = useRef<AbortController | null>(null);
  const voiceRequestRef = useRef<AbortController | null>(null);
  const voiceTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const voiceSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recordingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recordingStartedAtRef = useRef(0);
  const recordingRequestRef = useRef<object | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const discardRecordingRef = useRef(false);
  const voiceConsentRef = useRef(false);

  // Continuous Voice Mode Web Audio + VAD refs
  const voiceStreamRef = useRef<MediaStream | null>(null);
  const voiceAudioCtxRef = useRef<AudioContext | null>(null);
  const voiceAnalyserRef = useRef<AnalyserNode | null>(null);
  const voiceProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const voiceSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const vadRef = useRef<VadTurnDetector | null>(null);
  const durationTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const speechQueueRef = useRef<
    { text: string; language: "English" | "Bangla" }[]
  >([]);
  const speechActiveRef = useRef(false);
  const speechPausedRef = useRef(false);
  const speechGenRef = useRef(0);
  const voiceOutputActiveRef = useRef(false);
  const voiceOutputEpochRef = useRef(0);
  const availableVoicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const voiceSettingsRef = useRef<VoiceSettings>(defaultVoiceSettings);
  const externalAudioRef = useRef<HTMLAudioElement | null>(null);
  const externalAudioUrlRef = useRef<string | null>(null);
  const ttsAvailableRef = useRef(false);

  const scopeKey = `${role ?? ""}:${target ?? "self"}:${suffix}`;
  const scopeKeyRef = useRef(scopeKey);
  const mountedRef = useRef(true);
  const sessionExpiredRef = useRef(onSessionExpired);
  const settingsKey = `shebamed-ai-preferences:${role ?? "user"}:${target ?? "self"}`;
  const speechSupported = useSyncExternalStore(
    subscribeToSpeechSupport,
    speechSupportSnapshot,
    () => false,
  );
  const voiceInputAvailable =
    voiceAvailable &&
    voiceStatusScope === scopeKey &&
    !disabled &&
    Boolean(target);

  const resolveIdleVoicePhase = useCallback((): VoiceSessionPhase => {
    if (!voiceInputAvailableRef.current) return "unavailable";
    if (!voiceConsentRef.current) return "consent";
    if (voicePausedRef.current) return "paused";
    if (micMutedRef.current) return "muted";
    if (voiceStreamRef.current) return "listening";
    return "idle";
  }, []);

  const resumeVoiceInputAfterSpeech = useCallback(
    (generation: number) => {
      if (voiceSettleTimerRef.current) clearTimeout(voiceSettleTimerRef.current);
      voiceOutputActiveRef.current = true;
      vadRef.current?.setAiSpeaking(true);
      voiceStreamRef.current?.getAudioTracks().forEach((track) => {
        track.enabled = false;
      });
      voiceSettleTimerRef.current = setTimeout(() => {
        voiceSettleTimerRef.current = null;
        if (
          generation !== speechGenRef.current ||
          speechActiveRef.current ||
          speechQueueRef.current.length
        )
          return;
        voiceOutputActiveRef.current = false;
        vadRef.current?.setAiSpeaking(false);
        voiceStreamRef.current?.getAudioTracks().forEach((track) => {
          track.enabled = true;
        });
        if (
          voiceModeOpenRef.current &&
          !busyRef.current &&
          !voiceRequestRef.current
        ) {
          setVoicePhase(resolveIdleVoicePhase());
        }
      }, VOICE_AUDIO_SETTLE_MS);
    },
    [resolveIdleVoicePhase],
  );

  useEffect(() => {
    voiceInputAvailableRef.current = voiceInputAvailable;
  }, [voiceInputAvailable]);
  const suggestions =
    role === "pharmacy"
      ? [
          "Has this patient previously been prescribed this medicine?",
          "Was this medicine previously dispensed?",
          "What relevant history is in the authorized records?",
          "Show a source document.",
        ]
      : exampleQuestions;

  useEffect(() => {
    sessionExpiredRef.current = onSessionExpired;
  }, [onSessionExpired]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  useEffect(() => {
    voiceModeOpenRef.current = voiceModeOpen;
  }, [voiceModeOpen]);

  useEffect(() => {
    voiceSettingsRef.current = voiceSettings;
  }, [voiceSettings]);

  useEffect(() => {
    availableVoicesRef.current = availableVoices;
  }, [availableVoices]);

  useEffect(() => {
    ttsAvailableRef.current = ttsAvailable;
  }, [ttsAvailable]);

  const stopSpeechPlayback = useCallback(() => {
    const wasOutputActive = speechActiveRef.current || voiceOutputActiveRef.current;
    speechGenRef.current += 1;
    speechQueueRef.current = [];
    speechActiveRef.current = false;
    speechPausedRef.current = false;
    if (wasOutputActive) {
      voiceOutputEpochRef.current += 1;
      resumeVoiceInputAfterSpeech(speechGenRef.current);
    } else {
      if (voiceSettleTimerRef.current) clearTimeout(voiceSettleTimerRef.current);
      voiceSettleTimerRef.current = null;
      voiceOutputActiveRef.current = false;
      vadRef.current?.setAiSpeaking(false);
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    if (externalAudioRef.current) {
      externalAudioRef.current.pause();
      externalAudioRef.current.src = "";
      externalAudioRef.current = null;
    }
    if (externalAudioUrlRef.current) {
      URL.revokeObjectURL(externalAudioUrlRef.current);
      externalAudioUrlRef.current = null;
    }
    voiceStreamRef.current?.getAudioTracks().forEach((track) => {
      track.enabled = true;
    });
    setSpeechState("idle");
  }, [resumeVoiceInputAfterSpeech]);

  const stopVoiceAudioPipeline = useCallback(() => {
    if (durationTimerRef.current) {
      clearInterval(durationTimerRef.current);
      durationTimerRef.current = null;
    }
    if (voiceSettleTimerRef.current) {
      clearTimeout(voiceSettleTimerRef.current);
      voiceSettleTimerRef.current = null;
    }
    voiceOutputActiveRef.current = false;
    vadRef.current?.discardCurrent();
    vadRef.current?.setAiSpeaking(false);
    vadRef.current?.setProcessing(false);
    vadRef.current = null;
    try {
      voiceProcessorRef.current?.disconnect();
    } catch {
      // ignore disconnect errors
    }
    voiceProcessorRef.current = null;
    try {
      voiceSourceRef.current?.disconnect();
    } catch {
      // ignore disconnect errors
    }
    voiceSourceRef.current = null;
    voiceAnalyserRef.current = null;
    voiceStreamRef.current?.getTracks().forEach((track) => track.stop());
    voiceStreamRef.current = null;
    if (voiceAudioCtxRef.current) {
      void voiceAudioCtxRef.current.close().catch(() => {});
      voiceAudioCtxRef.current = null;
    }
    setMicLevel(0);
    setWaveformBins(emptyWaveform);
  }, []);

  const discardActiveRecording = useCallback(() => {
    discardRecordingRef.current = true;
    recordingRequestRef.current = null;
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
    recordingTimerRef.current = null;
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    mediaStreamRef.current = null;
    audioChunksRef.current = [];
  }, []);

  const pumpSpeechQueue = useCallback(() => {
    if (speechActiveRef.current || speechPausedRef.current) return;
    if (!speechQueueRef.current.length) {
      setSpeechState("idle");
      if (voiceOutputActiveRef.current) {
        resumeVoiceInputAfterSpeech(speechGenRef.current);
      } else if (voiceModeOpenRef.current && !busyRef.current) {
        setVoicePhase(resolveIdleVoicePhase());
      }
      return;
    }

    const next = speechQueueRef.current.shift()!;
    const gen = speechGenRef.current;

    if (ttsAvailableRef.current) {
      speechActiveRef.current = true;
      voiceOutputActiveRef.current = true;
      voiceOutputEpochRef.current += 1;
      vadRef.current?.setAiSpeaking(true);
      voiceStreamRef.current?.getAudioTracks().forEach((track) => {
        track.enabled = false;
      });
      void fetch("/api/ai/speak" + suffix, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: next.text,
          consent: true,
          language: next.language,
        }),
      })
        .then(async (response) => {
          if (gen !== speechGenRef.current) return;
          if (!response.ok) {
            const result = await response.json().catch(() => ({}));
            throw new Error(
              typeof result.error === "string"
                ? result.error
                : "External speech synthesis failed.",
            );
          }
          const blob = await response.blob();
          if (gen !== speechGenRef.current) return;
          const url = URL.createObjectURL(blob);
          externalAudioUrlRef.current = url;
          const audio = new Audio(url);
          externalAudioRef.current = audio;
          audio.onended = () => {
            if (gen !== speechGenRef.current) return;
            if (externalAudioUrlRef.current) {
              URL.revokeObjectURL(externalAudioUrlRef.current);
              externalAudioUrlRef.current = null;
            }
            externalAudioRef.current = null;
            speechActiveRef.current = false;
            pumpSpeechQueue();
          };
          audio.onerror = () => {
            if (gen !== speechGenRef.current) return;
            speechActiveRef.current = false;
            speechQueueRef.current = [];
            setSpeechState("idle");
            setSpeechNotice("External speech audio could not be played. Text remains available.");
            resumeVoiceInputAfterSpeech(gen);
          };
          audio.onplay = () => {
            if (gen !== speechGenRef.current) return;
            setSpeechNotice("");
            setSpeechState("playing");
            if (voiceModeOpenRef.current) setVoicePhase("speaking");
          };
          await audio.play();
        })
        .catch((error: unknown) => {
          if (gen !== speechGenRef.current) return;
          speechActiveRef.current = false;
          speechQueueRef.current = [];
          setSpeechState("idle");
          setSpeechNotice(
            error instanceof Error
              ? error.message
              : "External speech synthesis failed. Text remains available.",
          );
          resumeVoiceInputAfterSpeech(gen);
        });
      return;
    }

    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      speechQueueRef.current = [];
      setSpeechNotice(
        "Speech playback is not supported by this browser. Responses are shown as text.",
      );
      setSpeechState("idle");
      if (voiceOutputActiveRef.current) {
        resumeVoiceInputAfterSpeech(speechGenRef.current);
      } else if (voiceModeOpenRef.current && !busyRef.current) {
        setVoicePhase(resolveIdleVoicePhase());
      }
      return;
    }

    const selection = pickSpeechVoice(
      availableVoicesRef.current,
      next.language,
      voiceSettingsRef.current.voiceURI,
    );
    if (!selection.voice) {
      speechQueueRef.current = [];
      setSpeechState("idle");
      setSpeechNotice(
        next.language === "Bangla"
          ? "No compatible Bengali voice is installed on this device. Text answers remain available."
          : "No compatible English voice is installed on this device. Text answers remain available.",
      );
      if (voiceOutputActiveRef.current) {
        resumeVoiceInputAfterSpeech(speechGenRef.current);
      } else if (voiceModeOpenRef.current && !busyRef.current) {
        setVoicePhase(resolveIdleVoicePhase());
      }
      return;
    }

    speechActiveRef.current = true;
    voiceOutputActiveRef.current = true;
    voiceOutputEpochRef.current += 1;
    vadRef.current?.setAiSpeaking(true);
    const utterance = new SpeechSynthesisUtterance(next.text);
    utterance.voice = selection.voice;
    utterance.lang = selection.voice.lang;
    utterance.rate = voiceSettingsRef.current.rate;

    utterance.onstart = () => {
      if (gen !== speechGenRef.current) return;
      setSpeechNotice("");
      setSpeechState("playing");
      if (voiceModeOpenRef.current) setVoicePhase("speaking");
    };
    utterance.onend = () => {
      if (gen !== speechGenRef.current) return;
      speechActiveRef.current = false;
      pumpSpeechQueue();
    };
    utterance.onerror = () => {
      if (gen !== speechGenRef.current) return;
      speechActiveRef.current = false;
      speechQueueRef.current = [];
      setSpeechState("idle");
      resumeVoiceInputAfterSpeech(gen);
    };

    window.speechSynthesis.speak(utterance);
  }, [resolveIdleVoicePhase, resumeVoiceInputAfterSpeech, suffix]);

  const enqueueSpeech = useCallback(
    (
      text: string,
      answerLanguage: "English" | "Bangla",
      forceSpeak = false,
    ) => {
      if (!forceSpeak && !voiceSettingsRef.current.enabled) return;
      const segments = prepareSpeechSegments(text);
      if (!segments.length) return;
      for (const segment of segments) {
        speechQueueRef.current.push({ text: segment, language: answerLanguage });
      }
      pumpSpeechQueue();
    },
    [pumpSpeechQueue],
  );

  const speakSingleMessage = useCallback(
    (text: string, answerLanguage: "English" | "Bangla") => {
      if (!voiceSettingsRef.current.enabled) return;
      if (ttsAvailableRef.current) {
        setVoiceError("");
        stopSpeechPlayback();
        enqueueSpeech(text, answerLanguage, true);
        return;
      }
      if (typeof window === "undefined" || !("speechSynthesis" in window)) {
        setVoiceError("Speech playback is not supported by this browser.");
        return;
      }
      const selection = pickSpeechVoice(
        availableVoicesRef.current,
        answerLanguage,
        voiceSettingsRef.current.voiceURI,
      );
      if (!selection.voice) {
        setVoiceError(
          answerLanguage === "Bangla"
            ? "No compatible local Bengali voice is installed. The text answer is still available."
            : "No compatible local English voice is installed. The text answer is still available.",
        );
        return;
      }
      setVoiceError("");
      stopSpeechPlayback();
      enqueueSpeech(text, answerLanguage, true);
    },
    [enqueueSpeech, stopSpeechPlayback],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const saved = localStorage.getItem(settingsKey);
        if (saved) {
          const parsed = JSON.parse(saved) as Partial<{
            language: AnswerLanguage;
            voiceSettings: VoiceSettings;
          }>;
          if (["Auto", "English", "Bangla"].includes(parsed.language ?? ""))
            setLanguage(parsed.language!);
          if (
            parsed.voiceSettings &&
            typeof parsed.voiceSettings.enabled === "boolean" &&
            typeof parsed.voiceSettings.autoPlay === "boolean" &&
            typeof parsed.voiceSettings.voiceURI === "string" &&
            typeof parsed.voiceSettings.rate === "number" &&
            parsed.voiceSettings.rate >= 0.75 &&
            parsed.voiceSettings.rate <= 1.25
          )
            setVoiceSettings(parsed.voiceSettings);
        }
      } catch {
        setVoiceError("Saved voice settings could not be loaded.");
      } finally {
        setPreferencesKeyLoaded(settingsKey);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [settingsKey]);

  useEffect(() => {
    if (preferencesKeyLoaded !== settingsKey) return;
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(
          settingsKey,
          JSON.stringify({ language, voiceSettings }),
        );
      } catch {
        setVoiceError("Voice preferences could not be saved on this device.");
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [language, preferencesKeyLoaded, settingsKey, voiceSettings]);

  useEffect(() => {
    if (scopeKeyRef.current === scopeKey) return;
    scopeKeyRef.current = scopeKey;
    turnSeqRef.current += 1;
    activeRequestRef.current?.abort("scope");
    activeRequestRef.current = null;
    voiceRequestRef.current?.abort("scope");
    discardActiveRecording();
    stopSpeechPlayback();
    stopVoiceAudioPipeline();
    busyRef.current = false;
    voiceConsentRef.current = false;
    setMessages([]);
    setQuestion("");
    setBusy(false);
    setFailedRequest(null);
    setVoiceState("idle");
    setVoiceModeOpen(false);
    setVoicePhase("idle");
    setVoiceConsent(false);
    setRecordedAudio(null);
    setVoiceError("");
    setVoiceSessionError("");
    setStreamingText("");
    setLiveTranscript("");
  }, [scopeKey, discardActiveRecording, stopSpeechPlayback, stopVoiceAudioPipeline]);

  useEffect(() => {
    if (disabled || !target) return;
    const request = new AbortController();
    void api(`ai/voice-status${suffix}`, "GET", undefined, request.signal)
      .then((result) => {
        if (request.signal.aborted) return;
        setVoiceAvailable(
          typeof result === "object" &&
            result !== null &&
            "available" in result &&
            result.available === true,
        );
        setTtsAvailable(
          typeof result === "object" &&
            result !== null &&
            "ttsAvailable" in result &&
            result.ttsAvailable === true,
        );
        setVoiceStatusScope(scopeKey);
      })
      .catch((error: unknown) => {
        if (request.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401)
          sessionExpiredRef.current();
        setVoiceAvailable(false);
        setTtsAvailable(false);
        setVoiceStatusScope(scopeKey);
      });
    return () => request.abort();
  }, [disabled, scopeKey, suffix, target]);

  useEffect(() => {
    if (!("speechSynthesis" in window)) return;
    const updateVoices = () => {
      const voices = window.speechSynthesis.getVoices();
      const sorted = [...voices].sort(
        (a, b) => Number(b.localService) - Number(a.localService),
      );
      setAvailableVoices(sorted);
    };
    const timer = window.setTimeout(updateVoices, 0);
    window.speechSynthesis.addEventListener("voiceschanged", updateVoices);
    return () => {
      window.clearTimeout(timer);
      window.speechSynthesis.removeEventListener("voiceschanged", updateVoices);
    };
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, busy, streamingText]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      turnSeqRef.current += 1;
      activeRequestRef.current?.abort("unmount");
      voiceRequestRef.current?.abort("unmount");
      if (voiceTimeoutRef.current) clearTimeout(voiceTimeoutRef.current);
      discardActiveRecording();
      stopSpeechPlayback();
      stopVoiceAudioPipeline();
    };
  }, [discardActiveRecording, stopSpeechPlayback, stopVoiceAudioPipeline]);

  async function submitQuestion(
    rawQuestion: string,
    history = messageHistory(messagesRef.current),
    appendUser = true,
    options: { voiceMode?: boolean; sessionStart?: boolean } = {},
  ) {
    const trimmed = rawQuestion.trim();
    const isSessionStart = Boolean(options.sessionStart);
    if ((!trimmed && !isSessionStart) || disabled || !target) return;
    if (busyRef.current && !options.voiceMode) return;

    if (busyRef.current && options.voiceMode) {
      activeRequestRef.current?.abort("barge-in");
      activeRequestRef.current = null;
    }

    const seq = ++turnSeqRef.current;
    const boundedHistory = history.slice(-8);
    const inVoice = Boolean(options.voiceMode || voiceModeOpenRef.current);
    const requestLanguage = resolveAnswerLanguage(
      trimmed,
      boundedHistory,
      languageRef.current,
    );

    busyRef.current = true;
    stopSpeechPlayback();
    setVoiceError("");
    setVoiceSessionError("");
    setFailedRequest(null);
    setStreamingText("");
    if (!isSessionStart) setQuestion("");
    setBusy(true);
    setProgressStage("retrieving");
    if (inVoice) setVoicePhase("thinking");

    if (appendUser && trimmed) {
      const userMsg: ChatMessage = {
        id: nextId.current++,
        role: "user",
        text: trimmed,
        createdAt: Date.now(),
      };
      messagesRef.current = [...messagesRef.current, userMsg];
      setMessages(messagesRef.current);
    }

    const request = new AbortController();
    activeRequestRef.current = request;
    let streamedAnySentence = false;
    let accumulatedDelta = "";

    try {
      const result = await apiStream<ChatAnswer>(
        `ai/stream${suffix}`,
        {
          question: trimmed,
          language: requestLanguage,
          history: boundedHistory,
          mode: inVoice ? "voice" : "standard",
          sessionStart: isSessionStart,
        },
        (stage) => {
          if (seq !== turnSeqRef.current) return;
          if (
            stage === "retrieving" ||
            stage === "analyzing" ||
            stage === "validating"
          )
            setProgressStage(stage);
        },
        request.signal,
        {
          onDelta: (delta) => {
            if (seq !== turnSeqRef.current || request.signal.aborted) return;
            accumulatedDelta += delta;
            if (inVoice) setStreamingText(accumulatedDelta);
          },
          onSentence: (sentence) => {
            if (seq !== turnSeqRef.current || request.signal.aborted) return;
            if (inVoice && !voicePausedRef.current) {
              streamedAnySentence = true;
              enqueueSpeech(sentence.text, sentence.language, true);
            }
          },
        },
      );

      if (seq !== turnSeqRef.current || !mountedRef.current) return;

      const responseLanguage = requestLanguage;

      const answer: ChatMessage = {
        id: nextId.current++,
        role: "assistant",
        text: result.answer,
        sources: result.sources,
        intent: result.intent,
        pendingDocuments: result.pendingDocuments,
        createdAt: Date.now(),
        language: responseLanguage,
      };
      setStreamingText("");
      messagesRef.current = [...messagesRef.current, answer];
      setMessages(messagesRef.current);

      if (!streamedAnySentence) {
        if (inVoice && !voicePausedRef.current) {
          enqueueSpeech(answer.text, responseLanguage, true);
        } else if (
          voiceSettingsRef.current.enabled &&
          voiceSettingsRef.current.autoPlay
        ) {
          enqueueSpeech(answer.text, responseLanguage, true);
        }
      }
    } catch (error) {
      if (!mountedRef.current || seq !== turnSeqRef.current) return;
      setStreamingText("");
      if (error instanceof ApiError && error.status === 401) {
        sessionExpiredRef.current();
      } else if (error instanceof ApiError && error.kind === "aborted") {
        if (
          request.signal.reason !== "scope" &&
          request.signal.reason !== "clear" &&
          request.signal.reason !== "unmount" &&
          request.signal.reason !== "barge-in" &&
          request.signal.reason !== "interrupt"
        ) {
          setFailedRequest({
            question: trimmed,
            history: boundedHistory,
            cancelled: true,
          });
        }
      } else {
        const message =
          error instanceof Error
            ? error.message
            : "The request failed unexpectedly.";
        const errMsg: ChatMessage = {
          id: nextId.current++,
          role: "assistant",
          text: message,
          createdAt: Date.now(),
          error: true,
        };
        messagesRef.current = [...messagesRef.current, errMsg];
        setMessages(messagesRef.current);
        if (!isSessionStart) {
          setFailedRequest({ question: trimmed, history: boundedHistory });
        }
        if (inVoice) {
          setVoiceSessionError(message);
          setVoicePhase("error");
        }
      }
    } finally {
      if (activeRequestRef.current === request) {
        activeRequestRef.current = null;
        busyRef.current = false;
        if (mountedRef.current) {
          setBusy(false);
          if (
            voiceModeOpenRef.current &&
            !speechActiveRef.current &&
            speechQueueRef.current.length === 0 &&
            !voiceOutputActiveRef.current &&
            !voiceRequestRef.current
          ) {
            setVoicePhase((current) => {
              if (current === "error") return current;
              return resolveIdleVoicePhase();
            });
          }
        }
      }
    }
  }

  function interruptVoiceAi(nextPhase: VoiceSessionPhase = "listening") {
    const outputWasActive =
      speechActiveRef.current || voiceOutputActiveRef.current;
    turnSeqRef.current += 1;
    activeRequestRef.current?.abort("interrupt");
    activeRequestRef.current = null;
    voiceRequestRef.current?.abort("interrupt");
    voiceRequestRef.current = null;
    busyRef.current = false;
    setBusy(false);
    setStreamingText("");
    stopSpeechPlayback();
    vadRef.current?.setProcessing(false);
    if (voiceModeOpenRef.current) {
      if (voicePausedRef.current) setVoicePhase("paused");
      else if (micMutedRef.current) setVoicePhase("muted");
      else if (outputWasActive) setVoicePhase("speaking");
      else setVoicePhase(nextPhase);
    }
  }

  async function processVoiceUtterance(clip: Blob) {
    if (
      !voiceModeOpenRef.current ||
      !voiceConsentRef.current ||
      disabled ||
      !target ||
      voiceOutputActiveRef.current ||
      voiceRequestRef.current ||
      busyRef.current
    )
      return;

    const outputEpoch = voiceOutputEpochRef.current;
    vadRef.current?.setProcessing(true);
    const seq = ++turnSeqRef.current;
    const request = new AbortController();
    voiceRequestRef.current = request;
    setLastFailedVoiceClip(clip);
    setVoiceSessionError("");
    setVoicePhase("transcribing");
    setLiveTranscript("Transcribing…");

    const form = new FormData();
    form.append("audio", clip, "utterance.wav");
    form.append("consent", "true");
    form.append("language", languageRef.current);

    const timeoutId = setTimeout(() => request.abort("timeout"), 45000);
    let preserveErrorPhase = false;
    try {
      const result = (await api(
        `ai/transcribe${suffix}`,
        "POST",
        form,
        request.signal,
      )) as { text: string };
      if (!mountedRef.current || seq !== turnSeqRef.current) return;
      if (
        outputEpoch !== voiceOutputEpochRef.current ||
        voiceOutputActiveRef.current
      ) {
        setLiveTranscript("");
        return;
      }
      const transcript =
        typeof result.text === "string" ? result.text.trim() : "";
      setLiveTranscript("");
      if (!isSubstantiveVoiceTranscript(transcript)) {
        setVoicePhase(
          voicePausedRef.current
            ? "paused"
            : micMutedRef.current
              ? "muted"
              : "listening",
        );
        return;
      }
      setLastFailedVoiceClip(null);
      await submitQuestion(
        transcript,
        messageHistory(messagesRef.current),
        true,
        { voiceMode: true },
      );
    } catch (error) {
      if (!mountedRef.current || seq !== turnSeqRef.current) return;
      setLiveTranscript("");
      if (error instanceof ApiError && error.status === 401) {
        preserveErrorPhase = true;
        sessionExpiredRef.current();
        return;
      }
      if (
        request.signal.reason === "interrupt" ||
        request.signal.reason === "superseded" ||
        request.signal.reason === "end" ||
        request.signal.reason === "scope" ||
        request.signal.reason === "unmount"
      ) {
        return;
      }
      if (error instanceof ApiError && error.status === 422) {
        setVoicePhase(
          voicePausedRef.current
            ? "paused"
            : micMutedRef.current
              ? "muted"
              : "listening",
        );
        return;
      }
      preserveErrorPhase = true;
      const message =
        error instanceof Error
          ? error.message
          : "Speech transcription failed. Please try speaking again.";
      setVoiceSessionError(message);
      setVoicePhase("error");
    } finally {
      clearTimeout(timeoutId);
      const requestStillCurrent = voiceRequestRef.current === request;
      if (requestStillCurrent) voiceRequestRef.current = null;
      vadRef.current?.setProcessing(false);
      if (
        requestStillCurrent &&
        !preserveErrorPhase &&
        mountedRef.current &&
        voiceModeOpenRef.current &&
        !busyRef.current &&
        !speechActiveRef.current &&
        !voiceOutputActiveRef.current
      ) {
        setVoicePhase(resolveIdleVoicePhase());
      }
    }
  }

  async function startVoiceAudioPipeline(): Promise<boolean> {
    if (!voiceInputAvailable || !voiceConsentRef.current || disabled || !target)
      return false;
    if (voiceStreamRef.current) return true;
    if (
      !navigator.mediaDevices?.getUserMedia ||
      typeof AudioContext === "undefined"
    ) {
      setVoiceSessionError(
        "This browser cannot stream microphone audio. Please use text chat.",
      );
      setVoicePhase("error");
      return false;
    }

    setVoiceSessionError("");
    setVoicePhase("requesting");
    try {
      const supported = navigator.mediaDevices.getSupportedConstraints?.();
      const audioConstraints: MediaTrackConstraints = {};
      if (!supported || supported.echoCancellation)
        audioConstraints.echoCancellation = true;
      if (!supported || supported.noiseSuppression)
        audioConstraints.noiseSuppression = true;
      if (!supported || supported.autoGainControl)
        audioConstraints.autoGainControl = true;
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: audioConstraints,
        });
      } catch (error) {
        if (!(error instanceof DOMException) || error.name !== "OverconstrainedError")
          throw error;
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
      if (!mountedRef.current || !voiceModeOpenRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return false;
      }

      const audioCtx = new AudioContext();
      if (audioCtx.state === "suspended") {
        await audioCtx.resume().catch(() => {});
      }
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.65;
      const processor = audioCtx.createScriptProcessor(4096, 1, 1);
      const silentSink = audioCtx.createGain();
      silentSink.gain.value = 0;

      const freqData = new Uint8Array(analyser.frequencyBinCount);
      const vad = new VadTurnDetector({
        sampleRate: audioCtx.sampleRate,
        onSpeechStart: () => {
          if (!mountedRef.current || !voiceModeOpenRef.current) return;
          if (busyRef.current || speechActiveRef.current || voiceOutputActiveRef.current)
            return;
          setVoicePhase("hearing");
        },
        onLevel: (level) => {
          if (!mountedRef.current || !voiceModeOpenRef.current) return;
          setMicLevel(level);
          analyser.getByteFrequencyData(freqData);
          const bins: number[] = [];
          for (let i = 0; i < WAVEFORM_BARS; i += 1) {
            const raw = freqData[i % freqData.length] ?? 0;
            bins.push(
              Math.max(0.14, Math.min(1, (raw / 255) * 0.85 + level * 0.35)),
            );
          }
          setWaveformBins(bins);
        },
        onUtterance: (wavBlob) => {
          void processVoiceUtterance(wavBlob);
        },
      });

      vad.setMuted(micMutedRef.current);
      vad.setPaused(voicePausedRef.current);
      vad.setAiSpeaking(voiceOutputActiveRef.current);

      processor.onaudioprocess = (event) => {
        const input = event.inputBuffer.getChannelData(0);
        vad.processFrame(input);
      };

      source.connect(analyser);
      analyser.connect(processor);
      processor.connect(silentSink);
      silentSink.connect(audioCtx.destination);

      const track = stream.getAudioTracks()[0];
      if (track) {
        track.onended = () => {
          if (!mountedRef.current || !voiceModeOpenRef.current) return;
          stopVoiceAudioPipeline();
          setVoiceSessionError(
            "Microphone disconnected. Restart your microphone or switch to text chat.",
          );
          setVoicePhase("error");
        };
      }

      voiceStreamRef.current = stream;
      voiceAudioCtxRef.current = audioCtx;
      voiceAnalyserRef.current = analyser;
      voiceProcessorRef.current = processor;
      voiceSourceRef.current = source;
      vadRef.current = vad;

      setVoicePhase(
        voicePausedRef.current
          ? "paused"
          : micMutedRef.current
            ? "muted"
            : speechActiveRef.current
              ? "speaking"
              : "listening",
      );
      return true;
    } catch (error) {
      if (!mountedRef.current) return false;
      const name = error instanceof DOMException ? error.name : "";
      setVoiceSessionError(
        name === "NotAllowedError" || name === "SecurityError"
          ? "Microphone permission was denied. Allow microphone access in browser settings or switch to text chat."
          : name === "NotFoundError"
            ? "No microphone was found on this device. Connect a microphone or switch to text chat."
            : "The microphone could not be started. Try again or switch to text chat.",
      );
      setVoicePhase("error");
      return false;
    }
  }

  async function openVoiceConversation() {
    if (disabled || !target) return;
    discardActiveRecording();
    setVoiceError("");
    setVoiceSessionError("");
    setSpeechNotice("");
    setMicMuted(false);
    micMutedRef.current = false;
    setVoicePaused(false);
    voicePausedRef.current = false;
    setVoiceDuration(0);
    setVoiceModeOpen(true);
    voiceModeOpenRef.current = true;

    if (durationTimerRef.current) clearInterval(durationTimerRef.current);
    const startedAt = Date.now();
    durationTimerRef.current = setInterval(() => {
      if (mountedRef.current && voiceModeOpenRef.current) {
        setVoiceDuration(Math.floor((Date.now() - startedAt) / 1000));
      }
    }, 1000);

    if (!voiceInputAvailable) {
      setVoicePhase("unavailable");
      if (messagesRef.current.length === 0) {
        await submitQuestion("", [], false, {
          voiceMode: true,
          sessionStart: true,
        });
      }
      return;
    }
    if (!voiceConsentRef.current && !voiceConsent) {
      setVoicePhase("consent");
      return;
    }
    voiceConsentRef.current = true;
    await startVoiceAudioPipeline();

    if (messagesRef.current.length === 0) {
      await submitQuestion("", [], false, {
        voiceMode: true,
        sessionStart: true,
      });
    }
  }

  async function handleGrantVoiceConsentAndStart() {
    voiceConsentRef.current = true;
    setVoiceConsent(true);
    const started = await startVoiceAudioPipeline();
    if (started && messagesRef.current.length === 0 && !busyRef.current) {
      await submitQuestion("", [], false, {
        voiceMode: true,
        sessionStart: true,
      });
    }
  }

  function closeVoiceConversation() {
    turnSeqRef.current += 1;
    activeRequestRef.current?.abort("end");
    activeRequestRef.current = null;
    voiceRequestRef.current?.abort("end");
    voiceRequestRef.current = null;
    busyRef.current = false;
    setBusy(false);
    setStreamingText("");
    setLiveTranscript("");
    stopSpeechPlayback();
    stopVoiceAudioPipeline();
    setVoiceModeOpen(false);
    voiceModeOpenRef.current = false;
    setVoicePhase("idle");
  }

  function toggleVoiceMute() {
    const nextMuted = !micMutedRef.current;
    micMutedRef.current = nextMuted;
    setMicMuted(nextMuted);
    vadRef.current?.setMuted(nextMuted);
    if (
      voiceModeOpenRef.current &&
      !busyRef.current &&
      !speechActiveRef.current &&
      !voiceOutputActiveRef.current
    ) {
      setVoicePhase(
        voicePausedRef.current ? "paused" : nextMuted ? "muted" : "listening",
      );
    }
  }

  function toggleVoicePause() {
    const nextPaused = !voicePausedRef.current;
    voicePausedRef.current = nextPaused;
    setVoicePaused(nextPaused);
    vadRef.current?.setPaused(nextPaused);
    if (nextPaused) {
      speechPausedRef.current = true;
      externalAudioRef.current?.pause();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.pause();
      }
      if (speechState === "playing") setSpeechState("paused");
      setVoicePhase("paused");
    } else {
      speechPausedRef.current = false;
      void externalAudioRef.current?.play().catch(() => {});
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.resume();
      }
      if (speechState === "paused") {
        setSpeechState("playing");
        setVoicePhase("speaking");
      } else {
        pumpSpeechQueue();
        if (
          !busyRef.current &&
          !speechActiveRef.current &&
          !voiceOutputActiveRef.current
        ) {
          setVoicePhase(
            micMutedRef.current
              ? "muted"
              : voiceInputAvailable
                ? "listening"
                : "unavailable",
          );
        }
      }
    }
  }

  async function restartVoiceConversation() {
    turnSeqRef.current += 1;
    activeRequestRef.current?.abort("clear");
    activeRequestRef.current = null;
    voiceRequestRef.current?.abort("clear");
    voiceRequestRef.current = null;
    vadRef.current?.discardCurrent();
    stopSpeechPlayback();
    busyRef.current = false;
    setBusy(false);
    setStreamingText("");
    setLiveTranscript("");
    setVoiceSessionError("");
    setFailedRequest(null);
    messagesRef.current = [];
    setMessages([]);
    setVoiceDuration(0);
    if (voicePausedRef.current) {
      voicePausedRef.current = false;
      setVoicePaused(false);
      vadRef.current?.setPaused(false);
    }
    await submitQuestion("", [], false, {
      voiceMode: true,
      sessionStart: true,
    });
  }

  function submitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitQuestion(question);
  }

  function handleQuestionKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submitQuestion(question);
    }
  }

  function retryFailedRequest() {
    if (failedRequest)
      void submitQuestion(failedRequest.question, failedRequest.history, false);
  }

  function regenerateAnswer(index: number) {
    const userIndex = messages
      .slice(0, index)
      .map((message) => message.role)
      .lastIndexOf("user");
    if (userIndex < 0) return;
    const original = messages[userIndex];
    void submitQuestion(
      original.text,
      messageHistory(messages.slice(0, userIndex)),
      false,
    );
  }

  async function copyAnswer(message: ChatMessage) {
    try {
      await navigator.clipboard.writeText(message.text);
      setCopyStatus("Answer copied.");
    } catch {
      setCopyStatus(
        "Could not copy the answer. Select and copy the text instead.",
      );
    }
  }

  function clearConversation() {
    turnSeqRef.current += 1;
    activeRequestRef.current?.abort("clear");
    activeRequestRef.current = null;
    voiceRequestRef.current?.abort("clear");
    discardActiveRecording();
    stopSpeechPlayback();
    stopVoiceAudioPipeline();
    busyRef.current = false;
    voiceConsentRef.current = false;
    messagesRef.current = [];
    setMessages([]);
    setQuestion("");
    setBusy(false);
    setFailedRequest(null);
    setClearConfirmation(false);
    setVoiceModeOpen(false);
    setVoicePhase("idle");
    setVoiceState("idle");
    setVoiceConsent(false);
    setRecordedAudio(null);
    setVoiceError("");
    setVoiceSessionError("");
  }

  async function transcribeClip(clip: Blob) {
    const request = new AbortController();
    voiceRequestRef.current = request;
    const form = new FormData();
    form.append("audio", clip, "recording.webm");
    form.append("consent", voiceConsentRef.current ? "true" : "false");
    form.append("language", languageRef.current);
    setVoiceState("transcribing");
    setVoiceError("");
    voiceTimeoutRef.current = setTimeout(() => request.abort(), 90000);
    try {
      const result = (await api(
        `ai/transcribe${suffix}`,
        "POST",
        form,
        request.signal,
      )) as { text: string };
      if (typeof result.text !== "string" || !result.text.trim())
        throw new Error(
          "No speech was recognized. Try again or type your question.",
        );
      setQuestion(result.text.trim());
      setRecordedAudio(null);
      setVoiceState("idle");
      questionRef.current?.focus();
    } catch (error) {
      if (!mountedRef.current) {
        return;
      } else if (error instanceof ApiError && error.status === 401) {
        sessionExpiredRef.current();
        setVoiceState("idle");
      } else if (
        request.signal.reason === "clear" ||
        request.signal.reason === "scope" ||
        request.signal.reason === "unmount"
      ) {
        return;
      } else if (request.signal.aborted) {
        setVoiceState("idle");
        setRecordedAudio(null);
        setVoiceError("Transcription was cancelled or timed out.");
      } else {
        setVoiceState("failed");
        setVoiceError(
          error instanceof Error
            ? error.message
            : "Transcription failed. You can retry or type your question.",
        );
      }
    } finally {
      if (voiceTimeoutRef.current) clearTimeout(voiceTimeoutRef.current);
      if (voiceRequestRef.current === request) voiceRequestRef.current = null;
    }
  }

  async function startRecording() {
    if (
      !voiceInputAvailable ||
      !voiceConsent ||
      disabled ||
      !target ||
      recordingRequestRef.current
    )
      return;
    if (!navigator.mediaDevices?.getUserMedia || !("MediaRecorder" in window)) {
      setVoiceError(
        "This browser cannot record audio. Please type your question.",
      );
      return;
    }
    setVoiceError("");
    const attempt = {};
    recordingRequestRef.current = attempt;
    setVoiceState("requesting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (
        !mountedRef.current ||
        scopeKey !== scopeKeyRef.current ||
        recordingRequestRef.current !== attempt
      ) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];
      discardRecordingRef.current = false;
      voiceConsentRef.current = true;
      const candidates = [
        "audio/webm;codecs=opus",
        "audio/ogg;codecs=opus",
        "audio/mp4",
      ];
      const mimeType = candidates.find((candidate) =>
        MediaRecorder.isTypeSupported(candidate),
      );
      const recorder = new MediaRecorder(
        stream,
        mimeType ? { mimeType } : undefined,
      );
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size) audioChunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        discardRecordingRef.current = true;
        if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
        recordingTimerRef.current = null;
        mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
        recorderRef.current = null;
        audioChunksRef.current = [];
        if (!mountedRef.current) return;
        setVoiceError("Recording failed. Check microphone access and try again.");
        setVoiceState("failed");
      };
      recorder.onstop = () => {
        if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
        recordingTimerRef.current = null;
        mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
        recorderRef.current = null;
        if (!mountedRef.current) {
          audioChunksRef.current = [];
          return;
        }
        if (discardRecordingRef.current) {
          audioChunksRef.current = [];
          discardRecordingRef.current = false;
          setVoiceState("idle");
          return;
        }
        const clip = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        audioChunksRef.current = [];
        if (!clip.size) {
          setVoiceState("failed");
          setVoiceError(
            "No audio was captured. Try again or type your question.",
          );
          return;
        }
        setRecordedAudio(clip);
        void transcribeClip(clip);
      };
      recorder.start(250);
      recordingRequestRef.current = null;
      recordingStartedAtRef.current = Date.now();
      setRecordingSeconds(0);
      setVoiceState("recording");
      recordingTimerRef.current = setInterval(() => {
        const elapsed = Math.floor(
          (Date.now() - recordingStartedAtRef.current) / 1000,
        );
        setRecordingSeconds(elapsed);
        if (elapsed >= 120) stopRecording();
      }, 1000);
    } catch (error) {
      if (!mountedRef.current || recordingRequestRef.current !== attempt) return;
      recordingRequestRef.current = null;
      discardRecordingRef.current = true;
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
      recorderRef.current = null;
      audioChunksRef.current = [];
      const name = error instanceof DOMException ? error.name : "";
      setVoiceError(
        name === "NotAllowedError" || name === "SecurityError"
          ? "Microphone permission was denied. Allow microphone access or type your question."
          : name === "NotFoundError"
            ? "No microphone was found. Connect a microphone or type your question."
            : "The microphone is unavailable. Try again or type your question.",
      );
      setVoiceState("failed");
    }
  }

  function stopRecording() {
    if (recorderRef.current?.state === "recording") {
      setVoiceState("transcribing");
      recorderRef.current.stop();
    }
  }

  function cancelVoice() {
    if (voiceState === "requesting") {
      discardActiveRecording();
      setVoiceState("idle");
    } else if (recorderRef.current) {
      discardActiveRecording();
      setVoiceState("idle");
    } else if (voiceState === "transcribing") {
      voiceRequestRef.current?.abort();
      setRecordedAudio(null);
      setVoiceError("");
      setVoiceState("idle");
    } else {
      setRecordedAudio(null);
      setVoiceState("idle");
      setVoiceError("");
    }
  }

  function retryTranscription() {
    if (!recordedAudio || !voiceConsent) return;
    voiceConsentRef.current = true;
    void transcribeClip(recordedAudio);
  }

  const statusText = {
    retrieving: "Checking your authorized medical history…",
    analyzing: "Analyzing relevant records…",
    validating: "Validating citations before showing the answer…",
  }[progressStage];

  return (
    <Localize>
      <section
        className={`panel ai-panel${voiceModeOpen ? " ai-panel-voice-mode" : ""}`}
      >
        <header className="ai-header">
          <div className="ai-title">
            <span className="ai-avatar" aria-hidden="true">
              <Sparkles size={20} />
            </span>
            <div>
              <h2>
                {role === "pharmacy"
                  ? "Authorized history has answers."
                  : "Your history has answers."}
              </h2>
              <p>
                Ask about a previous report. Answers use records you can access,
                and medical claims cite their source document and page.
              </p>
            </div>
          </div>
          <div className="ai-header-actions">
            {!voiceModeOpen && (
              <Button
                type="button"
                variant="outline"
                size="small"
                disabled={disabled || !target}
                onClick={() => void openVoiceConversation()}
                aria-label="Open voice conversation mode"
              >
                <AudioLines size={16} /> Voice conversation
              </Button>
            )}
            <details className="ai-settings">
              <summary aria-label="Voice and language settings">
                <Settings2 size={17} /> Settings
              </summary>
              <div className="ai-settings-panel">
                <label>
                  Answer language
                  <select
                    value={language}
                    aria-label="Answer language"
                    onChange={(event) =>
                      setLanguage(event.target.value as AnswerLanguage)
                    }
                  >
                    <option value="Auto">Detect automatically</option>
                    <option value="English">English</option>
                    <option value="Bangla">বাংলা</option>
                  </select>
                </label>
                <label className="ai-toggle">
                  <input
                    type="checkbox"
                    checked={voiceSettings.enabled}
                    onChange={(event) => {
                      setVoiceSettings((settings) => ({
                        ...settings,
                        enabled: event.target.checked,
                        autoPlay: event.target.checked
                          ? settings.autoPlay
                          : false,
                      }));
                      if (!event.target.checked) stopSpeechPlayback();
                    }}
                  />
                  Enable local voice responses
                </label>
                <label className="ai-toggle">
                  <input
                    type="checkbox"
                    checked={voiceSettings.autoPlay}
                    disabled={!voiceSettings.enabled}
                    onChange={(event) =>
                      setVoiceSettings((settings) => ({
                        ...settings,
                        autoPlay: event.target.checked,
                      }))
                    }
                  />
                  Automatically speak new answers
                </label>
                <label>
                  Local voice
                  <select
                    value={voiceSettings.voiceURI}
                    aria-label="Local voice"
                    disabled={
                      !voiceSettings.enabled || availableVoices.length === 0
                    }
                    onChange={(event) =>
                      setVoiceSettings((settings) => ({
                        ...settings,
                        voiceURI: event.target.value,
                      }))
                    }
                  >
                    <option value="">Automatic by answer language</option>
                    {availableVoices.map((voice) => (
                      <option key={voice.voiceURI} value={voice.voiceURI}>
                        {voice.name} ({voice.lang})
                        {voice.localService ? "" : " · Browser"}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Speaking speed: {voiceSettings.rate.toFixed(2)}×
                  <input
                    type="range"
                    min="0.75"
                    max="1.25"
                    step="0.05"
                    value={voiceSettings.rate}
                    disabled={!voiceSettings.enabled}
                    onChange={(event) =>
                      setVoiceSettings((settings) => ({
                        ...settings,
                        rate: Number(event.target.value),
                      }))
                    }
                  />
                </label>
                <small>
                  Only device-local voices are prioritized first. Bengali
                  availability and pronunciation depend on voices installed on
                  this device.
                </small>
                {!speechSupported && (
                  <small role="status">
                    Speech playback is not supported by this browser.
                  </small>
                )}
              </div>
            </details>
            <Button
              type="button"
              variant="outline"
              size="small"
              disabled={!messages.length && !busy}
              onClick={() => setClearConfirmation(true)}
            >
              <Trash2 size={15} /> Clear
            </Button>
          </div>
        </header>

        {aiPermissionMissing && (
          <div className="notice">
            AI clinical memory is not part of your current permission for this
            patient. Ask the patient to approve the “query medical history”
            capability when they approve your access.
          </div>
        )}
        {role === "pharmacy" && (
          <div className="notice">
            Historical lookup only. The assistant does not diagnose, recommend,
            prescribe, or approve medicines.
          </div>
        )}

        {voiceModeOpen ? (
          <VoiceConversationPanel
            phase={voicePhase}
            durationSeconds={voiceDuration}
            micLevel={micLevel}
            waveformBins={waveformBins}
            muted={micMuted}
            paused={voicePaused}
            voiceInputAvailable={voiceInputAvailable}
            voiceConsent={voiceConsent}
            language={language}
            progressStage={progressStage}
            streamingText={streamingText}
            liveTranscript={liveTranscript}
            errorMessage={voiceSessionError}
            speechNotice={speechNotice}
            messages={messages}
            canRetryTurn={Boolean(lastFailedVoiceClip && voiceConsent)}
            onGrantConsentAndStart={() => void handleGrantVoiceConsentAndStart()}
            onRetryMic={() => void startVoiceAudioPipeline()}
            onToggleMute={toggleVoiceMute}
            onTogglePause={toggleVoicePause}
            onInterrupt={() => interruptVoiceAi("listening")}
            onFinishSpeaking={() => {
              vadRef.current?.commitCurrent();
            }}
            onRestart={() => void restartVoiceConversation()}
            onSwitchToText={closeVoiceConversation}
            onEndConversation={closeVoiceConversation}
            onRetryTurn={() => {
              if (lastFailedVoiceClip)
                void processVoiceUtterance(lastFailedVoiceClip);
            }}
            onLanguageChange={(nextLang) => setLanguage(nextLang)}
          />
        ) : (
          <>
            <div
              className="chat-thread"
              ref={scrollRef}
              role="log"
              aria-live="polite"
            >
              {messages.length === 0 && (
                <div className="chat-empty">
                  <Sparkles size={22} />
                  <h3>Start with a question about your records</h3>
                  <p>
                    Greetings and questions about how ShebaMed works are
                    answered without searching your medical history.
                  </p>
                  <div className="suggestions">
                    {suggestions.map((example) => (
                      <button
                        type="button"
                        key={example}
                        onClick={() =>
                          void submitQuestion(translate(example, locale))
                        }
                        disabled={disabled || busy || !target}
                      >
                        {example}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {messages.map((message, index) => (
                <article
                  className={`chat-message ${message.role}${
                    message.error ? " is-error" : ""
                  }`}
                  key={message.id}
                >
                  <header className="chat-message-header">
                    <span className={`chat-message-avatar ${message.role}`}>
                      {message.role === "assistant" ? (
                        <Sparkles size={15} />
                      ) : (
                        "You"
                      )}
                    </span>
                    <strong>
                      {message.role === "assistant"
                        ? "ShebaMed Assistant"
                        : "You"}
                    </strong>
                    <time
                      dateTime={new Date(message.createdAt).toISOString()}
                    >
                      {messageTime(message.createdAt)}
                    </time>
                  </header>
                  {message.error && (
                    <span className="chat-error-tag">
                      <AlertTriangle size={14} /> Request failed
                    </span>
                  )}
                  <p
                    className={
                      message.role === "user"
                        ? "medical-content"
                        : "assistant-answer"
                    }
                    translate="no"
                  >
                    {message.text}
                  </p>
                  {!!message.pendingDocuments && (
                    <div className="notice chat-notice">
                      {locale === "bn"
                        ? `${message.pendingDocuments}টি নথি এখনও প্রক্রিয়াধীন, তাই এই ইতিহাস অসম্পূর্ণ হতে পারে।`
                        : `${message.pendingDocuments} document${
                            message.pendingDocuments === 1 ? " is" : "s are"
                          } still processing, so this history may be incomplete.`}
                    </div>
                  )}
                  {!!message.sources?.length && (
                    <div className="chat-sources">
                      {message.sources.map((source, sourceIndex) => {
                        const hasOriginal =
                          /^\/api\/records\/[^/]+\/file(?:\?|$)/.test(
                            source.url,
                          );
                        return (
                          <div
                            className="citation"
                            key={`${source.documentId}:${source.page}:${sourceIndex}`}
                          >
                            <strong>
                              <FileText size={14} />{" "}
                              <span translate="no">{source.filename}</span>
                              {source.page === null
                                ? " · Record entry"
                                : ` · Page ${source.page}`}
                            </strong>
                            <small>
                              {date(source.reportDate)} · Uploaded{" "}
                              {formatUploadTime(source.uploadedAt) ??
                                "date not available"}{" "}
                              · {label(source.category)} ·{" "}
                              {label(source.verification)}
                              {source.documentSource ===
                              "TELEMEDICINE_PRESCRIPTION"
                                ? " · Doctor-issued prescription"
                                : ""}
                              {source.organizationName
                                ? ` · ${
                                    source.documentSource || "Pharmacy record"
                                  }: ${source.organizationName}`
                                : ""}
                            </small>
                            <blockquote className="medical-content">
                              {source.quote}
                            </blockquote>
                            <div className="citation-actions">
                              {hasOriginal ? (
                                <>
                                  {source.recordUrl && (
                                    <a href={source.recordUrl}>
                                      Open medical record
                                    </a>
                                  )}
                                  <a
                                    href={
                                      source.url +
                                      (source.page === null
                                        ? ""
                                        : `#page=${source.page}`)
                                    }
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    Open original report{" "}
                                    <ArrowUpRight size={14} />
                                  </a>
                                  <a href={originalFileUrl(source.documentId)}>
                                    Download original document
                                  </a>
                                </>
                              ) : (
                                <a href={source.recordUrl ?? source.url}>
                                  Open digital record <ArrowUpRight size={14} />
                                </a>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {message.role === "assistant" && !message.error && (
                    <div className="chat-message-actions">
                      <Button
                        type="button"
                        variant="outline"
                        size="small"
                        onClick={() => void copyAnswer(message)}
                        aria-label="Copy answer"
                      >
                        <Copy size={14} /> Copy
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="small"
                        onClick={() =>
                          speakSingleMessage(
                            message.text,
                            message.language ?? "English",
                          )
                        }
                        disabled={
                          !voiceSettings.enabled ||
                          (!ttsAvailable && !availableVoices.length)
                        }
                        aria-label="Play answer aloud"
                      >
                        <Volume2 size={14} /> Play
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="small"
                        onClick={() => regenerateAnswer(index)}
                        disabled={busy || disabled || !target}
                        aria-label="Regenerate answer using current records"
                      >
                        <RotateCcw size={14} /> Regenerate
                      </Button>
                    </div>
                  )}
                </article>
              ))}
              {busy && (
                <div className="chat-message assistant" aria-live="polite">
                  <span className="chat-loading">
                    <Loader2 size={15} className="spin" /> {statusText}
                  </span>
                </div>
              )}
            </div>

            {failedRequest && (
              <div className="error chat-retry" role="status">
                <span>
                  {failedRequest.cancelled
                    ? "Request cancelled."
                    : "The last question could not be completed."}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="small"
                  onClick={retryFailedRequest}
                  disabled={busy || disabled || !target}
                >
                  <RotateCcw size={15} /> Retry
                </Button>
              </div>
            )}
            {copyStatus && (
              <p className="ai-inline-status" role="status">
                {copyStatus}
              </p>
            )}

            {speechState !== "idle" && (
              <div
                className="ai-speech-controls"
                role="group"
                aria-label="Speech playback controls"
              >
                <span aria-live="polite">
                  {speechState === "playing"
                    ? "Speaking answer"
                    : "Speech paused"}
                </span>
                {speechState === "playing" ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="small"
                    onClick={() => {
                      speechPausedRef.current = true;
                      externalAudioRef.current?.pause();
                      window.speechSynthesis.pause();
                      setSpeechState("paused");
                    }}
                  >
                    <Pause size={14} /> Pause
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="small"
                    onClick={() => {
                      speechPausedRef.current = false;
                      void externalAudioRef.current?.play().catch(() => {});
                      window.speechSynthesis.resume();
                      setSpeechState("playing");
                    }}
                  >
                    <Play size={14} /> Resume
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="small"
                  onClick={stopSpeechPlayback}
                >
                  <Square size={13} /> Stop
                </Button>
              </div>
            )}

            <form className="chat-composer" onSubmit={submitForm}>
              <div className="chat-input">
                <textarea
                  ref={questionRef}
                  id="question"
                  name="question"
                  value={question}
                  onChange={(event) => setQuestion(event.target.value)}
                  onKeyDown={handleQuestionKeyDown}
                  disabled={disabled || busy || !target}
                  required
                  maxLength={1000}
                  rows={3}
                  aria-label="Ask a question about your medical history"
                  placeholder="Ask about your medical history…"
                />
                <div className="chat-input-actions">
                  <Button
                    type="button"
                    variant="outline"
                    className="ai-composer-voice-btn"
                    disabled={disabled || busy || !target}
                    aria-label="Start voice conversation"
                    title="Start voice conversation"
                    onClick={() => void openVoiceConversation()}
                  >
                    <Mic size={18} />
                    <span className="ai-voice-btn-label">Voice</span>
                  </Button>
                  {busy ? (
                    <Button
                      type="button"
                      variant="outline"
                      aria-label="Cancel answer generation"
                      onClick={() => activeRequestRef.current?.abort()}
                    >
                      <Square size={16} /> Cancel
                    </Button>
                  ) : (
                    <Button disabled={disabled || !target || !question.trim()}>
                      <Send size={18} />
                      <span className="sr-only">Send question</span>
                    </Button>
                  )}
                </div>
              </div>
              <small className="ai-keyboard-hint">
                Enter to send · Shift+Enter for a new line
              </small>

              <div className="ai-voice-input">
                {voiceInputAvailable ? (
                  <>
                    <label className="ai-consent">
                      <input
                        type="checkbox"
                        checked={voiceConsent}
                        disabled={
                          voiceState === "requesting" ||
                          voiceState === "recording" ||
                          voiceState === "transcribing"
                        }
                        onChange={(event) => {
                          voiceConsentRef.current = event.target.checked;
                          setVoiceConsent(event.target.checked);
                        }}
                      />
                      <span>
                        I consent to send this recording to Groq for
                        transcription. Groq may retain inference data for up to
                        30 days for reliability and abuse monitoring unless Zero
                        Data Retention is enabled. ShebaMed does not store raw
                        audio.
                      </span>
                    </label>
                    <div className="ai-voice-actions">
                      {voiceState === "idle" || voiceState === "failed" ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="small"
                          disabled={
                            disabled || busy || !target || !voiceConsent
                          }
                          onClick={() => void startRecording()}
                        >
                          <Mic size={15} />{" "}
                          {recordedAudio ? "Record again" : "Start voice input"}
                        </Button>
                      ) : voiceState === "recording" ? (
                        <>
                          <span
                            className="ai-recording-indicator"
                            role="status"
                            aria-live="polite"
                          >
                            <span /> Recording · {recordingSeconds}s
                          </span>
                          <Button
                            type="button"
                            size="small"
                            onClick={stopRecording}
                          >
                            <Square size={13} /> Stop and transcribe
                          </Button>
                        </>
                      ) : (
                        <span className="chat-loading" role="status">
                          <Loader2 size={14} className="spin" />
                          {voiceState === "requesting"
                            ? "Waiting for microphone permission…"
                            : "Transcribing securely…"}
                        </span>
                      )}
                      {voiceState !== "idle" && (
                        <Button
                          type="button"
                          variant="outline"
                          size="small"
                          onClick={cancelVoice}
                        >
                          <X size={14} /> Cancel
                        </Button>
                      )}
                      {voiceState === "failed" && recordedAudio && (
                        <Button
                          type="button"
                          variant="outline"
                          size="small"
                          disabled={!voiceConsent}
                          onClick={retryTranscription}
                        >
                          <RotateCcw size={14} /> Retry transcription
                        </Button>
                      )}
                    </div>
                  </>
                ) : (
                  <p className="ai-voice-unavailable">
                    Voice input is not enabled. Type your question; a server
                    operator must complete the privacy review and enable Groq
                    transcription first.
                  </p>
                )}
                {voiceError && (
                  <p className="ai-voice-error" role="alert">
                    {voiceError}
                  </p>
                )}
              </div>
            </form>
          </>
        )}

        <div className="ai-trust-note">
          <ShieldCheck size={16} />
          <p>
            History retrieval, not diagnosis or treatment advice. Verify against
            original reports. Patient confirmations are not clinician
            verification.
          </p>
        </div>
        {clearConfirmation && (
          <div className="ai-confirm-backdrop">
            <section
              className="ai-confirm-dialog"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="clear-conversation-title"
              aria-describedby="clear-conversation-description"
            >
              <h3 id="clear-conversation-title">Clear this conversation?</h3>
              <p id="clear-conversation-description">
                This removes the messages from this page. Conversation text is
                not saved as a chat history on the server.
              </p>
              <div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setClearConfirmation(false)}
                >
                  Keep conversation
                </Button>
                <Button type="button" onClick={clearConversation}>
                  Clear conversation
                </Button>
              </div>
            </section>
          </div>
        )}
      </section>
    </Localize>
  );
}
