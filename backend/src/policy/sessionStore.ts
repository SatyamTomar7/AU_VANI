import { z } from "zod";
import { redis } from "../db/redis";
import { enforceOutputPrivacy, redactInputForLLM } from "./piiRedactor";

export const CALL_SESSION_TTL_SECONDS = 1800;

export type CallLanguage = "en" | "hi" | "hinglish";
export type CallSentiment = "NEUTRAL" | "FRUSTRATED" | "DISTRESSED";

export interface CallSessionState {
  interactionId: string;
  language: CallLanguage;
  auth_verified: boolean;
  auth_expires_at: number | null;
  cif_id: string | null;
  customer_name: string | null;
  mobile_last4: string | null;
  otp_failures: number;
  pending_action: {
    intent: string;
    params: Record<string, unknown>;
    request_id: string;
    confirmation_prompt: string;
    created_at: number;
  } | null;
  pending_clarification: {
    intent: string;
    field: string;
    options: { last4: string; label: string }[];
  } | null;
  pending_intent_after_auth: string | null;
  conversation_history: {
    role: "user" | "assistant";
    text: string;
    intent?: string;
    entity_context?: Record<string, unknown>;
  }[];
  low_confidence_streak: number;
  clarification_count: number;
  actions_taken: string[];
  sentiment: CallSentiment;
}

const emptyObjectAsArray = <T extends z.ZodTypeAny>(arraySchema: T) =>
  z.preprocess(
    (value) =>
      typeof value === "object" &&
      value !== null &&
      !Array.isArray(value) &&
      Object.keys(value).length === 0
        ? []
        : value,
    arraySchema,
  );

const sessionStateSchema = z.object({
  interactionId: z.string().min(1),
  language: z.enum(["en", "hi", "hinglish"]),
  auth_verified: z.boolean(),
  auth_expires_at: z.number().finite().nullable(),
  cif_id: z.string().nullable(),
  customer_name: z.string().nullable(),
  mobile_last4: z.string().nullable(),
  otp_failures: z.number().int().nonnegative(),
  pending_action: z
    .object({
      intent: z.string(),
      params: z.record(z.unknown()),
      request_id: z.string(),
      confirmation_prompt: z.string(),
      created_at: z.number().finite(),
    })
    .nullable(),
  pending_clarification: z
    .object({
      intent: z.string(),
      field: z.string(),
      options: z.array(
        z.object({ last4: z.string(), label: z.string() }),
      ),
    })
    .nullable(),
  pending_intent_after_auth: z.string().nullable(),
  conversation_history: emptyObjectAsArray(
    z.array(
      z.object({
        role: z.enum(["user", "assistant"]),
        text: z.string(),
        intent: z.string().optional(),
        entity_context: z.record(z.unknown()).optional(),
      }),
    ),
  ),
  low_confidence_streak: z.number().int().nonnegative(),
  clarification_count: z.number().int().nonnegative(),
  actions_taken: emptyObjectAsArray(z.array(z.string())),
  sentiment: z.enum(["NEUTRAL", "FRUSTRATED", "DISTRESSED"]),
});

const internalIdentifierFields = new Set([
  "interaction_id",
  "cif_id",
  "request_id",
  "reference_id",
  "account_last4",
  "card_last4",
  "mobile_last4",
  "actions_taken",
]);

function sessionKey(interactionId: string): string {
  return `call:${interactionId}`;
}

function containsCredentialField(key: string): boolean {
  const normalized = key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
  return /^(?:otp|pin|cvv|password|passcode)(?:_(?:code|number|secret|value))?$/.test(
    normalized,
  );
}

function containsFullAccountOrCardNumberField(key: string): boolean {
  const normalized = key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
  return /(?:^|_)(?:account|card)_(?:number|no)$/.test(normalized);
}

function isInternalIdentifierField(key: string | undefined): boolean {
  if (!key) {
    return false;
  }
  const normalized = key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
  return internalIdentifierFields.has(normalized);
}

function isInternalNumericField(key: string | undefined): boolean {
  return (
    key !== undefined &&
    [
      "auth_expires_at",
      "created_at",
      "otp_failures",
      "low_confidence_streak",
      "clarification_count",
    ].includes(key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase())
  );
}

function sanitizeSessionValue(value: unknown, key?: string): unknown {
  if (
    (key && containsCredentialField(key)) ||
    (key && containsFullAccountOrCardNumberField(key))
  ) {
    return undefined;
  }
  if (typeof value === "string") {
    if (isInternalIdentifierField(key)) {
      return value;
    }
    const redacted = redactInputForLLM(value);
    const privacy = enforceOutputPrivacy(redacted.sanitizedText);
    return privacy.blocked ? "[BLOCKED_CREDENTIAL_REQUEST]" : privacy.text;
  }
  if (typeof value === "number") {
    if (isInternalNumericField(key)) {
      return value;
    }
    const redacted = redactInputForLLM(String(value));
    const privacy = enforceOutputPrivacy(redacted.sanitizedText);
    return privacy.text === String(value) ? value : privacy.text;
  }
  if (Array.isArray(value)) {
    return value.map((item) =>
      sanitizeSessionValue(
        item,
        key === "actions_taken" ? "reference_id" : undefined,
      ),
    );
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([entryKey]) => !containsCredentialField(entryKey))
        .map(([entryKey, entryValue]) => [
          entryKey,
          sanitizeSessionValue(entryValue, entryKey),
        ]),
    );
  }
  return value;
}

export async function getState(
  interactionId: string,
): Promise<CallSessionState | null> {
  const value = await redis.get(sessionKey(interactionId));
  if (value === null) {
    return null;
  }
  return sessionStateSchema.parse(JSON.parse(value));
}

export async function saveState(state: CallSessionState): Promise<void> {
  const validatedState = sessionStateSchema.parse(state);
  const sanitizedState = sessionStateSchema.parse(
    sanitizeSessionValue(validatedState),
  );
  await redis.set(
    sessionKey(sanitizedState.interactionId),
    JSON.stringify(sanitizedState),
    "EX",
    CALL_SESSION_TTL_SECONDS,
  );
}

export async function saveTurnFields(
  interactionId: string,
  fields: Partial<Pick<
    CallSessionState,
    "conversation_history" | "low_confidence_streak"
  >>,
): Promise<void> {
  const parsedFields = z
    .object({
      conversation_history: sessionStateSchema.shape.conversation_history.optional(),
      low_confidence_streak: z.number().int().nonnegative().optional(),
    })
    .strict()
    .parse(fields);
  const sanitizedFields = z
    .object({
      conversation_history: sessionStateSchema.shape.conversation_history.optional(),
      low_confidence_streak: z.number().int().nonnegative().optional(),
    })
    .strict()
    .parse(sanitizeSessionValue(parsedFields));
  const historyEntries = sanitizedFields.conversation_history?.slice(-2);
  const client = redis.duplicate();
  const key = sessionKey(interactionId);

  try {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await client.watch(key);
      const value = await client.get(key);
      if (value === null) {
        await client.unwatch();
        throw new Error("CALL_SESSION_NOT_FOUND");
      }

      const state = sessionStateSchema.parse(JSON.parse(value));
      const conversationHistory = historyEntries
        ? [...state.conversation_history, ...historyEntries].slice(-40)
        : state.conversation_history;
      const nextState: CallSessionState = {
        ...state,
        ...(historyEntries ? { conversation_history: conversationHistory } : {}),
        ...(sanitizedFields.low_confidence_streak === undefined
          ? {}
          : { low_confidence_streak: sanitizedFields.low_confidence_streak }),
      };
      const transaction = client
        .multi()
        .set(
          key,
          JSON.stringify(nextState),
          "EX",
          CALL_SESSION_TTL_SECONDS,
        );
      const result = await transaction.exec();
      if (result !== null) {
        return;
      }
    }
    throw new Error("CALL_SESSION_UPDATE_CONFLICT");
  } finally {
    await client.quit();
  }
}

export async function createState(
  interactionId: string,
  language: CallLanguage,
): Promise<CallSessionState> {
  const state: CallSessionState = {
    interactionId,
    language,
    auth_verified: false,
    auth_expires_at: null,
    cif_id: null,
    customer_name: null,
    mobile_last4: null,
    otp_failures: 0,
    pending_action: null,
    pending_clarification: null,
    pending_intent_after_auth: null,
    conversation_history: [],
    low_confidence_streak: 0,
    clarification_count: 0,
    actions_taken: [],
    sentiment: "NEUTRAL",
  };
  await saveState(state);
  return state;
}

export function isAuthValid(state: CallSessionState): boolean {
  return (
    state.auth_verified &&
    state.auth_expires_at !== null &&
    state.auth_expires_at > Date.now()
  );
}
