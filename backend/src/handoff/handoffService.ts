import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Namespace, Server } from "socket.io";
import { appendAuditEvent, finalizeAuditRecord } from "../audit/auditService";
import { env } from "../config/env";
import { INTEGRATION_MODE } from "../mockBank/types";
import { enforceOutputPrivacy } from "../policy/piiRedactor";
import {
  getState,
  isAuthValid,
  type CallSentiment,
  type CallSessionState,
} from "../policy/sessionStore";
import { getTier, IntentName, RiskTier } from "../policy/tierPolicy";
import type { Department } from "../llm/templates";
import type { SupervisorContextCard } from "./types";

const departments: readonly Department[] = [
  "Fraud Desk",
  "Cards Team",
  "Loans Team",
  "General Support",
];
const finalizationPromises = new Map<string, Promise<CallFinalization>>();
const handoffPromises = new Map<string, Promise<Department>>();
const registeredServers = new WeakSet<Server>();
const backlog: SupervisorContextCard[] = [];
let supervisorNamespace: Namespace | undefined;

const supervisorAuthSchema = z.object({
  token: z.string().min(1).max(512),
}).passthrough();

export interface CallFinalization {
  outcome: "ANSWERED" | "ACTION_COMPLETED" | "WARM_TRANSFER";
  escalated_to: Department | null;
}

function boundedSet<T>(
  values: Map<string, T>,
  key: string,
  value: T,
): void {
  if (!values.has(key) && values.size >= 5000) {
    const oldestKey = values.keys().next().value;
    if (oldestKey !== undefined) {
      values.delete(oldestKey);
    }
  }
  values.set(key, value);
}

function normalized(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[_-]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

export function determineDepartment(
  intent: string,
  sentiment: CallSentiment,
  reason: string,
): Department {
  const intentName = normalized(intent);
  const escalationReason = normalized(reason);

  if (
    sentiment === "DISTRESSED" ||
    intentName === "log dispute ticket" ||
    intentName === "fraud investigation" ||
    intentName.includes("unauthorized debit") ||
    escalationReason.includes("unauthorized debit")
  ) {
    return "Fraud Desk";
  }

  if (
    intentName === "credit limit increase" ||
    intentName === "chargeback decision" ||
    intentName.includes("unsupported card") ||
    ((escalationReason.includes("unsupported") ||
      escalationReason.includes("not supported")) &&
      escalationReason.includes("card"))
  ) {
    return "Cards Team";
  }

  if (
    intentName === "loan sanction" ||
    intentName.includes("loan restructuring") ||
    /loan.{0,30}restructur/iu.test(escalationReason)
  ) {
    return "Loans Team";
  }

  if (
    intentName === normalized(IntentName.REQUEST_HUMAN_AGENT) ||
    /low confidence|stt confidence|otp failure|otp failed|llm|downstream|unavailable|kb abstention|abstention/iu.test(
      escalationReason,
    ) ||
    getTier(intent) === RiskTier.TIER_4
  ) {
    return "General Support";
  }

  return "General Support";
}

function safeString(value: string): string {
  const privacy = enforceOutputPrivacy(value);
  const safe = privacy.blocked
    ? "This information is not available."
    : privacy.text;
  return safe.replace(/\d{5,}/gu, (digits) => `XXXX${digits.slice(-4)}`);
}

function safeFixedString<T extends string>(value: T): T {
  if (safeString(value) !== value) {
    throw new Error("FIXED_CONTEXT_VALUE_PRIVACY_FILTERED");
  }
  return value;
}

function safeDepartment(value: Department): Department {
  const sanitized = safeString(value);
  return departments.find((department) => safeString(department) === sanitized) ??
    "General Support";
}

function safeLanguage(value: CallSessionState["language"]): CallSessionState["language"] {
  const languages: readonly CallSessionState["language"][] = ["en", "hi", "hinglish"];
  const sanitized = safeString(value);
  return languages.find((language) => safeString(language) === sanitized) ?? "en";
}

function safeSentiment(value: CallSentiment): CallSentiment {
  const sentiments: readonly CallSentiment[] = [
    "NEUTRAL",
    "FRUSTRATED",
    "DISTRESSED",
  ];
  const sanitized = safeString(value);
  return sentiments.find((sentiment) => safeString(sentiment) === sanitized) ??
    "NEUTRAL";
}

function lastFour(value: string | null): string | null {
  if (!value) {
    return null;
  }
  const digits = value.replace(/\D/gu, "");
  return digits.length >= 4 ? `XXXX${digits.slice(-4)}` : null;
}

function latestIntent(state: CallSessionState): string {
  for (let index = state.conversation_history.length - 1; index >= 0; index -= 1) {
    const entry = state.conversation_history[index];
    if (entry.role === "user" && entry.intent) {
      return entry.intent;
    }
  }
  return state.pending_intent_after_auth ?? "UNKNOWN_INTENT";
}

function makeContextCard(
  interactionId: string,
  state: CallSessionState,
  intent: string,
  reason: string,
  department: Department,
): SupervisorContextCard {
  const authenticated = isAuthValid(state);
  const maskedCif = authenticated ? lastFour(state.cif_id) : null;
  const maskedMobile = authenticated ? lastFour(state.mobile_last4) : null;
  const transcript = state.conversation_history
    .map((entry) => `${entry.role === "user" ? "Caller" : "Assistant"}: ${safeString(entry.text)}`)
    .join("\n");
  const priority =
    state.sentiment === "DISTRESSED" ||
    department === "Fraud Desk" ||
    /otp failure|unauthorized debit|urgent/iu.test(reason)
      ? "HIGH"
      : "NORMAL";
  return {
    interaction_id: safeString(interactionId),
    department: safeDepartment(department),
    priority: safeString(priority) === "HIGH" ? "HIGH" : "NORMAL",
    customer_name: authenticated && state.customer_name
      ? safeString(state.customer_name)
      : null,
    masked_cif: maskedCif ? safeString(maskedCif) : null,
    masked_mobile: maskedMobile ? safeString(maskedMobile) : null,
    detected_language: safeLanguage(state.language),
    sentiment: safeSentiment(state.sentiment),
    auth_status: safeString(authenticated ? "VERIFIED" : "UNVERIFIED") === "VERIFIED"
      ? "VERIFIED"
      : "UNVERIFIED",
    intent_summary: safeString(intent.replace(/[_-]+/gu, " ")),
    actions_taken: state.actions_taken.map(safeString),
    escalation_reason: safeString(reason),
    masked_transcript: safeString(transcript),
    timestamp: safeString(new Date().toISOString()),
    integration_mode: safeFixedString(INTEGRATION_MODE),
  };
}

export async function buildContextCard(
  interactionId: string,
): Promise<SupervisorContextCard> {
  const state = await getState(z.string().min(1).parse(interactionId));
  if (!state) {
    throw new Error("CALL_SESSION_NOT_FOUND");
  }
  const intent = latestIntent(state);
  const reason = "SUPERVISOR_HANDOFF";
  return makeContextCard(
    interactionId,
    state,
    intent,
    reason,
    determineDepartment(intent, state.sentiment, reason),
  );
}

function analyticsTokenMatches(candidate: string): boolean {
  const secret = Buffer.from(env.ANALYTICS_TOKEN);
  const expectedDigest = createHmac("sha256", secret).update(secret).digest();
  const candidateDigest = createHmac("sha256", secret)
    .update(Buffer.from(candidate))
    .digest();
  return timingSafeEqual(expectedDigest, candidateDigest);
}

export function registerSupervisorNamespace(io: Server): void {
  if (registeredServers.has(io)) {
    return;
  }
  registeredServers.add(io);
  const namespace = io.of("/supervisor");
  supervisorNamespace = namespace;
  namespace.use((socket, next) => {
    const parsed = supervisorAuthSchema.safeParse(socket.handshake.auth);
    if (!parsed.success || !analyticsTokenMatches(parsed.data.token)) {
      next(new Error("UNAUTHORIZED"));
      return;
    }
    next();
  });
  namespace.on("connection", (socket) => {
    socket.emit("handoff:backlog", [...backlog]);
  });
}

async function finalizeCallOnce(
  interactionId: string,
  escalatedTo: Department | null,
): Promise<CallFinalization> {
  const state = await getState(interactionId);
  if (!state) {
    throw new Error("CALL_SESSION_NOT_FOUND");
  }
  const finalization: CallFinalization = {
    outcome: escalatedTo
      ? "WARM_TRANSFER"
      : state.actions_taken.length > 0
        ? "ACTION_COMPLETED"
        : "ANSWERED",
    escalated_to: escalatedTo,
  };
  await finalizeAuditRecord(interactionId, {
    ...finalization,
    auth_status: isAuthValid(state) ? "VERIFIED" : "UNVERIFIED",
    clarification_count: state.clarification_count,
    low_confidence_streak: state.low_confidence_streak,
  });
  return finalization;
}

export function finalizeCall(
  interactionId: string,
  escalatedTo: Department | null = null,
): Promise<CallFinalization> {
  const parsedInteractionId = z.string().min(1).parse(interactionId);
  const existing = finalizationPromises.get(parsedInteractionId);
  if (existing) {
    return existing;
  }
  const pending = finalizeCallOnce(parsedInteractionId, escalatedTo);
  boundedSet(finalizationPromises, parsedInteractionId, pending);
  void pending.catch(() => {
    if (finalizationPromises.get(parsedInteractionId) === pending) {
      finalizationPromises.delete(parsedInteractionId);
    }
  });
  return pending;
}

async function performHandoffOnce(
  interactionId: string,
  intent: string,
  reason: string,
): Promise<Department> {
  const state = await getState(interactionId);
  if (!state) {
    throw new Error("CALL_SESSION_NOT_FOUND");
  }
  const department = determineDepartment(intent, state.sentiment, reason);
  await appendAuditEvent(interactionId, {
    type: "ESCALATED",
    payload: { department, intent, reason },
  });

  const card = makeContextCard(
    interactionId,
    state,
    intent,
    reason,
    department,
  );
  backlog.push(card);
  if (backlog.length > 50) {
    backlog.splice(0, backlog.length - 50);
  }
  supervisorNamespace?.emit("handoff:incoming", card);
  await finalizeCall(interactionId, department);
  return department;
}

export function performHandoff(
  interactionId: string,
  intent: string,
  reason: string,
): Promise<Department> {
  const parsedInteractionId = z.string().min(1).parse(interactionId);
  const parsedIntent = z.string().trim().min(1).max(120).parse(intent);
  const parsedReason = z.string().trim().min(1).max(300).parse(reason);
  const existing = handoffPromises.get(parsedInteractionId);
  if (existing) {
    return existing;
  }
  const pending = performHandoffOnce(
    parsedInteractionId,
    parsedIntent,
    parsedReason,
  );
  boundedSet(handoffPromises, parsedInteractionId, pending);
  void pending.catch(() => {
    if (handoffPromises.get(parsedInteractionId) === pending) {
      handoffPromises.delete(parsedInteractionId);
    }
  });
  return pending;
}
