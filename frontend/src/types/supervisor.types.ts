import type { CallLanguage, Department } from "./call.types";

export type CallSentiment = "NEUTRAL" | "FRUSTRATED" | "DISTRESSED";

export interface SupervisorContextCard {
  interaction_id: string;
  department: Department;
  priority: "NORMAL" | "HIGH";
  customer_name: string | null;
  masked_cif: string | null;
  masked_mobile: string | null;
  detected_language: CallLanguage;
  sentiment: CallSentiment;
  auth_status: "VERIFIED" | "UNVERIFIED";
  intent_summary: string;
  actions_taken: string[];
  escalation_reason: string;
  masked_transcript: string;
  timestamp: string;
  integration_mode: "SIMULATED_BANK_INTEGRATION";
}

export interface AuditLogSummary {
  interaction_id: string;
  started_at: string;
  ended_at: string | null;
  language: string | null;
  auth_status: string;
  outcome: string | null;
  escalated_to: string | null;
  clarification_count: number;
}

export interface AuditLogRecord extends AuditLogSummary {
  cif_id: string | null;
  events_json: unknown[];
  low_confidence_streak: number;
  integration_mode: "SIMULATED_BANK_INTEGRATION";
}

export interface FrictionAnalytics {
  top_unresolved_intents: { intent: string; count: number }[];
  escalation_by_department: { department: Department; count: number }[];
  high_friction_journeys: {
    interaction_id: string;
    started_at: string;
    ended_at: string | null;
    clarification_count: number;
    low_confidence_streak: number;
    outcome: string | null;
    escalated_to: string | null;
  }[];
  avg_latency_ms: {
    ttfa_ms: number | null;
    turn_latency_ms: number | null;
    backend_lookup_ms: number | null;
  };
  provider_usage: { provider_used: string; calls: number }[];
}
