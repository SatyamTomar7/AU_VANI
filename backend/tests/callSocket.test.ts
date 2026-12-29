import { createServer, type Server as HttpServer } from "node:http";
import { createHash, randomInt, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { io as createSocketClient, type Socket as ClientSocket } from "socket.io-client";

const mocks = vi.hoisted(() => ({
  extractIntent: vi.fn(),
  synthesizeSentence: vi.fn(),
}));

vi.mock("../src/llm/llmAdapter", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/llm/llmAdapter")>();
  return { ...actual, extractIntent: mocks.extractIntent };
});

vi.mock("../src/voice/tts/ttsFactory", () => ({
  ttsFactory: { synthesizeSentence: mocks.synthesizeSentence },
}));

import { postgres } from "../src/db/postgres";
import { redis } from "../src/db/redis";
import { registerCallNamespace } from "../src/voice/callSocketHandler";
import { IntentName } from "../src/policy/tierPolicy";
import type { IntentExtractionResult } from "../src/llm/llmAdapter";

const cifId = `DEMO-SOCKET-${randomUUID()}`;
const mobile = String(randomInt(100_000_000, 999_999_999)).padStart(10, "9");
const rateLimitKeys = [
  `otp:rate:mobile:${createHash("sha256").update(mobile).digest("hex")}`,
  ...["127.0.0.1", "::ffff:127.0.0.1", "::1", "unknown"].map(
    (address) =>
      `otp:rate:ip:${createHash("sha256").update(address).digest("hex")}`,
  ),
];
const interactions = new Set<string>();
const sockets: ClientSocket[] = [];
const activeCalls = new Set<ClientSocket>();
let httpServer: HttpServer;
let socketServer: import("socket.io").Server;
let serverUrl: string;

interface TranscriptPayload {
  role: "user" | "assistant";
  text: string;
  tts_available?: boolean;
}

function waitForEvent<T>(
  socket: ClientSocket,
  event: string,
  predicate: (payload: T) => boolean = () => true,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, listener);
      reject(new Error(`Timed out waiting for ${event}`));
    }, 8000);
    const listener = (payload: T) => {
      if (!predicate(payload)) {
        return;
      }
      clearTimeout(timer);
      socket.off(event, listener);
      resolve(payload);
    };
    socket.on(event, listener);
  });
}

async function connect(): Promise<ClientSocket> {
  const socket = createSocketClient(serverUrl, {
    transports: ["websocket"],
    forceNew: true,
    reconnection: false,
  });
  sockets.push(socket);
  await waitForEvent(socket, "connect");
  return socket;
}

async function startCall(socket: ClientSocket): Promise<string> {
  const started = waitForEvent<{ interactionId: string }>(
    socket,
    "call:started",
  );
  socket.emit("call:start", {});
  const result = await started;
  interactions.add(result.interactionId);
  activeCalls.add(socket);
  return result.interactionId;
}

async function endCall(socket: ClientSocket): Promise<void> {
  if (!activeCalls.has(socket)) {
    return;
  }
  const ended = waitForEvent(socket, "call:ended");
  socket.emit("call:end", {});
  await ended;
  activeCalls.delete(socket);
}

function balanceExtraction(): IntentExtractionResult {
  return {
    intent: IntentName.GET_SAVINGS_BALANCE,
    language: "en",
    entities: {},
    self_corrected: false,
    sentiment: "NEUTRAL",
    provider_used: "gemini",
  };
}

describe("call Socket.IO namespace", () => {
  beforeAll(async () => {
    await postgres.query(
      `INSERT INTO customers (
         cif_id, full_name, mobile_number, savings_accounts
       )
       VALUES ($1, $2, $3, $4::jsonb)`,
      [
        cifId,
        "Synthetic DEMO Socket Customer",
        mobile,
        JSON.stringify([
          {
            account_number: "DEMO-SOCKET-3030",
            last4: "3030",
            account_type: "Digital",
            balance: 21000,
          },
        ]),
      ],
    );
    httpServer = createServer();
    const { Server } = await import("socket.io");
    socketServer = new Server(httpServer);
    registerCallNamespace(socketServer);
    await new Promise<void>((resolve) => {
      httpServer.listen(0, "127.0.0.1", resolve);
    });
    const address = httpServer.address();
    if (!address || typeof address === "string") {
      throw new Error("TEST_HTTP_SERVER_NOT_LISTENING");
    }
    serverUrl = `http://127.0.0.1:${address.port}/call`;
  });

  afterEach(async () => {
    for (const socket of sockets.splice(0)) {
      if (socket.connected) {
        await endCall(socket).catch(() => undefined);
        socket.disconnect();
      }
    }
    for (const interactionId of interactions) {
      await redis.del(
        `call:${interactionId}`,
        `otp:${interactionId}`,
        `otp:identity:${interactionId}`,
        `otp:unknown:${interactionId}`,
        `otp:lockout:${interactionId}`,
        `otp:failures:${interactionId}`,
      );
      await postgres.query(
        "DELETE FROM audit_logs WHERE interaction_id = $1",
        [interactionId],
      );
    }
    await redis.del(...rateLimitKeys);
    interactions.clear();
    mocks.extractIntent.mockReset();
    mocks.synthesizeSentence.mockReset();
    mocks.synthesizeSentence.mockResolvedValue({
      audio: Buffer.from("tts-audio"),
      provider_used: "sarvam",
      fallback_used: false,
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => socketServer.close(() => resolve()));
    await postgres.query("DELETE FROM customers WHERE cif_id = $1", [cifId]);
    await postgres.end();
    await redis.quit();
  });

  it("starts a call and sends the greeting through the transcript and audio path", async () => {
    const socket = await connect();
    const transcriptPayloads: TranscriptPayload[] = [];
    socket.on("transcript:update", (payload: TranscriptPayload) => {
      transcriptPayloads.push(payload);
    });
    const greeting = waitForEvent<TranscriptPayload>(
      socket,
      "transcript:update",
      (payload) =>
        payload.role === "assistant" &&
        payload.text.includes("How can I help you today?"),
    );

    await startCall(socket);
    await greeting;

    const assistantText = transcriptPayloads
      .filter((payload) => payload.role === "assistant")
      .map((payload) => payload.text)
      .join(" ");
    expect(assistantText).toBe(
      "Namaste! Main AU Vaani hoon, AU Bank ki AI assistant. You can speak in English, Hindi, or Hinglish, or say 'agent' anytime. How can I help you today?",
    );
    expect(mocks.synthesizeSentence).toHaveBeenCalled();
  });

  it("uses transcript text when both TTS providers are unavailable", async () => {
    mocks.synthesizeSentence.mockRejectedValue(new Error("TTS unavailable"));
    const socket = await connect();
    const fallbackTranscript = waitForEvent<TranscriptPayload>(
      socket,
      "transcript:update",
      (payload) =>
        payload.role === "assistant" &&
        payload.tts_available === false &&
        payload.text.includes("Namaste!"),
    );

    await startCall(socket);

    expect(await fallbackTranscript).toMatchObject({
      role: "assistant",
      tts_available: false,
    });
  });

  it("requires authentication for a balance request and resumes after OTP verification without transcribing the OTP", async () => {
    mocks.extractIntent.mockResolvedValue(balanceExtraction());
    const socket = await connect();
    const transcripts: TranscriptPayload[] = [];
    socket.on("transcript:update", (payload: TranscriptPayload) => {
      transcripts.push(payload);
    });
    await startCall(socket);

    const authRequired = waitForEvent<{ intent: string }>(
      socket,
      "auth:required",
    );
    socket.emit("text:utterance", { text: "what is my balance" });
    expect((await authRequired).intent).toBe(IntentName.GET_SAVINGS_BALANCE);

    const otpSent = waitForEvent<{
      masked_mobile: string;
      demo_otp_for_modal: string;
    }>(socket, "auth:otp_sent");
    socket.emit("auth:initiate", { mobile });
    const otpResponse = await otpSent;
    expect(otpResponse.masked_mobile).toMatch(/^XXXX\d{4}$/);
    expect(otpResponse.demo_otp_for_modal).toMatch(/^\d{6}$/);

    const answerTranscript = waitForEvent<TranscriptPayload>(
      socket,
      "transcript:update",
      (payload) =>
        payload.role === "assistant" &&
        payload.text.toLowerCase().includes("balance"),
    );
    const authResult = waitForEvent<{ verified: boolean }>(
      socket,
      "auth:result",
      (result) => result.verified,
    );
    socket.emit("auth:submit_otp", { otp: otpResponse.demo_otp_for_modal });
    expect(await authResult).toEqual({ verified: true });

    await answerTranscript;
    expect(JSON.stringify(transcripts)).not.toContain(
      otpResponse.demo_otp_for_modal,
    );
  }, 15_000);

  it("flushes active audio and records a barge-in event", async () => {
    const socket = await connect();
    const greeting = waitForEvent<TranscriptPayload>(
      socket,
      "transcript:update",
      (payload) => payload.role === "assistant",
    );
    const interactionId = await startCall(socket);
    await greeting;

    const flushed = waitForEvent<Record<string, never>>(
      socket,
      "audio:flush",
    );
    socket.emit("audio:barge_in", {});
    await flushed;

    await endCall(socket);
    const audit = await postgres.query<{ events_json: unknown }>(
      "SELECT events_json FROM audit_logs WHERE interaction_id = $1",
      [interactionId],
    );
    expect(JSON.stringify(audit.rows[0]?.events_json)).toContain(
      "AUDIO_INTERRUPTED",
    );
  });

  it("rejects audio that is not a supported PCM WAV", async () => {
    const socket = await connect();
    await startCall(socket);
    const failure = waitForEvent<{ code: string }>(socket, "error");
    socket.emit("audio:utterance", {
      audio: Buffer.alloc(48),
      client_ts: Date.now(),
    });

    expect(await failure).toEqual({ code: "UNSUPPORTED_AUDIO_FORMAT" });
  });
});
