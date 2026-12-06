export class ProviderTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Voice provider timed out after ${timeoutMs} ms`);
    this.name = "ProviderTimeoutError";
  }
}

export interface ProviderAttempt<T, Name extends string> {
  name: Name;
  run(signal: AbortSignal): Promise<T>;
}

export interface ProviderFallbackResult<T, Name extends string> {
  value: T;
  providerUsed: Name;
  fallbackUsed: boolean;
}

function abortError(signal: AbortSignal): unknown {
  return signal.reason ?? Object.assign(new Error("Voice provider request aborted"), {
    name: "AbortError",
  });
}

function runWithTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  parentSignal?: AbortSignal,
): Promise<T> {
  if (parentSignal?.aborted) {
    return Promise.reject(abortError(parentSignal));
  }

  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let removeAbortListener = () => {};
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => {
      const error = new ProviderTimeoutError(timeoutMs);
      controller.abort(error);
      reject(error);
    }, timeoutMs);
  });
  const abortPromise = new Promise<never>((_, reject) => {
    if (!parentSignal) {
      return;
    }
    const handleAbort = () => {
      const error = abortError(parentSignal);
      controller.abort(error);
      reject(error);
    };
    parentSignal.addEventListener("abort", handleAbort, { once: true });
    removeAbortListener = () =>
      parentSignal.removeEventListener("abort", handleAbort);
    if (parentSignal.aborted) {
      handleAbort();
    }
  });

  return Promise.race([
    Promise.resolve().then(() => run(controller.signal)),
    timeoutPromise,
    abortPromise,
  ]).finally(() => {
    if (timeout) {
      clearTimeout(timeout);
    }
    removeAbortListener();
  });
}

export async function runWithProviderFallback<T, Name extends string>(
  primary: ProviderAttempt<T, Name>,
  fallback: ProviderAttempt<T, Name>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<ProviderFallbackResult<T, Name>> {
  try {
    return {
      value: await runWithTimeout(primary.run, timeoutMs, signal),
      providerUsed: primary.name,
      fallbackUsed: false,
    };
  } catch (error) {
    if (signal?.aborted) {
      throw abortError(signal);
    }
    return {
      value: await runWithTimeout(fallback.run, timeoutMs, signal),
      providerUsed: fallback.name,
      fallbackUsed: true,
    };
  }
}
