const KNOWN_ABBREVIATION_AT_END =
  /(?:^|[\s([{])(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|e\.g|i\.e|p\.a|a\.m|p\.m)\.$/iu;
const SINGLE_LETTER_ABBREVIATION_AT_END = /(?:^|[\s([{])[a-z]\.$/iu;

function isDecimalPoint(text: string, index: number): boolean {
  return (
    index > 0 &&
    index + 1 < text.length &&
    /\d/u.test(text[index - 1]) &&
    /\d/u.test(text[index + 1])
  );
}

function isAbbreviationPoint(text: string, index: number): boolean {
  const prefix = text.slice(0, index + 1);
  if (KNOWN_ABBREVIATION_AT_END.test(prefix)) {
    return true;
  }
  if (!SINGLE_LETTER_ABBREVIATION_AT_END.test(prefix)) {
    return false;
  }
  const next = text[index + 1];
  return next === undefined || /[\p{L}]/u.test(next);
}

function isBoundary(text: string, index: number): boolean {
  const character = text[index];
  if (character === "।" || character === "?" || character === "!") {
    return true;
  }
  if (character !== "." || isDecimalPoint(text, index)) {
    return false;
  }
  return !isAbbreviationPoint(text, index);
}

export class SentenceSplitter {
  private buffer = "";

  push(token: string): string[] {
    this.buffer += token;
    return this.flushCompleteSentences();
  }

  flush(): string[] {
    const remainder = this.buffer.trim();
    this.buffer = "";
    return remainder ? [remainder] : [];
  }

  private flushCompleteSentences(): string[] {
    const sentences: string[] = [];
    for (let index = 0; index < this.buffer.length; index += 1) {
      if (!isBoundary(this.buffer, index)) {
        continue;
      }

      let end = index + 1;
      while (
        end < this.buffer.length &&
        /[?!।]/u.test(this.buffer[end])
      ) {
        end += 1;
      }
      const sentence = this.buffer.slice(0, end).trim();
      if (sentence) {
        sentences.push(sentence);
      }
      this.buffer = this.buffer.slice(end).trimStart();
      index = -1;
    }
    return sentences;
  }
}

export function splitSentences(text: string): string[] {
  const splitter = new SentenceSplitter();
  return [...splitter.push(text), ...splitter.flush()];
}
