import { useState } from 'react';
import { AlertCircle, ArrowRight, CalendarClock } from 'lucide-react';
import Modal from './Modal';
import { useStore } from '../../store/useStore';
import { useAuthStore } from '../../store/useAuthStore';
import { FUEL_LEVELS } from '../../lib/bookingRecord';
import { pendingStartCar, plannedSteps } from '../../lib/exchange';
import Select from './Select';
import { isOutOfUse } from '../../lib/vehicleStatus';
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

/** The planned cars of a booking that starts with stand-ins — a part left "to decide later" gets a car picker */
export function StartCarPlan({ booking: b }: { booking: Booking }) {
  const { vehicles, isVehicleAvailable, assignStartCar, moveStartCarDate } = useStore();
  const [editing, setEditing] = useState<{ id: string; at: string } | null>(null);
  const by = useAuthStore((s) => s.currentUser?.name) ?? 'Staff';
  const [pick, setPick] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const exs = b.exchanges ?? [];
  const steps = plannedSteps(b);
  if (!steps.length) return null;
  const car = (id: string) => { const v = vehicles.find((x) => x.id === id); return v ? `${v.brand} ${v.model} (${v.vehicleNumber})` : ''; };
  const booked = car(b.vehicleId);
  const local = (iso?: string) => { const d = iso ? new Date(iso) : null; return d ? { date: d.toLocaleDateString('en-CA'), time: d.toTimeString().slice(0, 5) } : { date: b.startDate, time: b.startTime }; };
  return (
    <div className="space-y-1.5">
      <p className="font-semibold flex items-center gap-1.5"><CalendarClock size={13} /> Cars for this trip</p>
      <ol className="space-y-1">
        {steps.map((e) => {
          const i = exs.indexOf(e);
          const fromIso = i > 0 ? exs[i - 1].at : undefined;
          const a = local(fromIso), z = local(e.at);
          const free = e.fromVehicleId ? [] : vehicles.filter((v) => v.id !== b.vehicleId && !isOutOfUse(v.status) && isVehicleAvailable(v.id, a.date, z.date, b.id, a.time, z.time));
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
              {e.fromVehicleId ? <b>{car(e.fromVehicleId)}</b> : (
                <>
                  <b className="text-red-600">car not chosen yet</b>
                  <span className="w-full flex gap-1.5 items-center">
                    <span className="flex-1 min-w-0">
                      <Select searchable value={pick[e.id] ?? ''} onChange={(id) => { setPick({ ...pick, [e.id]: id }); setError(''); }}
                              placeholder={free.length ? `Choose from ${free.length} free car${free.length === 1 ? '' : 's'}…` : 'No car is free then'}
                              options={free.map((v) => ({ value: v.id, label: `${v.brand} ${v.model}`, sub: `${v.vehicleNumber} · Rs ${v.dailyRent.toLocaleString()}/day` }))} />
                    </span>
                    <button type="button" className="btn-primary !py-1 text-xs" disabled={!pick[e.id]} onClick={() => {
                      const err = assignStartCar(b.id, e.id, pick[e.id], by);
                      if (err) setError(err);
                    }}>Use it</button>
                  </span>
                </>
              )}
            </li>
          );
        })}
        <li>From {fmt(steps[steps.length - 1].at)}: <b>{booked}</b> (the booked car)</li>
      </ol>
      {error && <p className="text-red-600 flex gap-1.5"><AlertCircle size={13} className="mt-0.5 flex-shrink-0" />{error}</p>}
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
