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
