import { useState } from 'react';
import { AlertCircle, ArrowRight, Camera, UserCheck, CheckCircle, ChevronDown, Clock, Info, Loader2, PlayCircle, Plus, Receipt, Repeat, ShieldAlert, Trash2, X } from 'lucide-react';
import Modal from './Modal';
import SignaturePad from './SignaturePad';
import { shareSummary } from '../../lib/ownerTerms';
import { useStore } from '../../store/useStore';
import { useAuthStore } from '../../store/useAuthStore';
import { toast } from '../../store/useToast';
import { CHECK_ITEMS, FUEL_LEVELS, depositDue, depositHeld, monthlyRentUsed, priceBreakdown, rentBasis, rs, uploadBookingFile } from '../../lib/bookingRecord';
import { tripKmFor, useBreakdownStore } from '../../store/useBreakdownStore';
import { SwapReadingsFix } from '../breakdowns/SwapPanel';
import UsagePhases from '../breakdowns/UsagePhases';
import { rentalDays } from '../../lib/availability';
import { companyShareOf, shareBaseOf, shareWorking } from '../../lib/companyShare';
import { fullDayRate, partDayText, rentFor } from '../../lib/partDay';
import { PartDayToggle } from './RentalPriceField';
import { breakdownHooks } from '../../store/useStore';
import { printInvoice } from '../../lib/printInvoice';
import type { Booking, ChargeKind, HandoverChecklist, KmMeter, RecoveryReason } from '../../types';
import KmReading from './KmReading';
import { METER_LABEL, kmWithMeter, meterOf } from '../../lib/tripKm';
import type { BdSwap } from '../../lib/breakdowns';
import type { ReactNode } from 'react';
import { askConfirm } from '../../lib/dialog';
import { carNow, pendingStartCar } from '../../lib/exchange';
import { TRIP_LABEL, driverJobs, driverPayOf, isDriverCharge } from '../../lib/driverFees';
import { Link } from 'react-router-dom';
import { isPerKm } from '../../lib/perKm';

type CoOpt = 'booked' | 'percent' | 'amount' | 'perday' | 'none';

/** the booking's own commission method, in words */
function methodText(b: Booking) {
  const v = b.companyShareValue ?? 0;
  switch (b.companyShareType) {
    case 'percent': return `${v}% of the bill`;
    case 'percent_min': return `${v}%, at least ${rs(b.companyShareMin ?? 0)} a day`;
    case 'per_day': return `${rs(v)} a day`;
    case 'fixed': return v ? `${rs(v)} for the trip` : 'no commission';
    default: return 'none';
  }
}

/** one way of taking the commission — a card to pick, with what the company would get */
function CoCard({ n, active, onPick, title, sub, amount, children }: { n: number; active: boolean; onPick: () => void; title: string; sub: string; amount: number | null; children?: ReactNode }) {
  return (
    <div role="radio" aria-checked={active} tabIndex={0} onClick={onPick} onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onPick(); } }}
         className={`cursor-pointer rounded-xl border p-3 text-sm transition ${active ? 'border-navy-800 ring-2 ring-navy-800/15 bg-white' : 'border-navy-100 bg-white/60 hover:border-navy-300'}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0">
          <span className={`mt-0.5 w-5 h-5 flex-shrink-0 rounded-full text-[11px] font-bold flex items-center justify-center ${active ? 'bg-navy-800 text-white' : 'bg-navy-100 text-navy-500'}`}>{n}</span>
          <div className="min-w-0"><p className="font-semibold text-navy-800 leading-tight">{title}</p><p className="text-[11px] text-navy-400 leading-snug">{sub}</p></div>
        </div>
        <div className="text-right flex-shrink-0"><p className="text-[10px] text-navy-400">Company</p><p className={`font-bold tabular-nums ${active ? 'text-navy-900' : 'text-navy-500'}`}>{amount === null ? '—' : rs(amount)}</p></div>
      </div>
      {children && <div className="mt-2 pl-7" onClick={(e) => { e.stopPropagation(); onPick(); }}>{children}</div>}
    </div>
  );
}

const EXTRA_KINDS: ChargeKind[] = ['Fuel', 'Late return', 'Damage', 'Cleaning', 'Traffic fine', 'Toll', 'Parking', 'Other'];
/** Money off the bill — what the customer paid for the car (tyres, parts…) is usually the owner's cost */
const DEDUCTION_KINDS = ['Tyres', 'Battery', 'Repair / parts', 'Service', 'Other'] as const;
type DeductionKind = typeof DEDUCTION_KINDS[number];
const METHODS = ['Cash', 'Bank transfer', 'Card', 'Online'];
const today = () => new Date().toLocaleDateString('en-CA');

const pad = (n: number) => String(n).padStart(2, '0');
const localNow = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

/**
 * Pickup / return handover: odometer, fuel, checklist, damage photos and the customer's
 * signature. Saving starts (pickup) or completes (return) the rental.
 */
export default function HandoverModal({ booking: b, kind, onClose, onDone }: { booking: Booking; kind: 'pickup' | 'return' | 'recover' | 'bill'; onClose: () => void; onDone?: () => void }) {
  // 'recover': the company takes the vehicle back (non-payment, fraud…) — a return with its reason, closed as "Recovered"
  const recover = kind === 'recover';
  // 'bill': the team already recorded the return (lib/billing.ts) — Finance completes the bill, the readings come filled in
  const billMode = kind === 'bill';
  const ret0 = billMode ? b.checklists?.return : undefined;
  const step = recover || billMode ? 'return' as const : kind;
  // money taken at the pickup: the total handed over, and the part of it that is the security deposit
  const [pkRecv, setPkRecv] = useState('');
  const [pkMethod, setPkMethod] = useState('Cash');
  const [pkReceipt, setPkReceipt] = useState('');
  const [pkDepOn, setPkDepOn] = useState(false);
  const [pkDep, setPkDep] = useState('');
  const pkTotal = Math.max(0, Math.round(Number(pkRecv) || 0));
  // the agreed security deposit not received yet is collected here too (bill balance + deposit due = to collect)
  const depDueNow = kind === 'pickup' ? depositDue(b) : 0;
  const [pkDepAuto, setPkDepAuto] = useState(true);   // deposit due: the money pays the rent first, the rest is the deposit

  // no money at the pickup while the bill isn't paid: why (asked, kept on the handover and in the history)
  const [noPayWhy, setNoPayWhy] = useState('');
  const [noPayOther, setNoPayOther] = useState('');
  // a company driver took the car to the customer (pickup) or brought it back (return) — charged on the bill, paid to the driver
  const drivers = useStore((s) => s.drivers);
  const allBookings = useStore((s) => s.bookings);
  const [drvOn, setDrvOn] = useState(false);
  const [drvId, setDrvId] = useState('');
  const [drvCharge, setDrvCharge] = useState('');
  const [drvPayIn, setDrvPayIn] = useState('');      // '' = the driver gets what the customer is charged
  const [drvPaidNow, setDrvPaidNow] = useState(false);
  const [drvMethod, setDrvMethod] = useState('Cash');
  const drvTrip = kind === 'pickup' ? 'delivery' as const : 'collection' as const;
  const driver = drivers.find((d) => d.id === drvId);
  const drvFee = drvOn ? Math.max(0, Math.round(Number(drvCharge) || 0)) : 0;
  const drvPay = !drvOn ? 0 : drvPayIn.trim() === '' ? drvFee : Math.max(0, Math.round(Number(drvPayIn) || 0));
  // driver fees already on this booking (e.g. the delivery, when the car is now being collected)
  const drvBefore = (b.charges ?? []).filter((c) => c.status === 'Charged' && isDriverCharge(c));
  const pickDriver = (id: string) => {
    setDrvId(id);
    // the amount this driver was last charged at, as a start
    const last = driverJobs(allBookings, id)[0]?.c;
    if (last && drvCharge.trim() === '') { setDrvCharge(String(last.amount)); if (driverPayOf(last) !== last.amount) setDrvPayIn(String(driverPayOf(last))); }
  };
  const { vehicles, commissions, recordHandover, addCharge, recordPayment, settleDeposit, updateVehicle, editBooking, updateCommission, addSwapPayout } = useStore();
  const by = useAuthStore((s) => s.currentUser?.name) ?? 'Staff';
  const isAdmin = useAuthStore((s) => s.isAdmin());
  // A team member without "Payments & deposits" (Fleet) records the return itself — km, fuel, condition —
  // and Finance completes the bill from the booking's Payments tab. Admins and owners: unchanged.
  const canPay = useAuthStore((s) => s.currentUser?.role !== 'staff' || s.can('canTakePayments'));
  const vehicle = vehicles.find((v) => v.id === b.vehicleId);
  // a booking that starts with another car: that car is the one handed over (the booked car comes later)
  const startPlan = kind === 'pickup' ? pendingStartCar(b) : undefined;
  const handCar = startPlan ? vehicles.find((v) => v.id === carNow(b)) : vehicle;
  const pickup = b.checklists?.pickup;
  const isoToLocal = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const [at, setAt] = useState(ret0?.at ? isoToLocal(ret0.at) : localNow());
  const [location, setLocation] = useState((kind === 'pickup' ? b.pickupLocation : b.dropLocation) ?? '');
  const [odometer, setOdometer] = useState<number | ''>(ret0?.odometer ?? (step === 'return' ? '' : handCar?.mileage ?? ''));
  // the meter it was read from: the odometer, or a trip meter (Trip A/B) — a return reading defaults to the pickup's
  const [odoMeter, setOdoMeter] = useState<KmMeter>(ret0 ? meterOf(ret0.meter) : step === 'return' ? meterOf(pickup?.meter) : 'odo');
  const [fuel, setFuel] = useState<string>(ret0?.fuel && ret0.fuel !== '—' ? ret0.fuel : step === 'return' ? '' : 'Full');
  const [items, setItems] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(CHECK_ITEMS.map((i) => [i, ret0?.items?.[i] ?? (step === 'return' ? pickup?.items?.[i] ?? true : true)])));
  const [damage, setDamage] = useState(ret0?.damage ?? '');
  const [notes, setNotes] = useState(ret0?.notes ?? '');
  const [photos, setPhotos] = useState<string[]>([]);
  const [previews, setPreviews] = useState<string[]>([]);
  const [signature, setSignature] = useState<string>();
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  // Km for the return: driven (incl. any earlier car of a mid-trip exchange) vs included, with the extra-km cost
  // older bookings may have no pickup reading saved — then it can be typed in from the agreement
  const [pickupKmIn, setPickupKmIn] = useState('');
  const [pickupMeterIn, setPickupMeterIn] = useState<KmMeter>('odo');
  const startKm = pickup?.odometer ?? (Number(pickupKmIn) > 0 ? Number(pickupKmIn) : undefined);
  // every car of the trip: the booked car, breakdown replacements, earlier cars of an exchange (lib/tripKm.ts)
  const swaps = useBreakdownStore((s) => s.swaps);   // subscribed: a missing reading entered here re-renders the km
  const trip = step === 'return' ? tripKmFor(b, { startKm, startMeter: pickup ? pickup.meter : pickupMeterIn, returnKm: odometer === '' ? undefined : Number(odometer), returnMeter: odoMeter }) : undefined;
  const swapGaps = trip ? trip.missing.filter((m) => m.swapId) : [];
  const gapSwaps = swaps.filter((w) => swapGaps.some((m) => m.swapId === w.id));
  // breakdown replacements: the customer pays the booking price for those days too — only the owners' payouts move
  const bookingSwaps = step === 'return' ? swaps.filter((w) => w.bookingId === b.id) : [];
  const carNo = (id?: string) => vehicles.find((v) => v.id === id)?.vehicleNumber ?? 'Car';
  const shortDate = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : 'now');
  // "1 Oct 2026 · 22:00" from a booking date + time
  const when = (date: string, time?: string) =>
    `${new Date(`${date}T00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}${time ? ` · ${time}` : ''}`;
  // a fleet replacement's owner also earns its extra km: the km it was driven over its own allowance
  // for its days, at its own rate — a separate payout line (sw-km-…), added when the rental completes
  // staff can change the rate or the amount (kmSet); the editor's typed values are kmDraft
  const [kmSet, setKmSet] = useState<Record<string, { rate: number; amount: number }>>({});
  const [kmDraft, setKmDraft] = useState<{ id: string; rate: string; amount: string } | null>(null);
  const replKm = (w: BdSwap) => {
    const leg = trip?.legs.find((l) => l.swapId === w.id && l.role === 'replacement');
    const car = vehicles.find((v) => v.id === w.replacementVehicleId);
    if (!car || w.status !== 'closed' || leg?.km == null || leg.wrong) return undefined;
    const included = (car.includedKmPerDay ?? 100) * Math.max(1, w.days ?? 1);
    const extra = Math.max(0, leg.km - included);
    const o = kmSet[w.id];
    const rate = o?.rate ?? car.extraKmRate ?? 50;
    return { km: leg.km, from: leg.from, to: leg.to, included, extra, rate, amount: o ? o.amount : Math.round(extra * rate), edited: !!o };
  };
  const kmPayoutId = (w: BdSwap) => `sw-km-${w.id}`;
  const kmNote = (w: BdSwap, k: NonNullable<ReturnType<typeof replKm>>) =>
    `Breakdown replacement extra km: ${carNo(w.replacementVehicleId)} was driven ${k.km.toLocaleString()} km in ${w.days ?? 1} day${w.days === 1 ? '' : 's'} (${k.included.toLocaleString()} km included) — ${k.extra.toLocaleString()} km × Rs ${k.rate.toLocaleString()}${k.edited && k.amount !== Math.round(k.extra * k.rate) ? `, set to Rs ${k.amount.toLocaleString()} by ${by}` : ''}`;
  const addKmPayout = (w: BdSwap) => {
    const k = replKm(w);
    if (w.source !== 'fleet' || !k?.amount || useStore.getState().commissions.some((c) => c.id === kmPayoutId(w))) return;
    const e = addSwapPayout({ id: kmPayoutId(w), bookingId: b.id, vehicleId: w.replacementVehicleId!, amount: k.amount, note: kmNote(w, k) });
    if (e) toast.error('Extra km payout not added', e);
  };
  const saveKmEdit = (w: BdSwap) => {
    if (!kmDraft) return;
    const rate = Math.max(0, Number(kmDraft.rate) || 0), amount = Math.max(0, Math.round(Number(kmDraft.amount) || 0));
    setKmSet((s) => ({ ...s, [w.id]: { rate, amount } }));
    setKmDraft(null);
    // already in the owner's payouts (not paid yet) → that line and the owner's totals follow
    const st = useStore.getState();
    const line = st.commissions.find((c) => c.id === kmPayoutId(w));
    if (line && line.status !== 'Paid' && line.ownerPayout !== amount) {
      const k = replKm(w)!;
      updateCommission(line.id, { ownerPayout: amount, totalIncome: amount, note: kmNote(w, { ...k, rate, amount, edited: true }) });
      const owner = st.owners.find((o) => o.id === line.ownerId);
      if (owner) st.updateOwner(owner.id, { totalEarnings: owner.totalEarnings + amount - line.ownerPayout, pendingPayout: owner.pendingPayout + amount - line.ownerPayout });
    }
  };
  // the booked car's last part ends at this return (not when the trip ended in a replacement)
  const lastLeg = trip?.legs[trip.legs.length - 1];
  const finalLeg = lastLeg?.role === 'booked' && !trip!.endedInReplacement ? lastLeg : undefined;
  const carsUsed = trip ? [...new Set(trip.legs.filter((l) => l.km).map((l) => l.car))] : [];
  const driven = trip?.total;
  const [kmAck, setKmAck] = useState(false);
  // Returned early / late (daily rentals): the days actually used, from the scheduled start to the return time
  const daily = step === 'return' && !recover && (b.rentalType ?? 'Daily') === 'Daily' && b.totalDays > 0;
  const usedDays = daily ? rentalDays(b.startDate, at.slice(0, 10), b.startTime, at.slice(11, 16), b.waiveExtraDay) : b.totalDays;
  // the full-day rate (a part day on the booking is left out of it)
  const dayRate = fullDayRate(b);
  // a part day (e.g. picked up in the evening): one of the days charged a smaller amount — set on the booking, or here
  const partEditable = step === 'return' && !recover && canPay && (b.rentalType ?? 'Daily') === 'Daily' && b.totalDays > 0;
  const [partIn, setPartIn] = useState<number | undefined>((b.partDayAmount ?? 0) > 0 ? b.partDayAmount : undefined);
  const savedPart = b.partDayAmount ?? 0;
  const part = partEditable ? partIn ?? 0 : savedPart;
  // the booked days' rent with this part day (the booking's own rent when it isn't changed here)
  const partAdj = partEditable && part !== savedPart ? rentFor(b.totalDays, dayRate, part) - b.totalAmount : 0;
  const bookedRent = b.totalAmount + partAdj;
  const exchangedDays = (b.exchanges ?? []).reduce((s, e) => s + e.fromDays, 0);
  const early = daily && usedDays < b.totalDays && usedDays >= Math.max(1, exchangedDays);
  const late = daily && usedDays > b.totalDays;
  // returned on time: the days charged can still be set by hand — e.g. agreed with the customer as 20 days
  // when the booked dates and times give 19 (opened with "Charge a different number of days")
  const onTime = daily && !early && !late;
  const [onTimeEdit, setOnTimeEdit] = useState(false);
  /** the rent is being worked out here: an early / late return, or an on-time one opened by hand */
  const rentEdit = early || late || (onTime && onTimeEdit);
  // how the rent ends up: 'auto' = early: the days used / late: + the extra days · 'full' = the booked price ·
  // 'rate' = a custom daily rate × the days used · 'total' = a custom amount for the whole trip
  // 'days' = charge for a number of days you enter × the day rate
  const [rentOpt, setRentOpt] = useState<'auto' | 'full' | 'rate' | 'total' | 'days'>('auto');
  const [chargeDaysIn, setChargeDaysIn] = useState('');
  // with the free km for those days (days × included km a day), or without — every km driven is charged
  const [daysWithKm, setDaysWithKm] = useState(true);
  const chargeDays = Math.max(0, Math.round(Number(chargeDaysIn) || 0));
  // the days the customer is charged for (and gets km for): typed days, else the days used
  const billDays = rentOpt === 'days' && chargeDays > 0 ? chargeDays : usedDays;
  // the km allowance is for the days the customer is charged for: a recovery or an early / late return charged by the
  // days used gets that many days' km; keeping the full booking price keeps the booked days' km
  const kmDays = recover ? Math.max(1, rentalDays(b.startDate, at.slice(0, 10), b.startTime, at.slice(11, 16), b.waiveExtraDay))
    : rentEdit && rentOpt !== 'full' ? billDays : b.totalDays;
  const noFreeKm = !recover && rentEdit && rentOpt === 'days' && !daysWithKm;
  const includedKm = noFreeKm ? 0 : (vehicle?.includedKmPerDay ?? 100) * (kmDays || 1);
  const extraKm = driven !== undefined ? Math.max(0, driven - includedKm) : 0;
  // km given free on top of the included km (agreed with the customer) — only the rest is charged
  const [freeKmIn, setFreeKmIn] = useState('');
  const freeKm = Math.max(0, Math.round(Number(freeKmIn) || 0));
  const billKm = Math.max(0, extraKm - freeKm);
  // or one agreed amount for all the extra km (instead of km × rate)
  const [kmMode, setKmMode] = useState<'rate' | 'amount'>('rate');
  const [kmAmountIn, setKmAmountIn] = useState('');
  const kmAmount = Math.max(0, Math.round(Number(kmAmountIn) || 0));

  // ── Settlement at return: rent so far, extra km, other charges, deposit, payment collected ──
  const isReturn = step === 'return';
  const price = priceBreakdown(b, vehicle);
  // pickup money split: with a deposit due it pays the rent balance first and the rest goes to the deposit
  // (the team can set the deposit part themselves); without one, the deposit part is only what they tick
  const pkRentDue = Math.max(0, price.due + drvFee);
  const pkDeposit = depDueNow > 0 && pkDepAuto
    ? Math.min(depDueNow, Math.max(0, pkTotal - pkRentDue))
    : pkDepOn || depDueNow > 0 ? Math.max(0, Math.round(Number(pkDep) || 0)) : 0;
  const pkRent = Math.max(0, pkTotal - pkDeposit);
  const pkDepOnCredit = Math.max(0, depDueNow - pkDeposit);   // deposit not handed over → the customer's credit
  const kmAlreadyCharged = (b.charges ?? []).some((c) => c.status === 'Charged' && /extra km/i.test(c.note ?? ''));
  const [kmRate, setKmRate] = useState(String(vehicle?.extraKmRate ?? 50));
  const [saveRate, setSaveRate] = useState(false);
  const [chargeKm, setChargeKm] = useState(true);
  // an electric car charged per km: no free km, every km driven is the bill (lib/perKm)
  const byKm = isPerKm(vehicle);
  const [extras, setExtras] = useState<{ kind: ChargeKind; amount: string; note: string }[]>([]);
  const held = depositHeld(b);
  const [depKeep, setDepKeep] = useState('');
  const [depNote, setDepNote] = useState('');
  // a finished trip can't keep a deposit: at the return it always pays the bill, is kept (with a reason) or goes back
  const settleDep = held > 0;
  const keep = Math.min(held, Math.max(0, Number(depKeep) || 0));
  // a recovery usually collects nothing on the spot — what's unpaid stays owed on the booking
  const [collect, setCollect] = useState<string | null>(recover ? '0' : null);   // null = follow the balance
  const [method, setMethod] = useState('Cash');
  const [receiptNo, setReceiptNo] = useState('');
  const [invoice, setInvoice] = useState(canPay);
  const rate = Math.max(0, Number(kmRate) || 0);
  const kmCharge = isReturn && canPay && chargeKm && !kmAlreadyCharged ? (kmMode === 'amount' ? kmAmount : Math.round(billKm * rate)) : 0;
  const extrasTotal = extras.reduce((s, x) => s + Math.max(0, Number(x.amount) || 0), 0);
  // deductions: the customer paid for something the car needed (e.g. new tyres) — off the bill, and by default off the owner's payout
  const [deds, setDeds] = useState<{ kind: DeductionKind; amount: string; note: string; owner: boolean }[]>([]);
  const dedTotal = deds.reduce((s, x) => s + Math.max(0, Number(x.amount) || 0), 0);
  const carOwner = useStore((s) => s.owners.find((o) => o.id === vehicle?.ownerId));
  const [customRate, setCustomRate] = useState('');
  const [customTotal, setCustomTotal] = useState('');
  const chargeUsedOnly = rentOpt === 'auto';
  const chargeLate = rentOpt === 'auto';
  const usedValue = early ? (part > 0 || savedPart > 0 ? rentFor(usedDays, dayRate, part) : Math.round((b.totalAmount * usedDays) / b.totalDays)) : bookedRent;
  const earlyCut = early && chargeUsedOnly && canPay ? bookedRent - usedValue : 0;
  const lateCharge = late && chargeLate && canPay ? (usedDays - b.totalDays) * dayRate : 0;
  // a booking made at a fixed total (e.g. Rs 140,000 for the trip): charging a different number of days asks whether
  // the agreed total stays (only the days — and their free km — change) or the total changes too ('' = not chosen yet)
  // (any booking whose rent isn't simply days × a daily rate: saved as an agreed total, or an older booking with its price typed in —
  // the same rule that shows "Agreed price for N days" on the bill)
  const fixedTotal = b.priceMode === 'total' || rentBasis(b, vehicle).label.startsWith('Agreed price');
  const [daysTotal, setDaysTotal] = useState<'' | 'keep' | 'change'>('');
  const [daysTotalIn, setDaysTotalIn] = useState('');
  const daysByRate = chargeDays > 0 ? rentFor(chargeDays, dayRate, part) : 0;
  const daysRent = !fixedTotal ? daysByRate
    : daysTotal === 'keep' ? (chargeDays > 0 ? bookedRent : 0)
    : daysTotal === 'change' ? Math.round(Number(daysTotalIn) || daysByRate)
    : 0;
  const customRent = rentEdit && canPay
    ? rentOpt === 'rate' ? Math.round((Number(customRate) || 0) * usedDays) : rentOpt === 'total' ? Math.round(Number(customTotal) || 0)
      : rentOpt === 'days' ? daysRent : null
    : null;
  const customAdj = customRent !== null && customRent > 0 ? customRent - b.totalAmount : 0;
  // the part-day change counts unless a custom rent replaces the whole rent
  const partChange = customAdj !== 0 || (customRent ?? 0) > 0 ? 0 : partAdj;
  // Recovery: why, and the rent the customer owes for the time they had the car (any rental type)
  const [rcReason, setRcReason] = useState<RecoveryReason | ''>('');
  const [rcDetails, setRcDetails] = useState('');
  const [rcPolice, setRcPolice] = useState('');
  const [rcFlag, setRcFlag] = useState(true);
  const [rcRent, setRcRent] = useState<'used' | 'full' | 'custom'>('used');
  const [rcCustom, setRcCustom] = useState('');
  const rType = b.rentalType ?? 'Daily';
  const rcDays = kmDays;
  const perDay = b.totalDays ? b.totalAmount / b.totalDays : 0;
  // monthly: full calendar months + the started days of the month in progress at (monthly rent ÷ its days)
  const monthRate = b.unitRate ?? Math.round(perDay * 30);
  const mu = monthlyRentUsed({ date: b.startDate, time: b.startTime }, at, monthRate, b.waiveExtraDay);
  const usedRent = rType === 'Monthly' ? mu.rent
    : rType === 'Hourly' ? b.totalAmount : Math.round(rcDays * perDay);
  const usedLabel = rType === 'Monthly'
    ? [mu.months ? `${mu.months} full month${mu.months === 1 ? '' : 's'} × ${rs(monthRate)}` : '', mu.days ? `${mu.days} day${mu.days === 1 ? '' : 's'} × ${rs(monthRate)} ÷ ${mu.monthDays}` : ''].filter(Boolean).join(' + ')
    : rType === 'Hourly' ? 'the booked hours' : `${rcDays} day${rcDays === 1 ? '' : 's'} × ${rs(Math.round(perDay))}`;
  // "15 Oct, 07:00" and "7 days 5 h 20 min" for the recovery working
  const dt = (d: Date) => d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
  const span = (ms: number) => { const m = Math.max(0, Math.round(ms / 60_000)); const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mi = m % 60; return [d && `${d} day${d === 1 ? '' : 's'}`, h && `${h} h`, mi && `${mi} min`].filter(Boolean).join(' ') || '0 min'; };
  const recoverRent = rcRent === 'full' ? b.totalAmount : rcRent === 'custom' ? Math.max(0, Math.round(Number(rcCustom) || 0)) : usedRent;
  const rentChange = recover ? recoverRent - b.totalAmount : 0;
  // a discount given at the return (e.g. rounding Rs 46,040 down to Rs 46,000) — off the bill before the payment is taken
  const [discIn, setDiscIn] = useState('');
  const discNow = isReturn && canPay ? Math.max(0, Math.round(Number(discIn) || 0)) : 0;
  const newBill = price.bill + partChange - earlyCut + rentChange + customAdj + kmCharge + extrasTotal + lateCharge - dedTotal - discNow + (isReturn ? drvFee : 0);
  const dueNow = Math.max(0, newBill - price.paid);
  const refundDue = Math.max(0, price.paid - newBill);
  const [refundNow, setRefundNow] = useState(true);
  // the cash deposit can pay the bill: what's left after anything kept for damage, up to the balance
  const [depForBill, setDepForBill] = useState(true);
  const depFree = Math.max(0, held - (settleDep ? keep : 0));
  const depApplied = canPay && isReturn && depForBill && b.depositType === 'cash' ? Math.min(depFree, dueNow) : 0;
  const collectAmt = !canPay ? 0 : collect === null ? Math.max(0, dueNow - depApplied) : Math.max(0, Number(collect) || 0);
  const remaining = Math.max(0, newBill - price.paid - depApplied - collectAmt);
  // Recovered with money still owed: keep it as the customer's credit (followed up on the Credit page),
  // or write it off as bad debt — all of it, or part with the rest kept as credit
  const [owedAs, setOwedAs] = useState<'credit' | 'writeoff' | ''>('');
  const [writeOffIn, setWriteOffIn] = useState('');
  const [writeOffWhy, setWriteOffWhy] = useState('');
  const writeOff = owedAs === 'writeoff' ? Math.min(remaining, writeOffIn.trim() === '' ? remaining : Math.max(0, Math.round(Number(writeOffIn) || 0))) : 0;
  const creditLeft = owedAs ? remaining - writeOff : 0;
  // the company's commission on the FINAL bill: rent (as it ends up) + charges already on it + the ones added now − discount
  const finalRent = b.totalAmount + partChange - earlyCut + rentChange + customAdj;
  const shareBase = shareBaseOf(b) - b.totalAmount + finalRent + kmCharge + lateCharge + extrasTotal - discNow;
  const shareDays = early || (customRent ?? 0) > 0 ? billDays : b.totalDays;
  // the commission for this trip — 1 the company rate on the booking · 2 a custom % · 3 a custom amount ·
  // 4 Rs per day + Rs per extra km · (or none)
  const [coOpt, setCoOpt] = useState<CoOpt>('booked');
  const [coPct, setCoPct] = useState(String(b.companyShareValue && (b.companyShareType === 'percent' || b.companyShareType === 'percent_min') ? b.companyShareValue : 15));
  const [coAmt, setCoAmt] = useState('');
  const [coDay, setCoDay] = useState(String(b.companyShareType === 'per_day' ? b.companyShareValue ?? 1000 : b.companyShareMin || 1000));
  const [kmCo, setKmCo] = useState('');   // '' = the suggested Rs per km
  const dayRent = b.standardRate || vehicle?.dailyRent || (b.totalDays ? b.totalAmount / b.totalDays : 0);
  const coDayN = Math.max(0, Math.round(Number(coDay) || 0));
  // suggested per km: the same part of each km as of each day (Rs 1,000 of a Rs 7,000 day → Rs 10 of Rs 70/km)
  const kmCoDefault = dayRent ? Math.max(0, Math.round((rate || 0) * (coDayN / dayRent))) : 10;
  const kmCoRate = kmCo.trim() === '' ? kmCoDefault : Math.max(0, Number(kmCo) || 0);
  const kmFields = (opt: CoOpt): Pick<Booking, 'companyKmRate' | 'companyKmKm' | 'companyKmCharge'> | null =>
    opt === 'perday' && kmCharge > 0 ? { companyKmRate: kmCoRate, companyKmKm: kmMode === 'amount' ? extraKm : billKm, companyKmCharge: kmCharge } : null;
  // option 1 is the commission agreed with the car's owner (Vehicles → How the owner is paid), when one is set;
  // otherwise what's on the booking. It's saved only when it differs from the booking.
  const agreed = vehicle?.ownerShare ?? null;
  const agreedFields = agreed ? { companyShareType: agreed.type, companyShareValue: agreed.value, companyShareMin: agreed.type === 'percent_min' ? agreed.min : undefined } : null;
  const agreedDiffers = !!agreedFields && (agreedFields.companyShareType !== b.companyShareType || agreedFields.companyShareValue !== (b.companyShareValue ?? 0)
    || (agreedFields.companyShareMin ?? null) !== (b.companyShareType === 'percent_min' ? b.companyShareMin ?? null : null));
  const ownerName = useStore.getState().owners.find((o) => o.id === vehicle?.ownerId)?.name ?? 'the owner';
  const fieldsOf = (opt: CoOpt): Pick<Booking, 'companyShareType' | 'companyShareValue' | 'companyShareMin'> | null =>
    opt === 'booked' ? (agreedDiffers ? agreedFields : null)
    : opt === 'percent' ? { companyShareType: 'percent', companyShareValue: Math.max(0, Math.min(100, Number(coPct) || 0)), companyShareMin: undefined }
    : opt === 'amount' ? { companyShareType: 'fixed', companyShareValue: Math.max(0, Math.round(Number(coAmt) || 0)), companyShareMin: undefined }
    : opt === 'perday' ? { companyShareType: 'per_day', companyShareValue: coDayN, companyShareMin: undefined }
    : opt === 'none' ? { companyShareType: 'fixed', companyShareValue: 0, companyShareMin: undefined }
    : null;
  const shareFor = (opt: CoOpt) => ({ ...b, ...(fieldsOf(opt) ?? {}), ...(kmFields(opt) ?? (opt !== 'booked' ? { companyKmCharge: 0 } : {})), totalDays: shareDays });
  const cutFor = (opt: CoOpt) => { const x = shareFor(opt); return x.companyShareType ? companyShareOf(x, shareBase) : 0; };
  const coFields = fieldsOf(coOpt);
  const kmSplit = kmFields(coOpt);
  const shareB = shareFor(coOpt);
  const companyCut = cutFor(coOpt);
  const ownerDeds = deds.filter((x) => x.owner).reduce((s, x) => s + Math.max(0, Number(x.amount) || 0), 0);

  const addPhotos = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true);
    try {
      for (const f of Array.from(files)) {
        const path = await uploadBookingFile(b.id, f);
        setPhotos((p) => [...p, path]);
        setPreviews((p) => [...p, URL.createObjectURL(f)]);
      }
    } catch (e) {
      toast.error('Photo not uploaded', (e as Error).message);
    } finally { setUploading(false); }
  };

  const save = () => {
    setError('');
    // a recovery can be saved without the readings — staff can't always get them when the car is taken back
    if (!recover && (odometer === '' || Number(odometer) <= 0)) return setError('Enter the odometer reading.');
    if (!recover && !fuel) return setError('Choose the fuel level.');
    if (finalLeg?.wrong && finalLeg.from != null) return setError(`The odometer can't be lower than ${finalLeg.from.toLocaleString()} km (${finalLeg.part.split(' → ')[0].toLowerCase()}).`);
    if (isReturn && swapGaps.length && !kmAlreadyCharged && !kmAck) return setError('Odometer readings of a breakdown replacement are missing — enter them under Extra mileage, or tick that the bill goes out without those km.');
    if (drvOn && !drvId) return setError('Choose the driver who drove the car.');
    if (drvOn && drvFee <= 0 && drvPay <= 0) return setError('Enter the driver charge for the customer (or what the driver gets).');
    if (recover && !rcReason) return setError('Choose why the vehicle was recovered.');
    if (recover && rcRent === 'custom' && rcCustom.trim() === '') return setError('Enter the rent the customer owes.');
    if (recover && remaining > 0 && !owedAs) return setError(`${rs(remaining)} is still owed — choose to keep it as credit or write it off as bad debt.`);
    if (recover && writeOff > 0 && !writeOffWhy.trim()) return setError('Say why the amount is written off.');
    const noPayAsked = kind === 'pickup' && pkTotal === 0 && pkRentDue + depDueNow > 0;
    const noPayReason = noPayAsked ? (noPayWhy === 'Other' ? noPayOther.trim() : noPayWhy) : '';
    if (noPayAsked && !noPayReason) return setError(`No payment was taken and ${rs(pkRentDue + depDueNow)} is still due — choose why (under Payment at the pickup).`);
    const list: HandoverChecklist = {
      at: new Date(at).toISOString(), by, ...(Number(odometer) > 0 ? { odometer: Number(odometer), ...(odoMeter !== 'odo' ? { meter: odoMeter } : {}) } : {}), fuel: fuel || '—', items,
      damage: damage.trim() || undefined, notes: notes.trim() || undefined,
      photos: photos.length ? photos : undefined, signature,
      ...(recover && rcReason ? { recovery: { reason: rcReason, details: rcDetails.trim(), policeRef: rcPolice.trim() || undefined, customerFlagged: rcFlag || undefined } } : {}),
      ...(isReturn && !recover && !canPay ? { billPending: true } : {}),
      ...(noPayReason ? { noPaymentReason: noPayReason } : {}),
    };
    if (isReturn && canPay && chargeKm && kmMode === 'amount' && extraKm > 0 && !kmAlreadyCharged && kmAmountIn.trim() === '') return setError('Enter the agreed amount for the extra km (or untick "Charge it").');
    if (isReturn && canPay && settleDep && keep > 0 && !depNote.trim()) return setError('Say why part of the deposit is kept.');
    if (isReturn && extras.some((x) => (Number(x.amount) || 0) > 0 && x.kind === 'Other' && !x.note.trim())) return setError('Describe each "Other" charge.');
    if (isReturn && deds.some((x) => (Number(x.amount) || 0) > 0 && !x.note.trim())) return setError('Say what each deduction is for (e.g. 2 rear tyres, receipt from the shop).');
    if (isReturn && newBill < 0) return setError('The deductions are more than the bill.');
    if (isReturn) {
      // nothing is changed when the rental can't be completed (e.g. a breakdown replacement is still out)
      const blocked = breakdownHooks.activeSwapNote?.(b.id);
      if (blocked) return setError(blocked);
      if (coFields && canPay && !b.exchanges?.length) {
        if (coOpt === 'amount' && !(Number(coAmt) >= 0 && coAmt.trim() !== '')) return setError('Enter the commission amount.');
        if (coOpt === 'perday' && coDay.trim() === '') return setError('Enter the company amount per day.');
        // the per-km split goes with option 4 only (0 = none)
        editBooking(b.id, { ...coFields, ...(kmSplit ?? ((b.companyKmCharge ?? 0) > 0 ? { companyKmCharge: 0 } : {})) }, {
          by, reason: 'Commission set at the return',
          changes: [`Company commission: ${shareWorking(shareB, shareBase) ?? 'none'} = Rs ${companyCut.toLocaleString('en-LK')} (was ${shareWorking({ ...b, totalDays: shareDays }, shareBase) ?? 'as booked'})`],
        });
      }
      if ((rentOpt === 'rate' || rentOpt === 'total' || rentOpt === 'days') && rentEdit && canPay) {
        if (rentOpt === 'days' && fixedTotal && chargeDays > 0 && !daysTotal) return setError(`This booking has a fixed total (${rs(b.totalAmount)}). Choose whether it stays the same for ${chargeDays} days or changes.`);
        if (!customRent || customRent <= 0) return setError(rentOpt === 'rate' ? 'Enter the daily rate to charge.' : rentOpt === 'days' ? (fixedTotal && daysTotal === 'change' ? 'Enter the new total.' : 'Enter the number of days to charge.') : 'Enter the amount for the whole trip.');
        editBooking(b.id, {
          endDate: at.slice(0, 10), endTime: at.slice(11, 16), totalDays: billDays, totalAmount: customRent,
          priceMode: rentOpt === 'rate' ? 'perDay' : rentOpt === 'days' ? (b.priceMode ?? 'standard') : 'total', standardRate: b.standardRate ?? vehicle?.dailyRent,
          ...(partEditable ? { partDayAmount: rentOpt === 'days' ? part : 0 } : {}),
        }, {
          by, changes: [early || late ? `Returned ${early ? 'early' : 'late'}: ${usedDays} day${usedDays === 1 ? '' : 's'} used (${b.totalDays} booked)` : `Returned on time: ${usedDays} day${usedDays === 1 ? '' : 's'} by the dates — days charged set at the return`,
            rentOpt === 'days' && fixedTotal && daysTotal === 'keep'
              ? `Days ${b.totalDays} → ${chargeDays}; the agreed total stays Rs ${b.totalAmount.toLocaleString('en-LK')}`
              : `Price Rs ${b.totalAmount.toLocaleString('en-LK')} → Rs ${customRent.toLocaleString('en-LK')} (${rentOpt === 'rate' ? `${usedDays} × Rs ${(Number(customRate) || 0).toLocaleString('en-LK')} agreed daily rate` : rentOpt === 'days' ? (fixedTotal ? `${chargeDays} days, new agreed total` : `charged for ${chargeDays} day${chargeDays === 1 ? '' : 's'} × Rs ${dayRate.toLocaleString('en-LK')}`) : 'agreed amount for the trip'})`],
          reason: 'Price agreed at the return',
        });
      }
      // returned early and only the days used are charged: shorten the booking first (audited; owner payouts follow)
      if (partChange !== 0 && earlyCut <= 0) {
        editBooking(b.id, { partDayAmount: part, totalAmount: bookedRent }, {
          by, reason: 'Part day set at the return',
          changes: [part > 0 ? `One day charged as a part day: Rs ${part.toLocaleString('en-LK')} instead of Rs ${dayRate.toLocaleString('en-LK')} — rent Rs ${b.totalAmount.toLocaleString('en-LK')} → Rs ${bookedRent.toLocaleString('en-LK')}`
            : `Part day removed — rent Rs ${b.totalAmount.toLocaleString('en-LK')} → Rs ${bookedRent.toLocaleString('en-LK')}`],
        });
      }
      if (earlyCut > 0) {
        const back = new Date(at);
        editBooking(b.id, {
          endDate: at.slice(0, 10), endTime: at.slice(11, 16), totalDays: usedDays, totalAmount: usedValue, ...(partEditable ? { partDayAmount: part } : {}),
        }, {
          by, changes: [`Returned early on ${back.toLocaleDateString('en-GB')}: ${usedDays} day${usedDays === 1 ? '' : 's'} used of ${b.totalDays}`, `Price Rs ${b.totalAmount.toLocaleString('en-LK')} → Rs ${usedValue.toLocaleString('en-LK')}`],
          reason: 'Charged for the days used',
        });
      }
      // recovered: the rental ends today — the booking is cut to the recovery date and the rent owed (audited; owner payouts follow)
      if (recover) {
        const on = new Date(at).toLocaleDateString('en-GB');
        const keepType = rcRent === 'full' || (rcRent === 'used' && rType === 'Monthly');
        editBooking(b.id, {
          endDate: at.slice(0, 10), endTime: at.slice(11, 16), totalAmount: recoverRent,
          ...(rcRent === 'full' ? {} : { totalDays: rcDays }),
          ...(rcRent === 'used' && rType === 'Monthly' ? { rentalUnits: mu.months } : {}),
          ...(!keepType && rType !== 'Daily' ? { rentalType: 'Daily' as const, rentalUnits: undefined, unitRate: undefined } : {}),
        }, {
          by, changes: [
            `Vehicle recovered on ${on} (${rcReason}): rental ended ${b.endDate} → ${at.slice(0, 10)}`,
            ...(recoverRent !== b.totalAmount ? [`Rent Rs ${b.totalAmount.toLocaleString('en-LK')} → Rs ${recoverRent.toLocaleString('en-LK')} (${rcRent === 'used' ? usedLabel : 'amount set at recovery'})`] : []),
          ],
          reason: 'Vehicle recovered by the company',
        });
      }
    }
    const addDriverFee = () => {
      if (!drvOn || !driver) return;
      const where = location.trim();
      addCharge(b.id, {
        kind: 'Driver', amount: drvFee, date: today(), by,
        note: `${driver.name} — ${TRIP_LABEL[drvTrip].toLowerCase()}${where ? ` (${where})` : ''}${drvPay !== drvFee ? ` · driver gets Rs ${drvPay.toLocaleString('en-LK')}` : ''}`,
        driverId: driver.id, driverName: driver.name, driverTrip: drvTrip, driverPay: drvPay,
        ...(drvPaidNow ? { driverPaidOn: today(), driverPaidMethod: drvMethod, driverPaidBy: by } : {}),
      });
    };
    if (kind === 'pickup') addDriverFee();
    if (noPayReason) useStore.getState().logBookingActivity(b.id, { by, type: 'Payment', text: `No payment taken at the pickup — ${noPayReason}` });
    // pickup: the money handed over now — the rent part as a payment, the deposit part as the security deposit
    if (kind === 'pickup' && canPay && pkTotal > 0) {
      if (pkDeposit > pkTotal) return setError("The deposit part can't be more than the money received.");
      const ref = pkReceipt.trim() || undefined;
      // one "rental started" text tells the customer about it (useStore → textRentalStarted); Finance verifies it reached the company
      const how = { atPickup: true, silent: true, ...(isAdmin ? {} : { toVerify: true }) };
      if (pkRent > 0) recordPayment(b.id, { kind: 'Payment', amount: pkRent, method: pkMethod, receiptNo: ref, by, note: 'Paid at the pickup', ...how });
      if (pkDeposit > 0) recordPayment(b.id, { kind: 'Deposit received', amount: pkDeposit, method: pkMethod, receiptNo: ref, by, note: 'Security deposit taken at the pickup', ...how });
    }
    // the security deposit not handed over at the pickup is the customer's credit — owed, shown on the Credit page
    if (kind === 'pickup' && canPay && pkDepOnCredit > 0) {
      const st = useStore.getState();
      const fresh = st.bookings.find((x) => x.id === b.id)!;
      st.logBookingActivity(b.id, { by, type: 'Payment', text: `Security deposit ${rs(pkDepOnCredit)} not handed over at the pickup — kept as credit (the customer pays it later)` }, {
        creditAmount: (fresh.creditSettled ? 0 : fresh.creditAmount ?? 0) + pkDepOnCredit, creditSettled: false,
      });
    }
    if (billMode && ret0) {
      const changed = [ret0.odometer !== list.odometer && `odometer ${ret0.odometer ?? '—'} → ${list.odometer ?? '—'}`, ret0.fuel !== list.fuel && `fuel ${ret0.fuel} → ${list.fuel}`].filter(Boolean);
      useStore.getState().logBookingActivity(b.id, { by, type: 'Handover', text: changed.length ? `Return readings corrected when completing the bill: ${changed.join(', ')}` : 'Completing the final bill' }, {
        checklists: { ...(b.checklists ?? {}), return: { ...ret0, odometer: list.odometer, meter: list.meter, fuel: list.fuel, items: list.items, damage: list.damage, notes: list.notes } },
      });
    } else recordHandover(b.id, step, list, location.trim() || undefined);
    if (isReturn) {
      // only if the rental really completed (e.g. not blocked by a breakdown replacement still out)
      const done = useStore.getState().bookings.find((x) => x.id === b.id);
      if (done?.status !== 'Completed') return;
      bookingSwaps.forEach(addKmPayout);
      // warn staff before renting to this customer again
      if (recover && rcFlag) {
        const st = useStore.getState();
        const same = (p?: string) => (p ?? '').replace(/\D/g, '').slice(-9) === b.customerPhone.replace(/\D/g, '').slice(-9);
        const c = st.customers.find((x) => x.id === b.customerId) ?? st.customers.find((x) => same(x.phone));
        const why = `Vehicle recovered ${new Date(at).toLocaleDateString('en-GB')} (${rcReason})${rcDetails.trim() ? `: ${rcDetails.trim()}` : ''}`;
        if (c && !c.doNotRent) st.updateCustomer(c.id, { doNotRent: true, doNotRentReason: why });
        // no customer record yet (older bookings) — make one, so the warning shows when their number is typed again
        if (!c) st.addCustomer({ name: b.customerName, phone: b.customerPhone, email: b.customerEmail, nic: b.customerNIC, doNotRent: true, doNotRentReason: why });
      }
      // a pickup reading typed in now (none was saved at pickup) is kept, so the booking and invoice show the km
      if (!pickup && startKm !== undefined) {
        useStore.getState().logBookingActivity(b.id, { by, type: 'Handover', text: `Pickup reading ${kmWithMeter(startKm, pickupMeterIn)} entered at return (from the agreement)` }, {
          checklists: { ...(done.checklists ?? {}), pickup: { at: b.pickupAt ?? new Date(`${b.startDate}T${b.startTime ?? '09:00'}`).toISOString(), by, odometer: startKm, ...(pickupMeterIn !== 'odo' ? { meter: pickupMeterIn } : {}), fuel: '—', items: {}, notes: 'Entered at return from the agreement' } },
        });
      }
      if (canPay && saveRate && vehicle && rate !== (vehicle.extraKmRate ?? 50)) updateVehicle(vehicle.id, { extraKmRate: rate });
      if (lateCharge > 0) addCharge(b.id, { kind: 'Late return', amount: lateCharge, date: today(), note: `${usedDays - b.totalDays} extra day${usedDays - b.totalDays === 1 ? '' : 's'} × Rs ${dayRate.toLocaleString('en-LK')} (booked until ${b.endDate})`, by });
      if (kmCharge > 0 && kmMode === 'amount') addCharge(b.id, { kind: 'Other', amount: kmCharge, date: today(), note: `Extra km: ${extraKm.toLocaleString()} km — agreed amount for the km (works out to Rs ${(Math.round((kmCharge / Math.max(1, extraKm)) * 100) / 100).toLocaleString('en-LK')}/km)${carsUsed.length > 1 ? ` (${driven!.toLocaleString()} km driven in ${carsUsed.join(' + ')})` : ''}`, by });
      else if (kmCharge > 0) addCharge(b.id, { kind: 'Other', amount: kmCharge, date: today(), note: `Extra km: ${billKm.toLocaleString()} km × Rs ${rate.toLocaleString()}${byKm ? ' (charged per km driven — no daily rent)' : ''}${freeKm > 0 ? ` (${extraKm.toLocaleString()} km over the included ${includedKm.toLocaleString()} − ${freeKm.toLocaleString()} km given free)` : ''}${noFreeKm ? ' (no free km on this trip)' : ''}${carsUsed.length > 1 ? ` (${driven!.toLocaleString()} km driven in ${carsUsed.join(' + ')})` : ''}`, by });
      if (kmCharge === 0 && freeKm > 0 && extraKm > 0 && canPay) useStore.getState().logBookingActivity(b.id, { by, type: 'Note', text: `Extra km not charged: ${Math.min(extraKm, freeKm).toLocaleString()} km given free` });
      addDriverFee();
      extras.forEach((x) => {
        const amount = Math.max(0, Number(x.amount) || 0);
        if (amount > 0) addCharge(b.id, { kind: x.kind, amount, date: today(), note: x.note.trim() || undefined, by });
      });
      deds.forEach((x) => {
        const amount = Math.max(0, Number(x.amount) || 0);
        if (!amount) return;
        const note = `${x.kind} paid by the customer — ${x.note.trim()}`;
        // the owner's car got the tyres / parts: the same amount comes off their payout (reversible on the booking)
        // (as far as this booking's payout goes; the rest is owed back from their next payout)
        const o = x.owner && vehicle ? useStore.getState().chargeOwner(b.id, vehicle.id, amount, `${note} (customer paid it on ${vehicle.vehicleNumber})`, by) : undefined;
        if (o?.error) toast.warning("Not taken from the owner's payout", o.error);
        else if (o?.owed) toast.info(`${carOwner?.name ?? 'The owner'} owes Rs ${o.owed.toLocaleString('en-LK')}`, `More than this booking's payout${o.fromPayout ? ` (Rs ${o.fromPayout.toLocaleString('en-LK')} taken from it)` : ''} — the rest comes off their next payout.`);
        addCharge(b.id, { kind: 'Deduction', amount: -amount, date: today(), note, by,
          ...(o?.adjustmentId ? { ownerAdjustmentId: o.adjustmentId } : {}), ...(o?.owedId ? { ownerOwedId: o.owedId } : {}) });
      });
      if (depApplied > 0) useStore.getState().payFromDeposit(b.id, depApplied, by);
      if (discNow > 0) {
        editBooking(b.id, { discount: (b.discount ?? 0) + discNow }, {
          by, reason: 'Discount given at the return', quiet: true,
          changes: [`Discount Rs ${discNow.toLocaleString('en-LK')} at the return${(b.discount ?? 0) > 0 ? ` (total discount Rs ${((b.discount ?? 0) + discNow).toLocaleString('en-LK')})` : ''}`],
        });
      }
      if (collectAmt > 0) recordPayment(b.id, { kind: 'Payment', amount: collectAmt, method, receiptNo: receiptNo.trim() || undefined, note: recover ? 'Collected at recovery' : 'Collected at return', by });
      if (canPay && refundDue > 0 && refundNow) recordPayment(b.id, { kind: 'Refund', amount: refundDue, method, receiptNo: receiptNo.trim() || undefined, note: 'Overpayment refunded at return', by });
      if (canPay && settleDep && held - depApplied > 0) settleDeposit(b.id, { returned: Math.max(0, held - depApplied - keep), deduction: keep, method, notes: depNote.trim() || undefined }, by);
      // what's still owed after a recovery: the customer's credit, and/or written off as bad debt
      if (recover && owedAs && remaining > 0) {
        const st = useStore.getState();
        const fresh = st.bookings.find((x) => x.id === b.id)!;
        const parts = [
          writeOff > 0 ? `${rs(writeOff)} written off as bad debt — ${writeOffWhy.trim()}` : '',
          creditLeft > 0 ? `${rs(creditLeft)} kept as credit — the customer still owes it` : '',
        ].filter(Boolean);
        st.logBookingActivity(b.id, { by, type: 'Payment', text: `Owed after the recovery: ${parts.join('; ')}` }, {
          ...(writeOff > 0 ? { badDebt: (fresh.badDebt ?? 0) + writeOff } : {}),
          creditAmount: creditLeft, creditSettled: creditLeft > 0 ? false : !!fresh.creditAmount,
        });
      }
      // the bill is done: the customer gets the final bill (with the invoice link) — see the store's completeBill
      if (billMode) useStore.getState().completeBill(b.id, by);
      if (invoice) {
        const fresh = useStore.getState().bookings.find((x) => x.id === b.id);
        if (fresh && !printInvoice(fresh, vehicle)) toast.error('Invoice not opened', 'Allow pop-ups for this site, then use "Print invoice" in the booking.');
      }
    }
    onDone?.();
    onClose();
  };

  const missingItems = CHECK_ITEMS.filter((i) => !items[i]);

  return (
    <Modal open onClose={onClose} title={kind === 'pickup' ? 'Hand over vehicle — start rental' : recover ? 'Recover vehicle — company takes it back' : billMode ? 'Complete the final bill' : !canPay ? 'Receive vehicle — record the return' : 'Receive vehicle — complete rental'} width={isReturn ? 'max-w-[1400px]' : 'max-w-3xl'} maxHeight="max-h-[96vh]">
      <div className="space-y-3">
        <div className="rounded-xl bg-navy-50/70 px-3 py-2 text-sm flex flex-wrap justify-between gap-2">
          <span><b className="text-navy-800">{b.customerName}</b> <span className="text-navy-500">· {handCar ? `${handCar.brand} ${handCar.model} (${handCar.vehicleNumber})` : ''}</span></span>
          {isReturn && pickup && <span className="text-xs text-navy-500">At pickup: {kmWithMeter(pickup.odometer, pickup.meter)} · fuel {pickup.fuel}</span>}
        </div>
        {startPlan && handCar && (
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <b>Hand over {handCar.brand} {handCar.model} ({handCar.vehicleNumber})</b> — the customer starts with it until {new Date(startPlan.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })}, then changes to the booked {vehicle ? `${vehicle.brand} ${vehicle.model} (${vehicle.vehicleNumber})` : 'car'}. Record its km and fuel below.
          </p>
        )}
        {billMode && ret0 && (
          <p className="rounded-xl border border-violet-200 bg-violet-50 px-3 py-2 text-sm text-violet-900">
            <b>Returned {new Date(ret0.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })} — recorded by {ret0.by}.</b> The readings below are as recorded (correct them if needed). The customer has been told the final bill follows: when you complete it, they get the final bill with the invoice link.
          </p>
        )}
        {recover && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-900 flex gap-2">
            <ShieldAlert size={18} className="flex-shrink-0 mt-0.5" />
            <p><b>The company is taking the vehicle back</b> before the rental ends — this is not a normal return. The booking is closed as <b>Recovered</b> on the date above, and whatever the customer hasn't paid stays owed on the booking.</p>
          </div>
        )}
        {/* readings, then checklist / notes / photos / signature folded | payment & settlement given the room */}
        <div className={`grid grid-cols-1 gap-4 ${isReturn ? 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]' : ''}`}>
          <div className="space-y-3 min-w-0">
            <section className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-xs font-medium text-navy-500">{kind === 'pickup' ? 'Handed over at' : recover ? 'Recovered at' : 'Returned at'}
                <input type="datetime-local" className="input mt-1" value={at} onChange={(e) => setAt(e.target.value)} />
              </label>
              <label className="text-xs font-medium text-navy-500">Location
                <input className="input mt-1" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Colombo office / Hotel" />
              </label>
              <div className="text-xs font-medium text-navy-500">Odometer (km){recover ? <span className="font-normal text-navy-400"> (if known)</span> : ' *'}
                <KmReading className="mt-1" value={odometer} onChange={(v) => setOdometer(v === '' ? '' : Number(v))} placeholder="e.g. 48,250"
                           meter={odoMeter} onMeter={setOdoMeter} />
                {odoMeter !== 'odo' && <span className="block text-[11px] text-amber-700 font-normal mt-0.5">From {METER_LABEL[odoMeter]} — km are counted only against a {METER_LABEL[odoMeter]} reading; the car's total km is not changed.</span>}
              </div>
              <div className="text-xs font-medium text-navy-500">Fuel level{recover ? <span className="font-normal text-navy-400"> (if known)</span> : ' *'}
                <div className="grid grid-cols-5 gap-1 mt-1">
                  {FUEL_LEVELS.map((f) => (
                    <button key={f} type="button" onClick={() => setFuel(f)}
                            className={`py-2 rounded-lg text-xs font-semibold border ${fuel === f ? 'bg-navy-800 text-white border-navy-800' : 'bg-white text-navy-600 border-navy-100 hover:border-navy-300'}`}>
                      {f}
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {recover && (
              <section className="rounded-xl border border-red-200 p-3 space-y-3">
                <p className="text-sm font-semibold text-navy-800">Why was the vehicle recovered? *</p>
                <div className="flex flex-wrap gap-1.5">
                  {(['Non-payment', 'Fraud / false details', 'Agreement broken', 'Misuse / unsafe use', 'Not returned on time', 'Other'] as RecoveryReason[]).map((r) => (
                    <button key={r} type="button" onClick={() => setRcReason(r)}
                            className={`rounded-full border px-3 py-1.5 text-sm font-medium ${rcReason === r ? 'bg-red-600 border-red-600 text-white' : 'bg-white border-navy-200 text-navy-700 hover:border-red-300'}`}>{r}</button>
                  ))}
                </div>
                <label className="text-xs font-medium text-navy-500 block">What happened
                  <textarea className="input mt-1 min-h-[80px]" value={rcDetails} onChange={(e) => setRcDetails(e.target.value)}
                            placeholder="e.g. Rent unpaid since 15 Sep, calls not answered; gave a false address. Vehicle taken back from Kandy with the owner's consent." />
                </label>
                <label className="text-xs font-medium text-navy-500 block">Police complaint / entry no. (if one was made)
                  <input className="input mt-1" value={rcPolice} onChange={(e) => setRcPolice(e.target.value)} placeholder="e.g. CIB 123/2026 — Kandy police" />
                </label>
                <label className="flex items-start gap-2 text-sm text-navy-700"><input type="checkbox" className="mt-0.5" checked={rcFlag} onChange={(e) => setRcFlag(e.target.checked)} />
                  <span>Flag {b.customerName} as <b className="text-red-700">do not rent</b> — staff are warned if they try to book this customer again</span></label>
              </section>
            )}

            <section className={`rounded-xl border p-3 space-y-2.5 ${drvOn ? 'border-navy-300 bg-white' : 'border-navy-100'}`}>
              <label className="flex items-start gap-2 text-sm text-navy-800 cursor-pointer">
                <input type="checkbox" className="mt-0.5" checked={drvOn} onChange={(e) => setDrvOn(e.target.checked)} />
                <span><b className="inline-flex items-center gap-1"><UserCheck size={14} /> {kind === 'pickup' ? 'A driver took the car to the customer' : 'A driver brought the car back from the customer'}</b>
                  <span className="block text-xs text-navy-500">e.g. to the airport or a hotel. The driver fee goes on the customer's bill and is paid to the driver, not shared with the car's owner.</span></span>
              </label>
              {drvBefore.length > 0 && (
                <p className="text-xs text-navy-500 pl-6">Already on this bill: {drvBefore.map((c) => `${c.driverName ?? 'Driver'} ${rs(c.amount)} (${c.driverTrip === 'collection' ? 'return' : 'delivery'})`).join(' · ')}</p>
              )}
              {drvOn && (drivers.length === 0 ? (
                <p className="text-xs text-amber-800 bg-amber-50 rounded-lg px-2.5 py-1.5 ml-6">No drivers yet. Add them on the <Link to="/drivers" className="underline font-semibold">Drivers</Link> page first.</p>
              ) : (
                <div className="pl-6 space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <label className="text-[11px] text-navy-500">Driver *
                      <select className="input !py-1.5 mt-0.5" value={drvId} onChange={(e) => pickDriver(e.target.value)}>
                        <option value="">Choose…</option>
                        {[...drivers].sort((x, y) => Number(x.status === 'Off') - Number(y.status === 'Off') || x.name.localeCompare(y.name)).map((d) => (
                          <option key={d.id} value={d.id}>{d.name}{d.status === 'Off' ? ' (off)' : ''}</option>
                        ))}
                      </select>
                    </label>
                    <label className="text-[11px] text-navy-500">Charge the customer (Rs) *
                      <input className="input !py-1.5 mt-0.5" type="number" min="0" value={drvCharge} placeholder="e.g. 3500" onChange={(e) => { setDrvCharge(e.target.value); setCollect(null); }} />
                    </label>
                    <label className="text-[11px] text-navy-500">Driver gets (Rs)
                      <input className="input !py-1.5 mt-0.5 placeholder:text-navy-700" type="number" min="0" value={drvPayIn} placeholder={drvFee ? String(drvFee) : 'same as the charge'} onChange={(e) => setDrvPayIn(e.target.value)} />
                    </label>
                  </div>
                  <label className="flex flex-wrap items-center gap-2 text-sm text-navy-700">
                    <input type="checkbox" checked={drvPaidNow} onChange={(e) => setDrvPaidNow(e.target.checked)} />
                    {driver?.name ?? 'The driver'} is paid now
                    {drvPaidNow && <select className="input !py-1 !w-auto text-sm" value={drvMethod} onChange={(e) => setDrvMethod(e.target.value)}>{METHODS.map((m) => <option key={m}>{m}</option>)}</select>}
                  </label>
                  {(drvFee > 0 || drvPay > 0) && (
                    <p className="text-xs rounded-lg bg-navy-50 px-2.5 py-1.5 text-navy-700">
                      <b>+ {rs(drvFee)}</b> on {b.customerName}'s bill · <b>{rs(drvPay)}</b> to {driver?.name ?? 'the driver'}{drvPaidNow ? ` (paid now, ${drvMethod.toLowerCase()})` : ', owed (shown on the Drivers page)'}
                      {drvFee !== drvPay && <> · the company {drvFee > drvPay ? 'keeps' : 'pays'} {rs(Math.abs(drvFee - drvPay))}</>}
                    </p>
                  )}
                </div>
              ))}
            </section>

            {driven !== undefined && driven >= 0 && (
              <div className={`rounded-xl px-3 py-2.5 text-sm ${extraKm ? 'bg-amber-50 text-amber-900' : 'bg-emerald-50 text-emerald-800'}`}>
                <b>{driven.toLocaleString()} km</b> driven{carsUsed.length > 1 ? ` in ${carsUsed.length} cars` : ''} · {includedKm.toLocaleString()} km included
                {extraKm > 0 && <> · <b>{extraKm.toLocaleString()} extra km</b></>}
              </div>
            )}

            <Fold title="Checklist" hint={missingItems.length ? `${missingItems.length} not OK` : `All ${CHECK_ITEMS.length} OK`} warn={missingItems.length > 0}>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {CHECK_ITEMS.map((i) => (
                  <label key={i} className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm cursor-pointer ${items[i] ? 'border-emerald-200 bg-emerald-50/50 text-navy-800' : 'border-red-200 bg-red-50 text-red-700'}`}>
                    <input type="checkbox" className="accent-emerald-600" checked={!!items[i]} onChange={(e) => setItems((x) => ({ ...x, [i]: e.target.checked }))} />
                    {i}
                  </label>
                ))}
              </div>
              {missingItems.length > 0 && <p className="text-[11px] text-red-600 mt-1">Not OK / missing: {missingItems.join(', ')}</p>}
            </Fold>

            <Fold title="Damage & notes" hint={damage.trim() ? 'Damage noted' : notes.trim() ? 'Notes added' : 'None'} warn={!!damage.trim()}>
              <div className="grid grid-cols-1 gap-3">
                <label className="text-xs font-medium text-navy-500">Damage / scratches noted
                  <textarea className="input mt-1 min-h-[70px]" value={damage} onChange={(e) => setDamage(e.target.value)} placeholder="e.g. Small scratch on rear bumper (left)" />
                </label>
                <label className="text-xs font-medium text-navy-500">Other notes
                  <textarea className="input mt-1 min-h-[70px]" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Anything else to remember" />
                </label>
              </div>
            </Fold>

            <Fold title="Photos of the vehicle" hint={uploading ? 'Uploading…' : photos.length ? `${photos.length} photo${photos.length === 1 ? '' : 's'}` : 'None yet'}>
              <div className="flex flex-wrap gap-2">
                {previews.map((p, i) => (
                  <div key={p} className="relative w-20 h-16 rounded-lg overflow-hidden bg-navy-50">
                    <img src={p} alt="" className="w-full h-full object-cover" />
                    <button type="button" onClick={() => { setPhotos((x) => x.filter((_, j) => j !== i)); setPreviews((x) => x.filter((_, j) => j !== i)); }}
                            className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-black/60 text-white flex items-center justify-center" aria-label="Remove photo"><X size={11} /></button>
                  </div>
                ))}
                <label className="w-20 h-16 rounded-lg border border-dashed border-navy-200 flex flex-col items-center justify-center text-[10px] text-navy-400 cursor-pointer hover:bg-navy-50">
                  {uploading ? <Loader2 size={16} className="animate-spin" /> : <Camera size={16} />}
                  {uploading ? 'Uploading' : 'Add photos'}
                  <input type="file" accept="image/*" capture="environment" multiple className="hidden" onChange={(e) => addPhotos(e.target.files)} />
                </label>
              </div>
              <p className="text-[11px] text-navy-400 mt-1">Front, back, both sides and any damage — these settle deposit disputes.</p>
            </Fold>

            <Fold title="Customer signature" hint={signature ? 'Signed' : 'Not signed'}>
              <SignaturePad onChange={setSignature} />
              <p className="text-[11px] text-navy-400 mt-1">The customer confirms the condition, fuel and km above.</p>
            </Fold>

            {/* money handed over at the pickup — the rent part and the deposit part go into the payment log separately */}
            {kind === 'pickup' && canPay && (
              <div className="rounded-xl border border-navy-100 p-3 space-y-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm font-semibold text-navy-800 flex items-center gap-1.5"><Receipt size={15} /> Payment at the pickup</p>
                  <p className="text-xs text-navy-500">Bill {rs(price.bill + drvFee)}{drvFee > 0 ? ` (with the driver ${rs(drvFee)})` : ''} · paid so far {rs(price.paid)}{price.due + drvFee > 0 ? <> · <b className="text-red-600">balance {rs(price.due + drvFee)}</b></> : ' · paid in full'}
                    {depDueNow > 0 && <> + deposit due {rs(depDueNow)} = <b className="text-red-600">to collect {rs(pkRentDue + depDueNow)}</b></>}</p>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <label className="text-[11px] text-navy-500">Money received now (Rs)
                    <input className="input !py-1.5 mt-0.5" type="number" min="0" value={pkRecv} placeholder="0" onChange={(e) => setPkRecv(e.target.value)} />
                  </label>
                  <label className="text-[11px] text-navy-500">Method
                    <select className="input !py-1.5 mt-0.5" value={pkMethod} onChange={(e) => setPkMethod(e.target.value)}>{['Cash', 'Bank transfer', 'Card', 'Online'].map((m) => <option key={m}>{m}</option>)}</select>
                  </label>
                  <label className="text-[11px] text-navy-500 col-span-2 sm:col-span-1">Receipt / ref.
                    <input className="input !py-1.5 mt-0.5" value={pkReceipt} placeholder="optional" onChange={(e) => setPkReceipt(e.target.value)} />
                  </label>
                </div>
                {depDueNow > 0 ? (
                  <div className="flex flex-wrap items-center gap-2 text-sm text-navy-700">
                    <span>Security deposit part</span>
                    {pkDepAuto
                      ? <><b>{rs(pkDeposit)}</b><span className="text-[11px] text-navy-400">(the rent is paid first, the rest is the deposit)</span>
                          <button type="button" className="text-xs text-brand-600 underline" onClick={() => { setPkDep(String(pkDeposit)); setPkDepAuto(false); }}>Change</button></>
                      : <><span className="text-navy-500">Rs</span>
                          <input className="input !py-1 !w-28" type="number" min="0" value={pkDep} onChange={(e) => setPkDep(e.target.value)} />
                          <button type="button" className="text-xs text-brand-600 underline" onClick={() => setPkDepAuto(true)}>Rent first</button></>}
                  </div>
                ) : (
                <label className="flex flex-wrap items-center gap-2 text-sm text-navy-700">
                  <input type="checkbox" checked={pkDepOn} onChange={(e) => { setPkDepOn(e.target.checked); if (e.target.checked && !pkDep) setPkDep(String(Math.min(pkTotal || 50000, 50000))); }} />
                  Part of it is the security deposit
                  {pkDepOn && <><span className="text-navy-500">Rs</span>
                    <input className="input !py-1 !w-28" type="number" min="0" value={pkDep} onChange={(e) => setPkDep(e.target.value)} /></>}
                </label>
                )}
                {pkTotal > 0 && (
                  <p className={`text-xs rounded-lg px-2.5 py-1.5 ${pkDeposit > pkTotal ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-800'}`}>
                    {pkDeposit > pkTotal ? "The deposit part can't be more than the money received."
                      : <>{rs(pkTotal)} received → <b>{rs(pkRent)}</b> towards the rent{pkDeposit > 0 && <> + <b>{rs(pkDeposit)}</b> security deposit (kept apart, given back at the return)</>}
                        {depDueNow > 0
                          ? <>{pkRentDue - pkRent > 0 && <> · balance after: {rs(pkRentDue - pkRent)}</>}
                              {pkRent > pkRentDue ? ` · ${rs(pkRent - pkRentDue)} more than the bill` : ''}{pkDeposit > depDueNow ? ` · deposit ${rs(pkDeposit - depDueNow)} more than agreed` : ''}
                              {pkDepOnCredit > 0 && <> · <b className="text-amber-700">on credit: deposit {rs(pkDepOnCredit)}</b> <span className="text-navy-500">(the customer pays it later — shows on the Credit page)</span></>}</>
                          : pkRent > 0 && <> · balance after: {rs(Math.max(0, price.due + drvFee - pkRent))}{price.due + drvFee - pkRent < 0 ? ` (${rs(pkRent - price.due - drvFee)} more than the bill)` : ''}</>}</>}
                  </p>
                )}
                {pkTotal > 0 && !isAdmin && /bank|transfer|online/i.test(pkMethod) && (
                  <p className="text-[11px] text-sky-800 bg-sky-50 rounded-lg px-2.5 py-1.5">The customer is told the {/online/i.test(pkMethod) ? 'online payment' : 'transfer'} is being confirmed. The receipt goes to them once Finance verifies it has arrived (Payment checks).</p>
                )}
                {pkTotal === 0 && pkRentDue + depDueNow > 0 && <NoPayReason why={noPayWhy} setWhy={setNoPayWhy} other={noPayOther} setOther={setNoPayOther} due={pkRentDue + depDueNow} />}
              </div>
            )}
            {kind === 'pickup' && !canPay && price.due + drvFee > 0 && (
              <div className="rounded-xl border border-navy-100 p-3"><NoPayReason why={noPayWhy} setWhy={setNoPayWhy} other={noPayOther} setOther={setNoPayOther} due={price.due + drvFee} /></div>
            )}
          </div>

        {isReturn && (
          <section className="rounded-2xl border border-navy-100 p-4 space-y-3 min-w-0 self-start">
            <p className="label !mb-0 !text-sm flex items-center gap-1.5"><Receipt size={16} /> {canPay ? <>Payment &amp; settlement</> : 'Mileage'}</p>
            {!canPay && (
              <p className="rounded-xl bg-sky-50 px-3 py-2 text-xs text-sky-900 flex gap-1.5"><Info size={13} className="mt-0.5 flex-shrink-0" />
                Record the readings and the car's condition. When you save, the customer gets a text that the car is back and the final bill follows, and Finance gets an alert to complete the bill (extra km, late days, charges, deposit and payment).</p>
            )}

            {/* a part day (e.g. picked up in the evening): one day charged a smaller amount */}
            {partEditable && (
              <div>
                <PartDayToggle value={partIn} days={b.totalDays} rate={dayRate} onChange={setPartIn} />
                {partAdj !== 0 && <p className="text-xs text-navy-500 mt-1 pl-1">Rent {rs(b.totalAmount)} → <b>{rs(bookedRent)}</b> ({part > 0 ? partDayText(b.totalDays, dayRate, part) : `${b.totalDays} days × ${rs(dayRate)}`})</p>}
              </div>
            )}

            {/* returned early / late */}
            {canPay && onTime && !onTimeEdit && (
              <div className="rounded-xl bg-emerald-50 text-emerald-900 px-3 py-2 text-sm flex flex-wrap items-center justify-between gap-2">
                <span><b>Returned on time</b> — {usedDays} day{usedDays === 1 ? '' : 's'} × {rs(dayRate)} = {rs(bookedRent)}</span>
                <button type="button" onClick={() => { setOnTimeEdit(true); setRentOpt('days'); setChargeDaysIn(String(usedDays)); }}
                        className="rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-100">Charge a different number of days</button>
              </div>
            )}
            {canPay && rentEdit && (
              <div className={`rounded-xl p-3 space-y-2.5 ${early ? 'bg-sky-50 text-sky-900' : late ? 'bg-amber-50 text-amber-900' : 'bg-emerald-50 text-emerald-900'}`}>
                <p className="text-sm font-semibold flex flex-wrap items-center justify-between gap-2">
                  {early ? `Returned ${b.totalDays - usedDays} day${b.totalDays - usedDays === 1 ? '' : 's'} early — ${usedDays} of ${b.totalDays} days used`
                    : late ? `Returned ${usedDays - b.totalDays} day${usedDays - b.totalDays === 1 ? '' : 's'} late — ${usedDays} days used, ${b.totalDays} booked`
                    : `Returned on time — ${usedDays} day${usedDays === 1 ? '' : 's'} by the dates. Charge:`}
                  {onTime && <button type="button" onClick={() => { setOnTimeEdit(false); setRentOpt('auto'); setChargeDaysIn(''); }} className="text-xs font-normal underline">Keep as booked</button>}
                </p>
                {/* booked period vs the return time, so it's clear where the days come from */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {[
                    { k: 'Booked from', v: when(b.startDate, b.startTime) },
                    { k: 'Booked until', v: when(b.endDate, b.endTime) },
                    { k: 'Returned', v: when(at.slice(0, 10), at.slice(11, 16)), hi: true },
                  ].map((t) => (
                    <div key={t.k} className={`rounded-lg px-2.5 py-1.5 ${t.hi ? 'bg-white ring-1 ring-current/20' : 'bg-white/60'}`}>
                      <p className="text-[11px] uppercase tracking-wide opacity-70">{t.k}</p>
                      <p className="text-sm font-semibold text-navy-800">{t.v}</p>
                    </div>
                  ))}
                </div>
                <div className="flex flex-col gap-1.5 text-sm">
                  <label className="flex items-center gap-2"><input type="radio" checked={rentOpt === 'auto'} onChange={() => setRentOpt('auto')} />
                    {onTime ? <>As booked: {usedDays} × {rs(dayRate)} = <b>{rs(bookedRent)}</b></> : early ? <>Charge the days used: {part > 0 ? partDayText(usedDays, dayRate, part) : <>{usedDays} × {rs(dayRate)}</>} = <b>{rs(usedValue)}</b></>
                           : <>Charge the extra days: {usedDays - b.totalDays} × {rs(dayRate)} = <b>{rs((usedDays - b.totalDays) * dayRate)}</b> (total {rs(b.totalAmount + (usedDays - b.totalDays) * dayRate)})</>}</label>
                  {!onTime && <label className="flex items-center gap-2"><input type="radio" checked={rentOpt === 'full'} onChange={() => setRentOpt('full')} />
                    {early ? <>Keep the full booking price ({rs(bookedRent)})</> : <>Don't charge the extra days — keep {rs(bookedRent)}</>}</label>}
                  <label className="flex flex-wrap items-center gap-2"><input type="radio" checked={rentOpt === 'days'} onChange={() => setRentOpt('days')} />
                    Charge for
                    <input className="input !py-1 !w-20" type="number" min={1} step={1} placeholder={String(usedDays)} value={chargeDaysIn}
                           onFocus={() => setRentOpt('days')} onChange={(e) => { setRentOpt('days'); setChargeDaysIn(e.target.value); }} />
                    {fixedTotal ? <>days</> : <>days × {rs(dayRate)}{part > 0 && <> (one a part day {rs(part)})</>}{rentOpt === 'days' && chargeDays > 0 && <> = <b>{rs(daysByRate)}</b></>}</>}</label>
                  {rentOpt === 'days' && fixedTotal && chargeDays > 0 && (
                    <div className={`ml-6 rounded-lg p-2.5 space-y-1.5 text-sm ${daysTotal ? 'bg-white/70' : 'bg-white ring-2 ring-amber-300'}`}>
                      <p className="text-xs font-semibold">This booking has a fixed total of {rs(b.totalAmount)} for {b.totalDays} days. For {chargeDays} days:</p>
                      <label className="flex items-start gap-2"><input type="radio" className="mt-1" checked={daysTotal === 'keep'} onChange={() => setDaysTotal('keep')} />
                        <span>Keep the agreed total — <b>{rs(bookedRent)}</b> <span className="opacity-75">(only the days change, to {chargeDays}{daysWithKm ? `, with ${chargeDays} days' free km` : ''})</span></span></label>
                      <label className="flex flex-wrap items-center gap-2"><input type="radio" checked={daysTotal === 'change'} onChange={() => { setDaysTotal('change'); if (!daysTotalIn) setDaysTotalIn(String(daysByRate)); }} />
                        Change the total to Rs
                        <input className="input !py-1 !w-32" type="number" min={0} value={daysTotal === 'change' ? daysTotalIn : ''} placeholder={String(daysByRate)}
                               onFocus={() => { setDaysTotal('change'); if (!daysTotalIn) setDaysTotalIn(String(daysByRate)); }} onChange={(e) => { setDaysTotal('change'); setDaysTotalIn(e.target.value); }} />
                        <span className="text-xs opacity-75">({chargeDays} × {rs(dayRate)} = {rs(daysByRate)})</span></label>
                      {!daysTotal && <p className="text-xs font-semibold text-amber-800">Choose one before completing.</p>}
                    </div>
                  )}
                  {rentOpt === 'days' && (
                    <div className="flex flex-wrap gap-x-4 gap-y-1 pl-6 text-sm">
                      <label className="flex items-center gap-1.5"><input type="radio" checked={daysWithKm} onChange={() => setDaysWithKm(true)} />
                        With free km ({billDays} × {(vehicle?.includedKmPerDay ?? 100).toLocaleString()} = {((vehicle?.includedKmPerDay ?? 100) * billDays).toLocaleString()} km)</label>
                      <label className="flex items-center gap-1.5"><input type="radio" checked={!daysWithKm} onChange={() => setDaysWithKm(false)} />
                        Without free km — every km driven is charged</label>
                    </div>
                  )}
                  <label className="flex flex-wrap items-center gap-2"><input type="radio" checked={rentOpt === 'rate'} onChange={() => setRentOpt('rate')} />
                    Custom daily rate:
                    <input className="input !py-1 !w-28" type="number" min={0} placeholder={String(dayRate)} value={customRate}
                           onFocus={() => setRentOpt('rate')} onChange={(e) => { setRentOpt('rate'); setCustomRate(e.target.value); }} />
                    × {usedDays} day{usedDays === 1 ? '' : 's'}{rentOpt === 'rate' && Number(customRate) > 0 && <> = <b>{rs(Math.round(Number(customRate) * usedDays))}</b></>}</label>
                  <label className="flex flex-wrap items-center gap-2"><input type="radio" checked={rentOpt === 'total'} onChange={() => setRentOpt('total')} />
                    Custom amount for the whole trip:
                    <input className="input !py-1 !w-32" type="number" min={0} placeholder={String(b.totalAmount)} value={customTotal}
                           onFocus={() => setRentOpt('total')} onChange={(e) => { setRentOpt('total'); setCustomTotal(e.target.value); }} />
                    {rentOpt === 'total' && Number(customTotal) > 0 && <span className="text-xs opacity-80">({usedDays} days · {rs(Math.round(Number(customTotal) / usedDays))}/day)</span>}</label>
                  {customRent !== null && customRent > 0 && customAdj !== 0 && (
                    <p className="text-xs font-semibold">Rent {rs(b.totalAmount)} → {rs(customRent)} ({customAdj >= 0 ? '+' : '−'} {rs(Math.abs(customAdj))})</p>
                  )}
                </div>
                <ul className="text-xs space-y-0.5 opacity-90">
                  {[
                    'Days are counted from the booked start to the "Returned at" time.',
                    b.waiveExtraDay && 'Partial days are waived for this booking.',
                    bookingSwaps.length > 0 && 'Days in a breakdown replacement count as used — the customer pays for them.',
                    early && chargeUsedOnly && 'The booking is shortened and the change is kept in its history; owner payouts follow.',
                    (rentOpt === 'rate' || rentOpt === 'total') && 'The booking is set to the days used at this price; the change is kept in its history and owner payouts follow.',
                    rentOpt === 'days' && chargeDays > 0 && `The booking is set to ${chargeDays} day${chargeDays === 1 ? '' : 's'} (${daysWithKm ? `${chargeDays} days' km included` : 'no free km'}); the change is kept in its history and owner payouts follow.`,
                  ].filter(Boolean).map((n) => <li key={n as string} className="flex gap-1.5"><Info size={13} className="mt-0.5 flex-shrink-0" />{n}</li>)}
                </ul>
              </div>
            )}

            {/* recovered: the rent owed for the time the customer had the car */}
            {recover && (
              <div className="rounded-xl p-3 space-y-2.5 bg-red-50 text-red-900">
                <p className="text-sm font-semibold">Rent the customer owes</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {[
                    { k: 'Booked from', v: when(b.startDate, b.startTime) },
                    { k: 'Booked until', v: when(b.endDate, b.endTime) },
                    { k: 'Recovered', v: when(at.slice(0, 10), at.slice(11, 16)), hi: true },
                  ].map((t) => (
                    <div key={t.k} className={`rounded-lg px-2.5 py-1.5 ${t.hi ? 'bg-white ring-1 ring-red-200' : 'bg-white/60'}`}>
                      <p className="text-[11px] uppercase tracking-wide opacity-70">{t.k}</p>
                      <p className="text-sm font-semibold text-navy-800">{t.v}</p>
                    </div>
                  ))}
                </div>
                <div className="flex flex-col gap-1.5 text-sm">
                  <label className="flex items-center gap-2"><input type="radio" checked={rcRent === 'used'} onChange={() => setRcRent('used')} />
                    For the time they had it: {usedLabel} = <b>{rs(usedRent)}</b></label>
                  {rcRent === 'used' && rType !== 'Hourly' && (
                    <div className="ml-6 rounded-lg bg-white/80 px-3 py-2 text-navy-700">
                      <p className="text-[11px] uppercase tracking-wide text-red-800/70 mb-1">How it's worked out</p>
                      {(rType === 'Monthly' ? [
                        ...(mu.months ? [{ k: `Full month${mu.months === 1 ? '' : 's'}`, d: `${dt(mu.from)} → ${dt(mu.periodStart)}`, w: `${mu.months} × ${rs(monthRate)}`, v: mu.months * monthRate }] : []),
                        { k: 'Month in progress', d: `${dt(mu.periodStart)} → ${dt(mu.periodEnd)} = ${mu.monthDays} days`, w: `day rate ${rs(monthRate)} ÷ ${mu.monthDays} = Rs ${mu.dayRate.toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` },
                        { k: 'Days used in it', d: `${dt(mu.periodStart)} → ${dt(mu.to)} = ${span(mu.partMs)} → ${mu.days} day${mu.days === 1 ? '' : 's'} (${mu.waived ? 'partial day waived for this booking' : 'a started day counts'})`,
                          w: `${mu.days} × Rs ${mu.dayRate.toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, v: mu.partRent },
                      ] : [
                        { k: 'Days used', d: `${dt(new Date(`${b.startDate}T${b.startTime || '00:00'}`))} → ${dt(new Date(at))} = ${span(new Date(at).getTime() - new Date(`${b.startDate}T${b.startTime || '00:00'}`).getTime())} → ${rcDays} day${rcDays === 1 ? '' : 's'} (${b.waiveExtraDay ? 'partial day waived for this booking' : 'a started day counts'})`,
                          w: `${rcDays} × ${rs(Math.round(perDay))}`, v: usedRent },
                      ]).map((x) => (
                        <div key={x.k} className="grid grid-cols-[120px_minmax(0,1fr)_auto] gap-x-3 py-1 border-b border-red-100 last:border-0 text-xs items-start">
                          <span className="font-semibold">{x.k}</span>
                          <span className="text-navy-500">{x.d}<br /><span className="text-navy-700">{x.w}</span></span>
                          <span className="text-right font-semibold whitespace-nowrap">{x.v !== undefined ? rs(x.v) : ''}</span>
                        </div>
                      ))}
                      <div className="flex justify-between pt-1.5 text-sm font-bold"><span>Rent owed</span><span>{rs(usedRent)}</span></div>
                    </div>
                  )}
                  <label className="flex items-center gap-2"><input type="radio" checked={rcRent === 'full'} onChange={() => setRcRent('full')} />
                    The full booking price ({rs(b.totalAmount)})</label>
                  <label className="flex flex-wrap items-center gap-2"><input type="radio" checked={rcRent === 'custom'} onChange={() => setRcRent('custom')} />
                    Another amount
                    {rcRent === 'custom' && <input className="input !py-1 !w-40" type="number" min="0" placeholder="Rs" value={rcCustom} onChange={(e) => setRcCustom(e.target.value)} autoFocus />}
                  </label>
                </div>
                <ul className="text-xs space-y-0.5 opacity-90">
                  <li className="flex gap-1.5"><Info size={13} className="mt-0.5 flex-shrink-0" />The booking ends on the recovery date; the change is kept in its history and owner payouts follow the new rent.</li>
                  <li className="flex gap-1.5"><Info size={13} className="mt-0.5 flex-shrink-0" />Add recovery costs (transport, towing, staff) and any damage under Other charges below.</li>
                </ul>
              </div>
            )}

            {/* rent so far */}
            {canPay && <div className="text-sm">
              {price.lines.map((l, i) => recover && rentChange !== 0 && i === 0 ? (
                // recovered: the booked rent is replaced by the rent for the time used (below)
                <div key={i} className="flex justify-between gap-3 py-0.5 text-navy-400"><span><span className="line-through">{l.label}</span> · booked, not charged</span><span className="line-through">{rs(l.amount)}</span></div>
              ) : (
                <div key={i} className="flex justify-between gap-3 py-0.5"><span className="text-navy-600 min-w-0">{l.label}{l.detail && <span className="block text-xs text-navy-400">{l.detail}</span>}</span><span className={l.amount < 0 ? 'text-red-600' : 'text-navy-800'}>{l.amount < 0 ? `− ${rs(-l.amount)}` : rs(l.amount)}</span></div>
              ))}
              {recover && rentChange !== 0 && (rcRent === 'used' && rType === 'Monthly' ? [
                ...(mu.months ? [{ k: `${mu.months} month${mu.months === 1 ? '' : 's'} × ${rs(monthRate)}`, v: mu.months * monthRate }] : []),
                ...(mu.days ? [{ k: `Part month — ${mu.days} day${mu.days === 1 ? '' : 's'} × ${rs(monthRate)} ÷ ${mu.monthDays}`, v: mu.partRent }] : []),
              ] : [{ k: rcRent === 'used' ? `Rent for the time used — ${usedLabel}` : 'Rent agreed at recovery', v: recoverRent }]).map((x) => (
                <div key={x.k} className="flex justify-between gap-3 py-0.5"><span className="text-navy-600">{x.k}</span><span className="text-navy-800">{rs(x.v)}</span></div>
              ))}
              {partChange !== 0 && <div className="flex justify-between gap-3 py-0.5"><span className="text-navy-600">{part > 0 ? `Part day — one day charged ${rs(part)} instead of ${rs(dayRate)}` : 'Part day removed — full rate for every day'}</span><span className={partChange < 0 ? 'text-red-600' : 'text-navy-800'}>{partChange < 0 ? `− ${rs(-partChange)}` : rs(partChange)}</span></div>}
              {earlyCut > 0 && <div className="flex justify-between gap-3 py-0.5"><span className="text-navy-600">Returned early — {b.totalDays - usedDays} unused day{b.totalDays - usedDays === 1 ? '' : 's'} not charged</span><span className="text-red-600">− {rs(earlyCut)}</span></div>}
              {lateCharge > 0 && <div className="flex justify-between gap-3 py-0.5"><span className="text-navy-600">Late return — {usedDays - b.totalDays} extra day{usedDays - b.totalDays === 1 ? '' : 's'}</span><span className="text-navy-800">{rs(lateCharge)}</span></div>}
              {customAdj !== 0 && <div className="flex justify-between gap-3 py-0.5"><span className="text-navy-600">Price agreed at the return — {rentOpt === 'rate' ? `${usedDays} days × ${rs(Number(customRate) || 0)}` : rentOpt === 'days' ? (fixedTotal ? `${chargeDays} days, new total ${rs(customRent ?? 0)}` : `charged for ${chargeDays} days × ${rs(dayRate)}`) : `${rs(customRent ?? 0)} for the trip`}</span><span className={customAdj < 0 ? 'text-red-600' : 'text-navy-800'}>{customAdj < 0 ? `− ${rs(-customAdj)}` : rs(customAdj)}</span></div>}
              <div className="flex justify-between gap-3 py-0.5 border-t border-navy-50 mt-1"><span className="text-navy-500">Bill</span><b>{rs(price.bill + partChange - earlyCut + lateCharge + rentChange + customAdj)}</b></div>
              <div className="flex justify-between gap-3 py-0.5"><span className="text-navy-500">Already paid</span><span className="text-emerald-700">{rs(price.paid)}</span></div>
            </div>}

            {/* breakdown replacements: billed to the customer as part of the booking; here only the owner's payout status */}
            {canPay && bookingSwaps.length > 0 && (
              <div className="rounded-xl bg-navy-50/60 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-navy-700 flex items-center gap-1.5"><Repeat size={15} /> Breakdown replacements</p>
                  <span className="rounded-full bg-emerald-100 text-emerald-800 px-2 py-0.5 text-xs font-semibold">Customer's bill unchanged</span>
                </div>
                {bookingSwaps.map((w) => {
                  const days = w.days ? `${w.days} day${w.days === 1 ? '' : 's'}` : w.status === 'active' ? 'Still out' : '—';
                  const partner = w.source === 'partner';
                  const row = partner ? undefined : commissions.find((c) => c.id === w.commissionId);
                  const k = partner ? undefined : replKm(w);
                  const kmRow = commissions.find((c) => c.id === kmPayoutId(w));
                  const kmAmount = kmRow?.ownerPayout ?? k?.amount ?? 0;
                  const total = (row?.ownerPayout ?? 0) + kmAmount;
                  const rentPaid = row?.status === 'Paid';
                  const paid = rentPaid && (kmAmount === 0 || kmRow?.status === 'Paid');
                  const unpaid = (rentPaid ? 0 : row?.ownerPayout ?? 0) + (kmRow?.status === 'Paid' ? 0 : kmAmount);
                  const markPaid = async () => {
                    if (!await askConfirm(`Mark ${rs(unpaid)} as paid to ${carNo(w.replacementVehicleId)}'s owner?`)) return;
                    addKmPayout(w);   // the extra km line is created first, so it is paid together
                    const ids = [w.commissionId, kmPayoutId(w)];
                    useStore.getState().commissions.filter((c) => ids.includes(c.id) && c.status !== 'Paid').forEach((c) => updateCommission(c.id, { status: 'Paid' }));
                    toast.success('Owner payout marked paid');
                  };
                  const line = (label: string, detail: string, amount?: string) => (
                    <div className="flex justify-between gap-3 py-0.5"><span className="text-navy-600">{label} <span className="text-navy-400">· {detail}</span></span><span className="text-navy-800 whitespace-nowrap">{amount}</span></div>
                  );
                  return (
                    <div key={w.id} className="rounded-xl bg-white border border-navy-100 p-3 space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="rounded-md bg-sky-100 text-sky-800 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide">{partner ? 'Partner car' : 'Replacement'}</span>
                        <b className="text-navy-900">{partner ? (w.partnerReg || w.partnerVehicle || 'Partner car') : carNo(w.replacementVehicleId)}</b>
                        <ArrowRight size={14} className="text-navy-300" />
                        <span className="text-navy-500">covered <b className="text-navy-800">{carNo(w.originalVehicleId)}</b></span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div><p className="text-[11px] uppercase tracking-wide text-navy-400">Period</p><p className="text-sm font-medium text-navy-800">{shortDate(w.outAt)} → {shortDate(w.backAt)}</p></div>
                        <div><p className="text-[11px] uppercase tracking-wide text-navy-400">Days</p><p className="text-sm font-medium text-navy-800">{days}</p></div>
                        <div><p className="text-[11px] uppercase tracking-wide text-navy-400">{partner ? 'Paid to' : 'Km driven'}</p>
                          <p className="text-sm font-medium text-navy-800">{partner ? (w.partnerName ?? 'Partner') : k ? `${k.km.toLocaleString()} km` : 'Readings missing'}</p></div>
                      </div>
                      {!partner && row && (
                        <div className="text-sm rounded-lg bg-navy-50/60 px-2.5 py-1.5">
                          {line('Daily rent', `${w.days ?? 0} × ${rs(w.replacementRate ?? 0)}`, rs(row.ownerPayout))}
                          {!k ? line('Extra km', 'enter the readings to work it out') : kmDraft?.id === w.id ? (
                            <div className="py-1 space-y-1.5">
                              <p className="text-navy-600">Extra km <span className="text-navy-400">· {k.extra.toLocaleString()} km over the {k.included.toLocaleString()} km included</span></p>
                              <div className="grid grid-cols-2 sm:grid-cols-[120px_140px_auto] gap-2 items-end">
                                <label className="text-xs text-navy-500">Rate (Rs / km)
                                  <input className="input !py-1.5 mt-1" type="number" min="0" value={kmDraft.rate}
                                         onChange={(e) => setKmDraft({ ...kmDraft, rate: e.target.value, amount: String(Math.round(k.extra * (Number(e.target.value) || 0))) })} />
                                </label>
                                <label className="text-xs text-navy-500">Amount (Rs)
                                  <input className="input !py-1.5 mt-1" type="number" min="0" value={kmDraft.amount} onChange={(e) => setKmDraft({ ...kmDraft, amount: e.target.value })} />
                                </label>
                                <div className="flex gap-1.5 col-span-2 sm:col-span-1 pb-0.5">
                                  <button type="button" className="rounded-lg bg-navy-800 text-white px-2.5 py-1.5 text-xs font-semibold" onClick={() => saveKmEdit(w)}>Save</button>
                                  <button type="button" className="rounded-lg border border-navy-200 px-2.5 py-1.5 text-xs font-semibold text-navy-700" onClick={() => setKmDraft(null)}>Cancel</button>
                                </div>
                              </div>
                            </div>
                          ) : (
                            <div className="flex justify-between gap-3 py-0.5">
                              <span className="text-navy-600">Extra km <span className="text-navy-400">· {k.extra ? `${k.extra.toLocaleString()} km over the ${k.included.toLocaleString()} km included × ${rs(k.rate)}` : `within the ${k.included.toLocaleString()} km included`}{(kmRow ? kmRow.ownerPayout !== Math.round(k.extra * k.rate) : k.edited && k.amount !== Math.round(k.extra * k.rate)) ? ' · amount changed' : ''}</span>
                                {isAdmin && kmRow?.status !== 'Paid' && (
                                  <button type="button" aria-label="Edit the extra km amount" className="ml-2 text-xs font-semibold text-sky-700 hover:underline"
                                          onClick={() => setKmDraft({ id: w.id, rate: String(k.rate), amount: String(kmAmount) })}>Edit</button>
                                )}
                              </span>
                              <span className="text-navy-800 whitespace-nowrap">{rs(kmAmount)}</span>
                            </div>
                          )}
                          <div className="flex justify-between gap-3 pt-1 mt-1 border-t border-navy-100"><b className="text-navy-700">Owner gets</b><b className="text-navy-900">{rs(total)}</b></div>
                        </div>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-navy-50 pt-2">
                        {partner ? <span className="text-xs text-navy-500">Paid through the partner cost in the breakdown.</span>
                          : !row ? <span className="text-xs text-navy-500">The payout is worked out when the car comes back.</span>
                          : paid ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 text-emerald-800 px-2.5 py-1 text-xs font-semibold"><CheckCircle size={13} /> Owner paid</span>
                          : <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 text-amber-800 px-2.5 py-1 text-xs font-semibold"><Clock size={13} /> {rentPaid ? `Rent paid · extra km ${rs(unpaid)} not paid yet` : 'Owner not paid yet'}</span>}
                        {row && !paid && isAdmin && (
                          <button type="button" className="rounded-lg border border-navy-200 px-2.5 py-1 text-xs font-semibold text-navy-700 hover:bg-navy-50" onClick={markPaid}>Mark as paid</button>
                        )}
                      </div>
                      {!partner && k && kmAmount > 0 && !kmRow && <p className="text-xs text-navy-400">The extra km line is added to the owner's payouts when the rental completes.</p>}
                    </div>
                  );
                })}
                <p className="text-xs text-navy-500 flex gap-1.5"><Info size={13} className="mt-0.5 flex-shrink-0" />The customer pays the booking price for these days as usual — the owners are paid for their own days and km.</p>
              </div>
            )}

            {/* extra mileage */}
            <div className="rounded-xl bg-navy-50/60 p-3 space-y-2">
              <p className="text-sm font-semibold text-navy-700">Extra mileage</p>
              {!kmAlreadyCharged && !pickup && (
                <div className="text-sm text-navy-500">No odometer reading was saved at pickup — enter it from the agreement:
                  <KmReading small className="mt-1 sm:!w-72" placeholder="Odometer at pickup (km)" value={pickupKmIn} onChange={setPickupKmIn} meter={pickupMeterIn} onMeter={setPickupMeterIn} />
                </div>
              )}
              {trip?.endedInReplacement && (
                <p className="text-sm text-sky-800 bg-sky-50 rounded-lg px-2 py-1.5">The trip ended in the replacement — its km are counted from the breakdown readings. The odometer above is {vehicle?.vehicleNumber ?? 'the booked car'}'s, for its record only.</p>
              )}
              {trip && trip.legs.length > 1 && <UsagePhases trip={trip} includedKm={includedKm} bookingId={b.id} />}
              {!kmAlreadyCharged && gapSwaps.map((w) => <SwapReadingsFix key={w.id} w={w} />)}
              {!kmAlreadyCharged && swapGaps.length > 0 && (
                <label className="text-sm text-amber-900 flex items-start gap-1.5"><input type="checkbox" className="mt-0.5" checked={kmAck} onChange={(e) => setKmAck(e.target.checked)} />
                  The readings can't be found — complete without charging the km of the missing parts (add an estimate under Other charges if agreed with the customer).</label>
              )}
              {kmAlreadyCharged ? <p className="text-sm text-navy-500">Extra km is already on the bill.</p> : trip?.legs.some((l) => l.mismatch) ? (
                <p className="text-sm text-red-600">Readings from different meters ({trip.legs.filter((l) => l.mismatch).map((l) => `${l.car}: ${METER_LABEL[l.fromMeter ?? 'odo']} → ${METER_LABEL[l.toMeter ?? 'odo']}`).join('; ')}) — a phase needs both readings from the same meter. Correct the meter above or under the phase.</p>
              ) : trip?.legs.some((l) => l.wrong) ? (
                <p className="text-sm text-red-600">A reading is lower than the one before it ({trip.legs.filter((l) => l.wrong).map((l) => `${l.car}: ${l.part}`).join('; ')}) — check the numbers.</p>
              ) : driven === undefined ? (
                <p className="text-sm text-navy-500">{swapGaps.length ? 'The km can be worked out when the missing readings are entered.' : `Enter the odometer reading${!pickup ? 's' : ' above'} to work it out.`}</p>
              ) : !canPay ? (
                <p className="text-sm text-navy-700">Driven <b>{driven.toLocaleString()} km</b> · included {includedKm.toLocaleString()} km · <b>{extraKm.toLocaleString()} extra km</b>{extraKm > 0 ? ' — Finance adds the charge' : ''}</p>
              ) : (
                <>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-navy-700">
                  <label className="flex items-center gap-1.5"><input type="radio" checked={kmMode === 'rate'} onChange={() => setKmMode('rate')} /> Per km (rate × km)</label>
                  <label className="flex items-center gap-1.5"><input type="radio" checked={kmMode === 'amount'} onChange={() => setKmMode('amount')} /> One agreed amount for all the extra km</label>
                </div>
                {kmMode === 'amount' ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
                    <div className="text-sm text-navy-500">{byKm ? 'Km driven' : 'Extra km'}<p className="text-sm font-semibold text-navy-800 mt-1">{extraKm.toLocaleString()} km</p>{driven !== undefined && <p className="text-[11px] text-navy-400 leading-tight mt-0.5">{byKm ? 'charged per km — every km driven' : <>{driven.toLocaleString()} driven − {includedKm.toLocaleString()} free{noFreeKm ? ' (none on this trip)' : ` (${kmDays} day${kmDays === 1 ? '' : 's'} × ${(vehicle?.includedKmPerDay ?? 100).toLocaleString()})`}</>}</p>}</div>
                    <label className="text-sm text-navy-500">Amount for the km (Rs)
                      <input className="input !py-1.5 mt-1" type="number" min="0" step={500} placeholder={String(Math.round(extraKm * rate))} value={kmAmountIn} onChange={(e) => setKmAmountIn(e.target.value)} autoFocus />
                    </label>
                    <div className="text-sm text-navy-500">Charge<p className="text-sm font-semibold text-navy-800 mt-1">{rs(kmAmount)}</p>
                      {kmAmount > 0 && extraKm > 0 && <p className="text-[11px] text-navy-400">≈ {rs(Math.round(kmAmount / extraKm))}/km</p>}</div>
                    <label className="text-sm text-navy-700 flex items-center gap-1.5 pb-2"><input type="checkbox" checked={chargeKm} onChange={(e) => setChargeKm(e.target.checked)} /> Charge it</label>
                  </div>
                ) : (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 items-end">
                  <div className="text-sm text-navy-500">{byKm ? 'Km driven' : 'Extra km'}<p className="text-sm font-semibold text-navy-800 mt-1">{extraKm.toLocaleString()} km</p>{driven !== undefined && <p className="text-[11px] text-navy-400 leading-tight mt-0.5">{byKm ? 'charged per km — every km driven' : <>{driven.toLocaleString()} driven − {includedKm.toLocaleString()} free{noFreeKm ? ' (none on this trip)' : ` (${kmDays} day${kmDays === 1 ? '' : 's'} × ${(vehicle?.includedKmPerDay ?? 100).toLocaleString()})`}</>}</p>}</div>
                  <label className="text-sm text-navy-500">Free km
                    <input className="input !py-1.5 mt-1" type="number" min="0" step={50} placeholder="0" value={freeKmIn} onChange={(e) => setFreeKmIn(e.target.value)} />
                  </label>
                  <label className="text-sm text-navy-500">Rate (Rs / km)
                    <input className="input !py-1.5 mt-1" type="number" min="0" value={kmRate} onChange={(e) => setKmRate(e.target.value)} />
                  </label>
                  <div className="text-sm text-navy-500">Charge<p className="text-sm font-semibold text-navy-800 mt-1">{rs(billKm * rate)}</p>
                    {freeKm > 0 && <p className="text-[11px] text-navy-400">{billKm.toLocaleString()} km × {rs(rate)}</p>}</div>
                  <label className="text-sm text-navy-700 flex items-center gap-1.5 pb-2"><input type="checkbox" checked={chargeKm} onChange={(e) => setChargeKm(e.target.checked)} /> Charge it</label>
                </div>
                )}
                </>
              )}
              {canPay && kmMode === 'rate' && vehicle && rate !== (vehicle.extraKmRate ?? 50) && (
                <label className="text-sm text-navy-700 flex items-center gap-1.5"><input type="checkbox" checked={saveRate} onChange={(e) => setSaveRate(e.target.checked)} />
                  Save Rs {rate.toLocaleString()}/km as {vehicle.vehicleNumber}'s extra km rate (now Rs {(vehicle.extraKmRate ?? 50).toLocaleString()})</label>
              )}
            </div>

            {canPay && <>
            {/* other charges collected at return */}
            <div className="space-y-2">
              <p className="text-sm font-semibold text-navy-700">Other charges</p>
              {extras.map((x, i) => (
                <div key={i} className="grid grid-cols-[1fr_110px_auto] sm:grid-cols-[150px_120px_1fr_auto] gap-2 items-center">
                  <select className="input !py-1.5 text-sm" value={x.kind} onChange={(e) => setExtras((l) => l.map((y, j) => (j === i ? { ...y, kind: e.target.value as ChargeKind } : y)))}>
                    {EXTRA_KINDS.map((k) => <option key={k}>{k}</option>)}
                  </select>
                  <input className="input !py-1.5 text-sm" type="number" min="0" placeholder="Rs" value={x.amount} onChange={(e) => setExtras((l) => l.map((y, j) => (j === i ? { ...y, amount: e.target.value } : y)))} />
                  <input className="input !py-1.5 text-sm col-span-2 sm:col-span-1 order-last sm:order-none" placeholder="Details, e.g. fuel top-up 10 L" value={x.note} onChange={(e) => setExtras((l) => l.map((y, j) => (j === i ? { ...y, note: e.target.value } : y)))} />
                  <button type="button" onClick={() => setExtras((l) => l.filter((_, j) => j !== i))} className="p-1.5 text-navy-400 hover:text-red-600" aria-label="Remove charge"><Trash2 size={15} /></button>
                </div>
              ))}
              <button type="button" onClick={() => setExtras((l) => [...l, { kind: 'Fuel', amount: '', note: '' }])} className="text-sm font-semibold text-navy-600 hover:text-navy-900 inline-flex items-center gap-1"><Plus size={13} /> Add a charge (fuel, late return, damage…)</button>
            </div>

            {/* deductions: money off the bill — e.g. the customer paid for new tyres for the car */}
            <div className="space-y-2">
              <p className="text-sm font-semibold text-navy-700">Deductions</p>
              {deds.map((x, i) => {
                const set = (p: Partial<typeof x>) => setDeds((l) => l.map((y, j) => (j === i ? { ...y, ...p } : y)));
                return (
                  <div key={i} className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-2 space-y-1.5">
                    <div className="grid grid-cols-[1fr_110px_auto] sm:grid-cols-[150px_120px_1fr_auto] gap-2 items-center">
                      <select className="input !py-1.5 text-sm" value={x.kind} onChange={(e) => { const kind = e.target.value as DeductionKind; set({ kind, owner: kind !== 'Other' }); }}>
                        {DEDUCTION_KINDS.map((k) => <option key={k}>{k}</option>)}
                      </select>
                      <input className="input !py-1.5 text-sm" type="number" min="0" placeholder="Rs" value={x.amount} onChange={(e) => set({ amount: e.target.value })} />
                      <input className="input !py-1.5 text-sm col-span-2 sm:col-span-1 order-last sm:order-none" placeholder="What, e.g. 2 rear tyres — receipt from the tyre shop" value={x.note} onChange={(e) => set({ note: e.target.value })} />
                      <button type="button" onClick={() => setDeds((l) => l.filter((_, j) => j !== i))} className="p-1.5 text-navy-400 hover:text-red-600" aria-label="Remove deduction"><Trash2 size={15} /></button>
                    </div>
                    <label className="text-xs text-navy-700 flex items-start gap-1.5">
                      <input type="checkbox" className="mt-0.5" checked={x.owner} onChange={(e) => set({ owner: e.target.checked })} />
                      <span>Take it from {carOwner?.name ?? 'the owner'}'s payout — it was for {vehicle?.vehicleNumber ?? 'their car'}{!x.owner && <span className="text-navy-400"> (unticked: the company carries it)</span>}</span>
                    </label>
                  </div>
                );
              })}
              <button type="button" onClick={() => setDeds((l) => [...l, { kind: 'Tyres', amount: '', note: '', owner: true }])} className="text-sm font-semibold text-emerald-700 hover:text-emerald-900 inline-flex items-center gap-1"><Plus size={13} /> Add a deduction (tyres, parts the customer paid for…)</button>
            </div>

            {/* deposit */}
            {held > 0 && (
              <div className="rounded-xl bg-amber-50/70 p-3 space-y-2">
                <p className="text-sm font-semibold text-amber-900">Security deposit {rs(held)} — settled now</p>
                <p className="text-xs text-amber-800 -mt-1">The trip is ending, so the deposit can't stay with the company: it pays the bill, part is kept (with a reason), and the rest goes back to the customer.</p>
                {b.depositType === 'cash' && dueNow > 0 && (
                  <label className="text-sm text-amber-900 flex items-start gap-1.5">
                    <input type="checkbox" className="mt-0.5" checked={depForBill} onChange={(e) => { setDepForBill(e.target.checked); setCollect(null); }} />
                    <span>Use the deposit to pay the bill — <b>{rs(Math.min(depFree, dueNow))}</b> of the {rs(dueNow)} balance{dueNow > depFree ? `; the customer pays the other ${rs(dueNow - depFree)}` : depFree > dueNow ? `; ${rs(depFree - dueNow)} of the deposit is left` : ''}</span>
                  </label>
                )}
                {settleDep && (
                  <div className="grid grid-cols-1 sm:grid-cols-[140px_1fr] gap-2">
                    <label className="text-sm text-navy-500">Keep (Rs)<input className="input !py-1.5 mt-1" type="number" min="0" max={held} value={depKeep} placeholder="0" onChange={(e) => setDepKeep(e.target.value)} /></label>
                    <label className="text-sm text-navy-500">{keep > 0 ? 'Why is part kept? *' : 'Note'}<input className="input !py-1.5 mt-1" value={depNote} onChange={(e) => setDepNote(e.target.value)} /></label>
                    <p className="text-sm text-amber-900 sm:col-span-2">Return {rs(Math.max(0, held - keep - depApplied))} to the customer{keep > 0 ? `, keep ${rs(keep)}` : ''}{depApplied > 0 ? `, ${rs(depApplied)} pays the bill` : ''}.</p>
                  </div>
                )}
              </div>
            )}

            {/* the company's commission and the owner's share, on the final bill */}
            {b.companyShareType && !b.exchanges?.length && (
              <div className="rounded-xl border border-navy-100 p-3 text-sm space-y-1">
                <p className="text-sm font-semibold text-navy-700">Company commission · on the final bill</p>
                <div className="flex justify-between"><span className="text-navy-500">Rent{earlyCut || rentChange ? ' (as it ends up)' : ''}</span><span>{rs(finalRent)}</span></div>
                {shareBase - finalRent + (b.discount ?? 0) > 0 && <div className="flex justify-between"><span className="text-navy-500">+ Extra km &amp; other charges</span><span>{rs(shareBase - finalRent + (b.discount ?? 0))}</span></div>}
                {(b.discount ?? 0) > 0 && <div className="flex justify-between"><span className="text-navy-500">− Discount</span><span>− {rs(b.discount ?? 0)}</span></div>}
                <div className="flex justify-between border-t border-navy-100 pt-1"><span className="text-navy-600">Income to share</span><b>{rs(shareBase)}</b></div>
                <p className="text-xs font-semibold text-navy-700 pt-2">How does the company take its commission on this trip?</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <CoCard n={1} active={coOpt === 'booked'} onPick={() => setCoOpt('booked')} amount={cutFor('booked')}
                    title={agreed ? "Owner's agreed rate" : 'Company rate'}
                    sub={agreed ? `Agreed with ${ownerName}: ${shareSummary(agreed)}${agreedDiffers ? ` (the booking had ${methodText(b)})` : ''}` : `On the booking: ${methodText(b)}`} />
                  <CoCard n={2} active={coOpt === 'percent'} onPick={() => setCoOpt('percent')} amount={cutFor('percent')}
                    title="Custom % for this trip" sub="A percentage of the whole final bill">
                    <span className="flex items-center gap-1.5">
                      <input className="input !py-1 !w-20 text-sm" type="number" min={0} max={100} step={0.5} value={coPct}
                             onFocus={() => setCoOpt('percent')} onChange={(e) => { setCoOpt('percent'); setCoPct(e.target.value); }} />
                      <span className="text-navy-500">% of {rs(shareBase)}</span></span>
                  </CoCard>
                  <CoCard n={3} active={coOpt === 'amount'} onPick={() => setCoOpt('amount')} amount={coAmt.trim() === '' ? null : cutFor('amount')}
                    title="Custom amount" sub="One amount for the whole trip">
                    <span className="flex items-center gap-1.5"><span className="text-navy-500">Rs</span>
                      <input className="input !py-1 !w-28 text-sm" type="number" min={0} step={100} value={coAmt} placeholder={String(cutFor('booked'))}
                             onFocus={() => setCoOpt('amount')} onChange={(e) => { setCoOpt('amount'); setCoAmt(e.target.value); }} /></span>
                  </CoCard>
                  <CoCard n={4} active={coOpt === 'perday'} onPick={() => setCoOpt('perday')} amount={cutFor('perday')}
                    title="Per day + part of the extra km" sub={kmCharge > 0 ? 'Rs per day of rent, and Rs per extra km charged' : 'Rs per day of rent (no extra km on this trip)'}>
                    <span className="grid gap-1.5">
                      <span className="flex items-center gap-1.5"><span className="text-navy-500">Rs</span>
                        <input className="input !py-1 !w-24 text-sm" type="number" min={0} step={100} value={coDay}
                               onFocus={() => setCoOpt('perday')} onChange={(e) => { setCoOpt('perday'); setCoDay(e.target.value); }} />
                        <span className="text-navy-500">a day × {shareDays} = {rs(coDayN * shareDays)}</span></span>
                      {kmCharge > 0 && (
                        <span className="flex items-center gap-1.5"><span className="text-navy-500">Rs</span>
                          <input className="input !py-1 !w-24 text-sm placeholder:text-navy-800" type="number" min={0} step={1} value={kmCo} placeholder={String(kmCoDefault)} title="Suggested: the same part of each km as of each day"
                                 onFocus={() => setCoOpt('perday')} onChange={(e) => { setCoOpt('perday'); setKmCo(e.target.value); }} />
                          <span className="text-navy-500">a km × {(kmMode === 'amount' ? extraKm : billKm).toLocaleString()} km = {rs(Math.min(kmCharge, Math.round(kmCoRate * (kmMode === 'amount' ? extraKm : billKm))))}</span></span>
                      )}
                      {kmCharge > 0 && kmMode === 'rate' && rate > 0 && <span className="text-[11px] text-navy-400">Customer pays Rs {rate}/km → company Rs {kmCoRate}, owner Rs {Math.max(0, rate - kmCoRate)}</span>}
                    </span>
                  </CoCard>
                </div>
                <button type="button" onClick={() => setCoOpt(coOpt === 'none' ? 'booked' : 'none')}
                        className={`text-xs underline ${coOpt === 'none' ? 'text-red-700 font-semibold' : 'text-navy-400 hover:text-navy-700'}`}>
                  {coOpt === 'none' ? 'No commission on this trip — click to undo' : 'No commission on this trip'}</button>

                {/* the split, plainly */}
                <div className="rounded-xl bg-navy-50/70 p-3 mt-1 space-y-2">
                  <div className="flex h-2.5 rounded-full overflow-hidden bg-emerald-200">
                    <div className="bg-navy-800" style={{ width: `${shareBase > 0 ? Math.min(100, (companyCut / shareBase) * 100) : 0}%` }} />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div><p className="text-[11px] text-navy-500">Company{shareBase > 0 ? ` · ${Math.round((companyCut / shareBase) * 1000) / 10}%` : ''}</p><p className="text-lg font-bold text-navy-900">{rs(companyCut)}</p></div>
                    <div className="text-right"><p className="text-[11px] text-emerald-700">{carOwner?.name ?? 'Owner'}</p><p className="text-lg font-bold text-emerald-800">{rs(shareBase - companyCut)}</p></div>
                  </div>
                  <p className="text-xs text-navy-500">{shareWorking(shareB, shareBase) ?? 'No commission'}</p>
                  {ownerDeds > 0 && <p className="text-xs text-navy-500">The owner also pays for the parts deducted above: − {rs(ownerDeds)}</p>}
                </div>
              </div>
            )}

            {/* totals and payment collected now */}
            <div className="rounded-xl bg-navy-800 text-white p-3 space-y-2">
              {drvFee > 0 && <div className="flex justify-between text-sm"><span className="opacity-70">Driver fee · {driver?.name ?? 'driver'}</span><b>+ {rs(drvFee)}</b></div>}
              {dedTotal > 0 && <div className="flex justify-between text-sm"><span className="opacity-70">Deductions</span><b className="text-emerald-300">− {rs(dedTotal)}</b></div>}
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="opacity-70">Discount now (Rs){(b.discount ?? 0) > 0 && <span className="text-[11px]"> · Rs {(b.discount ?? 0).toLocaleString()} already given</span>}</span>
                <input className="input !py-1 !w-28 text-right text-navy-900" type="number" min="0" placeholder="0" value={discIn} onChange={(e) => { setDiscIn(e.target.value); setCollect(null); }} />
              </div>
              <div className="flex justify-between text-sm"><span className="opacity-70">Final bill</span><b>{rs(newBill)}</b></div>
              <div className="flex justify-between text-sm"><span className="opacity-70">Balance before payment</span><b>{rs(dueNow)}</b></div>
              {depApplied > 0 && <div className="flex justify-between text-sm"><span className="opacity-70">Paid from the deposit</span><b className="text-amber-200">− {rs(depApplied)}</b></div>}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                <label className="text-xs opacity-80">{depApplied > 0 ? 'Customer pays now (Rs)' : 'Collected now (Rs)'}
                  <input className="input !py-1.5 mt-1 text-navy-900" type="number" min="0" value={collect ?? String(Math.max(0, dueNow - depApplied))} onChange={(e) => setCollect(e.target.value)} />
                </label>
                <label className="text-xs opacity-80">Method
                  <select className="input !py-1.5 mt-1 text-navy-900" value={method} onChange={(e) => setMethod(e.target.value)}>{METHODS.map((m) => <option key={m}>{m}</option>)}</select>
                </label>
                <label className="text-xs opacity-80">Receipt no.
                  <input className="input !py-1.5 mt-1 text-navy-900" value={receiptNo} onChange={(e) => setReceiptNo(e.target.value)} />
                </label>
              </div>
              {collect !== null && collectAmt > 0 && collectAmt < Math.max(0, dueNow - depApplied) && (
                <button type="button" className="text-xs underline text-amber-200 text-left"
                        onClick={() => { const gap = Math.max(0, dueNow - depApplied) - collectAmt; setDiscIn(String(discNow + gap)); setCollect(null); }}>
                  The customer pays {rs(collectAmt)} — give the {rs(Math.max(0, dueNow - depApplied) - collectAmt)} difference as a discount
                </button>
              )}
              {refundDue > 0 && (
                <label className="flex items-center justify-between gap-2 text-sm text-sky-200">
                  <span className="flex items-center gap-2"><input type="checkbox" checked={refundNow} onChange={(e) => setRefundNow(e.target.checked)} /> Refund the overpayment now</span>
                  <b>{rs(refundDue)}</b>
                </label>
              )}
              <div className="flex justify-between text-sm pt-1 border-t border-white/15">
                <span className="opacity-70">Still owed after this</span>
                <b className={remaining > 0 ? 'text-amber-300' : 'text-emerald-300'}>{remaining > 0 ? rs(remaining) : 'Paid in full'}</b>
              </div>
            </div>
            </>}

            {/* recovered with money still owed: credit or bad debt */}
            {recover && remaining > 0 && (
              <div className={`rounded-xl border p-3 space-y-2.5 ${owedAs ? 'border-navy-100' : 'border-amber-300 bg-amber-50/60'}`}>
                <p className="text-sm font-semibold text-navy-800">{rs(remaining)} is still owed — what happens to it? *</p>
                <label className={`flex items-start gap-2.5 rounded-lg border p-2.5 cursor-pointer ${owedAs === 'credit' ? 'border-navy-800 bg-white' : 'border-navy-100 bg-white/70'}`}>
                  <input type="radio" className="mt-1" checked={owedAs === 'credit'} onChange={() => setOwedAs('credit')} />
                  <span className="text-sm"><b className="text-navy-800">Keep it as credit</b> — the customer still owes {rs(remaining)}. It's listed on the Credit page to follow up, send reminders and mark settled when paid.</span>
                </label>
                <label className={`flex items-start gap-2.5 rounded-lg border p-2.5 cursor-pointer ${owedAs === 'writeoff' ? 'border-red-500 bg-white' : 'border-navy-100 bg-white/70'}`}>
                  <input type="radio" className="mt-1" checked={owedAs === 'writeoff'} onChange={() => setOwedAs('writeoff')} />
                  <span className="text-sm"><b className="text-red-700">Write it off as bad debt</b> — it can't be recovered. It's recorded on the booking and counted as bad debt on the dashboard; it's no longer chased on the Credit page.</span>
                </label>
                {owedAs === 'writeoff' && (
                  <div className="grid grid-cols-1 sm:grid-cols-[160px_1fr] gap-2 pl-1">
                    <label className="text-xs text-navy-500">Amount written off (Rs)
                      <input className="input !py-1.5 mt-1" type="number" min="0" max={remaining} placeholder={String(remaining)} value={writeOffIn} onChange={(e) => setWriteOffIn(e.target.value)} />
                    </label>
                    <label className="text-xs text-navy-500">Why it can't be recovered *
                      <input className="input !py-1.5 mt-1" value={writeOffWhy} onChange={(e) => setWriteOffWhy(e.target.value)} placeholder="e.g. Customer untraceable, false NIC — police complaint made" />
                    </label>
                    {creditLeft > 0 && <p className="text-xs text-navy-600 sm:col-span-2">{rs(writeOff)} written off · the other <b>{rs(creditLeft)}</b> is kept as credit.</p>}
                  </div>
                )}
              </div>
            )}
          </section>
        )}
        </div>

        {error && <p className="text-sm text-red-600 bg-red-50 rounded-xl px-3 py-2 flex gap-2"><AlertCircle size={15} className="mt-0.5 flex-shrink-0" />{error}</p>}

        {/* always visible, however long the form is */}
        <div className="sticky bottom-0 -mx-5 -mb-5 px-5 py-3 bg-white/95 backdrop-blur border-t border-navy-100 flex flex-wrap items-center justify-end gap-2">
          {isReturn && canPay && <label className="text-xs text-navy-700 flex items-center gap-1.5 mr-auto"><input type="checkbox" checked={invoice} onChange={(e) => setInvoice(e.target.checked)} /> {recover ? 'Open the statement of what is owed (print or save as PDF)' : 'Open the invoice after completing (print or save as PDF)'}</label>}
          <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
          <button type="button" onClick={save} disabled={uploading}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 ${kind === 'pickup' ? 'bg-navy-800 hover:bg-navy-700' : recover ? 'bg-red-600 hover:bg-red-700' : 'bg-emerald-600 hover:bg-emerald-700'}`}>
            {kind === 'pickup' ? <><PlayCircle size={15} /> Start rental</> : recover ? <><ShieldAlert size={15} /> Record recovery{invoice ? ' & statement' : ''}</>
              : billMode ? <><CheckCircle size={15} /> Complete the bill &amp; send it to the customer</>
              : !canPay ? <><CheckCircle size={15} /> Save the return</>
              : <><CheckCircle size={15} /> Complete rental{invoice ? ' & invoice' : ''}</>}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** A folded section of the form. Mounted on first open and then only hidden, so a signature or typed text survives folding. */
function Fold({ title, hint, warn, children }: { title: string; hint?: string; warn?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(false);
  return (
    <div className="rounded-xl border border-navy-100">
      <button type="button" aria-expanded={open} onClick={() => { setOpen((o) => !o); setSeen(true); }}
              className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left rounded-xl hover:bg-navy-50/60">
        <span className="text-sm font-semibold text-navy-800">{title}</span>
        <span className="flex items-center gap-2 text-xs">
          {hint && <span className={warn ? 'text-red-600 font-medium' : 'text-navy-400'}>{hint}</span>}
          <ChevronDown size={16} className={`text-navy-400 transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>
      {seen && <div className={open ? 'px-3 pb-3' : 'hidden'}>{children}</div>}
    </div>
  );
}

/** Why no money was taken at the pickup while the bill isn't paid in full — a reason is needed to start the rental */
const NO_PAY_REASONS = ['Customer pays at the return', 'Pay later — credit agreed', 'Company / monthly invoice', 'Paying by bank transfer — not received yet', 'Paid to the owner directly', 'Other'];
function NoPayReason({ why, setWhy, other, setOther, due }: { why: string; setWhy: (v: string) => void; other: string; setOther: (v: string) => void; due: number }) {
  return (
    <div className="rounded-lg bg-amber-50 border border-amber-100 px-2.5 py-2 space-y-1.5">
      <p className="text-xs text-amber-900"><b>No payment taken</b> and {rs(due)} is still due — why? <span className="text-amber-700">(needed to start the rental)</span></p>
      <div className="flex flex-wrap gap-2">
        <select className="input !py-1.5 !w-auto text-sm" value={why} onChange={(e) => setWhy(e.target.value)} aria-label="Why no payment at the pickup">
          <option value="">Choose the reason…</option>{NO_PAY_REASONS.map((r) => <option key={r}>{r}</option>)}
        </select>
        {why === 'Other' && <input className="input !py-1.5 flex-1 min-w-[12rem] text-sm" value={other} placeholder="Say why" onChange={(e) => setOther(e.target.value)} />}
      </div>
    </div>
  );
}
