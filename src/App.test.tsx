import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import App from "./App";
import { ActiveVoiceStudio } from "./components/caresim/ActiveVoiceStudio";
import { FeedbackScorecard } from "./components/caresim/FeedbackScorecard";

beforeEach(() => {
  global.fetch = jest.fn(() =>
    Promise.resolve({
      ok: true,
      json: () =>
        Promise.resolve({
          status: "ok",
          apiKeyConfigured: true,
          liveModel: "gemini-4-live",
          textModel: "gemini-3.5-flash-lite",
        }),
    })
  ) as unknown as typeof fetch;
});

afterEach(() => {
  jest.resetAllMocks();
});

test("renders CareSim pre-session briefing and backend health check", async () => {
  render(<App />);
  expect(
    screen.getByText(/CareSim — Aged Care Communication Lab/i)
  ).toBeInTheDocument();
  expect(await screen.findByText(/Backend ready/i)).toBeInTheDocument();
});

test("allows switching voice engine mode on briefing screen", async () => {
  render(<App />);
  await screen.findByText(/Backend ready/i);
  const fallbackRadio = screen.getByRole("radio", {
    name: /Standard Voice Fallback/i,
  });
  fireEvent.click(fallbackRadio);
  expect(fallbackRadio).toHaveAttribute("aria-checked", "true");
});

test("ActiveVoiceStudio exposes manual Pause / Need a Break control", () => {
  const onPauseSession = jest.fn();
  render(
    <ActiveVoiceStudio
      voiceMode="gemini_live"
      isMuted={false}
      isListening={true}
      isSpeaking={false}
      isThinking={false}
      inputVolume={0}
      outputVolume={0}
      transcript={[]}
      liveUserPartial=""
      liveMargaretPartial=""
      error={null}
      onToggleMute={jest.fn()}
      onPauseSession={onPauseSession}
      onEndSession={jest.fn(() => Promise.resolve())}
      onSendFallbackText={jest.fn(() => Promise.resolve())}
    />
  );

  fireEvent.click(screen.getByRole("button", { name: /Pause \/ Need a Break/i }));
  expect(onPauseSession).toHaveBeenCalledTimes(1);
});

test("FeedbackScorecard shows Retry and transcript recovery when evaluation fails", () => {
  const onRetry = jest.fn(() => Promise.resolve());
  render(
    <FeedbackScorecard
      isEvaluating={false}
      evaluation={null}
      transcript={[
        {
          id: "1",
          speaker: "Student",
          text: "Good morning Margaret, no rush at all.",
          timestamp: "2026-12-27T10:00:00.000Z",
        },
      ]}
      error="Evaluation request failed (500)."
      onRetryEvaluation={onRetry}
      onStartNewSession={jest.fn()}
    />
  );

  expect(screen.getByText(/Evaluation request failed/i)).toBeInTheDocument();
  expect(
    screen.getByText(/Good morning Margaret, no rush at all./i)
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: /Download Transcript/i })
  ).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: /Retry Evaluation/i }));
  expect(onRetry).toHaveBeenCalledTimes(1);
});
