import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { appendAuditEvent } from "../audit/auditService";
import { findByMobile } from "../mockBank/bankService";
import { maskLast4 } from "../mockBank/types";
import { redis } from "../db/redis";
import {
  getState,
  isAuthValid,
  saveState,
  type CallSessionState,
} from "./sessionStore";

const OTP_TTL_SECONDS = 180;
const RATE_LIMIT_TTL_SECONDS = 15 * 60;
const RATE_LIMIT_MAX_REQUESTS = 3;
const MAX_OTP_FAILURES = 3;
const LOCKOUT_TTL_SECONDS = 15 * 60;
const OTP_FORMAT = /^\d{6}$/;
const FALLBACK_OTP_HASH = Buffer.alloc(32);

const mobileSchema = z.string().trim().min(1).max(64);
const ipAddressSchema = z.string().trim().min(1).max(128);
const customerIdentitySchema = z.object({
  cif_id: z.string(),
  full_name: z.string(),
  mobile_last4: z.string(),
});

export interface SimulatedAuthInitiationResult {
  otp_sent: boolean;
  demo_otp_for_modal: string | null;
  masked_mobile: string;
}

export type SimulatedOtpVerificationResult =
  | { verified: true }
  | { verified: false; escalate?: "General Support" };

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function otpKey(interactionId: string): string {
  return `otp:${interactionId}`;
}

function identityKey(interactionId: string): string {
  return `otp:identity:${interactionId}`;
}

function unknownCustomerKey(interactionId: string): string {
  return `otp:unknown:${interactionId}`;
}

function lockoutKey(interactionId: string): string {
  return `otp:lockout:${interactionId}`;
}

function failureCountKey(interactionId: string): string {
  return `otp:failures:${interactionId}`;
}

function maskedMobile(mobile: string, last4?: string): string {
  const suffix = (last4 ?? mobile.replace(/\D/g, "").slice(-4)).slice(-4);
  return maskLast4(suffix.padStart(4, "X"));
}

async function consumeRateLimit(key: string): Promise<boolean> {
  const initialized = await redis.set(
    key,
    "1",
    "EX",
    RATE_LIMIT_TTL_SECONDS,
    "NX",
  );
  if (initialized === "OK") {
    return true;
  }
  const count = await redis.incr(key);
  if (count === 1) {
    await redis.expire(key, RATE_LIMIT_TTL_SECONDS);
  }
  return count <= RATE_LIMIT_MAX_REQUESTS;
}

function auditInitiation(
  interactionId: string,
  result: SimulatedAuthInitiationResult,
  reason?: string,
): Promise<void> {
  return appendAuditEvent(interactionId, {
    type: "AUTH_INITIATED",
    payload: {
      otp_sent: result.otp_sent,
      masked_mobile: result.masked_mobile,
      ...(reason ? { reason } : {}),
    },
  });
}

async function requireSession(interactionId: string): Promise<CallSessionState> {
  const state = await getState(interactionId);
  if (!state) {
    throw new Error("CALL_SESSION_NOT_FOUND");
  }
  return state;
}

async function failOtp(
  interactionId: string,
  state: CallSessionState,
  reason: string,
): Promise<SimulatedOtpVerificationResult> {
  const failureCount = await redis.incr(failureCountKey(interactionId));
  if (failureCount === 1) {
    await redis.expire(failureCountKey(interactionId), LOCKOUT_TTL_SECONDS);
  }
  const otpFailures = Math.min(
    Math.max(state.otp_failures + 1, failureCount),
    MAX_OTP_FAILURES,
  );
  await saveState({ ...state, otp_failures: otpFailures });
  await appendAuditEvent(interactionId, {
    type: "AUTH_FAILED",
    payload: { reason, otp_failures: otpFailures },
  });

  if (otpFailures < MAX_OTP_FAILURES) {
    return { verified: false };
  }

  await redis.set(
    lockoutKey(interactionId),
    "1",
    "EX",
    LOCKOUT_TTL_SECONDS,
  );
  await redis.del(
    otpKey(interactionId),
    identityKey(interactionId),
    unknownCustomerKey(interactionId),
  );
  await appendAuditEvent(interactionId, {
    type: "ESCALATED",
    payload: { destination: "General Support", reason: "OTP_FAILURE_LIMIT" },
  });
  return { verified: false, escalate: "General Support" };
}

export async function initiateSimulatedAuth(
  interactionId: string,
  mobile: string,
  ipAddress = "unknown",
): Promise<SimulatedAuthInitiationResult> {
  const validatedMobile = mobileSchema.parse(mobile);
  const normalizedMobile = validatedMobile.replace(/\D/g, "");
  const normalizedIp = ipAddressSchema.parse(ipAddress);
  const masked = maskedMobile(normalizedMobile);
  const blockedResult: SimulatedAuthInitiationResult = {
    otp_sent: false,
    demo_otp_for_modal: null,
    masked_mobile: masked,
  };

  const state = await getState(interactionId);
  const isLockedOut =
    state?.otp_failures !== undefined &&
    state.otp_failures >= MAX_OTP_FAILURES;
  if ((await redis.get(lockoutKey(interactionId))) || isLockedOut) {
    await auditInitiation(interactionId, blockedResult, "LOCKED_OUT");
    return blockedResult;
  }

  const mobileRateKey = `otp:rate:mobile:${sha256(normalizedMobile)}`;
  const ipRateKey = `otp:rate:ip:${sha256(normalizedIp)}`;
  const [mobileAllowed, ipAllowed] = await Promise.all([
    consumeRateLimit(mobileRateKey),
    consumeRateLimit(ipRateKey),
  ]);
  if (!mobileAllowed || !ipAllowed) {
    await auditInitiation(interactionId, blockedResult, "RATE_LIMITED");
    return blockedResult;
  }

  const lookup = await findByMobile(validatedMobile);
  const identity =
    "data" in lookup ? customerIdentitySchema.parse(lookup.data) : null;
  const otp = randomInt(0, 1_000_000).toString().padStart(6, "0");

  await redis.set(otpKey(interactionId), sha256(otp), "EX", OTP_TTL_SECONDS);
  await redis.set(
    identityKey(interactionId),
    JSON.stringify(identity),
    "EX",
    OTP_TTL_SECONDS,
  );
  if (identity) {
    await redis.del(unknownCustomerKey(interactionId));
  } else {
    await redis.set(
      unknownCustomerKey(interactionId),
      "1",
      "EX",
      OTP_TTL_SECONDS,
    );
  }

  const result: SimulatedAuthInitiationResult = {
    otp_sent: true,
    demo_otp_for_modal: otp,
    masked_mobile: maskedMobile(mobile, identity?.mobile_last4),
  };
  await auditInitiation(interactionId, result);
  return result;
}

export async function verifySimulatedOtp(
  interactionId: string,
  enteredOtp: string,
): Promise<SimulatedOtpVerificationResult> {
  const state = await requireSession(interactionId);
  if (isAuthValid(state)) {
    return { verified: true };
  }
  const parsedOtp = z.string().max(64).safeParse(enteredOtp);
  const otp = parsedOtp.success ? parsedOtp.data : "";
  const storedHash = await redis.get(otpKey(interactionId));
  const candidateHash = createHash("sha256").update(otp).digest();
  const expectedHash =
    storedHash && /^[a-f\d]{64}$/i.test(storedHash)
      ? Buffer.from(storedHash, "hex")
      : FALLBACK_OTP_HASH;
  const hashMatches = timingSafeEqual(expectedHash, candidateHash);
  const formatMatches = OTP_FORMAT.test(otp);
  const lockedOut =
    state.otp_failures >= MAX_OTP_FAILURES ||
    (await redis.get(lockoutKey(interactionId))) !== null;

  if (lockedOut) {
    return failOtp(interactionId, state, "LOCKED_OUT");
  }
  if (!storedHash || !hashMatches || !formatMatches) {
    return failOtp(interactionId, state, "INVALID_OTP");
  }

  const identityValue = await redis.get(identityKey(interactionId));
  const isUnknownCustomer =
    (await redis.get(unknownCustomerKey(interactionId))) !== null;
  if (!identityValue || isUnknownCustomer) {
    return failOtp(interactionId, state, "INVALID_OTP");
  }
  const identity = customerIdentitySchema.parse(JSON.parse(identityValue));

  await saveState({
    ...state,
    auth_verified: true,
    auth_expires_at: Date.now() + 300_000,
    cif_id: identity.cif_id,
    customer_name: identity.full_name,
    mobile_last4: identity.mobile_last4,
    otp_failures: 0,
  });
  await redis.del(
    otpKey(interactionId),
    identityKey(interactionId),
    unknownCustomerKey(interactionId),
    failureCountKey(interactionId),
    lockoutKey(interactionId),
  );
  await appendAuditEvent(interactionId, {
    type: "AUTH_VERIFIED",
    payload: { auth_verified: true },
  });
  return { verified: true };
}
