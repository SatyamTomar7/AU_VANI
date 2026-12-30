import { ShieldAlert } from "lucide-react";
import type { SupervisorContextCard as SupervisorContextCardData } from "../../types/supervisor.types";

export interface ContextCardProps {
  card: SupervisorContextCardData;
}

const sentimentStyles = {
  DISTRESSED: "bg-rose-300/10 text-rose-200",
  FRUSTRATED: "bg-amber-300/10 text-amber-100",
  NEUTRAL: "bg-slate-300/10 text-slate-300",
} as const;

export function ContextCard({ card }: ContextCardProps) {
  return (
    <section aria-label="Handoff context" className="glass-panel min-h-96 p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="eyebrow">Call context</p>
          <h2 className="mt-2 text-xl font-semibold text-white">
            {card.customer_name ?? "Not authenticated"}
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            CIF: {card.masked_cif ?? "Not authenticated"} · Mobile: {card.masked_mobile ?? "Not authenticated"}
          </p>
        </div>
        <span className="inline-flex items-center gap-2 rounded-full bg-amber-200/10 px-3 py-1.5 text-xs text-amber-100">
          <ShieldAlert size={14} /> {card.department}
        </span>
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        <span className={`rounded-full px-3 py-1.5 text-xs ${sentimentStyles[card.sentiment]}`}>
          {card.sentiment}
        </span>
        <span className={`rounded-full px-3 py-1.5 text-xs ${
          card.auth_status === "VERIFIED"
            ? "bg-emerald-300/10 text-emerald-200"
            : "bg-slate-300/10 text-slate-300"
        }`}>
          {card.auth_status === "VERIFIED" ? "Verified" : "Unverified"}
        </span>
        <span className={`rounded-full px-3 py-1.5 text-xs ${
          card.priority === "HIGH"
            ? "bg-rose-300/10 text-rose-200"
            : "bg-white/7 text-slate-400"
        }`}>
          {card.priority} priority
        </span>
      </div>

      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <ContextField label="Detected language" value={card.detected_language} />
        <ContextField label="Intent summary" value={card.intent_summary} />
      </div>
      <ContextField label="Escalation reason" value={card.escalation_reason} className="mt-3" />

      <div className="mt-4 rounded-xl border border-white/8 bg-black/10 p-4">
        <p className="text-xs font-medium text-slate-300">Actions already taken</p>
        {card.actions_taken.length > 0 ? (
          <ul className="mt-2 space-y-2 text-sm text-slate-400">
            {card.actions_taken.map((action, index) => (
              <li className="break-words" key={`${index}-${action}`}>{action}</li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-slate-500">None recorded</p>
        )}
      </div>

      <div className="mt-4">
        <p className="text-xs font-medium text-slate-300">Masked transcript</p>
        <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-xl border border-white/8 bg-black/10 p-4 font-sans text-xs leading-6 text-slate-400">
          {card.masked_transcript || "No transcript available."}
        </pre>
      </div>
      <time className="mt-4 block text-[11px] text-slate-500">
        {new Date(card.timestamp).toLocaleString()}
      </time>
    </section>
  );
}

function ContextField({
  label,
  value,
  className = "",
}: {
  label: string;
  value: string;
  className?: string;
}) {
  return (
    <div className={`rounded-xl border border-white/8 bg-black/10 p-3 ${className}`}>
      <p className="text-[11px] text-slate-500">{label}</p>
      <p className="mt-1 text-sm text-slate-200">{value}</p>
    </div>
  );
}
