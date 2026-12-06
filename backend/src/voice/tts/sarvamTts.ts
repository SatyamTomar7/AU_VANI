import { z } from "zod";
import { env } from "../../config/env";
import type { VoiceLanguage } from "../stt/sttProvider";
import type { ITTSProvider } from "./ttsProvider";

// API docs: https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/rest-api
const SARVAM_TTS_ENDPOINT = "https://api.sarvam.ai/text-to-speech";
const SARVAM_TTS_MODEL = "bulbul:v4-flash";
// Fixed catalog voices; no user-supplied or cloned voice IDs are accepted.
const SPEAKERS: Record<VoiceLanguage, string> = {
  en: "simran_en_customer",
  hi: "simran_hi_assistant",
  hinglish: "simran_enhi_customer",
};

const responseSchema = z.object({
  audios: z.array(z.string()).min(1),
});

export class SarvamTTSProvider implements ITTSProvider {
  readonly provider = "sarvam" as const;

  async synthesizeSentence(
    text: string,
    language: VoiceLanguage,
    signal: AbortSignal,
  ): Promise<Buffer> {
    const apiKey = env.SARVAM_API_KEY?.trim();
    if (!apiKey) {
      throw new Error("SARVAM_API_KEY is required for Sarvam TTS");
    }

    const response = await fetch(SARVAM_TTS_ENDPOINT, {
      method: "POST",
      headers: {
        "api-subscription-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        text,
        language_code: language === "hi" ? "hi-IN" : "en-IN",
        model: SARVAM_TTS_MODEL,
        speaker: SPEAKERS[language],
        output_audio_codec: "wav",
      }),
      signal,
    });
    if (!response.ok) {
      throw new Error(`Sarvam TTS request failed with HTTP ${response.status}`);
    }

    const parsed = responseSchema.safeParse(await response.json());
    if (!parsed.success) {
      throw new Error("Sarvam TTS returned an invalid response");
    }
    const audio = Buffer.from(parsed.data.audios[0], "base64");
    if (audio.length === 0) {
      throw new Error("Sarvam TTS returned empty audio");
    }
    return audio;
  }
}

export const sarvamTts = new SarvamTTSProvider();
