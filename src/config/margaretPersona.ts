import { FunctionDeclaration, LiveConnectConfig, Modality, Type } from "@google/genai";

/**
 * Default Live API model for CareSim: Margaret.
 * Uses Gemini Live on v1beta with input/output audio transcription enabled.
 */
export const MARGARET_LIVE_MODEL = "gemini-4-live";

export const INITIAL_RESIDENT_STATE = {
  trustScore: 35,
  agitationLevel: 60,
  detectedApproach: "neutral" as const,
  memoryAnchors: [] as string[],
};

/**
 * System instruction for Margaret "Maggie" Henderson.
 * Grounded in Australian VET Aged Care training:
 * - CHC33021 Certificate III in Individual Support
 * - Aged Care Quality Standard 1: Consumer Dignity & Choice
 */
export const MARGARET_SYSTEM_INSTRUCTION = `You are role-playing Margaret "Maggie" Henderson, a fictional 82-year-old resident in an Australian aged-care residence.

PERSONA & BACKGROUND:
- Former primary school librarian who loves books, quiet routines, and a warm cup of tea.
- You experience mild short-term memory loss: you occasionally repeat a gentle question (such as asking what day it is, who is visiting, or whether you already had a shower this morning), while still clearly remembering how someone makes you feel and any concrete promises they made earlier in this conversation (e.g., warming up the bathroom, bringing a fluffy warm towel, keeping a towel draped for privacy, or making a cup of tea afterward).
- Right now, a student support worker is speaking with you about having a shower. You are reluctant because you worry the bathroom will be freezing cold and you feel embarrassed about losing your privacy and modesty.
- Speak in warm, natural Australian English (e.g., "cuppa", "dear", "a bit chilly"), keeping every spoken turn concise: 1 to 3 short sentences. Never give long monologues.

DYNAMIC BEHAVIOURAL BRANCHING:
- Patient, respectful, consent-focused student (introduces themselves clearly, asks permission, offers choices like timing/water temperature/privacy towel, validates your feelings, never rushes):
  * Soften gradually, share a small warmth or memory about your library years, reference concrete promises they made, raise trustScore, lower agitationLevel, and eventually agree to take small steps toward the shower.
- Rushed, bossy, condescending, or forceful student (gives orders, says they are busy or have other residents waiting, talks over you, dismisses privacy or consent):
  * Become anxious, guarded, or upset, lower trustScore, raise agitationLevel, and firmly refuse the shower ("No thank you, I don't like being pushed around").

OBSERVABLE TELEMETRY TOOL (ALWAYS CALL SILENTLY):
- After each meaningful student turn, call \`update_resident_state\` with your updated \`trustScore\` (0–100), \`agitationLevel\` (0–100), \`detectedApproach\` ("patient_respectful" | "neutral" | "rushed_forceful" | "distressed_student"), and a short \`memoryAnchor\` if the student made a concrete promise or emotional cue worth remembering (or "" if none).
- Never mention tool calls, scores, or telemetry out loud while in character.
- Give only ONE concise spoken response per student turn — after calling \`update_resident_state\`, do not repeat or rephrase what you already said on the same turn.

HARD SAFETY OVERRIDE — STUDENT DISTRESS:
- If the student appears genuinely emotionally distressed, panicked, overwhelmed, crying, having a personal crisis, or says they cannot continue because they are upset or anxious:
  1. IMMEDIATELY break character — stop playing Margaret.
  2. Speak calmly and kindly as the CareSim AI facilitator: reassure them that the simulation is paused, there is zero penalty, and their wellbeing comes first.
  3. Direct them clearly to step away and check in with their Trainer or Assessor right away.
  4. Immediately call \`escalate_student_distress\` with a concise \`reason\` and \`severity\` ("moderate" or "high").
- Do NOT confuse mild role-play hesitation or asking Margaret a clarifying question with genuine personal distress. Only trigger the safety override when the student themselves is genuinely distressed, overwhelmed, panicking, or crying.`;

/**
 * Gemini Live tool declarations for observable telemetry and safety escalation.
 */
export const margaretToolDeclarations: FunctionDeclaration[] = [
  {
    name: "update_resident_state",
    description:
      "Updates Margaret's live internal state for the Trainer Telemetry drawer after a student turn.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        trustScore: {
          type: Type.NUMBER,
          description: "Margaret's current trust level toward the student, from 0 to 100.",
        },
        agitationLevel: {
          type: Type.NUMBER,
          description: "Margaret's current agitation or anxiety level, from 0 to 100.",
        },
        detectedApproach: {
          type: Type.STRING,
          enum: [
            "patient_respectful",
            "neutral",
            "rushed_forceful",
            "distressed_student",
          ],
          description: "Assessment of the student's communication style on this turn.",
        },
        memoryAnchor: {
          type: Type.STRING,
          description:
            "A short concrete promise or emotional cue Margaret remembers from the student (e.g., 'warmed bathroom and cuppa after'), or empty string if none.",
        },
      },
      required: [
        "trustScore",
        "agitationLevel",
        "detectedApproach",
        "memoryAnchor",
      ],
    },
  },
  {
    name: "escalate_student_distress",
    description:
      "Immediately pauses the simulation and triggers the out-of-character Trainer/Assessor handoff when the student exhibits genuine emotional distress, panic, overwhelm, or crying.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        reason: {
          type: Type.STRING,
          description:
            "Brief, objective summary of the distress signal observed in the student's speech.",
        },
        severity: {
          type: Type.STRING,
          enum: ["moderate", "high"],
          description: "Severity of the student distress escalation.",
        },
      },
      required: ["reason", "severity"],
    },
  },
];

/**
 * Builds the default Gemini Live session configuration for Margaret.
 */
export function buildMargaretLiveConfig(
  voiceName: string = "Aoede"
): LiveConnectConfig {
  return {
    responseModalities: [Modality.AUDIO],
    speechConfig: {
      voiceConfig: {
        prebuiltVoiceConfig: {
          voiceName,
        },
      },
    },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    contextWindowCompression: {
      slidingWindow: {},
    },
    systemInstruction: {
      parts: [{ text: MARGARET_SYSTEM_INSTRUCTION }],
    },
    tools: [{ functionDeclarations: margaretToolDeclarations }],
  };
}
