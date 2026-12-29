import { z } from "zod";
import { IntentName } from "../policy/tierPolicy";

export const intentEntitiesSchema = z
  .object({
    account_last4: z.string().regex(/^\d{4}$/).optional(),
    card_category: z.enum(["DEBIT", "CREDIT"]).optional(),
    card_last4: z.string().regex(/^\d{4}$/).optional(),
    block_type: z.enum(["TEMPORARY", "PERMANENT"]).optional(),
    channel: z.enum(["ECOM", "POS", "ATM"]).optional(),
    channel_enabled: z.boolean().optional(),
    product_topic: z.string().trim().min(1).max(200).optional(),
    is_confirmation: z.boolean().optional(),
    dispute_amount: z.number().nonnegative().optional(),
    dispute_desc: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

export const intentExtractionSchema = z
  .object({
    intent: z.nativeEnum(IntentName),
    language: z.enum(["en", "hi", "hinglish"]),
    entities: intentEntitiesSchema,
    self_corrected: z.boolean(),
    sentiment: z.enum(["NEUTRAL", "FRUSTRATED", "DISTRESSED"]),
    low_confidence: z.literal(true).optional(),
  })
  .strict();

export type IntentEntities = z.infer<typeof intentEntitiesSchema>;
export type IntentExtraction = z.infer<typeof intentExtractionSchema>;

const nullableString = {
  type: ["string", "null"],
} as const;
const nullableBoolean = {
  type: ["boolean", "null"],
} as const;

export const INTENT_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    intent: {
      type: "string",
      enum: Object.values(IntentName),
    },
    language: {
      type: "string",
      enum: ["en", "hi", "hinglish"],
    },
    entities: {
      type: "object",
      additionalProperties: false,
      properties: {
        account_last4: nullableString,
        card_category: {
          type: ["string", "null"],
          enum: ["DEBIT", "CREDIT", null],
        },
        card_last4: nullableString,
        block_type: {
          type: ["string", "null"],
          enum: ["TEMPORARY", "PERMANENT", null],
        },
        channel: {
          type: ["string", "null"],
          enum: ["ECOM", "POS", "ATM", null],
        },
        channel_enabled: nullableBoolean,
        product_topic: nullableString,
        is_confirmation: nullableBoolean,
        dispute_amount: {
          type: ["number", "null"],
        },
        dispute_desc: nullableString,
      },
      required: [
        "account_last4",
        "card_category",
        "card_last4",
        "block_type",
        "channel",
        "channel_enabled",
        "product_topic",
        "is_confirmation",
        "dispute_amount",
        "dispute_desc",
      ],
    },
    self_corrected: { type: "boolean" },
    sentiment: {
      type: "string",
      enum: ["NEUTRAL", "FRUSTRATED", "DISTRESSED"],
    },
  },
  required: ["intent", "language", "entities", "self_corrected", "sentiment"],
} as const;

export const VERBAL_RESPONSE_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    spoken_response: { type: "string" },
  },
  required: ["spoken_response"],
} as const;
