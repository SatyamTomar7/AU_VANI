CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE customers (
  customer_id SERIAL PRIMARY KEY,
  cif_id TEXT UNIQUE NOT NULL,
  full_name TEXT NOT NULL,
  mobile_number TEXT UNIQUE NOT NULL,
  savings_accounts JSONB NOT NULL DEFAULT '[]'
    CHECK (jsonb_typeof(savings_accounts) = 'array' AND jsonb_array_length(savings_accounts) <= 3),
  fd_details JSONB,
  loan_details JSONB,
  credit_card_details JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE transactions (
  txn_id SERIAL PRIMARY KEY,
  cif_id TEXT NOT NULL REFERENCES customers(cif_id),
  account_last4 TEXT,
  txn_date TIMESTAMPTZ NOT NULL,
  description TEXT NOT NULL,
  txn_type TEXT NOT NULL,
  amount NUMERIC(12,2) NOT NULL,
  channel TEXT
);

CREATE UNIQUE INDEX transactions_idempotent_upsert_idx
  ON transactions (cif_id, account_last4, txn_date, description, amount);

CREATE TABLE card_controls (
  control_id SERIAL PRIMARY KEY,
  cif_id TEXT NOT NULL REFERENCES customers(cif_id),
  card_category TEXT CHECK (card_category IN ('DEBIT', 'CREDIT')),
  card_last4 TEXT NOT NULL,
  card_variant TEXT,
  temp_blocked BOOLEAN DEFAULT FALSE,
  perm_blocked BOOLEAN DEFAULT FALSE,
  ecom_enabled BOOLEAN DEFAULT TRUE,
  pos_enabled BOOLEAN DEFAULT TRUE,
  atm_enabled BOOLEAN DEFAULT TRUE,
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (cif_id, card_category, card_last4)
);

CREATE TABLE dispute_tickets (
  ticket_id UUID PRIMARY KEY,
  reference_id TEXT UNIQUE NOT NULL,
  cif_id TEXT NOT NULL REFERENCES customers(cif_id),
  interaction_id UUID,
  txn_reference TEXT,
  amount NUMERIC(12,2),
  description TEXT NOT NULL,
  priority TEXT DEFAULT 'HIGH',
  status TEXT DEFAULT 'OPEN',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE kb_chunks (
  id SERIAL PRIMARY KEY,
  source_doc TEXT NOT NULL,
  section TEXT NOT NULL,
  content TEXT NOT NULL,
  embedding vector(1536),
  tsv tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED
);

CREATE INDEX kb_chunks_embedding_hnsw_idx
  ON kb_chunks USING hnsw (embedding vector_cosine_ops);

CREATE INDEX kb_chunks_tsv_gin_idx
  ON kb_chunks USING gin (tsv);

-- Set hnsw.ef_search = 40 per session; tune for recall vs latency in Phase 8d.

CREATE TABLE rates_table (
  id SERIAL PRIMARY KEY,
  effective_date DATE NOT NULL DEFAULT '2026-04-23',
  category TEXT NOT NULL,
  product_name TEXT NOT NULL,
  tenure_or_slab TEXT,
  rate_percent NUMERIC(6,3),
  senior_citizen_rate NUMERIC(6,3),
  charges_or_notes TEXT,
  source_doc TEXT NOT NULL DEFAULT 'Rates at a Glance'
);

CREATE TABLE audit_logs (
  interaction_id UUID PRIMARY KEY,
  cif_id TEXT,
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ,
  language TEXT,
  auth_status TEXT NOT NULL DEFAULT 'UNVERIFIED',
  events_json JSONB NOT NULL DEFAULT '[]',
  escalated_to TEXT,
  outcome TEXT,
  clarification_count INT DEFAULT 0,
  low_confidence_streak INT DEFAULT 0,
  integration_mode TEXT NOT NULL DEFAULT 'SIMULATED_BANK_INTEGRATION'
);
