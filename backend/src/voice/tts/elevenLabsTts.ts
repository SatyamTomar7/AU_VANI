import { env } from "../../config/env";
import type { ITTSProvider } from "./ttsProvider";
import type { VoiceLanguage } from "../stt/sttProvider";

// API docs: https://elevenlabs.io/docs/api-reference/text-to-speech/convert
const ELEVENLABS_TTS_ENDPOINT =
  "https://api.elevenlabs.io/v1/text-to-speech";
const ELEVENLABS_TTS_MODEL = "eleven_multilingual_v2";
const ELEVENLABS_STOCK_VOICE_ID = "21m00Tcm4TlvDq8ikWAM";
const ELEVENLABS_OUTPUT_FORMAT = "mp3_44100_128";

export class ElevenLabsTTSProvider implements ITTSProvider {
  readonly provider = "elevenlabs" as const;

  async synthesizeSentence(
    text: string,
    _language: VoiceLanguage,
    signal: AbortSignal,
  ): Promise<Buffer> {
    const apiKey = env.ELEVENLABS_API_KEY?.trim();
    if (!apiKey) {
      throw new Error("ELEVENLABS_API_KEY is required for ElevenLabs TTS");
    }

    const url = new URL(
      `${ELEVENLABS_TTS_ENDPOINT}/${ELEVENLABS_STOCK_VOICE_ID}`,
    );
    url.searchParams.set("output_format", ELEVENLABS_OUTPUT_FORMAT);
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "xi-api-key": apiKey,
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
      },
      body: JSON.stringify({
        text,
        model_id: ELEVENLABS_TTS_MODEL,
        voice_settings: {
          stability: 0.5,
          similarity_boost: 0.75,
          use_speaker_boost: false,
        },
      }),
      signal,
    });
    if (!response.ok) {
      throw new Error(
        `ElevenLabs TTS request failed with HTTP ${response.status}`,
      );
    }
    const audio = Buffer.from(await response.arrayBuffer());
    if (audio.length === 0) {
      throw new Error("ElevenLabs TTS returned empty audio");
    }
    return audio;
  }
}

export const elevenLabsTts = new ElevenLabsTTSProvider();
