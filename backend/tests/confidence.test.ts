import { describe, expect, it } from "vitest";
import {
  effectiveConfidence,
  LOW_CONFIDENCE,
} from "../src/voice/stt/confidence";

describe("effective confidence", () => {
  it("uses the low heuristic for an empty transcript", () => {
    expect(
      effectiveConfidence({
        transcript: "",
        language: "en",
        confidence: null,
      }),
    ).toBeLessThan(LOW_CONFIDENCE);
  });

  it("uses the normal heuristic for a six-word transcript", () => {
    expect(
      effectiveConfidence({
        transcript: "Please tell me your account balance",
        language: "en",
        confidence: null,
      }),
    ).toBeGreaterThan(LOW_CONFIDENCE);
  });
});
