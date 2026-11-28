import { beforeEach, describe, expect, it } from 'vitest';
import type { Page, PosProduct, PosSaleDetail, PosSaleSummary } from '@erp/shared';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth.js';
import { openDb } from '../src/db.js';
import { json, signIn, type Client } from './helpers.js';

let db: ReturnType<typeof openDb>;
let app: Client;
let p1: number;
let p2: number;
let wh: number;

const onHand = (product: number) => (db.prepare('SELECT COALESCE(SUM(qty_milli), 0) AS q FROM stock_moves WHERE product_id = ? AND warehouse_id = ?').get(product, wh) as { q: number }).q;
const sell = (lines: { product_id: number; qty_milli: number }[], cash: number, extra: object = {}, client: Client = app) =>
  client.request('/api/pos/sales', json('POST', { lines, cash_received: cash, ...extra }));
async function as(role: string): Promise<Client> {
  db.prepare('INSERT INTO users (username, name, role, password_hash) VALUES (?, ?, ?, ?)').run(role, role, role, hashPassword('rahasia-1234'));
  return signIn(createApp(db), role, 'rahasia-1234');
}

beforeEach(async () => {
  db = openDb(':memory:');
  app = await signIn(createApp(db));
  p1 = Number(db.prepare("INSERT INTO products (sku, barcode, name, base_unit, cost, price) VALUES ('P1', '8991111', 'Gula Pasir 1 kg', 'kg', 10000, 20000)").run().lastInsertRowid);
  p2 = Number(db.prepare("INSERT INTO products (sku, barcode, name, base_unit, cost, price) VALUES ('P2', '8992222', 'Beras 5 kg', 'pcs', 60000, 80000)").run().lastInsertRowid);
  wh = (db.prepare("SELECT id FROM warehouses WHERE code = 'TOKO'").get() as { id: number }).id;
  for (const p of [p1, p2]) db.prepare("INSERT INTO stock_moves (product_id, warehouse_id, qty_milli, unit_cost, source_type) VALUES (?, ?, 10000, 10000, 'opening')").run(p, wh);
});

describe('POS checkout', () => {
  it('rings up a cash sale: totals with PPN, change, stock out and a numbered receipt', async () => {
    const res = await sell([{ product_id: p1, qty_milli: 1500 }, { product_id: p2, qty_milli: 1000 }], 150_000);
    expect(res.status).toBe(201);
    const s = (await res.json()) as PosSaleDetail;
    expect(s.number).toMatch(/^POS\/\d{4}\/\d{2}\/0001$/);
    expect(s.dpp).toBe(110_000); // 1.5 × 20.000 + 80.000
    expect(s.ppn).toBe(12_100);
    expect(s.total).toBe(122_100);
    expect(s.change_given).toBe(27_900);
    expect(s.lines.map((l) => l.amount)).toEqual([30_000, 80_000]);
    expect(onHand(p1)).toBe(8500);
    expect(onHand(p2)).toBe(9000);
    const move = db.prepare("SELECT source_type, qty_milli FROM stock_moves WHERE source_id = ? AND source_type = 'pos_sale' AND product_id = ?").get(s.id, p1) as { qty_milli: number };
    expect(move.qty_milli).toBe(-1500);
    const second = (await (await sell([{ product_id: p1, qty_milli: 1000 }], 22_200)).json()) as PosSaleDetail;
    expect(second.number.endsWith('/0002')).toBe(true);
    expect(second.change_given).toBe(0);
  });

  it('ignores any price the client sends and uses the product price', async () => {
    const s = (await (await sell([{ product_id: p1, qty_milli: 1000, unit_price: 1 } as never], 50_000)).json()) as PosSaleDetail;
    expect(s.lines[0].unit_price).toBe(20_000);
  });

  it('lists receipts and shows one', async () => {
    const s = (await (await sell([{ product_id: p1, qty_milli: 1000 }], 30_000)).json()) as PosSaleDetail;
    const list = (await (await app.request('/api/pos/sales')).json()) as Page<PosSaleSummary>;
    expect(list.total).toBe(1);
    expect(list.items[0]).toMatchObject({ number: s.number, total: 22_200, line_count: 1 });
    const one = (await (await app.request(`/api/pos/sales/${s.id}`)).json()) as PosSaleDetail;
    expect(one.company_name).toBeTruthy();
    expect((await app.request('/api/pos/sales/999')).status).toBe(404);
  });

  it('refuses cash below the total and selling more than is in stock, posting nothing', async () => {
    const short = await sell([{ product_id: p1, qty_milli: 1000 }], 22_199);
    expect(short.status).toBe(409);
    const tooMany = await sell([{ product_id: p1, qty_milli: 10_001 }], 1_000_000);
    expect(tooMany.status).toBe(409);
    expect(((await tooMany.json()) as { error: string }).error).toMatch(/in stock/);
    expect(onHand(p1)).toBe(10_000);
    expect(((await (await app.request('/api/pos/sales')).json()) as Page<PosSaleSummary>).total).toBe(0);
  });

  it('refuses archived products and an archived warehouse', async () => {
    db.prepare("UPDATE products SET archived_at = '2026-01-01' WHERE id = ?").run(p2);
    expect((await sell([{ product_id: p2, qty_milli: 1000 }], 100_000)).status).toBe(409);
    db.prepare("INSERT INTO warehouses (code, name, archived_at) VALUES ('OLD', 'Lama', '2026-01-01')").run();
    const old = (db.prepare("SELECT id FROM warehouses WHERE code = 'OLD'").get() as { id: number }).id;
    expect((await sell([{ product_id: p1, qty_milli: 1000 }], 30_000, { warehouse_id: old })).status).toBe(409);
  });

  it('validates the cart', async () => {
    expect((await sell([], 1000)).status).toBe(400);
    expect((await sell([{ product_id: p1, qty_milli: 0 }], 1000)).status).toBe(400);
    expect((await sell([{ product_id: p1, qty_milli: 1.5 }], 1000)).status).toBe(400);
    expect((await sell([{ product_id: p1, qty_milli: 1000 }], -1)).status).toBe(400);
    expect((await sell([{ product_id: p1, qty_milli: 1000 }], 22.5)).status).toBe(400);
    expect((await sell([{ product_id: p1, qty_milli: 1000 }, { product_id: p1, qty_milli: 1000 }], 100_000)).status).toBe(400);
    expect((await sell([{ product_id: 9999, qty_milli: 1000 }], 100_000)).status).toBe(404);
  });

  it('finds products by barcode, SKU or name with stock, exact match first', async () => {
    const by = async (q: string) => (await (await app.request(`/api/pos/products?q=${q}`)).json()) as PosProduct[];
    expect((await by('8992222'))[0]).toMatchObject({ id: p2, price: 80_000, on_hand_milli: 10_000 });
    expect((await by('gula')).map((p) => p.id)).toEqual([p1]);
    expect(await by('tidak-ada')).toEqual([]);
    db.prepare("UPDATE products SET archived_at = '2026-01-01' WHERE id = ?").run(p1);
    expect(await by('P1')).toEqual([]);
  });

  it('needs sign-in and a sales role', async () => {
    expect((await createApp(db).request('/api/pos/sales')).status).toBe(401);
    expect((await createApp(db).request('/api/pos/sales', json('POST', {}))).status).toBe(401);
    const wh2 = await as('warehouse');
    expect((await wh2.request('/api/pos/products')).status).toBe(403);
    expect((await sell([{ product_id: p1, qty_milli: 1000 }], 30_000, {}, wh2)).status).toBe(403);
    const cashier = await as('cashier');
    expect((await sell([{ product_id: p1, qty_milli: 1000 }], 30_000, {}, cashier)).status).toBe(201);
  });
});
