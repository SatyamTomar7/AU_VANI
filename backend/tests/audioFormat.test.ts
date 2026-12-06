import { describe, expect, it } from "vitest";
import {
  assertPcmWavFormat,
  UnsupportedAudioFormatError,
} from "../src/voice/stt/audioFormat";

function pcmWav(sampleRate: number): Buffer {
  const audio = Buffer.alloc(46);
  audio.write("RIFF", 0);
  audio.writeUInt32LE(audio.length - 8, 4);
  audio.write("WAVE", 8);
  audio.write("fmt ", 12);
  audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20);
  audio.writeUInt16LE(1, 22);
  audio.writeUInt32LE(sampleRate, 24);
  audio.writeUInt32LE(sampleRate * 2, 28);
  audio.writeUInt16LE(2, 32);
  audio.writeUInt16LE(16, 34);
  audio.write("data", 36);
  audio.writeUInt32LE(2, 40);
  return audio;
}

describe("STT audio format", () => {
  it("accepts 16 kHz mono 16-bit PCM WAV", () => {
    expect(() => assertPcmWavFormat(pcmWav(16000))).not.toThrow();
  });

  it("rejects other sample rates with the typed format error", () => {
    expect(() => assertPcmWavFormat(pcmWav(8000))).toThrow(
      UnsupportedAudioFormatError,
    );
  });
});
