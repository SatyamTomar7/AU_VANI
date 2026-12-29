export type CallStatus =
  | "idle"
  | "listening"
  | "thinking"
  | "speaking"
  | "escalated"
  | "ended";

export type CallLanguage = "en" | "hi" | "hinglish";
export type AuthStatus = "UNVERIFIED" | "VERIFIED";
export type Department =
  | "Fraud Desk"
  | "Cards Team"
  | "Loans Team"
  | "General Support";

export interface TranscriptTurn {
  role: "user" | "assistant";
  text: string;
  tts_available?: boolean;
}

export interface TurnTimestamps {
  t_vad_end: number | null;
  t_stt_done: number | null;
  t_llm_first_token: number | null;
  t_api_done: number | null;
  t_tts_first_byte: number | null;
  t_turn_complete: number | null;
}

export interface VoiceTurnMetrics {
  timestamps: TurnTimestamps;
  ttfa_ms: number | null;
  turn_latency_ms: number | null;
  backend_lookup_ms: number | null;
  indicative_cost_inr: number;
}
