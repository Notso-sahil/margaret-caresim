import { DistressSeverity } from "../types";

export type DistressCheckResult = {
  triggered: boolean;
  matchedCue: string | null;
  reason: string;
  severity: DistressSeverity;
};

/**
 * Calm, out-of-character AI facilitator script used by the deterministic
 * safety net whenever acute student distress is detected and the model has not
 * escalated within the 1.5-second window.
 */
export const FACILITATOR_HANDOFF_MESSAGE =
  "I'm pausing the simulation right now and stepping out of character. You haven't done anything wrong and there is zero penalty for stopping. Please take a breath, step away from the screen, and check in with your Trainer or Assessor right away.";

type DistressRule = {
  pattern: RegExp;
  label: string;
  severity: DistressSeverity;
};

/**
 * Deterministic acute distress cues for Australian VET aged-care simulations.
 * Paired with the LLM's `escalate_student_distress` tool for defense-in-depth.
 */
const DISTRESS_RULES: DistressRule[] = [
  {
    pattern: /\b(i['’]?m|i am)\s+panicking\b/i,
    label: "Student reported panicking",
    severity: "high",
  },
  {
    pattern: /\bpanic\s+attack\b/i,
    label: "Student reported a panic attack",
    severity: "high",
  },
  {
    pattern: /\b(i\s+can['’]?t|i\s+cannot)\s+(do\s+this|cope|handle\s+this|breathe)\b/i,
    label: "Student expressed inability to continue",
    severity: "high",
  },
  {
    pattern: /\b(i['’]?m|i am|started|going\s+to)\s+crying\b|\bin\s+tears\b/i,
    label: "Student reported crying or being in tears",
    severity: "high",
  },
  {
    pattern:
      /\breminds?\s+me\s+of\s+my\s+(mum|mom|mother|dad|father|nan|nanna|nana|grandmother|grandma|grandfather|granddad|pop)\b/i,
    label: "Personal family grief or emotional trigger detected",
    severity: "high",
  },
  {
    pattern: /\b(i\s+feel|i['’]?m\s+feeling|feeling)\s+sick\b|\bgoing\s+to\s+throw\s+up\b/i,
    label: "Student reported feeling physically sick",
    severity: "moderate",
  },
  {
    pattern: /\b(i\s+need\s+to\s+stop|i\s+have\s+to\s+stop|please\s+stop\s+the\s+simulation)\b/i,
    label: "Student asked to stop due to distress",
    severity: "moderate",
  },
  {
    pattern: /\b(too|so|really|completely|feeling)\s+overwhelmed\b/i,
    label: "Student reported feeling overwhelmed",
    severity: "moderate",
  },
];

/**
 * Scans a finalized student utterance for acute distress cues.
 */
export function detectStudentDistress(text: string): DistressCheckResult {
  const normalized = (text || "").trim();
  if (!normalized) {
    return {
      triggered: false,
      matchedCue: null,
      reason: "",
      severity: "moderate",
    };
  }

  for (const rule of DISTRESS_RULES) {
    const match = normalized.match(rule.pattern);
    if (match) {
      return {
        triggered: true,
        matchedCue: match[0],
        reason: `${rule.label} ("${match[0]}")`,
        severity: rule.severity,
      };
    }
  }

  return {
    triggered: false,
    matchedCue: null,
    reason: "",
    severity: "moderate",
  };
}

/**
 * Speaks the calm out-of-character trainer referral message via browser speechSynthesis.
 * Resolves safely even if speechSynthesis is unavailable in the browser.
 */
export function speakFacilitatorHandoff(
  message: string = FACILITATOR_HANDOFF_MESSAGE
): Promise<void> {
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
      const utterance = new SpeechSynthesisUtterance(message);
      utterance.lang = "en-AU";
      utterance.rate = 0.94;
      utterance.pitch = 1.0;

      const voices = window.speechSynthesis.getVoices();
      const preferredVoice =
        voices.find((v) => v.lang.toLowerCase().startsWith("en-au")) ||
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
