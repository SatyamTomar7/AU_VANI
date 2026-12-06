import { postgres } from "../db/postgres";
import { redis } from "../db/redis";
import {
  queryKnowledgeBase,
  type KnowledgeBaseIntent,
} from "../knowledge/hybridRetriever";

const examples: { query: string; intent: KnowledgeBaseIntent }[] = [
  { query: "FD interest rate for 1 year", intent: "RATE_QUERY" },
  {
    query: "low balance savings account recommend karo",
    intent: "PRODUCT_RECOMMENDATION",
  },
  { query: "personal loan processing fee", intent: "RATE_QUERY" },
  { query: "what is the capital of France", intent: "KB_QUERY" },
];

export async function tryRetriever(): Promise<void> {
  for (const { query, intent } of examples) {
    const result = await queryKnowledgeBase(query, intent);
    const sourceDocs = result.grounded
      ? [
          ...result.context_snippets.map(({ source_doc }) => source_doc),
          ...result.rate_rows.map(({ source_doc }) => source_doc),
        ]
      : [];
    console.log(
      JSON.stringify({
        intent,
        abstained: result.abstain,
        max_similarity_score: result.max_similarity_score,
        source_docs: sourceDocs,
      }),
    );
  }
}

if (require.main === module) {
  void tryRetriever()
    .catch((error: unknown) => {
      console.error(
        "Retriever demo failed:",
        error instanceof Error ? error.message : "UnknownError",
      );
      process.exitCode = 1;
    })
    .finally(async () => {
      await Promise.all([postgres.end(), redis.quit()]);
    });
}
