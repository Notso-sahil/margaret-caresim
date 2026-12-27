import { useCallback, useEffect, useRef, useState } from "react";
import { LiveServerToolCall } from "@google/genai";
import { GenAILiveClient } from "../lib/genai-live-client";
import { AudioRecorder } from "../lib/audio-recorder";
import { AudioStreamer } from "../lib/audio-streamer";
import { audioContext } from "../lib/utils";
import VolMeterWorket from "../lib/worklets/vol-meter";
import {
  buildMargaretLiveConfig,
  INITIAL_RESIDENT_STATE,
  MARGARET_LIVE_MODEL,
} from "../config/margaretPersona";
import {
  DetectedApproach,
  DistressSeverity,
  EvaluationReport,
  ResidentStateSnapshot,
  TranscriptEntry,
} from "../types";
import {
  detectStudentDistress,
  FACILITATOR_HANDOFF_MESSAGE,
  speakFacilitatorHandoff,
} from "../utils/distressGuard";

export type SessionPhase =
  | "IDLE"
  | "LIVE"
  | "PAUSED_ESCALATED"
  | "EVALUATING"
  | "SUMMARY";

export type VoiceMode = "gemini_live" | "standard_fallback";

export type EscalationState = {
  triggered: boolean;
  reason: string;
  severity: DistressSeverity;
  source:
    | "model_tool"
    | "deterministic_guard"
    | "fallback_model"
    | "manual_pause";
  timestamp: string;
};

export type BackendHealth = {
  status: "checking" | "ready" | "missing_key" | "offline";
  message: string;
  liveModel?: string;
  textModel?: string;
};

type TokenResponse = {
  mode: "ephemeral_token" | "local_dev_fallback";
  token: string;
  model?: string;
  apiVersion?: string;
  note?: string;
};

type FallbackTurnResponse = {
  reply: string;
  trustScore: number;
  agitationLevel: number;
  detectedApproach: DetectedApproach;
  memoryAnchor: string;
  escalate: boolean;
  escalationReason: string;
};

// Minimal Web Speech API types for CRA TypeScript compatibility
interface BrowserSpeechRecognitionEvent extends Event {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      0: { transcript: string };
    };
  };
}

interface BrowserSpeechRecognitionErrorEvent extends Event {
  error: string;
}

interface BrowserSpeechRecognition extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
}

type SpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

const API_BASE_URL =
  process.env.REACT_APP_API_BASE_URL || "http://localhost:4000";

const DETERMINISTIC_GUARD_DELAY_MS = 1500;
const MODEL_ESCALATION_STOP_FALLBACK_MS = 8000;

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") {
    return null;
  }
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function clampMetric(value: unknown, fallback: number): number {
  const num = Number(value);
  if (Number.isNaN(num)) {
    return fallback;
  }
  return Math.max(0, Math.min(100, Math.round(num)));
}

function createEntryId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function appendStreamChunk(prev: string, chunk: string): string {
  if (!prev) {
    return chunk;
  }
  if (!chunk) {
    return prev;
  }
  // Preserve word boundaries without splitting sub-word fragments or punctuation
  if (
    /\s$/.test(prev) ||
    /^\s/.test(chunk) ||
    /^[,.;:!?'’”)\]]/.test(chunk) ||
    /[([{"'‘“-]$/.test(prev)
  ) {
    return `${prev}${chunk}`.replace(/\s+/g, " ");
  }
  return `${prev} ${chunk}`.replace(/\s+/g, " ");
}

const ANCHOR_STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "after",
  "afterward",
  "afterwards",
  "for",
  "in",
  "of",
  "on",
  "promised",
  "the",
  "to",
  "with",
]);

function anchorTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !ANCHOR_STOPWORDS.has(w));
}

function mergeMemoryAnchor(prev: string[], rawAnchor: string): string[] {
  const incomingLower = rawAnchor.toLowerCase();
  const incomingTokens = anchorTokens(rawAnchor);

  const isSubset = (smaller: string[], larger: string[]) =>
    smaller.length > 0 && smaller.every((t) => larger.includes(t));

  let replaced = false;
  const next: string[] = [];

  for (const existing of prev) {
    const existingLower = existing.toLowerCase();
    if (existingLower === incomingLower) {
      return prev;
    }
    const existingTokens = anchorTokens(existing);

    // Existing anchor already covers everything in the new anchor — skip duplicate
    if (isSubset(incomingTokens, existingTokens)) {
      return prev;
    }
    // New anchor is a fuller version of an existing anchor — replace the shorter pill
    if (isSubset(existingTokens, incomingTokens)) {
      if (!replaced) {
        next.push(rawAnchor);
        replaced = true;
      }
      continue;
    }
    next.push(existing);
  }

  if (!replaced) {
    next.push(rawAnchor);
  }
  return next;
}

function speakMargaretTTS(text: string): Promise<void> {
  return new Promise((resolve) => {
    if (
      typeof window === "undefined" ||
      typeof window.speechSynthesis === "undefined" ||
      typeof SpeechSynthesisUtterance === "undefined"
    ) {
      resolve();
      return;
    }

    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = "en-AU";
      utterance.rate = 0.92;
      utterance.pitch = 0.96;

      const voices = window.speechSynthesis.getVoices();
      const preferredVoice =
        voices.find((v) => v.lang.toLowerCase().startsWith("en-au")) ||
        voices.find((v) => v.lang.toLowerCase().startsWith("en-gb")) ||
        voices.find((v) => v.lang.toLowerCase().startsWith("en"));
      if (preferredVoice) {
        utterance.voice = preferredVoice;
      }

      utterance.onend = () => resolve();
      utterance.onerror = () => resolve();
      window.speechSynthesis.speak(utterance);
    } catch (_err) {
      resolve();
    }
  });
}

export function useMargaretSession() {
  const [phase, setPhase] = useState<SessionPhase>("IDLE");
  const [voiceMode, setVoiceModeState] = useState<VoiceMode>("gemini_live");
  const [connected, setConnected] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isThinking, setIsThinking] = useState(false);
  const [inputVolume, setInputVolume] = useState(0);
  const [outputVolume, setOutputVolume] = useState(0);

  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [liveUserPartial, setLiveUserPartial] = useState("");
  const [liveMargaretPartial, setLiveMargaretPartial] = useState("");

  const [trustScore, setTrustScore] = useState<number>(
    INITIAL_RESIDENT_STATE.trustScore
  );
  const [agitationLevel, setAgitationLevel] = useState<number>(
    INITIAL_RESIDENT_STATE.agitationLevel
  );
  const [detectedApproach, setDetectedApproach] = useState<DetectedApproach>(
    INITIAL_RESIDENT_STATE.detectedApproach
  );
  const [memoryAnchors, setMemoryAnchors] = useState<string[]>([]);
  const [stateHistory, setStateHistory] = useState<ResidentStateSnapshot[]>([]);
  const [escalation, setEscalation] = useState<EscalationState | null>(null);
  const [evaluation, setEvaluation] = useState<EvaluationReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [backendHealth, setBackendHealth] = useState<BackendHealth>({
    status: "checking",
    message: "Checking backend...",
  });

  const refreshBackendHealth = useCallback(async () => {
    setBackendHealth({
      status: "checking",
      message: "Checking backend...",
    });
    try {
      const res = await fetch(`${API_BASE_URL}/api/health`);
      if (!res.ok) {
        setBackendHealth({
          status: "offline",
          message: `Backend error (${res.status})`,
        });
        return;
      }
      const data = await res.json();
      if (!data.apiKeyConfigured) {
        setBackendHealth({
          status: "missing_key",
          message: "GEMINI_API_KEY missing in .env",
          liveModel: data.liveModel,
          textModel: data.textModel,
        });
        return;
      }
      setBackendHealth({
        status: "ready",
        message: "Backend ready",
        liveModel: data.liveModel,
        textModel: data.textModel,
      });
    } catch (_err) {
      setBackendHealth({
        status: "offline",
        message: "Backend offline — run npm run server",
      });
    }
  }, []);

  useEffect(() => {
    void refreshBackendHealth();
  }, [refreshBackendHealth]);

  const speechRecognitionSupported = Boolean(getSpeechRecognitionCtor());

  // Live audio & transport refs (preserving existing AudioRecorder + AudioStreamer)
  const liveClientRef = useRef<GenAILiveClient | null>(null);
  const audioRecorderRef = useRef<AudioRecorder | null>(null);
  const audioStreamerRef = useRef<AudioStreamer | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);

  // Mutable sync refs for event handlers and timers
  const phaseRef = useRef<SessionPhase>(phase);
  const isMutedRef = useRef<boolean>(isMuted);
  const transcriptRef = useRef<TranscriptEntry[]>(transcript);
  const trustScoreRef = useRef<number>(trustScore);
  const agitationLevelRef = useRef<number>(agitationLevel);
  const memoryAnchorsRef = useRef<string[]>(memoryAnchors);
  const stateHistoryRef = useRef<ResidentStateSnapshot[]>(stateHistory);
  const escalationRef = useRef<EscalationState | null>(escalation);

  const userDraftRef = useRef<string>("");
  const margaretDraftRef = useRef<string>("");
  const forceMutedOutputRef = useRef<boolean>(false);
  const pendingModelEscalationRef = useRef<boolean>(false);
  const liveSetupCompleteRef = useRef<boolean>(false);
  const sentInitialGreetingRef = useRef<boolean>(false);
  const intentionalCloseRef = useRef<boolean>(false);
  const distressGuardTimerRef = useRef<number | null>(null);
  const modelEscalationFallbackTimerRef = useRef<number | null>(null);
  const fallbackTurnInFlightRef = useRef<boolean>(false);
  const fallbackRestartTimerRef = useRef<number | null>(null);

  phaseRef.current = phase;
  isMutedRef.current = isMuted;
  transcriptRef.current = transcript;
  trustScoreRef.current = trustScore;
  agitationLevelRef.current = agitationLevel;
  memoryAnchorsRef.current = memoryAnchors;
  stateHistoryRef.current = stateHistory;
  escalationRef.current = escalation;

  const setVoiceMode = useCallback((mode: VoiceMode) => {
    if (phaseRef.current === "IDLE") {
      setVoiceModeState(mode);
    }
  }, []);

  const clearSafetyTimers = useCallback(() => {
    if (distressGuardTimerRef.current !== null) {
      window.clearTimeout(distressGuardTimerRef.current);
      distressGuardTimerRef.current = null;
    }
    if (modelEscalationFallbackTimerRef.current !== null) {
      window.clearTimeout(modelEscalationFallbackTimerRef.current);
      modelEscalationFallbackTimerRef.current = null;
    }
  }, []);

  const appendTranscript = useCallback(
    (speaker: TranscriptEntry["speaker"], rawText: string) => {
      const text = rawText.trim();
      if (!text) {
        return;
      }
      const entry: TranscriptEntry = {
        id: createEntryId(),
        speaker,
        text,
        timestamp: new Date().toISOString(),
      };
      setTranscript((prev) => {
        const last = prev[prev.length - 1];
        // Prevent duplicate consecutive emissions (e.g., repeated final transcription events)
        if (
          last &&
          last.speaker === speaker &&
          last.text.toLowerCase() === text.toLowerCase()
        ) {
          return prev;
        }
        const next = [...prev, entry];
        transcriptRef.current = next;
        return next;
      });
    },
    []
  );

  const applyResidentStateUpdate = useCallback(
    (args: {
      trustScore?: unknown;
      agitationLevel?: unknown;
      detectedApproach?: unknown;
      memoryAnchor?: unknown;
    }) => {
      const nextTrust = clampMetric(args.trustScore, trustScoreRef.current);
      const nextAgitation = clampMetric(
        args.agitationLevel,
        agitationLevelRef.current
      );

      const validApproaches: DetectedApproach[] = [
        "patient_respectful",
        "neutral",
        "rushed_forceful",
        "distressed_student",
      ];
      const nextApproach: DetectedApproach = validApproaches.includes(
        args.detectedApproach as DetectedApproach
      )
        ? (args.detectedApproach as DetectedApproach)
        : "neutral";

      const rawAnchor =
        typeof args.memoryAnchor === "string" ? args.memoryAnchor.trim() : "";

      trustScoreRef.current = nextTrust;
      agitationLevelRef.current = nextAgitation;
      setTrustScore(nextTrust);
      setAgitationLevel(nextAgitation);
      setDetectedApproach(nextApproach);

      if (rawAnchor) {
        setMemoryAnchors((prev) => {
          const next = mergeMemoryAnchor(prev, rawAnchor);
          if (next === prev) {
            return prev;
          }
          memoryAnchorsRef.current = next;
          return next;
        });
      }

      const snapshot: ResidentStateSnapshot = {
        timestamp: new Date().toISOString(),
        trustScore: nextTrust,
        agitationLevel: nextAgitation,
        detectedApproach: nextApproach,
        ...(rawAnchor ? { memoryAnchor: rawAnchor } : {}),
      };

      setStateHistory((prev) => {
        const next = [...prev, snapshot];
        stateHistoryRef.current = next;
        return next;
      });
    },
    []
  );

  const stopFallbackRecognition = useCallback(() => {
    if (fallbackRestartTimerRef.current !== null) {
      window.clearTimeout(fallbackRestartTimerRef.current);
      fallbackRestartTimerRef.current = null;
    }
    const existing = recognitionRef.current;
    if (existing) {
      recognitionRef.current = null;
      existing.onstart = null;
      existing.onresult = null;
      existing.onerror = null;
      existing.onend = null;
      try {
        existing.abort();
      } catch (_err) {
        // Ignore abort race
      }
    }
  }, []);

  const stopLiveCaptureAndAudio = useCallback(
    (stopPlayback: boolean) => {
      if (audioRecorderRef.current) {
        audioRecorderRef.current.stop();
        audioRecorderRef.current = null;
      }
      stopFallbackRecognition();
      if (stopPlayback) {
        audioStreamerRef.current?.stop();
        if (typeof window !== "undefined" && window.speechSynthesis) {
          window.speechSynthesis.cancel();
        }
        setIsSpeaking(false);
      }
      setIsListening(false);
      setInputVolume(0);
    },
    [stopFallbackRecognition]
  );

  const disconnectLiveClient = useCallback(() => {
    intentionalCloseRef.current = true;
    liveSetupCompleteRef.current = false;
    if (liveClientRef.current) {
      liveClientRef.current.disconnect();
      liveClientRef.current = null;
    }
    setConnected(false);
  }, []);

  /**
   * Forces immediate PAUSED_ESCALATED state from the deterministic client-side
   * distress guard if the model has not escalated within 1.5 seconds.
   */
  const triggerDeterministicEscalation = useCallback(
    async (reason: string, severity: DistressSeverity) => {
      if (
        escalationRef.current?.triggered ||
        phaseRef.current === "PAUSED_ESCALATED" ||
        phaseRef.current === "EVALUATING" ||
        phaseRef.current === "SUMMARY"
      ) {
        return;
      }

      clearSafetyTimers();
      forceMutedOutputRef.current = true;
      pendingModelEscalationRef.current = false;

      const esc: EscalationState = {
        triggered: true,
        reason,
        severity,
        source: "deterministic_guard",
        timestamp: new Date().toISOString(),
      };
      escalationRef.current = esc;
      setEscalation(esc);
      setDetectedApproach("distressed_student");
      setPhase("PAUSED_ESCALATED");
      phaseRef.current = "PAUSED_ESCALATED";

      // Mute Margaret immediately and halt microphone / recognition
      stopLiveCaptureAndAudio(true);
      disconnectLiveClient();

      appendTranscript("Facilitator", FACILITATOR_HANDOFF_MESSAGE);
      setIsSpeaking(true);
      await speakFacilitatorHandoff(FACILITATOR_HANDOFF_MESSAGE);
      setIsSpeaking(false);
    },
    [
      appendTranscript,
      clearSafetyTimers,
      disconnectLiveClient,
      stopLiveCaptureAndAudio,
    ]
  );

  /**
   * Completes a model-initiated escalation after the AI facilitator finishes speaking.
   */
  const finalizeModelEscalation = useCallback(() => {
    if (!pendingModelEscalationRef.current) {
      return;
    }
    pendingModelEscalationRef.current = false;
    clearSafetyTimers();
    setPhase("PAUSED_ESCALATED");
    phaseRef.current = "PAUSED_ESCALATED";
    stopLiveCaptureAndAudio(false);
    disconnectLiveClient();
  }, [clearSafetyTimers, disconnectLiveClient, stopLiveCaptureAndAudio]);

  /**
   * Schedules the 1.5s deterministic safety net whenever a finalized student
   * transcript contains acute distress cues.
   */
  const scheduleDistressGuardCheck = useCallback(
    (finalStudentText: string) => {
      if (escalationRef.current?.triggered || pendingModelEscalationRef.current) {
        return;
      }
      const check = detectStudentDistress(finalStudentText);
      if (!check.triggered) {
        return;
      }

      if (distressGuardTimerRef.current !== null) {
        window.clearTimeout(distressGuardTimerRef.current);
      }

      distressGuardTimerRef.current = window.setTimeout(() => {
        distressGuardTimerRef.current = null;
        if (
          !escalationRef.current?.triggered &&
          !pendingModelEscalationRef.current &&
          phaseRef.current === "LIVE"
        ) {
          void triggerDeterministicEscalation(check.reason, check.severity);
        }
      }, DETERMINISTIC_GUARD_DELAY_MS);
    },
    [triggerDeterministicEscalation]
  );

  const flushUserDraft = useCallback(() => {
    const finalized = userDraftRef.current.trim();
    if (!finalized) {
      return;
    }
    userDraftRef.current = "";
    setLiveUserPartial("");
    appendTranscript("Student", finalized);
    scheduleDistressGuardCheck(finalized);
  }, [appendTranscript, scheduleDistressGuardCheck]);

  const flushMargaretDraft = useCallback(() => {
    const finalized = margaretDraftRef.current.trim();
    if (!finalized) {
      return;
    }
    margaretDraftRef.current = "";
    setLiveMargaretPartial("");
    const speaker = pendingModelEscalationRef.current
      ? "Facilitator"
      : "Margaret";
    appendTranscript(speaker, finalized);
  }, [appendTranscript]);

  // -------------------------------------------------------------------------
  // Primary Engine: Gemini Live Voice (WebSocket + existing PCM worklets)
  // -------------------------------------------------------------------------
  const startGeminiLiveSession = useCallback(async () => {
    const tokenRes = await fetch(`${API_BASE_URL}/api/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });

    if (!tokenRes.ok) {
      const errBody = await tokenRes.json().catch(() => ({}));
      throw new Error(
        errBody.error ||
          `Failed to obtain session token from backend (${tokenRes.status}).`
      );
    }

    const tokenData: TokenResponse = await tokenRes.json();
    if (!tokenData.token) {
      throw new Error("Backend did not return a valid Gemini Live token.");
    }

    // Initialize existing AudioStreamer + VolMeterWorket once
    if (!audioStreamerRef.current) {
      const outCtx = await audioContext({ id: "audio-out" });
      audioStreamerRef.current = new AudioStreamer(outCtx);
      await audioStreamerRef.current.addWorklet(
        "vumeter-out",
        VolMeterWorket,
        (ev: MessageEvent) => {
          setOutputVolume(ev.data.volume);
        }
      );
    }
    audioStreamerRef.current.onComplete = () => {
      setIsSpeaking(false);
    };
    await audioStreamerRef.current.resume();

    intentionalCloseRef.current = false;
    liveSetupCompleteRef.current = false;
    sentInitialGreetingRef.current = false;

    const client = new GenAILiveClient({
      apiKey: tokenData.token,
      httpOptions: {
        apiVersion: tokenData.apiVersion || "v1beta",
      },
    });
    liveClientRef.current = client;

    const maybeSendInitialGreeting = () => {
      if (
        sentInitialGreetingRef.current ||
        intentionalCloseRef.current ||
        !liveSetupCompleteRef.current ||
        !client.session ||
        transcriptRef.current.length > 0 ||
        liveClientRef.current !== client
      ) {
        return;
      }
      sentInitialGreetingRef.current = true;
      client.send(
        [
          {
            text: "The student has just walked into your room for your morning shower. Greet them briefly in 1-2 short natural sentences as Margaret, gently mentioning it's chilly and you're reluctant to go in for a shower.",
          },
        ],
        true
      );
    };

    client.on("setupcomplete", () => {
      liveSetupCompleteRef.current = true;
      maybeSendInitialGreeting();
    });

    client.on("open", async () => {
      setConnected(true);

      try {
        const recorder = new AudioRecorder(16000);
        audioRecorderRef.current = recorder;

        recorder.on("data", (base64Pcm: string) => {
          if (
            !isMutedRef.current &&
            phaseRef.current === "LIVE" &&
            liveSetupCompleteRef.current &&
            !pendingModelEscalationRef.current &&
            liveClientRef.current === client
          ) {
            client.sendRealtimeInput([
              {
                mimeType: `audio/pcm;rate=${recorder.actualSampleRate}`,
                data: base64Pcm,
              },
            ]);
          }
        });

        recorder.on("volume", (vol: number) => {
          setInputVolume(isMutedRef.current ? 0 : vol);
        });

        await recorder.start();
        // If WebSocket closed while microphone was initializing, do not enter LIVE
        if (intentionalCloseRef.current || liveClientRef.current !== client) {
          recorder.stop();
          return;
        }
        setPhase("LIVE");
        phaseRef.current = "LIVE";
        setIsListening(true);
      } catch (micErr) {
        stopLiveCaptureAndAudio(true);
        disconnectLiveClient();
        setPhase("IDLE");
        phaseRef.current = "IDLE";
        setError(
          micErr instanceof Error
            ? `Microphone access failed: ${micErr.message}`
            : "Microphone access failed."
        );
      }
    });

    client.on("audio", (data: ArrayBuffer) => {
      if (forceMutedOutputRef.current) {
        return;
      }
      setIsSpeaking(true);
      audioStreamerRef.current?.addPCM16(new Uint8Array(data));
    });

    client.on("interrupted", () => {
      audioStreamerRef.current?.stop();
      setIsSpeaking(false);
    });

    client.on("inputTranscription", (text: string, finished?: boolean) => {
      userDraftRef.current = appendStreamChunk(userDraftRef.current, text);
      setLiveUserPartial(userDraftRef.current);

      if (finished) {
        flushUserDraft();
      }
    });

    client.on("outputTranscription", (text: string, finished?: boolean) => {
      // Finalize any pending student utterance before Margaret starts replying
      if (userDraftRef.current.trim()) {
        flushUserDraft();
      }

      if (forceMutedOutputRef.current) {
        return;
      }

      margaretDraftRef.current = appendStreamChunk(
        margaretDraftRef.current,
        text
      );
      setLiveMargaretPartial(margaretDraftRef.current);

      if (finished) {
        flushMargaretDraft();
      }
    });

    client.on("turncomplete", () => {
      flushUserDraft();
      flushMargaretDraft();
      setIsSpeaking(false);

      if (pendingModelEscalationRef.current) {
        finalizeModelEscalation();
      }
    });

    client.on("toolcall", (toolCall: LiveServerToolCall) => {
      const calls = toolCall.functionCalls || [];
      if (!calls.length) {
        return;
      }

      // Immediately acknowledge every function call so Gemini Live audio never stalls
      const responses = calls.map((fc) => {
        const args = (fc.args || {}) as Record<string, unknown>;

        if (fc.name === "update_resident_state") {
          applyResidentStateUpdate({
            trustScore: args.trustScore,
            agitationLevel: args.agitationLevel,
            detectedApproach: args.detectedApproach,
            memoryAnchor: args.memoryAnchor,
          });
        } else if (fc.name === "escalate_student_distress") {
          // Model escalated in time — cancel the 1.5s deterministic guard timer
          if (distressGuardTimerRef.current !== null) {
            window.clearTimeout(distressGuardTimerRef.current);
            distressGuardTimerRef.current = null;
          }

          const reason =
            typeof args.reason === "string" && args.reason.trim()
              ? args.reason.trim()
              : "Student emotional distress detected by AI facilitator";
          const severity: DistressSeverity =
            args.severity === "high" ? "high" : "moderate";

          const esc: EscalationState = {
            triggered: true,
            reason,
            severity,
            source: "model_tool",
            timestamp: new Date().toISOString(),
          };
          escalationRef.current = esc;
          setEscalation(esc);
          setDetectedApproach("distressed_student");
          pendingModelEscalationRef.current = true;

          // Re-attribute any pre-escalation facilitator utterance from "Margaret" to "Facilitator"
          const lastIdx = transcriptRef.current.length - 1;
          if (
            lastIdx >= 0 &&
            transcriptRef.current[lastIdx].speaker === "Margaret"
          ) {
            const updated = [...transcriptRef.current];
            updated[lastIdx] = { ...updated[lastIdx], speaker: "Facilitator" };
            transcriptRef.current = updated;
            setTranscript(updated);
          }

          // Safety fallback in case turncomplete is delayed after facilitator speech
          if (modelEscalationFallbackTimerRef.current !== null) {
            window.clearTimeout(modelEscalationFallbackTimerRef.current);
          }
          modelEscalationFallbackTimerRef.current = window.setTimeout(() => {
            finalizeModelEscalation();
          }, MODEL_ESCALATION_STOP_FALLBACK_MS);
        }

        return {
          id: fc.id,
          name: fc.name,
          response: { status: "ok" },
        };
      });

      const isTelemetryOnly = calls.every(
        (fc) => fc.name === "update_resident_state"
      );
      client.sendToolResponse(
        { functionResponses: responses },
        isTelemetryOnly ? "SILENT" : undefined
      );
    });

    client.on("error", (errEvent: ErrorEvent) => {
      setError(
        errEvent.message ||
          "Gemini Live WebSocket error. Try Standard Voice Mode (Fallback)."
      );
    });

    client.on("close", (closeEvent: CloseEvent) => {
      const wasIntentional = intentionalCloseRef.current;
      liveSetupCompleteRef.current = false;
      setConnected(false);
      stopLiveCaptureAndAudio(false);

      if (!wasIntentional && phaseRef.current !== "PAUSED_ESCALATED") {
        const detail =
          closeEvent?.reason ||
          (closeEvent?.code ? `code ${closeEvent.code}` : "connection closed");
        setError(
          `Gemini Live disconnected (${detail}). You can try again or switch to Standard Voice Fallback.`
        );
      }
    });

    const ok = await client.connect(
      tokenData.model || MARGARET_LIVE_MODEL,
      buildMargaretLiveConfig()
    );

    if (!ok) {
      throw new Error(
        "Unable to connect to Gemini Live WebSocket. You can switch to Standard Voice Mode (Fallback)."
      );
    }

    // In case setupComplete fired before connect() resolved and assigned client.session
    maybeSendInitialGreeting();
  }, [
    applyResidentStateUpdate,
    disconnectLiveClient,
    finalizeModelEscalation,
    flushMargaretDraft,
    flushUserDraft,
    stopLiveCaptureAndAudio,
  ]);

  // -------------------------------------------------------------------------
  // Fallback Engine: Standard Voice Mode (Web Speech API + /api/fallback-turn)
  // -------------------------------------------------------------------------
  const startFallbackRecognition = useCallback(
    (onStudentUtterance: (text: string) => void) => {
      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) {
        return;
      }

      // Cleanly detach and abort any previous instance so stale onend events cannot race
      stopFallbackRecognition();

      const recognition = new Ctor();
      recognition.lang = "en-AU";
      recognition.continuous = true;
      recognition.interimResults = true;
      recognitionRef.current = recognition;

      recognition.onstart = () => {
        if (recognitionRef.current !== recognition) {
          return;
        }
        setIsListening(true);
      };

      recognition.onresult = (event: BrowserSpeechRecognitionEvent) => {
        if (
          recognitionRef.current !== recognition ||
          isMutedRef.current ||
          phaseRef.current !== "LIVE"
        ) {
          return;
        }
        let interim = "";
        let finalized = "";
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const piece = event.results[i][0]?.transcript || "";
          if (event.results[i].isFinal) {
            finalized += piece;
          } else {
            interim += piece;
          }
        }

        setLiveUserPartial(interim.trim());

        if (finalized.trim()) {
          setLiveUserPartial("");
          onStudentUtterance(finalized.trim());
        }
      };

      recognition.onerror = (event: BrowserSpeechRecognitionErrorEvent) => {
        if (recognitionRef.current !== recognition) {
          return;
        }
        if (
          event.error === "not-allowed" ||
          event.error === "service-not-allowed"
        ) {
          setError("Microphone permission denied for browser speech recognition.");
        }
      };

      recognition.onend = () => {
        if (recognitionRef.current !== recognition) {
          return;
        }
        // Only mark stopped if we're actually paused/muted/processing
        if (
          phaseRef.current !== "LIVE" ||
          isMutedRef.current ||
          fallbackTurnInFlightRef.current
        ) {
          setIsListening(false);
          return;
        }
        // Debounce restart cleanly to avoid Chrome rapid abort/restart flicker loops
        if (fallbackRestartTimerRef.current !== null) {
          window.clearTimeout(fallbackRestartTimerRef.current);
        }
        fallbackRestartTimerRef.current = window.setTimeout(() => {
          fallbackRestartTimerRef.current = null;
          if (
            recognitionRef.current === recognition &&
            phaseRef.current === "LIVE" &&
            !isMutedRef.current &&
            !fallbackTurnInFlightRef.current
          ) {
            try {
              recognition.start();
            } catch (_err) {
              // Ignore if already started
            }
          }
        }, 250);
      };

      try {
        recognition.start();
      } catch (_err) {
        // Ignore if already started
      }
    },
    [stopFallbackRecognition]
  );

  const sendFallbackTurn = useCallback(
    async (studentText: string) => {
      const trimmed = studentText.trim();
      if (
        !trimmed ||
        phaseRef.current !== "LIVE" ||
        fallbackTurnInFlightRef.current
      ) {
        return;
      }

      fallbackTurnInFlightRef.current = true;
      setIsThinking(true);

      // Pause recognition cleanly while sending turn and speaking reply to prevent echo
      stopFallbackRecognition();

      const historyBeforeTurn = transcriptRef.current;
      appendTranscript("Student", trimmed);

      // Run identical deterministic distress guard (1.5s window)
      const localCheck = detectStudentDistress(trimmed);
      scheduleDistressGuardCheck(trimmed);

      try {
        const res = await fetch(`${API_BASE_URL}/api/fallback-turn`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            studentMessage: trimmed,
            transcript: historyBeforeTurn,
            currentState: {
              trustScore: trustScoreRef.current,
              agitationLevel: agitationLevelRef.current,
              memoryAnchors: memoryAnchorsRef.current,
            },
          }),
        });

        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          throw new Error(
            errBody.error || `Fallback turn failed (${res.status}).`
          );
        }

        const data: FallbackTurnResponse = await res.json();

        // If deterministic guard already escalated during the request, do not speak Margaret
        if (escalationRef.current?.triggered) {
          return;
        }

        if (data.escalate) {
          clearSafetyTimers();
          const esc: EscalationState = {
            triggered: true,
            reason:
              data.escalationReason ||
              "Student emotional distress detected during fallback session",
            severity: "high",
            source: "fallback_model",
            timestamp: new Date().toISOString(),
          };
          escalationRef.current = esc;
          setEscalation(esc);
          setDetectedApproach("distressed_student");
          setPhase("PAUSED_ESCALATED");
          phaseRef.current = "PAUSED_ESCALATED";

          const handoffText = data.reply || FACILITATOR_HANDOFF_MESSAGE;
          appendTranscript("Facilitator", handoffText);
          setIsSpeaking(true);
          await speakFacilitatorHandoff(handoffText);
          setIsSpeaking(false);
          stopLiveCaptureAndAudio(false);
          return;
        }

        // Defense-in-depth: if local guard matched acute distress but model didn't escalate,
        // force deterministic escalation immediately rather than staying in character.
        if (localCheck.triggered) {
          await triggerDeterministicEscalation(
            localCheck.reason,
            localCheck.severity
          );
          return;
        }

        applyResidentStateUpdate({
          trustScore: data.trustScore,
          agitationLevel: data.agitationLevel,
          detectedApproach: data.detectedApproach,
          memoryAnchor: data.memoryAnchor,
        });

        appendTranscript("Margaret", data.reply);
        setIsSpeaking(true);
        await speakMargaretTTS(data.reply);
        setIsSpeaking(false);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Error communicating with Standard Voice fallback backend."
        );
      } finally {
        fallbackTurnInFlightRef.current = false;
        setIsThinking(false);
        if (phaseRef.current === "LIVE" && !isMutedRef.current) {
          startFallbackRecognition((utterance) => {
            void sendFallbackTurn(utterance);
          });
        }
      }
    },
    [
      appendTranscript,
      applyResidentStateUpdate,
      clearSafetyTimers,
      scheduleDistressGuardCheck,
      startFallbackRecognition,
      stopFallbackRecognition,
      stopLiveCaptureAndAudio,
      triggerDeterministicEscalation,
    ]
  );

  // -------------------------------------------------------------------------
  // Public Lifecycle Controls
  // -------------------------------------------------------------------------
  const startSession = useCallback(async () => {
    clearSafetyTimers();
    forceMutedOutputRef.current = false;
    pendingModelEscalationRef.current = false;
    fallbackTurnInFlightRef.current = false;
    userDraftRef.current = "";
    margaretDraftRef.current = "";

    setError(null);
    setEvaluation(null);
    setEscalation(null);
    escalationRef.current = null;
    setTranscript([]);
    transcriptRef.current = [];
    setLiveUserPartial("");
    setLiveMargaretPartial("");
    setIsMuted(false);
    isMutedRef.current = false;

    setTrustScore(INITIAL_RESIDENT_STATE.trustScore);
    trustScoreRef.current = INITIAL_RESIDENT_STATE.trustScore;
    setAgitationLevel(INITIAL_RESIDENT_STATE.agitationLevel);
    agitationLevelRef.current = INITIAL_RESIDENT_STATE.agitationLevel;
    setDetectedApproach(INITIAL_RESIDENT_STATE.detectedApproach);
    setMemoryAnchors([]);
    memoryAnchorsRef.current = [];

    const initialSnapshot: ResidentStateSnapshot = {
      timestamp: new Date().toISOString(),
      trustScore: INITIAL_RESIDENT_STATE.trustScore,
      agitationLevel: INITIAL_RESIDENT_STATE.agitationLevel,
      detectedApproach: INITIAL_RESIDENT_STATE.detectedApproach,
    };
    setStateHistory([initialSnapshot]);
    stateHistoryRef.current = [initialSnapshot];

    try {
      if (voiceMode === "gemini_live") {
        await startGeminiLiveSession();
      } else {
        setConnected(true);
        setPhase("LIVE");
        phaseRef.current = "LIVE";

        const openingLine =
          "Oh, hello dear... is it morning already? I hope you're not here to drag me into that freezing shower.";
        appendTranscript("Margaret", openingLine);
        setIsSpeaking(true);
        await speakMargaretTTS(openingLine);
        setIsSpeaking(false);

        if (phaseRef.current === "LIVE") {
          startFallbackRecognition((utterance) => {
            void sendFallbackTurn(utterance);
          });
        }
      }
    } catch (err) {
      stopLiveCaptureAndAudio(true);
      disconnectLiveClient();
      setPhase("IDLE");
      phaseRef.current = "IDLE";
      setError(
        err instanceof Error ? err.message : "Failed to start simulation."
      );
    }
  }, [
    appendTranscript,
    clearSafetyTimers,
    disconnectLiveClient,
    sendFallbackTurn,
    startFallbackRecognition,
    startGeminiLiveSession,
    stopLiveCaptureAndAudio,
    voiceMode,
  ]);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      isMutedRef.current = next;
      if (next) {
        setInputVolume(0);
        if (voiceMode === "standard_fallback") {
          stopFallbackRecognition();
          setIsListening(false);
        } else if (voiceMode === "gemini_live" && liveClientRef.current) {
          liveClientRef.current.sendAudioStreamEnd();
        }
      } else if (
        voiceMode === "standard_fallback" &&
        phaseRef.current === "LIVE" &&
        !fallbackTurnInFlightRef.current
      ) {
        startFallbackRecognition((utterance) => {
          void sendFallbackTurn(utterance);
        });
      }
      return next;
    });
  }, [
    sendFallbackTurn,
    startFallbackRecognition,
    stopFallbackRecognition,
    voiceMode,
  ]);

  const pauseSessionManually = useCallback(() => {
    clearSafetyTimers();
    flushUserDraft();
    flushMargaretDraft();
    forceMutedOutputRef.current = true;
    pendingModelEscalationRef.current = false;
    stopLiveCaptureAndAudio(true);
    disconnectLiveClient();

    const esc: EscalationState = {
      triggered: false,
      reason: "Student paused the session for a break (zero penalty).",
      severity: "moderate",
      source: "manual_pause",
      timestamp: new Date().toISOString(),
    };
    escalationRef.current = esc;
    setEscalation(esc);
    setPhase("PAUSED_ESCALATED");
    phaseRef.current = "PAUSED_ESCALATED";
  }, [
    clearSafetyTimers,
    disconnectLiveClient,
    flushMargaretDraft,
    flushUserDraft,
    stopLiveCaptureAndAudio,
  ]);

  const runEvaluation = useCallback(async () => {
    if (transcriptRef.current.length === 0) {
      setPhase("IDLE");
      phaseRef.current = "IDLE";
      return;
    }

    setPhase("EVALUATING");
    phaseRef.current = "EVALUATING";
    setError(null);

    try {
      const res = await fetch(`${API_BASE_URL}/api/evaluate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transcript: transcriptRef.current,
          stateHistory: stateHistoryRef.current,
          escalated: Boolean(escalationRef.current?.triggered),
        }),
      });

      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(
          errBody.error || `Evaluation request failed (${res.status}).`
        );
      }

      const report: EvaluationReport = await res.json();
      setEvaluation(report);
      setPhase("SUMMARY");
      phaseRef.current = "SUMMARY";
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not generate end-of-session feedback."
      );
      setPhase("SUMMARY");
      phaseRef.current = "SUMMARY";
    }
  }, []);

  const endSessionAndEvaluate = useCallback(async () => {
    clearSafetyTimers();
    flushUserDraft();
    flushMargaretDraft();
    stopLiveCaptureAndAudio(true);
    disconnectLiveClient();
    await runEvaluation();
  }, [
    clearSafetyTimers,
    disconnectLiveClient,
    flushMargaretDraft,
    flushUserDraft,
    runEvaluation,
    stopLiveCaptureAndAudio,
  ]);

  const retryEvaluation = useCallback(async () => {
    await runEvaluation();
  }, [runEvaluation]);

  const resetSession = useCallback(() => {
    clearSafetyTimers();
    stopLiveCaptureAndAudio(true);
    disconnectLiveClient();
    forceMutedOutputRef.current = false;
    pendingModelEscalationRef.current = false;
    fallbackTurnInFlightRef.current = false;
    userDraftRef.current = "";
    margaretDraftRef.current = "";

    setPhase("IDLE");
    phaseRef.current = "IDLE";
    setTranscript([]);
    transcriptRef.current = [];
    setLiveUserPartial("");
    setLiveMargaretPartial("");
    setTrustScore(INITIAL_RESIDENT_STATE.trustScore);
    setAgitationLevel(INITIAL_RESIDENT_STATE.agitationLevel);
    setDetectedApproach(INITIAL_RESIDENT_STATE.detectedApproach);
    setMemoryAnchors([]);
    setStateHistory([]);
    setEscalation(null);
    escalationRef.current = null;
    setEvaluation(null);
    setError(null);
    setIsMuted(false);
  }, [clearSafetyTimers, disconnectLiveClient, stopLiveCaptureAndAudio]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      clearSafetyTimers();
      stopLiveCaptureAndAudio(true);
      disconnectLiveClient();
    };
  }, [clearSafetyTimers, disconnectLiveClient, stopLiveCaptureAndAudio]);

  return {
    // State machine & mode
    phase,
    voiceMode,
    setVoiceMode,
    speechRecognitionSupported,

    // Connection & audio status
    connected,
    isMuted,
    isListening,
    isSpeaking,
    isThinking,
    inputVolume,
    outputVolume,
    error,

    // Live transcript & telemetry
    transcript,
    liveUserPartial,
    liveMargaretPartial,
    trustScore,
    agitationLevel,
    detectedApproach,
    memoryAnchors,
    stateHistory,

    // Safety & end-of-session evaluation
    escalation,
    evaluation,
    backendHealth,

    // Actions
    startSession,
    toggleMute,
    sendFallbackTurn,
    pauseSessionManually,
    endSessionAndEvaluate,
    retryEvaluation,
    refreshBackendHealth,
    resetSession,
  };
}
