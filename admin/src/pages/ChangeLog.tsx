import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CalendarDays, History, Loader2, RefreshCw, RotateCcw, Search, Undo2, Users } from 'lucide-react';
import Header from '../components/layout/Header';
import Select from '../components/ui/Select';
import Modal from '../components/ui/Modal';
import { supabase, supabaseEnabled } from '../lib/supabase';
import { useStore } from '../store/useStore';
import { toast } from '../store/useToast';
import { PERIODS, periodRange } from './SmsLog';
import { bookingNo } from '../lib/bookingRecord';
import { describeGroup, groupChanges, type ChangeGroup } from '../lib/changeStory';
import { demoChanges } from '../lib/demoChanges';
import ActionCard, { Avatar } from '../components/changes/ActionCard';

/*
 * Undo changes (admin only). The database writes down every change to the main tables — who, when, and what each
 * changed field was before (33_change_undo.sql → change_log). Any one change can be put back here with
 * undo_change(): an edit gets its old values, an added record is removed, a deleted one comes back.
 * If the record was changed again afterwards, the admin is told first and can undo anyway.
 */

export interface ChangeRow {
  id: number; at: string; table_name: string; row_key: string; op: 'INSERT' | 'UPDATE' | 'DELETE'; label: string | null;
  old_values: Record<string, unknown> | null; new_values: Record<string, unknown> | null;
  by_name: string | null; by_role: string | null; undo_of: number | null; undone_at: string | null; undone_by: string | null;
}

const PAGE = 100;

export const TABLES: Record<string, string> = {
  bookings: 'Booking', customers: 'Customer', vehicles: 'Vehicle', owners: 'Owner', commissions: 'Payout line', expenses: 'Expense',
  drivers: 'Driver', handovers: 'Handover', inquiries: 'Inquiry', breakdown_incidents: 'Breakdown', breakdown_events: 'Breakdown step',
  breakdown_solutions: 'Breakdown solution', breakdown_expenses: 'Breakdown cost', breakdown_allocations: 'Breakdown cost split',
  breakdown_payments: 'Breakdown payment', breakdown_documents: 'Breakdown document', breakdown_vehicle_swaps: 'Replacement vehicle',
  owner_settlements: 'Owner payout statement', company_accounts: 'Company account', company_expenses: 'Company expense',
  account_transfers: 'Account transfer', month_closes: 'Month close', partner_applications: 'Partner application',
  vehicle_reviews: 'Vehicle review', service_reviews: 'Service review', inquiry_followups: 'Inquiry follow-up', app_settings: 'Setting',
};
export const tableLabel = (t: string) => TABLES[t] ?? t.replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase());

const FIELD: Record<string, string> = {
  paid_amount: 'Paid', advance_amount: 'Advance', total_amount: 'Rental', extra_charges: 'Other charges', credit_amount: 'Credit due',
  deposit_amount: 'Deposit', deposit_returned: 'Deposit given back', deposit_deduction: 'Deposit kept', activity: 'History', payments: 'Payment log',
  charges: 'Charges', start_date: 'Start date', end_date: 'End date', start_time: 'Start time', end_time: 'End time', vehicle_id: 'Vehicle',
  customer_name: 'Customer', customer_phone: 'Phone', daily_rent: 'Daily rent', daily_rate: 'Daily rate', notes: 'Notes', value: 'Value',
  company_share_type: 'Commission method', company_share: 'Commission', owner_payout: 'Owner payout', total_days: 'Days',
};
export const fieldLabel = (k: string) => FIELD[k] ?? k.replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase());

const rsLike = /(amount|rent|rate|payout|share|charges|deduction|returned|price|total|fee|cost|balance)$/;

/** A value as a short readable text */
export function showValue(v: unknown, key = ''): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return rsLike.test(key) ? `Rs ${v.toLocaleString('en-US')}` : v.toLocaleString('en-US');
  if (Array.isArray(v)) return v.length === 0 ? 'none' : `${v.length} entr${v.length === 1 ? 'y' : 'ies'}`;
  if (typeof v === 'object') {
    const s = JSON.stringify(v);
    return s.length > 120 ? s.slice(0, 117) + '…' : s;
  }
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return when(s);
  return s.length > 160 ? s.slice(0, 157) + '…' : s;
}

/** One list entry in plain words (a payment, a History line, a charge) */
const entryText = (e: unknown): string => {
  if (!e || typeof e !== 'object') return showValue(e);
  const o = e as Record<string, unknown>;
  if (typeof o.text === 'string') return o.text;
  const parts = [o.kind ?? o.label ?? o.type, typeof o.amount === 'number' ? `Rs ${o.amount.toLocaleString('en-US')}` : null, o.method, typeof o.at === 'string' ? o.at.slice(0, 10) : null];
  const s = parts.filter(Boolean).join(' · ');
  return s || showValue(e);
};

export interface Diff { key: string; field: string; before: string; after: string; added?: string[]; removed?: string[] }

/** What a change did, field by field */
export function diffOf(r: Pick<ChangeRow, 'op' | 'old_values' | 'new_values'>): Diff[] {
  const o = r.old_values ?? {}, n = r.new_values ?? {};
  const keys = r.op === 'UPDATE' ? Object.keys(n) : Object.keys(r.op === 'INSERT' ? n : o);
  return keys.filter((k) => k !== 'updated_at' && k !== 'created_at' && !(r.op !== 'UPDATE' && (r.op === 'INSERT' ? n : o)[k] == null))
    .map((k) => {
      const d: Diff = { key: k, field: fieldLabel(k), before: r.op === 'INSERT' ? '' : showValue(o[k], k), after: r.op === 'DELETE' ? '' : showValue(n[k], k) };
      if (r.op === 'UPDATE' && (Array.isArray(o[k]) || Array.isArray(n[k]))) {
        const a = (Array.isArray(o[k]) ? o[k] : []) as unknown[], b = (Array.isArray(n[k]) ? n[k] : []) as unknown[];
        const js = (x: unknown) => JSON.stringify(x);
        const as = new Set(a.map(js)), bs = new Set(b.map(js));
        d.added = b.filter((x) => !as.has(js(x))).map(entryText);
        d.removed = a.filter((x) => !bs.has(js(x))).map(entryText);
      }
      return d;
    });
}

const VERB = { INSERT: 'added', UPDATE: 'changed', DELETE: 'deleted' } as const;
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export default function ChangeLog() {
  const loadAll = useStore((s) => s.loadAll);
  const [rows, setRows] = useState<ChangeRow[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const bookings = useStore((s) => s.bookings);
  const vehicles = useStore((s) => s.vehicles);
  const groups = useMemo(() => groupChanges(rows), [rows]);
  // a whole action being undone (its changes newest first)
  const [confirmAll, setConfirmAll] = useState<ChangeGroup | null>(null);
  const [people, setPeople] = useState<string[]>([]);

  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [who, setWho] = useState('');
  const [table, setTable] = useState('');
  const [period, setPeriod] = useState('7');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  // the undo being confirmed
  const [confirm, setConfirm] = useState<ChangeRow | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { const t = setTimeout(() => setQuery(q.trim()), 350); return () => clearTimeout(t); }, [q]);

  const filtered = useCallback(<T,>(base: T): T => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let x = base as any;
    const [a, b] = periodRange(period, from, to);
    if (a) x = x.gte('at', a);
    if (b) x = x.lt('at', b);
    if (who) x = x.eq('by_name', who);
    if (table) x = x.eq('table_name', table);
    if (query) {
      const safe = query.replace(/[,()*%\\]/g, ' ').trim();
      x = x.or(`row_key.ilike.*${safe}*,label.ilike.*${safe}*`);
    }
    return x as T;
  }, [period, from, to, who, table, query]);

  const [problem, setProblem] = useState('');
  const load = useCallback(async () => {
    if (!supabaseEnabled) {
      const st = useStore.getState();
      const demo = demoChanges(st.bookings, st.vehicles);
      setRows(demo); setPeople([...new Set(demo.map((r) => r.by_name ?? '').filter(Boolean))].sort()); setLoading(false);
      return;
    }
    setLoading(true); setProblem('');
    try {
      const { data, error } = await filtered(supabase.from('change_log').select('*')).order('id', { ascending: false }).range(0, PAGE);
      if (error) throw error;
      const got = (data ?? []) as ChangeRow[];
      setRows(got.slice(0, PAGE)); setMore(got.length > PAGE);
      setPeople((p) => [...new Set([...p, ...got.map((r) => r.by_name ?? '').filter(Boolean)])].sort());
    } catch (e) {
      const m = (e as Error).message;
      setProblem(/change_log|does not exist|schema cache/i.test(m)
        ? 'The change log isn’t set up on the database yet, so nothing is being recorded. Run admin/supabase/security/33_change_undo.sql in the Supabase SQL Editor — from then on every change is listed here.'
        : /permission|denied|not allowed/i.test(m) ? `Only an admin can read the change log (${m}).` : m);
    } finally { setLoading(false); }
  }, [filtered]);
  useEffect(() => { load(); }, [load]);

  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const { data, error } = await filtered(supabase.from('change_log').select('*')).order('id', { ascending: false }).range(rows.length, rows.length + PAGE);
      if (error) throw error;
      const got = (data ?? []) as ChangeRow[];
      setRows((r) => [...r, ...got.slice(0, PAGE)]); setMore(got.length > PAGE);
    } catch (e) { toast.error('Undo changes', (e as Error).message); } finally { setLoadingMore(false); }
  };

  const undo = async (force: boolean) => {
    if (!confirm) return;
    if (!supabaseEnabled) { toast.info('Demo', 'Undo works on the live database.'); setConfirm(null); return; }
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc('undo_change', { p_id: confirm.id, p_force: force });
      if (error) throw error;
      const res = data as { ok: boolean; conflict?: string };
      if (!res.ok) { setConflict(res.conflict ?? 'This record was changed again since.'); return; }
      toast.success('Undone', `${tableLabel(confirm.table_name)} ${confirm.label ?? confirm.row_key} is back as it was before ${confirm.by_name ?? 'that'} change.`);
      setConfirm(null); setConflict(null);
      await Promise.all([load(), loadAll()]);
    } catch (e) {
      toast.error('Not undone', (e as Error).message);
    } finally { setBusy(false); }
  };

  const undoAll = async () => {
    if (!confirmAll) return;
    if (!supabaseEnabled) { toast.info('Demo', 'Undo works on the live database.'); setConfirmAll(null); return; }
    const todo = confirmAll.rows.filter((x) => !x.undone_at);   // newest first
    setBusy(true);
    let done = 0;
    try {
      for (const r of todo) {
        const { data, error } = await supabase.rpc('undo_change', { p_id: r.id, p_force: false });
        if (error) throw error;
        const res = data as { ok: boolean; conflict?: string };
        if (!res.ok) {
          toast.warning('Stopped part-way', `${done} of ${todo.length} undone. ${res.conflict ?? 'The record was changed again since.'} Open the action and undo the rest one by one.`);
          break;
        }
        done++;
      }
      if (done === todo.length) toast.success('Undone', `All ${done} change${done === 1 ? '' : 's'} put back.`);
      setConfirmAll(null);
      await Promise.all([load(), loadAll()]);
    } catch (e) {
      toast.error('Not undone', `${done ? `${done} undone, then: ` : ''}${(e as Error).message}`);
    } finally { setBusy(false); }
  };

  /** the record in words: a booking by its number, customer and car */
  const recordName = (r: ChangeRow) => {
    if (r.table_name === 'bookings') {
      const b = bookings.find((x) => x.id === r.row_key);
      if (b) { const v = vehicles.find((x) => x.id === b.vehicleId); return `${bookingNo(b)} · ${b.customerName}${v ? ` · ${v.vehicleNumber}` : ''}`; }
    }
    return r.label ?? r.row_key;
  };

  const recordLink = (r: ChangeRow) => {
    const name = <><b className="text-navy-800">{tableLabel(r.table_name).toLowerCase()}</b> <span className="text-navy-700">{recordName(r)}</span></>;
    if (r.op !== 'DELETE' && r.table_name === 'bookings') return <Link to={`/bookings/${r.row_key}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>{name}</Link>;
    if (r.op !== 'DELETE' && r.table_name === 'inquiries') return <Link to={`/inquiries/${r.row_key}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>{name}</Link>;
    return <span>{name}</span>;
  };

  // a booking's History isn't rolled back (the database adds an "Undid …" line instead)
  const keepsHistory = confirm?.table_name === 'bookings' && confirm.op === 'UPDATE';
  const cDiff = confirm ? diffOf(confirm).filter((x) => !(keepsHistory && x.key === 'activity')) : [];

  // the actions, by day (newest first)
  const days = (() => {
    const out: { day: string; groups: ChangeGroup[] }[] = [];
    groups.forEach((g) => {
      const d = new Date(g.first.at).toLocaleDateString('en-CA');
      const last = out[out.length - 1];
      if (last?.day === d) last.groups.push(g); else out.push({ day: d, groups: [g] });
    });
    return out;
  })();
  const dayTitle = (d: string) => {
    const today = new Date().toLocaleDateString('en-CA'), y = new Date(Date.now() - 864e5).toLocaleDateString('en-CA');
    const long = new Date(`${d}T00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
    return d === today ? `Today · ${long}` : d === y ? `Yesterday · ${long}` : long;
  };
  const whoCount = new Map<string, number>();
  groups.forEach((g) => { const n = g.first.by_name ?? 'Someone'; whoCount.set(n, (whoCount.get(n) ?? 0) + 1); });
  const busiest = [...whoCount.entries()].sort((x, y) => y[1] - x[1]);
  const records = new Set(rows.map((r) => `${r.table_name}:${r.row_key}`)).size;
  const undoneCount = groups.filter((g) => g.rows.every((x) => x.undone_at)).length;
  const recordTo = (r: ChangeRow) => (r.table_name === 'bookings' ? `/bookings/${r.row_key}` : r.table_name === 'inquiries' ? `/inquiries/${r.row_key}`
    : r.table_name === 'vehicles' ? `/vehicles?open=${encodeURIComponent(r.row_key)}` : r.table_name === 'owners' ? `/owners?open=${encodeURIComponent(r.row_key)}` : undefined);

  return (
    <div>
      <Header title="Undo changes" subtitle="Everything done in the system — who did it, what changed, and a way to put it back" />

      {!supabaseEnabled && <p className="mb-4 rounded-xl bg-sky-50 border border-sky-100 px-3 py-2 text-xs text-sky-900">Demo: sample changes on the demo bookings. The live admin shows the real change log.</p>}

      {/* the period at a glance */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <div className="card !p-4"><p className="text-xs text-navy-400 flex items-center gap-1"><History size={13} /> Actions</p><p className="text-2xl font-bold text-navy-900 tabular-nums">{groups.length}</p><p className="text-[11px] text-navy-400">{rows.length} saved changes{more ? '+' : ''}</p></div>
        <div className="card !p-4"><p className="text-xs text-navy-400 flex items-center gap-1"><CalendarDays size={13} /> Records touched</p><p className="text-2xl font-bold text-navy-900 tabular-nums">{records}</p><p className="text-[11px] text-navy-400">bookings, cars, owners…</p></div>
        <div className="card !p-4"><p className="text-xs text-navy-400 flex items-center gap-1"><Users size={13} /> Who</p>
          <div className="mt-1 flex items-center">{busiest.slice(0, 5).map(([n]) => <span key={n} className="-ml-1.5 first:ml-0" title={n}><Avatar name={n} size="w-7 h-7 text-[10px]" /></span>)}</div>
          <p className="text-[11px] text-navy-400 mt-1 truncate">{busiest.slice(0, 3).map(([n, c]) => `${n} ${c}`).join(' · ') || '—'}</p></div>
        <div className="card !p-4"><p className="text-xs text-navy-400 flex items-center gap-1"><RotateCcw size={13} /> Undone</p><p className="text-2xl font-bold text-navy-900 tabular-nums">{undoneCount}</p><p className="text-[11px] text-navy-400">actions put back</p></div>
      </div>

      <div className="card !p-3 mb-5 flex flex-wrap items-center gap-2">
        <label className="relative flex-1 min-w-[200px]">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-navy-300" />
          <input className="input !pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Customer, vehicle number…" />
        </label>
        <Select className="w-40" value={period} onChange={setPeriod} options={PERIODS} />
        {period === 'custom' && (
          <>
            <input type="date" className="input !w-auto" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
            <input type="date" className="input !w-auto" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
          </>
        )}
        <Select className="w-40" value={who} onChange={setWho} nullable placeholder="Anyone" options={people.map((p) => ({ value: p, label: p }))} />
        <Select className="w-48" value={table} onChange={setTable} nullable searchable placeholder="Any record"
                options={Object.entries(TABLES).map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label))} />
        <button type="button" onClick={load} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold bg-white border border-navy-100 text-navy-700"><RefreshCw size={14} /> Refresh</button>
      </div>

      {loading ? <p className="card text-sm text-navy-400 flex items-center gap-2"><Loader2 size={15} className="animate-spin" /> Loading…</p>
        : problem ? (
          <div className="card border border-amber-200 bg-amber-50/60 flex gap-3 items-start">
            <AlertTriangle size={20} className="text-amber-600 flex-shrink-0 mt-0.5" />
            <div><p className="font-semibold text-amber-900">Undo changes can't show anything yet</p><p className="text-sm text-amber-900/90 mt-1">{problem}</p></div>
          </div>
        ) : groups.length === 0 ? (
          <div className="card p-10 text-center">
            <History size={28} className="mx-auto text-navy-200 mb-2" />
            <p className="text-sm font-semibold text-navy-700">No changes in this period</p>
            <p className="text-xs text-navy-400 mt-1">Try a longer period, or clear the person / record filters.</p>
          </div>
        ) : (
          <div className="space-y-6">
            {days.map((d) => (
              <section key={d.day}>
                <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-navy-400">
                  {dayTitle(d.day)} <span className="rounded-full bg-navy-100 px-2 py-px text-[10px] text-navy-600 normal-case tracking-normal">{d.groups.length} action{d.groups.length === 1 ? '' : 's'}</span>
                </h2>
                {/* a timeline: the person on the left, the action on the right */}
                <ol className="relative space-y-3 before:absolute before:left-[17px] before:top-2 before:bottom-2 before:w-px before:bg-navy-100">
                  {d.groups.map((g) => (
                    <li key={g.key} className="relative flex gap-3">
                      <Avatar name={g.first.by_name ?? 'Someone'} />
                      <div className="min-w-0 flex-1">
                        <ActionCard g={g} recordName={recordName} recordTo={recordTo}
                          onUndo={() => (g.rows.filter((x) => !x.undone_at).length > 1 ? setConfirmAll(g) : (setConfirm(g.rows.find((x) => !x.undone_at)!), setConflict(null)))}
                          onUndoOne={(x) => { setConfirm(x); setConflict(null); }} />
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
            ))}
            {more && (
              <div className="text-center">
                <button type="button" onClick={loadMore} disabled={loadingMore} className="px-4 py-2 rounded-xl text-sm font-semibold bg-white border border-navy-100 text-navy-700 disabled:opacity-50">
                  {loadingMore ? 'Loading…' : 'Show older changes'}
                </button>
              </div>
            )}
          </div>
        )}

      <Modal open={!!confirmAll} onClose={() => { if (!busy) setConfirmAll(null); }} title="Undo this whole action?" width="max-w-xl">
        {confirmAll && (
          <div className="space-y-3 text-sm">
            <p className="text-navy-600">{confirmAll.first.by_name ?? 'Someone'} saved {confirmAll.rows.length} changes to {recordLink(confirmAll.first)} together. Undoing puts all of them back, newest first:</p>
            <ul className="rounded-xl border border-navy-100 p-3 space-y-1 max-h-64 overflow-y-auto">
              {describeGroup(confirmAll, 30).map((l, i) => <li key={i} className="text-xs text-navy-700">• {l}</li>)}
            </ul>
            <p className="text-xs text-navy-400">If one of them was changed again later, it stops there and tells you. A booking's History stays, with a line saying what was undone. Money already paid out or SMS already sent can't be called back.</p>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" className="btn-secondary" disabled={busy} onClick={() => setConfirmAll(null)}>Cancel</button>
              <button type="button" className="btn-primary" disabled={busy} onClick={undoAll}>{busy ? 'Undoing…' : `Undo all ${confirmAll.rows.filter((x) => !x.undone_at).length}`}</button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!confirm} onClose={() => { if (!busy) { setConfirm(null); setConflict(null); } }} title="Undo this change?" width="max-w-xl">
        {confirm && (
          <div className="space-y-3 text-sm">
            <p className="text-navy-600">
              {confirm.by_name ?? 'Someone'} {VERB[confirm.op]} {recordLink(confirm)} on {when(confirm.at)}.{' '}
              {confirm.op === 'UPDATE' ? 'These go back to what they were before:' : confirm.op === 'INSERT' ? 'Undoing removes this record again:' : 'Undoing brings this record back:'}
            </p>
            <DiffTable op={confirm.op} diff={cDiff} undo />
            {keepsHistory && (
              <p className="text-xs text-navy-400">The booking’s History stays as it is, with a line saying you undid this.</p>
            )}
            {conflict && (
              <p className="flex gap-2 rounded-xl bg-amber-50 border border-amber-200 p-3 text-amber-900 text-xs">
                <AlertTriangle size={15} className="flex-shrink-0 mt-0.5" /> <span>{conflict} You can undo the later change first, or undo this one anyway.</span>
              </p>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" className="btn-secondary" disabled={busy} onClick={() => { setConfirm(null); setConflict(null); }}>Cancel</button>
              {conflict
                ? <button type="button" className="btn-primary !bg-amber-600" disabled={busy} onClick={() => undo(true)}>{busy ? 'Undoing…' : 'Undo anyway'}</button>
                : <button type="button" className="btn-primary" disabled={busy} onClick={() => undo(false)}>{busy ? 'Undoing…' : 'Undo'}</button>}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

/** Before → after, field by field. In the undo dialog it reads as now → back to. */
export function DiffTable({ op, diff, undo }: { op: ChangeRow['op']; diff: Diff[]; undo?: boolean }) {
  if (!diff.length) return <p className="text-xs text-navy-400">No details.</p>;
  if (op !== 'UPDATE') {
    return (
      <div className="rounded-xl border border-navy-100 divide-y divide-navy-50 text-xs max-h-72 overflow-y-auto">
        {diff.map((x) => (
          <p key={x.key} className="flex gap-3 px-3 py-1.5"><span className="w-36 flex-shrink-0 text-navy-400">{x.field}</span><span className="min-w-0 break-words text-navy-800">{op === 'INSERT' ? x.after : x.before}</span></p>
        ))}
      </div>
    );
  }
  return (
    <div className="rounded-xl border border-navy-100 overflow-x-auto text-xs">
      <table className="w-full">
        <thead><tr className="text-left text-[11px] text-navy-400 bg-navy-50/50">
          <th className="px-3 py-1.5 font-medium">Field</th>
          <th className="px-3 py-1.5 font-medium">{undo ? 'Was changed to' : 'Before'}</th>
          <th className="px-3 py-1.5 font-medium">{undo ? 'Goes back to' : 'After'}</th>
        </tr></thead>
        <tbody>
          {diff.map((x) => (
            <tr key={x.key} className="border-t border-navy-50 align-top">
              <td className="px-3 py-1.5 text-navy-500 whitespace-nowrap">{x.field}</td>
              {x.added || x.removed ? (
                <td colSpan={2} className="px-3 py-1.5 text-navy-700">
                  {x.added?.map((t, i) => <p key={'a' + i} className={undo ? 'text-red-600' : 'text-emerald-700'}>{undo ? '− removed: ' : '+ added: '}{t}</p>)}
                  {x.removed?.map((t, i) => <p key={'r' + i} className={undo ? 'text-emerald-700' : 'text-red-600'}>{undo ? '+ comes back: ' : '− removed: '}{t}</p>)}
                  {!x.added?.length && !x.removed?.length && <span className="text-navy-400">order changed</span>}
                </td>
              ) : (
                <>
                  <td className={`px-3 py-1.5 break-words ${undo ? 'text-red-600' : 'text-navy-500'}`}>{undo ? x.after : x.before}</td>
                  <td className={`px-3 py-1.5 break-words font-semibold ${undo ? 'text-emerald-700' : 'text-navy-800'}`}>{undo ? x.before : x.after}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
