import { useMemo, useState } from 'react';
import { AlertCircle, ArrowLeftRight, CalendarClock, CheckCircle2, Plus, Undo2, X } from 'lucide-react';
import Modal from './Modal';
import Select from './Select';
import { breakdownHooks, useStore } from '../../store/useStore';
import { useAuthStore } from '../../store/useAuthStore';
import { bookingNo } from '../../lib/bookingRecord';
import { blocksAvailability, bookingEndMs, bookingStartMs } from '../../lib/availability';
import { currentParts, firstBookedCar, firstCarFixed, freedCars, partRange, planProblems, planStartMs, samePlan, type CarPart, type CarPlan, type PlanProblem } from '../../lib/carPlan';
import { isOutOfUse } from '../../lib/vehicleStatus';
import type { Booking } from '../../types';

const pad = (n: number) => String(n).padStart(2, '0');
const toLocal = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmt = (ms: number) => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
const ms = (iso?: string) => new Date(iso ?? NaN).getTime();

/**
 * Plan the cars of several bookings together: give A the car B was going to get, B another one, C the car A
 * gives back … Every trip is changed here first; the window says what still clashes (and can bring that
 * booking in), and saves them all at once.
 */
export default function PlanCarsModal({ booking, onClose }: { booking: Booking; onClose: () => void }) {
  const { vehicles, bookings, planCars } = useStore();
  const by = useAuthStore((s) => s.currentUser?.name) ?? 'Staff';
  const [plans, setPlans] = useState<CarPlan[]>([{ bookingId: booking.id, parts: currentParts(booking) }]);
  const [together, setTogether] = useState(true);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const bk = (id: string) => bookings.find((b) => b.id === id);
  const carName = (id: string) => { const v = vehicles.find((x) => x.id === id); return v ? `${v.brand} ${v.model} (${v.vehicleNumber})` : '—'; };
  const live = useMemo(() => bookings.filter(blocksAvailability), [bookings]);
  const check = (ps: CarPlan[]) => planProblems(ps, { bookings: live, vehicles, no: bookingNo, breakdownBusy: breakdownHooks.vehicleBusy });
  const problems = check(plans);
  const changed = plans.filter((p) => { const b = bk(p.bookingId); return b && !samePlan(p.parts, currentParts(b)); });
  const freed = problems.length ? [] : freedCars(changed, bookings);

  const setParts = (id: string, parts: CarPart[]) => { setError(''); setPlans((ps) => ps.map((p) => (p.bookingId === id ? { ...p, parts } : p))); };
  const setCar = (id: string, parts: CarPart[], i: number, vehicleId: string) => setParts(id, parts.map((p, k) => (k === i ? { ...p, vehicleId } : p)));
  const setUntil = (id: string, i: number, value: string) => {
    if (!value) return;
    const at = new Date(value).toISOString();
    setError('');
    setPlans((ps) => {
      const old = ms(ps.find((p) => p.bookingId === id)?.parts[i].until);
      return ps.map((p) => ({ ...p, parts: p.parts.map((x, k) => ((p.bookingId === id && k === i) || (together && x.until && ms(x.until) === old) ? { ...x, until: at } : x)) }));
    });
  };
  const addBooking = (b: Booking) => { setError(''); setPlans((ps) => (ps.some((p) => p.bookingId === b.id) ? ps : [...ps, { bookingId: b.id, parts: currentParts(b) }])); };

  /** a first guess for a new change time: one already used here that fits, else tomorrow, else half way */
  const guess = (fromMs: number, untilMs: number) => {
    const fits = (t: number) => t > fromMs && t < untilMs;
    const used = plans.flatMap((p) => p.parts.map((x) => ms(x.until))).find(fits);
    const t = new Date(); t.setDate(t.getDate() + 1); t.setHours(14, 0, 0, 0);
    return new Date(used ?? (fits(t.getTime()) ? t.getTime() : Math.round((fromMs + untilMs) / 2 / 36e5) * 36e5)).toISOString();
  };
  const startWithAnother = (b: Booking, parts: CarPart[]) => { const r = partRange(b, parts, 0); setParts(b.id, [{ vehicleId: '', until: guess(r.fromMs, r.untilMs) }, ...parts]); };
  const changeLater = (b: Booking, parts: CarPart[]) => {
    const r = partRange(b, parts, parts.length - 1), last = parts[parts.length - 1];
    setParts(b.id, [...parts.slice(0, -1), { ...last, until: guess(r.fromMs, r.untilMs) }, { vehicleId: '' }]);
  };
  // without a part, the car after it simply starts earlier (the last part: the one before runs to the end)
  const removePart = (b: Booking, parts: CarPart[], i: number) => setParts(b.id, i === parts.length - 1
    ? parts.slice(0, -1).map((p, k, all) => (k === all.length - 1 ? { vehicleId: p.vehicleId } : p)) : parts.filter((_, k) => k !== i));

  /** the wanted car comes free during this part: take it from then, and keep the car before until then */
  const fromWhenFree = (b: Booking, parts: CarPart[], x: PlanProblem) => {
    const r = partRange(b, parts, x.part), free = x.untilMs ?? 0;
    if (!(free > r.fromMs && free < r.untilMs)) return null;
    const until = new Date(free).toISOString();
    if (x.part > 0) return { car: parts[x.part - 1].vehicleId, go: () => setParts(b.id, parts.map((p, k) => (k === x.part - 1 ? { ...p, until } : p))) };
    const was = currentParts(b)[0].vehicleId;
    if (was === parts[0].vehicleId || !was) return null;
    return { car: was, go: () => setParts(b.id, [{ vehicleId: was, until }, ...parts]) };
  };

  // every car for one part, the ones that fit first (other bookings as they are planned here)
  const FREE = 'Free for this part', BUSY = 'With another booking', OFF = 'Out of use';
  const options = (id: string, parts: CarPart[], i: number) => vehicles.map((v) => {
    const hit = check(plans.map((p) => (p.bookingId === id ? { ...p, parts: parts.map((x, k) => (k === i ? { ...x, vehicleId: v.id } : x)) } : p)))
      .find((x) => x.bookingId === id && x.part === i && ['busy', 'breakdown', 'off'].includes(x.kind));
    return { v, group: isOutOfUse(v.status) ? OFF : hit ? BUSY : FREE, who: hit?.other };
  }).sort((a, c) => [FREE, BUSY, OFF].indexOf(a.group) - [FREE, BUSY, OFF].indexOf(c.group) || `${a.v.brand} ${a.v.model}`.localeCompare(`${c.v.brand} ${c.v.model}`))
    .map(({ v, group, who }) => ({ value: v.id, label: `${v.brand} ${v.model} (${v.vehicleNumber})`, group,
      sub: group === OFF ? v.status : who ? `${who.customerName} · ${bookingNo(who)}` : `Rs ${v.dailyRent.toLocaleString()}/day` }));

  const addable = live.filter((b) => !plans.some((p) => p.bookingId === b.id)).sort((a, c) => bookingStartMs(a) - bookingStartMs(c));

  const save = async () => {
    if (!reason.trim()) return setError('Write the reason — it goes into each booking\'s history.');
    setSaving(true);
    const err = await planCars(plans, { by, reason });
    setSaving(false);
    if (err) setError(err); else onClose();
  };

  return (
    <Modal open onClose={onClose} title="Plan cars" width="max-w-2xl">
      <div className="space-y-4">
        <p className="text-sm text-navy-500">Change the cars of one or more bookings together. Nothing is saved until every car fits. The customers' prices stay the same.</p>
        {plans.map(({ bookingId, parts }) => {
          const b = bk(bookingId);
          if (!b) return null;
          const fixed = firstCarFixed(b);
          const mine = problems.filter((x) => x.bookingId === b.id);
          const isChanged = changed.some((p) => p.bookingId === b.id);
          return (
            <section key={b.id} aria-label={bookingNo(b)} className={`rounded-xl border p-3 space-y-2.5 ${mine.length ? 'border-amber-300' : 'border-navy-100'}`}>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                <b className="text-navy-800">{b.customerName}</b>
                <span className="text-xs text-navy-500">{bookingNo(b)} · {b.status === 'Ongoing' ? 'on rent' : 'not started'} · {fmt(bookingStartMs(b))} → {fmt(bookingEndMs(b))}</span>
                <span className="flex-1" />
                {isChanged && <button type="button" className="text-xs text-navy-500 hover:text-navy-800 inline-flex items-center gap-1" onClick={() => setParts(b.id, currentParts(b))}><Undo2 size={12} /> As it was</button>}
                {plans.length > 1 && b.id !== booking.id && <button type="button" aria-label={`Take ${bookingNo(b)} out`} title="Take this booking out" className="text-navy-400 hover:text-navy-700" onClick={() => setPlans(plans.filter((p) => p.bookingId !== b.id))}><X size={15} /></button>}
              </div>
              <p className="text-xs text-navy-500">Customer originally booked: <b className="text-navy-800">{firstBookedCar(b, vehicles) || '—'}</b></p>
              {planStartMs(b) > bookingStartMs(b) && <p className="text-xs text-navy-400">Cars already changed before {fmt(planStartMs(b))} stay as they are.</p>}
              {parts.map((p, i) => {
                const last = i === parts.length - 1;
                const wrong = mine.filter((x) => x.part === i);
                return (
                  <div key={i} className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="w-12 text-xs font-semibold text-navy-500">{i === 0 ? (fixed ? 'Now' : 'Start') : 'Then'}</span>
                      <span className="flex-1 min-w-[13rem]">
                        {i === 0 && fixed ? <b className="text-navy-800">{carName(p.vehicleId)} <span className="font-normal text-xs text-navy-500">— with the customer</span></b> : (
                          <Select searchable searchPlaceholder="Search model, number or customer…" value={p.vehicleId} onChange={(id) => setCar(b.id, parts, i, id)}
                                  placeholder={i > 0 && !last ? 'Decide later, or choose a car…' : 'Choose a car…'} options={options(b.id, parts, i)} />
                        )}
                      </span>
                      {last ? <span className="text-xs text-navy-500 w-[12.5rem]">until the end</span> : (
                        <span className="inline-flex items-center gap-1.5 text-xs text-navy-500">until
                          <input type="datetime-local" aria-label="Change time" className="input !py-1.5 !w-auto text-xs" value={Number.isNaN(ms(p.until)) ? '' : toLocal(ms(p.until))} onChange={(e) => setUntil(b.id, i, e.target.value)} />
                        </span>
                      )}
                      {parts.length > 1 && !(i === 0 && fixed)
                        ? <button type="button" aria-label="Remove this car" title="Remove this car from the trip" className="text-navy-400 hover:text-red-600" onClick={() => removePart(b, parts, i)}><X size={15} /></button>
                        : <span className="w-[15px]" />}
                    </div>
                    {wrong.map((x) => {
                      const wait = x.kind === 'busy' ? fromWhenFree(b, parts, x) : null;
                      return (
                        <div key={x.kind} className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-900 space-y-1.5">
                          <p className="flex gap-1.5"><AlertCircle size={13} className="mt-0.5 flex-shrink-0" /><span>{x.text}</span></p>
                          {(wait || (x.other && !plans.some((q) => q.bookingId === x.other!.id))) && (
                            <div className="flex flex-wrap gap-1.5">
                              {x.other && !plans.some((q) => q.bookingId === x.other!.id) && (
                                <button type="button" className="btn-secondary !py-1 text-xs inline-flex items-center gap-1.5" onClick={() => addBooking(x.other!)}>
                                  <ArrowLeftRight size={13} /> Change {x.other.customerName.split(' ')[0]}'s car here too
                                </button>
                              )}
                              {wait && (
                                <button type="button" className="btn-secondary !py-1 text-xs inline-flex items-center gap-1.5" onClick={wait.go}>
                                  <CalendarClock size={13} /> Give it when it's free: {wait.car ? `${carName(wait.car)} until ` : 'from '}{fmt(x.untilMs!)}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
              <div className="flex flex-wrap gap-3 text-xs font-semibold text-sky-700">
                {!fixed && planStartMs(b) === bookingStartMs(b) && <button type="button" className="inline-flex items-center gap-1 hover:text-sky-900" onClick={() => startWithAnother(b, parts)}><Plus size={13} /> Start with another car</button>}
                <button type="button" className="inline-flex items-center gap-1 hover:text-sky-900" onClick={() => changeLater(b, parts)}><Plus size={13} /> Change to another car later</button>
              </div>
            </section>
          );
        })}

        <div>
          <p className="label">Another booking to change too</p>
          <Select searchable searchPlaceholder="Search customer, booking or car…" value="" onChange={(id) => { const b = bk(id); if (b) addBooking(b); }} placeholder="Add a booking…"
                  options={addable.map((b) => ({ value: b.id, label: `${b.customerName} · ${bookingNo(b)}`, sub: `${currentParts(b).map((p) => (p.vehicleId ? carName(p.vehicleId) : 'not chosen')).join(' → ')} · ${fmt(bookingStartMs(b))} → ${fmt(bookingEndMs(b))}` }))} />
        </div>
        {plans.length > 1 && (
          <label className="flex items-center gap-2 text-sm text-navy-600">
            <input type="checkbox" checked={together} onChange={(e) => setTogether(e.target.checked)} /> When I move a change time, move the same time in the other bookings too
          </label>
        )}
        <label className="block"><span className="label">Reason</span>
          <input className="input" value={reason} onChange={(e) => { setReason(e.target.value); setError(''); }} placeholder="e.g. Raize comes back on the 17th" /></label>

        {!!changed.length && !problems.length && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 space-y-1">
            <p className="flex gap-1.5 font-semibold"><CheckCircle2 size={15} className="mt-0.5 flex-shrink-0" /> Every car fits.</p>
            {freed.map((f) => <p key={f.vehicleId} className="text-xs">{carName(f.vehicleId)} becomes free from {fmt(f.fromMs)}.</p>)}
          </div>
        )}
        {error && <p className="text-sm text-red-600 flex gap-2"><AlertCircle size={15} className="mt-0.5 flex-shrink-0" />{error}</p>}
        <div className="flex items-center justify-end gap-2">
          {!!problems.length && <span className="text-xs text-amber-700 mr-auto">{problems.length} thing{problems.length === 1 ? '' : 's'} to sort out first</span>}
          <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
          <button type="button" onClick={save} disabled={saving || !changed.length || !!problems.length} className="btn-primary disabled:opacity-50">
            {saving ? 'Saving…' : changed.length > 1 ? `Save ${changed.length} bookings` : 'Save'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
