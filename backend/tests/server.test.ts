import { createServer, type Server as HttpServer } from "node:http";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "../src/config/env";
import { postgres } from "../src/db/postgres";
import { redis } from "../src/db/redis";
import { createApp } from "../src/server";

let httpServer: HttpServer;
let baseUrl: string;

describe("HTTP server routes", () => {
  beforeAll(async () => {
    httpServer = createServer(createApp());
    await new Promise<void>((resolve) => {
      httpServer.listen(0, "127.0.0.1", resolve);
    });
    const address = httpServer.address();
    if (!address || typeof address === "string") {
      throw new Error("TEST_HTTP_SERVER_NOT_LISTENING");
    }
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      httpServer.close((error) => error ? reject(error) : resolve());
    });
    await postgres.end();
    await redis.quit();
  });

  it("reports healthy Postgres and Redis dependencies", async () => {
    const response = await fetch(`${baseUrl}/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: "ok",
      warmup: "pending",
    });
  });

  it("returns paginated audit summaries without event details", async () => {
    const interactionId = randomUUID();
    await postgres.query(
      `INSERT INTO audit_logs (
         interaction_id, started_at, language, events_json
       )
       VALUES ($1, NOW(), 'en', '[{"type":"PII_REDACTED"}]'::jsonb)`,
      [interactionId],
    );
    try {
      const response = await fetch(
        `${baseUrl}/api/analytics/audit-logs?limit=1&offset=0`,
        { headers: { "X-Analytics-Token": env.ANALYTICS_TOKEN } },
      );
      expect(response.status).toBe(200);
      const body = await response.json() as {
        items: Record<string, unknown>[];
        total: number;
        limit: number;
        offset: number;
      };
      expect(body).toMatchObject({ total: expect.any(Number), limit: 1, offset: 0 });
      expect(body.items).toHaveLength(1);
      expect(Object.keys(body.items[0] ?? {}).sort()).toEqual([
        "auth_status",
        "clarification_count",
        "ended_at",
        "escalated_to",
        "interaction_id",
        "language",
        "outcome",
        "started_at",
      ]);
      expect(body.items[0]).not.toHaveProperty("events_json");
    } finally {
      await postgres.query(
        "DELETE FROM audit_logs WHERE interaction_id = $1",
        [interactionId],
      );
    }
  });

  it("requires the analytics token and returns zero-filled department counts", async () => {
    const unauthorized = await fetch(`${baseUrl}/api/analytics/friction`);
    expect(unauthorized.status).toBe(401);

    const authorized = await fetch(`${baseUrl}/api/analytics/friction`, {
      headers: { "X-Analytics-Token": env.ANALYTICS_TOKEN },
    });
    expect(authorized.status).toBe(200);
    const body = await authorized.json() as {
      escalation_by_department: { department: string; count: number }[];
    };
    expect(body.escalation_by_department.map(({ department }) => department)).toEqual([
      "Fraud Desk",
      "Cards Team",
      "Loans Team",
      "General Support",
    ]);
  });

  it("rejects audit-log detail requests with an invalid UUID", async () => {
    const response = await fetch(
      `${baseUrl}/api/analytics/audit-logs/not-a-uuid`,
      { headers: { "X-Analytics-Token": env.ANALYTICS_TOKEN } },
    );
    expect(response.status).toBe(400);
  });

  it("privacy-filters credential and full-number values in audit timelines", async () => {
    const interactionId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    await postgres.query(
      `INSERT INTO audit_logs (
         interaction_id, started_at, language, events_json
       )
       VALUES ($1, NOW(), 'en', $2::jsonb)`,
      [
        interactionId,
        JSON.stringify([{
          type: "INTENT_DETECTED",
          payload: {
            otp: "123456",
            pin: "1234",
            cvv: "123",
            card_number: "4111111111111111",
            account_number: "1234567890123456",
            note: "OTP 987654 PIN 4321 CVV 111, 222 is the PIN",
          },
        }]),
      ],
    );
    try {
      const response = await fetch(
        `${baseUrl}/api/analytics/audit-logs/${interactionId}`,
        { headers: { "X-Analytics-Token": env.ANALYTICS_TOKEN } },
      );
      const body = await response.text();
      expect(response.status).toBe(200);
      for (const rawValue of [
        "123456",
        "1234",
        "4111111111111111",
        "1234567890123456",
        "987654",
        "4321",
        "111",
        "222",
      ]) {
        expect(body).not.toContain(rawValue);
      }
    } finally {
      await postgres.query(
        "DELETE FROM audit_logs WHERE interaction_id = $1",
        [interactionId],
      );
    }
  });

  it("requires the internal secret for mock-bank routes", async () => {
    const response = await fetch(`${baseUrl}/api/mock-bank`);
    expect(response.status).toBe(401);
  });
});
