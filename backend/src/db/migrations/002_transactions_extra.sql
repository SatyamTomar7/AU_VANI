ALTER TABLE transactions
  ADD COLUMN IF NOT EXISTS external_txn_id TEXT,
  ADD COLUMN IF NOT EXISTS product_category TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS transactions_external_txn_id_uidx
  ON transactions (external_txn_id);
