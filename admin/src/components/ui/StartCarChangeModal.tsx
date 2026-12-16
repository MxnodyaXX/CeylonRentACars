import { useState } from 'react';
import { AlertCircle, ArrowLeftRight, ArrowRight, CalendarClock } from 'lucide-react';
import Modal from './Modal';
import { unavailableReason, useStore } from '../../store/useStore';
import { useAuthStore } from '../../store/useAuthStore';
import { bookingNo, FUEL_LEVELS } from '../../lib/bookingRecord';
import { pendingStartCar, plannedSteps } from '../../lib/exchange';
import Select from './Select';
import SwapVehicleModal from './SwapVehicleModal';
import PlanCarsModal from './PlanCarsModal';
import { isOutOfUse, outOfUseText } from '../../lib/vehicleStatus';
import type { Booking } from '../../types';

const pad = (n: number) => String(n).padStart(2, '0');
const toLocal = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

function Fuel({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1">
      {FUEL_LEVELS.map((f) => (
        <button key={f} type="button" onClick={() => onChange(f)}
                className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${value === f ? 'bg-navy-800 text-white border-navy-800' : 'bg-white text-navy-600 border-navy-100'}`}>{f}</button>
      ))}
    </div>
  );
}

const fmt = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });

/** The planned cars of a booking that starts with stand-ins: each date and each car can be changed
 *  (not the car the customer already has); a part left "to decide later" gets a car picker straight away */
export function StartCarPlan({ booking: b }: { booking: Booking }) {
  const { vehicles, isVehicleAvailable, assignStartCar, changeBookedCar, moveStartCarDate } = useStore();
  const [editing, setEditing] = useState<{ id: string; at: string } | null>(null);
  const by = useAuthStore((s) => s.currentUser?.name) ?? 'Staff';
  const mayChange = useAuthStore((s) => s.currentUser?.role !== 'staff' || s.can('canBookEdit'));
  const [pick, setPick] = useState<Record<string, string>>({});
  const [changing, setChanging] = useState('');          // the part whose car is being changed ('booked' = the last one)
  const mayPlan = useAuthStore((s) => s.currentUser?.role === 'admin' || (s.currentUser?.role === 'staff' && s.can('canBookEdit')));
  const [planning, setPlanning] = useState(false);
  const [first, setFirst] = useState<Booking | null>(null);   // the booking on the chosen car, being moved off it first
  const [error, setError] = useState('');
  const exs = b.exchanges ?? [];
  const steps = plannedSteps(b);
  if (!steps.length) return null;
  const car = (id: string) => { const v = vehicles.find((x) => x.id === id); return v ? `${v.brand} ${v.model} (${v.vehicleNumber})` : ''; };
  const booked = car(b.vehicleId);
  const local = (iso?: string) => { const d = iso ? new Date(iso) : null; return d ? { date: d.toLocaleDateString('en-CA'), time: d.toTimeString().slice(0, 5) } : { date: b.startDate, time: b.startTime }; };
  const lastAt = steps[steps.length - 1].at;
  const bookedOff = vehicles.find((v) => v.id === b.vehicleId);
  // every car for one part of the trip, the free ones first; the others say why they can't be used
  type Part = { date: string; time?: string };
  const FREE = 'Free for this part', BUSY = 'Booked for this part', HERE = 'Already in this trip', OFF = 'Out of use';
  const order = [FREE, BUSY, HERE, OFF];
  const carsFor = (a: Part, z: Part, current: string, nextTo: (string | undefined)[]) => vehicles.filter((v) => v.id !== current)
    .map((v) => ({ v, state: nextTo.includes(v.id) ? HERE : isOutOfUse(v.status) ? OFF
      : isVehicleAvailable(v.id, a.date, z.date, b.id, a.time, z.time) ? FREE : BUSY }))
    .sort((x, y) => order.indexOf(x.state) - order.indexOf(y.state) || `${x.v.brand} ${x.v.model}`.localeCompare(`${y.v.brand} ${y.v.model}`));
  const picker = (key: string, a: Part, z: Part, current: string, nextTo: (string | undefined)[], use: (id: string) => string | null) => {
    const cars = carsFor(a, z, current, nextTo);
    const free = cars.filter((c) => c.state === FREE).length;
    const picked = cars.find((c) => c.v.id === pick[key]);
    const clash = picked?.state === BUSY ? unavailableReason(picked.v.id, a.date, z.date, a.time, z.time) : null;
    const till = (ms: number) => fmt(new Date(ms).toISOString());
    return (
      <span className="w-full space-y-1.5">
        <span className="flex gap-1.5 items-center">
          <span className="flex-1 min-w-0">
            <Select searchable searchPlaceholder="Search model or number…" value={pick[key] ?? ''} onChange={(id) => { setPick({ ...pick, [key]: id }); setError(''); }}
                    placeholder={`Choose a car — ${free} free, ${cars.length} in all…`}
                    options={cars.map(({ v, state }) => ({ value: v.id, label: `${v.brand} ${v.model}`, group: state,
                      sub: `${v.vehicleNumber} · Rs ${v.dailyRent.toLocaleString()}/day${state === OFF ? ` · ${v.status}` : ''}` }))} />
          </span>
          <button type="button" className="btn-primary !py-1 text-xs disabled:opacity-50" disabled={picked?.state !== FREE} onClick={() => {
            const err = use(pick[key]);
            setError(err ?? '');
            if (!err) { setChanging(''); setPick({ ...pick, [key]: '' }); }
          }}>Use it</button>
          {current && <button type="button" className="text-navy-400 hover:text-navy-700" onClick={() => { setChanging(''); setPick({ ...pick, [key]: '' }); setError(''); }}>Cancel</button>}
        </span>
        {picked && picked.state !== FREE && (
          <span className="block rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-2 text-amber-800 space-y-1.5">
            <span className="block">
              {picked.state === OFF ? <><b>{picked.v.vehicleNumber}</b> is {outOfUseText(picked.v.status)}. Set it back to Available in Vehicles first.</>
                : picked.state === HERE ? <><b>{picked.v.vehicleNumber}</b> is already used next to this part. To keep it longer, change the date instead.</>
                : clash?.kind === 'booking' ? <><b>{picked.v.vehicleNumber}</b> is booked for <b>{clash.booking.customerName}</b> ({bookingNo(clash.booking)}) from {till(clash.fromMs)} to {till(clash.untilMs)}.</>
                : clash?.kind === 'breakdown' ? <><b>{picked.v.vehicleNumber}</b> is the replacement car for {clash.ref} until {till(clash.untilMs)}.</>
                : <><b>{picked.v.vehicleNumber}</b> is not free for this part of the trip.</>}
            </span>
            {mayChange && clash?.kind === 'booking' && clash.booking.status === 'Confirmed' && (
              <button type="button" className="btn-secondary !py-1 text-xs inline-flex items-center gap-1.5" onClick={() => setFirst(clash.booking)}>
                <ArrowLeftRight size={13} /> Move {clash.booking.customerName.split(' ')[0]}'s booking to another car first
              </button>
            )}
          </span>
        )}
      </span>
    );
  };
  const changeBtn = (key: string) => mayChange && changing !== key && (
    <button type="button" className="font-semibold text-sky-700 underline hover:text-sky-900" onClick={() => { setChanging(key); setError(''); }}>Change car</button>
  );
  // a "priced by the cars used" charge names the car it was worked out for
  const oldPrice = (b.charges ?? []).find((c) => c.status === 'Charged' && c.note?.startsWith('Car change — priced by the cars used')
    && !exs.some((e) => { const n = vehicles.find((v) => v.id === e.fromVehicleId)?.vehicleNumber; return !!n && c.note!.includes(n); }));
  return (
    <div className="space-y-1.5">
      <p className="font-semibold flex items-center gap-1.5"><CalendarClock size={13} /> Cars for this trip</p>
      <ol className="space-y-1">
        {steps.map((e) => {
          const i = exs.indexOf(e);
          const fromIso = i > 0 ? exs[i - 1].at : undefined;
          const a = local(fromIso), z = local(e.at);
          const withCustomer = b.status === 'Ongoing' && e === steps[0] && !!e.fromVehicleId;
          const choosing = !e.fromVehicleId || (changing === e.id && !withCustomer);
          return (
            <li key={e.id} className="flex flex-wrap items-center gap-1.5">
              <span>{fromIso ? fmt(fromIso) : 'Start'} → </span>
              {editing?.id === e.id ? (
                <span className="inline-flex items-center gap-1">
                  <input type="datetime-local" className="input !py-0.5 !w-auto text-xs" value={editing.at} onChange={(x) => setEditing({ id: e.id, at: x.target.value })} />
                  <button type="button" className="btn-primary !py-0.5 text-xs" onClick={() => {
                    const err = moveStartCarDate(b.id, e.id, new Date(editing.at).toISOString(), by);
                    if (err) setError(err); else { setEditing(null); setError(''); }
                  }}>Save</button>
                  <button type="button" className="text-navy-400 hover:text-navy-700" onClick={() => setEditing(null)}>Cancel</button>
                </span>
              ) : (
                <button type="button" title="Change this date" className="underline decoration-dotted hover:text-sky-700" onClick={() => setEditing({ id: e.id, at: toLocal(new Date(e.at)) })}>{fmt(e.at)}</button>
              )}
              <span>:</span>
              {e.fromVehicleId ? <b>{car(e.fromVehicleId)}</b> : <b className="text-red-600">car not chosen yet</b>}
              {withCustomer ? <span className="text-sky-700">(with the customer now)</span> : e.fromVehicleId && changeBtn(e.id)}
              {choosing && picker(e.id, a, z, e.fromVehicleId, [b.vehicleId, exs[i - 1]?.fromVehicleId, exs[i + 1]?.fromVehicleId], (id) => assignStartCar(b.id, e.id, id, by))}
            </li>
          );
        })}
        <li className="flex flex-wrap items-center gap-1.5">
          <span>From {fmt(lastAt)}:</span> <b>{booked}</b> <span>(the booked car)</span>
          {changeBtn('booked')}
          {bookedOff && isOutOfUse(bookedOff.status) && <span className="text-red-600 font-semibold">{outOfUseText(bookedOff.status)} — choose another car</span>}
          {changing === 'booked' && picker('booked', local(lastAt), { date: b.endDate, time: b.endTime }, b.vehicleId, [steps[steps.length - 1].fromVehicleId],
            (id) => changeBookedCar(b.id, id, by))}
        </li>
      </ol>
      {oldPrice && <p className="text-amber-700 flex gap-1.5"><AlertCircle size={13} className="mt-0.5 flex-shrink-0" />The bill still has a price difference worked out for the car before — check it under Charges.</p>}
      {error && <p className="text-red-600 flex gap-1.5"><AlertCircle size={13} className="mt-0.5 flex-shrink-0" />{error}</p>}
      {mayPlan && <button type="button" className="inline-flex items-center gap-1 font-semibold text-sky-700 underline hover:text-sky-900" onClick={() => setPlanning(true)}><ArrowLeftRight size={12} /> Plan together with other bookings</button>}
      {planning && <PlanCarsModal booking={b} onClose={() => setPlanning(false)} />}
      {first && <SwapVehicleModal booking={first} onClose={() => setFirst(null)} />}
    </div>
  );
}

/** The rental started with a stand-in car; now the customer changes to the next car (another stand-in, or the booked car) */
export default function StartCarChangeModal({ booking: b, onClose }: { booking: Booking; onClose: () => void }) {
  const { vehicles, completeStartCar } = useStore();
  const by = useAuthStore((s) => s.currentUser?.name) ?? 'Staff';
  const plan = pendingStartCar(b);
  const temp = vehicles.find((v) => v.id === plan?.fromVehicleId);
  const exs = b.exchanges ?? [];
  const after = plan ? exs[exs.indexOf(plan) + 1] : undefined;
  const nextId = after?.planned ? after.fromVehicleId : b.vehicleId;
  const booked = vehicles.find((v) => v.id === nextId);
  const planned = plan ? new Date(plan.at) : new Date();
  const [at, setAt] = useState(toLocal(new Date() < planned ? new Date() : planned));
  const [location, setLocation] = useState('');
  const [retKm, setRetKm] = useState('');
  const [retFuel, setRetFuel] = useState('');
  const [damage, setDamage] = useState('');
  const [delKm, setDelKm] = useState(booked?.mileage ? String(booked.mileage) : '');
  const [delFuel, setDelFuel] = useState('Full');
  const [error, setError] = useState('');
  if (!plan || !temp) return null;
  if (!booked) return (
    <Modal open onClose={onClose} title="Change the car" width="max-w-lg">
      <div className="space-y-3 text-sm">
        <p className="text-navy-600">Choose the car the customer gets after {temp.vehicleNumber} first:</p>
        <div className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900"><StartCarPlan booking={b} /></div>
        <div className="flex justify-end"><button type="button" onClick={onClose} className="btn-secondary">Close</button></div>
      </div>
    </Modal>
  );
  const pickupKm = b.checklists?.pickup?.odometer;
  const label = (v: typeof temp) => `${v.brand} ${v.model} (${v.vehicleNumber})`;

  const save = () => {
    const r = Number(retKm), d = Number(delKm);
    if (retKm.trim() === '' || !(r >= 0)) return setError(`Enter ${temp.vehicleNumber}'s km now.`);
    if (pickupKm !== undefined && r < pickupKm) return setError(`${temp.vehicleNumber} was handed over at ${pickupKm.toLocaleString()} km — the reading can't be lower.`);
    if (!retFuel) return setError(`Choose ${temp.vehicleNumber}'s fuel level.`);
    if (delKm.trim() === '' || !(d >= 0)) return setError(`Enter ${booked.vehicleNumber}'s km.`);
    const err = completeStartCar(b.id, {
      at: new Date(at).toISOString(), by, location: location.trim() || undefined,
      returned: { odometer: r, fuel: retFuel, ...(damage.trim() ? { damage: damage.trim() } : {}) },
      delivered: { odometer: d, fuel: delFuel },
    });
    if (err) return setError(err);
    onClose();
  };

  return (
    <Modal open onClose={onClose} title={`Change to ${booked.vehicleNumber}`} width="max-w-lg">
      <div className="space-y-4">
        <p className="rounded-xl bg-sky-50 border border-sky-200 px-3 py-2 text-sm text-sky-900 flex flex-wrap items-center gap-1.5">
          <CalendarClock size={14} /> <b>{label(temp)}</b> <ArrowRight size={13} /> <b>{label(booked)}</b>
          <span className="text-xs text-sky-700 w-full">Planned for {planned.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })}. If the real date is different, the owners' split follows it.</span>
        </p>
        <div className="grid grid-cols-2 gap-3">
          <label className="block"><span className="label">When</span>
            <input type="datetime-local" className="input" value={at} onChange={(e) => setAt(e.target.value)} /></label>
          <label className="block"><span className="label">Where (optional)</span>
            <input className="input" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Colombo office" /></label>
        </div>
        <div className="rounded-xl border border-navy-100 p-3 space-y-2">
          <p className="text-sm font-semibold text-navy-800">{temp.vehicleNumber} comes back</p>
          <input className="input" type="number" min="0" value={retKm} onChange={(e) => { setRetKm(e.target.value); setError(''); }}
                 placeholder={pickupKm !== undefined ? `Km now (was ${pickupKm.toLocaleString()} at pickup)` : 'Km now'} />
          <Fuel value={retFuel} onChange={setRetFuel} />
          <input className="input" value={damage} onChange={(e) => setDamage(e.target.value)} placeholder="Any damage (optional)" />
        </div>
        <div className="rounded-xl border border-navy-100 p-3 space-y-2">
          <p className="text-sm font-semibold text-navy-800">{booked.vehicleNumber} is given to the customer</p>
          <input className="input" type="number" min="0" value={delKm} onChange={(e) => { setDelKm(e.target.value); setError(''); }} placeholder="Km" />
          <Fuel value={delFuel} onChange={setDelFuel} />
        </div>
        {error && <p className="text-sm text-red-600 flex gap-2"><AlertCircle size={15} className="mt-0.5 flex-shrink-0" />{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
          <button type="button" onClick={save} className="btn-primary">Save the change</button>
        </div>
      </div>
    </Modal>
  );
}
