import { afterEach, describe, expect, it, vi } from "vitest";

const { providerConfig } = vi.hoisted(() => ({
  providerConfig: {
    LLM_PROVIDER: "openai" as "openai" | "gemini",
    OPENAI_API_KEY: "test-openai-key",
    GEMINI_API_KEY: "test-gemini-key",
  },
}));

vi.mock("../src/config/env", () => ({ env: providerConfig }));

import { extractIntent, streamVerbalResponse } from "../src/llm/llmAdapter";
import { IntentName } from "../src/policy/tierPolicy";

function structuredIntent(overrides: Record<string, unknown> = {}) {
  return {
    intent: IntentName.GET_FD_DETAILS,
    language: "hinglish",
    entities: {
      account_last4: null,
      card_category: null,
      card_last4: null,
      block_type: null,
      channel: null,
      channel_enabled: null,
      product_topic: null,
      is_confirmation: null,
      dispute_amount: null,
      dispute_desc: null,
    },
    self_corrected: true,
    sentiment: "NEUTRAL",
    ...overrides,
  };
}

function openAiResponse(value: unknown): Response {
  return new Response(
    JSON.stringify({ output_text: JSON.stringify(value) }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  providerConfig.LLM_PROVIDER = "openai";
});

describe("extractIntent", () => {
  it("returns a Zod-validated intent from a structured provider response", async () => {
    const fetchMock = vi.fn().mockResolvedValue(openAiResponse(structuredIntent()));
    vi.stubGlobal("fetch", fetchMock);

    await expect(extractIntent("FD ka maturity date batao")).resolves.toEqual({
      intent: IntentName.GET_FD_DETAILS,
      language: "hinglish",
      entities: {},
      self_corrected: true,
      sentiment: "NEUTRAL",
      provider_used: "openai",
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    const request = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(request.text.format).toMatchObject({
      type: "json_schema",
      strict: true,
    });
  });

  it("retries one invalid response and safely falls back to low-confidence KB_QUERY", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(openAiResponse(structuredIntent({ intent: "UNKNOWN" }))),
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(extractIntent("something unclear")).resolves.toEqual({
      intent: IntentName.KB_QUERY,
      language: "en",
      entities: {},
      self_corrected: false,
      sentiment: "NEUTRAL",
      low_confidence: true,
      provider_used: "openai",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("uses the Gemini structured-output endpoint when configured", async () => {
    providerConfig.LLM_PROVIDER = "gemini";
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [{
            content: { parts: [{ text: JSON.stringify(structuredIntent()) }] },
          }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(extractIntent("FD maturity date batao")).resolves.toMatchObject({
      intent: IntentName.GET_FD_DETAILS,
      language: "hinglish",
    });
    expect(fetchMock.mock.calls[0][0]).toContain("gemini-3.8-flash:generateContent");
    expect(fetchMock.mock.calls[0][1].headers).toMatchObject({
      "x-goog-api-key": "test-gemini-key",
    });
    const request = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(request.generationConfig).toMatchObject({
      responseMimeType: "application/json",
    });
  });

  it("sends entity context without sending conversation transcript text", async () => {
    const fetchMock = vi.fn().mockResolvedValue(openAiResponse(structuredIntent()));
    vi.stubGlobal("fetch", fetchMock);

    const historyEntry = Object.assign({
      role: "user" as const,
      intent: IntentName.GET_SAVINGS_BALANCE,
      entity_context: { account_last4: "XXXX1234" },
    }, {
      text: "private transcript text that must never be sent",
    });
    await extractIntent(
      "and what about this one?",
      [historyEntry],
    );
    const request = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    const serialized = JSON.stringify(request.input);
    expect(serialized).toContain("1234");
    expect(serialized).not.toContain("conversation_history");
    expect(serialized).not.toContain("private transcript text");
  });

  it("streams schema-constrained verbal output through the sentence splitter", async () => {
    const answer = "Rate is 7.25% p.a. for 1 year. Anything else?";
    const events = [
      `event: response.output_text.delta\ndata: ${JSON.stringify({
        delta: JSON.stringify({ spoken_response: answer }),
      })}\n\n`,
      `event: response.completed\ndata: ${JSON.stringify({
        response: { usage: { input_tokens: 11, output_tokens: 13 } },
      })}\n\n`,
    ].join("");
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder();
        for (let index = 0; index < events.length; index += 13) {
          controller.enqueue(
            encoder.encode(events.slice(index, index + 13)),
          );
        }
        controller.close();
      },
    });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(stream, { headers: { "Content-Type": "text/event-stream" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const sentences: string[] = [];
    const signal = new AbortController().signal;

    await expect(streamVerbalResponse(
      {
        kind: "KB_ANSWER",
        content: "Rate is 7.25% p.a. for 1 year.",
        sources: ["rates"],
      },
      "en",
      (sentence) => { sentences.push(sentence); },
      signal,
    )).resolves.toEqual({
      input_tokens: 11,
      output_tokens: 13,
      provider_used: "openai",
    });

    expect(sentences).toEqual([
      "Rate is 7.25% p.a. for 1 year.",
      "Anything else?",
    ]);
    const request = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(request.text.format).toMatchObject({
      type: "json_schema",
      strict: true,
    });
    const requestSignal = fetchMock.mock.calls[0][1].signal as AbortSignal;
    expect(requestSignal).not.toBe(signal);
    expect(requestSignal.aborted).toBe(false);
  });
});
