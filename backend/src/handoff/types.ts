import type { Department } from "../llm/templates";
import type { CallLanguage, CallSentiment } from "../policy/sessionStore";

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
