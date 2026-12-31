import { useMemo, useState } from 'react';
import { AlertTriangle, Loader2, Search, Send as SendIcon, X } from 'lucide-react';
import Modal from './Modal';
import type { Booking } from '../../types';
import { useStore } from '../../store/useStore';
import { useAuthStore } from '../../store/useAuthStore';
import { toast } from '../../store/useToast';
import { normalizeLkPhone, sendSms } from '../../lib/sms';
import { smsUnits } from '../../lib/smsTemplates';
import { bookingNo } from '../../lib/bookingRecord';
import { supabaseEnabled } from '../../lib/supabase';
import { CUSTOM_SMS_CATEGORY, bookingRecipients, findBookings, greetName, historyLine, type CustomRole } from '../../lib/customSms';

/** May this login write its own SMS? Admins always; a team member with "Write your own SMS" (Permissions → Team). */
export function useMaySendCustomSms() {
  return useAuthStore((s) => s.currentUser?.role === 'admin' || (s.currentUser?.role === 'staff' && s.can('canSendCustomSms')));
}

/* Send a message written by hand — to someone on a booking, or to any number. */
export default function SendCustomSmsModal({ booking: start, onClose }: { booking?: Booking; onClose: () => void }) {
  const { bookings, vehicles, owners, drivers, customers, logBookingActivity } = useStore();
  const me = useAuthStore((s) => s.currentUser?.name ?? 'Admin');
  const [mode, setMode] = useState<'booking' | 'number'>('booking');
  const [b, setB] = useState<Booking | undefined>(start);
  const [q, setQ] = useState('');
  const [role, setRole] = useState<CustomRole>('customer');
  const [number, setNumber] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const found = useMemo(() => (b ? [] : findBookings(bookings, vehicles, q)), [b, bookings, vehicles, q]);
  const recipients = useMemo(() => (b ? bookingRecipients(b, vehicles, owners, drivers) : []), [b, vehicles, owners, drivers]);
  const r = recipients.find((x) => x.role === role) ?? recipients[0];
  const typed = normalizeLkPhone(number);
  const known = typed ? customers.find((c) => normalizeLkPhone(c.phone) === typed) : undefined;

  const to = mode === 'booking' ? r?.phone ?? '' : number;
  const name = mode === 'booking' ? r?.name ?? '' : known?.name ?? '';
  const valid = mode === 'booking' ? !!r : !!typed;
  const u = smsUnits(text.trim());
  const car = (x: Booking) => vehicles.find((v) => v.id === x.vehicleId);

  const send = async () => {
    setBusy(true);
    try {
      const msg = text.trim();
      const ok = await sendSms(to, msg, {
        category: CUSTOM_SMS_CATEGORY, role: mode === 'booking' ? r!.role : 'customer',
        relatedId: mode === 'booking' ? b!.id : undefined, transactional: true,
      });
      if (!ok) { setConfirming(false); toast.error('Not sent', 'See the SMS log for the reason. If nothing is there, your login may need "Write your own SMS" (Permissions).'); return; }
      if (mode === 'booking' && b && r) logBookingActivity(b.id, { by: me, type: 'Message', text: historyLine(r, msg) });
      toast.success('Sent', `To ${name || to}.`);
      onClose();
    } finally { setBusy(false); }
  };

  const Tab = ({ k, label }: { k: typeof mode; label: string }) => (
    <button type="button" onClick={() => { setMode(k); setConfirming(false); }}
      className={`flex-1 rounded-lg px-3 py-1.5 text-sm font-semibold ${mode === k ? 'bg-white text-navy-800 shadow-sm' : 'text-navy-500'}`}>{label}</button>
  );

  return (
    <Modal open onClose={onClose} title="Send a message" width="max-w-lg">
      <div className="space-y-4">
        {!supabaseEnabled && <p className="text-xs rounded-lg bg-amber-50 text-amber-800 px-3 py-2">Texts are sent only on the live system — this is the test copy.</p>}

        {!start && <div className="flex gap-1 rounded-xl bg-navy-50 p-1"><Tab k="booking" label="Someone on a booking" /><Tab k="number" label="Any number" /></div>}

        {mode === 'booking' ? (
          <div className="space-y-2">
            {!b ? (
              <>
                <label className="block text-xs font-semibold text-navy-600">Find the booking
                  <div className="relative mt-1">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-navy-300" />
                    <input className="input !pl-8" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Booking no., customer name, phone or car number" />
                  </div>
                </label>
                {q.trim() && !found.length && <p className="text-xs text-navy-400">No booking matches.</p>}
                <div className="divide-y divide-navy-50 rounded-xl border border-navy-100 empty:hidden">
                  {found.map((x) => (
                    <button key={x.id} type="button" onClick={() => { setB(x); setRole('customer'); }} className="w-full text-left px-3 py-2 hover:bg-navy-50">
                      <p className="text-sm font-semibold text-navy-800">{x.customerName} <span className="font-normal text-navy-400">· {bookingNo(x)}</span></p>
                      <p className="text-[11px] text-navy-400">{car(x)?.vehicleNumber ?? 'Car removed'} · {x.startDate} → {x.endDate} · {x.status}</p>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div className="flex items-start justify-between gap-2 rounded-xl border border-navy-100 bg-navy-50/50 px-3 py-2">
                  <div>
                    <p className="text-sm font-semibold text-navy-800">{b.customerName} <span className="font-normal text-navy-400">· {bookingNo(b)}</span></p>
                    <p className="text-[11px] text-navy-400">{car(b)?.vehicleNumber ?? 'Car removed'} · {b.startDate} → {b.endDate}</p>
                  </div>
                  {!start && <button type="button" onClick={() => { setB(undefined); setConfirming(false); }} className="text-navy-400 hover:text-navy-700" title="Choose another booking"><X size={16} /></button>}
                </div>
                {recipients.length ? (
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-navy-600">Send to</p>
                    {recipients.map((x) => (
                      <label key={x.role} className="flex items-center gap-2 text-sm cursor-pointer">
                        <input type="radio" checked={r?.role === x.role} onChange={() => { setRole(x.role); setConfirming(false); }} />
                        <span><b className="text-navy-800">{x.label}</b> — {x.name} · {x.phone}</span>
                      </label>
                    ))}
                  </div>
                ) : <p className="text-xs rounded-lg bg-red-50 text-red-700 px-3 py-2">Nobody on this booking has a valid mobile number.</p>}
              </>
            )}
          </div>
        ) : (
          <label className="block text-xs font-semibold text-navy-600">Mobile number
            <input className="input mt-1" autoFocus inputMode="tel" value={number} onChange={(e) => { setNumber(e.target.value); setConfirming(false); }} placeholder="07X XXX XXXX" />
            {number.trim() && !typed && <span className="block mt-1 font-normal text-red-600">Not a Sri Lankan mobile number.</span>}
            {known && <span className="block mt-1 font-normal text-navy-400">This is {known.name}'s number.</span>}
          </label>
        )}

        <div>
          <div className="flex items-end justify-between">
            <p className="text-xs font-semibold text-navy-600">Message</p>
            {name && !text && <button type="button" className="text-[11px] text-sky-700 underline" onClick={() => setText(`Dear ${greetName(name)}, `)}>Start with "Dear {greetName(name)},"</button>}
          </div>
          <textarea className="input mt-1 min-h-[120px]" value={text} maxLength={918} onChange={(e) => { setText(e.target.value); setConfirming(false); }}
            placeholder="Write the message…" />
          <p className={`text-[11px] mt-1 ${u.units > 2 ? 'text-amber-700' : 'text-navy-400'}`}>{u.chars} characters · {u.units} SMS unit{u.units === 1 ? '' : 's'}</p>
          {u.unicode && (
            <p className="text-[11px] text-amber-700 mt-1 flex gap-1"><AlertTriangle size={12} className="flex-shrink-0 mt-px" />
              {u.bad.slice(0, 6).join(' ')} {u.bad.length > 6 ? '…' : ''} make the whole text cost more (70 characters per unit instead of 160). Sinhala and Tamil letters do this too.</p>
          )}
        </div>

        {confirming ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-2">
            <p className="text-sm text-amber-900">Send this to <b>{name || to}</b> ({to})? It costs {u.units} unit{u.units === 1 ? '' : 's'} and can't be taken back.</p>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-secondary !py-1.5 text-sm" onClick={() => setConfirming(false)} disabled={busy}>Back</button>
              <button type="button" className="btn-primary !py-1.5 text-sm inline-flex items-center gap-1.5" onClick={() => void send()} disabled={busy}>
                {busy ? <Loader2 size={14} className="animate-spin" /> : <SendIcon size={14} />} Send now</button>
            </div>
          </div>
        ) : (
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={onClose}>Close</button>
            <button type="button" className="btn-primary inline-flex items-center gap-1.5" disabled={!valid || !text.trim()} onClick={() => setConfirming(true)}><SendIcon size={14} /> Send</button>
          </div>
        )}
      </div>
    </Modal>
  );
}
