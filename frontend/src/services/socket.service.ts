import { io, type Socket } from "socket.io-client";
import type { Department } from "../types/call.types";
import type { SupervisorContextCard } from "../types/supervisor.types";

export interface CallClientToServerEvents {
  "call:start": (payload: Record<string, never>) => void;
  "audio:utterance": (payload: { audio: Uint8Array; client_ts: number }) => void;
  "text:utterance": (payload: { text: string }) => void;
  "audio:barge_in": (payload: Record<string, never>) => void;
  "auth:initiate": (payload: { mobile: string }) => void;
  "auth:submit_otp": (payload: { otp: string }) => void;
  "call:end": (payload: Record<string, never>) => void;
}

export interface CallServerToClientEvents {
  "call:started": (payload: { interactionId: string }) => void;
  "transcript:update": (payload: {
    role: "user" | "assistant";
    text: string;
    tts_available?: boolean;
  }) => void;
  "audio:chunk": (payload: {
    audio: ArrayBuffer | Uint8Array;
    content_type: "audio/wav" | "audio/mpeg";
    sentence_index: number;
  }) => void;
  "audio:flush": (payload: Record<string, never>) => void;
  "auth:otp_sent": (payload: {
    masked_mobile: string;
    demo_otp_for_modal: string | null;
  }) => void;
  "auth:result": (
    payload: { verified: true } | { verified: false; escalate?: "General Support" },
  ) => void;
  "auth:required": (payload: { intent: string }) => void;
  "call:escalated": (payload: { department: Department }) => void;
  "call:ended": (payload: Record<string, never>) => void;
  error: (payload: { code: string }) => void;
  connect_error: (error: Error) => void;
}

export interface SupervisorClientToServerEvents {}

export interface SupervisorServerToClientEvents {
  "handoff:incoming": (payload: SupervisorContextCard) => void;
  "handoff:backlog": (payload: SupervisorContextCard[]) => void;
  connect_error: (error: Error) => void;
}

export type CallSocket = Socket<
  CallServerToClientEvents,
  CallClientToServerEvents
>;
export type SupervisorSocket = Socket<
  SupervisorServerToClientEvents,
  SupervisorClientToServerEvents
>;

const apiUrl = import.meta.env.VITE_API_URL || "http://localhost:4000";
let callSocket: CallSocket | null = null;
let supervisorSocket: SupervisorSocket | null = null;

export function createCallSocket(): CallSocket {
  if (!callSocket) {
    callSocket = io(`${apiUrl}/call`, { autoConnect: false });
  } else if (!callSocket.connected && !callSocket.active) {
    callSocket.removeAllListeners();
    callSocket.io.removeAllListeners();
  }
  return callSocket;
}

export function createSupervisorSocket(): SupervisorSocket {
  supervisorSocket ??= io(`${apiUrl}/supervisor`, {
    autoConnect: false,
    auth: { token: import.meta.env.VITE_ANALYTICS_TOKEN ?? "" },
  });
  return supervisorSocket;
}

export function releaseSupervisorSocket(socket: SupervisorSocket): void {
  if (supervisorSocket !== socket) {
    return;
  }
  socket.removeAllListeners();
  socket.io.removeAllListeners();
  socket.disconnect();
}
