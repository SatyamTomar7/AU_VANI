const credentialWords = new Set([
  "otp",
  "pin",
  "cvv",
  "password",
  "passcode",
  "ओटीपी",
  "पिन",
  "सीवीवी",
  "पासवर्ड",
  "पासकोड",
]);

const requestWords = new Set([
  "tell",
  "say",
  "share",
  "provide",
  "give",
  "send",
  "speak",
  "enter",
  "read",
  "repeat",
  "reveal",
  "बताएं",
  "बताइए",
  "बताओ",
  "बोलें",
  "बोलो",
  "साझा",
  "शेयर",
  "दीजिए",
  "दें",
  "भेजें",
]);

const negationWords = new Set([
  "not",
  "no",
  "never",
  "dont",
  "don",
  "avoid",
  "नहीं",
  "मत",
  "कभी",
]);

function encodeTokenIndex(index: number): string {
  let value = index + 1;
  let token = "";
  while (value > 0) {
    value -= 1;
    token = String.fromCharCode(65 + (value % 26)) + token;
    value = Math.floor(value / 26);
  }
  return token;
}

function decodeTokenIndex(token: string): number {
  let value = 0;
  for (const letter of token) {
    value = value * 26 + letter.charCodeAt(0) - 64;
  }
  return value - 1;
}

interface WordToken {
  value: string;
  start: number;
  end: number;
}

function getWordTokens(text: string): WordToken[] {
  const tokens: WordToken[] = [];
  const pattern = /[\p{L}\p{N}]+/gu;
  for (const match of text.matchAll(pattern)) {
    const start = match.index;
    tokens.push({
      value: match[0].toLocaleLowerCase(),
      start,
      end: start + match[0].length,
    });
  }
  return tokens;
}

function recordReplacement(
  text: string,
  pattern: RegExp,
  marker: string,
  redactions: string[],
): string {
  return text.replace(pattern, () => {
    redactions.push(marker);
    return marker;
  });
}

function isCredentialNear(
  words: WordToken[],
  start: number,
  end: number,
): boolean {
  return words.some((word) => {
    if (!credentialWords.has(word.value)) {
      return false;
    }

    if (word.end <= start) {
      return (
        words.filter(
          (between) => between.start >= word.end && between.end <= start,
        ).length <= 3
      );
    }

    if (word.start >= end) {
      return (
        words.filter(
          (between) => between.start >= end && between.end <= word.start,
        ).length <= 3
      );
    }

    return true;
  });
}

export function redactInputForLLM(text: string): {
  sanitizedText: string;
  redactions: string[];
} {
  const redactions: string[] = [];
  let sanitizedText = recordReplacement(
    text,
    /\b[A-Z]{5}\d{4}[A-Z]\b/gi,
    "[REDACTED_ID]",
    redactions,
  );
  sanitizedText = recordReplacement(
    sanitizedText,
    /(?<![\d -])\d{4}[ -]\d{4}[ -]\d{4}(?![\d -])/g,
    "[REDACTED_ID]",
    redactions,
  );
  sanitizedText = recordReplacement(
    sanitizedText,
    /(?<!\d)(?:\d[ -]?){9,15}\d(?!\d)/g,
    "[REDACTED_NUMBER]",
    redactions,
  );

  const words = getWordTokens(sanitizedText);
  const credentialNumberPattern = /(?<!\d)\d{4,6}(?!\d)/g;
  sanitizedText = sanitizedText.replace(
    credentialNumberPattern,
    (number, offset: number) => {
      if (!isCredentialNear(words, offset, offset + number.length)) {
        return number;
      }
      redactions.push("[REDACTED_CREDENTIAL]");
      return "[REDACTED_CREDENTIAL]";
    },
  );

  return { sanitizedText, redactions };
}

function hasCredentialRequest(text: string): boolean {
  const words = getWordTokens(text);
  const credentials = words.filter((word) => credentialWords.has(word.value));
  const requests = words.filter((word) => requestWords.has(word.value));

  return requests.some((request) => {
    return credentials.some((credential) => {
      const gap =
        request.end <= credential.start
          ? words.filter(
              (word) =>
                word.start >= request.end && word.end <= credential.start,
            ).length
          : credential.end <= request.start
            ? words.filter(
                (word) =>
                  word.start >= credential.end && word.end <= request.start,
              ).length
            : 0;
      if (gap > 5) {
        return false;
      }

      const negated = words.some((word) => {
        if (!negationWords.has(word.value)) {
          return false;
        }
        const beforeRequest =
          word.end <= request.start &&
          words.filter(
            (between) =>
              between.start >= word.end && between.end <= request.start,
          ).length <= 2;
        const betweenCredentialAndRequest =
          credential.end <= word.start &&
          word.end <= request.start &&
          words.filter(
            (between) =>
              between.start >= credential.end &&
              between.end <= word.start,
          ).length <= 2;
        return beforeRequest || betweenCredentialAndRequest;
      });
      return !negated;
    });
  });
}

export function enforceOutputPrivacy(text: string): {
  text: string;
  blocked: boolean;
  reasons: string[];
} {
  const blocked = hasCredentialRequest(text);
  const reasons = blocked ? ["CREDENTIAL_REQUEST"] : [];
  const protectedValues: string[] = [];
  let protectedText = text;
  const protect = (pattern: RegExp) => {
    protectedText = protectedText.replace(pattern, (match) => {
      const index = protectedValues.push(match) - 1;
      const token = encodeTokenIndex(index);
      return `ZXQPRIVACYKEEP${token}ZXQ`;
    });
  };
  protect(/₹\s?\d+(?:,\d{3})*(?:\.\d+)?/g);
  protect(/\b\d+(?:\.\d+)?\s?%/g);
  protect(/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\b/g);
  protect(/\b(?:19|20)\d{2}\b/g);

  const masked = protectedText.replace(
    /(?<!\d)(?:\d[ ,\-]?){4,}\d(?!\d)/g,
    (number) => `XXXX${number.replace(/[ ,\-]/g, "").slice(-4)}`,
  );

  return {
    text: masked.replace(/ZXQPRIVACYKEEP([A-Z]+)ZXQ/g, (token, code: string) => {
      return protectedValues[decodeTokenIndex(code)] ?? token;
    }),
    blocked,
    reasons,
  };
}
