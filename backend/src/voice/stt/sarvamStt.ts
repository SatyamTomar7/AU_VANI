import { z } from "zod";
import { env } from "../../config/env";
import type {
  ISTTProvider,
  STTTranscription,
  VoiceLanguage,
} from "./sttProvider";
import { assertPcmWavFormat } from "./audioFormat";

// API docs: https://docs.sarvam.ai/api-reference/speech-to-text/transcribe
const SARVAM_STT_ENDPOINT = "https://api.sarvam.ai/speech-to-text";
const SARVAM_STT_MODEL = "saaras:v4";
const SARVAM_STT_MODE = "codemix";

const responseSchema = z.object({
  transcript: z.string(),
  language_code: z.string().nullable().optional(),
});

function languageCode(languageHint?: VoiceLanguage): string {
  if (languageHint === "hi") {
    return "hi-IN";
  }
  if (languageHint === "en") {
    return "en-IN";
  }
  return "unknown";
}

function resultLanguage(
  detectedLanguage: string | null | undefined,
  languageHint?: VoiceLanguage,
): VoiceLanguage {
  const language = detectedLanguage?.split("-")[0].toLocaleLowerCase();
  if (language === "hi") {
    return languageHint === "hinglish" ? "hinglish" : "hi";
  }
  if (language === "en") {
    return languageHint === "hinglish" ? "hinglish" : "en";
  }
  return languageHint ?? "hinglish";
}

export class SarvamSTTProvider implements ISTTProvider {
  readonly provider = "sarvam" as const;

  async transcribeChunk(
    audio: Buffer,
    languageHint?: VoiceLanguage,
    signal?: AbortSignal,
  ): Promise<STTTranscription> {
    assertPcmWavFormat(audio);
    const apiKey = env.SARVAM_API_KEY?.trim();
    if (!apiKey) {
      throw new Error("SARVAM_API_KEY is required for Sarvam STT");
    }

    const form = new FormData();
    form.append(
      "file",
      new Blob([new Uint8Array(audio)], { type: "audio/wav" }),
      "utterance.wav",
    );
    form.set("model", SARVAM_STT_MODEL);
    form.set("mode", SARVAM_STT_MODE);
    form.set("language_code", languageCode(languageHint));

    const response = await fetch(SARVAM_STT_ENDPOINT, {
      method: "POST",
      headers: { "api-subscription-key": apiKey },
      body: form,
      signal: signal ?? AbortSignal.timeout(4000),
    });
    if (!response.ok) {
      throw new Error(`Sarvam STT request failed with HTTP ${response.status}`);
    }

    const parsed = responseSchema.safeParse(await response.json());
    if (!parsed.success) {
      throw new Error("Sarvam STT returned an invalid response");
    }

    return {
      transcript: parsed.data.transcript,
      language: resultLanguage(parsed.data.language_code, languageHint),
      confidence: null,
    };
  }
}

export const sarvamStt = new SarvamSTTProvider();
