import { ShieldCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../../store/useStore';
import { useAuthStore } from '../../store/useAuthStore';
import { useCustomerPrivacy } from '../../lib/ownerPrivacy';
import { rs } from '../../lib/bookingRecord';
import { askConfirm } from '../../lib/dialog';
import { toast } from '../../store/useToast';

/**
 * Money the team took (at the handover) and Finance hasn't confirmed yet, across all bookings (Payment checks).
 * It already counts as paid — this is the check that it reached the company. The person who took it can't verify it.
 */
export default function PaymentsToVerify() {
  const bookings = useStore((s) => s.bookings);
  const me = useAuthStore((s) => s.currentUser?.name) ?? 'Admin';
  const admin = useAuthStore((s) => s.isAdmin());
  const canPay = useAuthStore((s) => s.currentUser?.role !== 'staff' || s.can('canTakePayments'));
  const cp = useCustomerPrivacy();
  const navigate = useNavigate();
  const list = bookings.flatMap((b) => (b.payments ?? []).filter((p) => p.toVerify && !p.verifiedAt).map((p) => ({ b, p })))
    .sort((x, y) => x.p.at.localeCompare(y.p.at));
  if (!list.length) return null;
  const total = list.reduce((t, x) => t + x.p.amount, 0);

  return (
    <section className="mb-5 rounded-2xl border border-sky-200 bg-sky-50/60 p-4">
      <p className="mb-2 flex flex-wrap items-center gap-1.5 text-sm font-semibold text-sky-900"><ShieldCheck size={15} /> Payments to verify ({list.length} · {rs(total)})
        <span className="font-normal text-sky-800">· taken by the team at the handover — confirm each one reached the company</span></p>
      <ul className="divide-y divide-sky-100 rounded-xl bg-white">
        {list.map(({ b, p }) => {
          const may = canPay && (admin || p.by !== me);
          return (
            <li key={`${b.id}:${p.id}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
              <button type="button" onClick={() => navigate(`/bookings/${b.id}`)} className="min-w-0 text-left hover:underline">
                <span className="block text-sm font-semibold text-navy-900">{cp.name(b)} <span className="font-normal text-navy-400">· {p.kind === 'Deposit received' ? 'security deposit' : p.kind.toLowerCase()}</span></span>
                <span className="block text-xs text-navy-500">{[p.method, p.receiptNo && `ref ${p.receiptNo}`, `taken ${new Date(p.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} by ${p.by}`].filter(Boolean).join(' · ')}</span>
              </button>
              <span className="flex items-center gap-3">
                <b className="text-sm text-navy-900">{rs(p.amount)}</b>
                {may ? <button type="button" className="btn-primary !py-1 text-xs"
                  onClick={async () => { if (await askConfirm(`Has the ${rs(p.amount)} ${p.kind.toLowerCase()} (${p.method}) taken by ${p.by} reached the company?`)) { const e = useStore.getState().verifyPayment(b.id, p.id, me); if (e) toast.error('Not verified', e); } }}>Verify received</button>
                  : <span className="text-[11px] text-navy-400">{p.by === me ? 'another person verifies it' : ''}</span>}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
