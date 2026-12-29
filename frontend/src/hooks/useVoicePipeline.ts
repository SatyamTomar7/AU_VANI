import { useCallback, useEffect, useRef } from "react";
import type { MicVAD as MicVADInstance } from "@ricky0123/vad-web";
import { useAppDispatch, useAppSelector } from "../store";
import {
  appendTranscript,
  callStarted,
  clearOtpChallenge,
  resetCall,
  setAuthStatus,
  setCallError,
  setCallStatus,
  setOtpChallenge,
  setOtpModalOpen,
} from "../store/callSlice";
import { createCallSocket, type CallSocket } from "../services/socket.service";
import { encodePcmWav } from "../utils/wavEncoder.util";

type AudioChunk = {
  audio: ArrayBuffer | Uint8Array;
  content_type: "audio/wav" | "audio/mpeg";
  sentence_index: number;
};

interface PlaybackItem {
  data: ArrayBuffer;
}

function audioBufferData(audio: ArrayBuffer | Uint8Array): ArrayBuffer {
  if (audio instanceof ArrayBuffer) {
    return audio.slice(0);
  }
  return audio.buffer.slice(
    audio.byteOffset,
    audio.byteOffset + audio.byteLength,
  ) as ArrayBuffer;
}

export function useVoicePipeline() {
  const dispatch = useAppDispatch();
  const callStatus = useAppSelector((state) => state.call.status);
  const socketRef = useRef<CallSocket | null>(null);
  const vadRef = useRef<MicVADInstance | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const playbackQueueRef = useRef<PlaybackItem[]>([]);
  const activeSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const playbackGenerationRef = useRef(0);
  const decodingRef = useRef(false);
  const playingRef = useRef(false);

  const flushPlayback = useCallback(() => {
    playbackGenerationRef.current += 1;
    playbackQueueRef.current = [];
    decodingRef.current = false;
    const activeSource = activeSourceRef.current;
    activeSourceRef.current = null;
    if (activeSource) {
      activeSource.onended = null;
      try {
        activeSource.stop();
      } catch {
        // A source can finish between checking its state and stopping it.
      }
    }
    playingRef.current = false;
    if (socketRef.current?.connected) {
      dispatch(setCallStatus("listening"));
    }
  }, [dispatch]);

  const playNext = useCallback(async () => {
    const play = async (): Promise<void> => {
      const context = audioContextRef.current;
      if (
        !context ||
        activeSourceRef.current ||
        decodingRef.current ||
        playbackQueueRef.current.length === 0
      ) {
        if (!activeSourceRef.current && playbackQueueRef.current.length === 0) {
          playingRef.current = false;
          if (socketRef.current?.connected) {
            dispatch(setCallStatus("listening"));
          }
        }
        return;
      }

      const generation = playbackGenerationRef.current;
      const item = playbackQueueRef.current.shift();
      if (!item) {
        return;
      }
      decodingRef.current = true;
      let decoded: AudioBuffer;
      try {
        decoded = await context.decodeAudioData(item.data.slice(0));
      } catch {
        if (generation === playbackGenerationRef.current) {
          decodingRef.current = false;
          dispatch(setCallError("Audio playback is unavailable in this browser."));
          void play();
        }
        return;
      }
      if (generation !== playbackGenerationRef.current) {
        return;
      }
      decodingRef.current = false;
      const source = context.createBufferSource();
      source.buffer = decoded;
      source.connect(context.destination);
      activeSourceRef.current = source;
      playingRef.current = true;
      dispatch(setCallStatus("speaking"));
      source.onended = () => {
        if (activeSourceRef.current === source) {
          activeSourceRef.current = null;
          void play();
        }
      };
      source.start();
    };
    await play();
  }, [dispatch]);

  const enqueueAudio = useCallback((chunk: AudioChunk) => {
    playbackQueueRef.current.push({
      data: audioBufferData(chunk.audio),
    });
    playingRef.current = true;
    void playNext();
  }, [playNext]);

  const stopCall = useCallback(async () => {
    flushPlayback();
    await vadRef.current?.pause().catch(() => undefined);
    await vadRef.current?.destroy().catch(() => undefined);
    vadRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    const socket = socketRef.current;
    if (socket) {
      if (socket.connected) {
        socket.emit("call:end", {});
      }
      socket.disconnect();
    }
    socketRef.current = null;
    dispatch(setCallStatus("ended"));
    const context = audioContextRef.current;
    audioContextRef.current = null;
    if (context && context.state !== "closed") {
      await context.close().catch(() => undefined);
    }
  }, [dispatch, flushPlayback]);

  const startCall = useCallback(async () => {
    if (socketRef.current) {
      return;
    }
    dispatch(setCallError(null));
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Microphone access is not available in this browser.");
      }
      const context = new AudioContext();
      audioContextRef.current = context;
      await context.resume();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          noiseSuppression: true,
          echoCancellation: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      streamRef.current = stream;

      const socket = createCallSocket();
      socketRef.current = socket;
      socket.on("call:started", ({ interactionId }) => {
        dispatch(callStarted(interactionId));
      });
      socket.on("transcript:update", (turn) => {
        dispatch(appendTranscript(turn));
        if (turn.role === "user") {
          dispatch(setCallStatus("thinking"));
        } else if (turn.tts_available === false) {
          dispatch(setCallStatus("listening"));
        }
      });
      socket.on("audio:chunk", enqueueAudio);
      socket.on("audio:flush", flushPlayback);
      socket.on("auth:otp_sent", ({ masked_mobile, demo_otp_for_modal }) => {
        dispatch(setOtpChallenge({
          maskedMobile: masked_mobile,
          demoOtpHint: demo_otp_for_modal,
        }));
      });
      socket.on("auth:result", (result) => {
        if (result.verified) {
          dispatch(setAuthStatus("VERIFIED"));
          dispatch(clearOtpChallenge());
        }
      });
      socket.on("auth:required", () => dispatch(setOtpModalOpen(true)));
      socket.on("call:escalated", () => dispatch(setCallStatus("escalated")));
      socket.on("call:ended", () => dispatch(setCallStatus("ended")));
      socket.on("error", ({ code }) => dispatch(setCallError(code)));

      await new Promise<void>((resolve, reject) => {
        socket.once("connect", resolve);
        socket.once("connect_error", reject);
        socket.connect();
      });
      socket.emit("call:start", {});

      const { MicVAD } = await import("@ricky0123/vad-web");
      const vad = await MicVAD.new({
        model: "v5",
        audioContext: context,
        baseAssetPath: "/vad/",
        onnxWASMBasePath: "/ort/",
        getStream: async () => stream,
        onSpeechStart: () => {
          if (playingRef.current) {
            flushPlayback();
            socket.emit("audio:barge_in", {});
          }
        },
        onSpeechEnd: (audio) => {
          if (!socket.connected) {
            return;
          }
          socket.emit("audio:utterance", {
            audio: encodePcmWav(audio),
            client_ts: Date.now(),
          });
        },
      });
      vadRef.current = vad;
      await vad.start();
      dispatch(setCallStatus("listening"));
    } catch (error) {
      dispatch(setCallError(
        error instanceof DOMException && error.name === "NotAllowedError"
          ? "Microphone permission was denied. Allow microphone access and try again."
          : error instanceof Error
            ? error.message
            : "Unable to start the voice call.",
      ));
      await stopCall();
      dispatch(resetCall());
      if (error instanceof DOMException && error.name === "NotAllowedError") {
        dispatch(setCallError(
          "Microphone permission was denied. Allow microphone access and try again.",
        ));
      }
    }
  }, [dispatch, enqueueAudio, flushPlayback, stopCall]);

  const submitText = useCallback((text: string) => {
    const trimmed = text.trim();
    if (trimmed && socketRef.current?.connected) {
      socketRef.current.emit("text:utterance", { text: trimmed });
    }
  }, []);

  const initiateAuth = useCallback((mobile: string) => {
    if (socketRef.current?.connected) {
      socketRef.current.emit("auth:initiate", { mobile });
    }
  }, []);

  const submitOtp = useCallback((otp: string) => {
    if (socketRef.current?.connected) {
      socketRef.current.emit("auth:submit_otp", { otp });
    }
  }, []);

  useEffect(() => () => {
    void stopCall();
  }, [stopCall]);

  return {
    callStatus,
    startCall,
    stopCall,
    submitText,
    initiateAuth,
    submitOtp,
  };
}
