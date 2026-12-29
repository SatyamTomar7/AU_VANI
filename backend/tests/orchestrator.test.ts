import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const llmMocks = vi.hoisted(() => ({
  extractIntent: vi.fn(),
  streamVerbalResponse: vi.fn(),
}));
const bankMocks = vi.hoisted(() => ({
  getSavingsBalance: vi.fn(),
}));

vi.mock("../src/llm/llmAdapter", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/llm/llmAdapter")>();
  return {
    ...actual,
    extractIntent: llmMocks.extractIntent,
    streamVerbalResponse: llmMocks.streamVerbalResponse,
  };
});

vi.mock("../src/mockBank/bankService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/mockBank/bankService")>();
  return {
    ...actual,
    getSavingsBalance: bankMocks.getSavingsBalance,
  };
});

import { startAuditRecord } from "../src/audit/auditService";
import { postgres } from "../src/db/postgres";
import { redis } from "../src/db/redis";
import { finalizeCall } from "../src/handoff/handoffService";
import { LlmUnavailableError, type IntentExtractionResult } from "../src/llm/llmAdapter";
import { handleTurn } from "../src/orchestrator/orchestrator";
import { createState, getState, saveState } from "../src/policy/sessionStore";
import { IntentName } from "../src/policy/tierPolicy";

const cifId = `DEMO-ORCHESTRATOR-${randomUUID()}`;
const mobileNumber = `DEMO-ORCHESTRATOR-MOBILE-${randomUUID()}`;
const interactionIds = new Set<string>();

function extraction(
  intent: IntentName,
  entities: Record<string, unknown> = {},
): IntentExtractionResult {
  return {
    intent,
    language: "en",
    entities: entities as IntentExtractionResult["entities"],
    self_corrected: false,
    sentiment: "NEUTRAL",
    provider_used: "gemini",
  };
}

async function createInteraction(): Promise<string> {
  const interactionId = randomUUID();
  interactionIds.add(interactionId);
  await startAuditRecord(interactionId, "en");
  await createState(interactionId, "en");
  return interactionId;
}

function expectSafeSpokenText(text: string): void {
  expect(text).not.toMatch(/(?<!\d)\d{5,}(?!\d)/u);
}

describe("orchestrator integration", () => {
  beforeAll(async () => {
    await postgres.query(
      `INSERT INTO customers (
         cif_id, full_name, mobile_number, savings_accounts
       )
       VALUES ($1, $2, $3, $4::jsonb)`,
      [
        cifId,
        "Synthetic DEMO Orchestrator Customer",
        mobileNumber,
        JSON.stringify([
          {
            account_number: "DEMO-SAVING-3030",
            last4: "3030",
            account_type: "Digital",
            balance: 21000,
          },
        ]),
      ],
    );
  });

  afterEach(async () => {
    for (const interactionId of interactionIds) {
      await finalizeCall(interactionId);
      await redis.del(
        `call:${interactionId}`,
        `orchestrator:failed-turns:${interactionId}`,
        `policy:clarification:${interactionId}`,
        `policy:auth-intent:${interactionId}`,
      );
      await postgres.query(
        "DELETE FROM audit_logs WHERE interaction_id = $1",
        [interactionId],
      );
    }
    interactionIds.clear();
    llmMocks.extractIntent.mockReset();
    llmMocks.streamVerbalResponse.mockReset();
  });

  afterAll(async () => {
    await postgres.query("DELETE FROM customers WHERE cif_id = $1", [cifId]);
    await postgres.end();
    await redis.quit();
  });

  it("requires authentication for an unauthenticated savings balance request", async () => {
    const interactionId = await createInteraction();
    llmMocks.extractIntent.mockResolvedValue(
      extraction(IntentName.GET_SAVINGS_BALANCE),
    );

    const result = await handleTurn(interactionId, {
      text: "what is my balance",
      sttConfidence: 0.99,
    });

    expect(result.decision).toBe("REQUIRE_AUTH");
    expect(result.spoken_text).toContain("verify your identity");
    expect(result.audit_event_types).toContain("INTENT_DETECTED");
    expect(bankMocks.getSavingsBalance).not.toHaveBeenCalled();
    expectSafeSpokenText(result.spoken_text);
  });

  it("does not call the LLM while a confirmation action is pending", async () => {
    const interactionId = await createInteraction();
    const state = await getState(interactionId);
    if (!state) {
      throw new Error("TEST_SESSION_NOT_FOUND");
    }
    await saveState({
      ...state,
      pending_action: {
        intent: IntentName.BLOCK_CARD,
        params: {
          card_category: "DEBIT",
          card_last4: "4040",
          block_type: "TEMPORARY",
        },
        request_id: randomUUID(),
        confirmation_prompt: "Confirm the card block.",
        created_at: Date.now(),
      },
    });

    const result = await handleTurn(interactionId, {
      text: "haan kar do",
      sttConfidence: 0.99,
    });

    expect(llmMocks.extractIntent).not.toHaveBeenCalled();
    expect(result.decision).toBe("REQUIRE_AUTH");
    expectSafeSpokenText(result.spoken_text);
  });

  it("returns a fixed retry reply when the LLM is unavailable", async () => {
    const interactionId = await createInteraction();
    llmMocks.extractIntent.mockRejectedValue(
      new LlmUnavailableError([503]),
    );

    const result = await handleTurn(interactionId, {
      text: "Tell me about savings accounts",
      sttConfidence: 0.99,
    });

    expect(result.decision).toBe("LLM_UNAVAILABLE");
    expect(result.spoken_text).toContain("Please try again");
    expectSafeSpokenText(result.spoken_text);
  });

  it("escalates after two consecutive LLM failures", async () => {
    const interactionId = await createInteraction();
    llmMocks.extractIntent.mockRejectedValue(
      new LlmUnavailableError([503]),
    );

    const first = await handleTurn(interactionId, {
      text: "please explain",
      sttConfidence: 0.99,
    });
    const second = await handleTurn(interactionId, {
      text: "please explain",
      sttConfidence: 0.99,
    });

    expect(first.decision).toBe("LLM_UNAVAILABLE");
    expect(second.decision).toBe("ESCALATE");
    expect(second.department).toBe("General Support");
    expectSafeSpokenText(first.spoken_text);
    expectSafeSpokenText(second.spoken_text);
  });

  it("escalates after two consecutive low-confidence turns", async () => {
    const interactionId = await createInteraction();

    const first = await handleTurn(interactionId, {
      text: "hello",
      sttConfidence: 0.2,
    });
    const second = await handleTurn(interactionId, {
      text: "hello",
      sttConfidence: 0.2,
    });

    expect(first.decision).toBe("LOW_CONFIDENCE_REPEAT");
    expect(second.decision).toBe("ESCALATE");
    expect(second.department).toBe("General Support");
    expectSafeSpokenText(first.spoken_text);
    expectSafeSpokenText(second.spoken_text);
  });
});
