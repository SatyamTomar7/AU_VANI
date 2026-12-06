import { z } from "zod";
import { env } from "../config/env";

const EMBEDDING_DIMENSIONS = 1536;
const EMBEDDING_BATCH_SIZE = 16;
const BATCH_PAUSE_MS = 500;
const MAX_RETRIES = 5;
const INITIAL_BACKOFF_MS = 500;

const vectorSchema = z.array(z.number().finite()).length(EMBEDDING_DIMENSIONS);

const openAiResponseSchema = z.object({
  data: z.array(
    z.object({
      index: z.number().int().nonnegative(),
      embedding: vectorSchema,
    }),
  ),
});

const geminiResponseSchema = z.object({
  embeddings: z.array(
    z.object({
      values: vectorSchema,
    }),
  ),
});

class EmbeddingRequestError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly retryAfterMs?: number,
    readonly providerCode?: string,
  ) {
    super(message);
    this.name = "EmbeddingRequestError";
  }
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function exponentialBackoffWithJitter(attempt: number): number {
  const maximum = INITIAL_BACKOFF_MS * 2 ** attempt;
  return Math.floor(Math.random() * maximum);
}

async function retryWithBackoff<T>(
  operation: () => Promise<T>,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (
        attempt === MAX_RETRIES ||
        (error instanceof EmbeddingRequestError && !error.retryable)
      ) {
        throw error;
      }
      const waitMs =
        error instanceof EmbeddingRequestError && error.retryAfterMs !== undefined
          ? error.retryAfterMs
          : exponentialBackoffWithJitter(attempt);
      await delay(waitMs);
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("EMBEDDING_REQUEST_FAILED");
}

function providerErrorDetails(body: unknown): {
  message: string | undefined;
  code: string | undefined;
  insufficientQuota: boolean;
} {
  if (
    typeof body !== "object" ||
    body === null ||
    !("error" in body) ||
    typeof body.error !== "object" ||
    body.error === null
  ) {
    return {
      message: undefined,
      code: undefined,
      insufficientQuota: false,
    };
  }

  const error = body.error as Record<string, unknown>;
  const message =
    typeof error.message === "string" ? error.message : undefined;
  const codeValue = error.code ?? error.status ?? error.type;
  const code =
    typeof codeValue === "string" || typeof codeValue === "number"
      ? String(codeValue)
      : undefined;
  const insufficientQuota = [error.code, error.status, error.type].some(
    (value) =>
      typeof value === "string" &&
      value.toLowerCase() === "insufficient_quota",
  );
  return { message, code, insufficientQuota };
}

function retryAfterMilliseconds(value: string | null): number | undefined {
  if (!value) {
    return undefined;
  }
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return seconds * 1000;
  }
  const retryAt = Date.parse(value);
  return Number.isNaN(retryAt)
    ? undefined
    : Math.max(0, retryAt - Date.now());
}

function redactApiKey(value: string | undefined, apiKey: string): string | undefined {
  return value?.replaceAll(apiKey, "[REDACTED]");
}

async function readJsonResponse(
  response: Response,
  apiKey: string,
): Promise<unknown> {
  if (!response.ok) {
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      body = undefined;
    }
    const details = providerErrorDetails(body);
    const message = redactApiKey(
      details.message ?? "No provider error message supplied",
      apiKey,
    );
    const code = redactApiKey(details.code, apiKey);
    if (details.insufficientQuota) {
      throw new EmbeddingRequestError(
        "Provider quota exhausted: add billing credits or switch provider",
        false,
        undefined,
        code,
      );
    }
    const retryable = response.status === 429 || response.status >= 500;
    throw new EmbeddingRequestError(
      `Embedding provider returned HTTP ${response.status}${
        code ? ` (code: ${code})` : ""
      }: ${message}`,
      retryable,
      response.status === 429
        ? retryAfterMilliseconds(response.headers.get("Retry-After"))
        : undefined,
      code,
    );
  }
  try {
    return await response.json();
  } catch {
    throw new EmbeddingRequestError(
      "Embedding provider returned invalid JSON",
      false,
    );
  }
}

async function generateOpenAiBatch(texts: string[]): Promise<number[][]> {
  const apiKey = env.OPENAI_API_KEY.trim();
  if (!apiKey) {
    throw new Error("OPENAI_API_KEY is required for OpenAI embeddings");
  }

  const responseBody = await retryWithBackoff(async () => {
    const response = await fetch("https://api.openai.com/v1/embeddings", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "text-embedding-3-small",
        input: texts,
        dimensions: EMBEDDING_DIMENSIONS,
      }),
      signal: AbortSignal.timeout(30_000),
    });
    return readJsonResponse(response, apiKey);
  });

  const parsed = openAiResponseSchema.safeParse(responseBody);
  if (!parsed.success || parsed.data.data.length !== texts.length) {
    throw new EmbeddingRequestError(
      "OpenAI returned an invalid embedding response",
      false,
    );
  }

  const ordered = new Array<number[] | undefined>(texts.length);
  for (const item of parsed.data.data) {
    if (item.index >= texts.length || ordered[item.index] !== undefined) {
      throw new EmbeddingRequestError(
        "OpenAI returned invalid embedding indexes",
        false,
      );
    }
    ordered[item.index] = item.embedding;
  }
  if (ordered.some((embedding) => embedding === undefined)) {
    throw new EmbeddingRequestError(
      "OpenAI omitted an embedding result",
      false,
    );
  }
  return ordered.map((embedding) => {
    if (!embedding) {
      throw new EmbeddingRequestError(
        "OpenAI omitted an embedding result",
        false,
      );
    }
    return embedding;
  });
}

async function generateGeminiBatch(texts: string[]): Promise<number[][]> {
  const apiKey = env.GEMINI_API_KEY.trim();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is required for Gemini embeddings");
  }

  const url = new URL(
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents",
  );
  url.searchParams.set("key", apiKey);

  const responseBody = await retryWithBackoff(async () => {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        requests: texts.map((text) => ({
          model: "models/gemini-embedding-001",
          content: { parts: [{ text }] },
          outputDimensionality: EMBEDDING_DIMENSIONS,
        })),
      }),
      signal: AbortSignal.timeout(30_000),
    });
    return readJsonResponse(response, apiKey);
  });

  const parsed = geminiResponseSchema.safeParse(responseBody);
  if (!parsed.success || parsed.data.embeddings.length !== texts.length) {
    throw new EmbeddingRequestError(
      "Gemini returned an invalid embedding response",
      false,
    );
  }
  return parsed.data.embeddings.map(({ values }) => values);
}

async function generateBatch(texts: string[]): Promise<number[][]> {
  return env.LLM_PROVIDER === "openai"
    ? generateOpenAiBatch(texts)
    : generateGeminiBatch(texts);
}

export async function generateEmbedding(text: string): Promise<number[]> {
  const embeddings = await generateEmbeddings([text]);
  return embeddings[0];
}

export async function generateEmbeddings(
  texts: string[],
): Promise<number[][]> {
  if (
    !Array.isArray(texts) ||
    texts.some(
      (text) => typeof text !== "string" || text.trim().length === 0,
    )
  ) {
    throw new Error("Embedding inputs must be non-empty strings");
  }
  if (texts.length === 0) {
    return [];
  }

  const embeddings: number[][] = [];
  for (let start = 0; start < texts.length; start += EMBEDDING_BATCH_SIZE) {
    const batch = texts.slice(start, start + EMBEDDING_BATCH_SIZE);
    embeddings.push(...(await generateBatch(batch)));
    const completed = start + batch.length;
    console.log(`embedded ${completed}/${texts.length}`);
    if (completed < texts.length) {
      await delay(BATCH_PAUSE_MS);
    }
  }
  return embeddings;
}
