import { createHmac, timingSafeEqual } from "node:crypto";
import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import { z } from "zod";
import { env } from "../config/env";
import { postgres } from "../db/postgres";
import { enforceOutputPrivacy, redactInputForLLM } from "../policy/piiRedactor";

const pageSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().nonnegative().default(0),
}).strict();
const interactionIdSchema = z.string().uuid();
const departments = [
  "Fraud Desk",
  "Cards Team",
  "Loans Team",
  "General Support",
] as const;
const secretFieldPattern =
  /(?:^|_)(?:otp|pin|cvv|password|passcode)(?:_|$)/iu;
const fullNumberFieldPattern =
  /(?:^|_)(?:card|account)_(?:number|no)(?:_|$)/iu;
const credentialTokens = new Set([
  "otp",
  "pin",
  "cvv",
  "password",
  "passcode",
  "ओटीपी",
  "पिन",
  "सीवीवी",
  "पासवर्ड",
  "पासकोड",
]);

function redactContextualNumbers(value: string): string {
  const tokens = [...value.matchAll(/[\p{L}\p{N}]+/gu)].map((match) => ({
    value: match[0].toLocaleLowerCase(),
    start: match.index,
    end: match.index + match[0].length,
  }));
  const replacements: { start: number; end: number; text: string }[] = [];

  tokens.forEach((token, index) => {
    if (!/^\d{3,19}$/u.test(token.value)) {
      return;
    }
    const nearby = [
      ...tokens.slice(Math.max(0, index - 4), index),
      ...tokens.slice(index + 1, index + 5),
    ];
    if (nearby.some(({ value: word }) => credentialTokens.has(word))) {
      replacements.push({
        start: token.start,
        end: token.end,
        text: "[REDACTED_CREDENTIAL]",
      });
      return;
    }
    if (
      token.value.length > 4 &&
      nearby.some(({ value: word }) => word === "card" || word === "account") &&
      nearby.some(({ value: word }) => word === "number" || word === "no")
    ) {
      replacements.push({
        start: token.start,
        end: token.end,
        text: "[REDACTED_NUMBER]",
      });
    }
  });

  let safe = value;
  for (const replacement of replacements.reverse()) {
    safe =
      safe.slice(0, replacement.start) +
      replacement.text +
      safe.slice(replacement.end);
  }
  return safe;
}

function isAuthorized(request: Request): boolean {
  const parsed = z.string().min(1).max(512).safeParse(
    request.header("X-Analytics-Token"),
  );
  if (!parsed.success) {
    return false;
  }
  const secret = Buffer.from(env.ANALYTICS_TOKEN);
  const expected = createHmac("sha256", secret).update(secret).digest();
  const supplied = createHmac("sha256", secret)
    .update(Buffer.from(parsed.data))
    .digest();
  return timingSafeEqual(expected, supplied);
}

function normalizedFieldName(field: string): string {
  return field.replace(/([a-z0-9])([A-Z])/gu, "$1_$2").toLocaleLowerCase();
}

function privacySafeText(value: string): string {
  const contextualRedaction = redactContextualNumbers(value);
  const redacted = redactInputForLLM(contextualRedaction).sanitizedText;
  const filtered = enforceOutputPrivacy(redacted);
  const safe = filtered.blocked ? "[BLOCKED_CREDENTIAL_REQUEST]" : filtered.text;
  return safe
    .replace(/(?<!\d)\d{6}(?!\d)/gu, "[REDACTED_CREDENTIAL]")
    .replace(
      /(?<!\d)(?:\d[ -]?){9,15}\d(?!\d)/gu,
      "[REDACTED_NUMBER]",
    );
}

function privacySafeValue(value: unknown, field = ""): unknown {
  const normalizedField = normalizedFieldName(field);
  if (
    typeof value === "string" &&
    (normalizedField === "interaction_id" || normalizedField === "request_id") &&
    z.string().uuid().safeParse(value).success
  ) {
    return value;
  }
  if (
    secretFieldPattern.test(normalizedField) ||
    fullNumberFieldPattern.test(normalizedField)
  ) {
    return "[REDACTED]";
  }
  if (typeof value === "string") {
    return privacySafeText(value);
  }
  if (typeof value === "number") {
    if (Number.isFinite(value) && /^\d{10,16}$/u.test(String(Math.abs(value)))) {
      return privacySafeText(String(value));
    }
    return value;
  }
  if (value instanceof Date || value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => privacySafeValue(entry, field));
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      privacySafeValue(entry, key),
    ]),
  );
}

function asyncRoute(
  handler: (request: Request, response: Response) => Promise<void>,
) {
  return (request: Request, response: Response, next: NextFunction) => {
    void handler(request, response).catch(next);
  };
}

function sendInvalidRequest(response: Response): void {
  response.status(400).json({ error: "INVALID_REQUEST" });
}

export const analyticsRoutes = Router();

analyticsRoutes.use((request, response, next) => {
  if (!isAuthorized(request)) {
    response.status(401).json({ error: "UNAUTHORIZED" });
    return;
  }
  next();
});

analyticsRoutes.get(
  "/audit-logs",
  asyncRoute(async (request, response) => {
    const parsed = pageSchema.safeParse(request.query);
    if (!parsed.success) {
      sendInvalidRequest(response);
      return;
    }
    const [page, total] = await Promise.all([
      postgres.query(
        `SELECT interaction_id, started_at, ended_at, language, auth_status,
                outcome, escalated_to, clarification_count
         FROM audit_logs
         ORDER BY started_at DESC
         LIMIT $1 OFFSET $2`,
        [parsed.data.limit, parsed.data.offset],
      ),
      postgres.query<{ total: string }>(
        "SELECT COUNT(*)::text AS total FROM audit_logs",
      ),
    ]);
    response.json(privacySafeValue({
      items: page.rows,
      total: Number(total.rows[0]?.total ?? 0),
      limit: parsed.data.limit,
      offset: parsed.data.offset,
    }));
  }),
);

analyticsRoutes.get(
  "/friction",
  asyncRoute(async (_request, response) => {
    const eventArray =
      "CASE WHEN jsonb_typeof(events_json) = 'array' THEN events_json ELSE '[]'::jsonb END";
    const [
      unresolved,
      departmentCounts,
      highFriction,
      latencies,
      providerUsage,
    ] = await Promise.all([
      postgres.query(
        `SELECT COALESCE(NULLIF(event.value->'payload'->>'intent', ''),
                         'UNKNOWN_INTENT') AS intent,
                COUNT(*)::int AS count
         FROM audit_logs AS audit
         CROSS JOIN LATERAL jsonb_array_elements(${eventArray}) AS event(value)
         WHERE event.value->>'type' = ANY($1::text[])
           AND NULLIF(event.value->'payload'->>'intent', '') IS NOT NULL
         GROUP BY 1
         ORDER BY count DESC, intent ASC`,
        [["KB_ABSTENTION", "POLICY_HARD_BLOCK", "ESCALATED"]],
      ),
      postgres.query(
        `WITH departments(department) AS (
           VALUES ('Fraud Desk'), ('Cards Team'), ('Loans Team'), ('General Support')
         )
         SELECT departments.department, COUNT(audit.interaction_id)::int AS count
         FROM departments
         LEFT JOIN audit_logs AS audit
           ON audit.escalated_to = departments.department
         GROUP BY departments.department
         ORDER BY CASE departments.department
           WHEN 'Fraud Desk' THEN 1
           WHEN 'Cards Team' THEN 2
           WHEN 'Loans Team' THEN 3
           ELSE 4
         END`,
      ),
      postgres.query(
        `SELECT audit.interaction_id, audit.started_at, audit.ended_at,
                audit.clarification_count, audit.low_confidence_streak,
                audit.outcome, audit.escalated_to
         FROM audit_logs AS audit
         WHERE audit.clarification_count > 2
            OR audit.low_confidence_streak >= 2
            OR audit.events_json @> '[{"type":"ACTION_FAILED"}]'::jsonb
         ORDER BY audit.started_at DESC`,
      ),
      postgres.query(
        `WITH metric_events AS (
           SELECT event.value->'payload' AS payload
           FROM audit_logs AS audit
           CROSS JOIN LATERAL jsonb_array_elements(${eventArray}) AS event(value)
           WHERE event.value->>'type' = 'LATENCY_METRICS'
         )
         SELECT
           AVG(CASE WHEN payload->>'ttfa_ms' ~ '^-?[0-9]+(\\.[0-9]+)?$'
                    THEN (payload->>'ttfa_ms')::double precision END) AS ttfa_ms,
           AVG(CASE WHEN payload->>'turn_latency_ms' ~ '^-?[0-9]+(\\.[0-9]+)?$'
                    THEN (payload->>'turn_latency_ms')::double precision END) AS turn_latency_ms,
           AVG(CASE WHEN payload->>'backend_lookup_ms' ~ '^-?[0-9]+(\\.[0-9]+)?$'
                    THEN (payload->>'backend_lookup_ms')::double precision END) AS backend_lookup_ms
         FROM metric_events`,
      ),
      postgres.query(
        `SELECT event.value->'payload'->>'provider_used' AS provider_used,
                COUNT(*)::int AS calls
         FROM audit_logs AS audit
         CROSS JOIN LATERAL jsonb_array_elements(${eventArray}) AS event(value)
         WHERE event.value->>'type' = 'LATENCY_METRICS'
           AND event.value->'payload'->>'provider_used' IN ('openai', 'gemini', 'groq')
           AND NULLIF(event.value->'payload'->>'provider_used', '') IS NOT NULL
         GROUP BY provider_used
         ORDER BY provider_used ASC`,
      ),
    ]);

    response.json(privacySafeValue({
      top_unresolved_intents: unresolved.rows,
      escalation_by_department: departmentCounts.rows,
      high_friction_journeys: highFriction.rows,
      avg_latency_ms: latencies.rows[0] ?? {
        ttfa_ms: null,
        turn_latency_ms: null,
        backend_lookup_ms: null,
      },
      provider_usage: providerUsage.rows,
    }));
  }),
);

analyticsRoutes.get(
  "/audit-logs/:interactionId",
  asyncRoute(async (request, response) => {
    const parsedId = interactionIdSchema.safeParse(request.params.interactionId);
    if (!parsedId.success) {
      sendInvalidRequest(response);
      return;
    }
    const result = await postgres.query(
      `SELECT interaction_id, cif_id, started_at, ended_at, language,
              auth_status, events_json, escalated_to, outcome,
              clarification_count, low_confidence_streak, integration_mode
       FROM audit_logs
       WHERE interaction_id = $1`,
      [parsedId.data],
    );
    if (result.rowCount !== 1) {
      response.status(404).json({ error: "AUDIT_RECORD_NOT_FOUND" });
      return;
    }
    response.json(privacySafeValue(result.rows[0]));
  }),
);
