import { useState } from "react";
import { Headphones, Mic, MicOff, Send, ShieldCheck, Sparkles } from "lucide-react";
import { AuthModal } from "../components/caller/AuthModal";
import { TranscriptPanel } from "../components/caller/TranscriptPanel";
import { IntegrationBadge } from "../components/common/IntegrationBadge";
import { useVoicePipeline } from "../hooks/useVoicePipeline";
import { useAppSelector } from "../store";

const statusLabels = {
  idle: "Ready when you are",
  listening: "Listening",
  thinking: "Thinking",
  speaking: "Speaking",
  escalated: "Connecting you to support",
  ended: "Call ended",
} as const;

export function CallerPage() {
  const { startCall, stopCall, submitText, initiateAuth, submitOtp, callStatus } =
    useVoicePipeline();
  const call = useAppSelector((state) => state.call);
  const [message, setMessage] = useState("");
  const isActive = call.interactionId !== null && callStatus !== "ended";

  return (
    <main className="mx-auto grid w-full max-w-6xl gap-6 px-4 pb-12 pt-6 sm:px-7 lg:grid-cols-[0.92fr_1.08fr] lg:gap-8 lg:pt-12">
      <section className="flex flex-col justify-center py-4 lg:py-12">
        <IntegrationBadge />
        <p className="eyebrow mt-9">AU Vaani · Voice banking</p>
        <h1 className="mt-3 max-w-xl text-4xl font-semibold leading-tight tracking-tight text-white sm:text-5xl">
          Banking help, <span className="text-gradient">in your language.</span>
        </h1>
        <p className="mt-5 max-w-lg text-base leading-7 text-slate-400">
          Speak naturally in English, Hindi, or Hinglish. Your assistant can help
          with account questions, card support, and everyday banking information.
        </p>

        <div className="mt-8 flex flex-wrap items-center gap-3">
          {!isActive ? (
            <button className="primary-button" onClick={() => void startCall()} type="button">
              <Mic size={17} /> Start secure call
            </button>
          ) : (
            <button className="secondary-button" onClick={() => void stopCall()} type="button">
              <MicOff size={17} /> End call
            </button>
          )}
          <span className="flex items-center gap-2 text-sm text-slate-400">
            <span className={`size-2 rounded-full ${
              callStatus === "listening" ? "animate-pulse bg-emerald-300" : "bg-slate-600"
            }`} />
            {statusLabels[callStatus]}
          </span>
        </div>

        {call.error && (
          <p className="mt-4 max-w-lg rounded-xl border border-rose-300/15 bg-rose-400/8 px-4 py-3 text-sm text-rose-200">
            {call.error}
          </p>
        )}

        <div className="mt-10 grid max-w-lg grid-cols-2 gap-3">
          <div className="glass-panel-subtle p-4">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-200">
              <ShieldCheck size={16} className="text-emerald-300" />
              Privacy-first
            </div>
            <p className="mt-2 text-xs leading-5 text-slate-500">
              Sensitive numbers are masked in the transcript.
            </p>
          </div>
          <div className="glass-panel-subtle p-4">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-200">
              <Sparkles size={16} className="text-cyan-200" />
              Built for voice
            </div>
            <p className="mt-2 text-xs leading-5 text-slate-500">
              Speak naturally or type a message below.
            </p>
          </div>
        </div>

        <form
          className="mt-4 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            submitText(message);
            setMessage("");
          }}
        >
          <input
            aria-label="Type a message"
            className="text-field"
            disabled={!isActive}
            onChange={(event) => setMessage(event.target.value)}
            placeholder="Type a message"
            value={message}
          />
          <button
            aria-label="Send message"
            className="icon-button border border-white/10 bg-white/5"
            disabled={!isActive || !message.trim()}
            type="submit"
          >
            <Send size={17} />
          </button>
        </form>
        {call.interactionId && (
          <p className="mt-3 break-all text-[11px] text-slate-600">
            Call reference · {call.interactionId}
          </p>
        )}
      </section>

      <div className="flex flex-col gap-4">
        <div className="glass-panel flex items-center justify-between p-5">
          <div className="flex items-center gap-3">
            <span className="icon-tile size-11">
              <Headphones size={18} />
            </span>
            <div>
              <p className="text-sm font-semibold text-white">AU Vaani assistant</p>
              <p className="mt-1 text-xs text-slate-400">
                {call.authStatus === "VERIFIED"
                  ? "Identity verified"
                  : "General banking support"}
              </p>
            </div>
          </div>
          <span className="rounded-full border border-white/10 px-3 py-1 text-xs text-slate-400">
            {call.language}
          </span>
        </div>
        <TranscriptPanel turns={call.transcript} />
        {call.latencyMetrics && (
          <div className="glass-panel-subtle grid grid-cols-3 gap-3 p-4 text-center">
            <Metric label="First response" value={call.latencyMetrics.ttfa_ms} />
            <Metric label="Turn time" value={call.latencyMetrics.turn_latency_ms} />
            <Metric label="Backend" value={call.latencyMetrics.backend_lookup_ms} />
          </div>
        )}
      </div>
      <AuthModal initiateAuth={initiateAuth} submitOtp={submitOtp} />
    </main>
  );
}

function Metric({ label, value }: { label: string; value: number | null }) {
  return (
    <div>
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-1 text-sm font-medium text-slate-200">
        {value === null ? "—" : `${Math.round(value)} ms`}
      </p>
    </div>
  );
}
