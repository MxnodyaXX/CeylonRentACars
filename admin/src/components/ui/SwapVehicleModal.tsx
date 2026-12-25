import { useState } from 'react';
import { AlertCircle, ArrowLeftRight, CalendarClock, Printer } from 'lucide-react';
import Modal from './Modal';
import Select from './Select';
import { unavailableReason, useStore } from '../../store/useStore';
import { rateText } from '../../lib/perKm';
import { bookingNo } from '../../lib/bookingRecord';
import { printInvoice } from '../../lib/printInvoice';
import { useAuthStore } from '../../store/useAuthStore';
import type { Booking } from '../../types';
import { isOutOfUse } from '../../lib/vehicleStatus';
import { askConfirm } from '../../lib/dialog';
import { blocksAvailability, bookingEndMs, bookingStartMs } from '../../lib/availability';
import { mainCommission, pendingStartCar, planMoney, plannedSteps } from '../../lib/exchange';
import { StartCarPlan } from './StartCarChangeModal';

const REASONS = ['Breakdown', 'Accident', 'Customer asked for a different vehicle', 'Upgrade', 'Vehicle needed elsewhere', 'Other'];

/** Move a booking to another vehicle (breakdown, upgrade…) — every vehicle is listed, the ones free for the dates first */
export default function SwapVehicleModal({ booking: b, onClose, onDone }: { booking: Booking; onClose: () => void; onDone?: () => void }) {
  const { vehicles, commissions, bookings, editBooking, addCharge, isVehicleAvailable, planStartCar, cancelStartCar, moveStartCarDate } = useStore();
  const by = useAuthStore((s) => s.currentUser?.name) ?? 'Staff';
  const current = vehicles.find((v) => v.id === b.vehicleId);
  const [vehicleId, setVehicleId] = useState('');
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const [error, setError] = useState('');
  const [first, setFirst] = useState<Booking | null>(null);   // the booking on the chosen car, being moved off it first
  const [until, setUntil] = useState('');                       // "start with this car until …" (its next booking begins later)
  const [later, setLater] = useState(false);                    // the booked car isn't free at the change: decide the car between later
  const [bookedFrom, setBookedFrom] = useState('');
  const [backFrom, setBackFrom] = useState('');
  const [priceBy, setPriceBy] = useState<'booked' | 'cars'>('booked');   // the customer's price: as booked, or by the cars used                 // the booking the booked car comes back from (picked from the list)             // …and the booked car comes from this time
  const plan = pendingStartCar(b);

  const FREE = 'Free for these dates', BUSY = 'Booked on these dates', OFF = 'Out of use';
  const stateOf = (v: (typeof vehicles)[number]) => isOutOfUse(v.status) ? OFF
    : isVehicleAvailable(v.id, b.startDate, b.endDate, b.id, b.startTime, b.endTime) ? FREE : BUSY;
  const order = [FREE, BUSY, OFF];
  const others = vehicles.filter((v) => v.id !== b.vehicleId)
    .map((v) => ({ v, state: stateOf(v) }))
    .sort((a, c) => order.indexOf(a.state) - order.indexOf(c.state) || `${a.v.brand} ${a.v.model}`.localeCompare(`${c.v.brand} ${c.v.model}`));
  const freeCount = others.filter((o) => o.state === FREE).length;
  const name = (id: string) => { const v = vehicles.find((x) => x.id === id); return v ? `${v.brand} ${v.model} (${v.vehicleNumber})` : '—'; };

  const picked = others.find((o) => o.v.id === vehicleId);
  // what keeps the chosen car busy (the database never lets one car have two bookings at the same time)
  const clash = picked?.state === BUSY ? unavailableReason(vehicleId, b.startDate, b.endDate, b.startTime, b.endTime) : null;
  const when = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const pad = (n: number) => String(n).padStart(2, '0');
  const toLocal = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  // the chosen car is free at the start and only busy later: the customer can start with it until then
  const busyFrom = clash && clash.kind !== 'maintenance' ? clash.fromMs : 0;
  // the booking's own car is out of use: it isn't coming back, so "start with another car, then this one" doesn't apply
  const currentOff = isOutOfUse(current?.status);
  const canStartWith = !currentOff && b.status === 'Confirmed' && !b.exchanges?.length && busyFrom > bookingStartMs(b) + 36e5;
  const untilValue = until || (canStartWith ? toLocal(busyFrom - 3 * 36e5) : '');
  const valid = (x: string) => !!x && !Number.isNaN(new Date(x).getTime());
  const steps = canStartWith && picked && valid(untilValue)
    ? [{ vehicleId: picked.v.id, until: new Date(untilValue).toISOString() }, ...(later && valid(bookedFrom) ? [{ vehicleId: '', until: new Date(bookedFrom).toISOString() }] : [])]
    : [];
  const preview = steps.length ? planMoney(b, steps.map((st) => ({ at: st.until, rate: st.vehicleId ? picked!.v.dailyRent : 0 })), mainCommission(commissions, b)?.ownerPayout) : null;
  // the customer's daily price for the booked car, and what pricing the stand-in days at its own rate changes
  const bookedRate = b.totalDays ? b.totalAmount / b.totalDays : 0;
  const priceDiff = preview && picked ? Math.round(preview.parts[0].days * (picked.v.dailyRent - bookedRate)) : 0;
  const startWith = () => {
    if (!picked || !steps.length) return setError('Choose the change date.');
    if (backNote?.bad) return setError(backNote.text);
    if (later && !valid(bookedFrom)) return setError(`Choose when ${current?.vehicleNumber ?? 'the booked car'} will be free for this customer.`);
    if (!reason) return setError('Choose the reason first (below).');
    const err = planStartCar(b.id, { steps, reason: [reason, details.trim()].filter(Boolean).join(' — '), by });
    if (err) return setError(err);
    // charge by the cars used: the difference goes on the bill (a charge, or money off when the stand-in is cheaper)
    if (priceBy === 'cars' && priceDiff) {
      addCharge(b.id, { kind: priceDiff > 0 ? 'Other' : 'Deduction', amount: priceDiff, date: new Date().toLocaleDateString('en-CA'), by,
        note: `Car change — priced by the cars used: ${picked.v.vehicleNumber} ${preview!.parts[0].days} day${preview!.parts[0].days === 1 ? '' : 's'} × Rs ${picked.v.dailyRent.toLocaleString()} instead of Rs ${Math.round(bookedRate).toLocaleString()}` });
    }
    onDone?.();
    onClose();
  };
  // the chosen car comes to the other customer later through their start-car plan: that date can move to after this booking
  const theirPlan = clash?.kind === 'booking' ? plannedSteps(clash.booking).slice(-1)[0] : undefined;
  const canPushThem = !!theirPlan && clash?.kind === 'booking' && clash.booking.vehicleId === vehicleId && new Date(theirPlan.at).getTime() === busyFrom;
  const endAt = new Date(bookingEndMs(b));
  const pushThem = () => {
    if (!theirPlan || clash?.kind !== 'booking') return;
    const err = moveStartCarDate(clash.booking.id, theirPlan.id, endAt.toISOString(), by);
    setError(err ?? '');
  };
  // "the booked car comes back from another booking": the customers out at the change time, soonest back first
  const outThen = later && valid(untilValue) ? (() => {
    const u = new Date(untilValue).getTime(), myEnd = bookingEndMs(b);
    return bookings.filter((o) => o.id !== b.id && blocksAvailability(o) && bookingStartMs(o) < u && bookingEndMs(o) > u && bookingEndMs(o) < myEnd)
      .sort((x, y) => bookingEndMs(x) - bookingEndMs(y));
  })() : [];
  // how the chosen time compares with that booking's return
  const backBooking = outThen.find((o) => o.id === backFrom);
  const backNote = backBooking && valid(bookedFrom) ? (() => {
    const gapMin = Math.round((new Date(bookedFrom).getTime() - bookingEndMs(backBooking)) / 6e4);
    const back = new Date(bookingEndMs(backBooking)).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
    const h = Math.floor(Math.abs(gapMin) / 60), m = Math.abs(gapMin) % 60;
    const span = [h ? `${h} h` : '', m ? `${m} min` : ''].filter(Boolean).join(' ');
    return gapMin < 0 ? { bad: true, text: `That is ${span} before ${bookingNo(backBooking)} returns the car (${back}) — choose a later time.` }
      : gapMin === 0 ? { bad: false, text: `Right when ${bookingNo(backBooking)} returns it (${back}).` }
      : { bad: false, text: `${span} after ${bookingNo(backBooking)} returns it (${back}) — time to clean it.` };
  })() : null;
  const removePlan = async () => {
    if (!plan || !(await askConfirm(`Remove the start car ${name(plan.fromVehicleId)}? The whole trip goes back to ${name(b.vehicleId)}.`, { confirmLabel: 'Remove start car' }))) return;
    const err = cancelStartCar(b.id, by);
    if (err) setError(err);
  };

  const save = async () => {
    if (plan) return setError('Remove the start car first (above).');
    if (!vehicleId) return setError('Choose the new vehicle.');
    if (!reason) return setError('Choose the reason for the swap.');
    if (picked?.state === BUSY) return setError('This car is booked on these dates. Move that booking to another car first, or just print the invoice with this car (buttons above), or choose a free car.');
    if (picked?.state === OFF && !(await askConfirm(`${name(vehicleId)} is ${picked.v.status.toLowerCase()} right now. Swap to it anyway?`, { confirmLabel: 'Swap anyway', danger: true }))) return;
    editBooking(b.id, { vehicleId }, {
      by, type: 'Swapped',
      changes: [`Vehicle: ${name(b.vehicleId)} → ${name(vehicleId)}`],
      reason: [reason, details.trim()].filter(Boolean).join(' — '),
    });
    onDone?.();
    onClose();
  };

  return (
    <Modal open onClose={onClose} title="Swap vehicle" width="max-w-lg">
      <div className="space-y-4">
        <p className="text-sm text-navy-500">Current: <b className="text-navy-800">{current ? `${current.brand} ${current.model} (${current.vehicleNumber})` : '—'}</b>{currentOff && <span className="ml-1.5 rounded bg-red-100 px-1.5 py-0.5 text-[11px] font-semibold text-red-700">{current!.status}</span>} · {b.startDate} → {b.endDate}</p>
        {plan && (
          <div className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900 space-y-1.5">
            <StartCarPlan booking={b} />
            {b.status === 'Confirmed' && <button type="button" className="btn-secondary !py-1 text-xs" onClick={removePlan}>Remove the start car</button>}
          </div>
        )}
        <div>
          <p className="label">New vehicle <span className="normal-case font-normal text-navy-400">— {freeCount} free for these dates, {others.length} in all</span></p>
          <Select searchable searchPlaceholder="Search model or number…" value={vehicleId} onChange={(id) => { setVehicleId(id); setError(''); }} placeholder="Choose a vehicle…"
            options={others.map(({ v, state }) => ({ value: v.id, label: `${v.brand} ${v.model}`, group: state,
              sub: `${v.vehicleNumber} · ${rateText(v, true)}${state === OFF ? ` · ${v.status}` : ''}` }))} />
          {picked?.state === OFF && (
            <p className="text-xs text-amber-700 mt-1.5 flex gap-1.5"><AlertCircle size={13} className="mt-0.5 flex-shrink-0" />This vehicle is out of use right now ({picked.v.status}).</p>
          )}
          {picked?.state === BUSY && (
            <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 space-y-2">
              <p className="flex gap-1.5"><AlertCircle size={13} className="mt-0.5 flex-shrink-0" />
                <span>
                  {clash?.kind === 'booking'
                    ? <>Booked for <b>{clash.booking.customerName}</b> ({bookingNo(clash.booking)}) from {when(clash.fromMs)} to {when(clash.untilMs)}.</>
                    : clash?.kind === 'breakdown' ? <>In use as the replacement car for {clash.ref} until {when(clash.untilMs)}.</>
                    : <>This car has a booking on these dates.</>}
                  {' '}One car can't have two bookings at the same time.
                </span>
              </p>
              <div className="flex flex-wrap gap-1.5">
                {clash?.kind === 'booking' && (
                  <button type="button" className="btn-secondary !py-1 text-xs inline-flex items-center gap-1.5" onClick={() => setFirst(clash.booking)}>
                    <ArrowLeftRight size={13} /> Move {clash.booking.customerName.split(' ')[0]}'s booking to another car first
                  </button>
                )}
                {canPushThem && clash?.kind === 'booking' && (
                  <button type="button" className="btn-secondary !py-1 text-xs inline-flex items-center gap-1.5 !border-sky-300 !text-sky-800" onClick={pushThem}>
                    <CalendarClock size={13} /> Give it to {clash.booking.customerName.split(' ')[0]} after this booking ({endAt.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })})
                  </button>
                )}
                {/* only the paper: the invoice shows this car, the booking stays on its car */}
                <button type="button" className="btn-secondary !py-1 text-xs inline-flex items-center gap-1.5" onClick={() => printInvoice(b, picked.v)}>
                  <Printer size={13} /> Print the invoice with this car
                </button>
              </div>
              <p className="text-[11px] text-amber-800/80">Printing the invoice doesn't change the booking — it stays on {current?.vehicleNumber ?? 'its car'}.</p>
              {currentOff && clash?.kind === 'booking' && (
                <p className="rounded-lg border border-red-200 bg-white px-2.5 py-2 text-red-800">
                  <b>{current?.vehicleNumber} is {current?.status.toLowerCase()}</b>, so this customer needs a car for the whole trip. Pick a car under “Free for these dates”, or move {clash.booking.customerName.split(' ')[0]}'s booking to another car first (button above) — then {picked.v.vehicleNumber} becomes free here.
                </p>
              )}
              {canStartWith && (
                <div className="rounded-lg border border-sky-200 bg-white px-2.5 py-2 space-y-1.5 text-navy-700">
                  <p className="font-semibold text-sky-900 flex items-center gap-1.5"><CalendarClock size={13} /> Or give {picked.v.brand} {picked.v.model} for the first days</p>
                  <p>The customer starts with {picked.v.vehicleNumber} and changes to {current?.vehicleNumber ?? 'the booked car'} before {when(busyFrom)}. The booking stays on {current?.vehicleNumber ?? 'its car'}.</p>
                  <label className="flex flex-wrap items-center gap-2">{picked.v.vehicleNumber} comes back on
                    <input type="datetime-local" className="input !py-1 !w-auto text-xs" value={untilValue} max={toLocal(busyFrom)} onChange={(e) => { setUntil(e.target.value); setError(''); }} />
                  </label>
                  <div className="space-y-1">
                    <label className="flex items-center gap-2"><input type="radio" checked={!later} onChange={() => setLater(false)} /> then {current?.vehicleNumber ?? 'the booked car'} straight away</label>
                    <label className="flex items-start gap-2"><input type="radio" className="mt-0.5" checked={later} onChange={() => setLater(true)} />
                      <span>{current?.vehicleNumber ?? 'The booked car'} isn't free then — <b>decide the car in between later</b></span></label>
                    {later && (
                      <div className="pl-5 space-y-1.5">
                        {outThen.length > 0 && (
                          <div>
                            <p className="text-[11px] text-navy-500 mb-0.5">Where is {current?.vehicleNumber ?? 'the booked car'} then? Pick the booking it comes back from:</p>
                            <Select searchable value={backFrom} placeholder="Choose the booking…" onChange={(oid) => { const o = outThen.find((x) => x.id === oid); if (o) { setBackFrom(o.id); setBookedFrom(toLocal(bookingEndMs(o))); setError(''); } }}
                                    options={outThen.map((o) => { const ov = vehicles.find((v) => v.id === o.vehicleId); return {
                                      value: o.id, label: `${bookingNo(o)} · ${o.customerName}`,
                                      sub: `${ov?.vehicleNumber ?? ''} in the system · returns ${new Date(bookingEndMs(o)).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })}` }; })} />
                          </div>
                        )}
                        <label className="flex flex-wrap items-center gap-2">{current?.vehicleNumber ?? 'The booked car'} from
                          <input type="datetime-local" className="input !py-1 !w-auto text-xs" value={bookedFrom} min={untilValue} onChange={(e) => { setBookedFrom(e.target.value); setError(''); }} />
                        </label>
                        {backNote && <p className={`text-[11px] ${backNote.bad ? 'text-red-600 font-semibold' : 'text-emerald-700'}`}>{backNote.text}</p>}
                        <p className="text-[11px] text-navy-500">Add time to clean it if needed. Then move that booking to {current?.vehicleNumber ?? 'this car'} (its Swap vehicle) and choose the car for the days in between here (booking → Cars for this trip).</p>
                      </div>
                    )}
                  </div>
                  {preview && (
                    <p className="text-[11px] text-navy-500">
                      <b>Owner payouts</b> — {picked.v.vehicleNumber}: {preview.parts[0].days} day{preview.parts[0].days === 1 ? '' : 's'} × Rs {picked.v.dailyRent.toLocaleString()} = Rs {preview.parts[0].payout.toLocaleString()} to its owner
                      {preview.parts[1] && <> · car to decide: {preview.parts[1].days} day{preview.parts[1].days === 1 ? '' : 's'}</>}
                      {' '}· {current?.vehicleNumber}: {preview.restDays} day{preview.restDays === 1 ? '' : 's'}, Rs {preview.toPayout.toLocaleString()} (its share of the booking)
                    </p>
                  )}
                  {preview && (
                    <div className="text-[11px] space-y-0.5">
                      <p className="font-semibold text-navy-700">Customer's price</p>
                      <label className="flex items-center gap-2"><input type="radio" checked={priceBy === 'booked'} onChange={() => setPriceBy('booked')} />
                        Keep as booked — Rs {Math.round(b.totalAmount).toLocaleString()}</label>
                      <label className="flex items-start gap-2"><input type="radio" className="mt-0.5" checked={priceBy === 'cars'} onChange={() => setPriceBy('cars')} />
                        <span>Charge by the cars used — {picked.v.vehicleNumber} {preview.parts[0].days} day{preview.parts[0].days === 1 ? '' : 's'} × Rs {picked.v.dailyRent.toLocaleString()} instead of Rs {Math.round(bookedRate).toLocaleString()}:
                          {' '}<b className={priceDiff > 0 ? 'text-red-600' : priceDiff < 0 ? 'text-emerald-700' : ''}>{priceDiff > 0 ? `+ Rs ${priceDiff.toLocaleString()} charge` : priceDiff < 0 ? `− Rs ${(-priceDiff).toLocaleString()} off the bill` : 'no difference'}</b>
                          {' '}(new total Rs {Math.round(b.totalAmount + priceDiff).toLocaleString()}){preview.parts[1] ? '. The car decided later is charged at the booked price — add a charge later if it costs more.' : ''}</span></label>
                    </div>
                  )}
                  <button type="button" className="btn-primary !py-1 text-xs inline-flex items-center gap-1.5" onClick={startWith}>
                    <CalendarClock size={13} /> Start with {picked.v.vehicleNumber}{later ? ', decide the next car later' : `, then ${current?.vehicleNumber ?? 'the booked car'}`}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
        <div>
          <p className="label">Reason</p>
          <div className="flex flex-wrap gap-1.5">
            {REASONS.map((r) => (
              <button key={r} type="button" onClick={() => setReason(r)}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold border ${reason === r ? 'bg-navy-800 text-white border-navy-800' : 'bg-white text-navy-600 border-navy-100'}`}>{r}</button>
            ))}
          </div>
          <input className="input mt-2" value={details} onChange={(e) => setDetails(e.target.value)} placeholder="Details (optional)" />
        </div>
        <p className="text-[11px] text-navy-400">The price stays the same — use Edit if it should change. Revenue and the owner payout move to the new vehicle; the old one becomes available.</p>
        {error && <p className="text-sm text-red-600 flex gap-2"><AlertCircle size={15} className="mt-0.5 flex-shrink-0" />{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
          <button type="button" onClick={save} className="btn-primary inline-flex items-center gap-1.5"><ArrowLeftRight size={15} /> Swap vehicle</button>
        </div>
      </div>
      {/* moving the other booking off the chosen car — once done, the car shows as free here */}
      {first && <SwapVehicleModal booking={first} onClose={() => setFirst(null)} />}
    </Modal>
  );
}
