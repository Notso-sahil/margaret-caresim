# CareSim — Aged Care Communication Lab

**CareSim: Margaret** is a clinical voice-simulation prototype designed for Australian Vocational Education and Training (VET) aged-care students (**CHC33021 Certificate III in Individual Support** & **Aged Care Quality Standard 1: Consumer Dignity and Choice**).

Students practice a sensitive personal-care conversation with **Margaret "Maggie" Henderson**, a fictional 82-year-old resident with mild short-term memory loss who is reluctant to shower due to cold and privacy concerns.

> See [ONE_PAGE_DESIGN_NOTE.md](ONE_PAGE_DESIGN_NOTE.md) for architecture tradeoffs, cost estimates, limitations, and next steps.  
> Sample exported outputs: [caresim-margaret-summary.md](caresim-margaret-summary.md) (scorecard & transcript) · [caresim-handoff-note.md](caresim-handoff-note.md) (1.5 s safety escalation handoff).

---

## Architecture Overview

```mermaid
flowchart LR
  Student["Student Browser (React, :3000)"]
  Express["Local Express API (server/index.js, :4000)"]
  Live["Gemini Live API (v1beta / gemini-4-live)"]
  Text["Gemini Text API (gemini-3.5-flash-lite)"]
  Guard["Client Distress Guard (1.5s timer)"]

  Student -->|"GET /api/health, POST /api/token"| Express
  Student <-->|"WebSocket PCM16 16kHz / 24kHz"| Live
  Student -->|"Fallback / Evaluation JSON"| Express
  Express --> Text
  Student --- Guard
```

- **Primary Voice Engine (`Gemini Live Voice`):** Real-time bidirectional PCM audio via `v1beta` (`gemini-4-live`), preserving the 16 kHz PCM `AudioRecorder` and 24 kHz PCM `AudioStreamer` AudioWorklets with `inputAudioTranscription`, `outputAudioTranscription`, and sliding-window `contextWindowCompression` enabled.
- **Firewall-Safe Fallback (`Standard Voice Fallback`):** Toggleable before session start. Uses browser `SpeechRecognition` + `speechSynthesis` (plus typed input) backed by `POST /api/fallback-turn` with strict Structured JSON Output.
- **Defense-in-Depth Safety Monitor:** Combines the LLM's `escalate_student_distress` tool call, a deterministic 1.5 s client-side transcript watcher (`src/utils/distressGuard.ts`), and a manual **Pause / Need a Break** button — pausing into a calm, zero-penalty Trainer/Assessor handoff with downloadable Markdown handoff notes.
- **Observable Agent State & Minimalist UI:** Clutter-free clinical interface (`src/components/caresim/`) with pre-session backend health check, microphone permission guard, and a collapsible **Trainer Telemetry** drawer displaying live Resident Trust (0–100), Agitation (0–100), Detected Approach, and Memory Anchors.
- **Local Express Backend (`server/index.js`):** Keeps `GEMINI_API_KEY` strictly server-side in `.env` and exposes `GET /api/health`, `POST /api/token`, `POST /api/fallback-turn`, and `POST /api/evaluate` (Structured JSON grading for Communication, Consent, and Dignity with verbatim quotes and retry/transcript recovery on failure).

---

## Local Setup

### 1. Install Dependencies
```powershell
npm install
```

### 2. Configure `.env`
Copy `.env.example` to `.env` in the project root and add your Gemini API key (unquoted, never commit `.env`):
```env
GEMINI_API_KEY=your_gemini_api_key_here
SERVER_PORT=4000
GEMINI_LIVE_MODEL=gemini-4-live
GEMINI_TEXT_MODEL=gemini-3.5-flash-lite
REACT_APP_API_BASE_URL=http://localhost:4000
```

> **Note:** The backend uses `SERVER_PORT` (not `PORT`) so Create React App (`npm start`) stays on port `3000` instead of colliding with the Express API on port `4000`. In deployed environments where a host injects `PORT`, `server/index.js` falls back cleanly (`SERVER_PORT || PORT || 4000`).

### 3. Start Backend & Frontend
Run in two separate terminals:
```powershell
# Terminal 1 — Local Express API server (port 4000)
npm run server

# Terminal 2 — React clinical UI (port 3000)
npm start
```

### 4. Verify & Run Tests
```powershell
# TypeScript type check
npx tsc --noEmit

# Frontend unit & component tests (Jest + React Testing Library)
npm test -- --watchAll=false

# Backend validation & health tests (Node built-in test runner)
npm run test:server

# Production frontend build
npm run build
```

---

## Technical Notes

- **Ephemeral Token Fallback:** The pinned `@google/genai` `^0.14.0` SDK does not expose `authTokens.create`, so `POST /api/token` uses a localhost-only `local_dev_fallback` during local evaluation and blocks non-localhost requests with HTTP `503`. Upgrade to an ephemeral-token-capable SDK/API tier before public deployment.
- **Deployment Note:** `server/index.js` must run alongside the compiled `build/` bundle so `/api/*` requests are handled.

## Synthetic Data & Privacy Notice

- **100% Fictional Persona:** Margaret "Maggie" Henderson is an entirely fictional training character. No real aged-care resident, patient, or student records are stored or used anywhere in this repository.
- **No Persistent PII:** Transcripts, telemetry snapshots, and exported Markdown summaries/handoff notes are generated purely in-memory on the client and are not persisted to any external database.
- **Secret Hygiene:** `GEMINI_API_KEY` is read exclusively by `server/index.js` from local `.env` (git-ignored) and is never embedded in the frontend bundle.

---

## Attribution & What I Built

- **Inherited Foundation (Apache 2.0):** Built on top of Google's open-source [`live-api-web-console`](https://github.com/google-gemini/live-api-web-console) PCM AudioWorklet capture/playback and WebSocket client utilities (`src/lib/audio-recorder.ts`, `src/lib/audio-streamer.ts`, `src/lib/audioworklet-registry.ts`, `src/lib/worklets/*`, `src/lib/utils.ts`). Original `LICENSE` and copyright headers are preserved intact.
- **CareSim Implementation:**
  - **Express API backend (`server/index.js`):** Server-side `GEMINI_API_KEY` isolation, `/api/health`, `/api/token` (ephemeral token flow + localhost fallback), `/api/fallback-turn`, and `/api/evaluate` (structured CHC33021 / Aged Care Quality Standard 1 JSON rubric).
  - **Voice orchestration (`src/hooks/useMargaretSession.ts`, `src/lib/genai-live-client.ts`):** `v1beta` / `gemini-4-live` upgrade with live input/output audio transcription, sliding-window `contextWindowCompression`, `realtimeInput.audio` streaming, `scheduling: "SILENT"` telemetry tool responses, and firewall-safe Web Speech API fallback.
  - **Persona & safety architecture (`src/config/margaretPersona.ts`, `src/utils/distressGuard.ts`):** Dynamic resident branching, observable memory anchors, manual zero-penalty pause, and dual-layer student distress escalation (LLM tool call + 1.5 s deterministic client guard).
  - **Clinical UI & telemetry (`src/components/caresim/*`, `src/styles/caresim.css`):** Pre-session briefing with health & mic checks, active voice studio, non-overlapping collapsible Trainer Telemetry drawer, Trainer/Assessor handoff screen, Feedback Scorecard with retry/recovery and Markdown export.
  - **Verification & docs:** Backend and frontend automated test suites (`server/index.test.js`, `src/App.test.tsx`, `src/utils/distressGuard.test.ts`), [ONE_PAGE_DESIGN_NOTE.md](ONE_PAGE_DESIGN_NOTE.md), and sample exported artifacts.
