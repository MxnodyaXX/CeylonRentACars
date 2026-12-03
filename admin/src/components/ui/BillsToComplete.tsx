import { useState } from 'react';
import { Receipt } from 'lucide-react';
import { useStore } from '../../store/useStore';
import { useAuthStore } from '../../store/useAuthStore';
import { useCustomerPrivacy } from '../../lib/ownerPrivacy';
import { billsToComplete, waitingText } from '../../lib/billing';
import HandoverModal from './HandoverModal';
import { useNavigate } from 'react-router-dom';
import type { Booking } from '../../types';

/**
 * Returns the team recorded (the car is back, the customer has been told) whose final bill Finance still has to
 * complete — on Payment checks (Finance) and Handovers (the team). lib/billing.ts
 */
export default function BillsToComplete() {
  const bookings = useStore((s) => s.bookings);
  const vehicles = useStore((s) => s.vehicles);
  const cp = useCustomerPrivacy();
  const mayBill = useAuthStore((s) => s.currentUser?.role !== 'staff' || s.can('canTakePayments'));
  const [bill, setBill] = useState<Booking | null>(null);
  const navigate = useNavigate();
  const bills = billsToComplete(bookings);
  if (!bills.length) return null;

  return (
    <section className="mb-5 rounded-2xl border border-violet-200 bg-violet-50/60 p-4">
      <p className="mb-2 flex flex-wrap items-center gap-1.5 text-sm font-semibold text-violet-900"><Receipt size={15} /> Bills to complete ({bills.length})
        <span className="font-normal text-violet-700">· the car is back and the customer has been told; the final bill goes to them when it's completed</span></p>
      <ul className="divide-y divide-violet-100 rounded-xl bg-white">
        {bills.map((b) => {
          const v = vehicles.find((x) => x.id === b.vehicleId), r = b.checklists?.return;
          const km = r?.odometer != null && b.checklists?.pickup?.odometer != null ? r.odometer - b.checklists.pickup.odometer : undefined;
          return (
            <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
              <button type="button" onClick={() => navigate(`/bookings/${b.id}`)} className="min-w-0 text-left">
                <p className="text-sm font-semibold text-navy-900">{cp.name(b)} <span className="font-normal text-navy-400">· {v ? `${v.brand} ${v.model} ${v.vehicleNumber}` : ''}</span></p>
                <p className="text-xs text-navy-500">Returned {r?.at ? new Date(r.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) : ''}{r?.by ? ` by ${r.by}` : ''}
                  {r?.odometer != null ? ` · ${r.odometer.toLocaleString()} km` : ''}{km != null ? ` (${km.toLocaleString()} driven)` : ''}{r?.fuel ? ` · fuel ${r.fuel}` : ''}
                  <span className="text-violet-700"> · waiting {waitingText(r?.at)}</span></p>
              </button>
              {mayBill
                ? <button type="button" onClick={() => setBill(b)} className="rounded-lg bg-violet-700 hover:bg-violet-800 px-3 py-1.5 text-xs font-semibold text-white">Complete the bill</button>
                : <span className="text-xs text-violet-700">Finance completes it</span>}
            </li>
          );
        })}
      </ul>
      {bill && <HandoverModal booking={bill} kind="bill" onClose={() => setBill(null)} />}
    </section>
  );
}
