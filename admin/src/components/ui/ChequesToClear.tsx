import { Clock } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../../store/useStore';
import { useCustomerPrivacy } from '../../lib/ownerPrivacy';
import { rs } from '../../lib/bookingRecord';

/**
 * Cheques received and not cleared yet, across all bookings (Payment checks). Each one is cleared or marked not
 * cleared on its booking → Payments → Pending verification — until then it isn't counted as paid.
 */
export default function ChequesToClear() {
  const bookings = useStore((s) => s.bookings);
  const cp = useCustomerPrivacy();
  const navigate = useNavigate();
  const list = bookings.flatMap((b) => (b.paymentReports ?? []).filter((r) => r.method === 'Cheque' && r.status === 'reported').map((r) => ({ b, r })))
    .sort((x, y) => (x.r.chequeDate ?? x.r.at).localeCompare(y.r.chequeDate ?? y.r.at));
  if (!list.length) return null;
  const total = list.reduce((t, x) => t + x.r.amount, 0);
  const today = new Date().toISOString().slice(0, 10);

  return (
    <section className="mb-5 rounded-2xl border border-amber-200 bg-amber-50/60 p-4">
      <p className="mb-2 flex flex-wrap items-center gap-1.5 text-sm font-semibold text-amber-900"><Clock size={15} /> Cheques to clear ({list.length} · {rs(total)})
        <span className="font-normal text-amber-800">· not counted as paid until cleared — open one to mark it cleared or not cleared</span></p>
      <ul className="divide-y divide-amber-100 rounded-xl bg-white">
        {list.map(({ b, r }) => {
          const due = r.chequeDate && r.chequeDate <= today;
          return (
            <li key={r.id}>
              <button type="button" onClick={() => navigate(`/bookings/${b.id}`)} className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-amber-50/50">
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-navy-900">{cp.name(b)} <span className="font-normal text-navy-400">· {r.kind.toLowerCase()}</span></span>
                  <span className="block text-xs text-navy-500">{[r.chequeNo && `Cheque no. ${r.chequeNo}`, r.bank, `received ${new Date(r.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} by ${r.by}`].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="text-right">
                  <span className="block text-sm font-bold text-navy-900">{rs(r.amount)}</span>
                  {r.chequeDate && <span className={`block text-[11px] ${due ? 'text-emerald-700 font-semibold' : 'text-navy-400'}`}>{due ? 'Can be banked' : 'Dated'} {new Date(`${r.chequeDate}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
