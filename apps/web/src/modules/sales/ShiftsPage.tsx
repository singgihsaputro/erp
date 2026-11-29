import { useState } from 'react';
import { createPortal } from 'react-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatRupiah, type Page, type ShiftReport, type ShiftSummary } from '@erp/shared';
import { api } from '../../lib/api';
import { formatStamp, parseRupiahInput } from '../../lib/format';
import { Modal } from '../stock/StockPage';

const PAGE_SIZE = 50;
const field = 'w-full rounded border border-slate-300 px-2 py-1.5 text-sm';

function overShort(v: number | null) {
  if (v === null) return '—';
  if (v === 0) return <span className="text-green-700">Balanced</span>;
  return <span className={v < 0 ? 'text-red-700' : 'text-amber-700'}>{v < 0 ? 'Short' : 'Over'} {formatRupiah(Math.abs(v))}</span>;
}

export default function ShiftsPage() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [floatText, setFloatText] = useState('');
  const [closing, setClosing] = useState<ShiftReport | null>(null);
  const [viewing, setViewing] = useState<number | null>(null);
  const current = useQuery({ queryKey: ['shifts', 'current'], queryFn: () => api<ShiftReport | null>('/shifts/current') });
  const list = useQuery({
    queryKey: ['shifts', 'list', status, page],
    queryFn: () => api<Page<ShiftSummary>>(`/shifts?${status ? `status=${status}&` : ''}page=${page}&page_size=${PAGE_SIZE}`),
    placeholderData: keepPreviousData,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['shifts'] });
  const open = useMutation({
    mutationFn: () => api<ShiftReport>('/shifts/open', { method: 'POST', body: { opening_float: parseRupiahInput(floatText || '0') } }),
    onSuccess: () => { setFloatText(''); refresh(); },
  });
  const data = list.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  const shift = current.data;
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">Cashier shifts</h1>
        <select aria-label="Filter by status" className="ml-auto rounded border border-slate-300 px-2 py-1.5 text-sm" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">All shifts</option><option value="open">Open</option><option value="closed">Closed</option>
        </select>
      </div>
      <p className="mb-4 text-sm text-slate-500">Open a shift with the cash already in the drawer (the float). POS sales rung up while it is open belong to it. Close it with a count of the drawer: the expected cash is the float plus the cash taken in, and the difference is the over/short.</p>

      {current.isPending && <p className="text-sm text-slate-500">Loading your shift…</p>}
      {current.isError && <p role="alert" className="text-sm text-red-700">Could not load your shift: {current.error.message}{' '}<button className="underline" onClick={() => current.refetch()}>Retry</button></p>}
      {current.data === null && (
        <form className="mb-4 flex flex-wrap items-end gap-2 rounded border bg-white p-3 text-sm" onSubmit={(e) => { e.preventDefault(); open.mutate(); }}>
          <label className="w-48">Starting float (Rp)
            <input className={`${field} text-right`} inputMode="numeric" placeholder="0" value={floatText} onChange={(e) => setFloatText(e.target.value)} />
          </label>
          <button className="rounded bg-slate-900 px-3 py-1.5 text-white disabled:opacity-50" disabled={open.isPending}>Open shift</button>
          {open.isError && <p role="alert" className="w-full text-red-700">{open.error.message}</p>}
        </form>
      )}
      {shift && (
        <div className="mb-4 flex flex-wrap items-center gap-4 rounded border border-green-300 bg-green-50 p-3 text-sm">
          <div><strong>{shift.number}</strong> is open since {formatStamp(shift.opened_at)}</div>
          <div>Float {formatRupiah(shift.opening_float)}</div>
          <div>{shift.sales_count} sales · {formatRupiah(shift.cash_sales)}</div>
          <div>Expected in drawer <strong>{formatRupiah(shift.expected_cash)}</strong></div>
          <button className="ml-auto rounded bg-slate-900 px-3 py-1.5 text-white" onClick={() => setClosing(shift)}>Close shift</button>
        </div>
      )}

      {list.isPending && <p className="text-sm text-slate-500">Loading shifts…</p>}
      {list.isError && <p role="alert" className="text-sm text-red-700">Could not load shifts: {list.error.message}{' '}<button className="underline" onClick={() => list.refetch()}>Retry</button></p>}
      {data?.items.length === 0 && <p className="rounded border border-dashed p-6 text-center text-sm text-slate-500">No shifts yet. Open one above.</p>}
      {data && data.items.length > 0 && (
        <div className="overflow-x-auto rounded border bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
              <tr><th className="p-2">Shift</th><th className="p-2">Cashier</th><th className="p-2">Opened</th><th className="p-2">Closed</th><th className="p-2 text-right">Float</th><th className="p-2 text-right">Cash sales</th><th className="p-2 text-right">Expected</th><th className="p-2 text-right">Counted</th><th className="p-2">Over / short</th></tr>
            </thead>
            <tbody className="divide-y">
              {data.items.map((s) => (
                <tr key={s.id}>
                  <td className="p-2"><button className="text-blue-700 hover:underline" onClick={() => setViewing(s.id)}>{s.number}</button>{s.status === 'open' && <span className="ml-2 rounded bg-green-100 px-1.5 py-0.5 text-xs text-green-800">Open</span>}</td>
                  <td className="p-2">{s.cashier_name}</td>
                  <td className="whitespace-nowrap p-2">{formatStamp(s.opened_at)}</td>
                  <td className="whitespace-nowrap p-2">{formatStamp(s.closed_at)}</td>
                  <td className="p-2 text-right">{formatRupiah(s.opening_float)}</td>
                  <td className="p-2 text-right">{formatRupiah(s.cash_sales)}</td>
                  <td className="p-2 text-right">{formatRupiah(s.expected_cash)}</td>
                  <td className="p-2 text-right">{s.counted_cash === null ? '—' : formatRupiah(s.counted_cash)}</td>
                  <td className="p-2">{overShort(s.over_short)}</td>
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
      {closing && <CloseDialog shift={closing} onClose={() => setClosing(null)} onDone={(id) => { setClosing(null); setViewing(id); refresh(); }} />}
      {viewing !== null && <ReportDialog id={viewing} onClose={() => setViewing(null)} />}
    </section>
  );
}

function CloseDialog({ shift, onClose, onDone }: { shift: ShiftReport; onClose: () => void; onDone: (id: number) => void }) {
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const value = counted === '' ? NaN : parseRupiahInput(counted);
  const diff = Number.isFinite(value) ? value - shift.expected_cash : null;
  const close = useMutation({
    mutationFn: () => api<ShiftReport>(`/shifts/${shift.id}/close`, { method: 'POST', body: { counted_cash: value, note } }),
    onSuccess: (s) => onDone(s.id),
  });
  return (
    <Modal title={`Close ${shift.number}`} onClose={onClose}>
      <form className="grid gap-3 text-sm" onSubmit={(e) => { e.preventDefault(); if (window.confirm('Close this shift? It cannot be reopened.')) close.mutate(); }}>
        <dl className="grid grid-cols-2 gap-1">
          <dt>Starting float</dt><dd className="text-right">{formatRupiah(shift.opening_float)}</dd>
          <dt>Cash sales ({shift.sales_count})</dt><dd className="text-right">{formatRupiah(shift.cash_sales)}</dd>
          <dt className="font-semibold">Expected in drawer</dt><dd className="text-right font-semibold">{formatRupiah(shift.expected_cash)}</dd>
        </dl>
        <label>Counted cash (Rp)
          <input autoFocus className={`${field} text-right`} inputMode="numeric" value={counted} onChange={(e) => setCounted(e.target.value)} />
        </label>
        {diff !== null && <p className="text-right">{overShort(diff)}</p>}
        <label>Note
          <input className={field} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        {close.isError && <p role="alert" className="rounded bg-red-50 px-3 py-2 text-red-700">{close.error.message}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="rounded border px-3 py-1.5" onClick={onClose}>Cancel</button>
          <button className="rounded bg-slate-900 px-3 py-1.5 text-white disabled:opacity-50" disabled={!Number.isFinite(value) || value < 0 || close.isPending}>Close shift</button>
        </div>
      </form>
    </Modal>
  );
}

function ReportBody({ s }: { s: ShiftReport }) {
  const row = 'flex justify-between gap-4';
  return (
    <div className="mx-auto max-w-sm text-sm" style={{ color: '#000' }}>
      <div className="text-center"><strong>{s.company_name}</strong><div>Shift report {s.number}</div></div>
      <hr className="my-2 border-dashed border-black" />
      <div>Cashier: {s.cashier_name}</div>
      <div>Opened: {formatStamp(s.opened_at)}</div>
      <div>Closed: {s.closed_at ? formatStamp(s.closed_at) : 'still open'}</div>
      <hr className="my-2 border-dashed border-black" />
      <div className={row}><span>Starting float</span><span>{formatRupiah(s.opening_float)}</span></div>
      <div className={row}><span>Sales ({s.sales_count})</span><span>{formatRupiah(s.cash_sales)}</span></div>
      <div className="text-xs text-slate-600"><div className={row}><span>of which DPP</span><span>{formatRupiah(s.dpp)}</span></div><div className={row}><span>of which PPN</span><span>{formatRupiah(s.ppn)}</span></div></div>
      <div className={`${row} font-bold`}><span>Expected cash</span><span>{formatRupiah(s.expected_cash)}</span></div>
      <div className={row}><span>Counted cash</span><span>{s.counted_cash === null ? '—' : formatRupiah(s.counted_cash)}</span></div>
      <div className={`${row} font-bold`}><span>Over / short</span><span>{overShort(s.over_short)}</span></div>
      {s.note && <div className="mt-1">Note: {s.note}</div>}
      <hr className="my-2 border-dashed border-black" />
      <div className="mb-1 text-xs uppercase">Receipts</div>
      {s.sales.length === 0 && <div>No sales in this shift.</div>}
      {s.sales.map((x) => <div key={x.id} className={row}><span>{x.number}</span><span>{formatRupiah(x.total)}</span></div>)}
      <div className="mt-6 grid grid-cols-2 gap-6 text-center text-xs"><div className="border-t border-black pt-1">Cashier</div><div className="border-t border-black pt-1">Supervisor</div></div>
    </div>
  );
}

function ReportDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const d = useQuery({ queryKey: ['shifts', 'detail', id], queryFn: () => api<ShiftReport>(`/shifts/${id}`) });
  return (
    <Modal title="Shift report" onClose={onClose}>
      {d.isPending && <p className="text-sm text-slate-500">Loading…</p>}
      {d.isError && <p role="alert" className="text-sm text-red-700">Could not load the report: {d.error.message}</p>}
      {d.data && (
        <>
          <div className="rounded border bg-slate-50 p-3"><ReportBody s={d.data} /></div>
          <div className="mt-3 flex justify-end gap-2 text-sm">
            <button className="rounded bg-slate-900 px-3 py-1.5 text-white" onClick={() => window.print()}>Print report</button>
            <button className="rounded border px-3 py-1.5" onClick={onClose}>Done</button>
          </div>
          {createPortal(<div className="print-root"><ReportBody s={d.data} /></div>, document.body)}
        </>
      )}
    </Modal>
  );
}
