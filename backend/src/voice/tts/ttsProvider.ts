import type { VoiceLanguage } from "../stt/sttProvider";

export type TTSProviderName = "sarvam" | "elevenlabs";

export interface ITTSProvider {
  readonly provider: TTSProviderName;
  synthesizeSentence(
    text: string,
    language: VoiceLanguage,
    signal: AbortSignal,
  ): Promise<Buffer>;
}
