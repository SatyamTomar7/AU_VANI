import { env } from "../config/env";
import {
  extractIntent,
  LlmUnavailableError,
  type LlmCallDiagnostics,
  type LlmCallOptions,
} from "../llm/llmAdapter";

const SAMPLE_UTTERANCES = [
  "Mera balance batao nahi nahi, FD ka maturity date batao",
  "block my debit card",
] as const;

async function runAndPrint(
  query: string,
  options: LlmCallOptions = {},
): Promise<boolean> {
  let diagnostics: LlmCallDiagnostics = { circuit_breaker_open: false };
  try {
    const result = await extractIntent(query, [], null, {
      ...options,
      onDiagnostics: (current) => {
        diagnostics = current;
        options.onDiagnostics?.(current);
      },
    });
    const { provider_used, ...parsedJson } = result;
    console.log(JSON.stringify({
      query,
      parsed_json: parsedJson,
      provider_used,
      ...diagnostics,
    }, null, 2));
    return true;
  } catch (error) {
    if (error instanceof LlmUnavailableError) {
      const primaryFailure =
        error.diagnostics.primary_failure ?? diagnostics.primary_failure;
      diagnostics = {
        ...(primaryFailure ? { primary_failure: primaryFailure } : {}),
        circuit_breaker_open: error.diagnostics.circuit_breaker_open,
      };
    }
    console.log(JSON.stringify({
      query,
      parsed_json: null,
      provider_used: null,
      ...diagnostics,
      error: error instanceof LlmUnavailableError
        ? "LLM providers unavailable"
        : "Query failed before a structured response was returned",
    }, null, 2));
    return false;
  }
}

export async function tryLlm(): Promise<void> {
  let allSucceeded = true;
  for (const utterance of SAMPLE_UTTERANCES) {
    allSucceeded = await runAndPrint(utterance) && allSucceeded;
  }
  if (env.LLM_FALLBACK_PROVIDER !== "none") {
    allSucceeded = await runAndPrint("what is a callable FD", {
      provider: env.LLM_FALLBACK_PROVIDER,
    }) && allSucceeded;
  }
  if (!allSucceeded) process.exitCode = 1;
}

if (require.main === module) {
  void tryLlm().catch(() => {
    console.error("LLM test run failed");
    process.exitCode = 1;
  });
}
