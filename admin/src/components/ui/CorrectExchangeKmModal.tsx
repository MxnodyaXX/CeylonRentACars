import { useState } from 'react';
import { AlertCircle, ArrowRight, Gauge } from 'lucide-react';
import Modal from './Modal';
import { useStore } from '../../store/useStore';
import { useAuthStore } from '../../store/useAuthStore';
import { FUEL_LEVELS } from '../../lib/bookingRecord';
import type { Booking } from '../../types';

/* Correct the km and fuel of a car change that is already done — readings typed in late, or wrong.
   The first car's pickup reading can be fixed here too (after a change, Edit booking's pickup reading
   is the current car's). The trip km, the Handovers page and each car's mileage follow. */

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

const str = (n?: number) => (n ? String(n) : '');
const num = (v: string) => (v.trim() === '' ? undefined : Number(v));
const km = (n: number) => `${n.toLocaleString('en-LK')} km`;

export default function CorrectExchangeKmModal({ booking: b, exchangeId, onClose }: { booking: Booking; exchangeId: string; onClose: () => void }) {
  const { vehicles, correctExchangeKm } = useStore();
  const by = useAuthStore((s) => s.currentUser?.name ?? 'Staff');
  const exs = b.exchanges ?? [];
  const i = exs.findIndex((e) => e.id === exchangeId);
  const ex = exs[i];
  const [startKm, setStartKm] = useState(str(ex?.pickup?.odometer));
  const [retKm, setRetKm] = useState(str(ex?.returned.odometer));
  const [retFuel, setRetFuel] = useState(ex?.returned.fuel ?? '');
  const [delKm, setDelKm] = useState(str(ex?.delivered.odometer));
  const [delFuel, setDelFuel] = useState(ex?.delivered.fuel ?? '');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  if (!ex) return null;

  const car = (id: string) => { const v = vehicles.find((x) => x.id === id); return v ? `${v.brand} ${v.model} (${v.vehicleNumber})` : 'Car'; };
  const no = (id: string) => vehicles.find((x) => x.id === id)?.vehicleNumber ?? 'the car';
  const first = i === 0;
  const start = first ? num(startKm) : ex.pickup?.odometer;
  const ret = num(retKm), del = num(delKm);
  // where the next car's km end: its own change, or the return of the booking
  const nextEx = exs[i + 1];
  const nextEnd = nextEx && !nextEx.planned ? nextEx.returned.odometer || undefined
    : !nextEx && (b.checklists?.return?.meter ?? 'odo') === 'odo' ? b.checklists?.return?.odometer : undefined;
  const fromKm = start !== undefined && ret !== undefined && ret >= start ? ret - start : undefined;
  const toKm = del !== undefined && nextEnd !== undefined && nextEnd >= del ? nextEnd - del : undefined;
  const when = new Date(ex.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });

  const save = () => {
    if (first && startKm.trim() === '') return setError(`Enter ${no(ex.fromVehicleId)}'s km when it was given to the customer.`);
    if (ret === undefined || !(ret >= 0)) return setError(`Enter ${no(ex.fromVehicleId)}'s km when it came back.`);
    if (del === undefined || !(del >= 0)) return setError(`Enter ${no(ex.toVehicleId)}'s km when it was given.`);
    if (!retFuel || !delFuel) return setError('Choose both fuel levels.');
    if (!reason.trim()) return setError('Say why the km are corrected.');
    const err = correctExchangeKm(b.id, ex.id, {
      by, reason: reason.trim(), ...(first ? { startKm: num(startKm) } : {}),
      returned: { odometer: ret, fuel: retFuel }, delivered: { odometer: del, fuel: delFuel },
    });
    if (err) return setError(err);
    onClose();
  };

  return (
    <Modal open onClose={onClose} title="Correct the km of the car change" width="max-w-lg">
      <div className="space-y-4">
        <p className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-sm text-amber-900 flex flex-wrap items-center gap-1.5">
          <Gauge size={14} /> <b>{car(ex.fromVehicleId)}</b> <ArrowRight size={13} /> <b>{car(ex.toVehicleId)}</b>
          <span className="text-xs text-amber-800 w-full">Changed on {when}. Type what each car's own dashboard showed.</span>
        </p>

        <div className="rounded-xl border border-navy-100 p-3 space-y-2">
          <p className="text-sm font-semibold text-navy-800">{no(ex.fromVehicleId)}</p>
          {first ? (
            <label className="block"><span className="label">Km when given to the customer (pickup)</span>
              <input className="input" type="number" min="0" value={startKm} onChange={(e) => { setStartKm(e.target.value); setError(''); }} placeholder="Km at pickup" /></label>
          ) : (
            <p className="text-xs text-navy-500">Given at {ex.pickup?.odometer ? km(ex.pickup.odometer) : '— (not recorded)'} — that is the km of the change before; correct it there.</p>
          )}
          <label className="block"><span className="label">Km when it came back</span>
            <input className="input" type="number" min="0" value={retKm} onChange={(e) => { setRetKm(e.target.value); setError(''); }} placeholder="Km back" /></label>
          <Fuel value={retFuel} onChange={setRetFuel} />
          {fromKm !== undefined && <p className="text-[11px] text-navy-500">{km(fromKm)} driven in {no(ex.fromVehicleId)}</p>}
          {start !== undefined && ret !== undefined && ret < start && <p className="text-[11px] text-red-600">Lower than when it was given ({km(start)}).</p>}
        </div>

        <div className="rounded-xl border border-navy-100 p-3 space-y-2">
          <p className="text-sm font-semibold text-navy-800">{no(ex.toVehicleId)}</p>
          <label className="block"><span className="label">Km when given to the customer</span>
            <input className="input" type="number" min="0" value={delKm} onChange={(e) => { setDelKm(e.target.value); setError(''); }} placeholder="Km given" /></label>
          <Fuel value={delFuel} onChange={setDelFuel} />
          {toKm !== undefined && <p className="text-[11px] text-navy-500">{km(toKm)} driven in {no(ex.toVehicleId)} (to {km(nextEnd!)} {nextEx ? 'at the next change' : 'at the return'})</p>}
          {del !== undefined && nextEnd !== undefined && del > nextEnd && (
            <p className="text-[11px] text-red-600">Higher than its reading {nextEx ? 'at the next change' : 'at the return'} ({km(nextEnd)}) — check both. {nextEx ? '' : 'The return reading is in Edit booking → Mileage.'}</p>
          )}
        </div>

        <label className="block"><span className="label">Why *</span>
          <input className="input" value={reason} onChange={(e) => { setReason(e.target.value); setError(''); }} placeholder="e.g. Not recorded at the change — taken from the driver's photo" /></label>

        {error && <p className="text-sm text-red-600 flex gap-2"><AlertCircle size={15} className="mt-0.5 flex-shrink-0" />{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
          <button type="button" onClick={save} className="btn-primary">Save the km</button>
        </div>
      </div>
    </Modal>
  );
}
