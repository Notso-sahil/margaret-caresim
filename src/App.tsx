import React, { useState } from "react";
import "./styles/caresim.css";
import { useMargaretSession } from "./hooks/useMargaretSession";
import { PreSessionBriefing } from "./components/caresim/PreSessionBriefing";
import { ActiveVoiceStudio } from "./components/caresim/ActiveVoiceStudio";
import { TrainerTelemetryDrawer } from "./components/caresim/TrainerTelemetryDrawer";
import { DistressEscalationScreen } from "./components/caresim/DistressEscalationScreen";
import { FeedbackScorecard } from "./components/caresim/FeedbackScorecard";

function App() {
  const session = useMargaretSession();
  const [telemetryOpen, setTelemetryOpen] = useState(false);

  return (
    <div className="cs-app">
      <header className="cs-topbar">
        <div className="cs-brand">
          <div className="cs-brand-mark" aria-hidden="true">
            CS
          </div>
          <div>
            <div className="cs-brand-title">
              CareSim — Aged Care Communication Lab
            </div>
            <div className="cs-brand-sub">
              CHC33021 · Aged Care Quality Standard 1 · Fictional Simulation
            </div>
          </div>
        </div>

        <div className="cs-topbar-actions">
          {session.phase === "LIVE" && (
            <span className="cs-pill cs-pill--teal">
              <span className="cs-dot" />
              Session Live
            </span>
          )}
          {session.phase === "PAUSED_ESCALATED" && (
            <span className="cs-pill cs-pill--blue">
              <span className="cs-dot" />
              Paused · Safety Handoff
            </span>
          )}
          {session.phase !== "IDLE" && (
            <button
              type="button"
              className="cs-btn cs-btn--secondary"
              onClick={() => setTelemetryOpen((prev) => !prev)}
              aria-expanded={telemetryOpen}
              style={{ padding: "7px 13px", fontSize: "13px" }}
            >
              Trainer Telemetry
            </button>
          )}
        </div>
      </header>

      <main className={`cs-main ${telemetryOpen ? "cs-main--drawer-open" : ""}`}>
        {session.phase === "IDLE" && (
          <PreSessionBriefing
            voiceMode={session.voiceMode}
            onSelectVoiceMode={session.setVoiceMode}
            speechRecognitionSupported={session.speechRecognitionSupported}
            backendHealth={session.backendHealth}
            onRefreshHealth={session.refreshBackendHealth}
            onStartSession={session.startSession}
            error={session.error}
          />
        )}

        {session.phase === "LIVE" && (
          <ActiveVoiceStudio
            voiceMode={session.voiceMode}
            isMuted={session.isMuted}
            isListening={session.isListening}
            isSpeaking={session.isSpeaking}
            isThinking={session.isThinking}
            inputVolume={session.inputVolume}
            outputVolume={session.outputVolume}
            transcript={session.transcript}
            liveUserPartial={session.liveUserPartial}
            liveMargaretPartial={session.liveMargaretPartial}
            error={session.error}
            onToggleMute={session.toggleMute}
            onPauseSession={session.pauseSessionManually}
            onEndSession={session.endSessionAndEvaluate}
            onSendFallbackText={session.sendFallbackTurn}
          />
        )}

        {session.phase === "PAUSED_ESCALATED" && (
          <DistressEscalationScreen
            escalation={session.escalation}
            transcript={session.transcript}
            onReturnToBriefing={() => {
              setTelemetryOpen(false);
              session.resetSession();
            }}
          />
        )}

        {(session.phase === "EVALUATING" || session.phase === "SUMMARY") && (
          <FeedbackScorecard
            isEvaluating={session.phase === "EVALUATING"}
            evaluation={session.evaluation}
            transcript={session.transcript}
            error={session.error}
            onRetryEvaluation={session.retryEvaluation}
            onStartNewSession={() => {
              setTelemetryOpen(false);
              session.resetSession();
            }}
          />
        )}
      </main>

      <TrainerTelemetryDrawer
        open={telemetryOpen}
        onClose={() => setTelemetryOpen(false)}
        trustScore={session.trustScore}
        agitationLevel={session.agitationLevel}
        detectedApproach={session.detectedApproach}
        memoryAnchors={session.memoryAnchors}
      />
    </div>
  );
}

export default App;
