import type { SupervisorContextCard } from "../../types/supervisor.types";

export function QueueSummary({ cards }: { cards: SupervisorContextCard[] }) {
  const highPriority = cards.filter((card) => card.priority === "HIGH").length;
  return (
    <div className="flex items-center gap-3 text-xs text-slate-400">
      <span>{cards.length} in queue</span>
      <span aria-hidden="true" className="text-slate-700">·</span>
      <span className={highPriority > 0 ? "text-rose-200" : ""}>
        {highPriority} high priority
      </span>
    </div>
  );
}
