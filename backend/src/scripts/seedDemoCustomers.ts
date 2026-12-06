import type { PoolClient } from "pg";
import { postgres } from "../db/postgres";

interface DemoCustomer {
  cifId: string;
  fullName: string;
  mobileNumber: string;
  savingsAccounts: Array<Record<string, unknown>>;
  fdDetails?: Record<string, unknown>;
  loanDetails?: Record<string, unknown>;
  creditCardDetails?: Record<string, unknown>;
  cardControls?: Array<{
    category: "DEBIT" | "CREDIT";
    last4: string;
    variant: string;
  }>;
}

const demoCustomers: DemoCustomer[] = [
  {
    cifId: "DEMO-SINGLE-SAVINGS",
    fullName: "SYNTHETIC DEMO - Single Savings Account",
    mobileNumber: "DEMO-MOBILE-0001",
    savingsAccounts: [
      {
        account_number: "DEMO-SAV-00000001",
        last4: "0001",
        account_type: "Digital",
        balance: 25000,
        debit_card_type: null,
        debit_card_last4: null,
      },
    ],
  },
  {
    cifId: "DEMO-TWO-SAVINGS",
    fullName: "SYNTHETIC DEMO - Two Savings Accounts",
    mobileNumber: "DEMO-MOBILE-0002",
    savingsAccounts: [
      {
        account_number: "DEMO-SAV-00000002",
        last4: "0002",
        account_type: "Value",
        balance: 40000,
        debit_card_type: null,
        debit_card_last4: null,
      },
      {
        account_number: "DEMO-SAV-00000003",
        last4: "0003",
        account_type: "BSBDA",
        balance: 8000,
        debit_card_type: null,
        debit_card_last4: null,
      },
    ],
  },
  {
    cifId: "DEMO-FD-LOAN",
    fullName: "SYNTHETIC DEMO - Fixed Deposit and Loan",
    mobileNumber: "DEMO-MOBILE-0003",
    savingsAccounts: [],
    fdDetails: {
      account_number: "DEMO-FD-00000001",
      balance: 100000,
      interest_rate: 7,
      maturity_date: "2027-12-05",
      maturity_amount: 107000,
    },
    loanDetails: {
      account_number: "DEMO-LOAN-00000001",
      loan_type: "Personal",
      outstanding: 50000,
      emi_amount: 5000,
      emi_due_date: "2027-01-05",
    },
  },
  {
    cifId: "DEMO-CREDIT-DEBIT",
    fullName: "SYNTHETIC DEMO - Credit and Debit Cards",
    mobileNumber: "DEMO-MOBILE-0004",
    savingsAccounts: [
      {
        account_number: "DEMO-SAV-00000004",
        last4: "0004",
        account_type: "Digital",
        balance: 30000,
        debit_card_type: "RuPay Platinum",
        debit_card_last4: "4004",
      },
    ],
    creditCardDetails: {
      last4: "5005",
      variant: "Demo Credit",
      limit: 100000,
      outstanding: 12000,
      bill_date: "2026-12-15",
      due_date: "2027-01-05",
    },
    cardControls: [
      { category: "DEBIT", last4: "4004", variant: "RuPay Platinum" },
      { category: "CREDIT", last4: "5005", variant: "Demo Credit" },
    ],
  },
];

async function upsertDemoCustomer(
  client: PoolClient,
  customer: DemoCustomer,
): Promise<void> {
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
      customer.cifId,
      customer.fullName,
      customer.mobileNumber,
      JSON.stringify(customer.savingsAccounts),
      customer.fdDetails ? JSON.stringify(customer.fdDetails) : null,
      customer.loanDetails ? JSON.stringify(customer.loanDetails) : null,
      customer.creditCardDetails
        ? JSON.stringify(customer.creditCardDetails)
        : null,
    ],
  );

  for (const card of customer.cardControls ?? []) {
    await client.query(
      `INSERT INTO card_controls (
         cif_id, card_category, card_last4, card_variant
       )
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (cif_id, card_category, card_last4) DO UPDATE SET
         card_variant = EXCLUDED.card_variant,
         updated_at = NOW()`,
      [customer.cifId, card.category, card.last4, card.variant],
    );
  }
}

export async function seedDemoCustomers(): Promise<void> {
  const client = await postgres.connect();
  let transactionStarted = false;
  try {
    await client.query("BEGIN");
    transactionStarted = true;

    for (const customer of demoCustomers) {
      await upsertDemoCustomer(client, customer);
    }

    await client.query("COMMIT");
    transactionStarted = false;
    console.log(`Demo customers upserted: ${demoCustomers.length}`);
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error(
          "Demo customer transaction rollback failed:",
          rollbackError instanceof Error ? rollbackError.message : rollbackError,
        );
      }
    }
    throw error;
  } finally {
    client.release();
  }
}

async function main(): Promise<void> {
  try {
    await seedDemoCustomers();
  } catch (error) {
    console.error(
      "Demo customer seeding failed:",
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
