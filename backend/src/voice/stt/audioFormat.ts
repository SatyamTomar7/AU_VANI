export const REQUIRED_SAMPLE_RATE_HZ = 16_000;

export class UnsupportedAudioFormatError extends Error {
  readonly code = "UNSUPPORTED_AUDIO_FORMAT";

  constructor(message = "Audio must be 16 kHz mono 16-bit PCM WAV") {
    super(message);
    this.name = "UnsupportedAudioFormatError";
  }
}

export function assertPcmWavFormat(audio: Buffer): void {
  if (
    !Buffer.isBuffer(audio) ||
    audio.length < 44 ||
    audio.toString("ascii", 0, 4) !== "RIFF" ||
    audio.toString("ascii", 8, 12) !== "WAVE"
  ) {
    throw new UnsupportedAudioFormatError();
  }

  let formatCode: number | undefined;
  let channels: number | undefined;
  let sampleRate: number | undefined;
  let byteRate: number | undefined;
  let blockAlign: number | undefined;
  let bitsPerSample: number | undefined;
  let hasAudioData = false;
  const riffEnd = audio.readUInt32LE(4) + 8;
  if (riffEnd > audio.length || riffEnd < 44) {
    throw new UnsupportedAudioFormatError();
  }

  for (let offset = 12; offset + 8 <= riffEnd; ) {
    const chunkName = audio.toString("ascii", offset, offset + 4);
    const chunkSize = audio.readUInt32LE(offset + 4);
    const chunkStart = offset + 8;
    const chunkEnd = chunkStart + chunkSize;
    if (chunkEnd > riffEnd) {
      throw new UnsupportedAudioFormatError();
    }

    if (chunkName === "fmt ") {
      if (chunkSize < 16) {
        throw new UnsupportedAudioFormatError();
      }
      formatCode = audio.readUInt16LE(chunkStart);
      channels = audio.readUInt16LE(chunkStart + 2);
      sampleRate = audio.readUInt32LE(chunkStart + 4);
      byteRate = audio.readUInt32LE(chunkStart + 8);
      blockAlign = audio.readUInt16LE(chunkStart + 12);
      bitsPerSample = audio.readUInt16LE(chunkStart + 14);
    } else if (chunkName === "data") {
      hasAudioData = chunkSize > 0;
    }

    offset = chunkEnd + (chunkSize % 2);
  }

  if (
    formatCode !== 1 ||
    channels !== 1 ||
    sampleRate !== REQUIRED_SAMPLE_RATE_HZ ||
    byteRate !== REQUIRED_SAMPLE_RATE_HZ * 2 ||
    blockAlign !== 2 ||
    bitsPerSample !== 16 ||
    !hasAudioData
  ) {
    throw new UnsupportedAudioFormatError();
  }
}
