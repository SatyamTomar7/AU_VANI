import type { Department } from "../../types/call.types";
import type { SupervisorContextCard } from "../../types/supervisor.types";
import type { DepartmentFilter } from "../../store/supervisorSlice";

const departments: Department[] = [
  "Fraud Desk",
  "Cards Team",
  "Loans Team",
  "General Support",
];

export interface DepartmentQueueProps {
  cards: SupervisorContextCard[];
  filter: DepartmentFilter;
  selectedInteractionId: string | null;
  unreadByDepartment: Record<Department, number>;
  onSelectDepartment(filter: DepartmentFilter): void;
  onSelectInteraction(interactionId: string): void;
}

export function DepartmentQueue({
  cards,
  filter,
  selectedInteractionId,
  unreadByDepartment,
  onSelectDepartment,
  onSelectInteraction,
}: DepartmentQueueProps) {
  const unreadTotal = Object.values(unreadByDepartment).reduce(
    (total, count) => total + count,
    0,
  );
  const tabs: { value: DepartmentFilter; label: string; unread: number }[] = [
    { value: "ALL", label: "All", unread: unreadTotal },
    ...departments.map((department) => ({
      value: department,
      label: department,
      unread: unreadByDepartment[department],
    })),
  ];

  return (
    <section className="glass-panel overflow-hidden">
      <div className="border-b border-white/8 p-4">
        <h2 className="text-sm font-semibold text-white">Incoming handoffs</h2>
        <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Departments">
          {tabs.map((tab) => (
            <button
              aria-selected={filter === tab.value}
              className={`filter-chip ${filter === tab.value ? "filter-chip-active" : ""}`}
              key={tab.value}
              onClick={() => onSelectDepartment(tab.value)}
              role="tab"
              type="button"
            >
              {tab.label}
              {tab.unread > 0 && (
                <span
                  aria-label={`${tab.unread} unread`}
                  className="ml-1 rounded-full bg-cyan-200/15 px-1.5 py-0.5"
                >
                  {tab.unread}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>
      <div className="max-h-[36rem] space-y-2 overflow-y-auto p-3">
        {cards.map((card) => (
          <button
            aria-pressed={selectedInteractionId === card.interaction_id}
            className={`w-full rounded-xl border p-4 text-left transition ${
              selectedInteractionId === card.interaction_id
                ? "border-cyan-200/25 bg-cyan-200/8"
                : "border-transparent bg-white/[0.025] hover:border-white/10"
            }`}
            key={card.interaction_id}
            onClick={() => onSelectInteraction(card.interaction_id)}
            type="button"
          >
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-medium text-white">{card.department}</span>
              <span className={`rounded-full px-2 py-1 text-[10px] ${
                card.priority === "HIGH"
                  ? "bg-rose-300/10 text-rose-200"
                  : "bg-white/7 text-slate-400"
              }`}>
                {card.priority}
              </span>
            </div>
            <p className="mt-2 text-xs text-slate-300">{card.intent_summary}</p>
            <p className="mt-2 line-clamp-2 text-xs leading-5 text-slate-500">
              {card.escalation_reason}
            </p>
            <time className="mt-3 block text-[10px] text-slate-600">
              {new Date(card.timestamp).toLocaleString()}
            </time>
          </button>
        ))}
        {cards.length === 0 && (
          <p className="p-8 text-center text-sm text-slate-500">No handoffs yet</p>
        )}
      </div>
    </section>
  );
}
