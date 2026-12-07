import { useEffect, useState } from 'react';
import { Loader2, Wallet } from 'lucide-react';
import Modal from './Modal';
import { toast } from '../../store/useToast';
import { useStore } from '../../store/useStore';
import { rs, bookingNo } from '../../lib/bookingRecord';
import { useCompanyFinance } from '../../lib/companyFinance';
import { useSettlements } from '../../lib/settlements';
import type { Owner } from '../../types';

/*
 * Owner payouts → money paid to an owner before the monthly payout: part of it early ("pay him 50,000 now"), or one
 * rental paid on its own. It goes out of the company account on its date, and comes off the owner's statement —
 * the monthly payout then pays only the rest.
 */
export interface OwnerPayDraft { owner: Owner; amount?: number; bookingId?: string; label?: string }

export default function OwnerPaymentForm({ draft, owners, onClose }: { draft: OwnerPayDraft | null; owners: Owner[]; onClose: () => void }) {
  const record = useSettlements((s) => s.recordOwnerPayment);
  const bookings = useStore((s) => s.bookings);
  const fin = useCompanyFinance();
  useEffect(() => { if (!fin.loaded) fin.refresh(); }, [fin.loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  const [ownerId, setOwnerId] = useState('');
  const [amount, setAmount] = useState(0);
  const [on, setOn] = useState(new Date().toLocaleDateString('en-CA'));
  const [method, setMethod] = useState('Bank transfer');
  const [ref, setRef] = useState('');
  const [acc, setAcc] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!draft) return;
    setOwnerId(draft.owner.id); setAmount(draft.amount ?? 0); setOn(new Date().toLocaleDateString('en-CA'));
    setMethod('Bank transfer'); setRef(''); setAcc(''); setNote('');
  }, [draft]);
  if (!draft) return null;
  const owner = owners.find((o) => o.id === ownerId) ?? draft.owner;
  const b = draft.bookingId ? bookings.find((x) => x.id === draft.bookingId) : undefined;
  const account = acc || fin.settings.methodAccounts[method] || '';

  const save = async () => {
    setBusy(true);
    try {
      await record({ ownerId: owner.id, amount, paidOn: on, method, ref, accountId: account || undefined, bookingId: draft.bookingId, note });
      toast.success('Payment to the owner recorded', `${owner.name} — ${rs(amount)}. It comes off their ${b ? 'statement with this rental' : 'next statement'}.`);
      onClose();
    } catch (e) { toast.error('Not recorded', (e as Error).message); }
    setBusy(false);
  };

  return (
    <Modal open onClose={onClose} title={b ? 'Paid for this rental' : 'Record a payment made to the owner'} width="max-w-lg">
      <div className="space-y-3 text-sm">
        <p className="text-xs text-navy-500">
          {b ? <>The owner's share of <b>{bookingNo(b)} · {b.customerName}</b>{draft.amount ? <> ({rs(draft.amount)})</> : null} paid now, on its own. The monthly statement shows the rental and this payment, so it isn't paid twice.</>
            : <>Money paid to the owner before the monthly payout — e.g. part of it early. It comes off their next statement, and the payout pays only the rest.</>}
        </p>
        {!b && owners.length > 1 && (
          <label className="block text-xs text-navy-500">Owner
            <select className="input !py-1.5 mt-1" value={owner.id} onChange={(e) => setOwnerId(e.target.value)}>
              {owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </label>
        )}
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs text-navy-500">Amount paid (Rs) *
            <input className="input !py-1.5 mt-1" type="number" min="0" value={amount || ''} onChange={(e) => setAmount(Math.max(0, +e.target.value || 0))} />
          </label>
          <label className="text-xs text-navy-500">Date paid *
            <input className="input !py-1.5 mt-1" type="date" max={new Date().toLocaleDateString('en-CA')} value={on} onChange={(e) => setOn(e.target.value)} />
          </label>
          <label className="text-xs text-navy-500">Paid by *
            <select className="input !py-1.5 mt-1" value={method} onChange={(e) => setMethod(e.target.value)}>
              {['Bank transfer', 'Cash', 'Cheque', 'Online'].map((m) => <option key={m}>{m}</option>)}
            </select>
          </label>
          <label className="text-xs text-navy-500">Transfer / receipt reference{method !== 'Cash' ? ' *' : ''}
            <input className="input !py-1.5 mt-1" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="e.g. BOC 00123456" />
          </label>
          {fin.accounts.length > 0 && (
            <label className="text-xs text-navy-500 col-span-2">From account
              <select className="input !py-1.5 mt-1" value={account} onChange={(e) => setAcc(e.target.value)}>
                <option value="">Not set</option>{fin.accounts.filter((a) => a.active).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
          )}
          <label className="text-xs text-navy-500 col-span-2">Note
            <input className="input !py-1.5 mt-1" value={note} onChange={(e) => setNote(e.target.value)} placeholder={b ? 'optional' : 'e.g. part of the December payout, asked for early'} />
          </label>
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="btn-secondary !py-1.5" onClick={onClose}>Cancel</button>
          <button type="button" disabled={busy || !(amount > 0)} onClick={save} className="btn-primary !py-1.5 inline-flex items-center gap-1.5 disabled:opacity-50">
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Wallet size={14} />} Record {amount > 0 ? rs(amount) : 'payment'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
