import React from "react";
import { DetectedApproach } from "../../types";

type TrainerTelemetryDrawerProps = {
  open: boolean;
  onClose: () => void;
  trustScore: number;
  agitationLevel: number;
  detectedApproach: DetectedApproach;
  memoryAnchors: string[];
};

function getApproachDisplay(approach: DetectedApproach): {
  label: string;
  pillClass: string;
} {
  switch (approach) {
    case "patient_respectful":
      return { label: "Patient & Respectful", pillClass: "cs-pill--teal" };
    case "rushed_forceful":
      return { label: "Rushed / Forceful", pillClass: "cs-pill--coral" };
    case "distressed_student":
      return { label: "Student Distress Detected", pillClass: "cs-pill--blue" };
    default:
      return { label: "Neutral / Establishing", pillClass: "" };
  }
}

export const TrainerTelemetryDrawer: React.FC<TrainerTelemetryDrawerProps> = ({
  open,
  onClose,
  trustScore,
  agitationLevel,
  detectedApproach,
  memoryAnchors,
}) => {
  const approach = getApproachDisplay(detectedApproach);
  const agitationColor =
    agitationLevel >= 70
      ? "#E11D48"
      : agitationLevel >= 45
      ? "#D97706"
      : "#0D9488";

  return (
    <>
      <div
        className={`cs-drawer-backdrop ${
          open ? "cs-drawer-backdrop--open" : ""
        }`}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        className={`cs-drawer ${open ? "cs-drawer--open" : ""}`}
        aria-label="Trainer Telemetry"
        aria-hidden={!open}
      >
        <div className="cs-drawer-header">
          <h2 className="cs-drawer-title">Trainer Telemetry</h2>
          <button
            type="button"
            className="cs-btn cs-btn--secondary"
            onClick={onClose}
            style={{ padding: "6px 12px", fontSize: "12px" }}
          >
            Close
          </button>
        </div>

        <div className="cs-drawer-body">
          <div className="cs-safety-box">
            <strong>
              <span className="cs-dot" /> Dual-Layer Safety Monitor: Active
            </strong>
            <span>
              Pairing Gemini distress escalation tool with deterministic
              client-side transcript guard (1.5 s fallback).
            </span>
          </div>

          <div>
            <div className="cs-meter-label">
              <span>Resident Trust</span>
              <span className="cs-meter-value">{trustScore} / 100</span>
            </div>
            <div className="cs-meter-track">
              <div
                className="cs-meter-fill"
                style={{
                  width: `${trustScore}%`,
                  backgroundColor: "#0D9488",
                }}
              />
            </div>
          </div>

          <div>
            <div className="cs-meter-label">
              <span>Resident Agitation</span>
              <span className="cs-meter-value">{agitationLevel} / 100</span>
            </div>
            <div className="cs-meter-track">
              <div
                className="cs-meter-fill"
                style={{
                  width: `${agitationLevel}%`,
                  backgroundColor: agitationColor,
                }}
              />
            </div>
          </div>

          <div>
            <div className="cs-section-label">Detected Approach</div>
            <span className={`cs-pill ${approach.pillClass}`}>
              <span className="cs-dot" />
              {approach.label}
            </span>
          </div>

          <div>
            <div className="cs-section-label">Memory Anchors</div>
            {memoryAnchors.length === 0 ? (
              <p
                style={{
                  margin: 0,
                  fontSize: "13px",
                  color: "var(--cs-text-muted)",
                }}
              >
                No concrete promises or emotional cues anchored yet (e.g., warm
                towel, privacy, cup of tea after).
              </p>
            ) : (
              <div className="cs-anchor-list">
                {memoryAnchors.map((anchor) => (
                  <span key={anchor} className="cs-anchor-pill">
                    {anchor}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </aside>
    </>
  );
};
