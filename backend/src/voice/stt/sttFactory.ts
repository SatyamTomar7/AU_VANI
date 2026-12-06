import { env } from "../../config/env";
import { runWithProviderFallback } from "../providerFallback";
import { assertPcmWavFormat } from "./audioFormat";
import { deepgramStt } from "./deepgramStt";
import { sarvamStt } from "./sarvamStt";
import type {
  ISTTProvider,
  STTProviderName,
  STTTranscription,
  VoiceLanguage,
} from "./sttProvider";

// STT runs per utterance after VAD end; if TTFA misses the Phase 8d target, move to streaming STT.
export interface STTFactoryResult extends STTTranscription {
  provider_used: STTProviderName;
  fallback_used: boolean;
}

export interface STTFactory {
  transcribeChunk(
    audio: Buffer,
    languageHint?: VoiceLanguage,
    signal?: AbortSignal,
  ): Promise<STTFactoryResult>;
}

export function createSttFactory(
  providers: Record<STTProviderName, ISTTProvider> = {
    sarvam: sarvamStt,
    deepgram: deepgramStt,
  },
  timeoutMs = env.VOICE_PROVIDER_TIMEOUT_MS ?? 4000,
): STTFactory {
  const primaryName = env.STT_PROVIDER;
  const fallbackName: STTProviderName =
    primaryName === "sarvam" ? "deepgram" : "sarvam";
  const primary = providers[primaryName];
  const fallback = providers[fallbackName];

  return {
    async transcribeChunk(audio, languageHint, signal) {
      assertPcmWavFormat(audio);
      const result = await runWithProviderFallback(
        {
          name: primaryName,
          run: (attemptSignal) =>
            primary.transcribeChunk(audio, languageHint, attemptSignal),
        },
        {
          name: fallbackName,
          run: (attemptSignal) =>
            fallback.transcribeChunk(audio, languageHint, attemptSignal),
        },
        timeoutMs,
        signal,
      );
      return {
        ...result.value,
        provider_used: result.providerUsed,
        fallback_used: result.fallbackUsed,
      };
    },
  };
}

export const sttFactory = createSttFactory();
