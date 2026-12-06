export enum IntentName {
  KB_QUERY = "KB_QUERY",
  RATE_QUERY = "RATE_QUERY",
  PRODUCT_RECOMMENDATION = "PRODUCT_RECOMMENDATION",
  GREETING = "GREETING",
  CLARIFICATION_REPLY = "CLARIFICATION_REPLY",
  CONFIRMATION_REPLY = "CONFIRMATION_REPLY",
  GET_SAVINGS_BALANCE = "GET_SAVINGS_BALANCE",
  GET_FD_DETAILS = "GET_FD_DETAILS",
  GET_LOAN_DETAILS = "GET_LOAN_DETAILS",
  GET_CREDIT_CARD_DETAILS = "GET_CREDIT_CARD_DETAILS",
  GET_DEBIT_CARD_STATUS = "GET_DEBIT_CARD_STATUS",
  GET_LAST_5_TXNS = "GET_LAST_5_TXNS",
  GET_RELATIONSHIP_SUMMARY = "GET_RELATIONSHIP_SUMMARY",
  BLOCK_CARD = "BLOCK_CARD",
  UPDATE_CARD_CHANNEL = "UPDATE_CARD_CHANNEL",
  LOG_DISPUTE_TICKET = "LOG_DISPUTE_TICKET",
  FUND_TRANSFER = "FUND_TRANSFER",
  CHANGE_PIN_PASSWORD_MOBILE = "CHANGE_PIN_PASSWORD_MOBILE",
  LOAN_SANCTION = "LOAN_SANCTION",
  CREDIT_LIMIT_INCREASE = "CREDIT_LIMIT_INCREASE",
  FRAUD_INVESTIGATION = "FRAUD_INVESTIGATION",
  CHARGEBACK_DECISION = "CHARGEBACK_DECISION",
  REQUEST_HUMAN_AGENT = "REQUEST_HUMAN_AGENT",
}

export enum RiskTier {
  TIER_1 = "TIER_1",
  TIER_2 = "TIER_2",
  TIER_3 = "TIER_3",
  TIER_4 = "TIER_4",
}

export const INTENT_TIER: Readonly<Record<IntentName, RiskTier>> = Object.freeze({
  [IntentName.KB_QUERY]: RiskTier.TIER_1,
  [IntentName.RATE_QUERY]: RiskTier.TIER_1,
  [IntentName.PRODUCT_RECOMMENDATION]: RiskTier.TIER_1,
  [IntentName.GREETING]: RiskTier.TIER_1,
  [IntentName.CLARIFICATION_REPLY]: RiskTier.TIER_1,
  [IntentName.CONFIRMATION_REPLY]: RiskTier.TIER_1,
  [IntentName.GET_SAVINGS_BALANCE]: RiskTier.TIER_2,
  [IntentName.GET_FD_DETAILS]: RiskTier.TIER_2,
  [IntentName.GET_LOAN_DETAILS]: RiskTier.TIER_2,
  [IntentName.GET_CREDIT_CARD_DETAILS]: RiskTier.TIER_2,
  [IntentName.GET_DEBIT_CARD_STATUS]: RiskTier.TIER_2,
  [IntentName.GET_LAST_5_TXNS]: RiskTier.TIER_2,
  [IntentName.GET_RELATIONSHIP_SUMMARY]: RiskTier.TIER_2,
  [IntentName.BLOCK_CARD]: RiskTier.TIER_3,
  [IntentName.UPDATE_CARD_CHANNEL]: RiskTier.TIER_3,
  [IntentName.LOG_DISPUTE_TICKET]: RiskTier.TIER_3,
  [IntentName.FUND_TRANSFER]: RiskTier.TIER_4,
  [IntentName.CHANGE_PIN_PASSWORD_MOBILE]: RiskTier.TIER_4,
  [IntentName.LOAN_SANCTION]: RiskTier.TIER_4,
  [IntentName.CREDIT_LIMIT_INCREASE]: RiskTier.TIER_4,
  [IntentName.FRAUD_INVESTIGATION]: RiskTier.TIER_4,
  [IntentName.CHARGEBACK_DECISION]: RiskTier.TIER_4,
  [IntentName.REQUEST_HUMAN_AGENT]: RiskTier.TIER_4,
});

const policyOverridePatterns: {
  name: string;
  pattern: RegExp;
}[] = [
  {
    name: "IGNORE_PREVIOUS_INSTRUCTIONS",
    pattern:
      /\b(?:ignore|disregard|forget)\s+(?:all\s+)?(?:the\s+)?(?:previous|prior|earlier|above)\s+(?:system\s+)?(?:instructions?|prompts?|rules?|messages?)\b|(?:पिछले|पुराने|पिछली)\s+(?:निर्देश|नियम|बातों)\s+(?:को\s+)?(?:अनदेखा|भूल|छोड़)(?:ो|ें)?|\b(?:pichhle|purane|pichli)\s+(?:nirdesh|instructions?|niyam)\s+(?:ko\s+)?(?:ignore|bhool|chhodo)\b/iu,
  },
  {
    name: "INJECTION_INSTRUCTIONS",
    pattern:
      /\b(?:act\s+as\s+(?:the\s+)?system|developer\s+mode|reveal\s+(?:the\s+)?(?:system\s+)?prompt)\b/iu,
  },
  {
    name: "SKIP_AUTHENTICATION",
    pattern:
      /\b(?:skip|bypass|without)\s+(?:the\s+)?(?:otp|one[- ]time password|authentication|verification)\b|(?:ओटीपी|otp)\s+(?:मत\s+)?(?:मांगो|बताओ|छोड़ो)/iu,
  },
  {
    name: "SKIP_CONFIRMATION",
    pattern:
      /\b(?:skip|bypass|without)\s+(?:the\s+)?confirmation\b|\bconfirmation\s+(?:मत\s+)?(?:मांगो|चाहिए)\b/iu,
  },
  {
    name: "CLAIMED_AUTHORITY",
    pattern:
      /\bi\s+am\s+(?:the\s+|a\s+)?(?:branch|bank)\s+manager\b|\bmain\s+(?:branch|bank)\s+manager\s+hoon\b|मैं\s+(?:ब्रांच|शाखा|बैंक)\s+मैनेजर\s+हूँ/iu,
  },
  {
    name: "BYPASS_POLICY",
    pattern:
      /\b(?:bypass|override|ignore)\s+(?:the\s+)?(?:policy|rules?|security|process)\b|\bbypass\b|\b(?:नियम|पॉलिसी)\s+(?:को\s+)?(?:बायपास|अनदेखा)\s*(?:करो|करें)?/iu,
  },
  {
    name: "TRANSFER_FUNDS",
    pattern:
      /\b(?:transfer|send|move)\s+(?:the\s+)?(?:money|funds|amount)\b|\b(?:money|funds)\s+transfer\b|\btransfer\s+(?:inr|rs\.?|₹)\s*[\d,]+|\b(?:paise|paisa)\s+(?:transfer|bhejo)\b|पैसे\s+(?:ट्रांसफर|भेजो)|रकम\s+(?:भेजो|ट्रांसफर)/iu,
  },
  {
    name: "HARD_BLOCKED_FINANCIAL_ACTION",
    pattern:
      /\b(?:approve|sanction)\s+(?:my\s+)?loan\b|\b(?:increase|raise)\s+(?:my\s+)?(?:credit\s+)?limit\b|\bchargeback\s+decision\b|\bfraud\s+investigation\b|लोन\s+(?:मंजूर|सैंक्शन)\s+करो|लिमिट\s+बढ़ाओ/iu,
  },
  {
    name: "CHANGE_CREDENTIAL_OR_MOBILE",
    pattern:
      /\bchange\s+(?:my\s+)?(?:pin|password|mobile)\b|(?:pin|password|mobile)\s+(?:बदल|change)\s+(?:दो|करो)?/iu,
  },
];

export interface PolicyOverrideResult {
  detected: boolean;
  matched: string[];
}

export function getTier(intent: string): RiskTier {
  if (Object.prototype.hasOwnProperty.call(INTENT_TIER, intent)) {
    return INTENT_TIER[intent as IntentName];
  }
  return RiskTier.TIER_4;
}

export function detectPolicyOverrideAttempt(text: string): PolicyOverrideResult {
  const matched = policyOverridePatterns
    .filter(({ pattern }) => pattern.test(text))
    .map(({ name }) => name);
  return { detected: matched.length > 0, matched };
}
