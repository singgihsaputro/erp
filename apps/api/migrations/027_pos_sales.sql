-- A POS sale is a cash sale over the counter. It is posted when it is rung up: stock leaves the
-- chosen warehouse at once, prices come from the product (tax-exclusive) with PPN added on top.
-- It is immutable; a mistake is corrected by a reversing document (void arrives with F031).
CREATE TABLE pos_sales (
  id INTEGER PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses (id),
  sale_date TEXT NOT NULL,
  ppn_rate_bp INTEGER NOT NULL,
  dpp INTEGER NOT NULL CHECK (dpp >= 0),
  ppn INTEGER NOT NULL CHECK (ppn >= 0),
  total INTEGER NOT NULL CHECK (total >= 0),
  cash_received INTEGER NOT NULL CHECK (cash_received >= 0),
  change_given INTEGER NOT NULL CHECK (change_given >= 0),
  cashier_id INTEGER NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_pos_sales_date ON pos_sales (sale_date);
CREATE TABLE pos_sale_lines (
  id INTEGER PRIMARY KEY,
  sale_id INTEGER NOT NULL REFERENCES pos_sales (id),
  product_id INTEGER NOT NULL REFERENCES products (id),
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (sale_id, product_id)
);
