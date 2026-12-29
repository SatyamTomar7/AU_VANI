import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type {
  AuthStatus,
  CallLanguage,
  CallStatus,
  TranscriptTurn,
  VoiceTurnMetrics,
} from "../types/call.types";

export interface CallState {
  status: CallStatus;
  interactionId: string | null;
  language: CallLanguage;
  authStatus: AuthStatus;
  otpModalOpen: boolean;
  demoOtpHint: string | null;
  maskedMobile: string | null;
  transcript: TranscriptTurn[];
  latencyMetrics: VoiceTurnMetrics | null;
  error: string | null;
}

const initialState: CallState = {
  status: "idle",
  interactionId: null,
  language: "hinglish",
  authStatus: "UNVERIFIED",
  otpModalOpen: false,
  demoOtpHint: null,
  maskedMobile: null,
  transcript: [],
  latencyMetrics: null,
  error: null,
};

const callSlice = createSlice({
  name: "call",
  initialState,
  reducers: {
    callStarted(state, action: PayloadAction<string>) {
      state.status = "listening";
      state.interactionId = action.payload;
      state.transcript = [];
      state.error = null;
    },
    setCallStatus(state, action: PayloadAction<CallStatus>) {
      state.status = action.payload;
    },
    setLanguage(state, action: PayloadAction<CallLanguage>) {
      state.language = action.payload;
    },
    setAuthStatus(state, action: PayloadAction<AuthStatus>) {
      state.authStatus = action.payload;
    },
    setOtpModalOpen(state, action: PayloadAction<boolean>) {
      state.otpModalOpen = action.payload;
    },
    setOtpChallenge(
      state,
      action: PayloadAction<{ maskedMobile: string; demoOtpHint: string | null }>,
    ) {
      state.maskedMobile = action.payload.maskedMobile;
      state.demoOtpHint = action.payload.demoOtpHint;
      state.otpModalOpen = true;
    },
    clearOtpChallenge(state) {
      state.maskedMobile = null;
      state.demoOtpHint = null;
      state.otpModalOpen = false;
    },
    appendTranscript(state, action: PayloadAction<TranscriptTurn>) {
      state.transcript.push(action.payload);
    },
    setLatencyMetrics(state, action: PayloadAction<VoiceTurnMetrics | null>) {
      state.latencyMetrics = action.payload;
    },
    setCallError(state, action: PayloadAction<string | null>) {
      state.error = action.payload;
    },
    resetCall() {
      return initialState;
    },
  },
});

export const {
  callStarted,
  setCallStatus,
  setLanguage,
  setAuthStatus,
  setOtpModalOpen,
  setOtpChallenge,
  clearOtpChallenge,
  appendTranscript,
  setLatencyMetrics,
  setCallError,
  resetCall,
} = callSlice.actions;
export default callSlice.reducer;
