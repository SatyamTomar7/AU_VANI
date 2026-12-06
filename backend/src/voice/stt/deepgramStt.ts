import { z } from "zod";
import { env } from "../../config/env";
import type {
  ISTTProvider,
  STTTranscription,
  VoiceLanguage,
} from "./sttProvider";
import { assertPcmWavFormat } from "./audioFormat";

// API docs: https://developers.deepgram.com/docs/multilingual-code-switching
// For containerized WAV, Deepgram reads the 16 kHz sample rate from the WAV header;
// its docs recommend omitting encoding and sample_rate query parameters.
const DEEPGRAM_STT_ENDPOINT = "https://api.deepgram.com/v1/listen";
const DEEPGRAM_STT_MODEL = "nova-3";

const responseSchema = z.object({
  results: z.object({
    channels: z.array(
      z.object({
        alternatives: z.array(
          z.object({
            transcript: z.string(),
            confidence: z.number().min(0).max(1).nullable().optional(),
            languages: z.array(z.string()).optional(),
          }),
        ),
      }),
    ),
  }),
});

function resultLanguage(
  detectedLanguages: string[] | undefined,
  languageHint?: VoiceLanguage,
): VoiceLanguage {
  const languages = new Set(
    (detectedLanguages ?? []).map((language) =>
      language.split("-")[0].toLocaleLowerCase(),
    ),
  );
  if (languages.has("en") && languages.has("hi")) {
    return "hinglish";
  }
  if (languageHint === "hinglish") {
    return "hinglish";
  }
  if (languages.has("hi")) {
    return "hi";
  }
  if (languages.has("en")) {
    return "en";
  }
  return languageHint ?? "hinglish";
}

export class DeepgramSTTProvider implements ISTTProvider {
  readonly provider = "deepgram" as const;

  async transcribeChunk(
    audio: Buffer,
    languageHint?: VoiceLanguage,
    signal?: AbortSignal,
  ): Promise<STTTranscription> {
    assertPcmWavFormat(audio);
    const apiKey = env.DEEPGRAM_API_KEY?.trim();
    if (!apiKey) {
      throw new Error("DEEPGRAM_API_KEY is required for Deepgram STT");
    }

    const url = new URL(DEEPGRAM_STT_ENDPOINT);
    url.searchParams.set("model", DEEPGRAM_STT_MODEL);
    url.searchParams.set("language", "multi");
    url.searchParams.set("smart_format", "true");
    const languageHints =
      languageHint === "en"
        ? ["en"]
        : languageHint === "hi"
          ? ["hi"]
          : ["en", "hi"];
    for (const language of languageHints) {
      url.searchParams.append("language_hint", language);
    }

    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Token ${apiKey}`,
        "Content-Type": "audio/wav",
      },
      body: new Blob([new Uint8Array(audio)], { type: "audio/wav" }),
      signal: signal ?? AbortSignal.timeout(4000),
    });
    if (!response.ok) {
      throw new Error(
        `Deepgram STT request failed with HTTP ${response.status}`,
      );
    }

    const parsed = responseSchema.safeParse(await response.json());
    const alternative = parsed.success
      ? parsed.data.results.channels[0]?.alternatives[0]
      : undefined;
    if (!alternative) {
      throw new Error("Deepgram STT returned an invalid response");
    }

    return {
      transcript: alternative.transcript,
      language: resultLanguage(alternative.languages, languageHint),
      confidence: alternative.confidence ?? null,
    };
  }
}

export const deepgramStt = new DeepgramSTTProvider();
