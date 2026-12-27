# CareSim: Margaret — One-Page Engineering Design Note

**Target Context:** Australian VET Aged-Care Communication Training (**CHC33021 Certificate III in Individual Support** · **Aged Care Quality Standard 1: Consumer Dignity & Choice**) · **Zero real student or resident PII.**

---

## 1. Key Design Choices

- **Low-Latency Voice via Gemini Live (`v1beta` / `gemini-4-live`):** Preserved the battle-tested 16 kHz PCM `AudioRecorder` and 24 kHz PCM `AudioStreamer` AudioWorklets while upgrading `GenAILiveClient` to `v1beta` with `inputAudioTranscription`, `outputAudioTranscription`, and sliding-window `contextWindowCompression` enabled, streaming mic PCM via `realtimeInput.audio`.
- **Non-Blocking Tool Telemetry & Minimalist Student UX:** Margaret updates internal state via asynchronous `update_resident_state` tool calls (Trust 0–100, Agitation 0–100, Detected Approach, Memory Anchors). Because `@google/genai@0.14.1` strips `scheduling` in its default serializer, the client sends `scheduling: "SILENT"` directly on telemetry-only tool responses to prevent duplicate spoken turns while keeping audio smooth. Telemetry lives inside a collapsible **Trainer Telemetry** drawer (closed by default; shifts desktop layout cleanly without covering transcripts).
- **Dual-Layer Student Distress Safety Net:** Relying solely on LLM judgment for acute student distress is a single point of failure. CareSim pairs the model's `escalate_student_distress` tool with a deterministic client-side transcript guard (`distressGuard.ts`) and a manual **Pause / Need a Break** button. If acute distress cues appear (e.g., *"I'm panicking"*, *"I'm crying"*, *"reminds me of my mum/nan"*) and the model has not escalated within **1.5 s**, the client forces `PAUSED_ESCALATED`, mutes Margaret, releases mic tracks, and speaks a calm, zero-penalty Trainer/Assessor handoff via `window.speechSynthesis`.
- **Firewall-Safe Fallback & Server-Side Key Isolation:** Institutional networks often block raw WebSockets. A pre-session **Standard Voice Fallback** toggle switches seamlessly to browser Web Speech API + `POST /api/fallback-turn` (strict JSON via `gemini-3.5-flash-lite`), driving the same state machine and safety net. `GEMINI_API_KEY` stays strictly in local `.env` behind `server/index.js` (`SERVER_PORT=4000`, avoiding collision with CRA's `PORT=3000`), with `POST /api/token` supporting ephemeral tokens and a localhost-only dev fallback.

---

## 2. Current Limitations

- **Fallback Browser Variance:** `SpeechRecognition` and `speechSynthesis` voice quality vary across browsers (best in Chrome/Edge); a text input fallback is included for unsupported browsers.
- **Ephemeral Token SDK Dependency:** The pinned `@google/genai@0.14.1` SDK does not expose `authTokens.create`; in local dev, `/api/token` falls back to localhost-only config and blocks non-localhost requests with HTTP `503`.
- **Gemini Live Multi-Turn Maturity:** Live WebSocket audio (`gemini-4-live`) exhibits occasional tool-response continuation and turn-detection quirks across longer sessions compared to the deterministic turn-by-turn **Standard Voice Fallback** (`gemini-3.5-flash-lite`), which is recommended for classroom reliability until SDK/model updates stabilize Live turn handling.
- **Text-Based Deterministic Guard:** The 1.5 s client-side watcher inspects finalized transcripts for lexical distress cues and does not yet perform vocal-prosody or acoustic-sobbing detection independently of the Live model.
- **In-Memory Session State:** Sessions are ephemeral with Markdown export (`.md`) and no LMS/database persistence yet.

---

## 3. Estimated Cost per 5-Minute Session

| Mode / Configuration | Est. Cost / 5-Min Session | Notes |
| :--- | :--- | :--- |
| **Gemini Live (Paid Tier — Baseline)** | **~$0.19 – $0.20 USD** | Includes quadratic audio/text context re-billing across multi-turn conversation + end-of-session evaluation call. |
| **Gemini Live + `contextWindowCompression`** | **~$0.14 – $0.15 USD** | Sliding-window compression caps quadratic token growth on longer role-plays while preserving memory anchors. |
| **Standard Voice Fallback (HTTP + Web Speech)** | **~$0.03 – $0.05 USD** | Browser-side STT/TTS with structured JSON text turns and evaluation via Gemini Flash. |
| **Free Tier (Prototyping Only)** | **$0.00 USD** | Strictly for non-PII synthetic prototyping; not suitable for production student cohorts. |

---

## 4. Next Steps

1. **Production Ephemeral Tokens & Live SDK Upgrade:** Upgrade `@google/genai` once compatible and enforce short-lived single-use ephemeral tokens in deployed environments, plus tune `gemini-4-live` multi-turn VAD/tool-response handling with automated WebSocket integration tests.
2. **Expanded CHC33021 Scenario Bank:** Add configurable aged-care personas (e.g., medication refusal, mealtime support, family conflict) with trainer-selectable difficulty presets.
3. **VET LMS & Trainer Workflow Integration:** Add LTI 1.3 / Canvas/Moodle handoff so de-identified scorecards and wellbeing escalation alerts route directly to assigned VET assessors.
4. **Clinical Educator Co-Design:** Validate distress triggers, Australian-English phrasing, and Standard 1 rubric calibration with practicing CHC33021 trainers before classroom pilots.
