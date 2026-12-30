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

## Voice

STT audio contract: every provider accepts a `Buffer` containing a RIFF/WAVE PCM file with 16 kHz sample rate, one channel, and 16-bit samples, matching the frontend audio encoding. Invalid audio is rejected with `UnsupportedAudioFormatError`.

- `backend/src/voice/latencyTracker.ts` — `export type STTProviderName = "sarvam" | "deepgram"; export type TTSProviderName = "sarvam" | "elevenlabs"; export type LLMProviderName = "openai" | "gemini" | "groq" | "template"`
- `backend/src/voice/latencyTracker.ts` — `export interface TurnTimestamps { t_vad_end: number | null; t_stt_done: number | null; t_llm_first_token: number | null; t_api_done: number | null; t_tts_first_byte: number | null; t_turn_complete: number | null }`
- `backend/src/voice/latencyTracker.ts` — `export interface VoiceTurnUsage { stt_provider: STTProviderName; stt_seconds: number; llm_provider: LLMProviderName; llm_input_tokens: number; llm_output_tokens: number; tts_provider: TTSProviderName; tts_characters: number }`
- `backend/src/voice/latencyTracker.ts` — `export interface VoiceTurnMetrics { timestamps: TurnTimestamps; ttfa_ms: number | null; turn_latency_ms: number | null; backend_lookup_ms: number | null; indicative_cost_inr: number }`
- `backend/src/voice/latencyTracker.ts` — `export const INDICATIVE_UNIT_PRICES_INR`
- `backend/src/voice/latencyTracker.ts` — `export class LatencyTracker { mark(event: keyof TurnTimestamps, atMs?: number): void; recordUsage(usage: Partial<VoiceTurnUsage>): void; snapshot(): VoiceTurnMetrics }`
- `backend/src/voice/providerFallback.ts` — `export class ProviderTimeoutError extends Error`
- `backend/src/voice/providerFallback.ts` — `export interface ProviderAttempt<T, Name extends string> { name: Name; run(signal: AbortSignal): Promise<T> }`
- `backend/src/voice/providerFallback.ts` — `export interface ProviderFallbackResult<T, Name extends string> { value: T; providerUsed: Name; fallbackUsed: boolean }`
- `backend/src/voice/providerFallback.ts` — `export async function runWithProviderFallback<T, Name extends string>(primary: ProviderAttempt<T, Name>, fallback: ProviderAttempt<T, Name>, timeoutMs: number, signal?: AbortSignal): Promise<ProviderFallbackResult<T, Name>>`
- `backend/src/voice/stt/sttProvider.ts` — `export type VoiceLanguage = "en" | "hi" | "hinglish"; export type STTProviderName = "sarvam" | "deepgram"`
- `backend/src/voice/stt/sttProvider.ts` — `export interface STTTranscription { transcript: string; language: VoiceLanguage; confidence: number | null }`
- `backend/src/voice/stt/sttProvider.ts` — `export interface ISTTProvider { readonly provider: STTProviderName; transcribeChunk(audio: Buffer, languageHint?: VoiceLanguage, signal?: AbortSignal): Promise<STTTranscription> }`
- `backend/src/voice/stt/audioFormat.ts` — `export const REQUIRED_SAMPLE_RATE_HZ: 16000`
- `backend/src/voice/stt/audioFormat.ts` — `export class UnsupportedAudioFormatError extends Error`
- `backend/src/voice/stt/audioFormat.ts` — `export function assertPcmWavFormat(audio: Buffer): void`
- `backend/src/voice/stt/confidence.ts` — `export const LOW_CONFIDENCE: 0.55`
- `backend/src/voice/stt/confidence.ts` — `export function effectiveConfidence(result: STTTranscription): number`
- `backend/src/voice/stt/sarvamStt.ts` — `export class SarvamSTTProvider implements ISTTProvider; export const sarvamStt: SarvamSTTProvider`
- `backend/src/voice/stt/deepgramStt.ts` — `export class DeepgramSTTProvider implements ISTTProvider; export const deepgramStt: DeepgramSTTProvider`
- `backend/src/voice/stt/sttFactory.ts` — `export interface STTFactoryResult extends STTTranscription { provider_used: STTProviderName; fallback_used: boolean }`
- `backend/src/voice/stt/sttFactory.ts` — `export interface STTFactory { transcribeChunk(audio: Buffer, languageHint?: VoiceLanguage, signal?: AbortSignal): Promise<STTFactoryResult> }`
- `backend/src/voice/stt/sttFactory.ts` — `export function createSttFactory(providers?: Record<STTProviderName, ISTTProvider>, timeoutMs?: number): STTFactory; export const sttFactory: STTFactory`
- `backend/src/voice/tts/ttsProvider.ts` — `export type TTSProviderName = "sarvam" | "elevenlabs"`
- `backend/src/voice/tts/ttsProvider.ts` — `export interface ITTSProvider { synthesizeSentence(text: string, language: VoiceLanguage, signal: AbortSignal): Promise<Buffer> }`
- `backend/src/voice/tts/sarvamTts.ts` — `export class SarvamTTSProvider implements ITTSProvider; export const sarvamTts: SarvamTTSProvider`
- `backend/src/voice/tts/elevenLabsTts.ts` — `export class ElevenLabsTTSProvider implements ITTSProvider; export const elevenLabsTts: ElevenLabsTTSProvider`
- `backend/src/voice/tts/ttsFactory.ts` — `export interface TTSFactoryResult { audio: Buffer; provider_used: TTSProviderName; fallback_used: boolean }`
- `backend/src/voice/tts/ttsFactory.ts` — `export interface TTSFactory { synthesizeSentence(text: string, language: VoiceLanguage, signal: AbortSignal): Promise<TTSFactoryResult> }`
- `backend/src/voice/tts/ttsFactory.ts` — `export function createTtsFactory(providers?: Record<TTSProviderName, ITTSProvider>, timeoutMs?: number): TTSFactory; export const ttsFactory: TTSFactory`
- `backend/src/voice/tts/sentenceSplitter.ts` — `export class SentenceSplitter { push(token: string): string[]; flush(): string[] }`
- `backend/src/voice/tts/sentenceSplitter.ts` — `export function splitSentences(text: string): string[]`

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

- `backend/src/audit/eventTypes.ts` — `export const AUDIT_EVENT_TYPES: readonly ["INTENT_DETECTED", "PII_REDACTED", "AUTH_INITIATED", "AUTH_VERIFIED", "AUTH_FAILED", "CLARIFICATION_ASKED", "CONFIRMATION_REQUESTED", "CONFIRMATION_RECEIVED", "CONFIRMATION_REJECTED", "MOCK_API_CALLED", "ACTION_VERIFIED_SUCCESS", "ACTION_FAILED", "POLICY_HARD_BLOCK", "KB_ABSTENTION", "LATENCY_METRICS", "ESCALATED", "AUDIO_INTERRUPTED", "CALL_CLOSED"]`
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
- `backend/src/policy/sessionStore.ts` — `export async function saveTurnFields(interactionId: string, fields: Partial<Pick<CallSessionState, "conversation_history" | "low_confidence_streak">>): Promise<void>`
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
- `backend/src/policy/policyEngine.ts` — `export interface ConfirmationPromptData { intent: string; prompt: string; card_category?: CardCategory; card_last4?: string; channel?: CardChannel; channel_enabled?: boolean; block_type?: BlockType; priority?: "HIGH"; connect_to?: "Fraud Desk" | "Cards Team" | "Loans Team" | "General Support" }`
- `backend/src/policy/policyEngine.ts` — `export type PolicyDecision = { decision: "ALLOW_TIER_1"; intent: string } | { decision: "REQUIRE_AUTH" } | { decision: "ASK_CLARIFICATION"; field: string; options: { last4: string; label: string }[] } | { decision: "REQUIRE_CONFIRMATION"; prompt_data: ConfirmationPromptData } | { decision: "READ_RESULT"; intent: string; payload: Record<string, unknown> | Record<string, unknown>[] } | { decision: "READ_FAILED"; intent: string; reason: string } | { decision: "ACTION_VERIFIED_SUCCESS"; reference_id: string; payload: Record<string, unknown> } | { decision: "ACTION_FAILED"; reason: string; reference_id?: string } | { decision: "CONFIRMATION_REJECTED" } | { decision: "ESCALATE"; department: "Fraud Desk" | "Cards Team" | "Loans Team" | "General Support"; reason: string; payload?: Record<string, unknown> }`
- `backend/src/policy/policyEngine.ts` — `export async function executePolicyDecision(interactionId: string, structuredIntent: StructuredIntent, rawUtterance: string): Promise<PolicyDecision>`

## LLM

- `backend/src/config/env.ts` — `export type Environment` includes `LLM_PROVIDER: "openai" | "gemini"` (defaults to `"gemini"`), `LLM_FALLBACK_PROVIDER: "groq" | "openai" | "none"` (defaults to `"none"`), optional `GROQ_API_KEY`, and `GROQ_MODEL` (defaults to `"openai/gpt-oss-20b"`)
- `backend/src/llm/schemas.ts` — `export const intentEntitiesSchema`, `export const intentExtractionSchema`, `export const INTENT_JSON_SCHEMA`, `export const VERBAL_RESPONSE_JSON_SCHEMA`
- `backend/src/llm/schemas.ts` — `export type IntentEntities`, `export type IntentExtraction`
- `backend/src/llm/llmAdapter.ts` — `export type LlmApiProvider = "openai" | "gemini" | "groq"; export type LlmAnsweredBy = LlmApiProvider | "template"`
- `backend/src/llm/llmAdapter.ts` — `export interface LlmPrimaryFailure { http_status: number | null; message: string }; export interface LlmCallDiagnostics { primary_failure?: LlmPrimaryFailure; circuit_breaker_open: boolean }`
- `backend/src/llm/llmAdapter.ts` — `export interface LlmCallOptions { signal?: AbortSignal; provider?: LlmApiProvider; onDiagnostics?: (diagnostics: LlmCallDiagnostics) => void }; export class LlmUnavailableError extends Error { readonly statusCodes: readonly number[]; readonly diagnostics: LlmCallDiagnostics }`
- `backend/src/llm/llmAdapter.ts` — `export type IntentHistoryEntry`, `export interface PendingIntentState`, `export interface TokenCounts { input_tokens: number; output_tokens: number; provider_used: LlmAnsweredBy }`, `export type IntentExtractionResult = IntentExtraction & { provider_used: LlmApiProvider }`, `export type PolicyPayload`, `export type SentenceCallback`
- `backend/src/llm/llmAdapter.ts` — `export async function extractIntent(sanitizedText: string, history?: readonly IntentHistoryEntry[], pendingState?: PendingIntentState | null, options?: LlmCallOptions): Promise<IntentExtractionResult>`
- `backend/src/llm/llmAdapter.ts` — `export async function streamVerbalResponse(policyPayload: PolicyPayload, language: ResponseLanguage, onSentence: SentenceCallback, signal: AbortSignal, providerOverride?: LlmApiProvider): Promise<TokenCounts>`
- `backend/src/llm/templates.ts` — `export type ResponseLanguage`, `export type Department`, `export type FixedTemplatePayload`
- `backend/src/llm/templates.ts` — `export function renderFixedTemplate(payload: FixedTemplatePayload, language: ResponseLanguage): string[] | null`
- `backend/src/orchestrator/orchestrator.ts` — `export interface TurnInput { text: string; sttConfidence?: number | null }; export interface TurnHooks { onSentence?: SentenceCallback; onFiller?: (sentence: string) => void | Promise<void>; signal?: AbortSignal }`
- `backend/src/orchestrator/orchestrator.ts` — `export type TurnDecisionKind = PolicyDecision["decision"] | "LOW_CONFIDENCE_REPEAT" | "LLM_UNAVAILABLE"; export interface TurnResult { spoken_text: string; decision: TurnDecisionKind; intent: string; tier: RiskTier; entities: Record<string, unknown>; department?: "Fraud Desk" | "Cards Team" | "Loans Team" | "General Support"; provider_used?: LlmAnsweredBy; latency: VoiceTurnMetrics; audit_event_types: AuditEventType[] }`
- `backend/src/orchestrator/orchestrator.ts` — `export interface HandoffService { handoff(interactionId: string, intent: string, reason: string): Promise<Department> }; export function setHandoffService(service?: HandoffService): void`
- `backend/src/orchestrator/orchestrator.ts` — `export async function handleTurn(interactionId: string, input: TurnInput, hooks?: TurnHooks): Promise<TurnResult>`
- `backend/src/orchestrator/orchestrator.ts` — `export interface OtpSubmitResult { verification: SimulatedOtpVerificationResult; turn?: TurnResult }; export async function handleOtpSubmit(interactionId: string, otp: string): Promise<OtpSubmitResult>`
- `backend/src/scripts/tryLlm.ts` — `export async function tryLlm(): Promise<void>`

## Call Socket.IO namespace

`backend/src/voice/callSocketHandler.ts` — `export function registerCallNamespace(io: Server): void`; registers the `/call` and authenticated `/supervisor` namespaces.

| Event | Direction | Payload |
|---|---|---|
| `call:start` | Client -> server | `{}` |
| `audio:utterance` | Client -> server | `{ audio: Buffer, client_ts: number }` |
| `text:utterance` | Client -> server | `{ text: string }` |
| `audio:barge_in` | Client -> server | `{}` |
| `auth:initiate` | Client -> server | `{ mobile: string }` |
| `auth:submit_otp` | Client -> server | `{ otp: string }` |
| `call:end` | Client -> server | `{}` |
| `disconnect` | Client -> server | Socket.IO disconnect event; no payload |
| `call:started` | Server -> client | `{ interactionId: string }` |
| `transcript:update` | Server -> client | `{ role: "user" \| "assistant", text: string, tts_available?: boolean }`; `text` is privacy-filtered |
| `audio:chunk` | Server -> client | `{ audio: Buffer, content_type: "audio/wav" \| "audio/mpeg", sentence_index: number }` |
| `audio:flush` | Server -> client | `{}` |
| `auth:otp_sent` | Server -> client | `{ masked_mobile: string, demo_otp_for_modal: string \| null }` |
| `auth:result` | Server -> client | `{ verified: true } \| { verified: false, escalate?: "General Support" }` |
| `auth:required` | Server -> client | `{ intent: string }` |
| `call:escalated` | Server -> client | `{ department: "Fraud Desk" \| "Cards Team" \| "Loans Team" \| "General Support" }` |
| `call:ended` | Server -> client | `{}` |
| `error` | Server -> client | `{ code: string }` |

## Handoff and supervisor namespace

- `backend/src/handoff/types.ts` — `export interface SupervisorContextCard { interaction_id: string; department: Department; priority: "NORMAL" | "HIGH"; customer_name: string | null; masked_cif: string | null; masked_mobile: string | null; detected_language: CallLanguage; sentiment: CallSentiment; auth_status: "VERIFIED" | "UNVERIFIED"; intent_summary: string; actions_taken: string[]; escalation_reason: string; masked_transcript: string; timestamp: string; integration_mode: "SIMULATED_BANK_INTEGRATION" }`
- `backend/src/handoff/handoffService.ts` — `export function determineDepartment(intent: string, sentiment: CallSentiment, reason: string): Department`
- `backend/src/handoff/handoffService.ts` — `export async function buildContextCard(interactionId: string): Promise<SupervisorContextCard>`
- `backend/src/handoff/handoffService.ts` — `export function performHandoff(interactionId: string, intent: string, reason: string): Promise<Department>`
- `backend/src/handoff/handoffService.ts` — `export interface CallFinalization { outcome: "ANSWERED" | "ACTION_COMPLETED" | "WARM_TRANSFER"; escalated_to: Department | null }; export function finalizeCall(interactionId: string, escalatedTo?: Department | null): Promise<CallFinalization>`
- `backend/src/handoff/handoffService.ts` — `export function registerSupervisorNamespace(io: Server): void`

The supervisor namespace requires `{ token: ANALYTICS_TOKEN }` in the Socket.IO handshake auth object.

| Event | Direction | Payload |
|---|---|---|
| `handoff:incoming` | Server -> supervisor client | `SupervisorContextCard` |
| `handoff:backlog` | Server -> supervisor client | `SupervisorContextCard[]` (up to 50 recent cards) |

### Phase 7c supervisor workspace

- `frontend/src/components/common/Navbar.tsx` — `export type AppView = "caller" | "supervisor" | "split"; export interface NavbarProps { activeView: AppView; onSelectView(view: AppView): void }; export function Navbar(props: NavbarProps): JSX.Element`
- `frontend/src/pages/SupervisorPage.tsx` — `export interface SupervisorPageProps { compact?: boolean }; export function SupervisorPage(props: SupervisorPageProps): JSX.Element`
- `frontend/src/pages/SplitDemoPage.tsx` — `export function SplitDemoPage(): JSX.Element`; mounts the live caller and supervisor panes together.
- `frontend/src/components/supervisor/DepartmentQueue.tsx` — `export interface DepartmentQueueProps { cards: SupervisorContextCard[]; filter: DepartmentFilter; selectedInteractionId: string | null; unreadByDepartment: Record<Department, number>; onSelectDepartment(filter: DepartmentFilter): void; onSelectInteraction(interactionId: string): void }; export function DepartmentQueue(props: DepartmentQueueProps): JSX.Element`
- `frontend/src/components/supervisor/ContextCard.tsx` — `export interface ContextCardProps { card: SupervisorContextCard }; export function ContextCard(props: ContextCardProps): JSX.Element`
- `frontend/src/components/supervisor/AuditLogDrawer.tsx` — `export interface AuditLogDrawerProps { open: boolean; onClose(): void }; export function AuditLogDrawer(props: AuditLogDrawerProps): JSX.Element | null`
- `frontend/src/components/supervisor/FrictionAnalytics.tsx` — `export function FrictionAnalytics(): JSX.Element`; refreshes automatically every 15 seconds while the document is visible and supports manual refresh.
- `frontend/src/services/socket.service.ts` — `export function createCallSocket(): CallSocket; export function createSupervisorSocket(): SupervisorSocket; export function releaseSupervisorSocket(socket: SupervisorSocket): void`; socket constructors return module singletons and the release method disconnects the supervisor socket.
- `backend/src/audit/auditService.ts` — newly appended audit events carry an ISO-8601 `timestamp` in addition to `type` and the privacy-filtered `payload`.
