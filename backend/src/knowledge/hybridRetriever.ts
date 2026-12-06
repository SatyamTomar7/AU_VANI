import { createHash } from "node:crypto";
import { z } from "zod";
import { env } from "../config/env";
import { postgres } from "../db/postgres";
import { generateEmbedding } from "./embeddings";

// Tune against the Phase 8d benchmark; similarity scores vary by embedding provider.
export const ABSTENTION_THRESHOLD = env.ABSTENTION_THRESHOLD ?? 0.72;

export type KnowledgeBaseIntent =
  | "KB_QUERY"
  | "RATE_QUERY"
  | "PRODUCT_RECOMMENDATION";

export interface KnowledgeChunkResult {
  source_doc: string;
  section: string;
  content: string;
  similarity_score: number;
}

export interface RateRowResult {
  effective_date: string;
  category: string;
  product_name: string;
  tenure_or_slab: string | null;
  rate_percent: string | null;
  senior_citizen_rate: string | null;
  charges_or_notes: string | null;
  source_doc: string;
}

export interface GroundedKnowledgeBaseResult {
  grounded: true;
  abstain: false;
  max_similarity_score: number | null;
  requires_disclaimer: boolean;
  sources: string[];
  context_snippets: KnowledgeChunkResult[];
  rate_rows: RateRowResult[];
}

export interface AbstainedKnowledgeBaseResult {
  grounded: false;
  abstain: true;
  max_similarity_score: number | null;
  escalate_suggestion: true;
  sources: [];
  context_snippets: [];
  requires_disclaimer?: true;
}

export type KnowledgeBaseResult =
  | GroundedKnowledgeBaseResult
  | AbstainedKnowledgeBaseResult;

interface RateQueryRow extends RateRowResult {}

interface RankedChunkRow extends KnowledgeChunkResult {
  rrf_score: number;
  max_similarity_score: number;
}

const embeddingSchema = z.array(z.number().finite()).length(1536);
const ratesCache = new Map<string, Promise<RateQueryRow[]>>();
const CACHE_TTL_SECONDS = 60 * 60;
const RETRIEVAL_TIMEOUT_MS = 1500;
const RRF_K = 60;
const CANDIDATE_LIMIT = 20;

const rateKeywordPattern =
  /\b(?:rate|rates|interest|charge|charges|fee|fees|fd|slab|byaj|dar|shulk)\b/iu;
const ignoredRateTerms = new Set([
  "a",
  "an",
  "and",
  "are",
  "byaj",
  "charge",
  "charges",
  "dar",
  "fee",
  "fees",
  "for",
  "interest",
  "is",
  "rate",
  "rates",
  "shulk",
  "the",
  "what",
]);

function normalizeQuery(query: string): string {
  return query.normalize("NFKC").trim().toLocaleLowerCase().replace(/\s+/gu, " ");
}

function usesStructuredRates(query: string, intent: KnowledgeBaseIntent): boolean {
  return intent === "RATE_QUERY" || rateKeywordPattern.test(query);
}

function rateSearchPatterns(query: string): string[] {
  const normalized = normalizeQuery(query);
  const patterns = new Set<string>();
  const tokens = normalized.match(/[\p{L}\p{N}]+/gu) ?? [];
  const yearMatch = /\b(\d+)\s*(?:year|years|yr|yrs)\b/iu.exec(normalized);

  if (/\bfd\b|fixed deposit/iu.test(normalized)) {
    patterns.add("%fixed deposit%");
  }
  if (/\bsavings?\b/iu.test(normalized)) {
    patterns.add("%savings%");
  }
  if (/\bpersonal loan\b/iu.test(normalized)) {
    patterns.add("%personal loan%");
  }
  if (/\bhome loan\b/iu.test(normalized)) {
    patterns.add("%home loan%");
  }
  if (/\bprocessing\b/iu.test(normalized)) {
    patterns.add("%processing%");
  }

  if (yearMatch) {
    const months = Number(yearMatch[1]) * 12;
    if (Number.isSafeInteger(months) && months > 0) {
      patterns.add(`%${months} months%`);
      patterns.add(`%${months} month%`);
    }
  }

  for (const token of tokens) {
    if (
      token.length > 1 &&
      !ignoredRateTerms.has(token) &&
      token !== "fd" &&
      !(yearMatch && /^(?:year|years|yr|yrs)$/u.test(token)) &&
      !/^\d+$/u.test(token)
    ) {
      patterns.add(`%${token}%`);
    }
  }

  return [...patterns];
}

async function lookupRates(query: string): Promise<RateQueryRow[]> {
  const normalized = normalizeQuery(query);
  const cached = ratesCache.get(normalized);
  if (cached) {
    return cached;
  }

  const patterns = rateSearchPatterns(query);
  const lookup = postgres
    .query<RateQueryRow>(
      `SELECT effective_date::text AS effective_date, category, product_name,
              tenure_or_slab, rate_percent::text AS rate_percent,
              senior_citizen_rate::text AS senior_citizen_rate,
              charges_or_notes, source_doc
       FROM rates_table
       WHERE effective_date = $1::date
         AND (
           cardinality($2::text[]) = 0
           OR (
             SELECT COUNT(*)
             FROM unnest($2::text[]) AS pattern
             WHERE concat_ws(' ', category, product_name, tenure_or_slab, charges_or_notes)
                   ILIKE pattern
           ) = cardinality($2::text[])
         )
       ORDER BY category, product_name, tenure_or_slab`,
      ["2026-04-23", patterns],
    )
    .then(({ rows }) => rows);

  ratesCache.set(normalized, lookup);
  try {
    return await lookup;
  } catch (error) {
    ratesCache.delete(normalized);
    throw error;
  }
}

export function clearRatesCache(): void {
  ratesCache.clear();
}

export async function getMaxVectorSimilarity(query: string): Promise<number> {
  const normalizedQuery = normalizeQuery(query);
  if (!normalizedQuery) {
    throw new Error("Knowledge-base query must not be empty");
  }
  const embedding = await cachedQueryEmbedding(normalizedQuery);
  const vector = `[${embedding.join(",")}]`;
  const result = await postgres.query<{ max_similarity_score: number }>(
    `SELECT (1 - (embedding <=> $1::vector))::float8 AS max_similarity_score
     FROM kb_chunks
     WHERE embedding IS NOT NULL
     ORDER BY embedding <=> $1::vector
     LIMIT 1`,
    [vector],
  );
  return result.rows[0]?.max_similarity_score ?? 0;
}

async function cachedQueryEmbedding(normalizedQuery: string): Promise<number[]> {
  const { redis } = await import("../db/redis");
  const hash = createHash("sha256").update(normalizedQuery).digest("hex");
  const cacheKey = `kb:embedding:${hash}`;
  const cached = await redis.get(cacheKey);
  if (cached !== null) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(cached);
    } catch {
      await redis.del(cacheKey);
      parsed = undefined;
    }
    const result = embeddingSchema.safeParse(parsed);
    if (result.success) {
      return result.data;
    }
    await redis.del(cacheKey);
  }

  const embedding = await generateEmbedding(normalizedQuery);
  await redis.set(cacheKey, JSON.stringify(embedding), "EX", CACHE_TTL_SECONDS);
  return embedding;
}

async function searchKnowledge(
  normalizedQuery: string,
): Promise<{ chunks: KnowledgeChunkResult[]; maxSimilarityScore: number }> {
  const embedding = await cachedQueryEmbedding(normalizedQuery);
  const vector = `[${embedding.join(",")}]`;
  const result = await postgres.query<RankedChunkRow>(
    `WITH vector_ranked AS (
       SELECT id,
              ROW_NUMBER() OVER (ORDER BY embedding <=> $1::vector) AS rank
       FROM kb_chunks
       WHERE embedding IS NOT NULL
       ORDER BY embedding <=> $1::vector
       LIMIT $3
     ),
     text_ranked AS (
       SELECT id,
              ROW_NUMBER() OVER (
                ORDER BY ts_rank_cd(tsv, plainto_tsquery('english', $2)) DESC
              ) AS rank
       FROM kb_chunks
       WHERE embedding IS NOT NULL
         AND tsv @@ plainto_tsquery('english', $2)
       ORDER BY ts_rank_cd(tsv, plainto_tsquery('english', $2)) DESC
       LIMIT $3
     ),
     candidate_ids AS (
       SELECT id FROM vector_ranked
       UNION
       SELECT id FROM text_ranked
     )
     SELECT chunk.source_doc, chunk.section, chunk.content,
            (1 - (chunk.embedding <=> $1::vector))::float8 AS similarity_score,
            (
              COALESCE(1.0 / ($4 + vector_ranked.rank), 0) +
              COALESCE(1.0 / ($4 + text_ranked.rank), 0)
            )::float8 AS rrf_score,
            MAX(1 - (chunk.embedding <=> $1::vector)) OVER ()::float8
              AS max_similarity_score
     FROM candidate_ids
     JOIN kb_chunks AS chunk ON chunk.id = candidate_ids.id
     LEFT JOIN vector_ranked ON vector_ranked.id = chunk.id
     LEFT JOIN text_ranked ON text_ranked.id = chunk.id
     ORDER BY rrf_score DESC, similarity_score DESC
     LIMIT 4`,
    [vector, normalizedQuery, CANDIDATE_LIMIT, RRF_K],
  );
  return {
    chunks: result.rows.map(
      ({ source_doc, section, content, similarity_score }) => ({
        source_doc,
        section,
        content,
        similarity_score,
      }),
    ),
    maxSimilarityScore: result.rows[0]?.max_similarity_score ?? 0,
  };
}

function abstentionResult(
  intent: KnowledgeBaseIntent,
  maxSimilarityScore: number | null,
): AbstainedKnowledgeBaseResult {
  return {
    grounded: false,
    abstain: true,
    max_similarity_score: maxSimilarityScore,
    escalate_suggestion: true,
    sources: [],
    context_snippets: [],
    ...(intent === "PRODUCT_RECOMMENDATION"
      ? { requires_disclaimer: true as const }
      : {}),
  };
}

function groundedResult(
  intent: KnowledgeBaseIntent,
  rateRows: RateQueryRow[],
  contextSnippets: KnowledgeChunkResult[],
  maxSimilarityScore: number | null,
): GroundedKnowledgeBaseResult {
  const sources = [
    ...new Set([
      ...rateRows.map(({ source_doc }) => source_doc),
      ...contextSnippets.map(({ source_doc }) => source_doc),
    ]),
  ];
  return {
    grounded: true,
    abstain: false,
    max_similarity_score: maxSimilarityScore,
    requires_disclaimer: intent === "PRODUCT_RECOMMENDATION",
    sources,
    context_snippets: contextSnippets,
    rate_rows: rateRows,
  };
}

export async function queryKnowledgeBase(
  query: string,
  intent: KnowledgeBaseIntent,
): Promise<KnowledgeBaseResult> {
  const normalizedQuery = normalizeQuery(query);
  if (!normalizedQuery) {
    throw new Error("Knowledge-base query must not be empty");
  }

  const structuredPromise = usesStructuredRates(query, intent)
    ? lookupRates(query)
    : Promise.resolve<RateQueryRow[]>([]);
  let vectorResultOnTimeout:
    | Awaited<ReturnType<typeof searchKnowledge>>
    | undefined;
  const vectorPromise = searchKnowledge(normalizedQuery).then((result) => {
    vectorResultOnTimeout = result;
    return result;
  });
  const combinedPromise = Promise.all([structuredPromise, vectorPromise]);
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const timedOut = await Promise.race([
    combinedPromise.then((value) => ({ timedOut: false as const, value })),
    new Promise<{ timedOut: true }>((resolve) => {
      timeout = setTimeout(
        () => resolve({ timedOut: true }),
        RETRIEVAL_TIMEOUT_MS,
      );
    }),
  ]);
  if (timeout) {
    clearTimeout(timeout);
  }

  if (timedOut.timedOut) {
    const rateRows = await structuredPromise;
    return rateRows.length > 0
      ? groundedResult(
          intent,
          rateRows,
          [],
          vectorResultOnTimeout?.maxSimilarityScore ?? null,
        )
      : abstentionResult(
          intent,
          vectorResultOnTimeout?.maxSimilarityScore ?? null,
        );
  }

  const [rateRows, vectorResult] = timedOut.value;
  const { chunks: contextSnippets, maxSimilarityScore } = vectorResult;
  if (
    rateRows.length === 0 &&
    maxSimilarityScore < ABSTENTION_THRESHOLD
  ) {
    return abstentionResult(intent, maxSimilarityScore);
  }

  return groundedResult(
    intent,
    rateRows,
    contextSnippets,
    maxSimilarityScore,
  );
}
