import { afterEach, describe, expect, it, vi } from "vitest";
import { IntentName } from "../src/policy/tierPolicy";

const { providerConfig } = vi.hoisted(() => ({
  providerConfig: {
    LLM_PROVIDER: "gemini" as "openai" | "gemini",
    LLM_FALLBACK_PROVIDER: "none" as "groq" | "openai" | "none",
    OPENAI_API_KEY: "test-openai-key",
    GEMINI_API_KEY: "test-gemini-key",
    GROQ_API_KEY: "test-groq-key",
    GROQ_MODEL: "openai/gpt-oss-20b",
  },
}));

vi.mock("../src/config/env", () => ({ env: providerConfig }));

function validIntent() {
  return {
    intent: IntentName.GET_FD_DETAILS,
    language: "en",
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
    self_corrected: false,
    sentiment: "NEUTRAL",
  };
}

function httpResponse(status: number, headers?: Record<string, string>): Response {
  return new Response(null, { status, headers });
}

function geminiResponse(intent: unknown = validIntent()): Response {
  return new Response(
    JSON.stringify({
      candidates: [{
        content: { parts: [{ text: JSON.stringify(intent) }] },
      }],
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

function groqResponse(content: string): Response {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content } }],
      usage: { prompt_tokens: 8, completion_tokens: 4 },
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

async function loadAdapter() {
  vi.resetModules();
  return import("../src/llm/llmAdapter");
}

async function resolveTimers<T>(pending: Promise<T>): Promise<T> {
  await vi.runAllTimersAsync();
  return pending;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  providerConfig.LLM_PROVIDER = "gemini";
  providerConfig.LLM_FALLBACK_PROVIDER = "none";
});

describe("LLM provider failover", () => {
  it("retries two Gemini 503 responses and succeeds on Gemini", async () => {
    const { extractIntent } = await loadAdapter();
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(httpResponse(503))
      .mockResolvedValueOnce(httpResponse(503))
      .mockResolvedValueOnce(geminiResponse());
    vi.stubGlobal("fetch", fetchMock);

    const result = await resolveTimers(extractIntent("FD maturity date"));

    expect(result.provider_used).toBe("gemini");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("uses Groq after four Gemini 503 responses", async () => {
    const { extractIntent } = await loadAdapter();
    providerConfig.LLM_FALLBACK_PROVIDER = "groq";
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(httpResponse(503))
      .mockResolvedValueOnce(httpResponse(503))
      .mockResolvedValueOnce(httpResponse(503))
      .mockResolvedValueOnce(httpResponse(503))
      .mockResolvedValueOnce(groqResponse(JSON.stringify(validIntent())));
    vi.stubGlobal("fetch", fetchMock);

    const result = await resolveTimers(extractIntent("FD maturity date"));

    expect(result.provider_used).toBe("groq");
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(fetchMock.mock.calls[4][0]).toBe(
      "https://api.groq.com/openai/v1/chat/completions",
    );
    const request = JSON.parse(fetchMock.mock.calls[4][1].body as string);
    expect(request.response_format).toMatchObject({
      type: "json_schema",
      json_schema: { strict: true },
    });
  });

  it("reports the primary HTTP error without exposing its API key", async () => {
    const { extractIntent } = await loadAdapter();
    providerConfig.LLM_FALLBACK_PROVIDER = "groq";
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
    const primaryError = () => new Response(
        JSON.stringify({ error: { message: "quota test-gemini-key exceeded" } }),
        { status: 503, headers: { "Content-Type": "application/json" } },
      );
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(primaryError())
      .mockResolvedValueOnce(primaryError())
      .mockResolvedValueOnce(primaryError())
      .mockResolvedValueOnce(primaryError())
      .mockResolvedValueOnce(groqResponse(JSON.stringify(validIntent())));
    vi.stubGlobal("fetch", fetchMock);
    let diagnostics: {
      primary_failure?: { http_status: number | null; message: string };
      circuit_breaker_open: boolean;
    } | undefined;

    const result = await resolveTimers(extractIntent("FD maturity date", [], null, {
      onDiagnostics: (value) => { diagnostics = value; },
    }));

    expect(result.provider_used).toBe("groq");
    expect(diagnostics).toEqual({
      primary_failure: {
        http_status: 503,
        message: "quota [REDACTED] exceeded",
      },
      circuit_breaker_open: false,
    });
    expect(JSON.stringify(diagnostics)).not.toContain("test-gemini-key");
  });

  it("can route a direct call to the configured fallback provider", async () => {
    const { extractIntent } = await loadAdapter();
    const fetchMock = vi.fn().mockResolvedValue(
      groqResponse(JSON.stringify(validIntent())),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await extractIntent(
      "what is a callable FD for account 1234567890123456",
      [{
        role: "user",
        entity_context: {
          account_last4: "1234567890123456",
          dispute_desc: "reference 9876543210987654",
          dispute_amount: 123456789012345,
        },
      }],
      null,
      { provider: "groq" },
    );

    expect(result.provider_used).toBe("groq");
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://api.groq.com/openai/v1/chat/completions",
    );
    const request = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    const serialized = JSON.stringify(request.messages);
    expect(serialized).not.toContain("1234567890123456");
    expect(serialized).not.toContain("9876543210987654");
    expect(serialized).toContain("[REDACTED_NUMBER]");
  });

  it("throws LlmUnavailableError with status codes when both providers fail", async () => {
    const { extractIntent, LlmUnavailableError } = await loadAdapter();
    providerConfig.LLM_FALLBACK_PROVIDER = "groq";
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(httpResponse(503))
      .mockResolvedValueOnce(httpResponse(503))
      .mockResolvedValueOnce(httpResponse(503))
      .mockResolvedValueOnce(httpResponse(503))
      .mockResolvedValueOnce(httpResponse(401));
    vi.stubGlobal("fetch", fetchMock);

    const pending = extractIntent("FD maturity date");
    const assertion = expect(pending).rejects.toBeInstanceOf(LlmUnavailableError);
    const statusAssertion = expect(pending).rejects.toMatchObject({
      statusCodes: [503, 503, 503, 503, 401],
    });
    await vi.runAllTimersAsync();
    await assertion;
    await statusAssertion;
  });

  it("retries invalid Groq JSON once and returns low-confidence KB_QUERY", async () => {
    const { extractIntent } = await loadAdapter();
    providerConfig.LLM_FALLBACK_PROVIDER = "groq";
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(httpResponse(503))
      .mockResolvedValueOnce(httpResponse(503))
      .mockResolvedValueOnce(httpResponse(503))
      .mockResolvedValueOnce(httpResponse(503))
      .mockResolvedValueOnce(groqResponse("not json"))
      .mockResolvedValueOnce(groqResponse("still not json"));
    vi.stubGlobal("fetch", fetchMock);

    const result = await resolveTimers(extractIntent("unclear request"));

    expect(result).toMatchObject({
      intent: IntentName.KB_QUERY,
      low_confidence: true,
      provider_used: "groq",
    });
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it("skips Gemini after three consecutive primary call failures", async () => {
    const { extractIntent } = await loadAdapter();
    providerConfig.LLM_FALLBACK_PROVIDER = "groq";
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
    const fetchMock = vi.fn();
    for (let call = 0; call < 3; call += 1) {
      for (let retry = 0; retry < 4; retry += 1) {
        fetchMock.mockResolvedValueOnce(httpResponse(503));
      }
      fetchMock.mockResolvedValueOnce(httpResponse(502));
    }
    fetchMock.mockResolvedValueOnce(groqResponse(JSON.stringify(validIntent())));
    vi.stubGlobal("fetch", fetchMock);

    for (let call = 0; call < 3; call += 1) {
      const failedCall = extractIntent("FD maturity date");
      const assertion = expect(failedCall).rejects.toMatchObject({
        name: "LlmUnavailableError",
      });
      await vi.runAllTimersAsync();
      await assertion;
    }
    let diagnostics: {
      primary_failure?: { http_status: number | null; message: string };
      circuit_breaker_open: boolean;
    } | undefined;
    const nextResult = await resolveTimers(extractIntent("FD maturity date", [], null, {
      onDiagnostics: (value) => { diagnostics = value; },
    }));

    expect(nextResult.provider_used).toBe("groq");
    expect(diagnostics?.circuit_breaker_open).toBe(true);
    expect(diagnostics?.primary_failure?.http_status).toBe(503);
    expect(fetchMock.mock.calls.filter(([url]) =>
      String(url).includes("generativelanguage.googleapis.com"),
    )).toHaveLength(12);
  });

  it("streams Groq JSON mode through the same sentence splitter", async () => {
    const { streamVerbalResponse } = await loadAdapter();
    const streamData = [
      `data: ${JSON.stringify({
        choices: [{
          delta: { content: JSON.stringify({ spoken_response: "Groq answer." }) },
        }],
      })}\n\n`,
      `data: ${JSON.stringify({
        choices: [],
        usage: { prompt_tokens: 9, completion_tokens: 3 },
      })}\n\n`,
      "data: [DONE]\n\n",
    ].join("");
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(streamData, { headers: { "Content-Type": "text/event-stream" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const sentences: string[] = [];

    await expect(streamVerbalResponse(
      { kind: "KB_ANSWER", content: "Grounded fact", sources: ["kb"] },
      "en",
      (sentence) => { sentences.push(sentence); },
      new AbortController().signal,
      "groq",
    )).resolves.toMatchObject({
      input_tokens: 9,
      output_tokens: 3,
      provider_used: "groq",
    });

    expect(sentences).toEqual(["Groq answer."]);
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://api.groq.com/openai/v1/chat/completions",
    );
    const request = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(request.response_format).toEqual({ type: "json_object" });
    expect(request.messages[0].content).toContain("spoken_response");
  });

  it("propagates caller aborts to the active provider request", async () => {
    const { extractIntent } = await loadAdapter();
    let providerSignal: AbortSignal | undefined;
    const fetchMock = vi.fn((_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        providerSignal = init.signal as AbortSignal;
        providerSignal.addEventListener("abort", () => reject(new Error("aborted")));
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();
    const pending = extractIntent("a safe query", [], null, {
      signal: controller.signal,
    });
    await Promise.resolve();
    controller.abort();

    await expect(pending).rejects.toBeDefined();
    expect(providerSignal?.aborted).toBe(true);
  });
});
