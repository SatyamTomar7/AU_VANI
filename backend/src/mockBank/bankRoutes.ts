import { timingSafeEqual } from "node:crypto";
import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { env } from "../config/env";
import {
  blockCard,
  createDisputeTicket,
  findByMobile,
  getCreditCardDetails,
  getDebitCardStatus,
  getFdDetails,
  getLast5Transactions,
  getLoanDetails,
  getRelationshipSummary,
  getSavingsBalance,
  updateCardChannel,
} from "./bankService";
import { InvalidRequestIdError } from "./idempotency";
import { INTEGRATION_MODE } from "./types";

const requestIdSchema = z.string().uuid();
const cifSchema = z.string().min(1).max(128);
const last4Schema = z.string().regex(/^\d{4}$/);
const cardCategorySchema = z.enum(["DEBIT", "CREDIT"]);

function isAuthorized(request: Request): boolean {
  const supplied = request.header("X-Bank-Internal-Secret");
  if (!supplied) {
    return false;
  }
  const expectedBuffer = Buffer.from(env.BANK_INTERNAL_SECRET);
  const suppliedBuffer = Buffer.from(supplied);
  return (
    expectedBuffer.length === suppliedBuffer.length &&
    timingSafeEqual(expectedBuffer, suppliedBuffer)
  );
}

function asyncRoute(
  handler: (request: Request, response: Response) => Promise<void>,
) {
  return (request: Request, response: Response, next: NextFunction) => {
    void handler(request, response).catch(next);
  };
}

function sendValidationError(response: Response, message: string): void {
  response.status(400).json({
    integration_mode: INTEGRATION_MODE,
    error: message,
  });
}

function resolveRequestId(
  bodyRequestId: string | undefined,
  headerRequestId: string | undefined,
): string | undefined {
  const candidate = bodyRequestId ?? headerRequestId;
  if (!candidate || !requestIdSchema.safeParse(candidate).success) {
    return undefined;
  }
  return candidate;
}

const readCifSchema = z.object({ cif_id: cifSchema });
const savingsSchema = readCifSchema.extend({
  account_last4: last4Schema.optional(),
});
const debitStatusSchema = readCifSchema.extend({
  card_last4: last4Schema.optional(),
});
const mobileSchema = z.object({ mobile: z.string().min(1).max(32) });

const blockSchema = z.object({
  cif_id: cifSchema,
  card_category: cardCategorySchema,
  card_last4: last4Schema,
  block_type: z.enum(["TEMPORARY", "PERMANENT"]),
  request_id: requestIdSchema.optional(),
});

const channelSchema = z.object({
  cif_id: cifSchema,
  card_category: cardCategorySchema,
  card_last4: last4Schema,
  channel: z.enum(["ECOM", "POS", "ATM"]),
  enabled: z.boolean(),
  request_id: requestIdSchema.optional(),
});

const disputeSchema = z.object({
  cif_id: cifSchema,
  interaction_id: requestIdSchema,
  txn_reference: z.string().max(256).optional(),
  amount: z.number().finite().nonnegative().optional(),
  description: z.string().min(1).max(2000),
  request_id: requestIdSchema.optional(),
});

export const bankRoutes = Router();

bankRoutes.use((request, response, next) => {
  if (!isAuthorized(request)) {
    response.status(401).json({
      integration_mode: INTEGRATION_MODE,
      error: "UNAUTHORIZED",
    });
    return;
  }
  next();
});

bankRoutes.post(
  "/customers/by-mobile",
  asyncRoute(async (request, response) => {
    const parsed = mobileSchema.safeParse(request.body);
    if (!parsed.success) {
      sendValidationError(response, "INVALID_REQUEST");
      return;
    }
    response.json(await findByMobile(parsed.data.mobile));
  }),
);

bankRoutes.post(
  "/savings/balance",
  asyncRoute(async (request, response) => {
    const parsed = savingsSchema.safeParse(request.body);
    if (!parsed.success) {
      sendValidationError(response, "INVALID_REQUEST");
      return;
    }
    response.json(
      await getSavingsBalance(
        parsed.data.cif_id,
        parsed.data.account_last4,
      ),
    );
  }),
);

bankRoutes.post(
  "/fixed-deposit",
  asyncRoute(async (request, response) => {
    const parsed = readCifSchema.safeParse(request.body);
    if (!parsed.success) {
      sendValidationError(response, "INVALID_REQUEST");
      return;
    }
    response.json(await getFdDetails(parsed.data.cif_id));
  }),
);

bankRoutes.post(
  "/loan",
  asyncRoute(async (request, response) => {
    const parsed = readCifSchema.safeParse(request.body);
    if (!parsed.success) {
      sendValidationError(response, "INVALID_REQUEST");
      return;
    }
    response.json(await getLoanDetails(parsed.data.cif_id));
  }),
);

bankRoutes.post(
  "/credit-card",
  asyncRoute(async (request, response) => {
    const parsed = readCifSchema.safeParse(request.body);
    if (!parsed.success) {
      sendValidationError(response, "INVALID_REQUEST");
      return;
    }
    response.json(await getCreditCardDetails(parsed.data.cif_id));
  }),
);

bankRoutes.post(
  "/debit-card/status",
  asyncRoute(async (request, response) => {
    const parsed = debitStatusSchema.safeParse(request.body);
    if (!parsed.success) {
      sendValidationError(response, "INVALID_REQUEST");
      return;
    }
    response.json(
      await getDebitCardStatus(
        parsed.data.cif_id,
        parsed.data.card_last4,
      ),
    );
  }),
);

bankRoutes.post(
  "/transactions/last5",
  asyncRoute(async (request, response) => {
    const parsed = savingsSchema.safeParse(request.body);
    if (!parsed.success) {
      sendValidationError(response, "INVALID_REQUEST");
      return;
    }
    response.json(
      await getLast5Transactions(
        parsed.data.cif_id,
        parsed.data.account_last4,
      ),
    );
  }),
);

bankRoutes.post(
  "/relationship",
  asyncRoute(async (request, response) => {
    const parsed = readCifSchema.safeParse(request.body);
    if (!parsed.success) {
      sendValidationError(response, "INVALID_REQUEST");
      return;
    }
    response.json(await getRelationshipSummary(parsed.data.cif_id));
  }),
);

bankRoutes.post(
  "/cards/block",
  asyncRoute(async (request, response) => {
    const parsed = blockSchema.safeParse(request.body);
    if (!parsed.success) {
      sendValidationError(response, "INVALID_REQUEST");
      return;
    }
    const requestId = resolveRequestId(
      parsed.data.request_id,
      request.header("X-Request-Id"),
    );
    if (!requestId) {
      sendValidationError(response, "INVALID_REQUEST_ID");
      return;
    }
    const result = await blockCard({
      cifId: parsed.data.cif_id,
      cardCategory: parsed.data.card_category,
      cardLast4: parsed.data.card_last4,
      blockType: parsed.data.block_type,
      requestId,
    });
    response.status(result.http_status).json(result);
  }),
);

bankRoutes.post(
  "/cards/channel",
  asyncRoute(async (request, response) => {
    const parsed = channelSchema.safeParse(request.body);
    if (!parsed.success) {
      sendValidationError(response, "INVALID_REQUEST");
      return;
    }
    const requestId = resolveRequestId(
      parsed.data.request_id,
      request.header("X-Request-Id"),
    );
    if (!requestId) {
      sendValidationError(response, "INVALID_REQUEST_ID");
      return;
    }
    const result = await updateCardChannel({
      cifId: parsed.data.cif_id,
      cardCategory: parsed.data.card_category,
      cardLast4: parsed.data.card_last4,
      channel: parsed.data.channel,
      enabled: parsed.data.enabled,
      requestId,
    });
    response.status(result.http_status).json(result);
  }),
);

bankRoutes.post(
  "/disputes",
  asyncRoute(async (request, response) => {
    const parsed = disputeSchema.safeParse(request.body);
    if (!parsed.success) {
      sendValidationError(response, "INVALID_REQUEST");
      return;
    }
    const requestId = resolveRequestId(
      parsed.data.request_id,
      request.header("X-Request-Id"),
    );
    if (!requestId) {
      sendValidationError(response, "INVALID_REQUEST_ID");
      return;
    }
    const result = await createDisputeTicket({
      cifId: parsed.data.cif_id,
      interactionId: parsed.data.interaction_id,
      txnReference: parsed.data.txn_reference,
      amount: parsed.data.amount,
      description: parsed.data.description,
      requestId,
    });
    response.status(result.http_status).json(result);
  }),
);

bankRoutes.use(
  (
    error: unknown,
    _request: Request,
    response: Response,
    _next: NextFunction,
  ) => {
    if (error instanceof InvalidRequestIdError) {
      response.status(error.httpStatus).json({
        integration_mode: INTEGRATION_MODE,
        error: error.message,
      });
      return;
    }
    response.status(500).json({
      integration_mode: INTEGRATION_MODE,
      error: "BANK_SERVICE_ERROR",
    });
  },
);
