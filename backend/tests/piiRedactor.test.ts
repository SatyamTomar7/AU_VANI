import { describe, expect, it } from "vitest";
import {
  enforceOutputPrivacy,
  redactInputForLLM,
} from "../src/policy/piiRedactor";

describe("redactInputForLLM", () => {
  it("redacts a short credential near its credential word", () => {
    const result = redactInputForLLM("my otp is 482913");

    expect(result.sanitizedText).toBe("my otp is [REDACTED_CREDENTIAL]");
  });

  it("does not redact a card number ending in four digits", () => {
    expect(redactInputForLLM("card ending 4821").sanitizedText).toBe(
      "card ending 4821",
    );
  });

  it.each([
    "card 1234 5678 9012 3456",
    "account 123456789012",
    "phone 9876543210",
  ])("masks a long numeric identifier in %s", (text) => {
    expect(redactInputForLLM(text).sanitizedText).not.toContain(
      text.match(/\d[\d -]*\d/)?.[0],
    );
    expect(redactInputForLLM(text).sanitizedText).toContain(
      "[REDACTED_NUMBER]",
    );
  });

  it("redacts Aadhaar-style groups and PAN identifiers", () => {
    expect(redactInputForLLM("1234-5678-9012").sanitizedText).toContain(
      "[REDACTED_ID]",
    );
    expect(redactInputForLLM("ABCDE1234F").sanitizedText).toContain(
      "[REDACTED_ID]",
    );
  });
});

describe("enforceOutputPrivacy", () => {
  it("blocks requests for credentials", () => {
    const result = enforceOutputPrivacy("please tell me your OTP");

    expect(result.blocked).toBe(true);
    expect(result.reasons).toContain("CREDENTIAL_REQUEST");
  });

  it("does not block a warning against sharing credentials", () => {
    expect(enforceOutputPrivacy("Never share your OTP").blocked).toBe(false);
  });

  it("masks long numbers while preserving rupee amounts, percentages, and dates", () => {
    const result = enforceOutputPrivacy(
      "Card 1234567890123456; balance ₹25,000; rate 6.5%; date 2026-12-06",
    );

    expect(result.text).toContain("XXXX3456");
    expect(result.text).toContain("₹25,000");
    expect(result.text).toContain("6.5%");
    expect(result.text).toContain("2026-12-06");
  });
});
