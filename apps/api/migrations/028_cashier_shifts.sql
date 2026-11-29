-- A cashier shift: opened with a starting float, closed with a cash count. POS sales rung up while
-- the cashier has a shift open are attached to it. Closing freezes the expected cash and the
-- over/short, so a closed shift is immutable.
CREATE TABLE cashier_shifts (
  id INTEGER PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  cashier_id INTEGER NOT NULL REFERENCES users (id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  opening_float INTEGER NOT NULL CHECK (opening_float >= 0),
  opened_at TEXT NOT NULL,
  closed_at TEXT,
  sales_count INTEGER,
  cash_sales INTEGER,
  expected_cash INTEGER,
  counted_cash INTEGER CHECK (counted_cash IS NULL OR counted_cash >= 0),
  over_short INTEGER,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX idx_cashier_shifts_one_open ON cashier_shifts (cashier_id) WHERE status = 'open';
ALTER TABLE pos_sales ADD COLUMN shift_id INTEGER REFERENCES cashier_shifts (id);
CREATE INDEX idx_pos_sales_shift ON pos_sales (shift_id);
INSERT INTO document_prefixes (doc_type, prefix) VALUES ('cashier_shift', 'SHF');
