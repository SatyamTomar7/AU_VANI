import type { STTTranscription } from "./sttProvider";

export const LOW_CONFIDENCE = 0.55;

export function effectiveConfidence(result: STTTranscription): number {
  if (result.confidence !== null) {
    return result.confidence;
  }

  const transcript = result.transcript.trim();
  const words = transcript.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (!transcript || words.length < 2) {
    return 0.3;
  }

  const tokens = transcript.split(/\s+/u).filter(Boolean);
  const lexicalTokens = tokens.filter((token) => /[\p{L}]/u.test(token));
  if (lexicalTokens.length / tokens.length < 0.5) {
    return 0.4;
  }
  return 0.8;
}
