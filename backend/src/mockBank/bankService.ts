import { randomBytes, randomUUID } from "node:crypto";
import type { QueryResultRow } from "pg";
import { postgres } from "../db/postgres";
import { runIdempotent } from "./idempotency";
import {
  INTEGRATION_MODE,
  maskLast4,
  redactNumericIdentifiers,
  type BankReadResult,
  type BankWriteResult,
} from "./types";

export type CardCategory = "DEBIT" | "CREDIT";
export type BlockType = "TEMPORARY" | "PERMANENT";
export type CardChannel = "ECOM" | "POS" | "ATM";

export interface BlockCardInput {
  cifId: string;
  cardCategory: CardCategory;
  cardLast4: string;
  blockType: BlockType;
  requestId: string;
}

export interface UpdateCardChannelInput {
  cifId: string;
  cardCategory: CardCategory;
  cardLast4: string;
  channel: CardChannel;
  enabled: boolean;
  requestId: string;
}

export interface CreateDisputeTicketInput {
  cifId: string;
  interactionId: string;
  txnReference?: string;
  amount?: number;
  description: string;
  requestId: string;
}

interface SavingsAccountRow extends QueryResultRow {
  last4: string | null;
  account_type: string | null;
  balance: string | null;
}

interface CardControlRow extends QueryResultRow {
  card_last4: string;
  card_variant: string | null;
  temp_blocked: boolean;
  perm_blocked: boolean;
  ecom_enabled: boolean;
  pos_enabled: boolean;
  atm_enabled: boolean;
}

function referenceId(prefix: "BLK" | "CHN" | "DSP"): string {
  return `${prefix}-${randomBytes(8).toString("hex").toUpperCase()}`;
}

function readData<T>(data: T): BankReadResult<T> {
  return { integration_mode: INTEGRATION_MODE, data };
}

function readError(error: string): BankReadResult<never> {
  return { integration_mode: INTEGRATION_MODE, error };
}

function failedWrite(reference: string, error: string): BankWriteResult {
  return {
    status: "FAILED",
    reference_id: reference,
    integration_mode: INTEGRATION_MODE,
    http_status: error === "NOT_FOUND" ? 404 : 409,
    error,
  };
}

function clarification(
  field: string,
  options: { last4: string; label: string }[],
): BankReadResult<never> {
  return {
    integration_mode: INTEGRATION_MODE,
    needs_clarification: true,
    field,
    options,
  };
}

async function savingsAccounts(cifId: string): Promise<SavingsAccountRow[]> {
  const result = await postgres.query<SavingsAccountRow>(
    `SELECT
       account->>'last4' AS last4,
       account->>'account_type' AS account_type,
       account->>'balance' AS balance
     FROM customers
     CROSS JOIN LATERAL jsonb_array_elements(savings_accounts) AS account
     WHERE cif_id = $1
     ORDER BY account->>'last4'`,
    [cifId],
  );
  return result.rows;
}

function savingsOptions(rows: SavingsAccountRow[]) {
  return rows
    .filter(
      (row): row is SavingsAccountRow & { last4: string } =>
        typeof row.last4 === "string",
    )
    .map((row) => ({
      last4: maskLast4(row.last4),
      label: row.account_type ? `Savings ${row.account_type}` : "Savings account",
    }));
}

export async function findByMobile(
  mobile: string,
): Promise<BankReadResult<{ cif_id: string; full_name: string; mobile_last4: string }>> {
  const result = await postgres.query<{
    cif_id: string;
    full_name: string;
    mobile_last4: string;
  }>(
    `SELECT cif_id, full_name, right(mobile_number, 4) AS mobile_last4
     FROM customers
     WHERE mobile_number = $1`,
    [mobile],
  );
  const customer = result.rows[0];
  return customer
    ? readData(customer)
    : readError("NOT_FOUND");
}

export async function getSavingsBalance(
  cifId: string,
  accountLast4?: string,
): Promise<
  BankReadResult<{
    account_last4: string;
    account_type: string | null;
    balance: string | null;
  }>
> {
  const accounts = await savingsAccounts(cifId);
  if (accountLast4) {
    const account = accounts.find((row) => row.last4 === accountLast4);
    return account
      ? readData({
          account_last4: maskLast4(accountLast4),
          account_type: account.account_type,
          balance: account.balance,
        })
      : readError("NOT_FOUND");
  }
  if (accounts.length > 1) {
    return clarification("account_last4", savingsOptions(accounts));
  }
  const account = accounts[0];
  return account?.last4
    ? readData({
        account_last4: maskLast4(account.last4),
        account_type: account.account_type,
        balance: account.balance,
      })
    : readError("NOT_FOUND");
}

export async function getFdDetails(
  cifId: string,
): Promise<BankReadResult<Record<string, unknown>>> {
  const result = await postgres.query(
    `SELECT
       right(fd_details->>'account_number', 4) AS account_last4,
       fd_details->>'balance' AS balance,
       fd_details->>'interest_rate' AS interest_rate,
       fd_details->>'maturity_date' AS maturity_date,
       fd_details->>'maturity_amount' AS maturity_amount
     FROM customers
     WHERE cif_id = $1 AND fd_details IS NOT NULL`,
    [cifId],
  );
  const fd = result.rows[0];
  if (!fd) {
    return readError("NOT_FOUND");
  }
  return readData({
    ...fd,
    account_last4:
      typeof fd.account_last4 === "string"
        ? maskLast4(fd.account_last4)
        : null,
  });
}

export async function getLoanDetails(
  cifId: string,
): Promise<BankReadResult<Record<string, unknown>>> {
  const result = await postgres.query(
    `SELECT
       right(loan_details->>'account_number', 4) AS account_last4,
       loan_details->>'loan_type' AS loan_type,
       loan_details->>'outstanding' AS outstanding,
       loan_details->>'emi_amount' AS emi_amount,
       loan_details->>'emi_due_date' AS emi_due_date
     FROM customers
     WHERE cif_id = $1 AND loan_details IS NOT NULL`,
    [cifId],
  );
  const loan = result.rows[0];
  if (!loan) {
    return readError("NOT_FOUND");
  }
  return readData({
    ...loan,
    account_last4:
      typeof loan.account_last4 === "string"
        ? maskLast4(loan.account_last4)
        : null,
  });
}

export async function getCreditCardDetails(
  cifId: string,
): Promise<BankReadResult<Record<string, unknown>>> {
  const result = await postgres.query(
    `SELECT
       credit_card_details->>'last4' AS last4,
       credit_card_details->>'outstanding' AS outstanding,
       credit_card_details->>'limit' AS "limit",
       credit_card_details->>'due_date' AS due_date
     FROM customers
     WHERE cif_id = $1 AND credit_card_details IS NOT NULL`,
    [cifId],
  );
  const card = result.rows[0];
  if (!card) {
    return readError("NOT_FOUND");
  }
  return readData({
    ...card,
    last4: typeof card.last4 === "string" ? maskLast4(card.last4) : null,
  });
}

export async function getDebitCardStatus(
  cifId: string,
  cardLast4?: string,
): Promise<BankReadResult<Record<string, unknown>>> {
  const result = await postgres.query<CardControlRow>(
    `SELECT card_last4, card_variant, temp_blocked, perm_blocked,
            ecom_enabled, pos_enabled, atm_enabled
     FROM card_controls
     WHERE cif_id = $1 AND card_category = 'DEBIT'
     ORDER BY card_last4`,
    [cifId],
  );
  const cards = result.rows;
  if (cardLast4) {
    const card = cards.find((row) => row.card_last4 === cardLast4);
    return card
      ? readData({
          card_last4: maskLast4(card.card_last4),
          card_variant: card.card_variant,
          temp_blocked: card.temp_blocked,
          perm_blocked: card.perm_blocked,
          ecom_enabled: card.ecom_enabled,
          pos_enabled: card.pos_enabled,
          atm_enabled: card.atm_enabled,
        })
      : readError("NOT_FOUND");
  }
  if (cards.length > 1) {
    return clarification(
      "card_last4",
      cards.map((card) => ({
        last4: maskLast4(card.card_last4),
        label: card.card_variant ?? "Debit card",
      })),
    );
  }
  const card = cards[0];
  return card
    ? readData({
        card_last4: maskLast4(card.card_last4),
        card_variant: card.card_variant,
        temp_blocked: card.temp_blocked,
        perm_blocked: card.perm_blocked,
        ecom_enabled: card.ecom_enabled,
        pos_enabled: card.pos_enabled,
        atm_enabled: card.atm_enabled,
      })
    : readError("NOT_FOUND");
}

export async function getLast5Transactions(
  cifId: string,
  accountLast4?: string,
): Promise<BankReadResult<Record<string, unknown>[]>> {
  if (!accountLast4) {
    const accounts = await postgres.query<{ last4: string }>(
      `SELECT DISTINCT right(account_last4, 4) AS last4
       FROM transactions
       WHERE cif_id = $1 AND account_last4 IS NOT NULL
       ORDER BY last4`,
      [cifId],
    );
    if (accounts.rows.length > 1) {
      return clarification(
        "account_last4",
        accounts.rows.map((account) => ({
          last4: maskLast4(account.last4),
          label: "Account",
        })),
      );
    }
    if (accounts.rows.length === 1) {
      accountLast4 = accounts.rows[0].last4;
    }
  }

  const result = await postgres.query(
    `SELECT
       right(account_last4, 4) AS account_last4,
       txn_date,
       description,
       txn_type,
       amount,
       channel
     FROM transactions
     WHERE cif_id = $1
       AND ($2::text IS NULL OR account_last4 = $2)
     ORDER BY txn_date DESC
     LIMIT 5`,
    [cifId, accountLast4 ?? null],
  );
  return readData(
    result.rows.map((transaction) => ({
      ...transaction,
      account_last4:
        typeof transaction.account_last4 === "string"
          ? maskLast4(transaction.account_last4)
          : null,
      description:
        typeof transaction.description === "string"
          ? redactNumericIdentifiers(transaction.description)
          : transaction.description,
    })),
  );
}

export async function getRelationshipSummary(
  cifId: string,
): Promise<BankReadResult<Record<string, unknown>>> {
  const customerResult = await postgres.query<{
    savings_accounts: Array<{ last4?: string | null; account_type?: string | null }>;
    fd_account_last4: string | null;
    loan_account_last4: string | null;
    credit_card_last4: string | null;
  }>(
    `SELECT
       savings_accounts,
       right(fd_details->>'account_number', 4) AS fd_account_last4,
       right(loan_details->>'account_number', 4) AS loan_account_last4,
       credit_card_details->>'last4' AS credit_card_last4
     FROM customers
     WHERE cif_id = $1`,
    [cifId],
  );
  const customer = customerResult.rows[0];
  if (!customer) {
    return readError("NOT_FOUND");
  }

  const debitResult = await postgres.query<{ card_last4: string }>(
    `SELECT card_last4
     FROM card_controls
     WHERE cif_id = $1 AND card_category = 'DEBIT'
     ORDER BY card_last4`,
    [cifId],
  );
  const savings = customer.savings_accounts ?? [];
  const debitCards = debitResult.rows;
  return readData({
    counts: {
      savings_accounts: savings.length,
      fixed_deposits: customer.fd_account_last4 === null ? 0 : 1,
      loans: customer.loan_account_last4 === null ? 0 : 1,
      credit_cards: customer.credit_card_last4 === null ? 0 : 1,
      debit_cards: debitCards.length,
    },
    last4: {
      savings_accounts: savings
        .flatMap((account) =>
          typeof account.last4 === "string"
            ? [maskLast4(account.last4)]
            : [],
        ),
      fixed_deposits: customer.fd_account_last4
        ? [maskLast4(customer.fd_account_last4)]
        : [],
      loans: customer.loan_account_last4
        ? [maskLast4(customer.loan_account_last4)]
        : [],
      credit_cards: customer.credit_card_last4
        ? [maskLast4(customer.credit_card_last4)]
        : [],
      debit_cards: debitCards.map((card) => maskLast4(card.card_last4)),
    },
  });
}

export async function blockCard(
  input: BlockCardInput,
): Promise<BankWriteResult> {
  return runIdempotent(
    input.cifId,
    "blockCard",
    input.requestId,
    async () => {
      const reference = referenceId("BLK");
      const result = await postgres.query(
        `UPDATE card_controls
         SET temp_blocked = $4,
             perm_blocked = $5,
             updated_at = NOW()
         WHERE cif_id = $1
           AND card_category = $2
           AND card_last4 = $3
           AND perm_blocked = FALSE`,
        [
          input.cifId,
          input.cardCategory,
          input.cardLast4,
          input.blockType === "TEMPORARY",
          input.blockType === "PERMANENT",
        ],
      );
      if (result.rowCount !== 1) {
        const existing = await postgres.query<{ perm_blocked: boolean }>(
          `SELECT perm_blocked
           FROM card_controls
           WHERE cif_id = $1 AND card_category = $2 AND card_last4 = $3`,
          [input.cifId, input.cardCategory, input.cardLast4],
        );
        return failedWrite(
          reference,
          existing.rows[0]?.perm_blocked
            ? "ALREADY_PERMANENTLY_BLOCKED"
            : "NOT_FOUND",
        );
      }
      return {
        status: "SUCCESS",
        reference_id: reference,
        integration_mode: INTEGRATION_MODE,
        http_status: 200,
      };
    },
  );
}

export async function updateCardChannel(
  input: UpdateCardChannelInput,
): Promise<BankWriteResult> {
  return runIdempotent(
    input.cifId,
    "updateCardChannel",
    input.requestId,
    async () => {
      const reference = referenceId("CHN");
      const columnByChannel: Record<CardChannel, string> = {
        ECOM: "ecom_enabled",
        POS: "pos_enabled",
        ATM: "atm_enabled",
      };
      const column = columnByChannel[input.channel];
      const result = await postgres.query(
        `UPDATE card_controls
         SET ${column} = $4, updated_at = NOW()
         WHERE cif_id = $1
           AND card_category = $2
           AND card_last4 = $3
           AND perm_blocked = FALSE`,
        [input.cifId, input.cardCategory, input.cardLast4, input.enabled],
      );
      if (result.rowCount !== 1) {
        const existing = await postgres.query<{ perm_blocked: boolean }>(
          `SELECT perm_blocked
           FROM card_controls
           WHERE cif_id = $1 AND card_category = $2 AND card_last4 = $3`,
          [input.cifId, input.cardCategory, input.cardLast4],
        );
        return failedWrite(
          reference,
          existing.rows[0]?.perm_blocked
            ? "PERMANENTLY_BLOCKED"
            : "NOT_FOUND",
        );
      }
      return {
        status: "SUCCESS",
        reference_id: reference,
        integration_mode: INTEGRATION_MODE,
        http_status: 200,
      };
    },
  );
}

export async function createDisputeTicket(
  input: CreateDisputeTicketInput,
): Promise<BankWriteResult> {
  return runIdempotent(
    input.cifId,
    "createDisputeTicket",
    input.requestId,
    async () => {
      const reference = referenceId("DSP");
      const result = await postgres.query(
        `INSERT INTO dispute_tickets (
           ticket_id, reference_id, cif_id, interaction_id,
           txn_reference, amount, description, priority
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'HIGH')`,
        [
          randomUUID(),
          reference,
          input.cifId,
          input.interactionId,
          input.txnReference
            ? redactNumericIdentifiers(input.txnReference)
            : null,
          input.amount ?? null,
          redactNumericIdentifiers(input.description),
        ],
      );
      if (result.rowCount !== 1) {
        return failedWrite(reference, "DISPUTE_INSERT_FAILED");
      }
      return {
        status: "SUCCESS",
        reference_id: reference,
        integration_mode: INTEGRATION_MODE,
        http_status: 200,
      };
    },
  );
}
