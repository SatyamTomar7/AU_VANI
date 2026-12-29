import { MessageCircle } from "lucide-react";
import type { TranscriptTurn } from "../../types/call.types";

interface TranscriptPanelProps {
  turns: TranscriptTurn[];
}

export function TranscriptPanel({ turns }: TranscriptPanelProps) {
  return (
    <section className="glass-panel flex min-h-72 flex-col overflow-hidden">
      <div className="flex items-center gap-3 border-b border-white/8 px-5 py-4">
        <span className="icon-tile">
          <MessageCircle size={17} />
        </span>
        <div>
          <h2 className="text-sm font-semibold text-white">Conversation</h2>
          <p className="text-xs text-slate-400">Your transcript is privacy-filtered</p>
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-5">
        {turns.length === 0 ? (
          <div className="m-auto max-w-xs py-8 text-center text-sm text-slate-500">
            Your conversation will appear here once the call starts.
          </div>
        ) : turns.map((turn, index) => (
          <div
            className={`flex ${turn.role === "user" ? "justify-end" : "justify-start"}`}
            key={`${index}-${turn.role}`}
          >
            <p className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-6 ${
              turn.role === "user"
                ? "rounded-br-md bg-cyan-300/15 text-cyan-50"
                : "rounded-bl-md bg-white/7 text-slate-200"
            }`}>
              {turn.text}
              {turn.role === "assistant" && turn.tts_available === false && (
                <span className="mt-1 block text-[11px] text-slate-400">
                  Text response · audio unavailable
                </span>
              )}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}
