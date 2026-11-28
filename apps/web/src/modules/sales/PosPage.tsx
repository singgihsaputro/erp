import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatRupiah, type Page, type PosProduct, type PosSaleDetail, type PosSaleSummary } from '@erp/shared';
import { api } from '../../lib/api';
import { Modal } from '../stock/StockPage';

const PAGE_SIZE = 50;
const qty = (milli: number) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 }).format(milli / 1000);
const field = 'w-full rounded border border-slate-300 px-2 py-1.5 text-sm';
const parseQty = (s: string) => Math.round(Number(s.replace(',', '.')) * 1000);
const parseMoney = (s: string) => Number(s.replace(/[.\s]/g, '').replace(',', '.'));

interface CartLine { product: PosProduct; qty: string }

export default function PosPage() {
  const [tab, setTab] = useState<'till' | 'sales'>('till');
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">POS</h1>
        <div role="tablist" className="ml-auto flex gap-1 text-sm">
          {(['till', 'sales'] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} className={`rounded px-3 py-1.5 ${tab === t ? 'bg-slate-900 text-white' : 'border'}`} onClick={() => setTab(t)}>
              {t === 'till' ? 'Checkout' : 'Receipts'}
            </button>
          ))}
        </div>
      </div>
      {tab === 'till' ? <Till /> : <Receipts />}
    </section>
  );
}

function Till() {
  const qc = useQueryClient();
  const [term, setTerm] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [cash, setCash] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<number | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const products = useQuery({
    queryKey: ['pos', 'products', term],
    queryFn: () => api<PosProduct[]>(`/pos/products?q=${encodeURIComponent(term)}`),
    placeholderData: keepPreviousData,
  });
  const settings = useQuery({ queryKey: ['settings', 'company'], queryFn: () => api<{ ppn_rate_bp: number }>('/settings/company') });
  const rate = settings.data?.ppn_rate_bp ?? 1100;

  const add = (p: PosProduct) => {
    setError(null);
    setCart((c) => {
      const i = c.findIndex((l) => l.product.id === p.id);
      if (i < 0) return [...c, { product: p, qty: '1' }];
      return c.map((l, j) => (j === i ? { ...l, qty: String(Number(l.qty.replace(',', '.') || 0) + 1) } : l));
    });
  };
  // A scanner types the barcode and presses Enter: an exact barcode/SKU match goes straight to the cart.
  const submitSearch = () => {
    const t = term.trim();
    const hit = products.data?.find((p) => p.barcode === t || p.sku.toLowerCase() === t.toLowerCase()) ?? (products.data?.length === 1 ? products.data[0] : undefined);
    if (hit && t) { add(hit); setTerm(''); }
  };

  const lines = cart.map((l) => ({ ...l, milli: parseQty(l.qty) }));
  const valid = lines.every((l) => Number.isInteger(l.milli) && l.milli > 0);
  const dpp = lines.reduce((s, l) => s + (valid ? Math.round((l.milli * l.product.price) / 1000) : 0), 0);
  const ppn = Math.round((dpp * rate) / 10_000);
  const total = dpp + ppn;
  const cashValue = cash === '' ? 0 : parseMoney(cash);
  const change = cashValue - total;
  const canPay = cart.length > 0 && valid && Number.isFinite(cashValue) && change >= 0;

  const pay = useMutation({
    mutationFn: () => api<PosSaleDetail>('/pos/sales', { method: 'POST', body: { lines: lines.map((l) => ({ product_id: l.product.id, qty_milli: l.milli })), cash_received: cashValue } }),
    onSuccess: (s) => {
      setCart([]); setCash(''); setTerm(''); setReceipt(s.id);
      for (const k of ['pos', 'stock']) qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e) => setError(e.message),
  });
  useEffect(() => { if (receipt === null) searchRef.current?.focus(); }, [receipt]);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div>
        <input ref={searchRef} aria-label="Scan or search product" className={field} placeholder="Scan a barcode or type a name / SKU, then Enter" value={term}
          onChange={(e) => setTerm(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submitSearch(); } }} />
        {products.isPending && <p className="mt-3 text-sm text-slate-500">Loading products…</p>}
        {products.isError && <p role="alert" className="mt-3 text-sm text-red-700">Could not load products: {products.error.message}{' '}<button className="underline" onClick={() => products.refetch()}>Retry</button></p>}
        {products.data?.length === 0 && <p className="mt-3 rounded border border-dashed p-4 text-center text-sm text-slate-500">No product matches “{term}”.</p>}
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {products.data?.map((p) => (
            <li key={p.id}>
              <button className="w-full rounded border bg-white p-2 text-left text-sm hover:border-slate-900 disabled:opacity-50" disabled={p.on_hand_milli <= 0} onClick={() => add(p)}>
                <span className="block font-medium">{p.name}</span>
                <span className="block text-xs text-slate-500">{p.sku} · {p.on_hand_milli > 0 ? `${qty(p.on_hand_milli)} ${p.base_unit} in stock` : 'Out of stock'}</span>
                <span className="block">{formatRupiah(p.price)}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="rounded border bg-white p-3">
        <h2 className="mb-2 font-semibold">Cart</h2>
        {cart.length === 0 && <p className="rounded border border-dashed p-4 text-center text-sm text-slate-500">The cart is empty. Scan or tap a product to add it.</p>}
        {cart.length > 0 && (
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase text-slate-500"><tr><th className="py-1">Product</th><th className="w-20 text-right">Qty</th><th className="text-right">Amount</th><th /></tr></thead>
            <tbody className="divide-y">
              {lines.map((l) => (
                <tr key={l.product.id}>
                  <td className="py-1.5">{l.product.name}<div className="text-xs text-slate-500">{formatRupiah(l.product.price)} / {l.product.base_unit}</div></td>
                  <td><input aria-label={`Quantity ${l.product.name}`} inputMode="decimal" className={`${field} text-right`} value={l.qty}
                    onChange={(e) => setCart(cart.map((c) => (c.product.id === l.product.id ? { ...c, qty: e.target.value } : c)))} /></td>
                  <td className="text-right">{Number.isInteger(l.milli) && l.milli > 0 ? formatRupiah(Math.round((l.milli * l.product.price) / 1000)) : '—'}</td>
                  <td className="pl-2"><button aria-label={`Remove ${l.product.name}`} className="text-slate-500 hover:text-red-700" onClick={() => setCart(cart.filter((c) => c.product.id !== l.product.id))}>✕</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <dl className="mt-3 ml-auto grid max-w-xs grid-cols-2 gap-x-4 gap-y-1 text-sm">
          <dt>DPP</dt><dd className="text-right">{formatRupiah(dpp)}</dd>
          <dt>PPN {rate / 100}%</dt><dd className="text-right">{formatRupiah(ppn)}</dd>
          <dt className="text-base font-semibold">Total</dt><dd className="text-right text-base font-semibold">{formatRupiah(total)}</dd>
        </dl>
        <form className="mt-3 grid gap-2 text-sm" onSubmit={(e) => { e.preventDefault(); setError(null); pay.mutate(); }}>
          <label>Cash received
            <input className={`${field} text-right`} inputMode="numeric" value={cash} placeholder="0" onChange={(e) => setCash(e.target.value)} />
          </label>
          <div className="flex flex-wrap gap-1">
            <button type="button" className="rounded border px-2 py-1" disabled={total === 0} onClick={() => setCash(String(total))}>Exact</button>
            {[50_000, 100_000].map((n) => <button key={n} type="button" className="rounded border px-2 py-1" onClick={() => setCash(String(n))}>{formatRupiah(n)}</button>)}
          </div>
          <p className="text-right">{change >= 0 && cart.length > 0 ? <>Change <strong>{formatRupiah(change)}</strong></> : cart.length > 0 ? <span className="text-red-700">Short by {formatRupiah(-change)}</span> : null}</p>
          {error && <p role="alert" className="rounded bg-red-50 px-3 py-2 text-red-700">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="rounded border px-3 py-1.5 disabled:opacity-50" disabled={cart.length === 0} onClick={() => { if (window.confirm('Clear the cart?')) { setCart([]); setCash(''); } }}>Clear</button>
            <button type="submit" className="rounded bg-slate-900 px-4 py-1.5 text-white disabled:opacity-50" disabled={!canPay || pay.isPending}>Charge {formatRupiah(total)}</button>
          </div>
        </form>
      </div>
      {receipt !== null && <ReceiptDialog id={receipt} onClose={() => setReceipt(null)} />}
    </div>
  );
}

function Receipts() {
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<number | null>(null);
  const list = useQuery({ queryKey: ['pos', 'sales', page], queryFn: () => api<Page<PosSaleSummary>>(`/pos/sales?page=${page}&page_size=${PAGE_SIZE}`), placeholderData: keepPreviousData });
  const data = list.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  return (
    <>
      {list.isPending && <p className="text-sm text-slate-500">Loading receipts…</p>}
      {list.isError && <p role="alert" className="text-sm text-red-700">Could not load receipts: {list.error.message}{' '}<button className="underline" onClick={() => list.refetch()}>Retry</button></p>}
      {data?.items.length === 0 && <p className="rounded border border-dashed p-6 text-center text-sm text-slate-500">No POS sales yet.</p>}
      {data && data.items.length > 0 && (
        <div className="overflow-x-auto rounded border bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500"><tr><th className="p-2">Receipt</th><th className="p-2">Date</th><th className="p-2">Cashier</th><th className="p-2">Warehouse</th><th className="p-2 text-right">Items</th><th className="p-2 text-right">Total</th><th className="p-2 text-right">Cash</th><th className="p-2 text-right">Change</th></tr></thead>
            <tbody className="divide-y">
              {data.items.map((s) => (
                <tr key={s.id}>
                  <td className="p-2"><button className="text-blue-700 hover:underline" onClick={() => setOpen(s.id)}>{s.number}</button></td>
                  <td className="p-2">{s.sale_date}</td><td className="p-2">{s.cashier_name}</td><td className="p-2">{s.warehouse_name}</td>
                  <td className="p-2 text-right">{s.line_count}</td><td className="p-2 text-right">{formatRupiah(s.total)}</td>
                  <td className="p-2 text-right">{formatRupiah(s.cash_received)}</td><td className="p-2 text-right">{formatRupiah(s.change_given)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && data.total > PAGE_SIZE && (
        <div className="mt-3 flex items-center gap-3 text-sm">
          <span>Page {page} of {pages}</span>
          <button disabled={page <= 1} onClick={() => setPage(page - 1)} className="rounded border px-3 py-1 disabled:opacity-40">Previous</button>
          <button disabled={page >= pages} onClick={() => setPage(page + 1)} className="rounded border px-3 py-1 disabled:opacity-40">Next</button>
        </div>
      )}
      {open !== null && <ReceiptDialog id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function ReceiptDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const d = useQuery({ queryKey: ['pos', 'detail', id], queryFn: () => api<PosSaleDetail>(`/pos/sales/${id}`) });
  const [width, setWidth] = useState<58 | 80>(80);
  const s = d.data;
  return (
    <Modal title={s ? `Receipt ${s.number}` : 'Receipt'} onClose={onClose}>
      {d.isPending && <p className="text-sm text-slate-500">Loading…</p>}
      {d.isError && <p role="alert" className="text-sm text-red-700">Could not load the receipt: {d.error.message}</p>}
      {s && (
        <>
          <div className="mx-auto rounded border bg-slate-50 p-3"><ReceiptBody s={s} width={width} /></div>
          <div className="mt-3 flex flex-wrap items-center justify-end gap-2 text-sm">
            <label className="mr-auto">Paper{' '}
              <select className="rounded border px-2 py-1" value={width} onChange={(e) => setWidth(Number(e.target.value) as 58 | 80)}>
                <option value={80}>80 mm</option><option value={58}>58 mm</option>
              </select>
            </label>
            <button className="rounded bg-slate-900 px-3 py-1.5 text-white" onClick={() => window.print()}>Print receipt</button>
            <button className="rounded border px-3 py-1.5" onClick={onClose}>Done</button>
          </div>
          {createPortal(<div className="print-root receipt-root"><style>{`@page { size: ${width}mm auto; margin: 2mm; }`}</style><ReceiptBody s={s} width={width} /></div>, document.body)}
        </>
      )}
    </Modal>
  );
}

function ReceiptBody({ s, width }: { s: PosSaleDetail; width: 58 | 80 }) {
  const row = { display: 'flex', justifyContent: 'space-between', gap: '2mm' } as const;
  return (
    <div style={{ width: `${width - 4}mm`, maxWidth: '100%', margin: '0 auto', fontFamily: 'ui-monospace, monospace', fontSize: width === 58 ? '8pt' : '9pt', color: '#000' }}>
      <div style={{ textAlign: 'center' }}>
        <strong>{s.company_name}</strong>
        {s.company_address && <div>{s.company_address}</div>}
        {s.company_phone && <div>{s.company_phone}</div>}
        {s.company_npwp && <div>NPWP {s.company_npwp}</div>}
      </div>
      <hr style={{ borderTop: '1px dashed #000', margin: '2mm 0' }} />
      <div>{s.number}</div>
      <div>{s.sale_date} · {s.cashier_name}</div>
      <hr style={{ borderTop: '1px dashed #000', margin: '2mm 0' }} />
      {s.lines.map((l) => (
        <div key={l.product_id} style={{ marginBottom: '1mm' }}>
          <div>{l.name}</div>
          <div style={row}><span>{qty(l.qty_milli)} {l.base_unit} × {formatRupiah(l.unit_price)}</span><span>{formatRupiah(l.amount)}</span></div>
        </div>
      ))}
      <hr style={{ borderTop: '1px dashed #000', margin: '2mm 0' }} />
      <div style={row}><span>DPP</span><span>{formatRupiah(s.dpp)}</span></div>
      <div style={row}><span>PPN {s.ppn_rate_bp / 100}%</span><span>{formatRupiah(s.ppn)}</span></div>
      <div style={{ ...row, fontWeight: 700 }}><span>TOTAL</span><span>{formatRupiah(s.total)}</span></div>
      <div style={row}><span>Cash</span><span>{formatRupiah(s.cash_received)}</span></div>
      <div style={row}><span>Change</span><span>{formatRupiah(s.change_given)}</span></div>
      <hr style={{ borderTop: '1px dashed #000', margin: '2mm 0' }} />
      <div style={{ textAlign: 'center' }}>Terima kasih atas kunjungan Anda</div>
    </div>
  );
}
