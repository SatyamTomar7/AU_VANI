import { useCallback, useEffect, useState } from "react";
import { X } from "lucide-react";
import {
  fetchAuditLog,
  fetchAuditLogs,
  type AuditLogsPage,
} from "../../services/api.service";
import type {
  AuditLogRecord,
  AuditLogSummary,
} from "../../types/supervisor.types";

export interface AuditLogDrawerProps {
  open: boolean;
  onClose(): void;
}

const PAGE_SIZE = 20;

export function AuditLogDrawer({ open, onClose }: AuditLogDrawerProps) {
  const [page, setPage] = useState<AuditLogsPage | null>(null);
  const [offset, setOffset] = useState(0);
  const [selectedRecord, setSelectedRecord] = useState<AuditLogRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const loadPage = useCallback(async (nextOffset: number) => {
    setLoading(true);
    setError(null);
    try {
      const result = await fetchAuditLogs(PAGE_SIZE, nextOffset);
      setPage({
        ...result,
        items: [...result.items].sort(
          (a, b) => Date.parse(b.started_at) - Date.parse(a.started_at),
        ),
      });
      setOffset(nextOffset);
    } catch (requestError) {
      setError(getRequestError(requestError));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }
    const timer = window.setTimeout(() => void loadPage(0), 0);
    return () => window.clearTimeout(timer);
  }, [loadPage, open]);

  const selectRecord = async (record: AuditLogSummary) => {
    setSelectedRecord(null);
    setDetailLoading(true);
    setError(null);
    try {
      setSelectedRecord(await fetchAuditLog(record.interaction_id));
    } catch (requestError) {
      setError(getRequestError(requestError));
    } finally {
      setDetailLoading(false);
    }
  };

  const copyInteractionId = async () => {
    if (!selectedRecord) {
      return;
    }
    setCopyError(null);
    setCopied(false);
    try {
      await navigator.clipboard.writeText(selectedRecord.interaction_id);
      setCopied(true);
    } catch {
      setCopyError("Unable to copy interaction ID.");
    }
  };

  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/65" onMouseDown={onClose}>
      <aside
        aria-labelledby="audit-drawer-title"
        aria-modal="true"
        className="h-full w-full max-w-3xl overflow-y-auto border-l border-white/10 bg-[#0b1220] p-4 shadow-2xl sm:p-6"
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="eyebrow">Privacy-filtered history</p>
            <h2 className="mt-2 text-xl font-semibold text-white" id="audit-drawer-title">
              Audit log
            </h2>
          </div>
          <button aria-label="Close audit log" className="icon-button" onClick={onClose} type="button">
            <X size={18} />
          </button>
        </div>

        {error && (
          <p className="mt-5 rounded-xl border border-rose-300/15 bg-rose-400/8 px-4 py-3 text-sm text-rose-200" role="alert">
            {error}
          </p>
        )}

        <section className="mt-6">
          <h3 className="text-sm font-semibold text-white">Interactions</h3>
          {loading ? (
            <p className="py-8 text-center text-sm text-slate-400" role="status">Loading audit logs…</p>
          ) : page && page.items.length > 0 ? (
            <>
              <div className="mt-3 space-y-2">
                {page.items.map((record) => (
                  <AuditLogRow
                    key={record.interaction_id}
                    onClick={() => void selectRecord(record)}
                    record={record}
                    selected={record.interaction_id === selectedRecord?.interaction_id}
                  />
                ))}
              </div>
              <div className="mt-4 flex items-center justify-between text-xs text-slate-400">
                <span>{offset + 1}–{Math.min(offset + page.items.length, page.total)} of {page.total}</span>
                <div className="flex gap-2">
                  <button
                    className="secondary-button min-h-9 px-3 py-1 text-xs"
                    disabled={offset === 0 || loading}
                    onClick={() => void loadPage(Math.max(0, offset - PAGE_SIZE))}
                    type="button"
                  >
                    Previous
                  </button>
                  <button
                    className="secondary-button min-h-9 px-3 py-1 text-xs"
                    disabled={offset + page.items.length >= page.total || loading}
                    onClick={() => void loadPage(offset + PAGE_SIZE)}
                    type="button"
                  >
                    Next
                  </button>
                </div>
              </div>
            </>
          ) : !error && (
            <p className="py-8 text-center text-sm text-slate-500">No audit records available.</p>
          )}
        </section>

        <section className="mt-7 border-t border-white/8 pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-white">Event timeline</h3>
            {selectedRecord && (
              <button
                className="secondary-button min-h-9 px-3 py-1 text-xs"
                onClick={() => void copyInteractionId()}
                type="button"
              >
                {copied ? "Copied ID" : "Copy ID"}
              </button>
            )}
          </div>
          {copyError && <p className="mt-2 text-xs text-rose-200" role="alert">{copyError}</p>}
          {detailLoading ? (
            <p className="py-8 text-center text-sm text-slate-400" role="status">Loading event timeline…</p>
          ) : selectedRecord ? (
            <div className="mt-3">
              <p className="break-all font-mono text-[11px] text-slate-500">
                {selectedRecord.interaction_id}
              </p>
              <ol className="mt-4 space-y-3">
                {selectedRecord.events_json.map((event, index) => (
                  <TimelineEvent event={event} key={index} />
                ))}
                {selectedRecord.events_json.length === 0 && (
                  <li className="text-sm text-slate-500">No events recorded.</li>
                )}
              </ol>
            </div>
          ) : (
            <p className="py-8 text-center text-sm text-slate-500">
              Select an interaction to view its events.
            </p>
          )}
        </section>
      </aside>
    </div>
  );
}

function AuditLogRow({
  record,
  selected,
  onClick,
}: {
  record: AuditLogSummary;
  selected: boolean;
  onClick(): void;
}) {
  return (
    <button
      className={`w-full rounded-xl border p-3 text-left ${
        selected ? "border-cyan-200/25 bg-cyan-200/8" : "border-white/5 bg-white/[0.025]"
      }`}
      onClick={onClick}
      type="button"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="break-all font-mono text-[11px] text-slate-300">{record.interaction_id}</span>
        <time className="text-[10px] text-slate-500">{new Date(record.started_at).toLocaleString()}</time>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <span className="rounded-full bg-slate-300/10 px-2 py-1 text-[10px] text-slate-300">
          {record.outcome ?? "No outcome"}
        </span>
        <span className={`rounded-full px-2 py-1 text-[10px] ${
          record.escalated_to
            ? "bg-amber-300/10 text-amber-100"
            : "bg-slate-300/10 text-slate-400"
        }`}>
          {record.escalated_to ?? "No department"}
        </span>
      </div>
    </button>
  );
}

function TimelineEvent({ event }: { event: unknown }) {
  const record = isRecord(event) ? event : {};
  const payload = "payload" in record ? record.payload : record;
  const timestamp = typeof record.timestamp === "string" || typeof record.timestamp === "number"
    ? new Date(record.timestamp).toLocaleString()
    : "Time unavailable";
  const eventType = typeof record.type === "string" ? record.type : "Unknown event";

  return (
    <li className="rounded-xl border border-white/8 bg-black/10 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-cyan-100">{eventType}</span>
        <time className="text-[10px] text-slate-500">{timestamp}</time>
      </div>
      <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words text-[11px] leading-5 text-slate-400">
        {JSON.stringify(payload, null, 2)}
      </pre>
    </li>
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getRequestError(error: unknown): string {
  if (error instanceof Error && error.message.endsWith("_401")) {
    return "Analytics access rejected (401). Check VITE_ANALYTICS_TOKEN.";
  }
  return error instanceof Error ? error.message : "Unable to load audit logs.";
}
