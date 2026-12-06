import { afterEach, describe, expect, it, vi } from "vitest";

const { providerConfig } = vi.hoisted(() => ({
  providerConfig: {
    STT_PROVIDER: "sarvam" as "sarvam" | "deepgram",
    VOICE_PROVIDER_TIMEOUT_MS: 50,
  },
}));

vi.mock("../src/config/env", () => ({ env: providerConfig }));

import { createSttFactory } from "../src/voice/stt/sttFactory";
import type { ISTTProvider, STTTranscription } from "../src/voice/stt/sttProvider";

function validPcmWav(): Buffer {
  const audio = Buffer.alloc(46);
  audio.write("RIFF", 0);
  audio.writeUInt32LE(audio.length - 8, 4);
  audio.write("WAVE", 8);
  audio.write("fmt ", 12);
  audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20);
  audio.writeUInt16LE(1, 22);
  audio.writeUInt32LE(16000, 24);
  audio.writeUInt32LE(32000, 28);
  audio.writeUInt16LE(2, 32);
  audio.writeUInt16LE(16, 34);
  audio.write("data", 36);
  audio.writeUInt32LE(2, 40);
  return audio;
}

afterEach(() => {
  vi.restoreAllMocks();
  providerConfig.STT_PROVIDER = "sarvam";
});

describe("STT factory", () => {
  it("uses and records the fallback when the primary provider fails", async () => {
    const transcription: STTTranscription = {
      transcript: "Balance available",
      language: "en",
      confidence: 0.9,
    };
    const primary: ISTTProvider = {
      provider: "sarvam",
      transcribeChunk: vi.fn().mockRejectedValue(new Error("provider failure")),
    };
    const fallback: ISTTProvider = {
      provider: "deepgram",
      transcribeChunk: vi.fn().mockResolvedValue(transcription),
    };
    const factory = createSttFactory(
      { sarvam: primary, deepgram: fallback },
      50,
    );

    await expect(factory.transcribeChunk(validPcmWav(), "en")).resolves.toEqual(
      {
        ...transcription,
        provider_used: "deepgram",
        fallback_used: true,
      },
    );
    expect(primary.transcribeChunk).toHaveBeenCalledOnce();
    expect(fallback.transcribeChunk).toHaveBeenCalledOnce();
  });
});
