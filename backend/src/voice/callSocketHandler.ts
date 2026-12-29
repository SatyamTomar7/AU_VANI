import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Server, Socket } from "socket.io";
import { appendAuditEvent, startAuditRecord } from "../audit/auditService";
import { finalizeCall, registerSupervisorNamespace } from "../handoff/handoffService";
import type { Department } from "../llm/templates";
import { handleOtpSubmit, handleTurn } from "../orchestrator/orchestrator";
import { initiateSimulatedAuth } from "../policy/authGate";
import { enforceOutputPrivacy, redactInputForLLM } from "../policy/piiRedactor";
import { createState, type CallLanguage } from "../policy/sessionStore";
import { UnsupportedAudioFormatError } from "./stt/audioFormat";
import { sttFactory } from "./stt/sttFactory";
import { splitSentences } from "./tts/sentenceSplitter";
import { ttsFactory } from "./tts/ttsFactory";

const MAX_EVENTS_PER_WINDOW = 20;
const RATE_LIMIT_WINDOW_MS = 10_000;
const MAX_AUDIO_BYTES = 1_000_000;
const MAX_CALL_DURATION_MS = 30 * 60 * 1000;
const activeCallClosures = new Set<Promise<void>>();
const GREETING =
  "Namaste! Main AU Vaani hoon, AU Bank ki AI assistant. You can speak in English, Hindi, or Hinglish, or say 'agent' anytime. How can I help you today?";

const emptyPayloadSchema = z.object({}).strict();
const audioUtteranceSchema = z
  .object({
    audio: z.instanceof(Buffer).refine((audio) => audio.length <= MAX_AUDIO_BYTES),
    client_ts: z.number().finite(),
  })
  .strict();
const textUtteranceSchema = z
  .object({ text: z.string().trim().min(1).max(8000) })
  .strict();
const mobileSchema = z.object({ mobile: z.string().trim().min(1).max(64) }).strict();
const otpSchema = z.object({ otp: z.string().regex(/^\d{6}$/) }).strict();

interface CallContext {
  interactionId: string;
  language: CallLanguage;
  startedAt: number;
  auditOpen: boolean;
  closed: boolean;
  escalatedTo: Department | null;
  controller?: AbortController;
  durationTimer?: ReturnType<typeof setTimeout>;
  startup?: Promise<void>;
  operations: Set<Promise<void>>;
  closing?: Promise<void>;
}

interface SocketErrorPayload {
  code: string;
}

function emitError(socket: Socket, code: string): void {
  const payload: SocketErrorPayload = { code };
  socket.emit("error", payload);
}

function safeTranscript(text: string): string {
  const redacted = redactInputForLLM(text);
  const privacy = enforceOutputPrivacy(redacted.sanitizedText);
  return privacy.blocked
    ? "I can't safely display that request. Please try again."
    : privacy.text;
}

function takeRateLimitToken(times: number[], now: number): boolean {
  while (times.length > 0 && now - times[0] >= RATE_LIMIT_WINDOW_MS) {
    times.shift();
  }
  if (times.length >= MAX_EVENTS_PER_WINDOW) {
    return false;
  }
  times.push(now);
  return true;
}

function transcriptUpdate(
  socket: Socket,
  role: "user" | "assistant",
  text: string,
  ttsAvailable?: boolean,
): void {
  socket.emit("transcript:update", {
    role,
    text: safeTranscript(text),
    ...(ttsAvailable === undefined ? {} : { tts_available: ttsAvailable }),
  });
}

async function speakText(
  socket: Socket,
  context: CallContext,
  text: string,
  signal: AbortSignal,
): Promise<void> {
  let sentences = splitSentences(text);
  if (text === GREETING && sentences.length > 3) {
    sentences = [`${sentences[0]} ${sentences[1]}`, ...sentences.slice(2)];
  }

  for (const [index, sentence] of sentences.entries()) {
    if (signal.aborted || context.closed) {
      return;
    }

    try {
      const result = await ttsFactory.synthesizeSentence(
        sentence,
        context.language,
        signal,
      );
      if (signal.aborted || context.closed) {
        return;
      }
      socket.emit("audio:chunk", {
        audio: result.audio,
        content_type: result.provider_used === "sarvam" ? "audio/wav" : "audio/mpeg",
        sentence_index: index,
      });
      transcriptUpdate(socket, "assistant", sentence, true);
    } catch {
      if (signal.aborted || context.closed) {
        return;
      }
      transcriptUpdate(socket, "assistant", sentence, false);
    }
  }
}

function trackOperation(
  socket: Socket,
  context: CallContext,
  operation: () => Promise<void>,
): void {
  let pending: Promise<void>;
  pending = operation()
    .catch(() => {
      if (!context.closed) {
        emitError(socket, "CALL_OPERATION_FAILED");
      }
    })
    .finally(() => context.operations.delete(pending));
  context.operations.add(pending);
}

export async function waitForCallClosures(): Promise<void> {
  const failures: unknown[] = [];
  while (activeCallClosures.size > 0) {
    const results = await Promise.allSettled([...activeCallClosures]);
    for (const result of results) {
      if (result.status === "rejected") {
        failures.push(result.reason);
      }
    }
  }
  if (failures.length > 0) {
    throw failures[0];
  }
}

async function runTurn(
  socket: Socket,
  context: CallContext,
  text: string,
  sttConfidence?: number | null,
): Promise<void> {
  if (Date.now() - context.startedAt >= MAX_CALL_DURATION_MS) {
    emitError(socket, "CALL_DURATION_LIMIT");
    return;
  }

  context.controller?.abort();
  const controller = new AbortController();
  context.controller = controller;
  transcriptUpdate(socket, "user", text);

  try {
    const result = await handleTurn(
      context.interactionId,
      { text, sttConfidence },
      {
        signal: controller.signal,
        onSentence: (sentence) =>
          speakText(socket, context, sentence, controller.signal),
      },
    );
    if (controller.signal.aborted || context.closed) {
      return;
    }
    if (result.decision === "REQUIRE_AUTH") {
      socket.emit("auth:required", { intent: result.intent });
    }
    if (result.decision === "ESCALATE" && result.department) {
      context.escalatedTo = result.department;
      socket.emit("call:escalated", { department: result.department });
    }
  } catch {
    if (!controller.signal.aborted && !context.closed) {
      emitError(socket, "TURN_FAILED");
    }
  } finally {
    if (context.controller === controller) {
      context.controller = undefined;
    }
  }
}

async function closeCall(
  socket: Socket,
  context: CallContext,
  announceEnd: boolean,
): Promise<void> {
  if (context.closing) {
    return context.closing;
  }

  context.closed = true;
  context.controller?.abort();
  if (context.durationTimer) {
    clearTimeout(context.durationTimer);
  }
  const pending = (async () => {
    await context.startup?.catch(() => undefined);
    await Promise.all([...context.operations]);
    if (context.auditOpen) {
      await finalizeCall(context.interactionId, context.escalatedTo);
      context.auditOpen = false;
    }
    if (announceEnd && socket.connected) {
      socket.emit("call:ended", {});
    }
  })();
  context.closing = pending;
  activeCallClosures.add(pending);
  void pending.then(
    () => activeCallClosures.delete(pending),
    () => activeCallClosures.delete(pending),
  );
  return pending;
}

export function registerCallNamespace(io: Server): void {
  registerSupervisorNamespace(io);
  const namespace = io.of("/call");
  namespace.on("connection", (socket) => {
    const rateLimitTimes: number[] = [];
    let context: CallContext | undefined;

    const allowEvent = (event: string): boolean => {
      if (
        event !== "call:start" &&
        (!context || context.closed || !context.auditOpen)
      ) {
        return false;
      }
      if (!takeRateLimitToken(rateLimitTimes, Date.now())) {
        if (context && !context.closed) {
          emitError(socket, "RATE_LIMITED");
        }
        return false;
      }
      return true;
    };

    socket.on("call:start", (payload: unknown) => {
      if (!allowEvent("call:start")) {
        return;
      }
      if (!emptyPayloadSchema.safeParse(payload ?? {}).success) {
        emitError(socket, "INVALID_PAYLOAD");
        return;
      }
      if (context && !context.closed) {
        emitError(socket, "CALL_ALREADY_STARTED");
        return;
      }

      const call: CallContext = {
        interactionId: randomUUID(),
        language: "hinglish",
        startedAt: Date.now(),
        auditOpen: false,
        closed: false,
        escalatedTo: null,
        operations: new Set(),
      };
      context = call;
      call.startup = (async () => {
        await createState(call.interactionId, call.language);
        await startAuditRecord(call.interactionId, call.language);
        call.auditOpen = true;
        if (call.closed) {
          return;
        }
        call.durationTimer = setTimeout(() => {
          if (!call.closed) {
            emitError(socket, "CALL_DURATION_LIMIT");
            void closeCall(socket, call, false).finally(() =>
              socket.disconnect(true),
            );
          }
        }, MAX_CALL_DURATION_MS);
        call.durationTimer.unref?.();
        socket.emit("call:started", { interactionId: call.interactionId });
        const controller = new AbortController();
        call.controller = controller;
        await speakText(socket, call, GREETING, controller.signal);
        if (call.controller === controller) {
          call.controller = undefined;
        }
      })();
      void call.startup.catch(() => {
        if (!call.closed) {
          emitError(socket, "CALL_START_FAILED");
          void closeCall(socket, call, false);
        }
      });
    });

    socket.on("text:utterance", (payload: unknown) => {
      if (!allowEvent("text:utterance") || !context) {
        return;
      }
      const parsed = textUtteranceSchema.safeParse(payload);
      if (!parsed.success) {
        emitError(socket, "INVALID_PAYLOAD");
        return;
      }
      const call = context;
      trackOperation(socket, call, () =>
        runTurn(socket, call, parsed.data.text),
      );
    });

    socket.on("audio:utterance", (payload: unknown) => {
      if (!allowEvent("audio:utterance") || !context) {
        return;
      }
      const parsed = audioUtteranceSchema.safeParse(payload);
      if (!parsed.success) {
        emitError(socket, "INVALID_PAYLOAD");
        return;
      }
      const call = context;
      trackOperation(socket, call, async () => {
        if (Date.now() - call.startedAt >= MAX_CALL_DURATION_MS) {
          emitError(socket, "CALL_DURATION_LIMIT");
          return;
        }
        call.controller?.abort();
        const controller = new AbortController();
        call.controller = controller;
        try {
          const transcription = await sttFactory.transcribeChunk(
            parsed.data.audio,
            call.language,
            controller.signal,
          );
          if (!controller.signal.aborted && !call.closed) {
            await runTurn(
              socket,
              call,
              transcription.transcript,
              transcription.confidence,
            );
          }
        } catch (error) {
          if (!controller.signal.aborted && !call.closed) {
            emitError(
              socket,
              error instanceof UnsupportedAudioFormatError
                ? "UNSUPPORTED_AUDIO_FORMAT"
                : "STT_UNAVAILABLE",
            );
          }
        } finally {
          if (call.controller === controller) {
            call.controller = undefined;
          }
        }
      });
    });

    socket.on("audio:barge_in", (payload: unknown) => {
      if (!allowEvent("audio:barge_in") || !context) {
        return;
      }
      if (!emptyPayloadSchema.safeParse(payload ?? {}).success) {
        emitError(socket, "INVALID_PAYLOAD");
        return;
      }
      context.controller?.abort();
      context.controller = undefined;
      socket.emit("audio:flush", {});
      void appendAuditEvent(context.interactionId, {
        type: "AUDIO_INTERRUPTED",
        payload: { reason: "BARGE_IN" },
      }).catch(() => {
        if (!context?.closed) {
          emitError(socket, "AUDIT_FAILED");
        }
      });
    });

    socket.on("auth:initiate", (payload: unknown) => {
      if (!allowEvent("auth:initiate") || !context) {
        return;
      }
      const parsed = mobileSchema.safeParse(payload);
      if (!parsed.success) {
        emitError(socket, "INVALID_PAYLOAD");
        return;
      }
      const call = context;
      trackOperation(socket, call, async () => {
        try {
          const result = await initiateSimulatedAuth(
            call.interactionId,
            parsed.data.mobile,
            socket.handshake.address || "unknown",
          );
          if (!call.closed) {
            socket.emit("auth:otp_sent", {
              masked_mobile: result.masked_mobile,
              demo_otp_for_modal: result.demo_otp_for_modal,
            });
          }
        } catch {
          if (!call.closed) {
            emitError(socket, "AUTH_INITIATE_FAILED");
          }
        }
      });
    });

    socket.on("auth:submit_otp", (payload: unknown) => {
      if (!allowEvent("auth:submit_otp") || !context) {
        return;
      }
      const parsed = otpSchema.safeParse(payload);
      if (!parsed.success) {
        emitError(socket, "INVALID_PAYLOAD");
        return;
      }
      const call = context;
      trackOperation(socket, call, async () => {
        const controller = new AbortController();
        call.controller?.abort();
        call.controller = controller;
        try {
          const result = await handleOtpSubmit(call.interactionId, parsed.data.otp);
          if (call.closed || controller.signal.aborted) {
            return;
          }
          socket.emit("auth:result", result.verification);
          if (!result.verification.verified) {
            if (result.verification.escalate) {
              call.escalatedTo = result.verification.escalate;
              socket.emit("call:escalated", {
                department: result.verification.escalate,
              });
            }
            return;
          }
          if (result.turn?.decision === "REQUIRE_AUTH") {
            socket.emit("auth:required", { intent: result.turn.intent });
          } else if (result.turn) {
            await speakText(
              socket,
              call,
              result.turn.spoken_text,
              controller.signal,
            );
            if (result.turn.decision === "ESCALATE" && result.turn.department) {
              call.escalatedTo = result.turn.department;
              socket.emit("call:escalated", {
                department: result.turn.department,
              });
            }
          }
        } catch {
          if (!call.closed && !controller.signal.aborted) {
            emitError(socket, "AUTH_SUBMIT_FAILED");
          }
        } finally {
          if (call.controller === controller) {
            call.controller = undefined;
          }
        }
      });
    });

    socket.on("call:end", (payload: unknown) => {
      if (!allowEvent("call:end") || !context) {
        return;
      }
      if (!emptyPayloadSchema.safeParse(payload ?? {}).success) {
        emitError(socket, "INVALID_PAYLOAD");
        return;
      }
      const call = context;
      void closeCall(socket, call, true).catch(() => {
        emitError(socket, "CALL_FINALIZE_FAILED");
      });
      context = undefined;
    });

    socket.on("disconnect", () => {
      if (context) {
        void closeCall(socket, context, false).catch(() => undefined);
        context = undefined;
      }
    });
  });
}
