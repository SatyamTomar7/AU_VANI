import { describe, expect, it } from "vitest";
import { encodePcmWav, PCM_SAMPLE_RATE } from "./wavEncoder.util";

describe("encodePcmWav", () => {
  it("writes a mono 16 kHz 16-bit PCM WAV header and the exact sample data", () => {
    const wav = encodePcmWav(new Float32Array([-1, 0, 1]));
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    const ascii = (offset: number, length: number) =>
      new TextDecoder().decode(wav.subarray(offset, offset + length));

    expect(ascii(0, 4)).toBe("RIFF");
    expect(view.getUint32(4, true)).toBe(wav.byteLength - 8);
    expect(ascii(8, 4)).toBe("WAVE");
    expect(ascii(12, 4)).toBe("fmt ");
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(PCM_SAMPLE_RATE);
    expect(view.getUint32(28, true)).toBe(PCM_SAMPLE_RATE * 2);
    expect(view.getUint16(32, true)).toBe(2);
    expect(view.getUint16(34, true)).toBe(16);
    expect(ascii(36, 4)).toBe("data");
    expect(view.getUint32(40, true)).toBe(6);
    expect(wav.byteLength).toBe(44 + 3 * 2);
    expect(view.getInt16(44, true)).toBe(-32768);
    expect(view.getInt16(46, true)).toBe(0);
    expect(view.getInt16(48, true)).toBe(32767);
  });
});
