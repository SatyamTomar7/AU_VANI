import { postgres } from "../db/postgres";
import { redis } from "../db/redis";
import { getMaxVectorSimilarity } from "../knowledge/hybridRetriever";

const inScopeQueries = [
  "low balance savings account recommend karo",
  "which savings account has zero balance requirement",
  "FD ke liye senior citizen kya benefits hain",
  "how does the 3-in-1 account work",
  "what is the minimum balance for Royale account",
  "mutual fund investment options",
  "health insurance kya cover karta hai",
  "what is a callable FD",
];

const outOfScopeQueries = [
  "what is the capital of France",
  "who won the cricket world cup",
  "how do I bake a cake",
  "best smartphone to buy",
  "weather in Mumbai today",
  "explain quantum computing",
];

interface CalibrationScore {
  scope: "IN_SCOPE" | "OUT_OF_SCOPE";
  query: string;
  max_similarity_score: number;
}

export async function calibrateThreshold(): Promise<void> {
  const scores: CalibrationScore[] = [];
  for (const query of inScopeQueries) {
    scores.push({
      scope: "IN_SCOPE",
      query,
      max_similarity_score: await getMaxVectorSimilarity(query),
    });
  }
  for (const query of outOfScopeQueries) {
    scores.push({
      scope: "OUT_OF_SCOPE",
      query,
      max_similarity_score: await getMaxVectorSimilarity(query),
    });
  }

  scores.sort(
    (left, right) =>
      left.max_similarity_score - right.max_similarity_score ||
      left.scope.localeCompare(right.scope) ||
      left.query.localeCompare(right.query),
  );
  console.log("Cosine similarity scores (ascending):");
  for (const score of scores) {
    console.log(JSON.stringify(score));
  }

  const highestOutOfScope = Math.max(
    ...scores
      .filter(({ scope }) => scope === "OUT_OF_SCOPE")
      .map(({ max_similarity_score }) => max_similarity_score),
  );
  const lowestInScope = Math.min(
    ...scores
      .filter(({ scope }) => scope === "IN_SCOPE")
      .map(({ max_similarity_score }) => max_similarity_score),
  );
  console.log(
    JSON.stringify({
      highest_out_of_scope_score: highestOutOfScope,
      lowest_in_scope_score: lowestInScope,
      suggested_threshold: (highestOutOfScope + lowestInScope) / 2,
    }),
  );
}

if (require.main === module) {
  void calibrateThreshold()
    .catch((error: unknown) => {
      console.error(
        "Threshold calibration failed:",
        error instanceof Error ? error.message : "UnknownError",
      );
      process.exitCode = 1;
    })
    .finally(async () => {
      await Promise.all([postgres.end(), redis.quit()]);
    });
}
