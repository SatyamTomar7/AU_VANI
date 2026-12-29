export type STTProviderName = "sarvam" | "deepgram";
export type TTSProviderName = "sarvam" | "elevenlabs";
export type LLMProviderName = "openai" | "gemini" | "groq" | "template";

export interface TurnTimestamps {
  t_vad_end: number | null;
  t_stt_done: number | null;
  t_llm_first_token: number | null;
  t_api_done: number | null;
  t_tts_first_byte: number | null;
  t_turn_complete: number | null;
}

export interface VoiceTurnUsage {
  stt_provider: STTProviderName;
  stt_seconds: number;
  llm_provider: LLMProviderName;
  llm_input_tokens: number;
  llm_output_tokens: number;
  tts_provider: TTSProviderName;
  tts_characters: number;
}

export interface VoiceTurnMetrics {
  timestamps: TurnTimestamps;
  ttfa_ms: number | null;
  turn_latency_ms: number | null;
  backend_lookup_ms: number | null;
  indicative_cost_inr: number;
}

// Indicative only; check against current provider pricing before using for billing.
export const INDICATIVE_UNIT_PRICES_INR = {
  usd_to_inr: 86,
  stt_inr_per_minute: {
    sarvam: 0.49,
  },
  stt_usd_per_minute: {
    deepgram_nova3_multilingual: 0.0052,
  },
  llm_usd_per_million_tokens: {
    openai_gpt_4o_mini: { input: 0.15, output: 0.6 },
    gemini_2_5_flash: { input: 0.3, output: 2.5 },
    groq_gpt_oss_20b: { input: 0.17, output: 0.36 },
    template: { input: 0, output: 0 },
  },
  tts_inr_per_thousand_characters: {
    sarvam_bulbul_v4_flash: 2,
  },
  tts_usd_per_thousand_characters: {
    elevenlabs_multilingual_v2: 0.08,
  },
} as const;

const initialTimestamps = (): TurnTimestamps => ({
  t_vad_end: null,
  t_stt_done: null,
  t_llm_first_token: null,
  t_api_done: null,
  t_tts_first_byte: null,
  t_turn_complete: null,
});

const initialUsage = (): VoiceTurnUsage => ({
  stt_provider: "sarvam",
  stt_seconds: 0,
  llm_provider: "openai",
  llm_input_tokens: 0,
  llm_output_tokens: 0,
  tts_provider: "sarvam",
  tts_characters: 0,
});

function durationBetween(start: number | null, end: number | null): number | null {
  return start !== null && end !== null && end >= start ? end - start : null;
}

function costInr(usage: VoiceTurnUsage): number {
  const { usd_to_inr: usdToInr } = INDICATIVE_UNIT_PRICES_INR;
  const sttCost =
    usage.stt_provider === "sarvam"
      ? (usage.stt_seconds / 60) *
        INDICATIVE_UNIT_PRICES_INR.stt_inr_per_minute.sarvam
      : (usage.stt_seconds / 60) *
        INDICATIVE_UNIT_PRICES_INR.stt_usd_per_minute
          .deepgram_nova3_multilingual *
        usdToInr;
  const llmPrices =
    usage.llm_provider === "openai"
      ? INDICATIVE_UNIT_PRICES_INR.llm_usd_per_million_tokens
          .openai_gpt_4o_mini
      : usage.llm_provider === "gemini"
        ? INDICATIVE_UNIT_PRICES_INR.llm_usd_per_million_tokens
            .gemini_2_5_flash
        : usage.llm_provider === "groq"
          ? INDICATIVE_UNIT_PRICES_INR.llm_usd_per_million_tokens
              .groq_gpt_oss_20b
          : INDICATIVE_UNIT_PRICES_INR.llm_usd_per_million_tokens.template;
  const llmCost =
    ((usage.llm_input_tokens * llmPrices.input +
      usage.llm_output_tokens * llmPrices.output) /
      1_000_000) *
    usdToInr;
  const ttsCost =
    usage.tts_provider === "sarvam"
      ? (usage.tts_characters / 1000) *
        INDICATIVE_UNIT_PRICES_INR.tts_inr_per_thousand_characters
          .sarvam_bulbul_v4_flash
      : (usage.tts_characters / 1000) *
        INDICATIVE_UNIT_PRICES_INR.tts_usd_per_thousand_characters
          .elevenlabs_multilingual_v2 *
        usdToInr;

  return sttCost + llmCost + ttsCost;
}

export class LatencyTracker {
  private readonly timestamps = initialTimestamps();
  private usage = initialUsage();

  mark(event: keyof TurnTimestamps, atMs = performance.now()): void {
    if (!Number.isFinite(atMs)) {
      throw new Error("Latency timestamp must be finite");
    }
    if (this.timestamps[event] === null) {
      this.timestamps[event] = atMs;
    }
  }

  recordUsage(usage: Partial<VoiceTurnUsage>): void {
    this.usage = { ...this.usage, ...usage };
  }

  snapshot(): VoiceTurnMetrics {
    const timestamps = { ...this.timestamps };
    return {
      timestamps,
      ttfa_ms: durationBetween(
        timestamps.t_vad_end,
        timestamps.t_tts_first_byte,
      ),
      turn_latency_ms: durationBetween(
        timestamps.t_vad_end,
        timestamps.t_turn_complete,
      ),
      backend_lookup_ms: durationBetween(
        timestamps.t_llm_first_token,
        timestamps.t_api_done,
      ),
      indicative_cost_inr: costInr(this.usage),
    };
  }
}
