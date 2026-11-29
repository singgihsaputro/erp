import { Hono } from 'hono';
import { shiftCloseSchema, shiftListQuerySchema, shiftOpenSchema, type Page, type ShiftReport, type ShiftSale, type ShiftSummary } from '@erp/shared';
import type { Db } from './db.js';
import { requireRole } from './auth.js';
import { HttpError, parse, parseId, readJson, type AppEnv } from './http.js';
import { getCompany, nextDocumentNumber } from './settings.js';
import { SALES_ROLES } from './sales-orders.js';

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
/** Roles that may close or read any cashier's shift; a cashier only sees their own. */
const SEE_ALL = ['super_admin', 'owner', 'admin'];

// Live figures come from the sales attached to the shift; a closed shift reads the frozen ones.
const SUMMARY = `SELECT s.id, s.number, s.cashier_id, u.name AS cashier_name, s.status, s.opening_float, s.opened_at, s.closed_at,
    COALESCE(s.sales_count, (SELECT COUNT(*) FROM pos_sales p WHERE p.shift_id = s.id)) AS sales_count,
    COALESCE(s.cash_sales, (SELECT COALESCE(SUM(p.total), 0) FROM pos_sales p WHERE p.shift_id = s.id)) AS cash_sales,
    COALESCE(s.expected_cash, s.opening_float + (SELECT COALESCE(SUM(p.total), 0) FROM pos_sales p WHERE p.shift_id = s.id)) AS expected_cash,
    s.counted_cash, s.over_short, s.note
  FROM cashier_shifts s JOIN users u ON u.id = s.cashier_id`;

export function shiftRoutes(db: Db) {
  const app = new Hono<AppEnv>();
  app.use('*', requireRole(...SALES_ROLES) as never);

  const report = (id: number): ShiftReport => {
    const head = db.prepare(`${SUMMARY} WHERE s.id = ?`).get(id) as ShiftSummary | undefined;
    if (!head) throw new HttpError(404, 'Shift not found');
    const t = db.prepare('SELECT COALESCE(SUM(dpp), 0) AS dpp, COALESCE(SUM(ppn), 0) AS ppn FROM pos_sales WHERE shift_id = ?').get(id) as { dpp: number; ppn: number };
    const sales = db.prepare('SELECT id, number, total, created_at FROM pos_sales WHERE shift_id = ? ORDER BY id').all(id) as ShiftSale[];
    return { ...head, ...t, company_name: getCompany(db).name, sales };
  };
  /** A cashier may only reach their own shifts. */
  const guard = (c: { get: (k: 'user') => { id: number; role: string } }, id: number): ShiftReport => {
    const r = report(id);
    const u = c.get('user');
    if (!SEE_ALL.includes(u.role) && r.cashier_id !== u.id) throw new HttpError(403, 'This shift belongs to another cashier');
    return r;
  };

  /** The signed-in user's open shift, or null. */
  app.get('/current', (c) => {
    const row = db.prepare("SELECT id FROM cashier_shifts WHERE cashier_id = ? AND status = 'open'").get(c.get('user').id) as { id: number } | undefined;
    return c.json(row ? report(row.id) : null);
  });

  app.get('/', (c) => {
    const q = parse(shiftListQuerySchema, c.req.query());
    const u = c.get('user');
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (q.status) { where.push('s.status = ?'); args.push(q.status); }
    if (!SEE_ALL.includes(u.role)) { where.push('s.cashier_id = ?'); args.push(u.id); }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (db.prepare(`SELECT COUNT(*) AS n FROM cashier_shifts s ${clause}`).get(...args) as { n: number }).n;
    const items = db.prepare(`${SUMMARY} ${clause} ORDER BY s.id DESC LIMIT ? OFFSET ?`).all(...args, q.page_size, (q.page - 1) * q.page_size) as ShiftSummary[];
    const body: Page<ShiftSummary> = { items, total, page: q.page, page_size: q.page_size };
    return c.json(body);
  });

  app.get('/:id', (c) => c.json(guard(c, parseId(c.req.param('id')))));

  app.post('/open', async (c) => {
    const input = parse(shiftOpenSchema, await readJson(c));
    const userId = c.get('user').id;
    const id = openShift(db, input.opening_float, userId);
    return c.json(report(id), 201);
  });

  app.post('/:id/close', async (c) => {
    const id = parseId(c.req.param('id'));
    const input = parse(shiftCloseSchema, await readJson(c));
    const before = guard(c, id);
    if (before.status === 'closed') throw new HttpError(409, 'This shift is already closed');
    closeShift(db, id, input.counted_cash, input.note);
    return c.json(report(id));
  });

  return app;
}

/** Opens a shift for a cashier with a starting float. One open shift per cashier. Also used by the demo seed. */
export function openShift(db: Db, openingFloat: number, userId: number, openedAt: string = new Date().toISOString()): number {
  return db.transaction(() => {
    if (db.prepare("SELECT 1 FROM cashier_shifts WHERE cashier_id = ? AND status = 'open'").get(userId)) {
      throw new HttpError(409, 'You already have an open shift; close it first');
    }
    const number = nextDocumentNumber(db, 'cashier_shift');
    return Number(db.prepare('INSERT INTO cashier_shifts (number, cashier_id, opening_float, opened_at) VALUES (?, ?, ?, ?)').run(number, userId, openingFloat, openedAt).lastInsertRowid);
  })();
}

/** Freezes the shift: expected cash is the float plus the cash taken in, over/short is the count minus expected. */
export function closeShift(db: Db, id: number, countedCash: number, note: string): void {
  db.transaction(() => {
    const sh = db.prepare('SELECT status, opening_float FROM cashier_shifts WHERE id = ?').get(id) as { status: string; opening_float: number } | undefined;
    if (!sh) throw new HttpError(404, 'Shift not found');
    if (sh.status === 'closed') throw new HttpError(409, 'This shift is already closed');
    const t = db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS cash FROM pos_sales WHERE shift_id = ?').get(id) as { n: number; cash: number };
    const expected = sh.opening_float + t.cash;
    db.prepare(
      `UPDATE cashier_shifts SET status = 'closed', closed_at = ?, sales_count = ?, cash_sales = ?, expected_cash = ?, counted_cash = ?, over_short = ?, note = ?, updated_at = ${NOW} WHERE id = ?`,
    ).run(new Date().toISOString(), t.n, t.cash, expected, countedCash, countedCash - expected, note, id);
  })();
}
