import { randomUUID } from "node:crypto";
import { z } from "zod";
import { appendAuditEvent } from "../audit/auditService";
import { bankClient } from "../mockBank/bankClient";
import {
  getCreditCardDetails,
  getDebitCardStatus,
  getFdDetails,
  getLast5Transactions,
  getLoanDetails,
  getRelationshipSummary,
  getSavingsBalance,
  type BlockType,
  type CardCategory,
  type CardChannel,
} from "../mockBank/bankService";
import { INTEGRATION_MODE, maskLast4, type BankReadResult, type BankWriteResult } from "../mockBank/types";
import { redis } from "../db/redis";
import {
  getState,
  isAuthValid,
  saveState,
  type CallSessionState,
} from "./sessionStore";
import { matchConfirmation } from "./confirmationMatcher";
import { detectPolicyOverrideAttempt, getTier, IntentName, RiskTier } from "./tierPolicy";
import { enforceOutputPrivacy, redactInputForLLM } from "./piiRedactor";

const POLICY_CONTEXT_TTL_SECONDS = 1800;
const clarificationContextSchema = z.object({
  intent: z.string(),
  params: z.record(z.unknown()),
  invalidParams: z.array(z.string()),
  misses: z.number().int().nonnegative(),
});

const structuredIntentSchema = z.object({
  intent: z.string().trim().min(1).max(128),
  params: z.record(z.unknown()).optional(),
  entities: z.record(z.unknown()).optional(),
  parameters: z.record(z.unknown()).optional(),
  is_confirmation: z.boolean().optional(),
});

const last4Schema = z.string().regex(/^\d{4}$/);
const cardCategorySchema = z.enum(["DEBIT", "CREDIT"]);
const blockTypeSchema = z.enum(["TEMPORARY", "PERMANENT"]);
const channelSchema = z.enum(["ECOM", "POS", "ATM"]);
const departmentSchema = z.enum([
  "Fraud Desk",
  "Cards Team",
  "Loans Team",
  "General Support",
]);

const monetaryFields = new Set([
  "amount",
  "balance",
  "emi_amount",
  "limit",
  "maturity_amount",
  "outstanding",
]);

type Department = z.infer<typeof departmentSchema>;

export interface StructuredIntent {
  intent: string;
  params?: Record<string, unknown>;
  entities?: Record<string, unknown>;
  parameters?: Record<string, unknown>;
  is_confirmation?: boolean;
}

interface NormalizedIntent {
  intent: string;
  params: Record<string, unknown>;
  invalidParams: string[];
}

interface PendingPolicyContext {
  intent: string;
  params: Record<string, unknown>;
  invalidParams: string[];
  misses: number;
}

export interface ConfirmationPromptData {
  intent: string;
  prompt: string;
  card_category?: CardCategory;
  card_last4?: string;
  channel?: CardChannel;
  channel_enabled?: boolean;
  block_type?: BlockType;
  priority?: "HIGH";
  connect_to?: Department;
}

export type PolicyDecision =
  | { decision: "ALLOW_TIER_1"; intent: string }
  | { decision: "REQUIRE_AUTH" }
  | {
      decision: "ASK_CLARIFICATION";
      field: string;
      options: { last4: string; label: string }[];
    }
  | {
      decision: "REQUIRE_CONFIRMATION";
      prompt_data: ConfirmationPromptData;
    }
  | {
      decision: "READ_RESULT";
      intent: string;
      payload: Record<string, unknown> | Record<string, unknown>[];
    }
  | { decision: "READ_FAILED"; intent: string; reason: string }
  | {
      decision: "ACTION_VERIFIED_SUCCESS";
      reference_id: string;
      payload: Record<string, unknown>;
    }
  | {
      decision: "ACTION_FAILED";
      reason: string;
      reference_id?: string;
    }
  | {
      decision: "CONFIRMATION_REJECTED";
    }
  | {
      decision: "ESCALATE";
      department: Department;
      reason: string;
      payload?: Record<string, unknown>;
    };

interface CardChoice {
  category: CardCategory;
  last4: string;
  label: string;
}

type CardResolution =
  | { kind: "RESOLVED"; card: CardChoice }
  | { kind: "AMBIGUOUS"; options: { last4: string; label: string }[] }
  | { kind: "NOT_FOUND" };

function clarificationContextKey(interactionId: string): string {
  return `policy:clarification:${interactionId}`;
}

function authContextKey(interactionId: string): string {
  return `policy:auth-intent:${interactionId}`;
}

function paramsFromStructuredIntent(
  parsed: z.infer<typeof structuredIntentSchema>,
): Record<string, unknown> {
  return {
    ...parsed.entities,
    ...parsed.parameters,
    ...parsed.params,
  };
}

function firstParam(
  params: Record<string, unknown>,
  ...keys: string[]
): unknown {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(params, key)) {
      return params[key];
    }
  }
  return undefined;
}

function isPresentParam(
  params: Record<string, unknown>,
  ...keys: string[]
): boolean {
  return keys.some((key) => Object.prototype.hasOwnProperty.call(params, key));
}

function normalizeLast4(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  if (last4Schema.safeParse(trimmed).success) {
    return trimmed;
  }
  if (/^X{4}\d{4}$/i.test(trimmed)) {
    return trimmed.slice(-4);
  }
  return undefined;
}

function safeSpeakableText(value: string): string {
  const redacted = redactInputForLLM(value);
  const privacy = enforceOutputPrivacy(redacted.sanitizedText);
  return privacy.blocked ? "[BLOCKED_CREDENTIAL_REQUEST]" : privacy.text;
}

function normalizeIntent(
  intent: string,
  rawParams: Record<string, unknown>,
): NormalizedIntent {
  const normalizedIntent = intent.trim().toUpperCase();
  const params: Record<string, unknown> = {};
  const invalidParams: string[] = [];

  const isSavingsIntent =
    normalizedIntent === IntentName.GET_SAVINGS_BALANCE ||
    normalizedIntent === IntentName.GET_LAST_5_TXNS;
  const isCardIntent =
    normalizedIntent === IntentName.GET_DEBIT_CARD_STATUS ||
    normalizedIntent === IntentName.BLOCK_CARD ||
    normalizedIntent === IntentName.UPDATE_CARD_CHANNEL;

  if (isSavingsIntent) {
    const accountLast4 = firstParam(
      rawParams,
      "account_last4",
      "accountLast4",
      "last4",
    );
    if (accountLast4 !== undefined) {
      const last4 = normalizeLast4(accountLast4);
      if (last4) {
        params.account_last4 = last4;
      } else {
        invalidParams.push("account_last4");
      }
    } else if (
      isPresentParam(rawParams, "account_number", "accountNumber")
    ) {
      invalidParams.push("account_last4");
    }
  }

  if (isCardIntent) {
    const cardLast4 = firstParam(
      rawParams,
      "card_last4",
      "cardLast4",
      "last4",
    );
    if (cardLast4 !== undefined) {
      const last4 = normalizeLast4(cardLast4);
      if (last4) {
        params.card_last4 = last4;
      } else {
        invalidParams.push("card_last4");
      }
    } else if (isPresentParam(rawParams, "card_number", "cardNumber")) {
      invalidParams.push("card_last4");
    }
  }

  if (
    normalizedIntent === IntentName.BLOCK_CARD ||
    normalizedIntent === IntentName.UPDATE_CARD_CHANNEL
  ) {
    const rawCategory = firstParam(
      rawParams,
      "card_category",
      "cardCategory",
      "category",
    );
    if (rawCategory !== undefined) {
      const category = cardCategorySchema.safeParse(rawCategory);
      if (category.success) {
        params.card_category = category.data;
      } else {
        invalidParams.push("card_category");
      }
    }
  }

  if (normalizedIntent === IntentName.BLOCK_CARD) {
    const rawBlockType = firstParam(rawParams, "block_type", "blockType");
    if (rawBlockType !== undefined) {
      const blockType = blockTypeSchema.safeParse(rawBlockType);
      if (blockType.success) {
        params.block_type = blockType.data;
      } else {
        invalidParams.push("block_type");
      }
    }
  }

  if (normalizedIntent === IntentName.UPDATE_CARD_CHANNEL) {
    const rawChannel = firstParam(rawParams, "channel");
    if (rawChannel !== undefined) {
      const channel = channelSchema.safeParse(rawChannel);
      if (channel.success) {
        params.channel = channel.data;
      } else {
        invalidParams.push("channel");
      }
    }
    const rawEnabled = firstParam(rawParams, "enabled");
    if (rawEnabled !== undefined) {
      if (typeof rawEnabled === "boolean") {
        params.enabled = rawEnabled;
      } else {
        invalidParams.push("enabled");
      }
    }
  }

  if (normalizedIntent === IntentName.LOG_DISPUTE_TICKET) {
    const rawReference = firstParam(
      rawParams,
      "txn_reference",
      "txnReference",
      "transaction_reference",
    );
    if (typeof rawReference === "string") {
      params.txn_reference = safeSpeakableText(rawReference);
    }
    const rawAmount = firstParam(rawParams, "amount");
    if (rawAmount !== undefined) {
      const amount =
        typeof rawAmount === "number"
          ? rawAmount
          : typeof rawAmount === "string" &&
              /^\d+(?:\.\d{1,2})?$/.test(rawAmount)
            ? Number(rawAmount)
            : Number.NaN;
      if (Number.isFinite(amount) && amount >= 0) {
        params.amount = amount;
      } else {
        invalidParams.push("amount");
      }
    }
    const rawDescription = firstParam(rawParams, "description");
    if (typeof rawDescription === "string") {
      params.description = safeSpeakableText(rawDescription);
    }
  }

  return {
    intent: normalizedIntent,
    params,
    invalidParams: [...new Set(invalidParams)],
  };
}

function normalizeInput(structuredIntent: unknown): NormalizedIntent | null {
  const parsed = structuredIntentSchema.safeParse(structuredIntent);
  if (!parsed.success) {
    return null;
  }
  return normalizeIntent(
    parsed.data.intent,
    paramsFromStructuredIntent(parsed.data),
  );
}

function departmentForIntent(intent: string): Department {
  if (
    intent === IntentName.FRAUD_INVESTIGATION ||
    intent === IntentName.CHARGEBACK_DECISION
  ) {
    return "Fraud Desk";
  }
  if (
    intent === IntentName.LOAN_SANCTION ||
    intent === IntentName.GET_LOAN_DETAILS
  ) {
    return "Loans Team";
  }
  if (
    intent === IntentName.BLOCK_CARD ||
    intent === IntentName.UPDATE_CARD_CHANNEL ||
    intent === IntentName.GET_CREDIT_CARD_DETAILS ||
    intent === IntentName.GET_DEBIT_CARD_STATUS ||
    intent === IntentName.CREDIT_LIMIT_INCREASE ||
    intent === IntentName.CHANGE_PIN_PASSWORD_MOBILE
  ) {
    return "Cards Team";
  }
  return "General Support";
}

async function clearPendingPolicyContext(
  interactionId: string,
  state: CallSessionState | null,
): Promise<void> {
  if (state) {
    await saveState({
      ...state,
      pending_action: null,
      pending_clarification: null,
      pending_intent_after_auth: null,
    });
  }
  await redis.del(
    clarificationContextKey(interactionId),
    authContextKey(interactionId),
  );
}

async function escalateHardBlock(
  interactionId: string,
  state: CallSessionState | null,
  intent: string,
  reason: string,
  department = departmentForIntent(intent),
): Promise<PolicyDecision> {
  await clearPendingPolicyContext(interactionId, state);
  await appendAuditEvent(interactionId, {
    type: "POLICY_HARD_BLOCK",
    payload: { intent, reason },
  });
  await appendAuditEvent(interactionId, {
    type: "ESCALATED",
    payload: { department, reason },
  });
  return { decision: "ESCALATE", department, reason };
}

function safeSpeakableValue(value: unknown, key?: string): unknown {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (typeof value === "string") {
    if (key && key.endsWith("last4")) {
      const suffix = value.slice(-4);
      return /^\d{4}$/.test(suffix) ? maskLast4(suffix) : safeSpeakableText(value);
    }
    if (key && monetaryFields.has(key) && /^-?\d+(?:\.\d+)?$/.test(value)) {
      return value;
    }
    return safeSpeakableText(value);
  }
  if (typeof value === "number") {
    return key && monetaryFields.has(key)
      ? value
      : safeSpeakableText(String(value));
  }
  if (Array.isArray(value)) {
    return value.map((item) => safeSpeakableValue(item));
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(
          ([field]) =>
            !/(?:^|_)(?:account|card)_(?:number|no)$/i.test(field),
        )
        .map(([field, item]) => [
          field,
          safeSpeakableValue(item, field),
        ]),
    );
  }
  return value;
}

function safeClarificationOptions(
  options: { last4: string; label: string }[],
): { last4: string; label: string }[] {
  return options.map((option) => ({
    last4: maskLast4(option.last4),
    label: safeSpeakableText(option.label),
  }));
}

async function savePendingAuth(
  interactionId: string,
  state: CallSessionState,
  intent: NormalizedIntent,
): Promise<void> {
  const context: PendingPolicyContext = {
    intent: intent.intent,
    params: intent.params,
    invalidParams: intent.invalidParams,
    misses: 0,
  };
  await redis.set(
    authContextKey(interactionId),
    JSON.stringify(context),
    "EX",
    POLICY_CONTEXT_TTL_SECONDS,
  );
  await saveState({
    ...state,
    pending_intent_after_auth: intent.intent,
  });
}

async function resumePendingAuth(
  interactionId: string,
  state: CallSessionState,
  intent: NormalizedIntent,
): Promise<NormalizedIntent> {
  if (
    !isAuthValid(state) ||
    !state.pending_intent_after_auth ||
    (intent.intent !== state.pending_intent_after_auth &&
      intent.intent !== IntentName.CONFIRMATION_REPLY)
  ) {
    return intent;
  }

  const saved = await redis.get(authContextKey(interactionId));
  const context = saved
    ? clarificationContextSchema.parse(JSON.parse(saved))
    : null;
  const resumedIntent = context
    ? normalizeIntent(context.intent, context.params)
    : intent;
  await redis.del(authContextKey(interactionId));
  await saveState({ ...state, pending_intent_after_auth: null });
  return resumedIntent;
}

async function storeClarification(
  interactionId: string,
  state: CallSessionState,
  intent: NormalizedIntent,
  field: string,
  options: { last4: string; label: string }[],
): Promise<PolicyDecision> {
  const maskedOptions = safeClarificationOptions(options);
  const context: PendingPolicyContext = {
    intent: intent.intent,
    params: intent.params,
    invalidParams: intent.invalidParams,
    misses: 0,
  };
  await redis.set(
    clarificationContextKey(interactionId),
    JSON.stringify(context),
    "EX",
    POLICY_CONTEXT_TTL_SECONDS,
  );
  await saveState({
    ...state,
    pending_clarification: {
      intent: intent.intent,
      field,
      options: maskedOptions,
    },
    clarification_count: state.clarification_count + 1,
  });
  await appendAuditEvent(interactionId, {
    type: "CLARIFICATION_ASKED",
    payload: { intent: intent.intent, field, options: maskedOptions },
  });
  return {
    decision: "ASK_CLARIFICATION",
    field,
    options: maskedOptions,
  };
}

async function loadClarificationContext(
  interactionId: string,
  pending: NonNullable<CallSessionState["pending_clarification"]>,
): Promise<PendingPolicyContext> {
  const saved = await redis.get(clarificationContextKey(interactionId));
  return saved
    ? clarificationContextSchema.parse(JSON.parse(saved))
    : {
        intent: pending.intent,
        params: {},
        invalidParams: [],
        misses: 0,
      };
}

function resolveClarification(
  utterance: string,
  options: { last4: string; label: string }[],
): { index: number; last4: string } | null {
  const candidateIndexes = new Set<number>();
  const spokenNumbers = [...utterance.matchAll(/(?<!\d)\d{4}(?!\d)/g)].map(
    (match) => match[0],
  );
  for (const spokenNumber of spokenNumbers) {
    options.forEach((option, index) => {
      if (option.last4.slice(-4) === spokenNumber) {
        candidateIndexes.add(index);
      }
    });
  }

  const words = utterance.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  options.forEach((option, index) => {
    const labelWords = option.label.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    if (
      labelWords.length > 0 &&
      words.some((_, start) =>
        labelWords.every((word, offset) => words[start + offset] === word),
      )
    ) {
      candidateIndexes.add(index);
    }
  });
  const firstWords = new Set(["first", "pehla", "pehli", "पहला", "पहली"]);
  const secondWords = new Set(["second", "doosra", "doosri", "दूसरा", "दूसरी"]);
  if (words.some((word) => firstWords.has(word))) {
    candidateIndexes.add(0);
  }
  if (words.some((word) => secondWords.has(word))) {
    candidateIndexes.add(1);
  }

  if (candidateIndexes.size !== 1) {
    return null;
  }
  const index = [...candidateIndexes][0];
  const option = options[index];
  if (!option) {
    return null;
  }
  const last4 = normalizeLast4(option.last4);
  return last4 ? { index, last4 } : null;
}

async function handlePendingClarification(
  interactionId: string,
  state: CallSessionState,
  rawUtterance: string,
): Promise<{ decision: PolicyDecision; intent?: NormalizedIntent }> {
  const pending = state.pending_clarification;
  if (!pending) {
    return { decision: { decision: "ALLOW_TIER_1", intent: "" } };
  }
  const context = await loadClarificationContext(interactionId, pending);
  const resolution = resolveClarification(rawUtterance, pending.options);
  if (!resolution) {
    if (context.misses < 1) {
      const nextContext = { ...context, misses: context.misses + 1 };
      await redis.set(
        clarificationContextKey(interactionId),
        JSON.stringify(nextContext),
        "EX",
        POLICY_CONTEXT_TTL_SECONDS,
      );
      await saveState({
        ...state,
        clarification_count: state.clarification_count + 1,
      });
      await appendAuditEvent(interactionId, {
        type: "CLARIFICATION_ASKED",
        payload: {
          intent: context.intent,
          field: pending.field,
          options: safeClarificationOptions(pending.options),
        },
      });
      return {
        decision: {
          decision: "ASK_CLARIFICATION",
          field: pending.field,
          options: safeClarificationOptions(pending.options),
        },
      };
    }

    await saveState({
      ...state,
      pending_clarification: null,
      clarification_count: state.clarification_count + 1,
    });
    await redis.del(clarificationContextKey(interactionId));
    await appendAuditEvent(interactionId, {
      type: "ESCALATED",
      payload: { department: "General Support", reason: "CLARIFICATION_FAILED" },
    });
    return {
      decision: {
        decision: "ESCALATE",
        department: "General Support",
        reason: "CLARIFICATION_FAILED",
      },
    };
  }

  const params = normalizeIntent(context.intent, context.params);
  params.params[pending.field] = resolution.last4;
  await saveState({ ...state, pending_clarification: null });
  await redis.del(clarificationContextKey(interactionId));
  return { decision: { decision: "ALLOW_TIER_1", intent: "" }, intent: params };
}

function normalizeReadResult(
  result: BankReadResult<unknown>,
): { options?: { last4: string; label: string }[]; data?: unknown; error?: string } {
  if ("needs_clarification" in result && result.needs_clarification) {
    return { options: result.options };
  }
  if ("data" in result) {
    return { data: result.data };
  }
  return { error: result.error };
}

async function readForIntent(
  intent: string,
  params: Record<string, unknown>,
  cifId: string,
): Promise<BankReadResult<unknown>> {
  switch (intent) {
    case IntentName.GET_SAVINGS_BALANCE:
      return getSavingsBalance(
        cifId,
        params.account_last4 as string | undefined,
      );
    case IntentName.GET_FD_DETAILS:
      return getFdDetails(cifId);
    case IntentName.GET_LOAN_DETAILS:
      return getLoanDetails(cifId);
    case IntentName.GET_CREDIT_CARD_DETAILS:
      return getCreditCardDetails(cifId);
    case IntentName.GET_DEBIT_CARD_STATUS:
      return getDebitCardStatus(cifId, params.card_last4 as string | undefined);
    case IntentName.GET_LAST_5_TXNS:
      return getLast5Transactions(
        cifId,
        params.account_last4 as string | undefined,
      );
    case IntentName.GET_RELATIONSHIP_SUMMARY:
      return getRelationshipSummary(cifId);
    default:
      return { integration_mode: INTEGRATION_MODE, error: "UNSUPPORTED_READ" };
  }
}

function cardChoiceFromData(
  category: CardCategory,
  data: Record<string, unknown>,
): CardChoice | null {
  const rawLast4 =
    typeof data.card_last4 === "string"
      ? data.card_last4
      : typeof data.last4 === "string"
        ? data.last4
        : undefined;
  const last4 = rawLast4 ? normalizeLast4(rawLast4) : undefined;
  if (!last4) {
    return null;
  }
  const variant =
    typeof data.card_variant === "string" ? data.card_variant : undefined;
  return {
    category,
    last4,
    label: safeSpeakableText(
      `${category === "DEBIT" ? "Debit" : "Credit"} ${variant ?? "card"}`,
    ),
  };
}

function cardOptionsFromClarification(
  options: { last4: string; label: string }[],
  category: CardCategory,
): CardChoice[] {
  return options.flatMap((option) => {
    const last4 = normalizeLast4(option.last4);
    return last4
      ? [
          {
            category,
            last4,
            label: safeSpeakableText(
              `${category === "DEBIT" ? "Debit" : "Credit"} ${option.label}`,
            ),
          },
        ]
      : [];
  });
}

function confirmationPrompt(
  intent: string,
  params: Record<string, unknown>,
  distressed: boolean,
): ConfirmationPromptData {
  if (intent === IntentName.BLOCK_CARD) {
    const last4 = maskLast4(String(params.card_last4));
    const category = String(params.card_category).toLowerCase();
    const blockType = params.block_type as BlockType;
    return {
      intent,
      prompt: `Confirm ${blockType.toLowerCase()} block for ${category} card ${last4}?`,
      card_category: params.card_category as CardCategory,
      card_last4: last4,
      block_type: blockType,
    };
  }
  if (intent === IntentName.UPDATE_CARD_CHANNEL) {
    const last4 = maskLast4(String(params.card_last4));
    const category = String(params.card_category).toLowerCase();
    const channel = params.channel as CardChannel;
    const enabled = params.enabled as boolean;
    return {
      intent,
      prompt: `Confirm ${enabled ? "enabling" : "disabling"} ${channel} for ${category} card ${last4}?`,
      card_category: params.card_category as CardCategory,
      card_last4: last4,
      channel,
      channel_enabled: enabled,
    };
  }
  return distressed
    ? {
        intent,
        prompt:
          "Do you want me to log a priority ticket and connect you to Fraud Desk?",
        priority: "HIGH",
        connect_to: "Fraud Desk",
      }
    : {
        intent,
        prompt: "Confirm logging a priority dispute ticket?",
        priority: "HIGH",
      };
}

async function createPendingAction(
  interactionId: string,
  state: CallSessionState,
  intent: string,
  params: Record<string, unknown>,
  distressed: boolean,
): Promise<PolicyDecision> {
  const promptData = confirmationPrompt(intent, params, distressed);
  const pendingAction = {
    intent,
    params: {
      ...params,
      ...(distressed ? { __distressed: true } : {}),
      __confirmation_reasks: 0,
    },
    request_id: randomUUID(),
    confirmation_prompt: promptData.prompt,
    created_at: Date.now(),
  };
  await saveState({
    ...state,
    pending_action: pendingAction,
    pending_intent_after_auth: null,
  });
  await appendAuditEvent(interactionId, {
    type: "CONFIRMATION_REQUESTED",
    payload: {
      intent,
      prompt: promptData.prompt,
      ...(promptData.card_last4
        ? { card_last4: promptData.card_last4 }
        : {}),
    },
  });
  return { decision: "REQUIRE_CONFIRMATION", prompt_data: promptData };
}

function clearPendingActionState(
  state: CallSessionState,
  actionsTaken = state.actions_taken,
): CallSessionState {
  return { ...state, pending_action: null, actions_taken: actionsTaken };
}

async function failedAction(
  interactionId: string,
  state: CallSessionState,
  reason: string,
  referenceId?: string,
): Promise<PolicyDecision> {
  await saveState(clearPendingActionState(state));
  await appendAuditEvent(interactionId, {
    type: "ACTION_FAILED",
    payload: {
      reason,
      ...(referenceId ? { reference_id: referenceId } : {}),
    },
  });
  return {
    decision: "ACTION_FAILED",
    reason,
    ...(referenceId ? { reference_id: referenceId } : {}),
  };
}

async function executePendingWrite(
  interactionId: string,
  state: CallSessionState,
  rawUtterance: string,
): Promise<PolicyDecision> {
  const pending = state.pending_action;
  if (!pending) {
    return { decision: "ACTION_FAILED", reason: "PENDING_ACTION_NOT_FOUND" };
  }
  const cifId = state.cif_id;
  if (!isAuthValid(state) || !cifId) {
    await savePendingAuth(
      interactionId,
      state,
      normalizeIntent(pending.intent, pending.params),
    );
    return { decision: "REQUIRE_AUTH" };
  }

  const confirmation = matchConfirmation(rawUtterance, pending);
  if (confirmation === "REJECT") {
    await saveState(clearPendingActionState(state));
    await appendAuditEvent(interactionId, {
      type: "CONFIRMATION_REJECTED",
      payload: { intent: pending.intent },
    });
    return { decision: "CONFIRMATION_REJECTED" };
  }
  if (confirmation === "UNCLEAR") {
    const reasks =
      typeof pending.params.__confirmation_reasks === "number"
        ? pending.params.__confirmation_reasks
        : 0;
    if (reasks < 1) {
      const nextPending = {
        ...pending,
        params: { ...pending.params, __confirmation_reasks: reasks + 1 },
      };
      await saveState({ ...state, pending_action: nextPending });
      await appendAuditEvent(interactionId, {
        type: "CONFIRMATION_REQUESTED",
        payload: { intent: pending.intent, prompt: pending.confirmation_prompt },
      });
      return {
        decision: "REQUIRE_CONFIRMATION",
        prompt_data: {
          intent: pending.intent,
          prompt: pending.confirmation_prompt,
          ...(pending.params.card_category === "DEBIT" ||
          pending.params.card_category === "CREDIT"
            ? { card_category: pending.params.card_category }
            : {}),
          ...(typeof pending.params.card_last4 === "string"
            ? { card_last4: maskLast4(pending.params.card_last4) }
            : {}),
          ...(pending.params.channel === "ECOM" ||
          pending.params.channel === "POS" ||
          pending.params.channel === "ATM"
            ? { channel: pending.params.channel }
            : {}),
          ...(typeof pending.params.enabled === "boolean"
            ? { channel_enabled: pending.params.enabled }
            : {}),
          ...(pending.params.block_type === "TEMPORARY" ||
          pending.params.block_type === "PERMANENT"
            ? { block_type: pending.params.block_type }
            : {}),
          ...(pending.params.priority === "HIGH"
            ? { priority: "HIGH" as const }
            : {}),
          ...(pending.params.__distressed === true
            ? { connect_to: "Fraud Desk" as const }
            : {}),
        },
      };
    }

    await saveState(clearPendingActionState(state));
    await appendAuditEvent(interactionId, {
      type: "ESCALATED",
      payload: {
        department: "General Support",
        reason: "CONFIRMATION_UNCLEAR",
      },
    });
    return {
      decision: "ESCALATE",
      department: "General Support",
      reason: "CONFIRMATION_UNCLEAR",
    };
  }

  await appendAuditEvent(interactionId, {
    type: "CONFIRMATION_RECEIVED",
    payload: { intent: pending.intent },
  });

  const requestId = z.string().uuid().safeParse(pending.request_id);
  const normalized = normalizeIntent(pending.intent, pending.params);
  if (!requestId.success || normalized.invalidParams.length > 0) {
    return failedAction(interactionId, state, "INVALID_PENDING_ACTION");
  }

  let result: BankWriteResult;
  try {
    if (normalized.intent === IntentName.BLOCK_CARD) {
      const input = z
        .object({
          card_category: cardCategorySchema,
          card_last4: last4Schema,
          block_type: blockTypeSchema,
        })
        .safeParse(normalized.params);
      if (!input.success) {
        return failedAction(interactionId, state, "INVALID_PENDING_ACTION");
      }
      result = await bankClient.blockCard({
        cifId,
        cardCategory: input.data.card_category,
        cardLast4: input.data.card_last4,
        blockType: input.data.block_type,
        requestId: requestId.data,
      });
    } else if (normalized.intent === IntentName.UPDATE_CARD_CHANNEL) {
      const input = z
        .object({
          card_category: cardCategorySchema,
          card_last4: last4Schema,
          channel: channelSchema,
          enabled: z.boolean(),
        })
        .safeParse(normalized.params);
      if (!input.success) {
        return failedAction(interactionId, state, "INVALID_PENDING_ACTION");
      }
      result = await bankClient.updateCardChannel({
        cifId,
        cardCategory: input.data.card_category,
        cardLast4: input.data.card_last4,
        channel: input.data.channel,
        enabled: input.data.enabled,
        requestId: requestId.data,
      });
    } else if (normalized.intent === IntentName.LOG_DISPUTE_TICKET) {
      const input = z
        .object({
          description: z.string().min(1).max(2000),
          txn_reference: z.string().max(256).optional(),
          amount: z.number().finite().nonnegative().optional(),
        })
        .safeParse(normalized.params);
      if (!input.success) {
        return failedAction(interactionId, state, "INVALID_PENDING_ACTION");
      }
      result = await bankClient.createDisputeTicket({
        cifId,
        interactionId,
        description: input.data.description,
        txnReference: input.data.txn_reference,
        amount: input.data.amount,
        requestId: requestId.data,
      });
    } else {
      return failedAction(interactionId, state, "UNSUPPORTED_PENDING_ACTION");
    }
  } catch (error) {
    console.error(
      "Bank write failed:",
      error instanceof Error ? error.name : "UnknownError",
    );
    await appendAuditEvent(interactionId, {
      type: "MOCK_API_CALLED",
      payload: { intent: pending.intent, result: "ERROR" },
    });
    return failedAction(interactionId, state, "BANK_SERVICE_ERROR");
  }

  await appendAuditEvent(interactionId, {
    type: "MOCK_API_CALLED",
    payload: { intent: pending.intent, status: result.status },
  });
  const success =
    result.status === "SUCCESS" &&
    result.http_status === 200 &&
    typeof result.reference_id === "string" &&
    result.reference_id.trim().length > 0;
  if (!success) {
    return failedAction(
      interactionId,
      state,
      result.status === "FAILED"
        ? safeSpeakableText(result.error ?? "BANK_ACTION_FAILED")
        : "BANK_RESULT_UNVERIFIED",
      result.reference_id,
    );
  }

  const actionsTaken = state.actions_taken.includes(result.reference_id)
    ? state.actions_taken
    : [...state.actions_taken, result.reference_id];
  await saveState(clearPendingActionState(state, actionsTaken));
  await appendAuditEvent(interactionId, {
    type: "ACTION_VERIFIED_SUCCESS",
    payload: {
      intent: pending.intent,
      reference_id: result.reference_id,
    },
  });
  const payload: Record<string, unknown> = {
    intent: pending.intent,
    reference_id: result.reference_id,
    ...(typeof normalized.params.card_last4 === "string"
      ? { card_last4: maskLast4(normalized.params.card_last4) }
      : {}),
    ...(pending.params.__distressed === true
      ? { priority: "HIGH", connect_to: "Fraud Desk" }
      : {}),
  };
  return {
    decision: "ACTION_VERIFIED_SUCCESS",
    reference_id: result.reference_id,
    payload,
  };
}

async function runTierTwo(
  interactionId: string,
  state: CallSessionState,
  intent: NormalizedIntent,
): Promise<PolicyDecision> {
  const cifId = state.cif_id;
  if (!isAuthValid(state) || !cifId) {
    await savePendingAuth(interactionId, state, intent);
    return { decision: "REQUIRE_AUTH" };
  }
  if (intent.invalidParams.length > 0) {
    return {
      decision: "READ_FAILED",
      intent: intent.intent,
      reason: "INVALID_SELECTOR",
    };
  }

  const result = await readForIntent(intent.intent, intent.params, cifId);
  const normalized = normalizeReadResult(result);
  if (normalized.options) {
    return storeClarification(
      interactionId,
      state,
      intent,
      intent.intent === IntentName.GET_DEBIT_CARD_STATUS
        ? "card_last4"
        : "account_last4",
      normalized.options,
    );
  }
  if (normalized.error) {
    return {
      decision: "READ_FAILED",
      intent: intent.intent,
      reason: normalized.error,
    };
  }
  const payload = safeSpeakableValue(normalized.data);
  if (Array.isArray(payload)) {
    return {
      decision: "READ_RESULT",
      intent: intent.intent,
      payload: payload as Record<string, unknown>[],
    };
  }
  if (typeof payload === "object" && payload !== null) {
    return {
      decision: "READ_RESULT",
      intent: intent.intent,
      payload: payload as Record<string, unknown>,
    };
  }
  return {
    decision: "READ_FAILED",
    intent: intent.intent,
    reason: "INVALID_BANK_READ_RESULT",
  };
}

async function resolveCard(
  cifId: string,
  intent: NormalizedIntent,
): Promise<CardResolution> {
  const category = intent.params.card_category as CardCategory | undefined;
  const last4 = intent.params.card_last4 as string | undefined;

  if (category === "DEBIT") {
    const normalized = normalizeReadResult(
      await getDebitCardStatus(cifId, last4),
    );
    if (normalized.options) {
      return {
        kind: "AMBIGUOUS",
        options: safeClarificationOptions(normalized.options),
      };
    }
    if (normalized.data && typeof normalized.data === "object") {
      const choice = cardChoiceFromData(
        "DEBIT",
        normalized.data as Record<string, unknown>,
      );
      return choice ? { kind: "RESOLVED", card: choice } : { kind: "NOT_FOUND" };
    }
    return { kind: "NOT_FOUND" };
  }

  if (category === "CREDIT") {
    const normalized = normalizeReadResult(await getCreditCardDetails(cifId));
    if (normalized.data && typeof normalized.data === "object") {
      const choice = cardChoiceFromData(
        "CREDIT",
        normalized.data as Record<string, unknown>,
      );
      if (choice && (!last4 || choice.last4 === last4)) {
        return { kind: "RESOLVED", card: choice };
      }
    }
    return { kind: "NOT_FOUND" };
  }

  const [debitResult, creditResult] = await Promise.all([
    getDebitCardStatus(cifId, last4),
    getCreditCardDetails(cifId),
  ]);
  const choices: CardChoice[] = [];
  const debit = normalizeReadResult(debitResult);
  if (debit.options) {
    choices.push(...cardOptionsFromClarification(debit.options, "DEBIT"));
  } else if (debit.data && typeof debit.data === "object") {
    const choice = cardChoiceFromData(
      "DEBIT",
      debit.data as Record<string, unknown>,
    );
    if (choice) {
      choices.push(choice);
    }
  }
  const credit = normalizeReadResult(creditResult);
  if (credit.data && typeof credit.data === "object") {
    const choice = cardChoiceFromData(
      "CREDIT",
      credit.data as Record<string, unknown>,
    );
    if (choice) {
      choices.push(choice);
    }
  }
  const matches = last4
    ? choices.filter((choice) => choice.last4 === last4)
    : choices;
  if (matches.length > 1) {
    return {
      kind: "AMBIGUOUS",
      options: matches.map((choice) => ({
        last4: maskLast4(choice.last4),
        label: choice.label,
      })),
    };
  }
  return matches[0]
    ? { kind: "RESOLVED", card: matches[0] }
    : { kind: "NOT_FOUND" };
}

async function runTierThree(
  interactionId: string,
  state: CallSessionState,
  intent: NormalizedIntent,
  rawUtterance: string,
): Promise<PolicyDecision> {
  const distressedDispute =
    intent.intent === IntentName.LOG_DISPUTE_TICKET &&
    state.sentiment === "DISTRESSED";
  if (distressedDispute && !isAuthValid(state)) {
    await saveState({
      ...state,
      pending_action: null,
      pending_clarification: null,
      pending_intent_after_auth: null,
    });
    await redis.del(
      clarificationContextKey(interactionId),
      authContextKey(interactionId),
    );
    await appendAuditEvent(interactionId, {
      type: "ESCALATED",
      payload: {
        department: "Fraud Desk",
        reason: "DISTRESSED_UNAUTHENTICATED",
      },
    });
    return {
      decision: "ESCALATE",
      department: "Fraud Desk",
      reason: "DISTRESSED_UNAUTHENTICATED",
      payload: {
        ticket_created: false,
        priority: "HIGH",
        message: "No ticket was created because authentication is incomplete.",
      },
    };
  }

  const cifId = state.cif_id;
  if (!isAuthValid(state) || !cifId) {
    await savePendingAuth(interactionId, state, intent);
    return { decision: "REQUIRE_AUTH" };
  }

  if (state.pending_action) {
    return executePendingWrite(interactionId, state, rawUtterance);
  }
  if (intent.invalidParams.length > 0) {
    return failedAction(interactionId, state, "INVALID_ACTION_PARAMETERS");
  }

  let params = { ...intent.params };
  if (
    intent.intent === IntentName.BLOCK_CARD ||
    intent.intent === IntentName.UPDATE_CARD_CHANNEL
  ) {
    const resolution = await resolveCard(cifId, intent);
    if (resolution.kind === "AMBIGUOUS") {
      return storeClarification(
        interactionId,
        state,
        intent,
        "card_last4",
        resolution.options,
      );
    }
    if (resolution.kind === "NOT_FOUND") {
      return failedAction(interactionId, state, "CARD_NOT_FOUND");
    }
    params = {
      ...params,
      card_category: resolution.card.category,
      card_last4: resolution.card.last4,
    };
  }

  if (intent.intent === IntentName.BLOCK_CARD) {
    const parsed = z
      .object({
        card_category: cardCategorySchema,
        card_last4: last4Schema,
        block_type: blockTypeSchema,
      })
      .safeParse(params);
    if (!parsed.success) {
      return failedAction(interactionId, state, "INVALID_ACTION_PARAMETERS");
    }
    params = parsed.data;
  } else if (intent.intent === IntentName.UPDATE_CARD_CHANNEL) {
    const parsed = z
      .object({
        card_category: cardCategorySchema,
        card_last4: last4Schema,
        channel: channelSchema,
        enabled: z.boolean(),
      })
      .safeParse(params);
    if (!parsed.success) {
      return failedAction(interactionId, state, "INVALID_ACTION_PARAMETERS");
    }
    params = parsed.data;
  } else {
    const parsed = z
      .object({
        description: z.string().min(1).max(2000),
        txn_reference: z.string().max(256).optional(),
        amount: z.number().finite().nonnegative().optional(),
      })
      .safeParse(params);
    if (!parsed.success) {
      return failedAction(interactionId, state, "INVALID_ACTION_PARAMETERS");
    }
    params = parsed.data;
  }

  return createPendingAction(
    interactionId,
    state,
    intent.intent,
    params,
    distressedDispute,
  );
}

async function handlePendingConfirmationReply(
  interactionId: string,
  state: CallSessionState,
  rawUtterance: string,
): Promise<PolicyDecision | null> {
  if (!state.pending_action) {
    return null;
  }
  if (!isAuthValid(state) || !state.cif_id) {
    const context: NormalizedIntent = normalizeIntent(
      state.pending_action.intent,
      state.pending_action.params,
    );
    await savePendingAuth(interactionId, state, context);
    return { decision: "REQUIRE_AUTH" };
  }
  return executePendingWrite(interactionId, state, rawUtterance);
}

export async function executePolicyDecision(
  interactionId: string,
  structuredIntent: StructuredIntent,
  rawUtterance: string,
): Promise<PolicyDecision> {
  const override = detectPolicyOverrideAttempt(rawUtterance);
  if (override.detected) {
    const state = await getState(interactionId);
    const candidate = normalizeInput(structuredIntent);
    return escalateHardBlock(
      interactionId,
      state,
      candidate?.intent ?? "UNKNOWN_INTENT",
      "POLICY_OVERRIDE_ATTEMPT",
    );
  }

  let state = await getState(interactionId);
  if (!state) {
    throw new Error("CALL_SESSION_NOT_FOUND");
  }

  let intent: NormalizedIntent | null = null;
  if (state.pending_clarification) {
    const clarification = await handlePendingClarification(
      interactionId,
      state,
      rawUtterance,
    );
    if (!clarification.intent) {
      return clarification.decision;
    }
    intent = clarification.intent;
    state = (await getState(interactionId)) ?? state;
  }

  intent ??= normalizeInput(structuredIntent);
  if (!intent) {
    return escalateHardBlock(
      interactionId,
      state,
      "UNKNOWN_INTENT",
      "INVALID_STRUCTURED_INTENT",
    );
  }

  intent = await resumePendingAuth(interactionId, state, intent);
  state = (await getState(interactionId)) ?? state;

  const tier = getTier(intent.intent);
  if (tier === RiskTier.TIER_4) {
    return escalateHardBlock(
      interactionId,
      state,
      intent.intent,
      "TIER_4_HARD_BLOCK",
    );
  }
  if (tier === RiskTier.TIER_2) {
    return runTierTwo(interactionId, state, intent);
  }
  if (tier === RiskTier.TIER_3) {
    return runTierThree(interactionId, state, intent, rawUtterance);
  }

  if (intent.intent === IntentName.CONFIRMATION_REPLY) {
    const confirmation = await handlePendingConfirmationReply(
      interactionId,
      state,
      rawUtterance,
    );
    if (confirmation) {
      return confirmation;
    }
  }
  return { decision: "ALLOW_TIER_1", intent: intent.intent };
}
