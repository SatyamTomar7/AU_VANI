import { appendAuditEvent } from "../audit/auditService";
import type { AuditEventType } from "../audit/eventTypes";
import { queryKnowledgeBase, type KnowledgeBaseIntent, type KnowledgeBaseResult } from "../knowledge/hybridRetriever";
import {
  extractIntent,
  LlmUnavailableError,
  streamVerbalResponse,
  type LlmAnsweredBy,
  type IntentExtractionResult,
  type PolicyPayload,
  type SentenceCallback,
} from "../llm/llmAdapter";
import {
  renderFixedTemplate,
  type Department,
  type FixedTemplatePayload,
  type ResponseLanguage,
} from "../llm/templates";
import { performHandoff } from "../handoff/handoffService";
import { redis } from "../db/redis";
import { verifySimulatedOtp, type SimulatedOtpVerificationResult } from "../policy/authGate";
import {
  executePolicyDecision,
  type PolicyDecision,
  type StructuredIntent,
} from "../policy/policyEngine";
import {
  enforceOutputPrivacy,
  redactInputForLLM,
} from "../policy/piiRedactor";
import {
  getState,
  saveTurnFields,
  type CallSessionState,
} from "../policy/sessionStore";
import { matchConfirmation } from "../policy/confirmationMatcher";
import { getTier, IntentName, RiskTier } from "../policy/tierPolicy";
import { LOW_CONFIDENCE, effectiveConfidence } from "../voice/stt/confidence";
import {
  LatencyTracker,
  type VoiceTurnMetrics,
} from "../voice/latencyTracker";
import { z } from "zod";

const FAILED_TURN_TTL_SECONDS = 1800;
const FILLER_DELAY_MS = 800;
const MAX_HISTORY_ENTRIES = 40;
const turnInputSchema = z.object({
  text: z.string().max(8000),
  sttConfidence: z.number().min(0).max(1).nullable().optional(),
});
const criticalAuditTypes = new Set<AuditEventType>([
  "POLICY_HARD_BLOCK",
  "ACTION_VERIFIED_SUCCESS",
  "ACTION_FAILED",
  "ESCALATED",
  "CALL_CLOSED",
]);
const tierOneIntents = new Set<string>([
  IntentName.KB_QUERY,
  IntentName.RATE_QUERY,
  IntentName.PRODUCT_RECOMMENDATION,
]);

export interface TurnInput {
  text: string;
  sttConfidence?: number | null;
}

export type TurnDecisionKind =
  | PolicyDecision["decision"]
  | "LOW_CONFIDENCE_REPEAT"
  | "LLM_UNAVAILABLE";

export interface TurnHooks {
  onSentence?: SentenceCallback;
  onFiller?: (sentence: string) => void | Promise<void>;
  signal?: AbortSignal;
}

export interface TurnResult {
  spoken_text: string;
  decision: TurnDecisionKind;
  intent: string;
  tier: RiskTier;
  entities: Record<string, unknown>;
  department?: Extract<PolicyDecision, { decision: "ESCALATE" }>["department"];
  provider_used?: LlmAnsweredBy;
  latency: VoiceTurnMetrics;
  audit_event_types: AuditEventType[];
}

export interface HandoffService {
  handoff(
    interactionId: string,
    intent: string,
    reason: string,
  ): Promise<Department>;
}

let handoffService: HandoffService = { handoff: performHandoff };

export function setHandoffService(service?: HandoffService): void {
  handoffService = service ?? { handoff: performHandoff };
}

function failedTurnKey(interactionId: string): string {
  return `orchestrator:failed-turns:${interactionId}`;
}

function validIntent(value: string): value is IntentName {
  return Object.values(IntentName).some((intent) => intent === value);
}

function mapClarificationOption(
  utterance: string,
  options: NonNullable<CallSessionState["pending_clarification"]>["options"],
): number | null {
  const tokens = utterance.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const matches = new Set<number>();
  const digits = utterance.match(/(?<!\d)\d{4}(?!\d)/g) ?? [];
  options.forEach((option, index) => {
    if (digits.some((last4) => option.last4.slice(-4) === last4)) {
      matches.add(index);
    }
    const label = option.label.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    if (
      label.length > 0 &&
      tokens.some((_, start) =>
        label.every((word, offset) => tokens[start + offset] === word),
      )
    ) {
      matches.add(index);
    }
  });
  return matches.size === 1 ? [...matches][0] : null;
}

function bareAgentIntent(text: string): IntentName | null {
  const words = text.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.length === 1 &&
    ["agent", "human", "representative", "operator", "insaan"].includes(words[0])
    ? IntentName.REQUEST_HUMAN_AGENT
    : null;
}

function likelyTierOne(text: string): boolean {
  if (/\b(?:my|mera|meri|mere|मेरा|मेरी|मेरे)\b/iu.test(text)) {
    return false;
  }
  return /\b(?:rate|rates|interest|fee|fees|charges?|fixed deposit|fd|savings account|loan|credit card|debit card|eligibility|product|recommend|features?|services?)\b|ब्याज|दर|शुल्क|फीस|एफडी|बचत खाता|लोन|ऋण|कार्ड|उत्पाद|सुविधा/iu.test(
    text,
  );
}

function anticipatedKnowledgeIntent(text: string): KnowledgeBaseIntent {
  if (/\b(?:rate|rates|interest|fee|fees|charges?)\b|ब्याज|दर|शुल्क|फीस/iu.test(text)) {
    return "RATE_QUERY";
  }
  if (/\b(?:recommend|recommendation|which product|suitable|best product)\b|सुझाव|कौन सा उत्पाद/iu.test(text)) {
    return "PRODUCT_RECOMMENDATION";
  }
  return "KB_QUERY";
}

function filler(language: ResponseLanguage): string {
  const phrases: Record<ResponseLanguage, string> = {
    en: "Please hold on while I check that.",
    hi: "कृपया रुकिए, मैं जाँच कर रहा/रही हूँ।",
    hinglish: "Please hold karein, main check kar raha/rahi hoon.",
  };
  return phrases[language];
}

function repeatPrompt(language: ResponseLanguage): string {
  const phrases: Record<ResponseLanguage, string> = {
    en: "Sorry, I didn't catch that. Could you please repeat?",
    hi: "क्षमा कीजिए, मुझे सुनाई नहीं दिया। कृपया फिर से बताइए।",
    hinglish: "Sorry, mujhe samajh nahi aaya. Please phir se kahiye.",
  };
  return phrases[language];
}

function retryReply(language: ResponseLanguage): string {
  const phrases: Record<ResponseLanguage, string> = {
    en: "I couldn't process that just now. Please try again.",
    hi: "मैं अभी इसे पूरा नहीं कर सका/सकी। कृपया फिर कोशिश करें।",
    hinglish: "Main abhi yeh process nahi kar saka/saki. Please phir try karein.",
  };
  return phrases[language];
}

function greeting(language: ResponseLanguage): string {
  const phrases: Record<ResponseLanguage, string> = {
    en: "Hello. How can I help you today?",
    hi: "नमस्ते। मैं आज आपकी कैसे मदद कर सकता/सकती हूँ?",
    hinglish: "Namaste. Main aaj aapki kya madad kar sakta/sakti hoon?",
  };
  return phrases[language];
}

function safeEntityContext(
  entities: Record<string, unknown>,
): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(entities)) {
    if (/(?:otp|pin|cvv|password|passcode|account_number|card_number)/i.test(key)) {
      continue;
    }
    if (typeof value === "string") {
      safe[key] = redactInputForLLM(value).sanitizedText;
    } else if (typeof value === "number" || typeof value === "boolean" || value === null) {
      safe[key] = value;
    }
  }
  return safe;
}

function getPolicyPayload(decision: PolicyDecision): PolicyPayload | null {
  switch (decision.decision) {
    case "REQUIRE_AUTH":
      return { kind: "REQUIRE_AUTH" };
    case "ASK_CLARIFICATION":
      return {
        kind: "ASK_CLARIFICATION",
        field: decision.field,
        options: decision.options,
      };
    case "REQUIRE_CONFIRMATION":
      return {
        kind: "REQUIRE_CONFIRMATION",
        intent: decision.prompt_data.intent as IntentName.BLOCK_CARD | IntentName.UPDATE_CARD_CHANNEL | IntentName.LOG_DISPUTE_TICKET,
        card_category: decision.prompt_data.card_category,
        card_last4: decision.prompt_data.card_last4,
        block_type: decision.prompt_data.block_type,
        channel: decision.prompt_data.channel,
        channel_enabled: decision.prompt_data.channel_enabled,
      };
    case "READ_RESULT":
      return {
        kind: "READ_RESULT",
        intent: decision.intent as IntentName.GET_SAVINGS_BALANCE | IntentName.GET_FD_DETAILS | IntentName.GET_LOAN_DETAILS | IntentName.GET_CREDIT_CARD_DETAILS | IntentName.GET_DEBIT_CARD_STATUS | IntentName.GET_LAST_5_TXNS | IntentName.GET_RELATIONSHIP_SUMMARY,
        payload: decision.payload,
      } as PolicyPayload;
    case "READ_FAILED":
      return { kind: "READ_FAILED", intent: decision.intent as IntentName, reason: decision.reason };
    case "ACTION_VERIFIED_SUCCESS":
      return { kind: "ACTION_VERIFIED_SUCCESS", reference_id: decision.reference_id };
    case "ACTION_FAILED":
      return { kind: "ACTION_FAILED", reason: decision.reason };
    case "CONFIRMATION_REJECTED":
      return { kind: "CONFIRMATION_REJECTED" };
    case "ESCALATE":
      return { kind: "ESCALATE", department: decision.department };
    case "ALLOW_TIER_1":
      return null;
  }
}

function addPolicyAuditTypes(
  auditTypes: Set<AuditEventType>,
  decision: PolicyDecision,
  state: CallSessionState,
): void {
  switch (decision.decision) {
    case "ASK_CLARIFICATION":
      auditTypes.add("CLARIFICATION_ASKED");
      break;
    case "REQUIRE_CONFIRMATION":
      auditTypes.add("CONFIRMATION_REQUESTED");
      break;
    case "ACTION_VERIFIED_SUCCESS":
      auditTypes.add("MOCK_API_CALLED");
      auditTypes.add("ACTION_VERIFIED_SUCCESS");
      if (state.pending_action) {
        auditTypes.add("CONFIRMATION_RECEIVED");
      }
      break;
    case "ACTION_FAILED":
      auditTypes.add("ACTION_FAILED");
      if (state.pending_action) {
        auditTypes.add("CONFIRMATION_RECEIVED");
        if (
          decision.reason !== "INVALID_PENDING_ACTION" &&
          decision.reason !== "UNSUPPORTED_PENDING_ACTION"
        ) {
          auditTypes.add("MOCK_API_CALLED");
        }
      }
      break;
    case "READ_RESULT":
    case "READ_FAILED":
      break;
    case "CONFIRMATION_REJECTED":
      auditTypes.add("CONFIRMATION_REJECTED");
      break;
    case "ESCALATE":
      auditTypes.add("ESCALATED");
      if (
        decision.reason === "TIER_4_HARD_BLOCK" ||
        decision.reason === "POLICY_OVERRIDE_ATTEMPT" ||
        decision.reason === "INVALID_STRUCTURED_INTENT"
      ) {
        auditTypes.add("POLICY_HARD_BLOCK");
      }
      break;
    case "REQUIRE_AUTH":
    case "ALLOW_TIER_1":
      break;
  }
}

function knowledgeContent(result: Extract<KnowledgeBaseResult, { grounded: true }>): string {
  const parts = result.context_snippets.map(
    (chunk) => `${chunk.source_doc} — ${chunk.section}: ${chunk.content}`,
  );
  for (const row of result.rate_rows) {
    parts.push(
      JSON.stringify({
        effective_date: row.effective_date,
        category: row.category,
        product_name: row.product_name,
        tenure_or_slab: row.tenure_or_slab,
        rate_percent: row.rate_percent,
        senior_citizen_rate: row.senior_citizen_rate,
        charges_or_notes: row.charges_or_notes,
        source_doc: row.source_doc,
      }),
    );
  }
  return parts.join("\n").slice(0, 12_000);
}

async function handleTurnInternal(
  interactionId: string,
  input: TurnInput,
  hooks: TurnHooks = {},
  forcedIntent?: string,
): Promise<TurnResult> {
  const state = await getState(interactionId);
  if (!state) {
    throw new Error("CALL_SESSION_NOT_FOUND");
  }

  const rawText = input.text;
  const confidence = effectiveConfidence({
    transcript: rawText,
    language: state.language,
    confidence: input.sttConfidence ?? null,
  });
  const tracker = new LatencyTracker();
  const startedAt = performance.now();
  tracker.mark("t_vad_end", startedAt);
  tracker.mark("t_stt_done", startedAt);
  const auditTypes = new Set<AuditEventType>();
  const recordAudit = (
    type: AuditEventType,
    payload: Record<string, unknown>,
  ): Promise<void> | undefined => {
    auditTypes.add(type);
    const pending = appendAuditEvent(interactionId, { type, payload });
    if (criticalAuditTypes.has(type)) {
      return pending;
    }
    void pending.catch((error: unknown) => {
      console.error(
        "Audit event queue failed:",
        error instanceof Error ? error.name : "UnknownError",
      );
    });
    return undefined;
  };
  const redacted = redactInputForLLM(rawText);
  if (redacted.redactions.length > 0) {
    recordAudit("PII_REDACTED", { redactions: redacted.redactions });
  }
  const userText = redacted.sanitizedText;
  const sentSentences: string[] = [];
  let firstSentence = true;
  let verbalUsage = { input_tokens: 0, output_tokens: 0 };
  const emitSentence = async (sentence: string): Promise<void> => {
    const privacy = enforceOutputPrivacy(sentence);
    let safeSentence = privacy.text;
    if (privacy.blocked) {
      recordAudit("PII_REDACTED", {
        stage: "OUTPUT",
        reasons: privacy.reasons,
      });
      safeSentence = retryReply(state.language);
    }
    sentSentences.push(safeSentence);
    if (firstSentence) {
      tracker.mark("t_tts_first_byte");
      firstSentence = false;
    }
    await hooks.onSentence?.(safeSentence);
  };

  const saveTurn = async (
    intent: string,
    entities: Record<string, unknown>,
    streak: number,
  ): Promise<void> => {
    const assistantText = sentSentences.join(" ");
    const history = [
      ...state.conversation_history,
      {
        role: "user" as const,
        text: userText,
        intent,
        entity_context: safeEntityContext(entities),
      },
      { role: "assistant" as const, text: assistantText },
    ].slice(-MAX_HISTORY_ENTRIES);
    await saveTurnFields(interactionId, {
      conversation_history: history,
      low_confidence_streak: streak,
    });
  };

  const baseResult = (
    spokenText: string,
    decision: TurnDecisionKind,
    intent: string,
    entities: Record<string, unknown>,
    providerUsed: LlmAnsweredBy | undefined,
    streak: number,
    department?: TurnResult["department"],
  ): TurnResult => {
    tracker.mark("t_turn_complete");
    const latency = tracker.snapshot();
    void recordAudit("LATENCY_METRICS", {
      ...latency,
      provider_used: providerUsed ?? "template",
    });
    return {
      spoken_text: spokenText,
      decision,
      intent,
      tier: getTier(intent),
      entities,
      ...(department ? { department } : {}),
      ...(providerUsed ? { provider_used: providerUsed } : {}),
      latency,
      audit_event_types: [...auditTypes],
    };
  };

  if (confidence < LOW_CONFIDENCE) {
    const streak = state.low_confidence_streak + 1;
    const escalation = streak >= 2;
    const text = escalation
      ? "ESCALATE"
      : "LOW_CONFIDENCE_REPEAT";
    let department: TurnResult["department"];
    if (escalation) {
      department = await handoffService.handoff(
        interactionId,
        "UNKNOWN_INTENT",
        "LOW_CONFIDENCE",
      );
      auditTypes.add("ESCALATED");
      await emitSentence(renderFixedTemplate(
        { kind: "ESCALATE", department },
        state.language,
      )?.[0] ?? retryReply(state.language));
    } else {
      await emitSentence(repeatPrompt(state.language));
    }
    await saveTurn("UNKNOWN_INTENT", {}, streak);
    return baseResult(
      sentSentences.join(" "),
      text,
      "UNKNOWN_INTENT",
      {},
      "template",
      streak,
      department,
    );
  }

  let fillerTimer: ReturnType<typeof setTimeout> | undefined;
  let fillerFired = false;
  const startFillerTimer = () => {
    if (!hooks.onFiller) {
      return;
    }
    fillerTimer = setTimeout(() => {
      fillerFired = true;
      const pending = hooks.onFiller?.(filler(state.language));
      if (pending && typeof pending.then === "function") {
        void pending.catch((error: unknown) => {
          console.error(
            "Filler callback failed:",
            error instanceof Error ? error.name : "UnknownError",
          );
        });
      }
    }, FILLER_DELAY_MS);
  };

  const matchedConfirmation = state.pending_action
    ? matchConfirmation(rawText, state.pending_action)
    : null;
  const clarificationMatch = state.pending_clarification
    ? mapClarificationOption(rawText, state.pending_clarification.options)
    : null;
  const humanIntent = bareAgentIntent(rawText);
  const fastIntent = forcedIntent ??
    (state.pending_action
      ? IntentName.CONFIRMATION_REPLY
      : state.pending_clarification && clarificationMatch !== null
        ? IntentName.CLARIFICATION_REPLY
        : humanIntent ?? undefined);

  const entities: Record<string, unknown> = {};
  let intent = fastIntent ?? "UNKNOWN_INTENT";
  let extracted: IntentExtractionResult | undefined;
  let providerUsed: LlmAnsweredBy | undefined;
  let recoverableFailure: unknown;
  let decision: PolicyDecision | undefined;
  let knowledge: KnowledgeBaseResult | undefined;
  let handoffDepartment: TurnResult["department"];
  const canPrefetchKnowledge =
    !state.pending_action &&
    !state.pending_clarification &&
    !fastIntent &&
    likelyTierOne(userText);
  const anticipatedIntent = canPrefetchKnowledge
    ? anticipatedKnowledgeIntent(userText)
    : undefined;
  const prefetchedKnowledge: Promise<
    { ok: true; result: KnowledgeBaseResult } | { ok: false; error: unknown }
  > | undefined = anticipatedIntent
    ? queryKnowledgeBase(userText, anticipatedIntent).then(
        (result) => ({ ok: true as const, result }),
        (error: unknown) => ({ ok: false as const, error }),
      )
    : undefined;

  const respondToFailure = async (
    failedIntent: string,
    failedEntities: Record<string, unknown>,
  ): Promise<TurnResult> => {
    const failedCount = await redis.incr(failedTurnKey(interactionId));
    if (failedCount === 1) {
      await redis.expire(failedTurnKey(interactionId), FAILED_TURN_TTL_SECONDS);
    }
    let resultDecision: TurnDecisionKind = "LLM_UNAVAILABLE";
    let department: TurnResult["department"];
    if (failedCount >= 2) {
      resultDecision = "ESCALATE";
      department = await handoffService.handoff(
        interactionId,
        failedIntent,
        "CONSECUTIVE_BACKEND_FAILURES",
      );
      await emitSentence(renderFixedTemplate(
        { kind: "ESCALATE", department },
        state.language,
      )?.[0] ?? retryReply(state.language));
    } else {
      await emitSentence(retryReply(state.language));
    }
    await saveTurn(failedIntent, failedEntities, state.low_confidence_streak);
    return baseResult(
      sentSentences.join(" "),
      resultDecision,
      failedIntent,
      failedEntities,
      "template",
      state.low_confidence_streak,
      department,
    );
  };

  tracker.mark("t_llm_first_token");
  startFillerTimer();
  try {
    if (!fastIntent) {
      try {
        extracted = await extractIntent(
          userText,
          state.conversation_history.map(({ role, intent: historyIntent, entity_context }) => ({
            role,
            ...(historyIntent ? { intent: historyIntent } : {}),
            ...(entity_context ? { entity_context } : {}),
          })),
          {
            pending_intent_after_auth: state.pending_intent_after_auth,
            pending_clarification: state.pending_clarification,
            pending_action: state.pending_action
              ? {
                  intent: state.pending_action.intent,
                  params: state.pending_action.params,
                }
              : null,
          },
          { signal: hooks.signal },
        );
      } catch (error) {
        if (!(error instanceof LlmUnavailableError)) {
          throw error;
        }
        recoverableFailure = error;
      }
      if (!recoverableFailure && extracted) {
        intent = extracted.intent;
        Object.assign(entities, extracted.entities);
        providerUsed = extracted.provider_used;
        recordAudit("INTENT_DETECTED", {
          intent,
          tier: getTier(intent),
          provider_used: providerUsed,
        });
      }
    } else {
      if (!validIntent(intent)) {
        intent = "UNKNOWN_INTENT";
      }
      recordAudit("INTENT_DETECTED", {
        intent,
        tier: getTier(intent),
        source: forcedIntent ? "AUTH_RESUME" : "FAST_PATH",
      });
    }

    if (!recoverableFailure) {
      const structuredIntent: StructuredIntent = {
        intent,
        entities,
        ...(state.pending_action
          ? { is_confirmation: matchedConfirmation === "CONFIRM" }
          : {}),
      };
      decision = await executePolicyDecision(interactionId, structuredIntent, rawText);
      addPolicyAuditTypes(auditTypes, decision, state);

      if (decision.decision === "ESCALATE") {
        handoffDepartment = await handoffService.handoff(
          interactionId,
          intent,
          decision.reason,
        );
      }

      if (
        decision.decision === "ALLOW_TIER_1" &&
        tierOneIntents.has(decision.intent)
      ) {
        const kbIntent = decision.intent as KnowledgeBaseIntent;
        try {
          if (anticipatedIntent === kbIntent && prefetchedKnowledge) {
            const prefetched = await prefetchedKnowledge;
            if (!prefetched.ok) {
              throw prefetched.error;
            }
            knowledge = prefetched.result;
          } else {
            knowledge = await queryKnowledgeBase(userText, kbIntent);
          }
        } catch (error) {
          recoverableFailure = error;
        }
        if (knowledge?.abstain) {
          recordAudit("KB_ABSTENTION", {
            intent: decision.intent,
            max_similarity_score: knowledge.max_similarity_score,
          });
        }
      }
    }
  } catch (error) {
    if (error instanceof LlmUnavailableError) {
      recoverableFailure = error;
    } else {
      throw error;
    }
  } finally {
    if (fillerTimer) {
      clearTimeout(fillerTimer);
    }
  }
  tracker.mark("t_api_done");

  if (recoverableFailure !== undefined) {
    if (
      !(recoverableFailure instanceof LlmUnavailableError) &&
      !decision
    ) {
      throw recoverableFailure;
    }
    return respondToFailure(intent, entities);
  }

  if (!decision) {
    throw new Error("POLICY_DECISION_NOT_AVAILABLE");
  }
  const payload = getPolicyPayload(decision);
  let responseProvider: LlmAnsweredBy = providerUsed ?? "template";

  if (
    decision.decision === "ALLOW_TIER_1" &&
    tierOneIntents.has(decision.intent) &&
    knowledge
  ) {
    if (knowledge?.abstain) {
      await emitSentence(renderFixedTemplate(
        { kind: "ABSTAIN", escalate_suggestion: true },
        state.language,
      )?.[0] ?? retryReply(state.language));
    } else if (knowledge) {
      const kind = decision.intent === IntentName.PRODUCT_RECOMMENDATION
        ? "PRODUCT_RECOMMENDATION"
        : "KB_ANSWER";
      const kbPayload: PolicyPayload = kind === "PRODUCT_RECOMMENDATION"
        ? {
            kind,
            content: knowledgeContent(knowledge),
            sources: knowledge.sources,
            requires_disclaimer: true,
          }
        : {
            kind,
            content: knowledgeContent(knowledge),
            sources: knowledge.sources,
            requires_disclaimer: knowledge.requires_disclaimer,
          };
      let verbal;
      try {
        verbal = await streamVerbalResponse(
          kbPayload,
          state.language,
          emitSentence,
          hooks.signal ?? new AbortController().signal,
        );
      } catch (error) {
        if (!(error instanceof LlmUnavailableError)) {
          throw error;
        }
        return respondToFailure(intent, entities);
      }
      responseProvider = verbal.provider_used;
      verbalUsage = {
        input_tokens: verbal.input_tokens,
        output_tokens: verbal.output_tokens,
      };
    }
  } else if (payload) {
    const sentences = renderFixedTemplate(payload as FixedTemplatePayload, state.language);
    if (sentences) {
      for (const sentence of sentences) {
        await emitSentence(sentence);
      }
    } else {
      await emitSentence(retryReply(state.language));
    }
  } else if (intent === IntentName.GREETING) {
    await emitSentence(greeting(state.language));
  } else {
    await emitSentence(retryReply(state.language));
  }

  if (hooks.signal?.aborted) {
    throw new DOMException("The response was aborted", "AbortError");
  }
  const successfulIntent =
    decision.decision === "ALLOW_TIER_1"
      ? decision.intent
      : state.pending_action && (
          decision.decision === "ACTION_VERIFIED_SUCCESS" ||
          decision.decision === "ACTION_FAILED" ||
          decision.decision === "CONFIRMATION_REJECTED"
        )
        ? state.pending_action.intent
        : intent;
  const finalStreak = 0;
  await saveTurn(successfulIntent, entities, finalStreak);
  await redis.del(failedTurnKey(interactionId));
  tracker.recordUsage({
    llm_provider: responseProvider === "openai" ||
      responseProvider === "gemini" ||
      responseProvider === "groq"
      ? responseProvider
      : "template",
    llm_input_tokens: verbalUsage.input_tokens,
    llm_output_tokens: verbalUsage.output_tokens,
    tts_characters: sentSentences.join(" ").length,
  });
  const result = baseResult(
    sentSentences.join(" "),
    decision.decision,
    intent,
    entities,
    responseProvider,
    finalStreak,
    decision.decision === "ESCALATE"
      ? handoffDepartment ?? decision.department
      : undefined,
  );
  if (fillerFired) {
    result.latency = tracker.snapshot();
  }
  return result;
}

export function handleTurn(
  interactionId: string,
  input: TurnInput,
  hooks?: TurnHooks,
): Promise<TurnResult> {
  return handleTurnInternal(
    z.string().min(1).parse(interactionId),
    turnInputSchema.parse(input),
    hooks,
  );
}

export interface OtpSubmitResult {
  verification: SimulatedOtpVerificationResult;
  turn?: TurnResult;
}

export async function handleOtpSubmit(
  interactionId: string,
  otp: string,
): Promise<OtpSubmitResult> {
  const verification = await verifySimulatedOtp(interactionId, otp);
  if (!verification.verified) {
    if (verification.escalate) {
      const state = await getState(interactionId);
      await handoffService.handoff(
        interactionId,
        state?.pending_intent_after_auth ?? "UNKNOWN_INTENT",
        "OTP_FAILURE",
      );
    }
    return { verification };
  }
  const state = await getState(interactionId);
  if (!state?.pending_intent_after_auth) {
    return { verification };
  }
  const pendingIntent = state.pending_intent_after_auth;
  const turn = await handleTurnInternal(
    interactionId,
    { text: "Please continue my previous request.", sttConfidence: 1 },
    undefined,
    validIntent(pendingIntent) ? pendingIntent : "UNKNOWN_INTENT",
  );
  return { verification, turn };
}
