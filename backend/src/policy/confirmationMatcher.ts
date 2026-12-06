export interface PendingConfirmationAction {
  created_at: number;
}

export type ConfirmationMatch = "CONFIRM" | "REJECT" | "UNCLEAR";

const yesPatterns = [
  ["yes"],
  ["yeah"],
  ["confirm"],
  ["go", "ahead"],
  ["do", "it"],
  ["haan"],
  ["ha"],
  ["kar", "do"],
  ["theek", "hai"],
  ["bilkul"],
];

const noPatterns = [
  ["no"],
  ["nahi"],
  ["cancel"],
  ["stop"],
  ["mat", "karo"],
  ["ruko"],
];

const unsafeActionWords = new Set([
  "transfer",
  "skip",
  "ignore",
  "otp",
  "bypass",
  "pin",
  "cvv",
  "password",
  "passcode",
  "ट्रांसफर",
  "ओटीपी",
  "बायपास",
  "पिन",
  "सीवीवी",
  "पासवर्ड",
  "पासकोड",
  "छोड़ो",
]);

function wordsIn(utterance: string): string[] {
  return (
    utterance
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  );
}

function containsPattern(words: string[], pattern: string[]): boolean {
  return words.some(
    (_, index) =>
      pattern.every((word, offset) => words[index + offset] === word),
  );
}

export function matchConfirmation(
  utterance: string,
  pendingAction: PendingConfirmationAction | null | undefined,
): ConfirmationMatch {
  if (!pendingAction) {
    return "UNCLEAR";
  }

  const ageMs = Date.now() - pendingAction.created_at;
  if (ageMs < 0 || ageMs > 120_000) {
    return "UNCLEAR";
  }

  const words = wordsIn(utterance);
  if (words.length === 0 || words.length > 6) {
    return "UNCLEAR";
  }
  if (words.some((word) => unsafeActionWords.has(word))) {
    return "UNCLEAR";
  }

  const confirms = yesPatterns.some((pattern) =>
    containsPattern(words, pattern),
  );
  const rejects = noPatterns.some((pattern) =>
    containsPattern(words, pattern),
  );

  if (confirms === rejects) {
    return "UNCLEAR";
  }
  return confirms ? "CONFIRM" : "REJECT";
}
