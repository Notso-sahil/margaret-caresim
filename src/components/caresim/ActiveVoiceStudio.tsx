import React, { useEffect, useRef, useState } from "react";
import { TranscriptEntry } from "../../types";
import { VoiceMode } from "../../hooks/useMargaretSession";

type ActiveVoiceStudioProps = {
  voiceMode: VoiceMode;
  isMuted: boolean;
  isListening: boolean;
  isSpeaking: boolean;
  isThinking: boolean;
  inputVolume: number;
  outputVolume: number;
  transcript: TranscriptEntry[];
  liveUserPartial: string;
  liveMargaretPartial: string;
  error: string | null;
  onToggleMute: () => void;
  onPauseSession: () => void;
  onEndSession: () => Promise<void>;
  onSendFallbackText: (text: string) => Promise<void>;
};

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch (_err) {
    return "";
  }
}

export const ActiveVoiceStudio: React.FC<ActiveVoiceStudioProps> = ({
  voiceMode,
  isMuted,
  isListening,
  isSpeaking,
  isThinking,
  inputVolume,
  outputVolume,
  transcript,
  liveUserPartial,
  liveMargaretPartial,
  error,
  onToggleMute,
  onPauseSession,
  onEndSession,
  onSendFallbackText,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [typedTurn, setTypedTurn] = useState("");

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [transcript, liveUserPartial, liveMargaretPartial]);

  const activeLevel = isSpeaking ? outputVolume : isMuted ? 0 : inputVolume;
  const orbScale = 1 + Math.min(0.22, activeLevel * 1.6);

  const statusText = isSpeaking
    ? "Margaret is speaking..."
    : isThinking
    ? "Margaret is responding..."
    : isMuted
    ? "Microphone muted"
    : isListening
    ? "Listening..."
    : "Connecting voice...";

  const handleFallbackSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = typedTurn.trim();
    if (!cleaned || isThinking) {
      return;
    }
    setTypedTurn("");
    await onSendFallbackText(cleaned);
  };

  return (
    <section className="cs-studio" aria-label="Active Voice Studio">
      {error && <div className="cs-alert">{error}</div>}

      <div className="cs-orb-stage">
        <div className="cs-orb-wrap" aria-hidden="true">
          <div
            className={`cs-orb-ring ${
              isMuted
                ? "cs-orb-ring--muted"
                : isSpeaking
                ? "cs-orb-ring--speaking"
                : ""
            }`}
          />
          <div
            className={`cs-orb-core ${isMuted ? "cs-orb-core--muted" : ""}`}
            style={{ transform: `scale(${orbScale.toFixed(3)})` }}
          >
            {isSpeaking ? "Margaret" : isMuted ? "Muted" : "Live"}
          </div>
        </div>
        <div className="cs-orb-status">{statusText}</div>
        <div className="cs-orb-hint">
          Speak naturally as you would in an aged-care residence.
        </div>
      </div>

      <div className="cs-transcript-card">
        <div className="cs-transcript-header">
          <span>Conversation Transcript</span>
          <span>
            {voiceMode === "gemini_live"
              ? "Gemini Live Voice"
              : "Standard Voice Fallback"}
          </span>
        </div>

        <div className="cs-transcript-scroll" ref={scrollRef}>
          {transcript.length === 0 && !liveUserPartial && !liveMargaretPartial && (
            <div className="cs-transcript-empty">
              Say hello to Margaret to begin the conversation — for example,
              introduce yourself and ask how she is feeling this morning.
            </div>
          )}

          {transcript.map((entry) => (
            <div
              key={entry.id}
              className={`cs-msg ${
                entry.speaker === "Student"
                  ? "cs-msg--student"
                  : entry.speaker === "Facilitator"
                  ? "cs-msg--facilitator"
                  : "cs-msg--margaret"
              }`}
            >
              <div className="cs-msg-meta">
                <span>{entry.speaker}</span>
                <span>{formatTime(entry.timestamp)}</span>
              </div>
              <div>{entry.text}</div>
            </div>
          ))}

          {liveUserPartial && (
            <div className="cs-msg cs-msg--student cs-msg--partial">
              <div className="cs-msg-meta">
                <span>Student</span>
                <span>Speaking...</span>
              </div>
              <div>{liveUserPartial}</div>
            </div>
          )}

          {liveMargaretPartial && (
            <div className="cs-msg cs-msg--margaret cs-msg--partial">
              <div className="cs-msg-meta">
                <span>Margaret</span>
                <span>Speaking...</span>
              </div>
              <div>{liveMargaretPartial}</div>
            </div>
          )}
        </div>

        {voiceMode === "standard_fallback" && (
          <form
            className="cs-fallback-input-row"
            onSubmit={handleFallbackSubmit}
          >
            <input
              type="text"
              className="cs-text-input"
              value={typedTurn}
              onChange={(e) => setTypedTurn(e.target.value)}
              placeholder="Speak into your mic, or type a message here..."
              disabled={isThinking}
            />
            <button
              type="submit"
              className="cs-btn cs-btn--secondary"
              disabled={isThinking || !typedTurn.trim()}
            >
              Send
            </button>
          </form>
        )}
      </div>

      <div className="cs-bottom-bar">
        <button
          type="button"
          className={`cs-btn ${
            isMuted ? "cs-btn--muted" : "cs-btn--secondary"
          }`}
          onClick={onToggleMute}
        >
          {isMuted ? "Unmute Mic" : "Mute Mic"}
        </button>

        <button
          type="button"
          className="cs-btn cs-btn--danger-outline"
          onClick={onPauseSession}
        >
          Pause / Need a Break
        </button>

        <button
          type="button"
          className="cs-btn cs-btn--primary"
          onClick={() => void onEndSession()}
        >
          End Session &amp; Get Feedback
        </button>
      </div>
    </section>
  );
};
