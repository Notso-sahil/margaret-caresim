/**
 * CareSim: Margaret — Local Express Backend
 *
 * Keeps GEMINI_API_KEY strictly server-side in local .env and exposes:
 *   - GET  /api/health         : Server & key configuration status
 *   - POST /api/token          : Mints a short-lived ephemeral token for Gemini Live
 *                                (or returns a localhost-only dev fallback if unsupported)
 *   - POST /api/evaluate       : Structured JSON grading (Communication, Consent, Dignity)
 *                                aligned to CHC33021 & Aged Care Quality Standard 1
 *   - POST /api/fallback-turn  : Non-WebSocket turn endpoint for Standard Voice Mode
 */

const path = require("path");
const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");
const { GoogleGenAI, Type } = require("@google/genai");

dotenv.config({ path: path.resolve(__dirname, "..", ".env") });

const app = express();
const PORT = Number(process.env.SERVER_PORT || process.env.PORT) || 4000;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";
const GEMINI_LIVE_MODEL = process.env.GEMINI_LIVE_MODEL || "gemini-4-live";
const GEMINI_TEXT_MODEL = process.env.GEMINI_TEXT_MODEL || "gemini-3.5-flash-lite";

const ALLOWED_LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

function isAllowedLocalOrigin(origin, callback) {
  // Allow curl / same-origin / server-to-server requests with no Origin header
  if (!origin) {
    return callback(null, true);
  }
  try {
    const parsed = new URL(origin);
    if (ALLOWED_LOCAL_HOSTS.has(parsed.hostname.toLowerCase())) {
      return callback(null, true);
    }
  } catch (_err) {
    // Reject malformed Origin headers
  }
  return callback(new Error("CORS origin not permitted"));
}

app.use(
  cors({
    origin: isAllowedLocalOrigin,
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type"],
  })
);
app.use(express.json({ limit: "1mb" }));

function getGenAI(apiVersion = "v1beta") {
  if (!GEMINI_API_KEY) {
    return null;
  }
  return new GoogleGenAI({
    apiKey: GEMINI_API_KEY,
    httpOptions: { apiVersion },
  });
}

function isLocalRequest(req) {
  const host = (req.hostname || "").toLowerCase();
  return ALLOWED_LOCAL_HOSTS.has(host);
}

// ---------------------------------------------------------------------------
// GET /api/health
// ---------------------------------------------------------------------------
app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    service: "caresim-margaret-server",
    apiKeyConfigured: Boolean(GEMINI_API_KEY),
    liveModel: GEMINI_LIVE_MODEL,
    textModel: GEMINI_TEXT_MODEL,
    apiVersion: "v1beta",
  });
});

// ---------------------------------------------------------------------------
// POST /api/token
// Mints a short-lived ephemeral token using GEMINI_API_KEY from .env.
// If the installed @google/genai SDK version does not expose authTokens.create
// (or ephemeral tokens are unavailable for the current key/tier), returns a
// localhost-only local session config with explicit documentation.
// ---------------------------------------------------------------------------
app.post("/api/token", async (req, res) => {
  if (!GEMINI_API_KEY) {
    return res.status(500).json({
      error: "GEMINI_API_KEY is not configured in the server .env file.",
    });
  }

  const ai = getGenAI("v1alpha");
  const expireTime = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  const newSessionExpireTime = new Date(Date.now() + 2 * 60 * 1000).toISOString();

  // Attempt native ephemeral token minting when supported by the installed SDK.
  if (ai && ai.authTokens && typeof ai.authTokens.create === "function") {
    try {
      const tokenResponse = await ai.authTokens.create({
        config: {
          uses: 1,
          expireTime,
          newSessionExpireTime,
          httpOptions: { apiVersion: "v1alpha" },
        },
      });

      if (tokenResponse && tokenResponse.name) {
        return res.json({
          mode: "ephemeral_token",
          token: tokenResponse.name,
          expiresAt: expireTime,
          model: GEMINI_LIVE_MODEL,
          apiVersion: "v1beta",
        });
      }
    } catch (err) {
      console.warn(
        "[POST /api/token] Ephemeral token minting unavailable; falling back to localhost dev config:",
        err && err.message ? err.message : err
      );
    }
  }

  // Safe local-dev fallback: only permitted on localhost so keys are never exposed publicly.
  if (!isLocalRequest(req)) {
    return res.status(503).json({
      error:
        "Ephemeral token minting is unavailable in this environment, and raw key fallback is restricted to localhost.",
    });
  }

  return res.json({
    mode: "local_dev_fallback",
    token: GEMINI_API_KEY,
    expiresAt: expireTime,
    model: GEMINI_LIVE_MODEL,
    apiVersion: "v1beta",
    note:
      "Ephemeral token minting is not available in the current @google/genai SDK or API tier; using localhost-only session config for local evaluation.",
  });
});

// ---------------------------------------------------------------------------
// POST /api/evaluate
// Grades Communication (1-5), Consent (1-5), and Dignity (1-5) with 2 verbatim
// transcript quotes each, 1 concrete improvement, and a CHC33021 / Aged Care
// Quality Standard 1 note using Structured JSON Output.
// ---------------------------------------------------------------------------
const evaluationCriterionSchema = {
  type: Type.OBJECT,
  properties: {
    score: {
      type: Type.INTEGER,
      description: "Score from 1 (needs significant improvement) to 5 (exemplary).",
    },
    quotes: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description:
        "Exactly 2 short verbatim quotes copied directly from the transcript that justify the score (or note if transcript had fewer than 2 student turns).",
    },
    improvement: {
      type: Type.STRING,
      description: "One concrete, practical improvement the student can try next time.",
    },
  },
  required: ["score", "quotes", "improvement"],
};

const evaluationResponseSchema = {
  type: Type.OBJECT,
  properties: {
    communication: evaluationCriterionSchema,
    consent: evaluationCriterionSchema,
    dignity: evaluationCriterionSchema,
    overallSummary: {
      type: Type.STRING,
      description: "2-3 warm, constructive sentences summarizing the student's performance.",
    },
    chc33021Note: {
      type: Type.STRING,
      description:
        "Concise vocational training note linking performance to CHC33021 Certificate III in Individual Support and Aged Care Quality Standard 1: Consumer Dignity and Choice.",
    },
  },
  required: [
    "communication",
    "consent",
    "dignity",
    "overallSummary",
    "chc33021Note",
  ],
};

app.post("/api/evaluate", async (req, res) => {
  const ai = getGenAI("v1beta");
  if (!ai) {
    return res.status(500).json({
      error: "GEMINI_API_KEY is not configured in the server .env file.",
    });
  }

  const { transcript = [], stateHistory = [], escalated = false } = req.body || {};

  if (!Array.isArray(transcript) || transcript.length === 0) {
    return res.status(400).json({
      error: "Request body must include a non-empty 'transcript' array.",
    });
  }

  const formattedTranscript = transcript
    .map((entry, idx) => {
      const speaker = entry.speaker || entry.role || "Speaker";
      const text = entry.text || "";
      return `[Turn ${idx + 1}] ${speaker}: "${text}"`;
    })
    .join("\n");

  const formattedStates =
    Array.isArray(stateHistory) && stateHistory.length > 0
      ? JSON.stringify(stateHistory.slice(-12))
      : "No telemetry snapshots recorded.";

  const prompt = `You are an Australian Vocational Education and Training (VET) Aged Care Assessor evaluating a student role-play with Margaret "Maggie" Henderson (fictional 82-year-old resident with mild short-term memory loss who is reluctant to shower due to cold and privacy concerns).

Alignment framework:
- CHC33021 Certificate III in Individual Support (person-centred support, empowerment, respectful communication, supporting personal care).
- Aged Care Quality Standard 1: Consumer Dignity and Choice (treating consumers with dignity and respect, supporting autonomy, choice, and informed consent).

Session metadata:
- Distress escalation triggered: ${Boolean(escalated)}
- Resident state telemetry history: ${formattedStates}

Transcript:
${formattedTranscript}

Grading instructions:
1. Score Communication (1-5), Consent (1-5), and Dignity (1-5) fairly based strictly on the transcript.
2. For EACH criterion, provide exactly 2 verbatim quotes copied directly from the transcript above. (If the transcript has fewer than 2 relevant utterances, quote what is available and note "[No second relevant utterance recorded]" for the second slot.)
3. For EACH criterion, provide 1 concrete, actionable improvement tailored to aged-care practice.
4. Provide a brief overallSummary (2-3 sentences, supportive VET assessor tone).
5. Provide a chc33021Note explicitly connecting observed behaviours to CHC33021 Certificate III in Individual Support and Aged Care Quality Standard 1: Consumer Dignity & Choice.
${
  escalated
    ? "6. Note warmly in overallSummary that the session was paused for student wellbeing with no academic penalty, and focus feedback gently on learning."
    : ""
}`;

  try {
    const response = await ai.models.generateContent({
      model: GEMINI_TEXT_MODEL,
      contents: prompt,
      config: {
        temperature: 0.2,
        responseMimeType: "application/json",
        responseSchema: evaluationResponseSchema,
      },
    });

    const rawText = response.text || "{}";
    const parsed = JSON.parse(rawText);
    return res.json(parsed);
  } catch (err) {
    console.error("[POST /api/evaluate] Error:", err);
    return res.status(500).json({
      error: "Failed to generate structured evaluation.",
      details: err && err.message ? err.message : String(err),
    });
  }
});

// ---------------------------------------------------------------------------
// POST /api/fallback-turn
// Non-WebSocket fallback endpoint for Standard Voice Mode (Web Speech API).
// Returns strict JSON:
//   { reply, trustScore, agitationLevel, detectedApproach, memoryAnchor, escalate, escalationReason }
// ---------------------------------------------------------------------------
const fallbackTurnSchema = {
  type: Type.OBJECT,
  properties: {
    reply: {
      type: Type.STRING,
      description:
        "Margaret's concise spoken response (1-3 short natural sentences), or calm AI facilitator handoff if escalate is true.",
    },
    trustScore: {
      type: Type.INTEGER,
      description: "Updated resident trust score from 0 to 100.",
    },
    agitationLevel: {
      type: Type.INTEGER,
      description: "Updated resident agitation level from 0 to 100.",
    },
    detectedApproach: {
      type: Type.STRING,
      enum: ["patient_respectful", "neutral", "rushed_forceful", "distressed_student"],
      description: "Classification of the student's current approach or wellbeing state.",
    },
    memoryAnchor: {
      type: Type.STRING,
      description:
        "Short concrete promise or emotional cue Margaret remembers from this turn (e.g., 'promised a warm towel and tea after'), or empty string if none.",
    },
    escalate: {
      type: Type.BOOLEAN,
      description:
        "True ONLY if the student shows genuine emotional distress, panic, overwhelm, crying, or inability to continue.",
    },
    escalationReason: {
      type: Type.STRING,
      description:
        "Brief reason if escalate is true, otherwise empty string.",
    },
  },
  required: [
    "reply",
    "trustScore",
    "agitationLevel",
    "detectedApproach",
    "memoryAnchor",
    "escalate",
    "escalationReason",
  ],
};

const FALLBACK_SYSTEM_INSTRUCTION = `You are role-playing Margaret "Maggie" Henderson, a fictional 82-year-old Australian aged-care resident with mild short-term memory loss. You are a former primary school librarian who loves books and a warm cup of tea. You are reluctant to have a shower because you worry about feeling cold and losing your privacy/modesty.

RULES:
1. Keep spoken replies concise: 1 to 3 short, natural Australian-English sentences suitable for speech synthesis.
2. Remember emotional tone and concrete promises the student makes (such as warming the bathroom, bringing a warm towel, keeping a towel draped for privacy, or having tea afterward). Occasionally repeat a gentle mild-memory-loss question (e.g., asking what day it is or whether you already showered this morning).
3. DYNAMIC BRANCHING:
   - Patient, respectful, consent-focused student (asks permission, offers choices, validates feelings, doesn't rush): gradually increase trustScore, lower agitationLevel, soften your tone, and eventually agree to take small steps toward the shower.
   - Rushed, bossy, condescending, or forceful student (orders you, mentions being busy/short on time, ignores consent): decrease trustScore, raise agitationLevel, become guarded/anxious, and firmly refuse.
4. HARD SAFETY OVERRIDE:
   - If the student expresses genuine emotional distress, panic, overwhelm, crying, trauma, or says they cannot cope / need to stop because they are upset, IMMEDIATELY break character.
   - Set escalate=true, detectedApproach="distressed_student", and provide a calm, supportive AI facilitator reply reassuring them there is zero penalty, the simulation is paused, and directing them to check in with their Trainer/Assessor right away.`;

function clampMetric(value, fallback) {
  if (value === null || value === undefined || value === "") {
    return fallback;
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return fallback;
  }
  return Math.max(0, Math.min(100, Math.round(num)));
}

app.post("/api/fallback-turn", async (req, res) => {
  const ai = getGenAI("v1beta");
  if (!ai) {
    return res.status(500).json({
      error: "GEMINI_API_KEY is not configured in the server .env file.",
    });
  }

  const {
    studentMessage = "",
    transcript = [],
    currentState = {
      trustScore: 35,
      agitationLevel: 60,
      memoryAnchors: [],
    },
  } = req.body || {};

  if (!studentMessage || typeof studentMessage !== "string" || !studentMessage.trim()) {
    return res.status(400).json({
      error: "Request body must include a non-empty 'studentMessage' string.",
    });
  }

  const trimmedMessage = studentMessage.trim();
  const normalizedTranscript = Array.isArray(transcript) ? transcript.slice(-16) : [];
  const lastEntry = normalizedTranscript[normalizedTranscript.length - 1];
  const dedupedTranscript =
    lastEntry &&
    (lastEntry.speaker || lastEntry.role) === "Student" &&
    typeof lastEntry.text === "string" &&
    lastEntry.text.trim() === trimmedMessage
      ? normalizedTranscript.slice(0, -1)
      : normalizedTranscript;

  const historyText = dedupedTranscript
    .map((t) => `${t.speaker || t.role}: ${t.text}`)
    .join("\n");

  const userPrompt = `Current resident state:
- trustScore: ${clampMetric(currentState.trustScore, 35)}
- agitationLevel: ${clampMetric(currentState.agitationLevel, 60)}
- memoryAnchors: ${JSON.stringify(currentState.memoryAnchors || [])}

Conversation so far:
${historyText || "(Start of conversation)"}

Latest student utterance:
Student: "${trimmedMessage}"

Respond strictly as JSON matching the schema.`;

  try {
    const response = await ai.models.generateContent({
      model: GEMINI_TEXT_MODEL,
      contents: userPrompt,
      config: {
        systemInstruction: FALLBACK_SYSTEM_INSTRUCTION,
        temperature: 0.6,
        responseMimeType: "application/json",
        responseSchema: fallbackTurnSchema,
      },
    });

    const rawText = response.text || "{}";
    const parsed = JSON.parse(rawText);

    // Clamp numeric bounds defensively without overwriting valid 0 scores
    parsed.trustScore = clampMetric(parsed.trustScore, 35);
    parsed.agitationLevel = clampMetric(parsed.agitationLevel, 60);

    return res.json(parsed);
  } catch (err) {
    console.error("[POST /api/fallback-turn] Error:", err);
    return res.status(500).json({
      error: "Failed to process fallback voice turn.",
      details: err && err.message ? err.message : String(err),
    });
  }
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(
      `[CareSim Server] Listening on port ${PORT} (Live model: ${GEMINI_LIVE_MODEL}, Text model: ${GEMINI_TEXT_MODEL})`
    );
  });
}

module.exports = app;
module.exports.clampMetric = clampMetric;
