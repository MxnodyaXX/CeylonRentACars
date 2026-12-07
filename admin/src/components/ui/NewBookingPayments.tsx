import { Plus, Trash2, Wallet } from 'lucide-react';
import type { PaymentEntry, PaymentKind } from '../../types';
import { newId } from '../../lib/bookingRecord';
import { PAY_METHODS, blankRow, type DraftRow } from '../../lib/paymentDraft';

/*
 * New booking → "Money taken": each payment taken before the booking is saved — an advance, a payment (part or all
 * of the rent, e.g. a booking entered after the trip) or the cash security deposit — with its date, method and
 * receipt / reference. Saved straight into the payment log, so each one gets its own receipt and shows in
 * Company accounts on its date.
 */

export const NEW_PAY_KINDS: { kind: PaymentKind; label: string }[] = [
  { kind: 'Advance', label: 'Advance' },
  { kind: 'Payment', label: 'Payment (rent)' },
  { kind: 'Deposit received', label: 'Security deposit' },
];

const rs = (n: number) => `Rs ${Math.round(n).toLocaleString('en-US')}`;

/** the lines → payment-log entries and the booking's totals */
export function newBookingPayments(rows: DraftRow[], by: string): {
  payments: PaymentEntry[]; paidAmount: number; advanceAmount: number; depositIn: number; paymentMethod?: string; error?: string;
} {
  const live = rows.filter((r) => r.amount > 0 || r.receiptNo.trim());
  const empty = { payments: [], paidAmount: 0, advanceAmount: 0, depositIn: 0 };
  if (live.some((r) => !(r.amount > 0))) return { ...empty, error: 'Enter the amount of every payment line (or remove it).' };
  if (live.some((r) => !r.date)) return { ...empty, error: 'Enter the date of every payment.' };
  const today = new Date().toLocaleDateString('en-CA');
  if (live.some((r) => r.date > today)) return { ...empty, error: 'A payment date is in the future — record money only once it is taken.' };
  const payments: PaymentEntry[] = live.map((r) => ({
    id: newId(), by, kind: r.kind, amount: Math.round(r.amount), method: r.method,
    // today's payments keep the time they were entered; an earlier date is set to midday of that day
    at: r.date === today ? new Date().toISOString() : new Date(`${r.date}T12:00:00`).toISOString(),
    ...(r.receiptNo.trim() ? { receiptNo: r.receiptNo.trim() } : {}),
    note: r.kind === 'Deposit received' ? 'Security deposit — with the booking' : 'With the booking',
  }));
  const sum = (k: PaymentKind) => payments.filter((p) => p.kind === k).reduce((s, p) => s + p.amount, 0);
  const bill = payments.filter((p) => p.kind !== 'Deposit received');
  return { payments, paidAmount: sum('Payment'), advanceAmount: sum('Advance'), depositIn: sum('Deposit received'), paymentMethod: bill[bill.length - 1]?.method };
}

export default function NewBookingPayments({ rows, onChange, bill, depositOther }: {
  rows: DraftRow[]; onChange: (rows: DraftRow[]) => void; bill: number;
  /** the deposit is a vehicle / an item: no cash deposit line */
  depositOther?: boolean;
}) {
  const setRow = (key: string, patch: Partial<DraftRow>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const sum = (k: PaymentKind) => rows.filter((r) => r.kind === k).reduce((s, r) => s + (r.amount || 0), 0);
  const paid = sum('Advance') + sum('Payment'), dep = sum('Deposit received');
  const kinds = NEW_PAY_KINDS.filter((k) => !(depositOther && k.kind === 'Deposit received'));
  const add = (kind: PaymentKind) => onChange([...rows, { ...blankRow(), kind }]);

  return (
    <div className="rounded-2xl border border-navy-100 p-3">
      <p className="flex items-center gap-1.5 font-semibold text-navy-700 text-[13px]"><Wallet size={13} /> Money taken <span className="font-normal text-navy-400">· advance, payment or deposit already received</span></p>
      <p className="text-[11px] text-navy-400 mb-2">Add a line for each payment received so far — each one goes into the payment log with its date, and gets its receipt. Nothing taken yet? Leave it empty.</p>
      <div className="space-y-2">
        {rows.map((r) => (
          <div key={r.key} className={`grid grid-cols-2 sm:grid-cols-[10rem_9.5rem_1fr_9rem] gap-2 items-center rounded-xl border px-2.5 py-2 ${r.kind === 'Deposit received' ? 'border-amber-200 bg-amber-50/50' : 'border-navy-100'}`}>
            <select aria-label="Type" className="input !py-1.5 text-sm" value={r.kind} onChange={(e) => setRow(r.key, { kind: e.target.value as PaymentKind })}>
              {kinds.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
            </select>
            <input aria-label="Date paid" className="input !py-1.5 text-sm" type="date" value={r.date} max={new Date().toLocaleDateString('en-CA')} onChange={(e) => setRow(r.key, { date: e.target.value })} />
            <input aria-label="Amount" className="input !py-1.5 text-sm" type="number" min="0" placeholder="Rs" value={r.amount || ''} onChange={(e) => setRow(r.key, { amount: Math.max(0, +e.target.value || 0) })} />
            <select aria-label="Method" className="input !py-1.5 text-sm" value={r.method} onChange={(e) => setRow(r.key, { method: e.target.value })}>
              {[...PAY_METHODS, 'Cheque'].map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
            <div className="col-span-2 sm:col-span-4 flex items-center gap-2">
              <input aria-label="Receipt or reference" className="input !py-1.5 text-sm flex-1" placeholder="Receipt no. / bank slip / reference (optional)" value={r.receiptNo} onChange={(e) => setRow(r.key, { receiptNo: e.target.value })} />
              <button type="button" title="Remove this payment" onClick={() => onChange(rows.filter((x) => x.key !== r.key))}
                      className="p-1.5 rounded-lg text-navy-400 hover:text-red-600 hover:bg-red-50"><Trash2 size={15} /></button>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-3">
        <button type="button" onClick={() => add('Advance')} className="inline-flex items-center gap-1 text-xs font-semibold text-navy-700 hover:text-navy-900"><Plus size={13} /> Advance</button>
        <button type="button" onClick={() => add('Payment')} className="inline-flex items-center gap-1 text-xs font-semibold text-navy-700 hover:text-navy-900"><Plus size={13} /> Payment</button>
        {!depositOther && <button type="button" onClick={() => add('Deposit received')} className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 hover:text-amber-900"><Plus size={13} /> Security deposit</button>}
      </div>
      {(paid > 0 || dep > 0) && (
        <div className="border-t border-navy-100 pt-1.5 mt-2 space-y-0.5 text-xs">
          <p className="flex justify-between gap-3 text-navy-700"><span>Paid for the bill</span><span className="tabular-nums font-semibold text-emerald-700">{rs(paid)}</span></p>
          {dep > 0 && <p className="flex justify-between gap-3 text-navy-700"><span>Security deposit received</span><span className="tabular-nums font-semibold text-amber-800">{rs(dep)}</span></p>}
          {bill > 0 && <p className="flex justify-between gap-3 font-semibold text-navy-900"><span>{paid > bill ? 'Paid more than the bill' : 'Balance still due'}</span><span className="tabular-nums">{rs(Math.abs(bill - paid))}</span></p>}
        </div>
      )}
    </div>
  );
}
