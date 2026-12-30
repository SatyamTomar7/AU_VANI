import { postgres } from "../db/postgres";
import { INTEGRATION_MODE } from "../mockBank/types";
import { enforceOutputPrivacy, redactInputForLLM } from "../policy/piiRedactor";
import type { AuditEventType } from "./eventTypes";

const FLUSH_INTERVAL_MS = 5000;
const criticalEvents = new Set<AuditEventType>([
  "POLICY_HARD_BLOCK",
  "ACTION_VERIFIED_SUCCESS",
  "ACTION_FAILED",
  "ESCALATED",
  "CALL_CLOSED",
]);

interface AuditEvent {
  timestamp: string;
  type: AuditEventType;
  payload: Record<string, unknown>;
  integration_mode: typeof INTEGRATION_MODE;
}

interface EventBuffer {
  events: AuditEvent[];
  timer?: NodeJS.Timeout;
  flushPromise?: Promise<void>;
}

const eventBuffers = new Map<string, EventBuffer>();

function sanitizedText(value: string): {
  text: string;
  blocked: boolean;
  reasons: string[];
} {
  const redacted = redactInputForLLM(value);
  const privacy = enforceOutputPrivacy(redacted.sanitizedText);
  return {
    text: privacy.blocked ? "[BLOCKED_CREDENTIAL_REQUEST]" : privacy.text,
    blocked: privacy.blocked,
    reasons: privacy.reasons,
  };
}

function sanitizeValue(
  value: unknown,
  privacyFlags: { blocked: boolean; reasons: Set<string> },
): unknown {
  if (typeof value === "string") {
    const result = sanitizedText(value);
    if (result.blocked) {
      privacyFlags.blocked = true;
      for (const reason of result.reasons) {
        privacyFlags.reasons.add(reason);
      }
    }
    return result.text;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    const result = sanitizedText(String(value));
    if (result.blocked) {
      privacyFlags.blocked = true;
      for (const reason of result.reasons) {
        privacyFlags.reasons.add(reason);
      }
    }
    return result.text === String(value) ? value : result.text;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, privacyFlags));
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        sanitizedText(key).text,
        sanitizeValue(item, privacyFlags),
      ]),
    );
  }
  return value;
}

function sanitizePayload(payload: Record<string, unknown>): Record<string, unknown> {
  const privacyFlags = { blocked: false, reasons: new Set<string>() };
  const sanitized = Object.fromEntries(
    Object.entries(payload).map(([key, value]) => [
      sanitizedText(key).text,
      sanitizeValue(value, privacyFlags),
    ]),
  );
  if (privacyFlags.blocked) {
    sanitized.privacy_blocked = true;
    sanitized.privacy_reasons = [...privacyFlags.reasons];
  }
  return sanitized;
}

function getBuffer(interactionId: string): EventBuffer {
  let buffer = eventBuffers.get(interactionId);
  if (!buffer) {
    buffer = { events: [] };
    eventBuffers.set(interactionId, buffer);
  }
  return buffer;
}

function scheduleFlush(interactionId: string, buffer: EventBuffer): void {
  if (buffer.timer) {
    return;
  }
  buffer.timer = setTimeout(() => {
    buffer.timer = undefined;
    void flushEvents(interactionId).catch((error: unknown) => {
      console.error(
        "Audit event flush failed:",
        error instanceof Error ? error.name : "UnknownError",
      );
    });
  }, FLUSH_INTERVAL_MS);
  buffer.timer.unref?.();
}

async function flushEvents(interactionId: string): Promise<void> {
  const buffer = eventBuffers.get(interactionId);
  if (!buffer) {
    return;
  }
  if (buffer.timer) {
    clearTimeout(buffer.timer);
    buffer.timer = undefined;
  }
  if (buffer.flushPromise) {
    return buffer.flushPromise;
  }

  buffer.flushPromise = (async () => {
    while (buffer.events.length > 0) {
      const batch = buffer.events.splice(0);
      try {
        const result = await postgres.query(
          `UPDATE audit_logs
           SET events_json = COALESCE(events_json, '[]'::jsonb) || $2::jsonb
           WHERE interaction_id = $1`,
          [interactionId, JSON.stringify(batch)],
        );
        if (result.rowCount !== 1) {
          throw new Error("AUDIT_RECORD_NOT_FOUND");
        }
      } catch (error) {
        buffer.events.unshift(...batch);
        throw error;
      }
    }
  })();

  try {
    await buffer.flushPromise;
  } finally {
    buffer.flushPromise = undefined;
    if (buffer.events.length > 0) {
      scheduleFlush(interactionId, buffer);
    }
  }
}

export async function flushAuditEvents(): Promise<void> {
  const results = await Promise.allSettled(
    [...eventBuffers.keys()].map((interactionId) => flushEvents(interactionId)),
  );
  const failed = results.find(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  );
  if (failed) {
    throw failed.reason;
  }
}

export async function startAuditRecord(
  interactionId: string,
  language: "en" | "hi" | "hinglish",
): Promise<void> {
  await postgres.query(
    `INSERT INTO audit_logs (
       interaction_id, started_at, language, events_json, integration_mode
     )
     VALUES ($1, NOW(), $2, '[]'::jsonb, $3)`,
    [interactionId, language, INTEGRATION_MODE],
  );
}

export async function appendAuditEvent(
  interactionId: string,
  event: { type: AuditEventType; payload: Record<string, unknown> },
): Promise<void> {
  const buffer = getBuffer(interactionId);
  buffer.events.push({
    timestamp: new Date().toISOString(),
    type: event.type,
    payload: sanitizePayload(event.payload),
    integration_mode: INTEGRATION_MODE,
  });

  if (criticalEvents.has(event.type)) {
    do {
      await flushEvents(interactionId);
    } while (buffer.events.length > 0);
    return;
  }

  scheduleFlush(interactionId, buffer);
}

export interface FinalizeAuditRecordInput {
  outcome: "ANSWERED" | "ACTION_COMPLETED" | "WARM_TRANSFER";
  escalated_to: string | null;
  auth_status: string;
  clarification_count: number;
  low_confidence_streak: number;
}

export async function finalizeAuditRecord(
  interactionId: string,
  finalization: FinalizeAuditRecordInput,
): Promise<void> {
  await appendAuditEvent(interactionId, {
    type: "CALL_CLOSED",
    payload: {
      outcome: finalization.outcome,
      escalated_to: finalization.escalated_to ?? null,
      auth_status: finalization.auth_status,
      clarification_count: finalization.clarification_count,
      low_confidence_streak: finalization.low_confidence_streak,
    },
  });

  const sanitizedEscalatedTo =
    finalization.escalated_to === null ||
    finalization.escalated_to === undefined
      ? null
      : sanitizedText(finalization.escalated_to).text;
  const result = await postgres.query(
    `UPDATE audit_logs
     SET ended_at = NOW(),
         outcome = $2,
         escalated_to = $3,
         auth_status = $4,
         clarification_count = $5,
         low_confidence_streak = $6
     WHERE interaction_id = $1`,
    [
      interactionId,
      finalization.outcome,
      sanitizedEscalatedTo,
      sanitizedText(finalization.auth_status).text,
      finalization.clarification_count,
      finalization.low_confidence_streak,
    ],
  );
  if (result.rowCount !== 1) {
    throw new Error("AUDIT_RECORD_NOT_FOUND");
  }

  const buffer = eventBuffers.get(interactionId);
  if (buffer?.timer) {
    clearTimeout(buffer.timer);
  }
  eventBuffers.delete(interactionId);
}
