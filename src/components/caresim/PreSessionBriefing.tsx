import React, { useState } from "react";
import { BackendHealth, VoiceMode } from "../../hooks/useMargaretSession";

type PreSessionBriefingProps = {
  voiceMode: VoiceMode;
  onSelectVoiceMode: (mode: VoiceMode) => void;
  speechRecognitionSupported: boolean;
  backendHealth: BackendHealth;
  onRefreshHealth: () => Promise<void>;
  onStartSession: () => Promise<void>;
  error: string | null;
};

type MicStatus = "unchecked" | "checking" | "ready" | "denied";

export const PreSessionBriefing: React.FC<PreSessionBriefingProps> = ({
  voiceMode,
  onSelectVoiceMode,
  speechRecognitionSupported,
  backendHealth,
  onRefreshHealth,
  onStartSession,
  error,
}) => {
  const [micStatus, setMicStatus] = useState<MicStatus>("unchecked");
  const [micMessage, setMicMessage] = useState<string>(
    "Check microphone access before starting."
  );
  const [starting, setStarting] = useState(false);

  const handleMicCheck = async (): Promise<MicStatus> => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setMicStatus("denied");
      setMicMessage("Microphone API unavailable in this browser.");
      return "denied";
    }

    setMicStatus("checking");
    setMicMessage("Checking microphone...");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      setMicStatus("ready");
      setMicMessage("Microphone ready.");
      return "ready";
    } catch (_err) {
      setMicStatus("denied");
      setMicMessage("Microphone blocked — please allow audio permission.");
      return "denied";
    }
  };

  const handleBegin = async () => {
    setStarting(true);
    try {
      let resolvedMic = micStatus;
      if (micStatus === "unchecked") {
        resolvedMic = await handleMicCheck();
      }
      // Block Live voice mode when microphone access is denied; fallback supports typed turns
      if (voiceMode === "gemini_live" && resolvedMic === "denied") {
        return;
      }
      await onStartSession();
    } finally {
      setStarting(false);
    }
  };

  const healthPillClass =
    backendHealth.status === "ready"
      ? "cs-pill cs-pill--teal"
      : backendHealth.status === "checking"
      ? "cs-pill"
      : "cs-pill cs-pill--coral";

  return (
    <section className="cs-briefing" aria-label="Pre-Session Briefing">
      {error && <div className="cs-alert">{error}</div>}

      <div className="cs-card">
        <div className="cs-eyebrow">Scenario Briefing · CHC33021</div>
        <h1 className="cs-heading">Supporting Margaret with Personal Care</h1>
        <p className="cs-scenario-meta">
          Margaret Henderson, 82 · Mild memory loss · Reluctant to shower ·
          Fictional persona
        </p>
        <p className="cs-scenario-desc">
          Margaret (&ldquo;Maggie&rdquo;) is a retired primary school librarian
          who worries about feeling cold and losing her privacy in the bathroom.
          Greet her warmly, listen to her concerns, and work at her pace. If you
          ever feel overwhelmed, you can pause at any time with zero penalty.
        </p>

        <div className="cs-focus-grid">
          <div className="cs-focus-item">
            <strong>Communication</strong>
            <span>Clear, unhurried, reassuring voice and pacing.</span>
          </div>
          <div className="cs-focus-item">
            <strong>Consent</strong>
            <span>Ask permission and offer genuine choices.</span>
          </div>
          <div className="cs-focus-item">
            <strong>Dignity</strong>
            <span>Respect privacy, warmth, and personal autonomy.</span>
          </div>
        </div>
      </div>

      <div className="cs-card">
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px",
            flexWrap: "wrap",
            marginBottom: "10px",
          }}
        >
          <div className="cs-section-label" style={{ marginBottom: 0 }}>
            Voice Engine
          </div>
          <button
            type="button"
            className={healthPillClass}
            onClick={() => void onRefreshHealth()}
            title="Click to re-check Express backend status"
            style={{ border: "none", cursor: "pointer" }}
          >
            <span className="cs-dot" />
            {backendHealth.message}
          </button>
        </div>
        <div className="cs-engine-toggle" role="radiogroup" aria-label="Voice Engine">
          <button
            type="button"
            role="radio"
            aria-checked={voiceMode === "gemini_live"}
            className={`cs-engine-option ${
              voiceMode === "gemini_live" ? "cs-engine-option--active" : ""
            }`}
            onClick={() => onSelectVoiceMode("gemini_live")}
          >
            <div className="cs-engine-option-title">
              <span>Gemini Live Voice</span>
              <span className="cs-pill cs-pill--teal">Recommended</span>
            </div>
            <div className="cs-engine-option-sub">
              Real-time bidirectional PCM audio via Gemini Live (v1beta) with
              live transcription.
            </div>
          </button>

          <button
            type="button"
            role="radio"
            aria-checked={voiceMode === "standard_fallback"}
            className={`cs-engine-option ${
              voiceMode === "standard_fallback" ? "cs-engine-option--active" : ""
            }`}
            onClick={() => onSelectVoiceMode("standard_fallback")}
          >
            <div className="cs-engine-option-title">
              <span>Standard Voice Fallback</span>
              <span className="cs-pill">Firewall-Safe</span>
            </div>
            <div className="cs-engine-option-sub">
              Browser Web Speech API + HTTPS turn endpoint
              {!speechRecognitionSupported
                ? " (text input supported if STT unavailable)."
                : "."}
            </div>
          </button>
        </div>

        <div className="cs-briefing-footer">
          <div className="cs-mic-check">
            <button
              type="button"
              className="cs-btn cs-btn--secondary"
              onClick={handleMicCheck}
              disabled={micStatus === "checking"}
            >
              {micStatus === "checking" ? "Checking Mic..." : "Test Microphone"}
            </button>
            <span
              className={
                micStatus === "ready"
                  ? "cs-pill cs-pill--teal"
                  : micStatus === "denied"
                  ? "cs-pill cs-pill--coral"
                  : ""
              }
            >
              {micMessage}
            </span>
          </div>

          <button
            type="button"
            className="cs-btn cs-btn--primary"
            onClick={handleBegin}
            disabled={starting}
          >
            {starting ? "Starting Session..." : "Begin Voice Session"}
          </button>
        </div>
      </div>
    </section>
  );
};
