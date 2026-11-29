import { beforeEach, describe, expect, it } from 'vitest';
import type { Page, PosSaleDetail, ShiftReport, ShiftSummary } from '@erp/shared';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth.js';
import { openDb } from '../src/db.js';
import { json, signIn, type Client } from './helpers.js';

let db: ReturnType<typeof openDb>;
let app: Client;
let p1: number;

const open = (float: number, client: Client = app) => client.request('/api/shifts/open', json('POST', { opening_float: float }));
const close = (id: number, counted: number, client: Client = app, note = '') => client.request(`/api/shifts/${id}/close`, json('POST', { counted_cash: counted, note }));
const sell = (qty: number, cash: number, client: Client = app) => client.request('/api/pos/sales', json('POST', { lines: [{ product_id: p1, qty_milli: qty }], cash_received: cash }));
async function as(role: string): Promise<Client> {
  db.prepare('INSERT INTO users (username, name, role, password_hash) VALUES (?, ?, ?, ?)').run(role, role, role, hashPassword('rahasia-1234'));
  return signIn(createApp(db), role, 'rahasia-1234');
}

beforeEach(async () => {
  db = openDb(':memory:');
  app = await signIn(createApp(db));
  p1 = Number(db.prepare("INSERT INTO products (sku, name, base_unit, cost, price) VALUES ('P1', 'Gula Pasir 1 kg', 'kg', 10000, 20000)").run().lastInsertRowid);
  const wh = (db.prepare("SELECT id FROM warehouses WHERE code = 'TOKO'").get() as { id: number }).id;
  db.prepare("INSERT INTO stock_moves (product_id, warehouse_id, qty_milli, unit_cost, source_type) VALUES (?, ?, 100000, 10000, 'opening')").run(p1, wh);
});

describe('cashier shifts', () => {
  it('requires sign-in and blocks warehouse staff', async () => {
    expect((await createApp(db).request('/api/shifts')).status).toBe(401);
    const wh = await as('warehouse');
    expect((await wh.request('/api/shifts/current')).status).toBe(403);
    expect((await open(0, wh)).status).toBe(403);
  });

  it('opens a shift with a float and reports it as current', async () => {
    expect(await (await app.request('/api/shifts/current')).json()).toBeNull();
    const res = await open(200_000);
    expect(res.status).toBe(201);
    const s = (await res.json()) as ShiftReport;
    expect(s.number).toMatch(/^SHF\/\d{4}\/\d{2}\/0001$/);
    expect(s.status).toBe('open');
    expect(s.expected_cash).toBe(200_000);
    expect(((await (await app.request('/api/shifts/current')).json()) as ShiftReport).id).toBe(s.id);
  });

  it('refuses a second open shift for the same cashier', async () => {
    await open(100_000);
    expect((await open(50_000)).status).toBe(409);
  });

  it('rejects an invalid float', async () => {
    expect((await open(-1)).status).toBe(400);
    expect((await app.request('/api/shifts/open', json('POST', { opening_float: 1.5 }))).status).toBe(400);
    expect((await app.request('/api/shifts/open', json('POST', {}))).status).toBe(400);
  });

  it('attaches POS sales to the open shift and reports expected cash', async () => {
    const s = (await (await open(100_000)).json()) as ShiftReport;
    const sale = (await (await sell(2000, 50_000)).json()) as PosSaleDetail; // 40.000 + PPN 4.400
    expect(sale.total).toBe(44_400);
    const r = (await (await app.request(`/api/shifts/${s.id}`)).json()) as ShiftReport;
    expect(r.sales_count).toBe(1);
    expect(r.cash_sales).toBe(44_400);
    expect(r.expected_cash).toBe(144_400);
    expect(r.dpp).toBe(40_000);
    expect(r.sales.map((x) => x.number)).toEqual([sale.number]);
  });

  it('closes with a cash count and records over/short', async () => {
    const s = (await (await open(100_000)).json()) as ShiftReport;
    await sell(2000, 50_000);
    const short = (await (await close(s.id, 140_000, app, 'Kurang kembalian')).json()) as ShiftReport;
    expect(short.status).toBe('closed');
    expect(short.expected_cash).toBe(144_400);
    expect(short.counted_cash).toBe(140_000);
    expect(short.over_short).toBe(-4_400);
    expect(short.note).toBe('Kurang kembalian');
    const s2 = (await (await open(0)).json()) as ShiftReport;
    expect(((await (await close(s2.id, 500)).json()) as ShiftReport).over_short).toBe(500);
  });

  it('is immutable once closed: no second close, and later sales are not added', async () => {
    const s = (await (await open(100_000)).json()) as ShiftReport;
    expect((await close(s.id, 100_000)).status).toBe(200);
    expect((await close(s.id, 100_000)).status).toBe(409);
    await sell(1000, 30_000);
    const r = (await (await app.request(`/api/shifts/${s.id}`)).json()) as ShiftReport;
    expect(r.sales_count).toBe(0);
    expect(r.over_short).toBe(0);
    expect(await (await app.request('/api/shifts/current')).json()).toBeNull();
  });

  it('validates the count and 404s on a missing shift', async () => {
    const s = (await (await open(0)).json()) as ShiftReport;
    expect((await close(s.id, -5)).status).toBe(400);
    expect((await app.request(`/api/shifts/${s.id}/close`, json('POST', {}))).status).toBe(400);
    expect((await app.request('/api/shifts/999')).status).toBe(404);
    expect((await close(999, 0)).status).toBe(404);
  });

  it('lets a cashier see and close only their own shifts', async () => {
    const cashier = await as('cashier');
    const mine = (await (await open(50_000, cashier)).json()) as ShiftReport;
    const adminShift = (await (await open(10_000)).json()) as ShiftReport;
    expect((await cashier.request(`/api/shifts/${adminShift.id}`)).status).toBe(403);
    expect((await close(adminShift.id, 0, cashier)).status).toBe(403);
    const list = (await (await cashier.request('/api/shifts')).json()) as Page<ShiftSummary>;
    expect(list.items.map((x) => x.id)).toEqual([mine.id]);
    expect(((await (await app.request('/api/shifts')).json()) as Page<ShiftSummary>).total).toBe(2);
    // An admin may close the cashier's shift.
    expect((await close(mine.id, 50_000)).status).toBe(200);
  });

  it('filters the list by status', async () => {
    const s = (await (await open(0)).json()) as ShiftReport;
    await close(s.id, 0);
    await open(0);
    const closed = (await (await app.request('/api/shifts?status=closed')).json()) as Page<ShiftSummary>;
    expect(closed.total).toBe(1);
    expect((await app.request('/api/shifts?status=nope')).status).toBe(400);
  });
});
