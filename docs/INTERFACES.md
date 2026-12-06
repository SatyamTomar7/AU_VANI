# Exported Interfaces

## Bank data scripts

- `backend/src/scripts/ingestBankData.ts` — `export async function ingestBankData(): Promise<void>`
- `backend/src/scripts/seedDemoCustomers.ts` — `export async function seedDemoCustomers(): Promise<void>`

## Mock bank

- `backend/src/mockBank/types.ts` — `export const INTEGRATION_MODE: "SIMULATED_BANK_INTEGRATION"`
- `backend/src/mockBank/types.ts` — `export type BankWriteResult = { status: "SUCCESS" | "FAILED"; reference_id: string; integration_mode: "SIMULATED_BANK_INTEGRATION"; http_status: number; data?: Record<string, unknown>; error?: string }`
- `backend/src/mockBank/types.ts` — `export type BankReadResult<T> = { integration_mode: "SIMULATED_BANK_INTEGRATION"; data: T } | { integration_mode: "SIMULATED_BANK_INTEGRATION"; error: string } | (ClarificationNeeded & { integration_mode: "SIMULATED_BANK_INTEGRATION" })`
- `backend/src/mockBank/types.ts` — `export type ClarificationNeeded = { needs_clarification: true; field: string; options: { last4: string; label: string }[] }`
- `backend/src/mockBank/types.ts` — `export function maskLast4(num: string): string`
- `backend/src/mockBank/types.ts` — `export function redactNumericIdentifiers(value: string): string`
- `backend/src/mockBank/idempotency.ts` — `export class InvalidRequestIdError extends Error { readonly httpStatus: 400 }`
- `backend/src/mockBank/idempotency.ts` — `export async function runIdempotent(cifId: string, action: string, requestId: string, fn: () => Promise<BankWriteResult>): Promise<BankWriteResult>`
- `backend/src/mockBank/bankService.ts` — `export async function findByMobile(mobile: string): Promise<BankReadResult<{ cif_id: string; full_name: string; mobile_last4: string }>>`
- `backend/src/mockBank/bankService.ts` — `export async function getSavingsBalance(cifId: string, accountLast4?: string): Promise<BankReadResult<{ account_last4: string; account_type: string | null; balance: string | null }>>`
- `backend/src/mockBank/bankService.ts` — `export async function getFdDetails(cifId: string): Promise<BankReadResult<Record<string, unknown>>>`
- `backend/src/mockBank/bankService.ts` — `export async function getLoanDetails(cifId: string): Promise<BankReadResult<Record<string, unknown>>>`
- `backend/src/mockBank/bankService.ts` — `export async function getCreditCardDetails(cifId: string): Promise<BankReadResult<Record<string, unknown>>>`
- `backend/src/mockBank/bankService.ts` — `export async function getDebitCardStatus(cifId: string, cardLast4?: string): Promise<BankReadResult<Record<string, unknown>>>`
- `backend/src/mockBank/bankService.ts` — `export async function getLast5Transactions(cifId: string, accountLast4?: string): Promise<BankReadResult<Record<string, unknown>[]>>`
- `backend/src/mockBank/bankService.ts` — `export async function getRelationshipSummary(cifId: string): Promise<BankReadResult<Record<string, unknown>>>`
- `backend/src/mockBank/bankService.ts` — `export async function blockCard(input: BlockCardInput): Promise<BankWriteResult>`
- `backend/src/mockBank/bankService.ts` — `export async function updateCardChannel(input: UpdateCardChannelInput): Promise<BankWriteResult>`
- `backend/src/mockBank/bankService.ts` — `export async function createDisputeTicket(input: CreateDisputeTicketInput): Promise<BankWriteResult>`
- `backend/src/mockBank/bankService.ts` — `export type CardCategory = "DEBIT" | "CREDIT"; export type BlockType = "TEMPORARY" | "PERMANENT"; export type CardChannel = "ECOM" | "POS" | "ATM"`
- `backend/src/mockBank/bankService.ts` — `export interface BlockCardInput { cifId: string; cardCategory: CardCategory; cardLast4: string; blockType: BlockType; requestId: string }`
- `backend/src/mockBank/bankService.ts` — `export interface UpdateCardChannelInput { cifId: string; cardCategory: CardCategory; cardLast4: string; channel: CardChannel; enabled: boolean; requestId: string }`
- `backend/src/mockBank/bankService.ts` — `export interface CreateDisputeTicketInput { cifId: string; interactionId: string; txnReference?: string; amount?: number; description: string; requestId: string }`
- `backend/src/mockBank/bankClient.ts` — `export const bankClient: { blockCard(input: BlockCardInput): Promise<BankWriteResult>; updateCardChannel(input: UpdateCardChannelInput): Promise<BankWriteResult>; createDisputeTicket(input: CreateDisputeTicketInput): Promise<BankWriteResult> }`
- `backend/src/mockBank/bankRoutes.ts` — `export const bankRoutes: Express.Router`, mounted at `/api/mock-bank`; authenticated with `X-Bank-Internal-Secret`

## Audit and policy

- `backend/src/audit/eventTypes.ts` — `export const AUDIT_EVENT_TYPES: readonly ["INTENT_DETECTED", "PII_REDACTED", "AUTH_INITIATED", "AUTH_VERIFIED", "AUTH_FAILED", "CLARIFICATION_ASKED", "CONFIRMATION_REQUESTED", "CONFIRMATION_RECEIVED", "CONFIRMATION_REJECTED", "MOCK_API_CALLED", "ACTION_VERIFIED_SUCCESS", "ACTION_FAILED", "POLICY_HARD_BLOCK", "KB_ABSTENTION", "LATENCY_METRICS", "ESCALATED", "CALL_CLOSED"]`
- `backend/src/audit/eventTypes.ts` — `export type AuditEventType = (typeof AUDIT_EVENT_TYPES)[number]`
- `backend/src/audit/auditService.ts` — `export async function startAuditRecord(interactionId: string, language: "en" | "hi" | "hinglish"): Promise<void>`
- `backend/src/audit/auditService.ts` — `export async function appendAuditEvent(interactionId: string, event: { type: AuditEventType; payload: Record<string, unknown> }): Promise<void>`
- `backend/src/audit/auditService.ts` — `export interface FinalizeAuditRecordInput { outcome: "ANSWERED" | "ACTION_COMPLETED" | "WARM_TRANSFER"; escalated_to: string | null; auth_status: string; clarification_count: number; low_confidence_streak: number }`
- `backend/src/audit/auditService.ts` — `export async function finalizeAuditRecord(interactionId: string, finalization: FinalizeAuditRecordInput): Promise<void>`
- `backend/src/policy/piiRedactor.ts` — `export function redactInputForLLM(text: string): { sanitizedText: string; redactions: string[] }`
- `backend/src/policy/piiRedactor.ts` — `export function enforceOutputPrivacy(text: string): { text: string; blocked: boolean; reasons: string[] }`
- `backend/src/policy/sessionStore.ts` — `export const CALL_SESSION_TTL_SECONDS: 1800`
- `backend/src/policy/sessionStore.ts` — `export type CallLanguage = "en" | "hi" | "hinglish"; export type CallSentiment = "NEUTRAL" | "FRUSTRATED" | "DISTRESSED"`
- `backend/src/policy/sessionStore.ts` — `export interface CallSessionState { interactionId: string; language: CallLanguage; auth_verified: boolean; auth_expires_at: number | null; cif_id: string | null; customer_name: string | null; mobile_last4: string | null; otp_failures: number; pending_action: { intent: string; params: Record<string, unknown>; request_id: string; confirmation_prompt: string; created_at: number } | null; pending_clarification: { intent: string; field: string; options: { last4: string; label: string }[] } | null; pending_intent_after_auth: string | null; conversation_history: { role: "user" | "assistant"; text: string; intent?: string; entity_context?: Record<string, unknown> }[]; low_confidence_streak: number; clarification_count: number; actions_taken: string[]; sentiment: CallSentiment }`
- `backend/src/policy/sessionStore.ts` — `export async function getState(interactionId: string): Promise<CallSessionState | null>`
- `backend/src/policy/sessionStore.ts` — `export async function saveState(state: CallSessionState): Promise<void>`
- `backend/src/policy/sessionStore.ts` — `export async function createState(interactionId: string, language: CallLanguage): Promise<CallSessionState>`
- `backend/src/policy/sessionStore.ts` — `export function isAuthValid(state: CallSessionState): boolean`
