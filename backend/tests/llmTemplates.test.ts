import { describe, expect, it } from "vitest";
import {
  renderFixedTemplate,
  type FixedTemplatePayload,
  type ResponseLanguage,
} from "../src/llm/templates";
import { IntentName } from "../src/policy/tierPolicy";

const templateCases: FixedTemplatePayload[] = [
  { kind: "ACTION_FAILED", reason: "BANK_FAILURE" },
  { kind: "ESCALATE", department: "Fraud Desk" },
  { kind: "ABSTAIN", escalate_suggestion: true },
  { kind: "REQUIRE_AUTH" },
  {
    kind: "REQUIRE_CONFIRMATION",
    intent: IntentName.BLOCK_CARD,
    card_category: "DEBIT",
    card_last4: "1234567890123456",
    block_type: "TEMPORARY",
  },
  {
    kind: "REQUIRE_CONFIRMATION",
    intent: IntentName.UPDATE_CARD_CHANNEL,
    card_last4: "1234567890123456",
    channel: "ECOM",
    channel_enabled: true,
  },
  {
    kind: "REQUIRE_CONFIRMATION",
    intent: IntentName.LOG_DISPUTE_TICKET,
  },
  {
    kind: "ASK_CLARIFICATION",
    field: "account_last4",
    options: [
      { last4: "1234567890123456", label: "Savings 123456789012" },
      { last4: "87654321", label: "Current" },
    ],
  },
  { kind: "ACTION_VERIFIED_SUCCESS", reference_id: "REF-1234567890123456" },
  { kind: "READ_FAILED", intent: IntentName.GET_FD_DETAILS, reason: "NOT_FOUND" },
  { kind: "CONFIRMATION_REJECTED" },
  {
    kind: "READ_RESULT",
    intent: IntentName.GET_SAVINGS_BALANCE,
    payload: {
      account_last4: "XXXX1234",
      account_type: "Savings",
      balance: "1234.56",
    },
  },
  {
    kind: "READ_RESULT",
    intent: IntentName.GET_FD_DETAILS,
    payload: {
      account_last4: "XXXX1234",
      balance: "2000",
      interest_rate: "7.25",
      maturity_date: "2026-04-23",
      maturity_amount: "2150",
    },
  },
  {
    kind: "READ_RESULT",
    intent: IntentName.GET_LOAN_DETAILS,
    payload: {
      account_last4: "XXXX1234",
      loan_type: "Personal",
      outstanding: "4000",
      emi_amount: "500",
      emi_due_date: "2026-04-23",
    },
  },
  {
    kind: "READ_RESULT",
    intent: IntentName.GET_CREDIT_CARD_DETAILS,
    payload: {
      last4: "XXXX1234",
      outstanding: "900",
      limit: "5000",
      due_date: "2026-04-23",
    },
  },
  {
    kind: "READ_RESULT",
    intent: IntentName.GET_DEBIT_CARD_STATUS,
    payload: {
      card_last4: "XXXX1234",
      card_variant: "Classic",
      temp_blocked: false,
      perm_blocked: false,
      ecom_enabled: true,
      pos_enabled: false,
      atm_enabled: true,
    },
  },
  {
    kind: "READ_RESULT",
    intent: IntentName.GET_LAST_5_TXNS,
    payload: [
      {
        account_last4: "XXXX1234",
        txn_date: "2026-04-23",
        description: "Grocery purchase",
        txn_type: "DEBIT",
        amount: "300.00",
        channel: "POS",
      },
    ],
  },
  {
    kind: "READ_RESULT",
    intent: IntentName.GET_RELATIONSHIP_SUMMARY,
    payload: {
      counts: {
        savings_accounts: 1,
        fixed_deposits: 1,
        loans: 0,
        credit_cards: 1,
        debit_cards: 1,
      },
    },
  },
];

describe("fixed response templates", () => {
  it("does not speak a full account or card identifier", () => {
    for (const language of ["en", "hi", "hinglish"] satisfies ResponseLanguage[]) {
      const output = templateCases.flatMap((payload) =>
        renderFixedTemplate(payload, language) ?? [],
      );
      expect(output.join(" ")).not.toMatch(/\d{5,}/u);
    }
  });

  it("keeps ACTION_FAILED wording neutral in English and Hinglish", () => {
    for (const language of ["en", "hinglish"] as const) {
      const output = renderFixedTemplate(
        { kind: "ACTION_FAILED", reason: "BANK_FAILURE" },
        language,
      )?.join(" ").toLowerCase();
      expect(output).not.toMatch(/\b(success|done)\b/u);
    }
  });

  it("does not generate LLM templates for knowledge answers or recommendations", () => {
    expect(renderFixedTemplate(
      { kind: "KB_ANSWER", content: "Grounded facts", sources: ["rates"] },
      "en",
    )).toBeNull();
    expect(renderFixedTemplate(
      {
        kind: "PRODUCT_RECOMMENDATION",
        content: "Grounded product details",
        sources: ["products"],
        requires_disclaimer: true,
      },
      "en",
    )).toBeNull();
  });
});
