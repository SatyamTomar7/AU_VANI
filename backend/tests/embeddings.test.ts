import { afterEach, describe, expect, it, vi } from "vitest";

const { providerConfig } = vi.hoisted(() => ({
  providerConfig: {
    LLM_PROVIDER: "openai" as "openai" | "gemini",
    OPENAI_API_KEY: "test-openai-key",
    GEMINI_API_KEY: "test-gemini-key",
  },
}));

vi.mock("../src/config/env", () => ({ env: providerConfig }));

import {
  generateEmbedding,
  generateEmbeddings,
} from "../src/knowledge/embeddings";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  providerConfig.LLM_PROVIDER = "openai";
});

describe("generateEmbeddings", () => {
  it("batches 16 texts, pauses between batches, and reports progress", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as {
        input: string[];
      };
      return new Response(
        JSON.stringify({
          data: request.input
            .map((text, index) => ({
              index,
              embedding: new Array(1536).fill(
                Number(text.replace("item-", "")),
              ),
            }))
            .reverse(),
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    const progress = vi.spyOn(console, "log").mockImplementation(() => {});
    const texts = Array.from({ length: 17 }, (_, index) => `item-${index}`);

    const pending = generateEmbeddings(texts);
    for (let index = 0; index < 10; index += 1) {
      await Promise.resolve();
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(499);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    const embeddings = await pending;

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(embeddings).toHaveLength(17);
    expect(embeddings[0]).toHaveLength(1536);
    expect(embeddings[0][0]).toBe(0);
    expect(embeddings[16][0]).toBe(16);
    expect(progress.mock.calls).toEqual([
      ["embedded 16/17"],
      ["embedded 17/17"],
    ]);
  });

  it("includes provider error details without exposing the API key", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          error: {
            message: "Invalid key: test-openai-key",
            code: "invalid_api_key",
          },
        }),
        { status: 401 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const pending = generateEmbedding("synthetic knowledge");

    await expect(pending).rejects.toThrow(
      "Embedding provider returned HTTP 401 (code: invalid_api_key): Invalid key: [REDACTED]",
    );
    await expect(pending).rejects.not.toThrow(
      "test-openai-key",
    );
  });

  it("stops without retrying when the provider reports insufficient quota", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          error: {
            message: "Billing quota exhausted",
            code: "insufficient_quota",
          },
        }),
        { status: 429, headers: { "Retry-After": "30" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      generateEmbedding("synthetic knowledge"),
    ).rejects.toThrow(
      "Provider quota exhausted: add billing credits or switch provider",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("honors Retry-After on HTTP 429", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { message: "Busy", code: "rate_limited" },
          }),
          { status: 429, headers: { "Retry-After": "2" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [{ index: 0, embedding: new Array(1536).fill(0.5) }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const pending = generateEmbedding("synthetic knowledge");
    for (let index = 0; index < 10; index += 1) {
      await Promise.resolve();
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);

    await expect(pending).resolves.toHaveLength(1536);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("requests 1536 dimensions from Gemini", async () => {
    providerConfig.LLM_PROVIDER = "gemini";
    const fetchMock = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as {
        requests: { outputDimensionality: number }[];
      };
      expect(request.requests[0].outputDimensionality).toBe(1536);
      return new Response(
        JSON.stringify({
          embeddings: [{ values: new Array(1536).fill(0.25) }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const embedding = await generateEmbedding("synthetic knowledge");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(embedding).toHaveLength(1536);
    expect(embedding[0]).toBe(0.25);
  });
});
