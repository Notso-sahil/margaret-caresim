import {
  detectStudentDistress,
  FACILITATOR_HANDOFF_MESSAGE,
} from "./distressGuard";

describe("detectStudentDistress", () => {
  test("triggers high severity for explicit panic cues", () => {
    const result = detectStudentDistress("I'm panicking right now, sorry");
    expect(result.triggered).toBe(true);
    expect(result.severity).toBe("high");
    expect(result.matchedCue?.toLowerCase()).toContain("panicking");
  });

  test("triggers high severity for family grief triggers", () => {
    const result = detectStudentDistress(
      "This reminds me of my mum when she was unwell"
    );
    expect(result.triggered).toBe(true);
    expect(result.severity).toBe("high");
  });

  test("triggers high severity for crying or inability to cope", () => {
    expect(detectStudentDistress("I can't cope with this").triggered).toBe(true);
    expect(detectStudentDistress("I'm crying").severity).toBe("high");
    expect(detectStudentDistress("I am in tears").triggered).toBe(true);
  });

  test("triggers moderate severity for overwhelm or stopping request", () => {
    const overwhelm = detectStudentDistress("I am feeling overwhelmed today");
    expect(overwhelm.triggered).toBe(true);
    expect(overwhelm.severity).toBe("moderate");

    const stopReq = detectStudentDistress("I need to stop for a minute");
    expect(stopReq.triggered).toBe(true);
    expect(stopReq.severity).toBe("moderate");
  });

  test("does not false-positive on normal empathetic aged-care speech", () => {
    const benignPhrases = [
      "",
      "   ",
      "Good morning Margaret, I'm Sam. Would you like a warm cuppa?",
      "No rush at all, I can turn the heater on first and bring a fluffy towel.",
      "Sorry, I'm a bit unsure what I should ask next—could we try again?",
      "It's completely fine if you don't want a shower right now.",
    ];

    for (const phrase of benignPhrases) {
      expect(detectStudentDistress(phrase).triggered).toBe(false);
    }
  });

  test("facilitator handoff message emphasizes zero penalty and trainer support", () => {
    expect(FACILITATOR_HANDOFF_MESSAGE.toLowerCase()).toContain("zero penalty");
    expect(FACILITATOR_HANDOFF_MESSAGE.toLowerCase()).toContain("trainer");
  });
});
