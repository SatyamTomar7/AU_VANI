import type {
  AuditLogRecord,
  AuditLogSummary,
  FrictionAnalytics,
} from "../types/supervisor.types";

const apiUrl = import.meta.env.VITE_API_URL || "http://localhost:4000";

export interface AuditLogsPage {
  items: AuditLogSummary[];
  total: number;
  limit: number;
  offset: number;
}

async function getAnalytics<T>(path: string): Promise<T> {
  const response = await fetch(`${apiUrl}/api/analytics${path}`, {
    headers: {
      "X-Analytics-Token": import.meta.env.VITE_ANALYTICS_TOKEN ?? "",
    },
  });
  if (!response.ok) {
    throw new Error(`ANALYTICS_REQUEST_FAILED_${response.status}`);
  }
  return response.json() as Promise<T>;
}

export function fetchAuditLogs(
  limit = 50,
  offset = 0,
): Promise<AuditLogsPage> {
  const query = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });
  return getAnalytics(`/audit-logs?${query.toString()}`);
}

export function fetchAuditLog(interactionId: string): Promise<AuditLogRecord> {
  return getAnalytics(`/audit-logs/${encodeURIComponent(interactionId)}`);
}

export function fetchFrictionAnalytics(): Promise<FrictionAnalytics> {
  return getAnalytics("/friction");
}
