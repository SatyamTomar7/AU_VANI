# AU Vaani: Project Rules (Strict)

## Stack (locked)
- Monorepo: /backend (Node.js, Express, TypeScript strict, Socket.IO), /frontend (React, Vite, Tailwind, Redux Toolkit, socket.io-client).
- Redis: ephemeral call state, idempotency, retry counters. PostgreSQL + pgvector: data and vector store.
- Voice: browser mic + Silero VAD barge-in; swappable STT/TTS adapters (Sarvam primary; Deepgram STT and ElevenLabs TTS fallback).
- LLM: swappable adapter (gpt-4o-mini / gemini-2.5-flash), strict JSON Schema structured output only.

## Banking and security rules
1. LLM never writes SQL, never calls banking code, never decides auth or policy. Flow: STT -> PII redactor -> LLM (JSON intent) -> deterministic policy engine -> bank service -> policy engine -> LLM verbalizer -> output privacy filter -> TTS.
2. Risk tiers are enforced in code only. T1 public info (RAG over 4 approved docs + rates_table, abstain below threshold). T2 account read (needs auth, return only fields needed, ask clarification with masked last-4 when ambiguous, never guess). T3 actions (auth + deterministic confirmation + UUID request_id): card block, ECOM/POS/ATM toggle, dispute ticket. T4 hard-blocked in code with no LLM tool: transfers, PIN/password/mobile change, loan sanction, limit increase, fraud investigation, chargeback decision.
3. Never say an action succeeded unless the bank result is status SUCCESS with a reference_id.
4. Never ask for or store PIN, CVV, password, OTP by voice. Mask 10-16 digit numbers before LLM calls and in all logs. Speak and show only last 4 digits.
5. Every bank response, UI header and audit record carries SIMULATED_BANK_INTEGRATION.
6. Spoken replies: max 3 short sentences, in caller language (en/hi/hinglish). Never imitate a real person's voice.

## Code rules
- Zod for all external input, parameterized SQL only, no invented rates/schemas/customer data.
- Audit event names come only from `backend/src/audit/eventTypes.ts`.
- No long explanations in output; do not repeat unchanged code.

## Folder structure (locked)
- backend/src, by feature: config/ (env.ts), db/ (postgres.ts, redis.ts, migrate.ts, migrations/), mockBank/, policy/, knowledge/, voice/ (stt/, tts/), llm/, orchestrator/, handoff/, audit/, scripts/, eval/, plus server.ts. Tests in backend/tests/.
- frontend/src, layered: pages/, components/{common,caller,supervisor}/, hooks/, services/, store/, types/, utils/, plus main.tsx, index.css, App.tsx.
- Never create files outside these folders. Record exact file paths and exported signatures in docs/INTERFACES.md.
