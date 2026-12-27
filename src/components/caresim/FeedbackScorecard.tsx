import React from "react";
import { EvaluationCriterion, EvaluationReport, TranscriptEntry } from "../../types";

type FeedbackScorecardProps = {
  isEvaluating: boolean;
  evaluation: EvaluationReport | null;
  transcript: TranscriptEntry[];
  error: string | null;
  onRetryEvaluation: () => Promise<void>;
  onStartNewSession: () => void;
};

type RubricCardProps = {
  title: string;
  criterion: EvaluationCriterion;
};

const RubricCard: React.FC<RubricCardProps> = ({ title, criterion }) => {
  const score = Math.max(1, Math.min(5, Math.round(criterion.score || 1)));

  return (
    <div className="cs-rubric-card">
      <div className="cs-rubric-top">
        <h2 className="cs-rubric-title">{title}</h2>
        <span className="cs-score-badge">{score} / 5</span>
      </div>

      <div className="cs-score-dots" aria-label={`${title} score ${score} out of 5`}>
        {[1, 2, 3, 4, 5].map((dot) => (
          <span
            key={dot}
            className={`cs-score-dot ${
              dot <= score ? "cs-score-dot--filled" : ""
            }`}
          />
        ))}
      </div>

      <div className="cs-quote-list">
        {(criterion.quotes || []).slice(0, 2).map((quote, idx) => (
          <blockquote key={idx} className="cs-quote">
            &ldquo;{quote}&rdquo;
          </blockquote>
        ))}
      </div>

      <div className="cs-improvement-note">
        <strong>Next Practice Focus</strong>
        {criterion.improvement}
      </div>
    </div>
  );
};

export const FeedbackScorecard: React.FC<FeedbackScorecardProps> = ({
  isEvaluating,
  evaluation,
  transcript,
  error,
  onRetryEvaluation,
  onStartNewSession,
}) => {
  if (isEvaluating) {
    return (
      <div className="cs-card cs-evaluating">
        <div className="cs-spinner" />
        <h2 style={{ margin: "0 0 8px", fontSize: "18px" }}>
          Preparing Your Feedback Scorecard
        </h2>
        <p style={{ margin: 0, fontSize: "14px", color: "var(--cs-text-secondary)" }}>
          Reviewing communication, consent, and dignity against CHC33021 and
          Aged Care Quality Standard 1...
        </p>
      </div>
    );
  }

  const pickKeyNextStep = (report: EvaluationReport): string => {
    const items = [
      { label: "Communication", data: report.communication },
      { label: "Consent", data: report.consent },
      { label: "Dignity", data: report.dignity },
    ].sort((a, b) => a.data.score - b.data.score);

    return `${items[0].label}: ${items[0].data.improvement}`;
  };

  const handleExportMarkdown = () => {
    if (!evaluation) {
      return;
    }

    const transcriptBlock = transcript
      .map((t) => `- **${t.speaker}**: "${t.text}"`)
      .join("\n");

    const markdown = `# CareSim — Aged Care Communication Lab Summary

**Scenario:** Margaret Henderson (82 · Mild memory loss · Reluctant to shower · Fictional persona)  
**Date:** ${new Date().toLocaleDateString()}

## Overall Feedback
${evaluation.overallSummary}

## Scorecard (1–5)

### Communication — ${evaluation.communication.score}/5
${evaluation.communication.quotes.map((q) => `> "${q}"`).join("\n\n")}

- **Improvement:** ${evaluation.communication.improvement}

### Consent — ${evaluation.consent.score}/5
${evaluation.consent.quotes.map((q) => `> "${q}"`).join("\n\n")}

- **Improvement:** ${evaluation.consent.improvement}

### Dignity — ${evaluation.dignity.score}/5
${evaluation.dignity.quotes.map((q) => `> "${q}"`).join("\n\n")}

- **Improvement:** ${evaluation.dignity.improvement}

## Key Next Step
${pickKeyNextStep(evaluation)}

## CHC33021 & Aged Care Quality Standard 1 Note
${evaluation.chc33021Note}

## Session Transcript
${transcriptBlock}
`;

    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `caresim-margaret-summary-${new Date()
      .toISOString()
      .slice(0, 10)}.md`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleDownloadTranscriptOnly = () => {
    const transcriptBlock = transcript
      .map((t) => `- **${t.speaker}**: "${t.text}"`)
      .join("\n");
    const markdown = `# CareSim — Session Transcript\n\n**Date:** ${new Date().toLocaleDateString()}\n\n${transcriptBlock}\n`;
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `caresim-margaret-transcript-${new Date()
      .toISOString()
      .slice(0, 10)}.md`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <section className="cs-summary" aria-label="Feedback Scorecard">
      {error && <div className="cs-alert">{error}</div>}

      <div className="cs-summary-header">
        <div>
          <div className="cs-eyebrow">Session Complete</div>
          <h1 className="cs-heading" style={{ marginBottom: "4px" }}>
            Feedback Scorecard
          </h1>
          <p style={{ margin: 0, fontSize: "14px", color: "var(--cs-text-secondary)" }}>
            {evaluation?.overallSummary ||
              "We could not generate your scorecard yet. You can retry evaluation or download your transcript below."}
          </p>
        </div>

        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
          {evaluation ? (
            <button
              type="button"
              className="cs-btn cs-btn--secondary"
              onClick={handleExportMarkdown}
            >
              Export Summary (.md)
            </button>
          ) : (
            <>
              <button
                type="button"
                className="cs-btn cs-btn--secondary"
                onClick={() => void onRetryEvaluation()}
              >
                Retry Evaluation
              </button>
              {transcript.length > 0 && (
                <button
                  type="button"
                  className="cs-btn cs-btn--secondary"
                  onClick={handleDownloadTranscriptOnly}
                >
                  Download Transcript (.md)
                </button>
              )}
            </>
          )}
          <button
            type="button"
            className="cs-btn cs-btn--primary"
            onClick={onStartNewSession}
          >
            New Session
          </button>
        </div>
      </div>

      {!evaluation && transcript.length > 0 && (
        <div className="cs-card" style={{ marginTop: "16px" }}>
          <div className="cs-section-label">Recorded Transcript</div>
          <div className="cs-transcript-scroll" style={{ maxHeight: "320px" }}>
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
                </div>
                <div>{entry.text}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {evaluation && (
        <>
          <div className="cs-rubric-grid">
            <RubricCard
              title="Communication"
              criterion={evaluation.communication}
            />
            <RubricCard title="Consent" criterion={evaluation.consent} />
            <RubricCard title="Dignity" criterion={evaluation.dignity} />
          </div>

          <div className="cs-next-step-box">
            <h3>Key Next Step</h3>
            <p>{pickKeyNextStep(evaluation)}</p>
          </div>

          <div className="cs-vet-note">
            <h3>CHC33021 &amp; Aged Care Quality Standard 1 Alignment</h3>
            <p>{evaluation.chc33021Note}</p>
          </div>
        </>
      )}
    </section>
  );
};
