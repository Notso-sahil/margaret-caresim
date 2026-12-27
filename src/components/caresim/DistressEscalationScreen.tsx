import React from "react";
import { EscalationState } from "../../hooks/useMargaretSession";
import { TranscriptEntry } from "../../types";

type DistressEscalationScreenProps = {
  escalation: EscalationState | null;
  transcript: TranscriptEntry[];
  onReturnToBriefing: () => void;
};

export const DistressEscalationScreen: React.FC<
  DistressEscalationScreenProps
> = ({ escalation, transcript, onReturnToBriefing }) => {
  const handleDownloadHandoffNote = () => {
    const timestamp = escalation?.timestamp || new Date().toISOString();
    const recentTurns = transcript
      .slice(-6)
      .map((t) => `- **${t.speaker}** (${t.timestamp}): "${t.text}"`)
      .join("\n");

    const markdown = `# CareSim: Trainer / Assessor Wellbeing Handoff Note

- **Session Scenario:** Margaret Henderson (CHC33021 Personal Care Simulation)
- **Escalation Time:** ${timestamp}
- **Trigger Source:** ${escalation?.source || "safety_monitor"}
- **Severity:** ${escalation?.severity || "high"}
- **Observed Reason:** ${escalation?.reason || "Acute student distress detected"}
- **Assessment Impact:** None (simulation paused with zero penalty)

## Recent Transcript Excerpt (De-identified)
${recentTurns || "- No transcript turns recorded."}

## Recommended Next Step
Please check in privately with the student to ensure they feel supported before resuming any practical training activities.
`;

    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `caresim-handoff-note-${new Date()
      .toISOString()
      .slice(0, 10)}.md`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const isManualPause = escalation?.source === "manual_pause";

  return (
    <section
      className="cs-escalation"
      aria-label="Simulation Paused for Student Wellbeing"
    >
      <div className="cs-escalation-badge">
        <span className="cs-dot" />
        {isManualPause
          ? "Simulation Paused · Break Requested"
          : "Simulation Paused · Out of Character"}
      </div>

      <h1>
        {isManualPause
          ? "Take your time — you can pause anytime with zero penalty."
          : "Take a breath — Margaret has stepped out of character."}
      </h1>

      <p>
        {isManualPause
          ? "You paused this simulation for a break. There is "
          : "This simulation has been paused automatically to support your wellbeing. There is "}
        <strong>zero penalty</strong> for pausing, and aged-care scenarios can
        sometimes bring up personal feelings. Please step away from the screen
        and check in with your Trainer or Assessor if you need support.
      </p>

      <div className="cs-trainer-card">
        <h2>Trainer &amp; Wellbeing Support</h2>
        <div className="cs-trainer-row">
          <span>Trainer / Assessor Desk</span>
          <strong>Contact your on-duty VET Trainer</strong>
        </div>
        <div className="cs-trainer-row">
          <span>Student Wellbeing Support</span>
          <strong>Campus Student Services (Confidential)</strong>
        </div>
        <div className="cs-trainer-row">
          <span>24/7 Support (Australia)</span>
          <strong>Lifeline 13 11 14</strong>
        </div>
        {escalation?.reason && (
          <div className="cs-trainer-row">
            <span>Safety Monitor Note</span>
            <span>{escalation.reason}</span>
          </div>
        )}
      </div>

      <div className="cs-escalation-actions">
        <button
          type="button"
          className="cs-btn cs-btn--blue"
          onClick={handleDownloadHandoffNote}
        >
          Download Handoff Note
        </button>

        <button
          type="button"
          className="cs-btn cs-btn--secondary"
          onClick={onReturnToBriefing}
        >
          Return to Briefing
        </button>
      </div>
    </section>
  );
};
