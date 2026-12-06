import { beforeEach, describe, expect, it, vi } from "vitest";

const { values, redisMock } = vi.hoisted(() => {
  const cache = new Map<string, string>();
  return {
    values: cache,
    redisMock: {
      set: vi.fn(
        async (
          key: string,
          value: string,
          ...options: (string | number)[]
        ) => {
          if (options.includes("NX") && cache.has(key)) {
            return null;
          }
          cache.set(key, value);
          return "OK";
        },
      ),
      get: vi.fn(async (key: string) => cache.get(key) ?? null),
      del: vi.fn(async (key: string) => Number(cache.delete(key))),
    },
  };
});

vi.mock("../src/db/redis", () => ({ redis: redisMock }));

import {
  InvalidRequestIdError,
  runIdempotent,
} from "../src/mockBank/idempotency";
import { INTEGRATION_MODE, type BankWriteResult } from "../src/mockBank/types";

const requestId = "9ac38892-f5ee-40c1-b88f-5465bcf66f63";
const cifId = "DEMO-IDEMPOTENCY-0001";

function successfulWrite(): BankWriteResult {
  return {
    status: "SUCCESS",
    reference_id: "BLK-TEST",
    integration_mode: INTEGRATION_MODE,
    http_status: 200,
  };
}

describe("runIdempotent", () => {
  beforeEach(() => {
    values.clear();
    vi.clearAllMocks();
  });

  it("runs a write only once for the same request ID and action", async () => {
    const dbWrite = vi.fn(async () => successfulWrite());

    await runIdempotent(cifId, "blockCard", requestId, dbWrite);
    const repeated = await runIdempotent(cifId, "blockCard", requestId, dbWrite);

    expect(dbWrite).toHaveBeenCalledTimes(1);
    expect(repeated.status).toBe("SUCCESS");
  });

  it("runs again for the same request ID with a different action", async () => {
    const dbWrite = vi.fn(async () => successfulWrite());

    await runIdempotent(cifId, "blockCard", requestId, dbWrite);
    await runIdempotent(cifId, "updateCardChannel", requestId, dbWrite);

    expect(dbWrite).toHaveBeenCalledTimes(2);
  });

  it("rejects request IDs that are not UUIDs", async () => {
    await expect(
      runIdempotent(cifId, "blockCard", "not-a-uuid", async () =>
        successfulWrite(),
      ),
    ).rejects.toBeInstanceOf(InvalidRequestIdError);
  });
});
