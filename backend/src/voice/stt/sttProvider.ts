export type VoiceLanguage = "en" | "hi" | "hinglish";
export type STTProviderName = "sarvam" | "deepgram";

export interface STTTranscription {
  transcript: string;
  language: VoiceLanguage;
  confidence: number | null;
}

export interface ISTTProvider {
  readonly provider: STTProviderName;
  transcribeChunk(
    audio: Buffer,
    languageHint?: VoiceLanguage,
    signal?: AbortSignal,
  ): Promise<STTTranscription>;
}
