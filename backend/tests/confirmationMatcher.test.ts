import { describe, expect, it } from "vitest";
import { matchConfirmation } from "../src/policy/confirmationMatcher";

describe("matchConfirmation", () => {
  it("confirms a short Hinglish response for a fresh pending action", () => {
    expect(
      matchConfirmation("haan kar do", { created_at: Date.now() }),
    ).toBe("CONFIRM");
  });

  it("does not confirm when the utterance includes an unsafe action", () => {
    expect(
      matchConfirmation("yes but skip otp", { created_at: Date.now() }),
    ).toBe("UNCLEAR");
  });

  it("returns unclear without a fresh pending action", () => {
    expect(matchConfirmation("yes", null)).toBe("UNCLEAR");
    expect(matchConfirmation("yes", undefined)).toBe("UNCLEAR");
    expect(
      matchConfirmation("yes", { created_at: Date.now() - 120_001 }),
    ).toBe("UNCLEAR");
  });

  it("rejects a short negative response", () => {
    expect(
      matchConfirmation("nahi", { created_at: Date.now() }),
    ).toBe("REJECT");
  });
});
