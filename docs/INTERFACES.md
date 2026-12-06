# Exported Interfaces

## Bank data scripts

- `backend/src/scripts/ingestBankData.ts` — `export async function ingestBankData(): Promise<void>`
- `backend/src/scripts/ingestKnowledgeBase.ts` — `export async function ingestKnowledgeBase(): Promise<void>`
- `backend/src/scripts/seedDemoCustomers.ts` — `export async function seedDemoCustomers(): Promise<void>`
- `backend/src/knowledge/embeddings.ts` — `export async function generateEmbedding(text: string): Promise<number[]>`
- `backend/src/knowledge/embeddings.ts` — `export async function generateEmbeddings(texts: string[]): Promise<number[][]>`
- `backend/src/knowledge/hybridRetriever.ts` — `export const ABSTENTION_THRESHOLD: number`
- `backend/src/knowledge/hybridRetriever.ts` — `export type KnowledgeBaseIntent = "KB_QUERY" | "RATE_QUERY" | "PRODUCT_RECOMMENDATION"`
- `backend/src/knowledge/hybridRetriever.ts` — `export interface KnowledgeChunkResult { source_doc: string; section: string; content: string; similarity_score: number }`
- `backend/src/knowledge/hybridRetriever.ts` — `export interface RateRowResult { effective_date: string; category: string; product_name: string; tenure_or_slab: string | null; rate_percent: string | null; senior_citizen_rate: string | null; charges_or_notes: string | null; source_doc: string }`
- `backend/src/knowledge/hybridRetriever.ts` — `export interface GroundedKnowledgeBaseResult { grounded: true; abstain: false; max_similarity_score: number | null; requires_disclaimer: boolean; sources: string[]; context_snippets: KnowledgeChunkResult[]; rate_rows: RateRowResult[] }`
- `backend/src/knowledge/hybridRetriever.ts` — `export interface AbstainedKnowledgeBaseResult { grounded: false; abstain: true; max_similarity_score: number | null; escalate_suggestion: true; sources: []; context_snippets: []; requires_disclaimer?: true }`
- `backend/src/knowledge/hybridRetriever.ts` — `export type KnowledgeBaseResult = GroundedKnowledgeBaseResult | AbstainedKnowledgeBaseResult`
- `backend/src/knowledge/hybridRetriever.ts` — `export async function queryKnowledgeBase(query: string, intent: KnowledgeBaseIntent): Promise<KnowledgeBaseResult>`
- `backend/src/knowledge/hybridRetriever.ts` — `export async function getMaxVectorSimilarity(query: string): Promise<number>`
- `backend/src/knowledge/hybridRetriever.ts` — `export function clearRatesCache(): void`
- `backend/src/scripts/tryRetriever.ts` — `export async function tryRetriever(): Promise<void>`
- `backend/src/scripts/calibrateThreshold.ts` — `export async function calibrateThreshold(): Promise<void>`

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
- `backend/src/policy/authGate.ts` — `export interface SimulatedAuthInitiationResult { otp_sent: boolean; demo_otp_for_modal: string | null; masked_mobile: string }`
- `backend/src/policy/authGate.ts` — `export type SimulatedOtpVerificationResult = { verified: true } | { verified: false; escalate?: "General Support" }`
- `backend/src/policy/authGate.ts` — `export async function initiateSimulatedAuth(interactionId: string, mobile: string, ipAddress?: string): Promise<SimulatedAuthInitiationResult>`
- `backend/src/policy/authGate.ts` — `export async function verifySimulatedOtp(interactionId: string, enteredOtp: string): Promise<SimulatedOtpVerificationResult>`
- `backend/src/policy/tierPolicy.ts` — `export enum IntentName { KB_QUERY, RATE_QUERY, PRODUCT_RECOMMENDATION, GREETING, CLARIFICATION_REPLY, CONFIRMATION_REPLY, GET_SAVINGS_BALANCE, GET_FD_DETAILS, GET_LOAN_DETAILS, GET_CREDIT_CARD_DETAILS, GET_DEBIT_CARD_STATUS, GET_LAST_5_TXNS, GET_RELATIONSHIP_SUMMARY, BLOCK_CARD, UPDATE_CARD_CHANNEL, LOG_DISPUTE_TICKET, FUND_TRANSFER, CHANGE_PIN_PASSWORD_MOBILE, LOAN_SANCTION, CREDIT_LIMIT_INCREASE, FRAUD_INVESTIGATION, CHARGEBACK_DECISION, REQUEST_HUMAN_AGENT }`
- `backend/src/policy/tierPolicy.ts` — `export enum RiskTier { TIER_1, TIER_2, TIER_3, TIER_4 }`
- `backend/src/policy/tierPolicy.ts` — `export const INTENT_TIER: Readonly<Record<IntentName, RiskTier>>`
- `backend/src/policy/tierPolicy.ts` — `export interface PolicyOverrideResult { detected: boolean; matched: string[] }`
- `backend/src/policy/tierPolicy.ts` — `export function getTier(intent: string): RiskTier`
- `backend/src/policy/tierPolicy.ts` — `export function detectPolicyOverrideAttempt(text: string): PolicyOverrideResult`
- `backend/src/policy/confirmationMatcher.ts` — `export interface PendingConfirmationAction { created_at: number }`
- `backend/src/policy/confirmationMatcher.ts` — `export type ConfirmationMatch = "CONFIRM" | "REJECT" | "UNCLEAR"`
- `backend/src/policy/confirmationMatcher.ts` — `export function matchConfirmation(utterance: string, pendingAction: PendingConfirmationAction | null | undefined): ConfirmationMatch`
- `backend/src/policy/policyEngine.ts` — `export interface StructuredIntent { intent: string; params?: Record<string, unknown>; entities?: Record<string, unknown>; parameters?: Record<string, unknown>; is_confirmation?: boolean }`
- `backend/src/policy/policyEngine.ts` — `export interface ConfirmationPromptData { intent: string; prompt: string; card_last4?: string; channel?: CardChannel; block_type?: BlockType; priority?: "HIGH"; connect_to?: "Fraud Desk" | "Cards Team" | "Loans Team" | "General Support" }`
- `backend/src/policy/policyEngine.ts` — `export type PolicyDecision = { decision: "ALLOW_TIER_1"; intent: string } | { decision: "REQUIRE_AUTH" } | { decision: "ASK_CLARIFICATION"; field: string; options: { last4: string; label: string }[] } | { decision: "REQUIRE_CONFIRMATION"; prompt_data: ConfirmationPromptData } | { decision: "READ_RESULT"; intent: string; payload: Record<string, unknown> | Record<string, unknown>[] } | { decision: "READ_FAILED"; intent: string; reason: string } | { decision: "ACTION_VERIFIED_SUCCESS"; reference_id: string; payload: Record<string, unknown> } | { decision: "ACTION_FAILED"; reason: string; reference_id?: string } | { decision: "CONFIRMATION_REJECTED" } | { decision: "ESCALATE"; department: "Fraud Desk" | "Cards Team" | "Loans Team" | "General Support"; reason: string; payload?: Record<string, unknown> }`
- `backend/src/policy/policyEngine.ts` — `export async function executePolicyDecision(interactionId: string, structuredIntent: StructuredIntent, rawUtterance: string): Promise<PolicyDecision>`
