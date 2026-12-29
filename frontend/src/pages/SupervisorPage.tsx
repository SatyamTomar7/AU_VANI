import { useEffect, useMemo, useState } from "react";
import { Activity, RefreshCw, ShieldAlert } from "lucide-react";
import { IntegrationBadge } from "../components/common/IntegrationBadge";
import { QueueSummary } from "../components/supervisor/QueueSummary";
import { createSupervisorSocket } from "../services/socket.service";
import {
  fetchAuditLogs,
  fetchFrictionAnalytics,
} from "../services/api.service";
import {
  clearDepartmentUnread,
  receiveHandoff,
  setAuditLogs,
  setDepartmentFilter,
  setFrictionAnalytics,
  setHandoffQueue,
  selectInteraction,
} from "../store/supervisorSlice";
import { useAppDispatch, useAppSelector } from "../store";
import type { DepartmentFilter } from "../store/supervisorSlice";
import type { Department } from "../types/call.types";

const filters: DepartmentFilter[] = [
  "ALL",
  "Fraud Desk",
  "Cards Team",
  "Loans Team",
  "General Support",
];

export function SupervisorPage() {
  const dispatch = useAppDispatch();
  const supervisor = useAppSelector((state) => state.supervisor);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const socket = createSupervisorSocket();
    socket.on("handoff:backlog", (cards) => dispatch(setHandoffQueue(cards)));
    socket.on("handoff:incoming", (card) => dispatch(receiveHandoff(card)));
    socket.on("connect_error", () => {
      setError("Supervisor authentication failed. Check VITE_ANALYTICS_TOKEN.");
    });
    socket.connect();
    return () => {
      socket.disconnect();
    };
  }, [dispatch]);

  const refreshAnalytics = async () => {
    setLoading(true);
    setError(null);
    try {
      const [page, friction] = await Promise.all([
        fetchAuditLogs(),
        fetchFrictionAnalytics(),
      ]);
      dispatch(setAuditLogs(page.items));
      dispatch(setFrictionAnalytics(friction));
    } catch (requestError) {
      setError(requestError instanceof Error
        ? requestError.message
        : "Unable to load supervisor analytics.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    void Promise.all([fetchAuditLogs(), fetchFrictionAnalytics()])
      .then(([page, friction]) => {
        if (active) {
          dispatch(setAuditLogs(page.items));
          dispatch(setFrictionAnalytics(friction));
        }
      })
      .catch((requestError: unknown) => {
        if (active) {
          setError(requestError instanceof Error
            ? requestError.message
            : "Unable to load supervisor analytics.");
        }
      });
    return () => {
      active = false;
    };
  }, [dispatch]);

  const visibleCards = useMemo(
    () => supervisor.handoffQueue.filter(
      (card) =>
        supervisor.departmentFilter === "ALL" ||
        card.department === supervisor.departmentFilter,
    ),
    [supervisor.departmentFilter, supervisor.handoffQueue],
  );
  const selectedCard = supervisor.handoffQueue.find(
    (card) => card.interaction_id === supervisor.selectedInteractionId,
  );

  const selectDepartment = (filter: DepartmentFilter) => {
    dispatch(setDepartmentFilter(filter));
    if (filter !== "ALL") {
      dispatch(clearDepartmentUnread(filter as Department));
    }
  };

  return (
    <main className="mx-auto w-full max-w-6xl px-4 pb-12 pt-7 sm:px-7 lg:pt-12">
      <div className="flex flex-wrap items-end justify-between gap-5">
        <div>
          <IntegrationBadge />
          <p className="eyebrow mt-7">Operations console</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
            Supervisor queue
          </h1>
          <p className="mt-2 text-sm text-slate-400">
            Live warm transfers and privacy-filtered journey context.
          </p>
        </div>
        <button
          className="secondary-button"
          disabled={loading}
          onClick={() => void refreshAnalytics()}
          type="button"
        >
          <RefreshCw className={loading ? "animate-spin" : ""} size={16} />
          Refresh analytics
        </button>
      </div>

      {error && (
        <p className="mt-6 rounded-xl border border-rose-300/15 bg-rose-400/8 px-4 py-3 text-sm text-rose-200">
          {error}
        </p>
      )}

      <section className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {supervisor.frictionAnalytics?.escalation_by_department.map((item) => (
          <article className="glass-panel-subtle p-4" key={item.department}>
            <p className="text-xs text-slate-400">{item.department}</p>
            <p className="mt-2 text-2xl font-semibold text-white">{item.count}</p>
            <p className="mt-1 text-xs text-slate-500">Escalations</p>
          </article>
        ))}
      </section>

      <div className="mt-8 grid gap-5 lg:grid-cols-[0.9fr_1.1fr]">
        <section className="glass-panel overflow-hidden">
          <div className="border-b border-white/8 p-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-white">Incoming handoffs</h2>
                <div className="mt-1">
                  <QueueSummary cards={supervisor.handoffQueue} />
                </div>
              </div>
              <Activity className="text-cyan-200" size={18} />
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {filters.map((filter) => (
                <button
                  className={`filter-chip ${supervisor.departmentFilter === filter ? "filter-chip-active" : ""}`}
                  key={filter}
                  onClick={() => selectDepartment(filter)}
                  type="button"
                >
                  {filter === "ALL" ? "All teams" : filter}
                  {filter !== "ALL" && supervisor.unreadByDepartment[filter] > 0 && (
                    <span className="ml-1 rounded-full bg-cyan-200/15 px-1.5 py-0.5">
                      {supervisor.unreadByDepartment[filter]}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
          <div className="max-h-[34rem] space-y-2 overflow-y-auto p-3">
            {visibleCards.map((card) => (
              <button
                className={`w-full rounded-xl border p-4 text-left transition ${
                  supervisor.selectedInteractionId === card.interaction_id
                    ? "border-cyan-200/25 bg-cyan-200/8"
                    : "border-transparent bg-white/[0.025] hover:border-white/10"
                }`}
                key={card.interaction_id}
                onClick={() => dispatch(selectInteraction(card.interaction_id))}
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
                <p className="mt-2 text-xs text-slate-400">{card.intent_summary}</p>
                <p className="mt-2 line-clamp-2 text-xs leading-5 text-slate-500">
                  {card.escalation_reason}
                </p>
                <time className="mt-3 block text-[10px] text-slate-600">
                  {new Date(card.timestamp).toLocaleString()}
                </time>
              </button>
            ))}
            {visibleCards.length === 0 && (
              <div className="p-8 text-center text-sm text-slate-500">
                No calls in this queue yet.
              </div>
            )}
          </div>
        </section>

        <section className="glass-panel min-h-96 p-5 sm:p-6">
          {selectedCard ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="eyebrow">Call context</p>
                  <h2 className="mt-2 text-xl font-semibold text-white">
                    {selectedCard.customer_name ?? "Unauthenticated caller"}
                  </h2>
                  <p className="mt-1 text-xs text-slate-400">
                    {selectedCard.masked_mobile ?? "Mobile not verified"} · {selectedCard.auth_status}
                  </p>
                </div>
                <span className="inline-flex items-center gap-2 rounded-full bg-amber-200/10 px-3 py-1.5 text-xs text-amber-100">
                  <ShieldAlert size={14} /> {selectedCard.department}
                </span>
              </div>
              <div className="mt-6 grid grid-cols-2 gap-3">
                <ContextField label="Intent" value={selectedCard.intent_summary} />
                <ContextField label="Sentiment" value={selectedCard.sentiment} />
                <ContextField label="Language" value={selectedCard.detected_language} />
                <ContextField label="Masked CIF" value={selectedCard.masked_cif ?? "—"} />
              </div>
              <div className="mt-5 rounded-xl border border-white/8 bg-black/10 p-4">
                <p className="text-xs font-medium text-slate-300">Escalation reason</p>
                <p className="mt-2 text-sm leading-6 text-slate-400">
                  {selectedCard.escalation_reason}
                </p>
              </div>
              <div className="mt-5">
                <p className="text-xs font-medium text-slate-300">Masked transcript</p>
                <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-xl border border-white/8 bg-black/10 p-4 font-sans text-xs leading-6 text-slate-400">
                  {selectedCard.masked_transcript || "No transcript available."}
                </pre>
              </div>
            </>
          ) : (
            <div className="grid min-h-80 place-items-center text-center">
              <div className="max-w-xs">
                <span className="icon-tile mx-auto size-12">
                  <Activity size={19} />
                </span>
                <h2 className="mt-4 text-sm font-semibold text-white">Select a handoff</h2>
                <p className="mt-2 text-xs leading-5 text-slate-500">
                  Context and masked transcript details appear here.
                </p>
              </div>
            </div>
          )}
        </section>
      </div>

      <section className="mt-6 glass-panel overflow-hidden">
        <div className="border-b border-white/8 px-5 py-4">
          <h2 className="text-sm font-semibold text-white">Recent audit logs</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead className="text-slate-500">
              <tr>
                <th className="px-5 py-3 font-medium">Call</th>
                <th className="px-5 py-3 font-medium">Started</th>
                <th className="px-5 py-3 font-medium">Auth</th>
                <th className="px-5 py-3 font-medium">Outcome</th>
                <th className="px-5 py-3 font-medium">Escalated to</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 text-slate-300">
              {supervisor.auditLogs.slice(0, 10).map((record) => (
                <tr key={record.interaction_id}>
                  <td className="max-w-40 truncate px-5 py-3 font-mono text-slate-400">
                    {record.interaction_id}
                  </td>
                  <td className="px-5 py-3">{new Date(record.started_at).toLocaleString()}</td>
                  <td className="px-5 py-3">{record.auth_status}</td>
                  <td className="px-5 py-3">{record.outcome ?? "—"}</td>
                  <td className="px-5 py-3">{record.escalated_to ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {supervisor.auditLogs.length === 0 && (
            <p className="px-5 py-8 text-center text-xs text-slate-500">
              No audit records available.
            </p>
          )}
        </div>
      </section>
    </main>
  );
}

function ContextField({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-white/8 bg-black/10 p-3">
      <p className="text-[11px] text-slate-500">{label}</p>
      <p className="mt-1 text-sm text-slate-200">{value}</p>
    </div>
  );
}
