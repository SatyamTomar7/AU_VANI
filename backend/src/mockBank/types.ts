export const INTEGRATION_MODE = "SIMULATED_BANK_INTEGRATION" as const;

export type BankWriteResult = {
  status: "SUCCESS" | "FAILED";
  reference_id: string;
  integration_mode: typeof INTEGRATION_MODE;
  http_status: number;
  data?: Record<string, unknown>;
  error?: string;
};

export type BankReadResult<T> =
  | {
      integration_mode: typeof INTEGRATION_MODE;
      data: T;
      error?: never;
      needs_clarification?: never;
    }
  | {
      integration_mode: typeof INTEGRATION_MODE;
      error: string;
      data?: never;
      needs_clarification?: never;
    }
  | (ClarificationNeeded & {
      integration_mode: typeof INTEGRATION_MODE;
    });

export type ClarificationNeeded = {
  needs_clarification: true;
  field: string;
  options: { last4: string; label: string }[];
};

export function maskLast4(num: string): string {
  return `XXXX${num.slice(-4)}`;
}

export function redactNumericIdentifiers(value: string): string {
  return value.replace(
    /(?<!\d)(?:\d[ -]?){9,15}\d(?!\d)/g,
    (number) => maskLast4(number.replace(/[ -]/g, "")),
  );
}
