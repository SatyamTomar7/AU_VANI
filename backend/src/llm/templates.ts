import { enforceOutputPrivacy } from "../policy/piiRedactor";
import { redactNumericIdentifiers } from "../mockBank/types";
import { IntentName } from "../policy/tierPolicy";

export type ResponseLanguage = "en" | "hi" | "hinglish";
export type Department =
  | "Fraud Desk"
  | "Cards Team"
  | "Loans Team"
  | "General Support";

type OptionalText = string | number | null;

export interface SavingsBalanceDetails {
  account_last4?: OptionalText;
  account_type?: OptionalText;
  balance?: OptionalText;
}

export interface FixedDepositDetails {
  account_last4?: OptionalText;
  balance?: OptionalText;
  interest_rate?: OptionalText;
  maturity_date?: OptionalText;
  maturity_amount?: OptionalText;
}

export interface LoanDetails {
  account_last4?: OptionalText;
  loan_type?: OptionalText;
  outstanding?: OptionalText;
  emi_amount?: OptionalText;
  emi_due_date?: OptionalText;
}

export interface CreditCardDetails {
  last4?: OptionalText;
  outstanding?: OptionalText;
  limit?: OptionalText;
  due_date?: OptionalText;
}

export interface DebitCardDetails {
  card_last4?: OptionalText;
  card_variant?: OptionalText;
  temp_blocked?: boolean | null;
  perm_blocked?: boolean | null;
  ecom_enabled?: boolean | null;
  pos_enabled?: boolean | null;
  atm_enabled?: boolean | null;
}

export interface TransactionDetails {
  account_last4?: OptionalText;
  txn_date?: OptionalText;
  description?: OptionalText;
  txn_type?: OptionalText;
  amount?: OptionalText;
  channel?: OptionalText;
}

export interface RelationshipSummaryDetails {
  counts?: {
    savings_accounts?: number;
    fixed_deposits?: number;
    loans?: number;
    credit_cards?: number;
    debit_cards?: number;
  };
}

type ReadResultPayload =
  | {
      kind: "READ_RESULT";
      intent: IntentName.GET_SAVINGS_BALANCE;
      payload: SavingsBalanceDetails;
    }
  | {
      kind: "READ_RESULT";
      intent: IntentName.GET_FD_DETAILS;
      payload: FixedDepositDetails;
    }
  | {
      kind: "READ_RESULT";
      intent: IntentName.GET_LOAN_DETAILS;
      payload: LoanDetails;
    }
  | {
      kind: "READ_RESULT";
      intent: IntentName.GET_CREDIT_CARD_DETAILS;
      payload: CreditCardDetails;
    }
  | {
      kind: "READ_RESULT";
      intent: IntentName.GET_DEBIT_CARD_STATUS;
      payload: DebitCardDetails;
    }
  | {
      kind: "READ_RESULT";
      intent: IntentName.GET_LAST_5_TXNS;
      payload: TransactionDetails[];
    }
  | {
      kind: "READ_RESULT";
      intent: IntentName.GET_RELATIONSHIP_SUMMARY;
      payload: RelationshipSummaryDetails;
    };

export type FixedTemplatePayload =
  | { kind: "ACTION_FAILED"; reason?: string }
  | { kind: "ESCALATE"; department: Department }
  | { kind: "ABSTAIN"; escalate_suggestion?: boolean }
  | { kind: "REQUIRE_AUTH" }
  | {
      kind: "REQUIRE_CONFIRMATION";
      intent: IntentName.BLOCK_CARD | IntentName.UPDATE_CARD_CHANNEL | IntentName.LOG_DISPUTE_TICKET;
      card_category?: "DEBIT" | "CREDIT";
      card_last4?: string;
      block_type?: "TEMPORARY" | "PERMANENT";
      channel?: "ECOM" | "POS" | "ATM";
      channel_enabled?: boolean;
    }
  | {
      kind: "ASK_CLARIFICATION";
      field: string;
      options: { last4: string; label: string }[];
    }
  | { kind: "ACTION_VERIFIED_SUCCESS"; reference_id: string }
  | { kind: "READ_FAILED"; intent: IntentName; reason: string }
  | { kind: "CONFIRMATION_REJECTED" }
  | ReadResultPayload
  | {
      kind: "KB_ANSWER";
      content: string;
      sources: string[];
      requires_disclaimer?: boolean;
    }
  | {
      kind: "PRODUCT_RECOMMENDATION";
      content: string;
      sources: string[];
      requires_disclaimer: true;
    };

function safeText(value: OptionalText | undefined): string | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  const masked = redactNumericIdentifiers(String(value)).replace(
    /\d{5,}/gu,
    (digits) => `XXXX${digits.slice(-4)}`,
  );
  const privacy = enforceOutputPrivacy(masked);
  if (privacy.blocked) {
    throw new Error("Template data contains a prohibited credential request");
  }
  return privacy.text;
}

function safeAmount(value: OptionalText | undefined): string | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  const text = String(value);
  const privacy = enforceOutputPrivacy(text.startsWith("₹") ? text : `₹${text}`);
  if (privacy.blocked) {
    throw new Error("Template amount contains a prohibited credential request");
  }
  return privacy.text;
}

function lastFour(value: OptionalText | undefined): string | undefined {
  const digits = value === undefined || value === null
    ? ""
    : String(value).replace(/\D/gu, "");
  return digits.length >= 4 ? digits.slice(-4) : undefined;
}

function spokenReference(referenceId: string): string {
  const digitWords = [
    "zero",
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
  ];
  return referenceId.replace(/\d+/gu, (digits) =>
    [...digits].map((digit) => digitWords[Number(digit)]).join(" "),
  );
}

function words(
  language: ResponseLanguage,
  translations: Record<ResponseLanguage, string>,
): string {
  return translations[language];
}

function actionFailed(language: ResponseLanguage): string[] {
  return [
    words(language, {
      en: "I couldn't complete that request. Please try again or speak with support.",
      hi: "मैं यह अनुरोध पूरा नहीं कर सका/सकी। कृपया फिर कोशिश करें या सहायता से बात करें।",
      hinglish: "Main yeh request poori nahi kar saka/saki. Please phir try karein ya support se baat karein.",
    }),
  ];
}

function escalation(
  department: Department,
  language: ResponseLanguage,
): string[] {
  const departmentNames: Record<Department, Record<ResponseLanguage, string>> = {
    "Fraud Desk": {
      en: "the fraud team",
      hi: "फ्रॉड टीम",
      hinglish: "fraud team",
    },
    "Cards Team": {
      en: "the cards team",
      hi: "कार्ड टीम",
      hinglish: "cards team",
    },
    "Loans Team": {
      en: "the loans team",
      hi: "लोन टीम",
      hinglish: "loans team",
    },
    "General Support": {
      en: "general support",
      hi: "सामान्य सहायता टीम",
      hinglish: "general support",
    },
  };
  const team = departmentNames[department][language];
  return [
    words(language, {
      en: `I'll connect you with ${team} for help.`,
      hi: `मैं आपकी मदद के लिए आपको ${team} से जोड़ता/जोड़ती हूँ।`,
      hinglish: `Main madad ke liye aapko ${team} se connect karta/karti hoon.`,
    }),
  ];
}

function readFailed(language: ResponseLanguage): string[] {
  return [
    words(language, {
      en: "I couldn't retrieve those details right now. Please try again later.",
      hi: "मैं अभी ये जानकारी नहीं निकाल सका/सकी। कृपया बाद में फिर कोशिश करें।",
      hinglish: "Main abhi yeh details nahi nikaal saka/saki. Please baad mein phir try karein.",
    }),
  ];
}

function amountSentence(
  label: string,
  amount: OptionalText | undefined,
): string | undefined {
  const value = safeAmount(amount);
  return value ? `${label} ${value}` : undefined;
}

function readDetails(payload: ReadResultPayload, language: ResponseLanguage): string[] {
  switch (payload.intent) {
    case IntentName.GET_SAVINGS_BALANCE: {
      const data = payload.payload;
      const accountType = safeText(data.account_type);
      const last4 = lastFour(data.account_last4);
      const balance = amountSentence(
        language === "hi" ? "शेष राशि" : language === "hinglish" ? "balance" : "Balance",
        data.balance,
      );
      const account = [
        accountType,
        last4
          ? words(language, {
              en: `account ending in ${last4}`,
              hi: `${last4} पर समाप्त खाता`,
              hinglish: `${last4} par khatam hone wala account`,
            })
          : undefined,
      ].filter(Boolean).join(" ");
      const detail = [account, balance].filter(Boolean).join(": ");
      return detail
        ? [words(language, {
            en: `Your ${detail}.`,
            hi: `आपका ${detail}।`,
            hinglish: `Aapka ${detail}.`,
          })]
        : [words(language, {
            en: "I couldn't find the savings balance details.",
            hi: "मुझे बचत खाते की शेष राशि नहीं मिली।",
            hinglish: "Mujhe savings account ka balance nahi mila.",
          })];
    }
    case IntentName.GET_FD_DETAILS: {
      const data = payload.payload;
      const last4 = lastFour(data.account_last4);
      const fields = [
        amountSentence(language === "hi" ? "जमा राशि" : language === "hinglish" ? "deposit" : "Deposit", data.balance),
        safeText(data.interest_rate)
          ? `${language === "hi" ? "ब्याज दर" : language === "hinglish" ? "interest rate" : "Interest rate"} ${safeText(data.interest_rate)}%`
          : undefined,
        safeText(data.maturity_date)
          ? `${language === "hi" ? "परिपक्वता तारीख" : language === "hinglish" ? "maturity date" : "Maturity date"} ${safeText(data.maturity_date)}`
          : undefined,
        amountSentence(language === "hi" ? "परिपक्वता राशि" : language === "hinglish" ? "maturity amount" : "Maturity amount", data.maturity_amount),
      ].filter((field): field is string => Boolean(field));
      if (last4) {
        fields.unshift(words(language, {
          en: `FD ending in ${last4}`,
          hi: `${last4} पर समाप्त FD`,
          hinglish: `${last4} par khatam hone wali FD`,
        }));
      }
      return fields.length
        ? [words(language, {
            en: `Your fixed deposit details: ${fields.join("; ")}.`,
            hi: `आपकी सावधि जमा की जानकारी: ${fields.join("؛ ")}।`,
            hinglish: `Aapki fixed deposit details: ${fields.join("; ")}.`,
          })]
        : [words(language, {
            en: "I couldn't find fixed deposit details.",
            hi: "मुझे सावधि जमा की जानकारी नहीं मिली।",
            hinglish: "Mujhe fixed deposit details nahi mili.",
          })];
    }
    case IntentName.GET_LOAN_DETAILS: {
      const data = payload.payload;
      const fields = [
        safeText(data.loan_type),
        amountSentence(language === "hi" ? "बकाया" : language === "hinglish" ? "outstanding" : "Outstanding", data.outstanding),
        amountSentence(language === "hi" ? "EMI" : "EMI", data.emi_amount),
        safeText(data.emi_due_date)
          ? `${language === "hi" ? "EMI की तारीख" : language === "hinglish" ? "EMI due date" : "EMI due date"} ${safeText(data.emi_due_date)}`
          : undefined,
      ].filter((field): field is string => Boolean(field));
      return fields.length
        ? [words(language, {
            en: `Your loan details: ${fields.join("; ")}.`,
            hi: `आपके लोन की जानकारी: ${fields.join("؛ ")}।`,
            hinglish: `Aapke loan ki details: ${fields.join("; ")}.`,
          })]
        : [words(language, {
            en: "I couldn't find loan details.",
            hi: "मुझे लोन की जानकारी नहीं मिली।",
            hinglish: "Mujhe loan details nahi mili.",
          })];
    }
    case IntentName.GET_CREDIT_CARD_DETAILS: {
      const data = payload.payload;
      const last4 = lastFour(data.last4);
      const fields = [
        last4
          ? words(language, {
              en: `card ending in ${last4}`,
              hi: `${last4} पर समाप्त कार्ड`,
              hinglish: `${last4} par khatam hone wala card`,
            })
          : undefined,
        amountSentence(language === "hi" ? "बकाया" : language === "hinglish" ? "outstanding" : "Outstanding", data.outstanding),
        amountSentence(language === "hi" ? "सीमा" : language === "hinglish" ? "limit" : "Limit", data.limit),
        safeText(data.due_date)
          ? `${language === "hi" ? "देय तारीख" : language === "hinglish" ? "due date" : "Due date"} ${safeText(data.due_date)}`
          : undefined,
      ].filter((field): field is string => Boolean(field));
      return fields.length
        ? [words(language, {
            en: `Your credit card details: ${fields.join("; ")}.`,
            hi: `आपके क्रेडिट कार्ड की जानकारी: ${fields.join("؛ ")}।`,
            hinglish: `Aapke credit card ki details: ${fields.join("; ")}.`,
          })]
        : [words(language, {
            en: "I couldn't find credit card details.",
            hi: "मुझे क्रेडिट कार्ड की जानकारी नहीं मिली।",
            hinglish: "Mujhe credit card details nahi mili.",
          })];
    }
    case IntentName.GET_DEBIT_CARD_STATUS: {
      const data = payload.payload;
      const card = lastFour(data.card_last4);
      const status = (value: boolean | null | undefined, label: string) =>
        value === undefined || value === null
          ? undefined
          : `${label} ${value ? "on" : "off"}`;
      const enabled = [
        status(data.ecom_enabled, "ECOM"),
        status(data.pos_enabled, "POS"),
        status(data.atm_enabled, "ATM"),
      ].filter((value): value is string => Boolean(value));
      const blocked =
        data.perm_blocked === true
          ? words(language, {
              en: "permanently blocked",
              hi: "स्थायी रूप से ब्लॉक",
              hinglish: "permanently blocked",
            })
          : data.temp_blocked === true
            ? words(language, {
                en: "temporarily blocked",
                hi: "अस्थायी रूप से ब्लॉक",
                hinglish: "temporarily blocked",
              })
            : words(language, {
                en: "not blocked",
                hi: "ब्लॉक नहीं है",
                hinglish: "blocked nahi hai",
              });
      const detail = [
        card
          ? words(language, {
              en: `Debit card ending in ${card}`,
              hi: `${card} पर समाप्त डेबिट कार्ड`,
              hinglish: `${card} par khatam hone wala debit card`,
            })
          : undefined,
        blocked,
        enabled.length ? enabled.join(", ") : undefined,
      ].filter(Boolean).join("; ");
      return [words(language, {
        en: `Your card status: ${detail}.`,
        hi: `आपके कार्ड की स्थिति: ${detail}।`,
        hinglish: `Aapke card ka status: ${detail}.`,
      })];
    }
    case IntentName.GET_LAST_5_TXNS: {
      const entries = payload.payload.slice(0, 5).map((transaction) => {
        const date = safeText(transaction.txn_date);
        const description = safeText(transaction.description);
        const type = safeText(transaction.txn_type);
        const amount = safeAmount(transaction.amount);
        return [date, description ?? type, amount].filter(Boolean).join(", ");
      }).filter(Boolean);
      if (entries.length === 0) {
        return [words(language, {
          en: "I couldn't find recent transactions.",
          hi: "मुझे हाल के लेन-देन नहीं मिले।",
          hinglish: "Mujhe recent transactions nahi mile.",
        })];
      }
      return [words(language, {
        en: `Your latest transactions are: ${entries.join("; ")}.`,
        hi: `आपके हाल के लेन-देन हैं: ${entries.join("; ")}।`,
        hinglish: `Aapke latest transactions hain: ${entries.join("; ")}.`,
      })];
    }
    case IntentName.GET_RELATIONSHIP_SUMMARY: {
      const counts = payload.payload.counts ?? {};
      const count = (value: number | undefined) =>
        typeof value === "number" && Number.isSafeInteger(value) && value >= 0
          ? String(value)
          : "0";
      return [words(language, {
        en: `You have ${count(counts.savings_accounts)} savings accounts, ${count(counts.fixed_deposits)} fixed deposits, ${count(counts.loans)} loans, ${count(counts.credit_cards)} credit cards, and ${count(counts.debit_cards)} debit cards.`,
        hi: `आपके पास ${count(counts.savings_accounts)} बचत खाते, ${count(counts.fixed_deposits)} सावधि जमा, ${count(counts.loans)} लोन, ${count(counts.credit_cards)} क्रेडिट कार्ड और ${count(counts.debit_cards)} डेबिट कार्ड हैं।`,
        hinglish: `Aapke paas ${count(counts.savings_accounts)} savings accounts, ${count(counts.fixed_deposits)} fixed deposits, ${count(counts.loans)} loans, ${count(counts.credit_cards)} credit cards, aur ${count(counts.debit_cards)} debit cards hain.`,
      })];
    }
  }
}

function clarification(
  payload: Extract<FixedTemplatePayload, { kind: "ASK_CLARIFICATION" }>,
  language: ResponseLanguage,
): string[] {
  const choices = payload.options
    .map((option) => {
      const last4 = lastFour(option.last4);
      const label = safeText(option.label);
      return [label, last4 ? `ending in ${last4}` : undefined]
        .filter(Boolean)
        .join(" ");
    })
    .filter(Boolean);
  const options = choices.length ? ` ${choices.join(" or ")}` : "";
  return [words(language, {
    en: `I found more than one matching item.${options} Which one do you mean?`,
    hi: `मुझे एक से अधिक विकल्प मिले।${options} आप किसकी बात कर रहे हैं?`,
    hinglish: `Mujhe ek se zyada options mile.${options} Aap kiski baat kar rahe hain?`,
  })];
}

function confirmation(
  payload: Extract<FixedTemplatePayload, { kind: "REQUIRE_CONFIRMATION" }>,
  language: ResponseLanguage,
): string[] {
  const card = lastFour(payload.card_last4);
  const target = card
    ? words(language, {
        en: `card ending in ${card}`,
        hi: `${card} पर समाप्त कार्ड`,
        hinglish: `${card} par khatam hone wala card`,
      })
    : words(language, {
        en: "your card",
        hi: "आपका कार्ड",
        hinglish: "aapka card",
      });

  if (payload.intent === IntentName.BLOCK_CARD) {
    const category = payload.card_category === "CREDIT" ? "credit" : "debit";
    const blockType = payload.block_type === "PERMANENT" ? "permanent" : "temporary";
    return [words(language, {
      en: `Please confirm the ${blockType} block for your ${category} ${target}.`,
      hi: `कृपया अपने ${category} ${target} को ${blockType} ब्लॉक करने की पुष्टि करें।`,
      hinglish: `Please apne ${category} ${target} ko ${blockType} block karne ki confirmation dein.`,
    })];
  }
  if (payload.intent === IntentName.UPDATE_CARD_CHANNEL) {
    const channel = payload.channel ?? "ECOM";
    const enabled = payload.channel_enabled === true;
    return [words(language, {
      en: `Please confirm ${enabled ? "enabling" : "disabling"} ${channel} for your ${target}.`,
      hi: `कृपया अपने ${target} के लिए ${channel} ${enabled ? "चालू" : "बंद"} करने की पुष्टि करें।`,
      hinglish: `Please apne ${target} ke liye ${channel} ${enabled ? "enable" : "disable"} karne ki confirmation dein.`,
    })];
  }
  return [words(language, {
    en: "Please confirm that you want me to create a dispute ticket.",
    hi: "कृपया विवाद का टिकट बनाने की पुष्टि करें।",
    hinglish: "Please dispute ticket banane ki confirmation dein.",
  })];
}

function fixedTemplate(
  payload: Exclude<FixedTemplatePayload, { kind: "KB_ANSWER" | "PRODUCT_RECOMMENDATION" }>,
  language: ResponseLanguage,
): string[] {
  switch (payload.kind) {
    case "ACTION_FAILED":
      return actionFailed(language);
    case "ESCALATE":
      return escalation(payload.department, language);
    case "ABSTAIN":
      return [words(language, {
        en: payload.escalate_suggestion === false
          ? "I don't have enough reliable information to answer."
          : "I don't have enough reliable information to answer, so I'll connect you with support.",
        hi: payload.escalate_suggestion === false
          ? "मेरे पास भरोसेमंद उत्तर देने के लिए पर्याप्त जानकारी नहीं है।"
          : "मेरे पास भरोसेमंद उत्तर देने के लिए पर्याप्त जानकारी नहीं है, इसलिए मैं आपको सहायता टीम से जोड़ता/जोड़ती हूँ।",
        hinglish: payload.escalate_suggestion === false
          ? "Mere paas bharosemand jawab dene ke liye kaafi information nahi hai."
          : "Mere paas bharosemand jawab dene ke liye kaafi information nahi hai, isliye main aapko support se connect karta/karti hoon.",
      })];
    case "REQUIRE_AUTH":
      return [words(language, {
        en: "Please verify your identity before I access account details.",
        hi: "खाते की जानकारी देखने से पहले कृपया अपनी पहचान सत्यापित करें।",
        hinglish: "Account details dekhne se pehle please apni identity verify karein.",
      })];
    case "REQUIRE_CONFIRMATION":
      return confirmation(payload, language);
    case "ASK_CLARIFICATION":
      return clarification(payload, language);
    case "ACTION_VERIFIED_SUCCESS": {
      const reference = spokenReference(payload.reference_id);
      return [words(language, {
        en: `Your request is complete. Reference ID: ${reference}.`,
        hi: `आपका अनुरोध पूरा हुआ। संदर्भ आईडी: ${reference}।`,
        hinglish: `Aapka request poora hua. Reference ID: ${reference}.`,
      })];
    }
    case "READ_FAILED":
      return readFailed(language);
    case "CONFIRMATION_REJECTED":
      return [words(language, {
        en: "The action was not carried out.",
        hi: "यह कार्रवाई नहीं की गई।",
        hinglish: "Yeh action nahi kiya gaya.",
      })];
    case "READ_RESULT":
      return readDetails(payload, language);
  }
}

export function renderFixedTemplate(
  payload: FixedTemplatePayload,
  language: ResponseLanguage,
): string[] | null {
  if (payload.kind === "KB_ANSWER" || payload.kind === "PRODUCT_RECOMMENDATION") {
    return null;
  }
  return fixedTemplate(payload, language);
}
