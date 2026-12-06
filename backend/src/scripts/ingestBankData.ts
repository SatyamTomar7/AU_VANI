import path from "node:path";
import type { PoolClient } from "pg";
import * as XLSX from "xlsx";
import { z } from "zod";
import { postgres } from "../db/postgres";

const expectedCustomerCount = 100;
const expectedTransactionCount = 1742;

const debitCardVariantByAccountType: Record<string, string> = {
  BSBDA: "RuPay Classic",
  Vikaas: "RuPay Classic",
  Digital: "RuPay Platinum",
  Value: "Visa Gold",
  Platinum: "Platinum Debit Card",
  Royale: "Royale Debit Card",
};

const optionalText = z.preprocess(
  (value: unknown) => {
    if (value === null || value === undefined) {
      return undefined;
    }

    const text = String(value).trim();
    return text.length === 0 ? undefined : text;
  },
  z.string().optional(),
);

const requiredText = z.preprocess(
  (value: unknown) => {
    if (value === null || value === undefined) {
      return value;
    }

    return String(value).trim();
  },
  z.string().min(1),
);

function normalizeNumericValue(
  value: unknown,
  allowPercentSuffix = false,
): unknown {
  if (typeof value !== "string") {
    return value;
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return undefined;
  }

  const numericText =
    allowPercentSuffix && trimmed.endsWith("%")
      ? trimmed.slice(0, -1).trim()
      : trimmed;
  const numericPattern =
    /^[+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
  if (!numericPattern.test(numericText)) {
    return value;
  }

  const parsed = Number(numericText.replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : value;
}

const optionalNumber = z.preprocess(
  (value: unknown) => {
    if (value === null || value === undefined) {
      return undefined;
    }
    return normalizeNumericValue(value);
  },
  z.number().finite().optional(),
);

const optionalPercentNumber = z.preprocess(
  (value: unknown) => {
    if (value === null || value === undefined) {
      return undefined;
    }
    return normalizeNumericValue(value, true);
  },
  z.number().finite().optional(),
);

const requiredNumber = z.preprocess(
  (value: unknown) => normalizeNumericValue(value),
  z.number().finite(),
);

const optionalBoolean = z.preprocess(
  (value: unknown) => {
    if (value === null || value === undefined || value === "") {
      return undefined;
    }
    if (typeof value === "boolean") {
      return value;
    }
    if (typeof value === "string") {
      const normalized = value.trim().toLowerCase();
      if (normalized === "true" || normalized === "1") {
        return true;
      }
      if (normalized === "false" || normalized === "0") {
        return false;
      }
    }
    return value;
  },
  z.boolean().optional(),
);

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function parseIsoDate(value: unknown): string | undefined {
  if (value === null || value === undefined || value === "") {
    return undefined;
  }

  const text = String(value).trim();
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (isoMatch) {
    const [, yearText, monthText, dayText] = isoMatch;
    const year = Number(yearText);
    const month = Number(monthText);
    const day = Number(dayText);
    return isValidCalendarDate(year, month, day) ? text : undefined;
  }

  const dayFirstMatch = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text);
  if (dayFirstMatch) {
    const [, dayText, monthText, yearText] = dayFirstMatch;
    const year = Number(yearText);
    const month = Number(monthText);
    const day = Number(dayText);
    if (!isValidCalendarDate(year, month, day)) {
      return undefined;
    }
    return `${yearText}-${monthText.padStart(2, "0")}-${dayText.padStart(2, "0")}`;
  }

  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) {
    return undefined;
  }
  return parsed.toISOString().slice(0, 10);
}

const optionalIsoDate = z.preprocess(
  (value: unknown) => {
    if (value === null || value === undefined || value === "") {
      return undefined;
    }
    return parseIsoDate(value) ?? value;
  },
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine((value) => parseIsoDate(value) === value)
    .optional(),
);

function parseKolkataTimestamp(value: unknown): string | undefined {
  if (value === null || value === undefined || value === "") {
    return undefined;
  }

  const text = String(value).trim();
  const zonedTimestamp = new Date(text);
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(text)) {
    return Number.isNaN(zonedTimestamp.getTime())
      ? undefined
      : zonedTimestamp.toISOString();
  }

  const match =
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(
      text,
    );
  if (!match) {
    return undefined;
  }

  const [, yearText, monthText, dayText, hourText, minuteText, secondText = "0", millisecondText = "0"] =
    match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const millisecond = Number(millisecondText.padEnd(3, "0"));

  if (
    !isValidCalendarDate(year, month, day) ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return undefined;
  }

  const utcMillis =
    Date.UTC(year, month - 1, day, hour, minute, second, millisecond) -
    330 * 60 * 1000;
  return new Date(utcMillis).toISOString();
}

const requiredTimestamp = z.preprocess(
  (value: unknown) => parseKolkataTimestamp(value) ?? value,
  z.string().datetime({ offset: true }),
);

const customerRowSchema = z.object({
  CIF_ID: requiredText,
  Full_Name: requiredText,
  Mobile_Number: requiredText,
  Savings_Acc_1_Number: optionalText,
  Savings_Acc_1_Type: optionalText,
  Savings_Acc_1_Balance: optionalNumber,
  Savings_Acc_1_Debit_Card_Last4: optionalText,
  Savings_Acc_1_Debit_Card_Type: optionalText,
  Savings_Acc_2_Number: optionalText,
  Savings_Acc_2_Type: optionalText,
  Savings_Acc_2_Balance: optionalNumber,
  Savings_Acc_2_Debit_Card_Last4: optionalText,
  Savings_Acc_2_Debit_Card_Type: optionalText,
  Savings_Acc_3_Number: optionalText,
  Savings_Acc_3_Type: optionalText,
  Savings_Acc_3_Balance: optionalNumber,
  Savings_Acc_3_Debit_Card_Last4: optionalText,
  Savings_Acc_3_Debit_Card_Type: optionalText,
  Debit_ECOM_Enabled: optionalBoolean,
  Debit_POS_Enabled: optionalBoolean,
  Debit_ATM_Enabled: optionalBoolean,
  FD_Account_Number: optionalText,
  FD_Balance: optionalNumber,
  FD_Interest_Rate: optionalPercentNumber,
  FD_Maturity_Date: optionalIsoDate,
  FD_Maturity_Amount: optionalNumber,
  Loan_Account_Number: optionalText,
  Loan_Type: optionalText,
  Loan_Outstanding: optionalNumber,
  EMI_Amount: optionalNumber,
  EMI_Due_Date: optionalIsoDate,
  Credit_Card_Last4: optionalText,
  Credit_Card_Variant: optionalText,
  Credit_Card_Limit: optionalNumber,
  Credit_Card_Outstanding: optionalNumber,
  Credit_Card_Bill_Date: optionalText,
  Credit_Card_Due_Date: optionalText,
  Credit_ECOM_Enabled: optionalBoolean,
  Credit_POS_Enabled: optionalBoolean,
  Credit_ATM_Enabled: optionalBoolean,
});

const transactionRowSchema = z.object({
  Transaction_ID: requiredText,
  CIF_ID: requiredText,
  Account_Last4: optionalText,
  Product_Category: optionalText,
  Txn_Date: requiredTimestamp,
  Description: requiredText,
  Txn_Type: requiredText,
  Amount: requiredNumber,
  Channel: optionalText,
});

type CustomerRow = z.infer<typeof customerRowSchema>;
type TransactionRow = z.infer<typeof transactionRowSchema>;

interface SourceRow {
  rowNumber: number;
  values: Record<string, unknown>;
}

function isMissing(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    (typeof value === "string" && value.trim().length === 0)
  );
}

function readWorkbookRows(fileName: string, requiredHeaders: string[]): SourceRow[] {
  const workbookPath = path.resolve(__dirname, "../../../data", fileName);
  const workbook = XLSX.readFile(workbookPath, { cellDates: false });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error(`Workbook has no worksheets: ${fileName}`);
  }

  const worksheet = workbook.Sheets[firstSheetName];
  if (!worksheet) {
    throw new Error(`Missing first worksheet in ${fileName}`);
  }

  const matrix = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
    header: 1,
    raw: false,
    defval: null,
    blankrows: true,
  });
  const headerRow = matrix[0];
  if (!headerRow) {
    throw new Error(`Worksheet has no header row: ${fileName}`);
  }

  const headers = headerRow.map((value) => String(value ?? "").trim());
  const missingHeaders = requiredHeaders.filter(
    (header) => !headers.includes(header),
  );
  if (missingHeaders.length > 0) {
    throw new Error(
      `Worksheet ${firstSheetName} in ${fileName} is missing columns: ${missingHeaders.join(", ")}`,
    );
  }

  return matrix.slice(1).flatMap((cells, index) => {
    if (cells.every(isMissing)) {
      return [];
    }
    const values: Record<string, unknown> = {};
    headers.forEach((header, columnIndex) => {
      if (header.length > 0) {
        values[header] = cells[columnIndex] ?? null;
      }
    });
    return [{ rowNumber: index + 2, values }];
  });
}

interface ValidatedRow<T> {
  rowNumber: number;
  data: T;
}

function validateRows<T extends z.ZodType>(
  fileName: string,
  rows: SourceRow[],
  schema: T,
): ValidatedRow<z.infer<T>>[] {
  const validRows: ValidatedRow<z.infer<T>>[] = [];
  for (const row of rows) {
    const result = schema.safeParse(row.values);
    if (!result.success) {
      const issues = result.error.issues.map((issue) => ({
        column: issue.path.join(".") || "(row)",
        message: issue.message,
      }));
      console.error(
        `Rejected ${fileName} row ${row.rowNumber}: ${JSON.stringify(issues)}`,
      );
      continue;
    }
    validRows.push({ rowNumber: row.rowNumber, data: result.data });
  }
  return validRows;
}

function lastFourDigits(value: string): string {
  return value.replace(/\D/g, "").slice(-4);
}

function warnOnDebitCardVariantMismatch(
  rowNumber: number,
  accountNumber: number,
  accountType: string | undefined,
  cardType: string | undefined,
): void {
  if (!accountType) {
    return;
  }
  const expectedVariant = debitCardVariantByAccountType[accountType];
  if (expectedVariant && cardType !== expectedVariant) {
    console.warn(
      `Debit card variant mismatch at Customer_Master row ${rowNumber}, savings account ${accountNumber}: expected "${expectedVariant}", found "${cardType ?? "(blank)"}".`,
    );
  }
}

interface CardControl {
  cifId: string;
  category: "DEBIT" | "CREDIT";
  last4: string;
  variant: string | undefined;
  ecomEnabled: boolean;
  posEnabled: boolean;
  atmEnabled: boolean;
}

interface CustomerRecord {
  row: CustomerRow;
  savingsAccounts: Array<Record<string, unknown>>;
  fdDetails: Record<string, unknown> | null;
  loanDetails: Record<string, unknown> | null;
  creditCardDetails: Record<string, unknown> | null;
  cardControls: CardControl[];
}

function mapCustomer(
  row: CustomerRow,
  rowNumber: number,
): CustomerRecord {
  const savingsAccounts: Array<Record<string, unknown>> = [];
  const cardControls: CardControl[] = [];
  const savingsRows = [
    {
      accountNumber: row.Savings_Acc_1_Number,
      accountType: row.Savings_Acc_1_Type,
      balance: row.Savings_Acc_1_Balance,
      debitCardLast4: row.Savings_Acc_1_Debit_Card_Last4,
      debitCardType: row.Savings_Acc_1_Debit_Card_Type,
    },
    {
      accountNumber: row.Savings_Acc_2_Number,
      accountType: row.Savings_Acc_2_Type,
      balance: row.Savings_Acc_2_Balance,
      debitCardLast4: row.Savings_Acc_2_Debit_Card_Last4,
      debitCardType: row.Savings_Acc_2_Debit_Card_Type,
    },
    {
      accountNumber: row.Savings_Acc_3_Number,
      accountType: row.Savings_Acc_3_Type,
      balance: row.Savings_Acc_3_Balance,
      debitCardLast4: row.Savings_Acc_3_Debit_Card_Last4,
      debitCardType: row.Savings_Acc_3_Debit_Card_Type,
    },
  ];

  for (const [index, savingsRow] of savingsRows.entries()) {
    const accountNumber = index + 1;
    const {
      accountNumber: accountNumberValue,
      accountType,
      balance,
      debitCardLast4,
      debitCardType,
    } = savingsRow;

    warnOnDebitCardVariantMismatch(
      rowNumber,
      accountNumber,
      accountType,
      debitCardType,
    );

    if (accountNumberValue) {
      savingsAccounts.push({
        account_number: accountNumberValue,
        last4: lastFourDigits(accountNumberValue),
        account_type: accountType ?? null,
        balance: balance ?? null,
        debit_card_type: debitCardType ?? null,
        debit_card_last4: debitCardLast4 ?? null,
      });
    }

    if (debitCardLast4) {
      cardControls.push({
        cifId: row.CIF_ID,
        category: "DEBIT",
        last4: debitCardLast4,
        variant: debitCardType,
        ecomEnabled: row.Debit_ECOM_Enabled ?? true,
        posEnabled: row.Debit_POS_Enabled ?? true,
        atmEnabled: row.Debit_ATM_Enabled ?? true,
      });
    }
  }

  const fdDetails = row.FD_Account_Number
    ? {
        account_number: row.FD_Account_Number,
        balance: row.FD_Balance ?? null,
        interest_rate: row.FD_Interest_Rate ?? null,
        maturity_date: row.FD_Maturity_Date ?? null,
        maturity_amount: row.FD_Maturity_Amount ?? null,
      }
    : null;

  const loanDetails = row.Loan_Account_Number
    ? {
        account_number: row.Loan_Account_Number,
        loan_type: row.Loan_Type ?? null,
        outstanding: row.Loan_Outstanding ?? null,
        emi_amount: row.EMI_Amount ?? null,
        emi_due_date: row.EMI_Due_Date ?? null,
      }
    : null;

  const creditCardDetails = row.Credit_Card_Last4
    ? {
        last4: row.Credit_Card_Last4,
        variant: row.Credit_Card_Variant ?? null,
        limit: row.Credit_Card_Limit ?? null,
        outstanding: row.Credit_Card_Outstanding ?? null,
        bill_date: row.Credit_Card_Bill_Date ?? null,
        due_date: row.Credit_Card_Due_Date ?? null,
      }
    : null;

  if (row.Credit_Card_Last4) {
    cardControls.push({
      cifId: row.CIF_ID,
      category: "CREDIT",
      last4: row.Credit_Card_Last4,
      variant: row.Credit_Card_Variant,
      ecomEnabled: row.Credit_ECOM_Enabled ?? true,
      posEnabled: row.Credit_POS_Enabled ?? true,
      atmEnabled: row.Credit_ATM_Enabled ?? true,
    });
  }

  return {
    row,
    savingsAccounts,
    fdDetails,
    loanDetails,
    creditCardDetails,
    cardControls,
  };
}

async function upsertCustomer(
  client: PoolClient,
  customer: CustomerRecord,
): Promise<void> {
  const { row } = customer;
  await client.query(
    `INSERT INTO customers (
       cif_id, full_name, mobile_number, savings_accounts,
       fd_details, loan_details, credit_card_details
     )
     VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb)
     ON CONFLICT (cif_id) DO UPDATE SET
       full_name = EXCLUDED.full_name,
       mobile_number = EXCLUDED.mobile_number,
       savings_accounts = EXCLUDED.savings_accounts,
       fd_details = EXCLUDED.fd_details,
       loan_details = EXCLUDED.loan_details,
       credit_card_details = EXCLUDED.credit_card_details`,
    [
      row.CIF_ID,
      row.Full_Name,
      row.Mobile_Number,
      JSON.stringify(customer.savingsAccounts),
      customer.fdDetails === null ? null : JSON.stringify(customer.fdDetails),
      customer.loanDetails === null ? null : JSON.stringify(customer.loanDetails),
      customer.creditCardDetails === null
        ? null
        : JSON.stringify(customer.creditCardDetails),
    ],
  );
}

async function upsertCardControl(
  client: PoolClient,
  card: CardControl,
): Promise<void> {
  await client.query(
    `INSERT INTO card_controls (
       cif_id, card_category, card_last4, card_variant,
       ecom_enabled, pos_enabled, atm_enabled
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (cif_id, card_category, card_last4) DO UPDATE SET
       card_variant = EXCLUDED.card_variant,
       ecom_enabled = EXCLUDED.ecom_enabled,
       pos_enabled = EXCLUDED.pos_enabled,
       atm_enabled = EXCLUDED.atm_enabled,
       updated_at = NOW()`,
    [
      card.cifId,
      card.category,
      card.last4,
      card.variant ?? null,
      card.ecomEnabled,
      card.posEnabled,
      card.atmEnabled,
    ],
  );
}

async function upsertTransaction(
  client: PoolClient,
  transaction: TransactionRow,
): Promise<void> {
  await client.query(
    `INSERT INTO transactions (
       external_txn_id, cif_id, account_last4, product_category, txn_date,
       description, txn_type, amount, channel
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (external_txn_id) DO UPDATE SET
       cif_id = EXCLUDED.cif_id,
       account_last4 = EXCLUDED.account_last4,
       product_category = EXCLUDED.product_category,
       txn_date = EXCLUDED.txn_date,
       description = EXCLUDED.description,
       txn_type = EXCLUDED.txn_type,
       amount = EXCLUDED.amount,
       channel = EXCLUDED.channel`,
    [
      transaction.Transaction_ID,
      transaction.CIF_ID,
      transaction.Account_Last4 ?? null,
      transaction.Product_Category ?? null,
      transaction.Txn_Date,
      transaction.Description,
      transaction.Txn_Type,
      transaction.Amount,
      transaction.Channel ?? null,
    ],
  );
}

export async function ingestBankData(): Promise<void> {
  const customerSourceRows = readWorkbookRows("Customer_Master.xlsx", [
    ...Object.keys(customerRowSchema.shape),
  ]);
  const transactionSourceRows = readWorkbookRows(
    "Last_5_Transactions.xlsx",
    [...Object.keys(transactionRowSchema.shape)],
  );
  const customerRows = validateRows(
    "Customer_Master",
    customerSourceRows,
    customerRowSchema,
  );
  const transactionRows = validateRows(
    "Last_5_Transactions",
    transactionSourceRows,
    transactionRowSchema,
  );
  const customers = customerRows.map(({ data, rowNumber }) =>
    mapCustomer(data, rowNumber),
  );
  const customerCifIds = new Set(
    customers.map((customer) => customer.row.CIF_ID),
  );
  const matchedTransactionRows = transactionRows.filter(
    ({ data: transaction, rowNumber }) => {
      if (customerCifIds.has(transaction.CIF_ID)) {
        return true;
      }

      console.error(
        `Rejected Last_5_Transactions row ${rowNumber}: ${JSON.stringify([
          {
            column: "CIF_ID",
            message: `No valid Customer_Master record for CIF_ID "${transaction.CIF_ID}".`,
          },
        ])}`,
      );
      return false;
    },
  );

  const client = await postgres.connect();
  let transactionStarted = false;
  let customerCount = 0;
  let transactionCount = 0;
  try {
    await client.query("BEGIN");
    transactionStarted = true;

    for (const customer of customers) {
      await upsertCustomer(client, customer);
      customerCount += 1;
      for (const card of customer.cardControls) {
        await upsertCardControl(client, card);
      }
    }

    for (const { data: transaction } of matchedTransactionRows) {
      await upsertTransaction(client, transaction);
      transactionCount += 1;
    }

    await client.query("COMMIT");
    transactionStarted = false;
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error(
          "Bank data transaction rollback failed:",
          rollbackError instanceof Error ? rollbackError.message : rollbackError,
        );
      }
    }
    throw error;
  } finally {
    client.release();
  }

  console.log(`Customers upserted: ${customerCount}`);
  console.log(`Transactions upserted: ${transactionCount}`);

  if (
    customerCount !== expectedCustomerCount ||
    transactionCount !== expectedTransactionCount
  ) {
    console.error(
      `Expected ${expectedCustomerCount} customers and ${expectedTransactionCount} transactions.`,
    );
    process.exitCode = 1;
  }
}

async function main(): Promise<void> {
  try {
    await ingestBankData();
  } catch (error) {
    console.error(
      "Bank data ingestion failed:",
      error instanceof Error ? error.message : error,
    );
    process.exitCode = 1;
  } finally {
    try {
      await postgres.end();
    } catch (error) {
      console.error(
        "Failed to close the database pool:",
        error instanceof Error ? error.message : error,
      );
      process.exitCode = 1;
    }
  }
}

if (require.main === module) {
  void main();
}
