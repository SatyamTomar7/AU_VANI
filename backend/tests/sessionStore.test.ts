import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { redis } from "../src/db/redis";
import {
  createState,
  getState,
  saveTurnFields,
} from "../src/policy/sessionStore";

const interactionIds = new Set<string>();

async function createSession(): Promise<string> {
  const interactionId = randomUUID();
  interactionIds.add(interactionId);
  await createState(interactionId, "en");
  return interactionId;
}

describe("session store turn-field merges", () => {
  afterEach(async () => {
    if (interactionIds.size > 0) {
      await redis.del(
        ...[...interactionIds].map((interactionId) => `call:${interactionId}`),
      );
      interactionIds.clear();
    }
  });

  afterAll(async () => {
    await redis.quit();
  });

  it("preserves array fields when merging only the confidence streak", async () => {
    const interactionId = await createSession();

    await saveTurnFields(interactionId, { low_confidence_streak: 1 });

    const state = await getState(interactionId);
    expect(state?.actions_taken).toEqual([]);
    expect(state?.conversation_history).toEqual([]);
    expect(Array.isArray(state?.actions_taken)).toBe(true);
    expect(Array.isArray(state?.conversation_history)).toBe(true);
    expect(state?.low_confidence_streak).toBe(1);
  });

  it("keeps concurrent updates to different turn fields", async () => {
    const interactionId = await createSession();

    await Promise.all([
      saveTurnFields(interactionId, {
        conversation_history: [
          { role: "user", text: "hello" },
          { role: "assistant", text: "How can I help?" },
        ],
      }),
      saveTurnFields(interactionId, { low_confidence_streak: 2 }),
    ]);

    const state = await getState(interactionId);
    expect(state?.conversation_history).toEqual([
      { role: "user", text: "hello" },
      { role: "assistant", text: "How can I help?" },
    ]);
    expect(state?.low_confidence_streak).toBe(2);
    expect(state?.actions_taken).toEqual([]);
  });

  it("coerces legacy empty-object array values when loading a session", async () => {
    const interactionId = await createSession();
    const raw = await redis.get(`call:${interactionId}`);
    if (raw === null) {
      throw new Error("TEST_SESSION_NOT_FOUND");
    }
    const state = JSON.parse(raw) as Record<string, unknown>;
    state.actions_taken = {};
    state.conversation_history = {};
    await redis.set(`call:${interactionId}`, JSON.stringify(state));

    const loaded = await getState(interactionId);

    expect(loaded?.actions_taken).toEqual([]);
    expect(loaded?.conversation_history).toEqual([]);
  });
});
