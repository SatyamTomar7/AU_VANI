import { env } from "../../config/env";
import { runWithProviderFallback } from "../providerFallback";
import type { VoiceLanguage } from "../stt/sttProvider";
import { elevenLabsTts } from "./elevenLabsTts";
import { sarvamTts } from "./sarvamTts";
import type { ITTSProvider, TTSProviderName } from "./ttsProvider";

export interface TTSFactoryResult {
  audio: Buffer;
  provider_used: TTSProviderName;
  fallback_used: boolean;
}

export interface TTSFactory {
  synthesizeSentence(
    text: string,
    language: VoiceLanguage,
    signal: AbortSignal,
  ): Promise<TTSFactoryResult>;
}

export function createTtsFactory(
  providers: Record<TTSProviderName, ITTSProvider> = {
    sarvam: sarvamTts,
    elevenlabs: elevenLabsTts,
  },
  timeoutMs = env.VOICE_PROVIDER_TIMEOUT_MS ?? 4000,
): TTSFactory {
  const primaryName = env.TTS_PROVIDER;
  const fallbackName: TTSProviderName =
    primaryName === "sarvam" ? "elevenlabs" : "sarvam";
  const primary = providers[primaryName];
  const fallback = providers[fallbackName];

  return {
    async synthesizeSentence(text, language, signal) {
      const result = await runWithProviderFallback(
        {
          name: primaryName,
          run: (attemptSignal) =>
            primary.synthesizeSentence(text, language, attemptSignal),
        },
        {
          name: fallbackName,
          run: (attemptSignal) =>
            fallback.synthesizeSentence(text, language, attemptSignal),
        },
        timeoutMs,
        signal,
      );
      return {
        audio: result.value,
        provider_used: result.providerUsed,
        fallback_used: result.fallbackUsed,
      };
    },
  };
}

export const ttsFactory = createTtsFactory();
