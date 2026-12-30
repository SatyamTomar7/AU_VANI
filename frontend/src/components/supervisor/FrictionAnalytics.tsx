import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { fetchFrictionAnalytics } from "../../services/api.service";
import type { FrictionAnalytics as FrictionAnalyticsData } from "../../types/supervisor.types";
import type { Department } from "../../types/call.types";

const departments: Department[] = [
  "Fraud Desk",
  "Cards Team",
  "Loans Team",
  "General Support",
];

export function FrictionAnalytics() {
  const [analytics, setAnalytics] = useState<FrictionAnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const loadingRef = useRef(false);

  const refresh = useCallback(async () => {
    if (loadingRef.current) {
      return;
    }
    loadingRef.current = true;
    setLoading(true);
    setError(null);
    try {
      setAnalytics(await fetchFrictionAnalytics());
    } catch (requestError) {
      setError(requestError instanceof Error
        ? requestError.message
        : "Unable to load friction analytics.");
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const initialRefresh = window.setTimeout(() => void refresh(), 0);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void refresh();
      }
    }, 15_000);
    return () => {
      window.clearTimeout(initialRefresh);
      window.clearInterval(timer);
    };
  }, [refresh]);

  const escalationCounts = departments.map((department) => ({
    department,
    count: analytics?.escalation_by_department.find(
      (item) => item.department === department,
    )?.count ?? 0,
  }));
  return (
    <section aria-label="Friction analytics" className="glass-panel p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="eyebrow">Operational insights</p>
          <h2 className="mt-2 text-lg font-semibold text-white">Friction analytics</h2>
        </div>
        <button
          className="secondary-button min-h-10"
          disabled={loading}
          onClick={() => void refresh()}
          type="button"
        >
          <RefreshCw className={loading ? "animate-spin" : ""} size={15} />
          Refresh
        </button>
      </div>

      {error && (
        <p className="mt-4 rounded-xl border border-rose-300/15 bg-rose-400/8 px-4 py-3 text-sm text-rose-200" role="alert">
          {error}
        </p>
      )}

      {loading && !analytics ? (
        <p className="py-8 text-center text-sm text-slate-400" role="status">Loading friction analytics…</p>
      ) : (
        <div className="mt-5 grid gap-3 md:grid-cols-2">
          <AnalyticsCard title="Top unresolved intents">
            <BarList
              emptyText="No unresolved intents"
              items={(analytics?.top_unresolved_intents ?? []).map((item) => ({
                label: item.intent,
                value: item.count,
              }))}
            />
          </AnalyticsCard>

          <AnalyticsCard title="Escalations by department">
            <BarList
              items={escalationCounts.map(({ department, count }) => ({
                label: department,
                value: count,
              }))}
            />
          </AnalyticsCard>

          <AnalyticsCard title="High-friction journeys">
            {(analytics?.high_friction_journeys.length ?? 0) > 0 ? (
              <ul className="space-y-2">
                {analytics?.high_friction_journeys.map((journey) => (
                  <li className="rounded-lg bg-white/[0.025] p-3" key={journey.interaction_id}>
                    <p className="break-all font-mono text-[10px] text-slate-400">
                      {journey.interaction_id}
                    </p>
                    <p className="mt-1 text-xs text-slate-300">
                      {journey.clarification_count} clarifications · {journey.low_confidence_streak} low-confidence turns
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-slate-500">No high-friction journeys</p>
            )}
          </AnalyticsCard>

          <AnalyticsCard title="Average latency">
            <div className="space-y-3">
              <LatencyMetric label="TTFA" value={analytics?.avg_latency_ms.ttfa_ms ?? null} />
              <LatencyMetric label="Turn latency" value={analytics?.avg_latency_ms.turn_latency_ms ?? null} />
              <LatencyMetric label="Backend lookup" value={analytics?.avg_latency_ms.backend_lookup_ms ?? null} />
            </div>
          </AnalyticsCard>

          <AnalyticsCard title="LLM provider usage">
            <BarList
              emptyText="No provider usage"
              items={(analytics?.provider_usage ?? []).map((item) => ({
                label: item.provider_used,
                value: item.calls,
              }))}
            />
          </AnalyticsCard>
        </div>
      )}
    </section>
  );
}

function AnalyticsCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <article className="rounded-xl border border-white/8 bg-black/10 p-4">
      <h3 className="mb-3 text-xs font-semibold text-slate-200">{title}</h3>
      {children}
    </article>
  );
}

function BarList({
  items,
  emptyText = "No data yet",
}: {
  items: { label: string; value: number }[];
  emptyText?: string;
}) {
  const max = Math.max(0, ...items.map(({ value }) => value));
  if (items.length === 0) {
    return <p className="text-xs text-slate-500">{emptyText}</p>;
  }
  return (
    <ul className="space-y-3">
      {items.map(({ label, value }) => (
        <li key={label}>
          <div className="mb-1 flex justify-between gap-3 text-[11px]">
            <span className="text-slate-400">{label}</span>
            <span className="text-slate-300">{value}</span>
          </div>
          <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-white/8">
            <div
              className="h-full rounded-full bg-cyan-300/75 transition-[width]"
              style={{ width: `${max === 0 ? 0 : (value / max) * 100}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

function LatencyMetric({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="flex items-center justify-between gap-3 text-xs">
      <span className="text-slate-400">{label}</span>
      <span className={value === null ? "text-slate-500" : "text-slate-200"}>
        {value === null ? "No data yet" : `${Math.round(value)} ms`}
      </span>
    </div>
  );
}
