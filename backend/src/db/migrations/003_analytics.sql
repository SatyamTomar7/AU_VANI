CREATE INDEX IF NOT EXISTS audit_logs_started_at_desc_idx
  ON audit_logs (started_at DESC);

CREATE INDEX IF NOT EXISTS audit_logs_events_json_path_idx
  ON audit_logs USING GIN (events_json jsonb_path_ops);
