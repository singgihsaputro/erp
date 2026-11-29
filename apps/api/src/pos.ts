import { Hono } from 'hono';
import { posProductQuerySchema, posSaleInputSchema, posSaleListQuerySchema, type Page, type PosProduct, type PosSaleDetail, type PosSaleInput, type PosSaleLine, type PosSaleSummary } from '@erp/shared';
import type { Db } from './db.js';
import { requireRole } from './auth.js';
import { HttpError, parse, parseId, readJson, type AppEnv } from './http.js';
import { jakartaToday } from './batches.js';
import { getCompany, nextDocumentNumber } from './settings.js';
import { postStockMove } from './stock.js';
import { SALES_ROLES } from './sales-orders.js';

const qty = (milli: number) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 }).format(milli / 1000);
const AMOUNT = 'CAST(ROUND(l.qty_milli * l.unit_price / 1000.0) AS INTEGER)';

const SUMMARY = `SELECT s.id, s.number, s.sale_date, w.name AS warehouse_name, u.name AS cashier_name, s.total, s.cash_received, s.change_given,
    (SELECT COUNT(*) FROM pos_sale_lines l WHERE l.sale_id = s.id) AS line_count, s.created_at
  FROM pos_sales s JOIN warehouses w ON w.id = s.warehouse_id JOIN users u ON u.id = s.cashier_id`;

function resolveWarehouse(db: Db, id: number | undefined): number {
  const w = (id
    ? db.prepare('SELECT id, archived_at FROM warehouses WHERE id = ?').get(id)
    : db.prepare('SELECT id, archived_at FROM warehouses WHERE archived_at IS NULL ORDER BY is_default DESC, id LIMIT 1').get()) as
    | { id: number; archived_at: string | null }
    | undefined;
  if (!w) throw new HttpError(404, 'Warehouse not found');
  if (w.archived_at) throw new HttpError(409, 'Warehouse is archived');
  return w.id;
}

/**
 * Rings up a cash sale: prices come from the product (tax-exclusive), PPN is added at the company rate,
 * stock leaves the warehouse at once. A product may be on the cart once; archived products, stock short
 * of the quantity, and cash below the total are all refused with 409 and nothing is posted. Also used by the demo seed.
 */
export function createPosSale(db: Db, input: PosSaleInput, userId: number): number {
  const data = posSaleInputSchema.parse(input);
  const warehouseId = resolveWarehouse(db, data.warehouse_id);
  const product = db.prepare('SELECT name, price, archived_at FROM products WHERE id = ?');
  const onHand = db.prepare('SELECT COALESCE(SUM(qty_milli), 0) AS q FROM stock_moves WHERE product_id = ? AND warehouse_id = ?');
  const seen = new Set<number>();
  let dpp = 0;
  const priced = data.lines.map((l, i) => {
    if (seen.has(l.product_id)) throw new HttpError(400, `Line ${i + 1}: product is listed twice`);
    seen.add(l.product_id);
    const p = product.get(l.product_id) as { name: string; price: number; archived_at: string | null } | undefined;
    if (!p) throw new HttpError(404, `Line ${i + 1}: product not found`);
    if (p.archived_at) throw new HttpError(409, `Line ${i + 1}: ${p.name} is archived and cannot be sold`);
    const have = (onHand.get(l.product_id, warehouseId) as { q: number }).q;
    if (l.qty_milli > have) throw new HttpError(409, `Line ${i + 1}: only ${qty(have)} of ${p.name} in stock, cannot sell ${qty(l.qty_milli)}`);
    dpp += Math.round((l.qty_milli * p.price) / 1000);
    return { ...l, unit_price: p.price };
  });
  const rate = getCompany(db).ppn_rate_bp;
  const ppn = Math.round((dpp * rate) / 10_000);
  const total = dpp + ppn;
  if (data.cash_received < total) throw new HttpError(409, `Cash received is short: the total is ${total} and only ${data.cash_received} was given`);
  return db.transaction(() => {
    const shiftId = (db.prepare("SELECT id FROM cashier_shifts WHERE cashier_id = ? AND status = 'open'").get(userId) as { id: number } | undefined)?.id ?? null;
    const number = nextDocumentNumber(db, 'pos_sale');
    const id = Number(
      db
        .prepare('INSERT INTO pos_sales (number, warehouse_id, sale_date, ppn_rate_bp, dpp, ppn, total, cash_received, change_given, cashier_id, shift_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(number, warehouseId, jakartaToday(), rate, dpp, ppn, total, data.cash_received, data.cash_received - total, userId, shiftId).lastInsertRowid,
    );
    for (const l of priced) {
      db.prepare('INSERT INTO pos_sale_lines (sale_id, product_id, qty_milli, unit_price) VALUES (?, ?, ?, ?)').run(id, l.product_id, l.qty_milli, l.unit_price);
      postStockMove(db, { productId: l.product_id, warehouseId, qtyMilli: -l.qty_milli, unitCost: 0, sourceType: 'pos_sale', sourceId: id, note: number });
    }
    return id;
  })();
}

export function posRoutes(db: Db) {
  const app = new Hono<AppEnv>();
  app.use('*', requireRole(...SALES_ROLES) as never);

  /** Product lookup for the till: an exact barcode or SKU match comes first. Shows stock in the warehouse. */
  app.get('/products', (c) => {
    const q = parse(posProductQuerySchema, c.req.query());
    const warehouseId = resolveWarehouse(db, q.warehouse_id);
    const term = q.q ?? '';
    const like = `%${term.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    const items = db
      .prepare(
        `SELECT p.id, p.sku, p.barcode, p.name, p.base_unit, p.price,
           (SELECT COALESCE(SUM(m.qty_milli), 0) FROM stock_moves m WHERE m.product_id = p.id AND m.warehouse_id = ?) AS on_hand_milli
         FROM products p
         WHERE p.archived_at IS NULL AND (p.name LIKE ? ESCAPE '\\' OR p.sku LIKE ? ESCAPE '\\' OR p.barcode LIKE ? ESCAPE '\\')
         ORDER BY (p.barcode = ? OR p.sku = ?) DESC, p.name COLLATE NOCASE LIMIT 24`,
      )
      .all(warehouseId, like, like, like, term, term) as PosProduct[];
    return c.json(items);
  });

  app.get('/sales', (c) => {
    const q = parse(posSaleListQuerySchema, c.req.query());
    const clause = q.date ? 'WHERE s.sale_date = ?' : '';
    const args = q.date ? [q.date] : [];
    const total = (db.prepare(`SELECT COUNT(*) AS n FROM pos_sales s ${clause}`).get(...args) as { n: number }).n;
    const items = db.prepare(`${SUMMARY} ${clause} ORDER BY s.id DESC LIMIT ? OFFSET ?`).all(...args, q.page_size, (q.page - 1) * q.page_size) as PosSaleSummary[];
    const body: Page<PosSaleSummary> = { items, total, page: q.page, page_size: q.page_size };
    return c.json(body);
  });

  const detail = (id: number): PosSaleDetail => {
    const head = db.prepare(`${SUMMARY} WHERE s.id = ?`).get(id) as PosSaleSummary | undefined;
    if (!head) throw new HttpError(404, 'POS sale not found');
    const extra = db.prepare('SELECT ppn_rate_bp, dpp, ppn FROM pos_sales WHERE id = ?').get(id) as Pick<PosSaleDetail, 'ppn_rate_bp' | 'dpp' | 'ppn'>;
    const co = getCompany(db);
    const lines = db
      .prepare(
        `SELECT l.product_id, p.sku, p.name, p.base_unit, l.qty_milli, l.unit_price, ${AMOUNT} AS amount
         FROM pos_sale_lines l JOIN products p ON p.id = l.product_id WHERE l.sale_id = ? ORDER BY l.id`,
      )
      .all(id) as PosSaleLine[];
    return { ...head, ...extra, company_name: co.name, company_address: co.address, company_phone: co.phone, company_npwp: co.npwp, lines };
  };

  app.get('/sales/:id', (c) => c.json(detail(parseId(c.req.param('id')))));

  app.post('/sales', async (c) => {
    const input = parse(posSaleInputSchema, await readJson(c));
    return c.json(detail(createPosSale(db, input, c.get('user').id)), 201);
  });

  return app;
}
