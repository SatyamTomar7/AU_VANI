import { redis } from "../db/redis";
import { INTEGRATION_MODE, type BankWriteResult } from "./types";

const IDEMPOTENCY_TTL_SECONDS = 86400;
const POLL_INTERVAL_MS = 50;
const POLL_TIMEOUT_MS = 2000;

export class InvalidRequestIdError extends Error {
  readonly httpStatus = 400;

  constructor() {
    super("INVALID_REQUEST_ID");
    this.name = "InvalidRequestIdError";
  }
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}

function isBankWriteResult(value: unknown): value is BankWriteResult {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const result = value as Record<string, unknown>;
  return (
    (result.status === "SUCCESS" || result.status === "FAILED") &&
    typeof result.reference_id === "string" &&
    result.integration_mode === INTEGRATION_MODE &&
    typeof result.http_status === "number"
  );
}

function inProgressResult(): BankWriteResult {
  return {
    status: "FAILED",
    reference_id: "IN_PROGRESS",
    integration_mode: INTEGRATION_MODE,
    http_status: 409,
    error: "IN_PROGRESS",
  };
}

function parseResult(value: string | null): BankWriteResult | undefined {
  if (!value || value === "PENDING") {
    return undefined;
  }

  try {
    const parsed: unknown = JSON.parse(value);
    return isBankWriteResult(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export async function runIdempotent(
  cifId: string,
  action: string,
  requestId: string,
  fn: () => Promise<BankWriteResult>,
): Promise<BankWriteResult> {
  if (!isUuid(requestId)) {
    throw new InvalidRequestIdError();
  }

  const key = `idemp:${cifId}:${action}:${requestId}`;
  const acquired = await redis.set(
    key,
    "PENDING",
    "EX",
    IDEMPOTENCY_TTL_SECONDS,
    "NX",
  );

  if (acquired === "OK") {
    let result: BankWriteResult;
    try {
      result = await fn();
    } catch (error) {
      await redis.del(key);
      throw error;
    }
    await redis.set(key, JSON.stringify(result), "EX", IDEMPOTENCY_TTL_SECONDS);
    return result;
  }

  const cachedResult = parseResult(await redis.get(key));
  if (cachedResult) {
    return cachedResult;
  }

  const deadline = Date.now() + POLL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await new Promise((resolve) =>
      setTimeout(resolve, Math.min(POLL_INTERVAL_MS, deadline - Date.now())),
    );
    const result = parseResult(await redis.get(key));
    if (result) {
      return result;
    }
  }

  return inProgressResult();
}
