import { describe, expect, it } from "vitest";
import {
  SentenceSplitter,
  splitSentences,
} from "../src/voice/tts/sentenceSplitter";

describe("sentence splitter", () => {
  it("does not split decimals or p.a. abbreviations", () => {
    expect(
      splitSentences("Rate is 7.25% p.a. for 1 year. Anything else?"),
    ).toEqual([
      "Rate is 7.25% p.a. for 1 year.",
      "Anything else?",
    ]);
  });

  it("flushes a Hindi sentence ending with the danda", () => {
    const splitter = new SentenceSplitter();
    expect(splitter.push("यह सही है।")).toEqual(["यह सही है।"]);
    expect(splitter.flush()).toEqual([]);
  });
});
