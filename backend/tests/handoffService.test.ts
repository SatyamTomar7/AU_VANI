import { createServer, type Server as HttpServer } from "node:http";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { io as createSocketClient, type Socket as ClientSocket } from "socket.io-client";
import type { Server as SocketServer } from "socket.io";
import { startAuditRecord } from "../src/audit/auditService";
import { env } from "../src/config/env";
import { postgres } from "../src/db/postgres";
import { redis } from "../src/db/redis";
import {
  buildContextCard,
  determineDepartment,
  finalizeCall,
  performHandoff,
  registerSupervisorNamespace,
} from "../src/handoff/handoffService";
import { createState, getState, saveState } from "../src/policy/sessionStore";
import { IntentName } from "../src/policy/tierPolicy";

const cifId = `DEMO-HANDOFF-${randomUUID()}`;
const mobile = `900000${String(Math.floor(Math.random() * 10_000)).padStart(4, "0")}`;
const interactionIds = new Set<string>();
const sockets: ClientSocket[] = [];
let httpServer: HttpServer;
let socketServer: SocketServer;
let serverUrl: string;

function waitForEvent<T>(
  socket: ClientSocket,
  event: string,
  predicate: (payload: T) => boolean = () => true,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, listener);
      reject(new Error(`Timed out waiting for ${event}`));
    }, 8000);
    const listener = (payload: T) => {
      if (!predicate(payload)) {
        return;
      }
      clearTimeout(timer);
      socket.off(event, listener);
      resolve(payload);
    };
    socket.on(event, listener);
  });
}

async function createInteraction(authenticated = false): Promise<string> {
  const interactionId = randomUUID();
  interactionIds.add(interactionId);
  await createState(interactionId, "en");
  await startAuditRecord(interactionId, "en");
  if (authenticated) {
    const state = await getState(interactionId);
    if (!state) {
      throw new Error("TEST_SESSION_NOT_FOUND");
    }
    await saveState({
      ...state,
      auth_verified: true,
      auth_expires_at: Date.now() + 60_000,
      cif_id: cifId,
      customer_name: "Synthetic Handoff Customer",
      mobile_last4: mobile.slice(-4),
    });
  }
  return interactionId;
}

describe("handoff service integration", () => {
  beforeAll(async () => {
    await postgres.query(
      `INSERT INTO customers (
         cif_id, full_name, mobile_number, savings_accounts
       )
       VALUES ($1, $2, $3, $4::jsonb)`,
      [
        cifId,
        "Synthetic Handoff Customer",
        mobile,
        JSON.stringify([]),
      ],
    );
    httpServer = createServer();
    const { Server } = await import("socket.io");
    socketServer = new Server(httpServer);
    registerSupervisorNamespace(socketServer);
    await new Promise<void>((resolve) => {
      httpServer.listen(0, "127.0.0.1", resolve);
    });
    const address = httpServer.address();
    if (!address || typeof address === "string") {
      throw new Error("TEST_HTTP_SERVER_NOT_LISTENING");
    }
    serverUrl = `http://127.0.0.1:${address.port}/supervisor`;
  });

  afterEach(async () => {
    for (const socket of sockets.splice(0)) {
      socket.disconnect();
    }
    for (const interactionId of interactionIds) {
      await finalizeCall(interactionId);
      await redis.del(`call:${interactionId}`);
      await postgres.query(
        "DELETE FROM audit_logs WHERE interaction_id = $1",
        [interactionId],
      );
    }
    interactionIds.clear();
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => socketServer.close(() => resolve()));
    await postgres.query("DELETE FROM customers WHERE cif_id = $1", [cifId]);
    await postgres.end();
    await redis.quit();
  });

  it("routes distressed calls and maps other Tier 4 intents to General Support", () => {
    expect(
      determineDepartment(
        IntentName.GET_SAVINGS_BALANCE,
        "DISTRESSED",
        "CUSTOMER_DISTRESSED",
      ),
    ).toBe("Fraud Desk");
    expect(
      determineDepartment(IntentName.FUND_TRANSFER, "NEUTRAL", "TIER_4_HARD_BLOCK"),
    ).toBe("General Support");
    expect(
      determineDepartment(IntentName.CHARGEBACK_DECISION, "NEUTRAL", "TIER_4_HARD_BLOCK"),
    ).toBe("Cards Team");
    expect(
      determineDepartment(IntentName.LOAN_SANCTION, "NEUTRAL", "TIER_4_HARD_BLOCK"),
    ).toBe("Loans Team");
    expect(
      determineDepartment("UNKNOWN", "NEUTRAL", "UNAUTHORIZED_DEBIT"),
    ).toBe("Fraud Desk");
  });

  it("builds a privacy-filtered card and omits customer fields when unauthenticated", async () => {
    const interactionId = await createInteraction();
    const state = await getState(interactionId);
    if (!state) {
      throw new Error("TEST_SESSION_NOT_FOUND");
    }
    await saveState({
      ...state,
      cif_id: cifId,
      customer_name: "Synthetic Handoff Customer 123456789",
      mobile_last4: mobile.slice(-4),
      conversation_history: [
        {
          role: "user",
          text: "My card number is 1234567890123456",
          intent: IntentName.GET_CREDIT_CARD_DETAILS,
        },
        { role: "assistant", text: "I can help with your card." },
      ],
      actions_taken: ["ACTION-REFERENCE-123456789"],
    });

    const card = await buildContextCard(interactionId);

    expect(card.customer_name).toBeNull();
    expect(card.masked_cif).toBeNull();
    expect(card.masked_mobile).toBeNull();
    expect(card.masked_transcript).not.toContain("1234567890123456");
    expect(JSON.stringify(card)).not.toMatch(/\d{5,}/u);
    expect(card.integration_mode).toBe("SIMULATED_BANK_INTEGRATION");
  });

  it("finalizes actions and handoffs once, with warm transfer taking precedence", async () => {
    const actionInteraction = await createInteraction();
    const actionState = await getState(actionInteraction);
    if (!actionState) {
      throw new Error("TEST_SESSION_NOT_FOUND");
    }
    await saveState({
      ...actionState,
      actions_taken: ["ACTION-REFERENCE-1234"],
    });

    const [first, repeated] = await Promise.all([
      finalizeCall(actionInteraction),
      finalizeCall(actionInteraction),
    ]);
    expect(first).toEqual({ outcome: "ACTION_COMPLETED", escalated_to: null });
    expect(repeated).toEqual(first);

    const handoffInteraction = await createInteraction();
    const department = await performHandoff(
      handoffInteraction,
      IntentName.REQUEST_HUMAN_AGENT,
      "CUSTOMER_REQUESTED_AGENT",
    );
    const finalization = await finalizeCall(handoffInteraction);
    expect(department).toBe("General Support");
    expect(finalization).toEqual({
      outcome: "WARM_TRANSFER",
      escalated_to: "General Support",
    });

    const audit = await postgres.query<{
      outcome: string;
      events_json: { type: string }[];
    }>(
      "SELECT outcome, events_json FROM audit_logs WHERE interaction_id = $1",
      [handoffInteraction],
    );
    expect(audit.rows[0]?.outcome).toBe("WARM_TRANSFER");
    expect(
      audit.rows[0]?.events_json.filter((event) => event.type === "CALL_CLOSED"),
    ).toHaveLength(1);
  });

  it("rejects supervisor sockets without the token and emits incoming handoffs to authorized sockets", async () => {
    const unauthorized = createSocketClient(serverUrl, {
      auth: { token: "not-the-analytics-token" },
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
    });
    sockets.push(unauthorized);
    const rejected = waitForEvent<Error>(unauthorized, "connect_error");
    expect(await rejected).toBeInstanceOf(Error);
    expect(unauthorized.connected).toBe(false);

    const supervisor = createSocketClient(serverUrl, {
      auth: { token: env.ANALYTICS_TOKEN },
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
    });
    sockets.push(supervisor);
    const connected = waitForEvent(supervisor, "connect");
    const backlogEvent = waitForEvent<unknown[]>(supervisor, "handoff:backlog");
    await connected;
    expect(await backlogEvent).toBeInstanceOf(Array);

    const interactionId = await createInteraction();
    const incoming = waitForEvent<{
      department: string;
      escalation_reason: string;
    }>(supervisor, "handoff:incoming");
    await performHandoff(
      interactionId,
      IntentName.REQUEST_HUMAN_AGENT,
      "CUSTOMER_REQUESTED_AGENT",
    );
    expect(await incoming).toMatchObject({
      department: "General Support",
      escalation_reason: "CUSTOMER_REQUESTED_AGENT",
    });
  });
});
