import { useState } from 'react';
import { useStore } from '../store/useStore';
import { useAuthStore } from '../store/useAuthStore';
import Header from '../components/layout/Header';
import StatusBadge from '../components/ui/StatusBadge';
import Modal from '../components/ui/Modal';
import Select from '../components/ui/Select';
import DateInput from '../components/ui/DateInput';
import { Plus, UserCheck, Phone, AlertTriangle, Wallet } from 'lucide-react';
import { TRIP_LABEL, driverTotals, type DriverJob } from '../lib/driverFees';
import { bookingNo } from '../lib/bookingRecord';
import LocationInput from '../components/ui/LocationInput';
import { Driver } from '../types';

const DRIVER_STATUSES: Driver['status'][] = ['Available', 'On Duty', 'Off'];
import { differenceInDays, parseISO } from 'date-fns';

const emptyForm = (): Omit<Driver, 'id' | 'joinedAt' | 'totalEarnings'> => ({
  name: '',
  phone: '',
  licenseNumber: '',
  licenseExpiry: '',
  status: 'Available',
  dailyRate: 1500,
  nic: '',
  address: '',
});

export default function Drivers() {
  const { drivers, bookings, vehicles, addDriver, updateDriver } = useStore();
  const { isAdmin, currentUser, can } = useAuthStore();

  const [modal, setModal]       = useState<'add' | 'edit' | null>(null);
  const [selected, setSelected] = useState<Driver | null>(null);
  const [form, setForm]         = useState(emptyForm());

  const readOnly = !(isAdmin() || (currentUser?.role === 'staff' && can('canViewDrivers')));
  // paying a driver is money out — admins and team members who take payments
  const canPayDriver = isAdmin() || (currentUser?.role === 'staff' && can('canTakePayments'));
  const setDriverPaid = useStore((s) => s.setDriverPaid);
  const by = currentUser?.name ?? 'Staff';
  const [jobsOf, setJobsOf] = useState<Driver | null>(null);
  const [payMethod, setPayMethod] = useState('Cash');
  const totalsOf = (id: string) => driverTotals(bookings, id);
  const owedAll = drivers.reduce((s, d) => s + totalsOf(d.id).owed, 0);
  const today = () => new Date().toLocaleDateString('en-CA');
  const payAll = (jobs: DriverJob[]) => jobs.filter((j) => !j.paid).forEach((j) => setDriverPaid(j.b.id, j.c.id, { on: today(), method: payMethod }, by));

  const set = (field: string, value: unknown) => setForm((f) => ({ ...f, [field]: value }));

  const handleSave = () => {
    if (modal === 'add') addDriver(form);
    else if (modal === 'edit' && selected) updateDriver(selected.id, form);
    setModal(null);
  };

  return (
    <div>
      <Header title="Drivers" subtitle="Manage driver assignments and availability" />

      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <p className="text-sm text-navy-600 flex items-center gap-1.5"><Wallet size={15} />
          {owedAll > 0 ? <>Owed to drivers for trips: <b className="text-amber-700">Rs {owedAll.toLocaleString()}</b></> : 'No driver pay owed'}</p>
        {!readOnly && (
          <button onClick={() => { setForm(emptyForm()); setModal('add'); }} className="btn-primary flex items-center gap-2">
            <Plus size={15} /> Add Driver
          </button>
        )}
      </div>

      {/* Summary bar */}
      <div className="grid grid-cols-3 gap-4 mb-6">
        {(['Available', 'On Duty', 'Off'] as const).map((s) => {
          const count = drivers.filter((d) => d.status === s).length;
          return (
            <div key={s} className="card flex items-center gap-3">
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${
                s === 'Available' ? 'bg-emerald-50 text-emerald-600' :
                s === 'On Duty'   ? 'bg-blue-50 text-blue-600' : 'bg-slate-100 text-slate-500'
              }`}>
                <UserCheck size={18} />
              </div>
              <div>
                <p className="text-xl font-bold text-navy-800">{count}</p>
                <p className="text-xs text-navy-400">{s}</p>
              </div>
            </div>
          );
        })}
      </div>

      {/* Driver cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {drivers.map((d) => {
          const currentBooking = bookings.find((b) => b.id === d.currentBookingId);
          const currentVehicle = currentBooking
            ? vehicles.find((v) => v.id === currentBooking.vehicleId)
            : null;
          const daysToExpiry  = d.licenseExpiry
            ? differenceInDays(parseISO(d.licenseExpiry), new Date())
            : 999;
          const licenseWarning = daysToExpiry < 60;

          return (
            <div key={d.id} id={`rec-${d.id}`} className="card hover:shadow-card-hover transition-shadow">
              <div className="flex items-start justify-between mb-3">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-xl bg-navy-700 flex items-center justify-center text-white font-bold text-sm flex-shrink-0">
                    {d.name.split(' ').map((n) => n[0]).join('').slice(0, 2)}
                  </div>
                  <div>
                    <p className="text-sm font-bold text-navy-800">{d.name}</p>
                    <p className="text-xs text-navy-400 flex items-center gap-1">
                      <Phone size={10} /> {d.phone}
                    </p>
                  </div>
                </div>
                <StatusBadge status={d.status} />
              </div>

              <div className="grid grid-cols-2 gap-y-2 text-xs mb-3">
                <div>
                  <p className="text-navy-400">License #</p>
                  <p className="font-medium text-navy-700">{d.licenseNumber}</p>
                </div>
                <div>
                  <p className="text-navy-400">Expiry</p>
                  <p className={`font-medium ${licenseWarning ? 'text-red-600' : 'text-navy-700'}`}>
                    {d.licenseExpiry || '—'}
                    {licenseWarning && <span className="ml-1">⚠</span>}
                  </p>
                </div>
                <div>
                  <p className="text-navy-400">Daily Rate</p>
                  <p className="font-medium text-navy-700">Rs {d.dailyRate.toLocaleString()}</p>
                </div>
                <div>
                  <p className="text-navy-400">Total Earned</p>
                  <p className="font-medium text-navy-700">Rs {(d.totalEarnings + totalsOf(d.id).paid + totalsOf(d.id).owed).toLocaleString()}</p>
                </div>
              </div>

              {currentBooking && currentVehicle && (
                <div className="bg-blue-50 rounded-xl px-3 py-2 mb-3">
                  <p className="text-xs text-blue-500">Currently driving</p>
                  <p className="text-xs font-semibold text-blue-700">
                    {currentVehicle.brand} {currentVehicle.model} · {currentVehicle.vehicleNumber}
                  </p>
                  <p className="text-xs text-blue-400">for {currentBooking.customerName}</p>
                </div>
              )}

              {(() => { const t = totalsOf(d.id); return t.jobs.length > 0 && (
                <button type="button" onClick={() => setJobsOf(d)}
                        className={`w-full text-left rounded-xl px-3 py-2 mb-3 text-xs flex items-center justify-between gap-2 ${t.owed > 0 ? 'bg-amber-50 text-amber-900 hover:bg-amber-100' : 'bg-navy-50 text-navy-600 hover:bg-navy-100'}`}>
                  <span>{t.jobs.length} trip{t.jobs.length === 1 ? '' : 's'} to / from customers</span>
                  <b>{t.owed > 0 ? `Owed Rs ${t.owed.toLocaleString()}` : 'All paid'}</b>
                </button>
              ); })()}

              {licenseWarning && (
                <div className="flex items-center gap-2 bg-red-50 rounded-xl px-3 py-2 mb-3 text-xs text-red-600">
                  <AlertTriangle size={13} />
                  License expires in {daysToExpiry} days
                </div>
              )}

              {/* Admin: interactive controls; Owner: read-only status badge */}
              {!readOnly ? (
                <div className="flex gap-2">
                  <Select
                    className="flex-1"
                    value={d.status}
                    onChange={(v) => updateDriver(d.id, { status: v as Driver['status'] })}
                    options={DRIVER_STATUSES.map((s) => ({ value: s, label: s }))}
                  />
                  <button
                    onClick={() => { setSelected(d); setForm({ ...d }); setModal('edit'); }}
                    className="btn-secondary text-xs py-1.5 px-3"
                  >
                    Edit
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between border-t border-navy-50 pt-3 mt-1">
                  <span className="text-xs text-navy-400">Status</span>
                  <StatusBadge status={d.status} />
                </div>
              )}
            </div>
          );
        })}
        {drivers.length === 0 && (
          <div className="col-span-3 text-center py-16 text-navy-400 text-sm">No drivers added yet.</div>
        )}
      </div>

      {/* a driver's trips: what each paid them, and paying what's owed */}
      {jobsOf && (() => {
        const t = totalsOf(jobsOf.id);
        return (
          <Modal open onClose={() => setJobsOf(null)} title={`${jobsOf.name}: trips to and from customers`}>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-sm">
              <span className="text-navy-600">Owed <b className="text-amber-700">Rs {t.owed.toLocaleString()}</b> · paid Rs {t.paid.toLocaleString()}</span>
              {canPayDriver && t.owed > 0 && (
                <span className="flex items-center gap-2">
                  <select className="input !py-1 !w-auto text-sm" value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
                    {['Cash', 'Bank transfer', 'Card', 'Online'].map((m) => <option key={m}>{m}</option>)}
                  </select>
                  <button type="button" className="btn-primary !py-1.5 text-sm" onClick={() => payAll(t.jobs)}>Pay all Rs {t.owed.toLocaleString()}</button>
                </span>
              )}
            </div>
            <ul className="divide-y divide-navy-50">
              {t.jobs.map((j) => (
                <li key={j.c.id} className="py-2 flex items-start justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <p className="text-navy-800"><b>{j.b.customerName}</b> <span className="text-navy-400">· {bookingNo(j.b)} · {j.c.date}</span></p>
                    <p className="text-xs text-navy-500">{j.c.driverTrip ? TRIP_LABEL[j.c.driverTrip] : 'Driver'}{j.c.note?.includes('(') ? ` ${j.c.note.slice(j.c.note.indexOf('('), j.c.note.indexOf(')') + 1)}` : ''} · customer charged Rs {j.c.amount.toLocaleString()}</p>
                    {j.paid && <p className="text-xs text-emerald-700">Paid {j.c.driverPaidOn} · {j.c.driverPaidMethod}{j.c.driverPaidBy ? ` · by ${j.c.driverPaidBy}` : ''}</p>}
                  </div>
                  <div className="text-right flex-shrink-0">
                    <p className={`font-semibold tabular-nums ${j.paid ? 'text-navy-700' : 'text-amber-700'}`}>Rs {j.pay.toLocaleString()}</p>
                    {canPayDriver && (j.paid
                      ? <button type="button" className="text-[11px] text-navy-400 hover:text-red-600" onClick={() => setDriverPaid(j.b.id, j.c.id, null, by)}>Mark not paid</button>
                      : <button type="button" className="text-[11px] font-semibold text-navy-600 hover:text-navy-900 underline" onClick={() => setDriverPaid(j.b.id, j.c.id, { on: today(), method: payMethod }, by)}>Mark paid ({payMethod.toLowerCase()})</button>)}
                  </div>
                </li>
              ))}
            </ul>
            <p className="text-[11px] text-navy-400 mt-3">Trips come from the start and complete rental forms ("A driver took the car to the customer"). A paid trip shows as money out in Company accounts.</p>
          </Modal>
        );
      })()}

      {/* Add / Edit Modal — admin only */}
      {!readOnly && (
        <Modal open={modal !== null} onClose={() => setModal(null)} title={modal === 'add' ? 'Add Driver' : 'Edit Driver'}>
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2">
              <p className="label">Full Name *</p>
              <input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} />
            </div>
            <div>
              <p className="label">Phone</p>
              <input className="input" value={form.phone} onChange={(e) => set('phone', e.target.value)} />
            </div>
            <div>
              <p className="label">NIC</p>
              <input className="input" value={form.nic ?? ''} onChange={(e) => set('nic', e.target.value)} />
            </div>
            <div>
              <p className="label">License Number *</p>
              <input className="input" value={form.licenseNumber} onChange={(e) => set('licenseNumber', e.target.value)} />
            </div>
            <div>
              <p className="label">License Expiry</p>
              <DateInput value={form.licenseExpiry} onChange={(v) => set('licenseExpiry', v)} />
            </div>
            <div>
              <p className="label">Daily Rate (Rs)</p>
              <input className="input" type="number" value={form.dailyRate} onChange={(e) => set('dailyRate', +e.target.value)} />
            </div>
            <div>
              <p className="label">Status</p>
              <Select value={form.status} onChange={(v) => set('status', v)}
                options={DRIVER_STATUSES.map((s) => ({ value: s, label: s }))} />
            </div>
            <div className="col-span-2">
              <p className="label">Address</p>
              <LocationInput value={form.address ?? ''} onChange={(v) => set('address', v)} placeholder="Driver's address…" />
            </div>
          </div>
          <div className="flex justify-end gap-3 mt-6">
            <button onClick={() => setModal(null)} className="btn-secondary">Cancel</button>
            <button onClick={handleSave} className="btn-primary">{modal === 'add' ? 'Add Driver' : 'Save'}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
