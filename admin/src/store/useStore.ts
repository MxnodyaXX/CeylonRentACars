import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { AppState, Vehicle, Owner, Booking, Inquiry, Expense, Driver, Notification, Commission, VehicleHandover, Customer, ProcessDraft, ActivityEntry, PaymentEntry, PaymentKind, ExtraCharge, VehicleExchange, HandoverChecklist, PayoutAdjustment, PaymentReport } from '../types';
import { sampleData } from '../data/sampleData';
import { supabaseEnabled } from '../lib/supabase';
import { db, dbFetchAll } from '../lib/db';
import { resolveReferralFee } from '../lib/referral';
import { companyShareOf, setVehicleLookup, shareBaseOf } from '../lib/companyShare';
import { blocksAvailability, bookingStartMs, bookingEndMs, rangesOverlap } from '../lib/availability';
import { carNow, legsOf, mainCommission, payoutRowFor, pendingStartCar, planMoney, previewExchange } from '../lib/exchange';
import { applyPlan, currentParts, planProblems, planText, samePlan, writeOrder, type CarPart } from '../lib/carPlan';
import { bookingNo } from '../lib/bookingRecord';
import { sendSms, smsTemplates, ADMIN_PHONE } from '../lib/sms';
import { isTransferMethod } from '../lib/smsTemplates';
import { fixedTermsOn } from '../lib/ownerTerms';
import { toast } from './useToast';
import { isOutOfUse, outOfUseText } from '../lib/vehicleStatus';

// One clear message (not one per row) when the website columns are missing in Supabase
let lastListingErrorAt = 0;
function notifyListingError(message: string) {
  if (Date.now() - lastListingErrorAt < 4000) return;
  lastListingErrorAt = Date.now();
  if (/web_(featured|order|category|badge|location|price)/.test(message)) {
    toast.error(
      'Website setup not finished',
      'Run admin/supabase/website.sql in the Supabase SQL Editor once, then try again.',
    );
  } else {
    toast.error('Could not update the website listing', message);
  }
}
import { useAuthStore } from './useAuthStore';
import cab1234Img from '../data/CAB-1234.png';
import { METER_LABEL, kmWithMeter, meterOf } from '../lib/tripKm';
import { SHOP_PAID_METHOD, bookingCredit, bookingDue, creditParts } from '../lib/credit';
import { withoutOlder } from '../lib/recordsFrom';
import { depositHeld, openingPayments, priceBreakdown, rs } from '../lib/bookingRecord';
import { isBillPending } from '../lib/billing';
import { kickAlerts } from '../lib/push';
import { reportError } from '../lib/errorReport';

const uid = () => Math.random().toString(36).slice(2, 10);
const now = () => new Date().toISOString();

/**
 * A vehicle under maintenance (e.g. a breakdown hold) stays there: bookings starting, ending or being
 * cancelled never move it back. Only an explicit admin action does (Breakdown → Mark vehicle as ready,
 * or Vehicles → status when there is no breakdown hold).
 */
/**
 * Breakdown vehicle swaps live in the breakdown store (breakdown_vehicle_swaps). It registers these
 * so bookings respect them: a replacement that is out is busy, and a booking with an active swap
 * can't be exchanged or finished until the swap is closed.
 */
export const breakdownHooks: {
  vehicleBusy?: (vehicleId: string, startMs: number, endMs: number) => boolean;
  /** Which breakdown keeps the car busy — for explaining a "not available" to staff. */
  busyWith?: (vehicleId: string, startMs: number, endMs: number) => { booking: Booking; ref: string; fromMs: number; untilMs: number } | null;
  activeSwapNote?: (bookingId: string) => string | null;
} = {};

/** Why a car can't take these dates — the same rules as isVehicleAvailable, but saying which one hit. */
export type UnavailableReason =
  | { kind: 'maintenance'; status: Vehicle['status'] }   // out of use: Maintenance / Service / Not available
  | { kind: 'breakdown'; booking: Booking; ref: string; fromMs: number; untilMs: number }
  | { kind: 'booking'; booking: Booking; fromMs: number; untilMs: number; viaExchange: boolean };

export function unavailableReason(vehicleId: string, startDate: string, endDate: string, startTime?: string, endTime?: string): UnavailableReason | null {
  const { bookings, vehicles } = useStore.getState();
  const out = vehicles.find((v) => v.id === vehicleId)?.status;
  if (isOutOfUse(out)) return { kind: 'maintenance', status: out! };
  const candStart = bookingStartMs({ startDate, startTime });
  const candEnd   = bookingEndMs({ endDate, endTime });
  for (const b of bookings) {
    if (!blocksAvailability(b)) continue;
    for (const leg of legsOf(b)) {
      if (leg.vehicleId !== vehicleId) continue;
      const fromMs  = leg.from  ? new Date(leg.from).getTime()  : bookingStartMs(b);
      const untilMs = leg.until ? new Date(leg.until).getTime() : bookingEndMs(b);
      if (rangesOverlap(candStart, candEnd, fromMs, untilMs)) return { kind: 'booking', booking: b, fromMs, untilMs, viaExchange: b.vehicleId !== vehicleId || legsOf(b).length > 1 };
    }
  }
  const bd = breakdownHooks.busyWith?.(vehicleId, candStart, candEnd);
  return bd ? { kind: 'breakdown', ...bd } : null;
}

/** An owner recording a booking themselves: their own customer (they keep seeing the full details — lib/ownerPrivacy) */
const enteredByMe = (): Partial<Booking> => {
  const me = useAuthStore.getState().currentUser;
  return me?.role === 'owner' && me.ownerId ? { enteredByOwner: me.ownerId } : {};
};
/** a car taken out of use by hand (Maintenance / Service / Not available) stays so until it is set back to Available */
const keepMaintenance = (vehicleId: string, next: Vehicle['status']): Vehicle['status'] => {
  const cur = useStore.getState().vehicles.find((v) => v.id === vehicleId)?.status;
  return isOutOfUse(cur) ? cur! : next;
};
/** Owners' totals rebuilt from their commission rows (the record of what they earn) — as "Recalculate statistics" does */
function ownerTotalsFor(ownerIds: (string | undefined)[], commissions: Commission[], bookings: Booking[], owners: Owner[]) {
  const liveIds = new Set(bookings.filter((v) => v.status !== 'Cancelled').map((v) => v.id));
  const out: Record<string, Partial<Owner>> = {};
  new Set(ownerIds.filter(Boolean) as string[]).forEach((oid) => {
    const mine = commissions.filter((c) => c.ownerId === oid && liveIds.has(c.bookingId));
    const name = owners.find((o) => o.id === oid)?.name.trim().toLowerCase();
    const referrals = bookings.filter((v) => liveIds.has(v.id) && (v.referralFee ?? 0) > 0 && v.referral && v.referral.trim().toLowerCase() === name);
    out[oid] = {
      totalEarnings: mine.reduce((sum, c) => sum + c.ownerPayout, 0) + referrals.reduce((sum, v) => sum + (v.referralFee ?? 0), 0),
      pendingPayout: mine.filter((c) => c.status !== 'Paid').reduce((sum, c) => sum + c.ownerPayout, 0)
        + referrals.filter((v) => !v.referralPaid).reduce((sum, v) => sum + (v.referralFee ?? 0), 0),
    };
  });
  return out;
}
const underMaintenance = (vehicleId: string) => isOutOfUse(useStore.getState().vehicles.find((v) => v.id === vehicleId)?.status);
// One toast per distinct error, not one per row (e.g. "mark all read" on 40 notifications)
let lastDbError = { msg: '', at: 0 };
export function reportDbError(err: unknown, what = 'Failed to save changes to the database.') {
  const msg = (err as { message?: string })?.message ?? String(err);
  console.error('[db]', msg, err);
  reportError(err, 'database', what || undefined);
  if (msg === lastDbError.msg && Date.now() - lastDbError.at < 4000) return;
  lastDbError = { msg, at: Date.now() };
  const missingColumn = /column .* does not exist|could not find the .* column|schema cache/i.test(msg);
  toast.error('Not saved to the database', missingColumn
    ? `${what} The database is missing a new column — run admin/supabase/fix-missing-columns.sql in Supabase. (${msg})`.trim()
    : `${what} ${msg}`.trim());
}
/** Throws Supabase's { error } result so it can be caught — Supabase never rejects on its own */
export const ok = (r: unknown) => {
  const e = (r as { error?: unknown } | null | undefined)?.error;
  if (e) throw e;
  return r;
};
// Supabase returns PromiseLike (not full Promise), so wrap in Promise.resolve for .catch support
const sync = (fn: () => PromiseLike<unknown>) => {
  if (supabaseEnabled) {
    Promise.resolve(fn()).then(ok).then(() => kickAlerts()).catch((err) => reportDbError(err, ''));
  }
};

/**
 * Save a change to a booking's cars (planned start cars / their changes) and make the money follow:
 * one commission row per car part (the last part is the main row), vehicle revenue and owners' totals.
 * Refuses when a row whose amount would change is already marked paid.
 */
function commitLegs(b: Booking, bookingChanges: Partial<Booking>, extra: { vehicles?: Record<string, Partial<Vehicle>>; handovers?: VehicleHandover[];
  /** only check that it can be saved */ dryRun?: boolean; /** the booking row is already in the database */ bookingSaved?: boolean } = {}): string | null {
  const s = useStore.getState();
  const next: Booking = { ...b, ...bookingChanges };
  const before = legsOf(b), after = legsOf(next);
  const ownerOf = (vid: string) => s.vehicles.find((v) => v.id === vid)?.ownerId ?? '';
  const comm = mainCommission(s.commissions, b);
  const updates: Record<string, Partial<Commission>> = {};
  const inserts: Commission[] = [];
  const owners = new Set<string>();
  for (let i = 0; i < after.length; i++) {
    const l = after[i];
    const isMain = i === after.length - 1;
    if (!l.vehicleId) continue;                        // a car not chosen yet earns nothing
    const id = isMain ? comm?.id : l.commissionId;
    const row = id ? s.commissions.find((c) => c.id === id) : undefined;
    const vals = { vehicleId: l.vehicleId, ownerId: ownerOf(l.vehicleId), totalIncome: l.revenue, ownerPayout: l.payout };
    owners.add(vals.ownerId);
    if (row) {
      if (row.totalIncome === vals.totalIncome && row.ownerPayout === vals.ownerPayout && row.vehicleId === vals.vehicleId) continue;
      if (row.status === 'Paid') return 'An owner payout on this booking is already marked paid — change it in Commissions first.';
      updates[row.id] = vals; owners.add(row.ownerId);
    } else {
      inserts.push({ id: isMain ? uid() : l.commissionId!, bookingId: b.id, referral: b.referral ?? 'Direct', commissionRate: 0, commissionAmount: 0,
        coordinatorFee: isMain ? b.referralFee ?? 0 : 0, status: 'Pending', createdAt: now(), ...vals });
    }
  }
  // parts that are gone (a removed plan): their rows are kept at nothing — rows are never deleted
  const kept = new Set(after.map((l) => l.commissionId).filter(Boolean));
  for (const l of before) {
    if (!l.commissionId || kept.has(l.commissionId)) continue;
    const row = s.commissions.find((c) => c.id === l.commissionId);
    if (!row || (!row.totalIncome && !row.ownerPayout)) continue;
    if (row.status === 'Paid') return 'An owner payout on this booking is already marked paid — change it in Commissions first.';
    updates[row.id] = { totalIncome: 0, ownerPayout: 0 }; owners.add(row.ownerId);
  }
  if (extra.dryRun) return null;
  const commissions = [...s.commissions.map((c) => (updates[c.id] ? { ...c, ...updates[c.id] } : c)), ...inserts];
  const bookingsAfter = s.bookings.map((v) => (v.id === b.id ? next : v));
  const ownerUpdates = ownerTotalsFor([...owners], commissions, bookingsAfter, s.owners);

  // vehicles: revenue follows each car's share; a car new to the booking counts one more rental
  const sum = (legs: typeof after) => legs.reduce<Record<string, number>>((m, l) => { if (l.vehicleId) m[l.vehicleId] = (m[l.vehicleId] ?? 0) + l.revenue; return m; }, {});
  const rb = sum(before), ra = sum(after);
  const vUpd: Record<string, Partial<Vehicle>> = {};
  new Set([...Object.keys(rb), ...Object.keys(ra)]).forEach((vid) => {
    const v = s.vehicles.find((y) => y.id === vid);
    if (!v) return;
    const dRev = (ra[vid] ?? 0) - (rb[vid] ?? 0);
    const dCount = (vid in ra ? 1 : 0) - (vid in rb ? 1 : 0);
    if (dRev || dCount) vUpd[vid] = { ...(dRev ? { revenue: Math.max(0, v.revenue + dRev) } : {}), ...(dCount ? { rentCount: Math.max(0, v.rentCount + dCount) } : {}) };
  });
  Object.entries(extra.vehicles ?? {}).forEach(([vid, u]) => { vUpd[vid] = { ...(vUpd[vid] ?? {}), ...u }; });

  useStore.setState((st) => ({
    bookings: st.bookings.map((v) => (v.id === b.id ? { ...v, ...bookingChanges } : v)),
    commissions: [...st.commissions.map((c) => (updates[c.id] ? { ...c, ...updates[c.id] } : c)), ...inserts],
    vehicles: st.vehicles.map((v) => (vUpd[v.id] ? { ...v, ...vUpd[v.id] } : v)),
    owners: st.owners.map((o) => (ownerUpdates[o.id] ? { ...o, ...ownerUpdates[o.id] } : o)),
    handovers: extra.handovers?.length ? [...st.handovers, ...extra.handovers] : st.handovers,
  }));
  if (!extra.bookingSaved) sync(() => db.updateBooking(b.id, bookingChanges));
  Object.entries(updates).forEach(([id, u]) => sync(() => db.updateCommission(id, u)));
  inserts.forEach((c) => sync(() => db.insertCommission(c)));
  Object.entries(vUpd).forEach(([vid, u]) => sync(() => db.updateVehicle(vid, u)));
  Object.entries(ownerUpdates).forEach(([oid, u]) => sync(() => db.updateOwner(oid, u)));
  (extra.handovers ?? []).forEach((h) => sync(() => db.insertHandover(h)));
  return null;
}

/*
 * "Rental completed" text to the customer, whichever way the booking is completed (Complete rental form,
 * Edit booking → Completed, Handovers page). Sent a few seconds later, so a payment taken in the same save is
 * already in the balance. Not for a recovered car, a trip that ended over a week ago (tidying up old
 * records mustn't text old customers), or a booking already texted (its History says so).
 */
export const COMPLETED_TEXT_NOTE = 'Rental completed text sent to the customer';
export const RETURN_TEXT_NOTE = 'Vehicle received text sent to the customer';
const completedTexted = new Set<string>();
const receivedTexted = new Set<string>();
/** the final bill goes out once a rental is completed and its bill is done (not while Finance still has to finish it) */
/**  recentOnly: only for a trip that ended in the last week — when a booking is set to Completed by hand (Edit booking,
 *  tidying up old records). The return form and a completed bill always text: the car really just came in. */
export function shouldTextCompleted(b: Booking, today = new Date(), recentOnly = true): boolean {
  if (b.status !== 'Completed' || b.checklists?.return?.recovery || isBillPending(b)) return false;
  if ((b.activity ?? []).some((a) => a.text.startsWith(COMPLETED_TEXT_NOTE))) return false;
  return !recentOnly || endedThisWeek(b, today);
}
const endedThisWeek = (b: Booking, today = new Date()) => {
  const weekAgo = new Date(today.getTime() - 7 * 864e5).toLocaleDateString('en-CA');
  return (b.endDate ?? '') >= weekAgo || (b.returnAt ?? '').slice(0, 10) >= weekAgo;
};
const carName = (id: string) => { const v = useStore.getState().vehicles.find((x) => x.id === id); return v ? `${v.brand} ${v.model} (${v.vehicleNumber})` : 'your vehicle'; };
const optInOf = (phone: string) => useStore.getState().customers.find((c) => c.phone === phone)?.smsOptIn;

/** the final bill to the customer — with a link to the invoice PDF when it can be made.
 *  force: sent by hand from the booking (also again) — only a bill still pending or a recovered car are refused */
async function sendFinalBill(id: string, opts: { recentOnly?: boolean; force?: boolean } = {}) {
  const st = useStore.getState();
  const b = st.bookings.find((x) => x.id === id);
  if (!b) return false;
  if (opts.force ? (b.status !== 'Completed' || isBillPending(b) || !!b.checklists?.return?.recovery) : !shouldTextCompleted(b, new Date(), opts.recentOnly ?? true)) {
    // set to Completed by hand for a trip that ended a while ago: say so, rather than skip it without a word
    if (!opts.force && shouldTextCompleted(b, new Date(), false)) {
      toast.info('No text sent to the customer', 'This trip ended over a week ago. To send the final bill anyway: the booking → Payments → "Text the final bill".');
    }
    return false;
  }
  const v = st.vehicles.find((x) => x.id === b.vehicleId);
  const p = priceBreakdown(b, v);
  const invoice = supabaseEnabled ? await import('../lib/printInvoice').then((m) => m.invoicePdfLink(b, v)).catch(() => null) : null;
  const ok = await sendSms(b.customerPhone, finalBillText(b, invoice ?? undefined),
    { category: 'rentalCompleted', role: 'customer', relatedId: id, optIn: optInOf(b.customerPhone), transactional: true });
  if (ok) useStore.getState().logBookingActivity(id, { by: 'System', type: 'Message', text: `${COMPLETED_TEXT_NOTE}: final bill ${rs(p.bill)}${p.due > 0 ? `, balance ${rs(p.due)}` : ', paid in full'}${invoice ? ', with the invoice link' : ''}` });
  return ok;
}
/** "Text the final bill" on a booking: sent now, also again */
export const textFinalBillNow = (id: string) => sendFinalBill(id, { force: true });
/** a few seconds after the rental is completed, so a payment taken in the same save is in the bill */
function textRentalCompleted(id: string, fromReturn = false) {
  if (completedTexted.has(id)) return;
  completedTexted.add(id);
  setTimeout(() => { void sendFinalBill(id, { recentOnly: !fromReturn }); }, 4000);
}
/** the rental is started (pickup form saved): the customer is told, with when the car is due back */
const startedTexted = new Set<string>();
function textRentalStarted(id: string, by: string) {
  if (startedTexted.has(id)) return;
  startedTexted.add(id);
  const b0 = useStore.getState().bookings.find((x) => x.id === id);
  if (!b0) return;
  const send = (receipt?: string | null) => {
    const b = useStore.getState().bookings.find((x) => x.id === id) ?? b0;
    return Promise.resolve(sendSms(b.customerPhone, rentalStartedText(b, receipt ?? undefined),
      { category: 'vehicleHandedOver', role: 'customer', relatedId: id, optIn: optInOf(b.customerPhone), transactional: true }))
      .then((ok) => { if (ok) useStore.getState().logBookingActivity(id, { by: 'System', type: 'Message', text: `Customer texted that the rental has started${pickupPayments(b).length ? ', with the payment taken at the pickup' : ''} (recorded by ${by})` }); });
  };
  // money taken at the pickup: one text with it, and the handover receipt — made a moment later, once the payments are saved
  // (a bank transfer / online payment not verified yet: no receipt now — it goes when Finance verifies it)
  const first = pickupPayments(b0)[0];
  if (first && supabaseEnabled && !transferPending(b0)) {
    setTimeout(() => {
      const fresh = useStore.getState().bookings.find((x) => x.id === id);
      const v = useStore.getState().vehicles.find((x) => x.id === fresh?.vehicleId);
      void import('../lib/paymentReceipts').then((m) => (fresh ? m.paymentReceiptLink(fresh, v, first.id) : null)).catch(() => null).then((link) => send(link));
    }, 2500);
  } else void send();
}
/** the money handed over at the pickup (the handover form): the rent part and the deposit part */
export const pickupPayments = (b: Booking) => (b.payments ?? []).filter((p) => p.atPickup && (p.kind === 'Payment' || p.kind === 'Advance' || p.kind === 'Deposit received'));
/** paid at the pickup by bank transfer / online and not verified yet: the customer is told it is being confirmed, no receipt */
export const transferPending = (b: Booking) => pickupPayments(b).some((p) => isTransferMethod(p.method) && p.toVerify && !p.verifiedAt);
/* the customer texts' words — the same for the booking → Messages preview and the send */
export function rentalStartedText(b: Booking, receipt?: string) {
  const day = new Date(`${b.endDate.slice(0, 10)}T${b.endTime || '00:00'}:00`);
  const due = Number.isNaN(day.getTime()) ? '' : day.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', ...(b.endTime ? { hour: 'numeric', minute: '2-digit', hour12: true } : {}) });
  const paid = pickupPayments(b);
  if (!paid.length) return smsTemplates.vehicleHandedOver(b.customerName, carName(b.vehicleId), due);
  const at = new Date(b.checklists?.pickup?.at ?? paid[0].at);
  const started = Number.isNaN(at.getTime()) ? '' : at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const p = priceBreakdown(b, useStore.getState().vehicles.find((x) => x.id === b.vehicleId));
  if (transferPending(b)) return smsTemplates.rentalStartedTransfer(b.customerName, carName(b.vehicleId), started, {
    amount: paid.reduce((s, x) => s + x.amount, 0), method: paid[0].method, deposit: paid.filter((x) => x.kind === 'Deposit received').reduce((s, x) => s + x.amount, 0),
  }, due);
  return smsTemplates.rentalStartedPaid(b.customerName, carName(b.vehicleId), started, {
    amount: paid.reduce((s, x) => s + x.amount, 0), method: paid[0].method,
    deposit: paid.filter((x) => x.kind === 'Deposit received').reduce((s, x) => s + x.amount, 0), balance: p.due,
  }, due, receipt);
}
export function returnReceivedText(b: Booking) {
  const at = b.checklists?.return?.at;
  const when = at ? new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) : 'today';
  return smsTemplates.returnReceived(b.customerName, carName(b.vehicleId), when);
}
export function finalBillText(b: Booking, invoice?: string) {
  const p = priceBreakdown(b, useStore.getState().vehicles.find((x) => x.id === b.vehicleId));
  return smsTemplates.rentalCompleted(b.customerName, carName(b.vehicleId), p.bill, p.paid, p.due, invoice);
}
/** the booking → Messages → Send: the "rental started" text now (also again) */
export function textRentalStartedNow(id: string, by: string) {
  startedTexted.delete(id);
  textRentalStarted(id, by);
}
/** the booking → Messages → Send: the "we received the vehicle, the bill follows" text now (also again) — no alert to Finance */
export async function textReturnReceivedNow(id: string): Promise<boolean> {
  const b = useStore.getState().bookings.find((x) => x.id === id);
  if (!b) return false;
  const ok = await sendSms(b.customerPhone, returnReceivedText(b),
    { category: 'returnReceived', role: 'customer', relatedId: id, optIn: optInOf(b.customerPhone), transactional: true });
  if (ok) useStore.getState().logBookingActivity(id, { by: 'System', type: 'Message', text: RETURN_TEXT_NOTE });
  return ok;
}
/** the team recorded the return; Finance completes the bill — the customer hears the car is back, Finance is alerted */
function textReturnReceived(id: string, by: string) {
  if (receivedTexted.has(id)) return;
  receivedTexted.add(id);
  const st = useStore.getState();
  const b = st.bookings.find((x) => x.id === id);
  if (!b) return;
  const at = b.checklists?.return?.at;
  const when = at ? new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) : 'today';
  void sendSms(b.customerPhone, smsTemplates.returnReceived(b.customerName, carName(b.vehicleId), when),
    { category: 'returnReceived', role: 'customer', relatedId: id, optIn: optInOf(b.customerPhone), transactional: true })
    .then((ok) => { if (ok) useStore.getState().logBookingActivity(id, { by: 'System', type: 'Message', text: RETURN_TEXT_NOTE }); });
  st.addNotification({ type: 'General', relatedId: id, title: 'Bill to complete',
    message: `${b.customerName} returned ${carName(b.vehicleId)} — recorded by ${by}. Complete the final bill (Handovers → Bills to complete).` });
}

export const useStore = create<AppState>()(
  persist(
    (set, get) => ({
      // When Supabase is connected the database is the single source of truth —
      // start empty and hydrate from it. Sample/dummy data is only used in the
      // offline/demo mode (no Supabase env configured).
      ...(supabaseEnabled
        ? { vehicles: [], owners: [], bookings: [], inquiries: [], commissions: [], expenses: [], drivers: [], notifications: [] }
        : sampleData),
      handovers: [],
      customers: [],
      drafts: [],
      loaded: false,

      // ── Supabase bootstrap ────────────────────────────────────────────────
      loadAll: async () => {
        if (!supabaseEnabled) { set({ loaded: true }); return; }
        try {
          const timeoutMs = 12_000;
          const timeoutP = new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Database load timed out')), timeoutMs),
          );
          // records before 1 Oct 2026 are left out (not deleted) — with the totals worked out from them (lib/recordsFrom.ts)
          const raw = await Promise.race([dbFetchAll(), timeoutP]);
          const { hiddenCount: _hidden, ...data } = withoutOlder(raw);
          set((s) => {
            // Keep locally-added bookings that haven't made it to Supabase yet (e.g. DB
            // insert still in-flight, or it failed silently). They stay visible to the user
            // and are re-attempted on the next explicit save.
            const dbIds = new Set(raw.bookings.map((b) => b.id));   // every booking in the database, shown or not
            const pending = s.bookings.filter((b) => !dbIds.has(b.id));
            return { ...data, bookings: [...data.bookings, ...pending], loaded: true };
          });
        } catch (err) {
          console.error('Supabase load failed:', err);
          toast.error('Could not load data', 'Failed to reach the database — check your connection.');
          set({ loaded: true });
        }
      },

      // ── Vehicles ──────────────────────────────────────────────────────────
      addVehicle: (v) => {
        const newV: Vehicle = { ...v, id: uid(), createdAt: now(), revenue: 0, rentCount: 0 };
        set((s) => ({ vehicles: [...s.vehicles, newV] }));
        sync(() => db.insertVehicle(newV));
        toast.success('Vehicle added', `${newV.brand} ${newV.model} (${newV.vehicleNumber}) is now in the fleet.`);
        return newV.id;
      },

      updateVehicle: (id, updates) => {
        set((s) => ({ vehicles: s.vehicles.map((v) => (v.id === id ? { ...v, ...updates } : v)) }));
        sync(() => db.updateVehicle(id, updates));
        toast.success('Vehicle updated', 'Changes have been saved.');
      },

      setVehicleStatus: (id, status) => {
        const next = keepMaintenance(id, status);
        if (get().vehicles.find((v) => v.id === id)?.status === next) return;
        set((s) => ({ vehicles: s.vehicles.map((v) => (v.id === id ? { ...v, status: next } : v)) }));
        sync(() => db.updateVehicle(id, { status: next }));
      },

      addSwapPayout: (x) => {
        const s = get();
        if (s.commissions.some((c) => c.id === x.id)) return null;   // already recorded
        const b = s.bookings.find((v) => v.id === x.bookingId);
        const car = s.vehicles.find((v) => v.id === x.vehicleId);
        if (!b || !car) return 'Booking or vehicle not found.';
        if (!Number.isFinite(x.amount)) return 'Invalid amount.';
        // a negative amount is money the owner owes back (their payout was already paid) — a pending
        // line that is netted off their next payout
        const row: Commission = {
          id: x.id, bookingId: b.id, vehicleId: car.id, ownerId: car.ownerId, referral: 'Direct',
          totalIncome: Math.max(0, x.amount), commissionRate: 0, commissionAmount: 0, ownerPayout: x.amount, coordinatorFee: 0,
          status: 'Pending', createdAt: now(), ...(x.note ? { note: x.note } : {}),
        };
        const owner = s.owners.find((o) => o.id === car.ownerId);
        const ownerU: Partial<Owner> | null = owner ? { totalEarnings: owner.totalEarnings + x.amount, pendingPayout: owner.pendingPayout + x.amount } : null;
        set((st) => ({
          commissions: [...st.commissions, row],
          owners: ownerU ? st.owners.map((o) => (o.id === owner!.id ? { ...o, ...ownerU } : o)) : st.owners,
        }));
        sync(() => db.insertCommission(row));
        if (ownerU) sync(() => db.updateOwner(owner!.id, ownerU));
        // the owner sees why their payouts changed
        if (owner && x.note) {
          get().addNotification({
            type: 'General', relatedId: `payout:${row.id}`, ownerId: owner.id, message: x.note,
            title: x.amount >= 0 ? `Payout added: Rs ${Math.round(x.amount).toLocaleString('en-LK')}` : `Payout adjustment: −Rs ${Math.round(-x.amount).toLocaleString('en-LK')}`,
          });
        }
        return null;
      },

      chargeOwner: (bookingId, vehicleId, amount, reason, by) => {
        const b = get().bookings.find((x) => x.id === bookingId);
        const car = get().vehicles.find((v) => v.id === vehicleId);
        if (!b || !car) return { fromPayout: 0, owed: 0, error: 'Booking or vehicle not found.' };
        const leg = [...legsOf(b)].reverse().find((l) => l.vehicleId === vehicleId);
        const paid = payoutRowFor(get().commissions, b, vehicleId)?.status === 'Paid';
        const fromPayout = paid || !leg ? 0 : Math.min(amount, Math.floor(leg.payout));
        const owed = Math.round(amount - fromPayout);
        const key = uid();
        let adjustmentId: string | undefined, owedId: string | undefined;
        if (fromPayout > 0) {
          adjustmentId = `ded-${key}`;
          const e = get().adjustOwnerPayout(bookingId, { id: adjustmentId, vehicleId, amount: fromPayout, source: 'Return', by, reason });
          if (e) return { fromPayout: 0, owed: 0, error: e };
        }
        if (owed > 0) {
          owedId = `ded-owed-${key}`;
          const e = get().addSwapPayout({ id: owedId, bookingId, vehicleId, amount: -owed,
            note: `Owes back: ${reason} — Rs ${owed.toLocaleString('en-LK')}${fromPayout ? ` (Rs ${fromPayout.toLocaleString('en-LK')} was taken from this booking’s payout)` : paid ? " (this booking's payout was already paid)" : ''}, taken from the next payout` });
          if (e) return { adjustmentId, fromPayout, owed: 0, error: e };
        }
        return { adjustmentId, owedId, fromPayout, owed };
      },

      updateSwapPayout: (id, amount, note) => {
        const s = get();
        const row = s.commissions.find((c) => c.id === id);
        if (!row) return 'Payout line not found.';
        if (row.status === 'Paid') return 'That payout is already marked paid — record the difference with the owner instead.';
        if (!Number.isFinite(amount)) return 'Invalid amount.';
        const delta = amount - row.ownerPayout;
        if (!delta && (!note || note === row.note)) return null;
        const updates: Partial<Commission> = { ownerPayout: amount, totalIncome: Math.max(0, amount), ...(note ? { note } : {}) };
        const owner = s.owners.find((o) => o.id === row.ownerId);
        const ownerU: Partial<Owner> | null = owner && delta ? { totalEarnings: owner.totalEarnings + delta, pendingPayout: owner.pendingPayout + delta } : null;
        set((st) => ({
          commissions: st.commissions.map((c) => (c.id === id ? { ...c, ...updates } : c)),
          owners: ownerU ? st.owners.map((o) => (o.id === owner!.id ? { ...o, ...ownerU } : o)) : st.owners,
        }));
        sync(() => db.updateCommission(id, updates));
        if (ownerU) sync(() => db.updateOwner(owner!.id, ownerU));
        if (owner && delta) {
          get().addNotification({
            type: 'General', relatedId: `payout:${id}`, ownerId: owner.id, message: note ?? row.note ?? 'Breakdown payout corrected',
            title: `Payout corrected: Rs ${Math.round(row.ownerPayout).toLocaleString('en-LK')} → Rs ${Math.round(amount).toLocaleString('en-LK')}`,
          });
        }
        return null;
      },

      // Website listing tweaks (Website page) — saved silently, no toast per click.
      // Supabase reports failures in the result rather than throwing, so check it.
      // If the save fails, the change is rolled back so the screen never shows a listing
      // the website can't see.
      updateWebsiteListing: (id, updates) => {
        const before = get().vehicles.find((v) => v.id === id);
        if (!before) return;
        const previous = Object.fromEntries(
          Object.keys(updates).map((k) => [k, before[k as keyof Vehicle]]),
        ) as Partial<Vehicle>;
        set((s) => ({ vehicles: s.vehicles.map((v) => (v.id === id ? { ...v, ...updates } : v)) }));
        if (!supabaseEnabled) return;

        Promise.resolve(db.updateVehicle(id, updates)).then((r) => {
          if (!r.error) return;
          console.error('[website listing]', r.error);
          set((s) => ({ vehicles: s.vehicles.map((v) => (v.id === id ? { ...v, ...previous } : v)) }));
          notifyListingError(r.error.message ?? String(r.error));
        });
      },

      // A vehicle with a confirmed or ongoing booking can't be deleted — the booking would lose its car.
      // (The database refuses it too, see security/15_vehicle_delete_guard.sql.)
      deleteVehicle: (id) => {
        const vehicle = get().vehicles.find((v) => v.id === id);
        if (!vehicle) return false;
        const active = get().bookings.filter((b) => b.vehicleId === id && (b.status === 'Confirmed' || b.status === 'Ongoing'));
        if (active.length > 0) {
          toast.error('Vehicle has bookings', `${vehicle.brand} ${vehicle.model} has ${active.length} confirmed or ongoing booking${active.length > 1 ? 's' : ''}. Complete or cancel ${active.length > 1 ? 'them' : 'it'} first.`);
          return false;
        }
        set((s) => ({ vehicles: s.vehicles.filter((v) => v.id !== id) }));
        toast.warning('Vehicle removed', 'The vehicle has been deleted from the fleet.');
        if (supabaseEnabled) {
          Promise.resolve(db.deleteVehicle(id)).then(ok).catch((err) => {
            set((s) => (s.vehicles.some((v) => v.id === id) ? s : { vehicles: [...s.vehicles, vehicle] }));
            reportDbError(err, 'The vehicle was not deleted.');
          });
        }
        return true;
      },

      // ── Owners ────────────────────────────────────────────────────────────
      addOwner: (o) => {
        const newO: Owner = { ...o, id: uid(), createdAt: now(), totalEarnings: 0, pendingPayout: 0 };
        set((s) => ({ owners: [...s.owners, newO] }));
        // The owner's login is created on the Permissions page, where its temporary password is
        // shown once (logins are Supabase Auth accounts — passwords can't be looked up later).
        if (supabaseEnabled) {
          Promise.resolve(db.insertOwner(newO)).then(ok)
            .catch((err) => reportDbError(err, 'The owner was not saved.'));
        } else useAuthStore.getState().createOwnerAccount(newO.id, newO.name);
        toast.success('Owner added', `${newO.name} has been registered. Create their login on the Permissions page.`);
      },

      updateOwner: (id, updates) => {
        set((s) => ({ owners: s.owners.map((o) => (o.id === id ? { ...o, ...updates } : o)) }));
        sync(() => db.updateOwner(id, updates));
        toast.success('Owner updated', 'Changes have been saved.');
      },

      // ── Bookings ──────────────────────────────────────────────────────────
      addBooking: (b, opts) => {
        const id = opts?.id ?? uid();
        const vehicle = get().vehicles.find((v) => v.id === b.vehicleId);

        // The company keeps its share (the method chosen on the booking); the owner gets the rest.
        // (Referral fees are no longer paid — an old booking's fee would still come off.)
        const referralFee = resolveReferralFee(b.referralFeeType, b.referralFeeValue, b.totalAmount);
        const shareBase = b.companyShareType ? shareBaseOf(b) : b.totalAmount;
        const companyAmount = companyShareOf(b, shareBase);
        const ownerPayout = Math.max(0, shareBase - referralFee - companyAmount);

        const commission: Commission = {
          id: uid(),
          bookingId: id,
          vehicleId: b.vehicleId,
          ownerId: vehicle?.ownerId ?? '',
          referral: b.referral ?? 'Direct',
          totalIncome: shareBase,
          commissionRate: b.companyShareType === 'percent' || b.companyShareType === 'percent_min' ? b.companyShareValue ?? 0 : 0,
          commissionAmount: companyAmount,
          ownerPayout,
          coordinatorFee: referralFee,
          status: 'Pending',
          createdAt: now(),
        };

        // money taken with the booking goes into the payment log as dated entries (advance, payment, deposit)
        const by0 = useAuthStore.getState().currentUser?.name ?? 'Staff';
        // createdBy is shown here at once; the database stamps the real one from the login (security/38)
        const newBooking: Booking = { ...b, id, referralFee, createdAt: now(), createdBy: by0, payments: [...(b.payments ?? []), ...openingPayments(b, by0, now())], ...enteredByMe() };
        const vehicleUpdates = {
          status: keepMaintenance(b.vehicleId, 'Reserved'),
          revenue: (vehicle?.revenue ?? 0) + b.totalAmount,
          rentCount: (vehicle?.rentCount ?? 0) + 1,
        };

        // Build the notification record manually so we can insert it LAST in the
        // DB chain. Calling addNotification() here would sync it immediately, which
        // triggers a realtime → loadAll() race that can wipe the booking before it
        // lands in Supabase.
        const bookingNotif: Notification = {
          id: uid(), type: 'BookingReminder', read: false, createdAt: now(),
          title: 'New Booking Created',
          message: `Booking for ${b.customerName} confirmed (${b.startDate} – ${b.endDate})`,
          relatedId: id,
        };

        set((s) => ({
          bookings: [...s.bookings, newBooking],
          commissions: [...s.commissions, commission],
          vehicles: s.vehicles.map((v) =>
            v.id === b.vehicleId ? { ...v, ...vehicleUpdates } : v
          ),
          notifications: [bookingNotif, ...s.notifications],
        }));

        // Messages and the success note go out only once the booking really exists (the database can refuse it:
        // a double booking, a car held for another customer, or the e-Agreement gate)
        const confirmed = () => {

        // ── SMS fan-out (all no-op if SMS not configured / recipient opted out) ──
        const vehicleLabel = vehicle ? `${vehicle.brand} ${vehicle.model} (${vehicle.vehicleNumber})` : 'your vehicle';
        const customerOptIn = get().customers.find((c) => c.phone === b.customerPhone)?.smsOptIn;

        // 1. Confirmation to the customer
        sendSms(b.customerPhone, smsTemplates.bookingConfirmation(b.customerName, vehicleLabel, b.startDate, b.endDate, b.totalAmount),
          { category: 'bookingConfirmation', role: 'customer', relatedId: id, optIn: customerOptIn, transactional: true });

        // 2. The vehicle owner — their car was booked (income incoming)
        const vehicleOwner = get().owners.find((o) => o.id === vehicle?.ownerId);
        if (vehicleOwner?.phone) {
          sendSms(vehicleOwner.phone, smsTemplates.ownerVehicleBooked(vehicleOwner.name, vehicleLabel, b.startDate, b.endDate,
            // a fixed-amount car: the owner is paid the same whatever it earns — no amount in the message
            fixedTermsOn(vehicle, b.startDate) ? null : b.totalAmount),
            { category: 'ownerVehicleBooked', role: 'owner', relatedId: id, optIn: vehicleOwner.smsOptIn, transactional: true });
        }

        // 3. The referrer — they earned a fee (only if a registered owner, so we have a phone)
        if (referralFee > 0 && b.referral && b.referral !== 'Direct') {
          const referrer = get().owners.find((o) => o.name.trim().toLowerCase() === b.referral!.trim().toLowerCase());
          if (referrer?.phone) {
            sendSms(referrer.phone, smsTemplates.referralConverted(referrer.name, referralFee),
              { category: 'referralConverted', role: 'referrer', relatedId: id, optIn: referrer.smsOptIn, transactional: true });
          }
        }

        // 4. Admin — new booking alert
        if (ADMIN_PHONE) {
          sendSms(ADMIN_PHONE, smsTemplates.adminNewBooking(b.customerName, vehicleLabel, b.startDate, b.endDate, b.totalAmount),
            { category: 'adminNewBooking', role: 'admin', relatedId: id, transactional: true });
        }

        toast.success('Booking created', `Booking for ${b.customerName} confirmed (${b.startDate} → ${b.endDate}).`);
        opts?.onSaved?.(id);
        };

        if (supabaseEnabled) {
          // Each step is checked for a Supabase error so a failure surfaces
          // immediately rather than silently letting the chain continue.
          const ok = (r: { error: unknown } | undefined | null) => {
            if (r && r.error) throw r.error;
          };
          let saved = false;
          Promise.resolve(db.insertBooking(newBooking))
            .then((r) => { ok(r); saved = true; })
            .then(() => db.insertCommission(commission))
            .then((r) => ok(r))
            .then(() => db.updateVehicle(b.vehicleId, vehicleUpdates))
            .then((r) => ok(r))
            .then(() => db.insertNotification(bookingNotif))
            .then(() => confirmed())
            .catch((err) => {
              const msg = (err as { message?: string })?.message ?? String(err);
              console.error('[addBooking] DB sync error:', msg, err);
              if (!saved) {
                // the database refused the booking itself: take it off the screen again, nothing was sent
                set((s) => ({
                  bookings: s.bookings.filter((x) => x.id !== id),
                  commissions: s.commissions.filter((x) => x.id !== commission.id),
                  notifications: s.notifications.filter((x) => x.id !== bookingNotif.id),
                  vehicles: s.vehicles.map((v) => (v.id === b.vehicleId && vehicle ? vehicle : v)),
                }));
                const m = /^(BOOKING_GATE|DOUBLE_BOOKING|PRIORITY_HOLD|ALLOCATION_MISMATCH): ([\s\S]*)$/.exec(msg);
                toast.error('Booking not saved', m ? m[2] : /bookings_no_double_booking/.test(msg) ? 'This car was just booked by someone else for these dates.' : msg);
              } else {
                toast.error('Booking saved — part of the sync failed', msg);
                confirmed();
              }
            });
        } else {
          confirmed();
        }

        return id;
      },

      updateBooking: (id, updates) => {
        const prev = get().bookings.find((b) => b.id === id);
        set((s) => ({ bookings: s.bookings.map((b) => (b.id === id ? { ...b, ...updates } : b)) }));
        sync(() => db.updateBooking(id, updates));
        toast.success('Booking updated', 'Changes have been saved.');
        if (updates.status === 'Completed' && prev?.status !== 'Completed') textRentalCompleted(id);

        // Payment-received receipt to the customer when the paid amount increases.
        if (prev && updates.paidAmount !== undefined && updates.paidAmount > prev.paidAmount) {
          const paidNow = updates.paidAmount - prev.paidAmount;
          const balance = Math.max(0, prev.totalAmount - (prev.discount ?? 0) - updates.paidAmount);
          const optIn = get().customers.find((c) => c.phone === prev.customerPhone)?.smsOptIn;
          sendSms(prev.customerPhone, smsTemplates.paymentReceived(prev.customerName, paidNow, balance, undefined, { kind: 'Payment', method: updates.paymentMethod ?? prev.paymentMethod }),
            { category: 'paymentReceived', role: 'customer', relatedId: id, optIn, transactional: true });
        }
      },

      startBooking: (id) => {
        const booking = get().bookings.find((b) => b.id === id);
        if (!booking) return;
        const car = carNow(booking);   // a stand-in when the booking starts with another car
        if (underMaintenance(car)) {
          toast.error('Vehicle under maintenance', 'It is not cleared for rental — swap the vehicle or confirm it ready from its breakdown first.');
          return;
        }
        set((s) => ({
          bookings: s.bookings.map((b) => b.id === id ? { ...b, status: 'Ongoing' as const } : b),
          vehicles: s.vehicles.map((v) => v.id === car ? { ...v, status: 'Ongoing' as const } : v),
        }));
        if (supabaseEnabled) {
          sync(() => db.updateBooking(id, { status: 'Ongoing' }));
          sync(() => db.updateVehicle(car, { status: 'Ongoing' }));
        }
        toast.success('Rental started', `${booking.customerName}'s vehicle is now on rent.`);
      },

      completeBooking: (id) => {
        const booking = get().bookings.find((b) => b.id === id);
        if (!booking) return;
        const swapNote = breakdownHooks.activeSwapNote?.(id);
        if (swapNote) { toast.error('Breakdown replacement still out', swapNote); return; }
        if (pendingStartCar(booking)) { toast.error('Change to the booked car first', 'This rental started with another car — record the change to the booked car (or end the plan) before closing it.'); return; }
        const afterComplete = keepMaintenance(booking.vehicleId, 'Available');
        set((s) => ({
          bookings: s.bookings.map((b) => b.id === id ? { ...b, status: 'Completed' as const } : b),
          vehicles: s.vehicles.map((v) => v.id === booking.vehicleId ? { ...v, status: afterComplete } : v),
        }));
        if (supabaseEnabled) {
          sync(() => db.updateBooking(id, { status: 'Completed' }));
          sync(() => db.updateVehicle(booking.vehicleId, { status: afterComplete }));
        }
        toast.success('Rental completed', `${booking.customerName}'s booking is closed and the vehicle is available.`);
        if (booking.status !== 'Completed') textRentalCompleted(id);
      },

      markReferralPaid: (bookingId, paid) => {
        const updates: Partial<Booking> = { referralPaid: paid, referralPaidAt: paid ? now() : undefined };
        set((s) => ({ bookings: s.bookings.map((b) => (b.id === bookingId ? { ...b, ...updates } : b)) }));
        sync(() => db.updateBooking(bookingId, updates));

        if (!paid) return;

        // Tell the referrer their fee has been received and reduce their pending payout.
        const settledBk = get().bookings.find((b) => b.id === bookingId);
        if (settledBk?.referral && settledBk.referral !== 'Direct') {
          const referrer = get().owners.find((o) => o.name.trim().toLowerCase() === settledBk.referral!.trim().toLowerCase());
          if (referrer) {
            if (referrer.phone) {
              sendSms(referrer.phone, smsTemplates.referralReceived(referrer.name, settledBk.referralFee ?? 0),
                { category: 'referralReceived', role: 'referrer', relatedId: bookingId, optIn: referrer.smsOptIn, transactional: true });
            }
            // Reduce referral owner's pending payout since the fee has now been settled.
            const fee = settledBk.referralFee ?? 0;
            if (fee > 0) {
              const ownerUpdates = { pendingPayout: Math.max(0, referrer.pendingPayout - fee) };
              set((s) => ({ owners: s.owners.map((o) => o.id === referrer.id ? { ...o, ...ownerUpdates } : o) }));
              sync(() => db.updateOwner(referrer.id, ownerUpdates));
            }
          }
        }

        // Once the paying owner has no referral fees left outstanding, resolve their
        // "referral payout due" alert so the settlement reflects on the owner's side.
        const st = get();
        const booking = st.bookings.find((b) => b.id === bookingId);
        const ownerId = st.vehicles.find((v) => v.id === booking?.vehicleId)?.ownerId;
        if (!ownerId) return;
        const ownerVehicleIds = new Set(st.vehicles.filter((v) => v.ownerId === ownerId).map((v) => v.id));
        const stillOwes = st.bookings.some((b) =>
          ownerVehicleIds.has(b.vehicleId) &&
          (b.referralFee ?? 0) > 0 && b.referral && b.referral !== 'Direct' &&
          (b.status === 'Ongoing' || b.status === 'Completed') && !b.referralPaid,
        );
        if (stillOwes) return;
        const toResolve = st.notifications.filter((n) => n.type === 'ReferralPayout' && n.ownerId === ownerId && !n.read);
        if (toResolve.length === 0) return;
        set((s) => ({
          notifications: s.notifications.map((n) =>
            n.type === 'ReferralPayout' && n.ownerId === ownerId && !n.read ? { ...n, read: true } : n,
          ),
        }));
        toResolve.forEach((n) => sync(() => db.updateNotification(n.id, { read: true })));
      },

      cancelBooking: (id, why) => {
        const booking = get().bookings.find((b) => b.id === id);
        // The reason is kept in the booking notes, e.g. "[Cancelled 11 Oct 2026, 5:20 pm by Admin: Customer changed plans — flight moved]"
        const stamp = new Date().toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
        const notes = why
          ? [booking?.notes, `[Cancelled ${stamp} by ${why.by}: ${why.reason}${why.details ? ` — ${why.details}` : ''}]`].filter(Boolean).join('\n')
          : booking?.notes;
        // a cash deposit still on the booking is closed with it: given back to the customer (or never really taken, for a duplicate)
        const heldDep = booking ? depositHeld(booking) : 0;
        const dup = !!why && /^Duplicate/i.test(why.reason);
        const depClose = heldDep > 0 && booking ? {
          depositReturned: (booking.depositReturned ?? 0) + heldDep,
          depositNotes: [booking.depositNotes, dup ? `Rs ${heldDep.toLocaleString()} — duplicate booking, no deposit was taken on it` : `Rs ${heldDep.toLocaleString()} returned with the cancellation`].filter(Boolean).join('; '),
          payments: [...(booking.payments ?? []), { id: uid(), at: now(), kind: 'Deposit returned' as const, amount: heldDep, method: 'Cash', by: why?.by ?? 'Staff', note: dup ? 'Duplicate booking — closed, nothing to give back' : 'Returned with the cancellation' }],
        } : {};
        const updates: Partial<Booking> = {
          status: 'Cancelled',
          ...depClose,
          ...(why ? { notes, activity: [...(booking?.activity ?? []), { at: new Date().toISOString(), by: why.by, type: 'Cancelled' as const, text: `${why.reason}${why.details ? ` — ${why.details}` : ''}` },
            ...(heldDep > 0 ? [{ at: new Date().toISOString(), by: why.by, type: 'Deposit' as const, text: dup ? `Deposit Rs ${heldDep.toLocaleString()} closed — duplicate booking` : `Deposit Rs ${heldDep.toLocaleString()} returned with the cancellation` }] : [])] } : {}),
        };
        const afterCancel = booking ? keepMaintenance(booking.vehicleId, 'Available') : 'Available';
        set((s) => {
          const vehicles = booking
            ? s.vehicles.map((v) => (v.id === booking.vehicleId ? { ...v, status: afterCancel } : v))
            : s.vehicles;
          return {
            bookings: s.bookings.map((b) => (b.id === id ? { ...b, ...updates } : b)),
            vehicles,
          };
        });
        if (supabaseEnabled && booking) {
          sync(() => db.updateBooking(id, updates));
          sync(() => db.updateVehicle(booking.vehicleId, { status: afterCancel }));
        }
        toast.warning('Booking cancelled', booking ? `${booking.customerName}'s booking was cancelled${why ? ` — ${why.reason.toLowerCase()}` : ''}.` : 'The booking was cancelled.');
      },

      deleteBooking: (id) => {
        const booking = get().bookings.find((b) => b.id === id);
        if (!booking) return;
        set((s) => ({ bookings: s.bookings.filter((b) => b.id !== id) }));
        toast.warning('Booking removed', `${booking.customerName}'s booking was deleted.`);
        if (supabaseEnabled) {
          Promise.resolve(db.deleteBooking(id)).then(ok).catch((err) => {
            set((s) => (s.bookings.some((b) => b.id === id) ? s : { bookings: [...s.bookings, booking] }));
            reportDbError(err, 'The booking was not deleted (it may have a breakdown or swap on record).');
          });
        }
      },

      renameReferral: (from, to) => {
        const target = to.trim();
        const keys = new Set(from.map((n) => n.trim().toLowerCase()));
        const hit = (r?: string) => !!r && keys.has(r.trim().toLowerCase()) && r !== target;
        const bks = get().bookings.filter((b) => hit(b.referral));
        const cms = get().commissions.filter((c) => hit(c.referral));
        if (!bks.length && !cms.length) return 0;
        set((s) => ({
          bookings: s.bookings.map((b) => (hit(b.referral) ? { ...b, referral: target } : b)),
          commissions: s.commissions.map((c) => (hit(c.referral) ? { ...c, referral: target } : c)),
        }));
        bks.forEach((b) => sync(() => db.updateBooking(b.id, { referral: target })));
        cms.forEach((c) => sync(() => db.updateCommission(c.id, { referral: target })));
        toast.success('Names merged', `${bks.length} booking${bks.length === 1 ? '' : 's'} now say "${target}".`);
        return bks.length;
      },

      // ── Inquiries ─────────────────────────────────────────────────────────
      addInquiry: (i) => {
        const newI: Inquiry = { ...i, id: uid(), createdAt: now() };
        set((s) => ({ inquiries: [...s.inquiries, newI] }));
        sync(() => db.insertInquiry(newI));
        toast.success('Inquiry added', `Lead from ${newI.customerName} captured.`);
        if (ADMIN_PHONE) {
          sendSms(ADMIN_PHONE, smsTemplates.adminNewInquiry(newI.customerName, newI.customerPhone, newI.requestedVehicle),
            { category: 'adminNewInquiry', role: 'admin', relatedId: newI.id, transactional: true });
        }
      },

      updateInquiry: (id, updates) => {
        set((s) => ({ inquiries: s.inquiries.map((i) => (i.id === id ? { ...i, ...updates } : i)) }));
        sync(() => db.updateInquiry(id, updates));
        toast.success('Inquiry updated', 'Changes have been saved.');
      },

      // Silent save for the inquiry review page (checklist ticks, quote drafts); errors still surface
      patchInquiry: (id, updates) => {
        set((s) => ({ inquiries: s.inquiries.map((i) => (i.id === id ? { ...i, ...updates } : i)) }));
        sync(() => Promise.resolve(db.updateInquiry(id, updates)).then((r) => { if (r.error) throw r.error; }));
      },

      // ── Expenses ──────────────────────────────────────────────────────────
      addExpense: (e) => {
        const newE: Expense = { ...e, id: uid(), createdAt: now() };
        set((s) => ({ expenses: [...s.expenses, newE] }));
        sync(() => db.insertExpense(newE));
        toast.success('Expense added', `${newE.category} · Rs ${newE.amount.toLocaleString()} recorded.`);
        // Notify the vehicle's owner that an expense was logged against their vehicle.
        const exV = get().vehicles.find((x) => x.id === newE.vehicleId);
        const exOwner = get().owners.find((o) => o.id === exV?.ownerId);
        if (exOwner?.phone) {
          const label = exV ? `${exV.brand} ${exV.model} (${exV.vehicleNumber})` : 'your vehicle';
          sendSms(exOwner.phone, smsTemplates.ownerExpenseLogged(exOwner.name, label, newE.category, newE.amount),
            { category: 'ownerExpenseLogged', role: 'owner', relatedId: newE.id, optIn: exOwner.smsOptIn, transactional: true });
        }
      },

      updateExpense: (id, u) => {
        const before = get().expenses.find((e) => e.id === id);
        if (!before) return;
        set((s) => ({ expenses: s.expenses.map((e) => (e.id === id ? { ...e, ...u } : e)) }));
        if (supabaseEnabled) {
          Promise.resolve(db.updateExpense(id, u)).then(ok).catch((err) => {
            set((s) => ({ expenses: s.expenses.map((e) => (e.id === id ? before : e)) }));
            reportDbError(err, 'The expense was not changed.');
          });
        }
      },

      deleteExpense: (id) => {
        set((s) => ({ expenses: s.expenses.filter((e) => e.id !== id) }));
        sync(() => db.deleteExpense(id));
        toast.warning('Expense removed', 'The expense has been deleted.');
      },

      // ── Drivers ───────────────────────────────────────────────────────────
      addDriver: (d) => {
        const newD: Driver = { ...d, id: uid(), joinedAt: now(), totalEarnings: 0 };
        set((s) => ({ drivers: [...s.drivers, newD] }));
        sync(() => db.insertDriver(newD));
        toast.success('Driver added', `${newD.name} has been registered.`);
      },

      updateDriver: (id, updates) => {
        set((s) => ({ drivers: s.drivers.map((d) => (d.id === id ? { ...d, ...updates } : d)) }));
        sync(() => db.updateDriver(id, updates));
        toast.success('Driver updated', 'Changes have been saved.');
      },

      // ── Handovers ─────────────────────────────────────────────
      addHandover: (h) => {
        const newH: VehicleHandover = { ...h, id: uid(), createdAt: now() };
        set((s) => ({
          handovers: [...s.handovers, newH],
        }));
        sync(() => db.insertHandover(newH));
        toast.success('Handover recorded', `Vehicle ${h.type} logged successfully.`);
      },

      // ── Notifications ─────────────────────────────────────────────────────
      addNotification: (n) => {
        const newN: Notification = { ...n, id: uid(), createdAt: now(), read: false };
        set((s) => ({ notifications: [newN, ...s.notifications] }));
        sync(() => db.insertNotification(newN));
      },

      markNotificationRead: (id) => {
        set((s) => ({
          notifications: s.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)),
        }));
        sync(() => db.updateNotification(id, { read: true }));
      },

      markAllRead: () => {
        set((s) => ({ notifications: s.notifications.map((n) => ({ ...n, read: true })) }));
        if (supabaseEnabled) {
          get().notifications.forEach((n) => {
            if (!n.read) sync(() => db.updateNotification(n.id, { read: true }));
          });
        }
      },

      reopenPayout: (id) => {
        const c = get().commissions.find((x) => x.id === id);
        if (!c || c.status !== 'Paid' || c.settlementId) return;
        get().updateCommission(id, { status: 'Pending' });
        // it is owed again
        const owner = get().owners.find((o) => o.id === c.ownerId);
        if (owner && c.ownerPayout) {
          const pendingPayout = Math.max(0, owner.pendingPayout + c.ownerPayout);
          set((s) => ({ owners: s.owners.map((o) => (o.id === owner.id ? { ...o, pendingPayout } : o)) }));
          sync(() => db.updateOwner(owner.id, { pendingPayout }));
        }
      },

      updateCommission: (id, updates) => {
        const existing = get().commissions.find((c) => c.id === id);
        set((s) => ({
          commissions: s.commissions.map((c) => (c.id === id ? { ...c, ...updates } : c)),
        }));
        sync(() => db.updateCommission(id, updates));

        // When a commission transitions to Paid, reduce the vehicle owner's pending payout.
        if (updates.status === 'Paid' && existing && existing.status !== 'Paid') {
          const owner = get().owners.find((o) => o.id === existing.ownerId);
          if (owner && existing.ownerPayout > 0) {
            const ownerUpdates = { pendingPayout: Math.max(0, owner.pendingPayout - existing.ownerPayout) };
            set((s) => ({ owners: s.owners.map((o) => o.id === owner.id ? { ...o, ...ownerUpdates } : o) }));
            sync(() => db.updateOwner(owner.id, ownerUpdates));
          }
        }
      },

      // ── Manual Booking (past-record entry) ───────────────────────────────
      addManualBooking: (data) => {
        const bookingId = uid();
        const store = get();
        const vehicle = store.vehicles.find((v) => v.id === data.vehicleId);
        const isCancelled = data.status === 'Cancelled';

        // ── 1. Resolve / create customer ──────────────────────────────────
        const existingCust = store.customers.find((c) => c.phone === data.customerPhone);
        const customerId = existingCust?.id ?? uid();
        const isNewCust = !existingCust;
        const customerRecord: Customer = existingCust
          ? { ...existingCust, name: data.customerName, email: data.customerEmail ?? existingCust.email, nic: data.customerNIC ?? existingCust.nic }
          : { id: customerId, name: data.customerName, phone: data.customerPhone, email: data.customerEmail, nic: data.customerNIC, address: (data as { customerAddress?: string }).customerAddress, notes: undefined, smsOptIn: true, createdAt: now() };

        // ── 2. Referral fee ───────────────────────────────────────────────
        const referralFee = resolveReferralFee(data.referralFeeType, data.referralFeeValue, data.totalAmount);
        const shareBase = data.companyShareType ? shareBaseOf(data) : data.totalAmount;
        const companyAmount = companyShareOf(data, shareBase);
        const ownerPayout = Math.max(0, shareBase - referralFee - companyAmount);

        // ── 3. Booking record ─────────────────────────────────────────────
        // (payouts for breakdown replacement cars come along with the booking — not a booking field)
        const { extraPayouts = [], ...bookingData } = data as typeof data & { extraPayouts?: { id: string; vehicleId: string; amount: number; note: string }[] };
        // a past booking: its money is logged at the pickup time (the form can pass its own dated entries)
        const at0 = bookingData.startDate ? new Date(`${bookingData.startDate}T${bookingData.startTime || '09:00'}:00`).toISOString() : now();
        const newBooking: Booking = { ...bookingData, id: bookingId, customerId, referralFee, createdAt: now(),
          payments: [...(bookingData.payments ?? []), ...openingPayments(bookingData, useAuthStore.getState().currentUser?.name ?? 'Admin', at0, { note: 'Entered with the manual booking' })], ...enteredByMe() };

        // ── 4. Commission record ──────────────────────────────────────────
        const commissionPaid = (data as { commissionAlreadyPaid?: boolean }).commissionAlreadyPaid ?? false;
        const referralPaidFlag = (data as { referralAlreadyPaid?: boolean }).referralAlreadyPaid ?? false;
        const commission: Commission = {
          id: uid(),
          bookingId,
          vehicleId: data.vehicleId,
          ownerId: vehicle?.ownerId ?? '',
          referral: data.referral ?? 'Direct',
          totalIncome: data.totalAmount,
          commissionRate: data.companyShareType === 'percent' || data.companyShareType === 'percent_min' ? data.companyShareValue ?? 0 : 0,
          commissionAmount: companyAmount,
          ownerPayout,
          coordinatorFee: referralFee,
          status: commissionPaid ? 'Paid' : 'Pending',
          createdAt: now(),
        };

        // ── 4b. Payout lines for breakdown replacement cars (their owners are paid for the days covered) ──
        const payoutRows: Commission[] = isCancelled ? [] : extraPayouts.filter((x) => x.amount > 0).map((x) => ({
          id: x.id, bookingId, vehicleId: x.vehicleId, ownerId: store.vehicles.find((v) => v.id === x.vehicleId)?.ownerId ?? '', referral: 'Direct',
          totalIncome: x.amount, commissionRate: 0, commissionAmount: 0, ownerPayout: x.amount, coordinatorFee: 0,
          status: commissionPaid ? 'Paid' : 'Pending', createdAt: now(), note: x.note,
        }));
        const payoutOwnerIds = [...new Set(payoutRows.map((r) => r.ownerId).filter(Boolean))];

        // ── 5. Vehicle stat updates (skip for Cancelled) ──────────────────
        const vehicleUpdates: Partial<Vehicle> = isCancelled ? {} : {
          revenue: (vehicle?.revenue ?? 0) + data.totalAmount,
          rentCount: (vehicle?.rentCount ?? 0) + 1,
          ...(data.status === 'Ongoing'    ? { status: keepMaintenance(data.vehicleId, 'Ongoing') } :
              data.status === 'Confirmed'  ? { status: keepMaintenance(data.vehicleId, 'Reserved') } : {}),
        };

        // ── 6. Vehicle owner earnings ─────────────────────────────────────
        const vehicleOwner = store.owners.find((o) => o.id === vehicle?.ownerId);
        const vehicleOwnerUpdates: Partial<Owner> = (!isCancelled && vehicleOwner) ? {
          totalEarnings: vehicleOwner.totalEarnings + ownerPayout,
          pendingPayout: commissionPaid ? vehicleOwner.pendingPayout : vehicleOwner.pendingPayout + ownerPayout,
        } : {};

        // ── 7. Referral owner earnings ────────────────────────────────────
        const MKTG = ['WhatsApp','Facebook','Instagram','TikTok','Google','Word of Mouth'];
        const isOwnerReferral = !!data.referral && data.referral !== 'Direct' && !MKTG.includes(data.referral);
        const referralOwner = isOwnerReferral
          ? store.owners.find((o) => o.name.trim().toLowerCase() === (data.referral ?? '').trim().toLowerCase())
          : undefined;
        const referralOwnerUpdates: Partial<Owner> = (!isCancelled && referralOwner && referralFee > 0) ? {
          totalEarnings: referralOwner.totalEarnings + referralFee,
          pendingPayout: referralPaidFlag ? referralOwner.pendingPayout : referralOwner.pendingPayout + referralFee,
        } : {};

        // ── 8. Build notification records (added to local state now, synced to DB last) ──
        // IMPORTANT: We do NOT call addNotification() here because that function calls
        // sync() immediately, which inserts to Supabase right away. That triggers a
        // realtime event and loadAll() fires BEFORE the booking chain finishes, wiping
        // the local state. Instead we build the records manually and append them to the
        // same atomic set() call, then add the DB inserts as the LAST steps in the chain.
        const bookingNotif: Notification = {
          id: uid(), type: 'BookingReminder', read: false, createdAt: now(),
          title: 'Manual Booking Recorded',
          message: `${data.customerName} · ${vehicle?.vehicleNumber ?? data.vehicleId} · ${data.startDate} → ${data.endDate}`,
          relatedId: bookingId,
        };
        const referralNotif: Notification | null = (!referralPaidFlag && referralOwner && referralFee > 0 && !isCancelled) ? {
          id: uid(), type: 'ReferralPayout', read: false, createdAt: now(),
          title: 'Referral Fee Outstanding',
          message: `${referralOwner.name} is owed Rs ${referralFee.toLocaleString()} for referring ${data.customerName}`,
          ownerId: vehicleOwner?.id,
          relatedId: bookingId,
        } : null;

        // ── 9. Single atomic local-state update ───────────────────────────
        set((s) => ({
          customers: isNewCust
            ? [...s.customers, customerRecord]
            : s.customers.map((c) => (c.id === customerId ? customerRecord : c)),
          bookings: [...s.bookings, { ...newBooking, referralPaid: referralPaidFlag }],
          commissions: [...s.commissions, commission, ...payoutRows],
          vehicles: Object.keys(vehicleUpdates).length > 0
            ? s.vehicles.map((v) => (v.id === data.vehicleId ? { ...v, ...vehicleUpdates } : v))
            : s.vehicles,
          owners: s.owners.map((o) => {
            if (vehicleOwner && o.id === vehicleOwner.id && Object.keys(vehicleOwnerUpdates).length > 0)
              return { ...o, ...vehicleOwnerUpdates };
            if (referralOwner && o.id === referralOwner.id && Object.keys(referralOwnerUpdates).length > 0)
              return { ...o, ...referralOwnerUpdates };
            return o;
          }),
          notifications: referralNotif
            ? [bookingNotif, referralNotif, ...s.notifications]
            : [bookingNotif, ...s.notifications],
        }));
        // replacement owners' totals (on top of any update above — the same owner may own both cars)
        if (payoutRows.length) set((s) => ({
          owners: s.owners.map((o) => {
            const add = payoutRows.filter((r) => r.ownerId === o.id).reduce((t, r) => t + r.ownerPayout, 0);
            return add ? { ...o, totalEarnings: o.totalEarnings + add, pendingPayout: commissionPaid ? o.pendingPayout : o.pendingPayout + add } : o;
          }),
        }));
        const payoutOwnersAfter = get().owners.filter((o) => payoutOwnerIds.includes(o.id));

        // ── 10. DB sync — each step is checked for a Supabase error so a silent
        //       failure (Supabase never rejects, it returns { error }) surfaces
        //       immediately rather than letting the chain continue past a broken
        //       step. Notifications are inserted LAST so realtime's loadAll() fires
        //       only after every other record is already in Supabase ───────────────
        if (supabaseEnabled) {
          // Turn a Supabase { error } result into a real thrown error so catch() fires.
          const ok = (r: { error: unknown } | undefined | null) => {
            if (r && r.error) throw r.error;
          };

          const custOp = isNewCust
            ? db.insertCustomer(customerRecord)
            : db.updateCustomer(customerId, { name: customerRecord.name, email: customerRecord.email, nic: customerRecord.nic });
          Promise.resolve(custOp)
            .then((r) => ok(r))
            .then(() => db.insertBooking({ ...newBooking, referralPaid: referralPaidFlag }))
            .then((r) => ok(r))
            .then(() => db.insertCommission(commission))
            .then((r) => ok(r))
            .then(() => { if (Object.keys(vehicleUpdates).length > 0) return db.updateVehicle(data.vehicleId, vehicleUpdates); })
            .then((r) => { if (r) ok(r); })
            .then(() => { if (vehicleOwner && Object.keys(vehicleOwnerUpdates).length > 0) return db.updateOwner(vehicleOwner.id, vehicleOwnerUpdates); })
            .then((r) => { if (r) ok(r); })
            .then(() => { if (referralOwner && Object.keys(referralOwnerUpdates).length > 0) return db.updateOwner(referralOwner.id, referralOwnerUpdates); })
            .then((r) => { if (r) ok(r); })
            .then(() => Promise.all(payoutRows.map((r) => db.insertCommission(r))))
            .then((rs) => rs.forEach(ok))
            .then(() => Promise.all(payoutOwnersAfter.map((o) => db.updateOwner(o.id, { totalEarnings: o.totalEarnings, pendingPayout: o.pendingPayout }))))
            .then((rs) => rs.forEach(ok))
            .then(() => db.insertNotification(bookingNotif))
            .then(() => { if (referralNotif) return db.insertNotification(referralNotif); })
            .catch((err) => {
              const msg = (err as { message?: string })?.message ?? String(err);
              console.error('[addManualBooking] DB sync error:', msg, err);
              toast.error('Booking saved locally — DB sync failed', msg);
            });
        }

        toast.success('Manual booking saved', `Booking for ${data.customerName} has been recorded and all records updated.`);
        return bookingId;
      },

      // Rebuild vehicle revenue/rentCount and owner earnings from the actual
      // bookings & commissions — the authoritative source. Heals any drift in the
      // stored rollups and is safe to run any time (idempotent).
      recomputeStats: () => {
        const s = get();
        const active = s.bookings.filter((b) => b.status !== 'Cancelled');
        const activeIds = new Set(active.map((b) => b.id));

        // Owner earnings from commissions of non-cancelled bookings.
        const ownerAgg: Record<string, { total: number; pending: number }> = {};
        s.commissions.forEach((c) => {
          if (!activeIds.has(c.bookingId)) return;
          const a = (ownerAgg[c.ownerId] ??= { total: 0, pending: 0 });
          a.total += c.ownerPayout;
          if (c.status !== 'Paid') a.pending += c.ownerPayout;
        });

        const vehicleAgg: Record<string, { revenue: number; count: number }> = {};
        active.forEach((b) => legsOf(b).forEach((leg) => {
          const a = (vehicleAgg[leg.vehicleId] ??= { revenue: 0, count: 0 });
          a.revenue += leg.revenue; a.count += 1;
        }));
        const vehicles = s.vehicles.map((v) => ({ ...v, revenue: vehicleAgg[v.id]?.revenue ?? 0, rentCount: vehicleAgg[v.id]?.count ?? 0 }));
        const owners = s.owners.map((o) => {
          const agg = ownerAgg[o.id] ?? { total: 0, pending: 0 };
          return { ...o, totalEarnings: agg.total, pendingPayout: agg.pending };
        });

        set({ vehicles, owners });

        // Persist only the rows that actually changed.
        vehicles.forEach((v) => {
          const old = s.vehicles.find((x) => x.id === v.id)!;
          if (old.revenue !== v.revenue || old.rentCount !== v.rentCount) {
            sync(() => db.updateVehicle(v.id, { revenue: v.revenue, rentCount: v.rentCount }));
          }
        });
        owners.forEach((o) => {
          const old = s.owners.find((x) => x.id === o.id)!;
          if (old.totalEarnings !== o.totalEarnings || old.pendingPayout !== o.pendingPayout) {
            sync(() => db.updateOwner(o.id, { totalEarnings: o.totalEarnings, pendingPayout: o.pendingPayout }));
          }
        });

        toast.success('Statistics recalculated', 'Revenue and earnings were rebuilt from the actual bookings.');
      },

      // Admin correction of an existing booking (wrong amounts, dates, status…). Only this
      // booking's own effect is changed: its old amounts are taken off the vehicle / owners
      // and the corrected ones added back, so other bookings' figures are never touched.
      editBooking: (id, updates, meta) => {
        const s = get();
        const prev = s.bookings.find((b) => b.id === id);
        if (!prev) return;
        const stamp = new Date().toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
        const audit = `[Corrected ${stamp} by ${meta.by}: ${meta.changes.join('; ')}${meta.reason ? ` — ${meta.reason}` : ''}]`;
        const entry: ActivityEntry = { at: new Date().toISOString(), by: meta.by, type: meta.type ?? 'Edited', text: `${meta.changes.join('; ')}${meta.reason ? ` — ${meta.reason}` : ''}` };
        const changes: Partial<Booking> = { ...updates, notes: [updates.notes ?? prev.notes, audit].filter(Boolean).join('\n'), activity: [...(prev.activity ?? []), entry] };
        const next: Booking = { ...prev, ...changes };
        if (updates.status === 'Completed' && prev.status !== 'Completed') textRentalCompleted(id);

        const live = (b: Booking) => b.status !== 'Cancelled';
        const comm = mainCommission(s.commissions, prev);
        const ownerOf = (vid: string) => s.vehicles.find((v) => v.id === vid)?.ownerId;
        const commPaid = comm?.status === 'Paid';
        // the car the customer has now; after a mid-trip exchange earlier cars keep their fixed share
        const current = (b: Booking) => { const l = legsOf(b); return l[l.length - 1]; };
        const legPaid = (commissionId?: string) => s.commissions.find((c) => c.id === commissionId)?.status === 'Paid';
        const referrerOf = (b: Booking) =>
          b.referral && b.referral !== 'Direct'
            ? s.owners.find((o) => o.name.trim().toLowerCase() === b.referral!.trim().toLowerCase())
            : undefined;

        // ── Deltas: remove the old booking's effect, add the corrected one ──
        const vDelta: Record<string, { revenue: number; count: number }> = {};
        const oDelta: Record<string, { total: number; pending: number }> = {};
        const addV = (vid: string, revenue: number, count: number) => {
          const d = (vDelta[vid] ??= { revenue: 0, count: 0 }); d.revenue += revenue; d.count += count;
        };
        const addO = (oid: string | undefined, total: number, pending: number) => {
          if (!oid) return;
          const d = (oDelta[oid] ??= { total: 0, pending: 0 }); d.total += total; d.pending += pending;
        };
        const apply = (b: Booking, sign: 1 | -1, currentPayout?: number) => {
          if (!live(b)) return;
          const legs = legsOf(b);
          legs.forEach((leg, i) => {
            const isCurrent = i === legs.length - 1;
            const p = isCurrent && currentPayout !== undefined ? currentPayout : leg.payout;
            const paid = isCurrent ? commPaid : legPaid(leg.commissionId);
            addV(leg.vehicleId, sign * leg.revenue, sign);
            addO(ownerOf(leg.vehicleId), sign * p, paid ? 0 : sign * p);
          });
          const ref = referrerOf(b), fee = b.referralFee ?? 0;
          if (ref && fee > 0) addO(ref.id, sign * fee, b.referralPaid ? 0 : sign * fee);
        };
        apply(prev, -1, comm?.ownerPayout);
        apply(next, 1);

        const exchanged = !!next.exchanges?.length;
        const commUpdates: Partial<Commission> | undefined = comm && {
          totalIncome: current(next).revenue, coordinatorFee: exchanged ? 0 : next.referralFee ?? 0, ownerPayout: current(next).payout,
          ...(exchanged ? {} : { commissionAmount: companyShareOf(next, next.companyShareType ? shareBaseOf(next) : next.totalAmount),
            ...(next.companyShareType ? { totalIncome: shareBaseOf(next) } : {}),
            commissionRate: next.companyShareType === 'percent' || next.companyShareType === 'percent_min' ? next.companyShareValue ?? 0 : 0 }),
          vehicleId: next.vehicleId, ownerId: ownerOf(next.vehicleId) ?? '', referral: next.referral ?? 'Direct',
        };
        const bookings = s.bookings.map((b) => (b.id === id ? next : b));
        // Vehicle status follows its live bookings (a vehicle in maintenance stays there)
        const statusFor = (v: Vehicle): Vehicle['status'] =>
          isOutOfUse(v.status) ? v.status
            : bookings.some((b) => b.vehicleId === v.id && b.status === 'Ongoing') ? 'Ongoing'
            : bookings.some((b) => b.vehicleId === v.id && b.status === 'Confirmed') ? 'Reserved'
            : 'Available';
        const touchedV = new Set([prev.vehicleId, next.vehicleId, ...Object.keys(vDelta)]);
        const vehicleUpdates: Record<string, Partial<Vehicle>> = {};
        s.vehicles.forEach((v) => {
          if (!touchedV.has(v.id)) return;
          const d = vDelta[v.id] ?? { revenue: 0, count: 0 };
          const u: Partial<Vehicle> = {};
          if (d.revenue) u.revenue = Math.max(0, v.revenue + d.revenue);
          if (d.count) u.rentCount = Math.max(0, v.rentCount + d.count);
          const st = statusFor(v);
          if (st !== v.status) u.status = st;
          if (Object.keys(u).length) vehicleUpdates[v.id] = u;
        });
        const ownerUpdates: Record<string, Partial<Owner>> = {};
        s.owners.forEach((o) => {
          const d = oDelta[o.id];
          if (!d || (!d.total && !d.pending)) return;
          ownerUpdates[o.id] = { totalEarnings: Math.max(0, o.totalEarnings + d.total), pendingPayout: Math.max(0, o.pendingPayout + d.pending) };
        });

        // earlier cars' commission rows (mid-trip exchanges) follow their part too — e.g. a payout adjustment
        const legRows: Record<string, Partial<Commission>> = {};
        legsOf(next).forEach((l) => {
          if (!l.commissionId) return;
          const c = s.commissions.find((x) => x.id === l.commissionId);
          if (c && c.status !== 'Paid' && Math.abs(c.ownerPayout - l.payout) > 0.005) legRows[c.id] = { ownerPayout: l.payout };
        });
        set((st) => ({
          bookings,
          commissions: st.commissions.map((c) => (commUpdates && c.id === comm!.id ? { ...c, ...commUpdates } : legRows[c.id] ? { ...c, ...legRows[c.id] } : c)),
          vehicles: st.vehicles.map((v) => (vehicleUpdates[v.id] ? { ...v, ...vehicleUpdates[v.id] } : v)),
          owners: st.owners.map((o) => (ownerUpdates[o.id] ? { ...o, ...ownerUpdates[o.id] } : o)),
        }));

        sync(() => db.updateBooking(id, changes));
        if (commUpdates) sync(() => db.updateCommission(comm!.id, commUpdates));
        Object.entries(legRows).forEach(([cid, u]) => sync(() => db.updateCommission(cid, u)));
        Object.entries(vehicleUpdates).forEach(([vid, u]) => sync(() => db.updateVehicle(vid, u)));
        Object.entries(ownerUpdates).forEach(([oid, u]) => sync(() => db.updateOwner(oid, u)));
        if (!meta.quiet) toast.success('Booking corrected', `${next.customerName}: ${meta.changes.length} change${meta.changes.length === 1 ? '' : 's'} saved.`);
      },

      // ── Full booking record ─────────────────────────────────────────────
      // Save fields on a booking and add a line to its history (silent — no toast)
      logBookingActivity: (id, entry, updates = {}) => {
        const b = get().bookings.find((x) => x.id === id);
        if (!b) return;
        const changes: Partial<Booking> = { ...updates, activity: [...(b.activity ?? []), { at: new Date().toISOString(), ...entry }] };
        set((s) => ({ bookings: s.bookings.map((x) => (x.id === id ? { ...x, ...changes } : x)) }));
        sync(() => db.updateBooking(id, changes));
      },

      // Payment ledger: every payment, advance, refund and deposit movement, with the totals kept in step
      recordPayment: (id, p) => {
        const b = get().bookings.find((x) => x.id === id);
        if (!b) return;
        const { silent, ...rest } = p;
        const entry: PaymentEntry = { ...rest, id: p.id ?? uid(), at: p.at ?? now() };
        const totals: Partial<Booking> =
          entry.kind === 'Payment'            ? { paidAmount: b.paidAmount + entry.amount, paymentMethod: entry.method }
          : entry.kind === 'Advance'          ? { advanceAmount: (b.advanceAmount ?? 0) + entry.amount, paymentMethod: entry.method }
          : entry.kind === 'Refund'           ? { paidAmount: Math.max(0, b.paidAmount - entry.amount) }
          : entry.kind === 'Deposit received' ? { depositAmount: (b.depositAmount ?? 0) + entry.amount, depositType: b.depositType ?? 'cash' }
          : { depositReturned: (b.depositReturned ?? 0) + entry.amount };
        const text = `Rs ${entry.amount.toLocaleString()} ${entry.kind.toLowerCase()} by ${entry.method}${entry.receiptNo ? ` (receipt ${entry.receiptNo})` : ''}${entry.note ? ` — ${entry.note}` : ''}`;
        get().logBookingActivity(id, { by: entry.by, type: entry.kind.startsWith('Deposit') ? 'Deposit' : 'Payment', text },
          { ...totals, payments: [...(b.payments ?? []), entry] });
        toast.success(`${entry.kind} recorded`, `Rs ${entry.amount.toLocaleString()} for ${b.customerName}.`);
        // A real payment gets the usual SMS receipt
        if (!silent && (entry.kind === 'Payment' || entry.kind === 'Advance') && entry.method !== SHOP_PAID_METHOD) {
          const after = { ...b, ...totals } as Booking;
          const balance = Math.max(0, after.totalAmount + (after.extraCharges ?? 0) - (after.discount ?? 0) - after.paidAmount - (after.advanceAmount ?? 0));
          const optIn = get().customers.find((c) => c.phone === b.customerPhone)?.smsOptIn;
          const cheque = /cheque/i.test(entry.method);
          const text = (link?: string | null) => sendSms(b.customerPhone, cheque
              ? smsTemplates.chequeCleared(b.customerName, entry.amount, balance, entry.receiptNo ? `no. ${entry.receiptNo}` : undefined, link ?? undefined)
              : smsTemplates.paymentReceived(b.customerName, entry.amount, balance, link ?? undefined, { kind: entry.kind, method: entry.method }),
            { category: cheque ? 'chequeCleared' : 'paymentReceived', role: 'customer', relatedId: id, optIn, transactional: true });
          // the filled receipt (advance / handover / final) goes with it — made a moment later, so a deposit
          // taken in the same save is on the handover receipt
          if (supabaseEnabled && entry.method !== 'Security deposit') {
            setTimeout(() => {
              const fresh = get().bookings.find((x) => x.id === id);
              const v = get().vehicles.find((x) => x.id === fresh?.vehicleId);
              void import('../lib/paymentReceipts')
                .then((m) => (fresh ? m.paymentReceiptLink(fresh, v, entry.id) : null))
                .catch(() => null)
                .then((link) => text(link));
            }, 2500);
          } else void text();
        }
        return entry.id;
      },

      verifyPayment: (id, entryId, by) => {
        const b = get().bookings.find((x) => x.id === id);
        const p = b?.payments?.find((x) => x.id === entryId);
        if (!b || !p) return 'Payment not found.';
        if (!p.toVerify) return 'This payment does not need verifying.';
        if (p.verifiedAt) return `Already verified by ${p.verifiedBy}.`;
        const at = now();
        get().logBookingActivity(id, { by, type: p.kind.startsWith('Deposit') ? 'Deposit' : 'Payment',
          text: `Verified: Rs ${p.amount.toLocaleString()} ${p.kind.toLowerCase()} by ${p.method} taken by ${p.by} has reached the company` },
          { payments: (b.payments ?? []).map((x) => (x.id === entryId ? { ...x, verifiedBy: by, verifiedAt: at } : x)) });
        toast.success('Payment verified', `${b.customerName}: Rs ${p.amount.toLocaleString()} ${p.kind.toLowerCase()}.`);
        // a bank transfer / online payment noted at the pickup: once all of it is verified, the customer is told it arrived — with the receipt
        const after = get().bookings.find((x) => x.id === id)!;
        if (p.atPickup && isTransferMethod(p.method) && !transferPending(after)) {
          const parts = pickupPayments(after).filter((x) => isTransferMethod(x.method));
          const total = parts.reduce((s, x) => s + x.amount, 0);
          const v = get().vehicles.find((x) => x.id === after.vehicleId);
          const send = (link?: string | null) => {
            const fresh = get().bookings.find((x) => x.id === id) ?? after;
            void Promise.resolve(sendSms(fresh.customerPhone, smsTemplates.transferConfirmed(fresh.customerName, total, p.method, priceBreakdown(fresh, v).due, link ?? undefined),
              { category: 'paymentReceived', role: 'customer', relatedId: id, optIn: optInOf(fresh.customerPhone), transactional: true }))
              .then((ok) => { if (ok) get().logBookingActivity(id, { by: 'System', type: 'Message', text: `Customer texted that the ${p.method.toLowerCase()} of Rs ${total.toLocaleString()} was received, with the receipt` }); });
          };
          const first = parts[0];
          if (supabaseEnabled && first) void import('../lib/paymentReceipts').then((m) => m.paymentReceiptLink(after, v, first.id)).catch(() => null).then(send);
          else send();
        }
        return null;
      },

      // Pay (part of) the bill from the cash deposit held: a payment "from the security deposit" on the bill,
      // and the same amount marked as used on the deposit — so it is counted once, and the rest can be returned.
      payFromDeposit: (id, amount, by) => {
        const b = get().bookings.find((x) => x.id === id);
        if (!b || b.depositType !== 'cash') return;
        const held = Math.max(0, (b.depositAmount ?? 0) - (b.depositReturned ?? 0) - (b.depositDeduction ?? 0));
        const amt = Math.min(Math.round(amount), held);
        if (amt <= 0) return;
        get().recordPayment(id, { kind: 'Payment', amount: amt, method: 'Security deposit', note: 'Paid from the security deposit', by });
        const fresh = get().bookings.find((x) => x.id === id)!;
        get().logBookingActivity(id, { by, type: 'Deposit', text: `Rs ${amt.toLocaleString()} of the deposit used for the bill${held - amt > 0 ? ` — Rs ${(held - amt).toLocaleString()} still held` : ''}` }, {
          depositDeduction: (fresh.depositDeduction ?? 0) + amt,
          depositNotes: [fresh.depositNotes, `Rs ${amt.toLocaleString()} used for the bill`].filter(Boolean).join('; '),
        });
      },

      // Close out a cash deposit: what goes back to the customer and what is kept (and why)
      settleDeposit: (id, st, by) => {
        const b = get().bookings.find((x) => x.id === id);
        if (!b) return;
        const entries: PaymentEntry[] = st.returned > 0
          ? [{ id: uid(), at: now(), kind: 'Deposit returned', amount: st.returned, method: st.method, by, note: st.notes || undefined }] : [];
        get().logBookingActivity(id, {
          by, type: 'Deposit',
          text: `Deposit settled — returned Rs ${st.returned.toLocaleString()}${st.deduction ? `, kept Rs ${st.deduction.toLocaleString()}` : ''}${st.notes ? ` (${st.notes})` : ''}`,
        }, {
          depositReturned: (b.depositReturned ?? 0) + st.returned, depositDeduction: (b.depositDeduction ?? 0) + st.deduction,
          depositNotes: [b.depositNotes, st.notes].filter(Boolean).join('; ') || undefined,
          payments: [...(b.payments ?? []), ...entries],
        });
        toast.success('Deposit settled', `${b.customerName}: deposit closed.`);
      },

      // Fines, tolls, damage… charged to the customer go onto the bill (extra charges)
      addCharge: (id, c) => {
        const b = get().bookings.find((x) => x.id === id);
        if (!b) return;
        const charge: ExtraCharge = { ...c, id: c.id ?? uid(), at: now(), status: 'Charged' };
        const off = c.amount < 0;   // a deduction: money off the bill
        get().logBookingActivity(id, { by: c.by, type: 'Charge', text: off ? `Deduction Rs ${(-c.amount).toLocaleString()} off the bill${c.note ? ` — ${c.note}` : ''}` : `${c.kind} Rs ${c.amount.toLocaleString()} added${c.note ? ` — ${c.note}` : ''}` },
          { charges: [...(b.charges ?? []), charge], extraCharges: (b.extraCharges ?? 0) + c.amount });
        if (off) toast.success('Deduction recorded', `Rs ${(-c.amount).toLocaleString()} off the bill${c.note ? ` — ${c.note}` : ''}.`);
        else toast.success('Charge added', `${c.kind}: Rs ${c.amount.toLocaleString()} added to the bill.`);
        get().refreshPayout(id);
        return charge.id;
      },

      // The commission and the owner's share follow the final bill (rent + charges − discount):
      // worked out again when a charge is added or removed — until the owner is paid.
      correctPayment: (id, entryId, amount, reason, by, kind) => {
        const b = get().bookings.find((x) => x.id === id);
        const p = b?.payments?.find((x) => x.id === entryId);
        if (!b || !p) return 'Payment not found.';
        if (!(amount >= 0) || !reason.trim()) return 'Enter the right amount and why it is changed.';
        if (p.method === 'Security deposit') return 'A payment from the deposit is changed by settling the deposit again.';
        if (p.method === SHOP_PAID_METHOD) return 'A shop repair taken off the bill is changed on its breakdown (reverse it there).';
        const amt = Math.round(amount);
        const to = kind ?? p.kind;
        if (to === p.kind && amt === p.amount) return null;
        // only money coming in can change type (an advance that was really the deposit, a payment that was an advance…)
        const IN: PaymentKind[] = ['Advance', 'Payment', 'Deposit received'];
        if (to !== p.kind && (!IN.includes(p.kind) || !IN.includes(to))) return 'Only an advance, a payment or a deposit received can change type.';
        if (to === 'Deposit received' && p.kind !== to && b.depositType && b.depositType !== 'cash') return 'This booking holds a vehicle or an item as the deposit, not cash.';
        // take the old entry out of the totals, then put the new one in
        const t = { paidAmount: b.paidAmount, advanceAmount: b.advanceAmount ?? 0, depositAmount: b.depositAmount ?? 0, depositReturned: b.depositReturned ?? 0 };
        const apply = (k: PaymentKind, a: number) => {
          if (k === 'Payment') t.paidAmount += a; else if (k === 'Advance') t.advanceAmount += a; else if (k === 'Refund') t.paidAmount -= a;
          else if (k === 'Deposit received') t.depositAmount += a; else t.depositReturned += a;
        };
        apply(p.kind, -p.amount); apply(to, amt);
        if ((p.kind === 'Deposit received' || to === 'Deposit received') && t.depositAmount < t.depositReturned + (b.depositDeduction ?? 0))
          return 'More of the deposit has already been given back or used than this would leave.';
        const totals: Partial<Booking> = {
          paidAmount: Math.max(0, t.paidAmount), advanceAmount: Math.max(0, t.advanceAmount), depositAmount: Math.max(0, t.depositAmount), depositReturned: Math.max(0, t.depositReturned),
          ...(to === 'Deposit received' && !b.depositType ? { depositType: 'cash' as const } : {}),
        };
        const what = [to !== p.kind ? `${p.kind} → ${to}` : '', amt !== p.amount ? `Rs ${p.amount.toLocaleString()} → Rs ${amt.toLocaleString()}` : ''].filter(Boolean).join(', ');
        const fixed = { ...p, kind: to, amount: amt, note: [p.note, `corrected (${what}) — ${reason.trim()}`].filter(Boolean).join(' · ') };
        get().logBookingActivity(id, { by, type: to.startsWith('Deposit') || p.kind.startsWith('Deposit') ? 'Deposit' : 'Payment', text: `${p.kind} corrected: ${what} — ${reason.trim()}` },
          { ...totals, payments: (b.payments ?? []).map((x) => (x.id === entryId ? fixed : x)) });
        toast.success('Payment corrected', `${b.customerName}: ${what}.`);
        return null;
      },
      splitDeposit: (id, entryId, deposit, by) => {
        const b = get().bookings.find((x) => x.id === id);
        const p = b?.payments?.find((x) => x.id === entryId);
        if (!b || !p) return 'Payment not found.';
        if (p.kind !== 'Advance' && p.kind !== 'Payment') return 'Only an advance or a payment can have part of it marked as the deposit.';
        if (p.method === 'Security deposit' || p.method === SHOP_PAID_METHOD) return 'This entry is not money the customer handed over.';
        if (b.depositType && b.depositType !== 'cash') return 'This booking holds a vehicle or an item as the deposit, not cash.';
        const d = Math.round(deposit);
        if (!(d > 0) || d > p.amount) return `Enter an amount between Rs 1 and Rs ${p.amount.toLocaleString()}.`;
        if (d === p.amount) return get().correctPayment(id, entryId, d, 'the whole amount was the security deposit', by, 'Deposit received');
        const rest = p.amount - d;
        const dep: PaymentEntry = { id: uid(), at: p.at, kind: 'Deposit received', amount: d, method: p.method, by: p.by,
          ...(p.receiptNo ? { receiptNo: p.receiptNo } : {}), ...(p.accountId ? { accountId: p.accountId } : {}), note: `part of the ${p.kind.toLowerCase()} of Rs ${p.amount.toLocaleString()} — marked as the deposit by ${by}` };
        const kept = { ...p, amount: rest, note: [p.note, `Rs ${d.toLocaleString()} of Rs ${p.amount.toLocaleString()} marked as the deposit`].filter(Boolean).join(' · ') };
        const payments = (b.payments ?? []).flatMap((x) => (x.id === entryId ? [kept, dep] : [x]));
        get().logBookingActivity(id, { by, type: 'Deposit', text: `Rs ${d.toLocaleString()} of the ${p.kind.toLowerCase()} (Rs ${p.amount.toLocaleString()}, ${p.method}) marked as the security deposit — ${p.kind.toLowerCase()} now Rs ${rest.toLocaleString()}` }, {
          payments,
          ...(p.kind === 'Payment' ? { paidAmount: Math.max(0, b.paidAmount - d) } : { advanceAmount: Math.max(0, (b.advanceAmount ?? 0) - d) }),
          depositAmount: (b.depositAmount ?? 0) + d,
          ...(!b.depositType ? { depositType: 'cash' as const } : {}),
        });
        toast.success('Deposit marked', `${b.customerName}: Rs ${d.toLocaleString()} is now the security deposit.`);
        return null;
      },
      itemiseLegacy: (id, entries, by, from) => {
        const b = get().bookings.find((x) => x.id === id);
        if (!b) return 'Booking not found.';
        if (!entries.length || entries.some((e) => !(e.amount > 0))) return 'Enter an amount on every line.';
        const all = [...(b.payments ?? []), ...entries];
        const sum = (k: PaymentEntry['kind']) => all.filter((p) => p.kind === k).reduce((s, p) => s + p.amount, 0);
        // the type changed while itemising (a line saved as the deposit was really an advance, or the other way): move the money across
        const inSum = (k: PaymentKind) => entries.filter((e) => e.kind === k).reduce((s, e) => s + e.amount, 0);
        if (from && entries.some((e) => (from.kind === 'Deposit received') !== (e.kind === 'Deposit received'))) {
          if (entries.reduce((s, e) => s + e.amount, 0) !== from.amount) return `The lines must add up to Rs ${from.amount.toLocaleString()}.`;
          const fromDep = from.kind === 'Deposit received';
          const depositAmount = (b.depositAmount ?? 0) - (fromDep ? from.amount : 0) + inSum('Deposit received');
          if (inSum('Deposit received') > 0 && b.depositType && b.depositType !== 'cash') return 'This booking holds a vehicle or an item as the deposit, not cash.';
          if (depositAmount < (b.depositReturned ?? 0) + (b.depositDeduction ?? 0)) return 'More of the deposit has already been given back or used than this would leave.';
          // a legacy payment line is replaced by its entries; from the deposit line, the money is added on top
          const totals: Partial<Booking> = fromDep
            ? { paidAmount: b.paidAmount + inSum('Payment'), advanceAmount: (b.advanceAmount ?? 0) + inSum('Advance') }
            : { paidAmount: sum('Payment') - sum('Refund'), advanceAmount: sum('Advance') };
          get().logBookingActivity(id, { by, type: 'Payment', text: `Payment log itemised (${from.kind} line of Rs ${from.amount.toLocaleString()}): ${entries.map((e) => `${e.kind} Rs ${e.amount.toLocaleString()} on ${e.at.slice(0, 10)}`).join(', ')}` },
            { payments: all, ...totals, depositAmount, ...(depositAmount > 0 && !b.depositType ? { depositType: 'cash' as const } : {}) });
          toast.success('Payment log updated', `${b.customerName}: ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'} recorded.`);
          return null;
        }
        const paidAmount = sum('Payment') - sum('Refund'), advanceAmount = sum('Advance');
        // the same money, just itemised: the paid total (and the cash deposit) must not change
        if (Math.abs(paidAmount + advanceAmount - (b.paidAmount + (b.advanceAmount ?? 0))) >= 1 && entries.some((e) => e.kind !== 'Deposit received'))
          return `The payments must add up to Rs ${(b.paidAmount + (b.advanceAmount ?? 0) - ((b.payments ?? []).filter((p) => p.kind === 'Payment' || p.kind === 'Advance').reduce((s, p) => s + p.amount, 0) - (b.payments ?? []).filter((p) => p.kind === 'Refund').reduce((s, p) => s + p.amount, 0))).toLocaleString()}.`;
        const depNow = sum('Deposit received');
        if (entries.some((e) => e.kind === 'Deposit received') && b.depositType === 'cash' && Math.abs(depNow - (b.depositAmount ?? 0)) >= 1)
          return `The deposit lines must add up to Rs ${((b.depositAmount ?? 0) - (b.payments ?? []).filter((p) => p.kind === 'Deposit received').reduce((s, p) => s + p.amount, 0)).toLocaleString()}.`;
        get().logBookingActivity(id, { by, type: 'Payment', text: `Payment log itemised: ${entries.map((e) => `${e.kind} Rs ${e.amount.toLocaleString()} on ${e.at.slice(0, 10)}`).join(', ')}` },
          { payments: all, paidAmount, advanceAmount });
        toast.success('Payment log updated', `${b.customerName}: ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'} recorded.`);
        return null;
      },
      createPayoutLine: (id) => {
        const st = get();
        const b = st.bookings.find((x) => x.id === id);
        if (!b) return 'Booking not found.';
        if (b.status === 'Cancelled') return 'The booking is cancelled.';
        if (b.exchanges?.length) return 'The car was exchanged — its payout lines are made per car.';
        if (mainCommission(st.commissions, b)) return 'It already has an owner payout line.';
        const v = st.vehicles.find((x) => x.id === b.vehicleId);
        if (!v?.ownerId) return 'The car has no owner set.';
        const base = b.companyShareType ? shareBaseOf(b) : b.totalAmount;
        const row: Commission = {
          id: uid(), bookingId: b.id, vehicleId: b.vehicleId, ownerId: v.ownerId, referral: b.referral ?? 'Direct',
          totalIncome: base, commissionRate: b.companyShareType === 'percent' || b.companyShareType === 'percent_min' ? b.companyShareValue ?? 0 : 0,
          commissionAmount: companyShareOf(b, base), ownerPayout: legsOf(b)[0].payout, coordinatorFee: b.referralFee ?? 0,
          status: 'Pending', createdAt: now(), note: 'Payout line created later — it was missing on the booking',
        };
        const owner = st.owners.find((o) => o.id === v.ownerId);
        const ownerU = owner ? { totalEarnings: owner.totalEarnings + row.ownerPayout, pendingPayout: owner.pendingPayout + row.ownerPayout } : null;
        set((s) => ({ commissions: [...s.commissions, row], owners: ownerU ? s.owners.map((o) => (o.id === owner!.id ? { ...o, ...ownerU } : o)) : s.owners }));
        sync(() => db.insertCommission(row));
        if (ownerU) sync(() => db.updateOwner(owner!.id, ownerU));
        return null;
      },
      refreshPayout: (id) => {
        const st = get();
        const b = st.bookings.find((x) => x.id === id);
        if (!b || !b.companyShareType || b.exchanges?.length || b.status === 'Cancelled') return;
        const c = mainCommission(st.commissions, b);
        if (!c || c.status === 'Paid' || c.settlementId) return;
        const base = shareBaseOf(b);
        const commissionAmount = companyShareOf(b, base);
        const ownerPayout = legsOf(b)[0].payout;
        if (Math.abs(c.ownerPayout - ownerPayout) < 0.5 && c.commissionAmount === commissionAmount && c.totalIncome === base) return;
        const delta = ownerPayout - c.ownerPayout;
        const updates: Partial<Commission> = { ownerPayout, commissionAmount, totalIncome: base };
        const owner = st.owners.find((o) => o.id === c.ownerId);
        const ownerUpdates: Partial<Owner> | undefined = owner && delta
          ? { totalEarnings: Math.max(0, owner.totalEarnings + delta), pendingPayout: Math.max(0, owner.pendingPayout + delta) } : undefined;
        set((s) => ({
          commissions: s.commissions.map((x) => (x.id === c.id ? { ...x, ...updates } : x)),
          owners: ownerUpdates ? s.owners.map((o) => (o.id === owner!.id ? { ...o, ...ownerUpdates } : o)) : s.owners,
        }));
        sync(() => db.updateCommission(c.id, updates));
        if (ownerUpdates) sync(() => db.updateOwner(owner!.id, ownerUpdates));
      },
      waiveCharge: (id, chargeId, by) => {
        const b = get().bookings.find((x) => x.id === id);
        const c = b?.charges?.find((x) => x.id === chargeId);
        if (!b || !c || c.status === 'Waived') return;
        get().logBookingActivity(id, { by, type: 'Charge', text: c.amount < 0 ? `Deduction Rs ${(-c.amount).toLocaleString()} removed — back on the bill${c.note ? ` (${c.note})` : ''}` : `${c.kind} Rs ${c.amount.toLocaleString()} waived` }, {
          charges: (b.charges ?? []).map((x) => (x.id === chargeId ? { ...x, status: 'Waived' as const } : x)),
          extraCharges: (b.extraCharges ?? 0) - c.amount,
          // the extra-km charge split per km goes with it (0 = no split)
          ...((b.companyKmCharge ?? 0) > 0 && c.note?.startsWith('Extra km') && Math.abs(c.amount - (b.companyKmCharge ?? 0)) < 1 ? { companyKmCharge: 0 } : {}),
        });
        // a deduction the owner carried: their payout goes back up
        if (c.ownerAdjustmentId) get().reverseOwnerPayoutAdjustment(id, c.ownerAdjustmentId, by);
        if (c.ownerOwedId && get().commissions.find((x) => x.id === c.ownerOwedId)?.status !== 'Paid') get().updateSwapPayout(c.ownerOwedId, 0, 'Deduction removed — nothing owed');
        get().refreshPayout(id);
      },

      reportPayment: (id, r, by) => {
        const b = get().bookings.find((x) => x.id === id);
        if (!b || !(r.amount > 0)) return;
        const report: PaymentReport = { ...r, id: uid(), at: now(), by, status: 'reported', amount: Math.round(r.amount) };
        get().logBookingActivity(id, { by, type: 'Payment', text: `${by} reported: the customer says they paid Rs ${report.amount.toLocaleString()} (${r.kind.toLowerCase()}, ${r.method}${r.reference ? `, ref ${r.reference}` : ''}) — waiting for Finance to record it` },
          { paymentReports: [...(b.paymentReports ?? []), report] });
        toast.success('Sent to Finance', `Rs ${report.amount.toLocaleString()} — Finance records it once they see the money (Payment checks).`);
      },

      recordCheque: (id, c, by) => {
        const b = get().bookings.find((x) => x.id === id);
        if (!b || !(c.amount > 0)) return;
        const report: PaymentReport = { id: uid(), at: now(), by, status: 'reported', kind: c.kind, amount: Math.round(c.amount), method: 'Cheque',
          reference: c.chequeNo?.trim() || undefined, chequeNo: c.chequeNo?.trim() || undefined, bank: c.bank?.trim() || undefined, chequeDate: c.chequeDate || undefined, note: c.note?.trim() || undefined };
        const what = [report.chequeNo && `no. ${report.chequeNo}`, report.bank, report.chequeDate && `dated ${report.chequeDate}`].filter(Boolean).join(', ');
        get().logBookingActivity(id, { by, type: 'Payment', text: `Cheque received: Rs ${report.amount.toLocaleString()} (${c.kind.toLowerCase()}${what ? `, ${what}` : ''}) — pending verification and clearance, not counted as paid yet` },
          { paymentReports: [...(b.paymentReports ?? []), report] });
        toast.success('Cheque recorded — pending clearance', `Rs ${report.amount.toLocaleString()} counts as paid once Finance marks it cleared.`);
        const optIn = get().customers.find((x) => x.phone === b.customerPhone)?.smsOptIn;
        void sendSms(b.customerPhone, smsTemplates.chequeReceived(b.customerName, report.amount, c.kind, [report.chequeNo && `no. ${report.chequeNo}`, report.bank].filter(Boolean).join(', ') || undefined),
          { category: 'chequeReceived', role: 'customer', relatedId: id, optIn, transactional: true });
      },

      clearCheque: (id, reportId, by, accountId) => {
        const r = get().bookings.find((x) => x.id === id)?.paymentReports?.find((x) => x.id === reportId);
        if (!r) return 'Cheque not found.';
        return get().handlePaymentReport(id, reportId, { record: { amount: r.amount, method: 'Cheque', receiptNo: r.chequeNo, ...(accountId ? { accountId } : {}) } }, by);
      },

      bounceCheque: (id, reportId, reason, tell, by) => {
        const b = get().bookings.find((x) => x.id === id);
        const r = b?.paymentReports?.find((x) => x.id === reportId);
        if (!b || !r) return 'Cheque not found.';
        const err = get().handlePaymentReport(id, reportId, { reject: reason.trim() || 'Cheque not cleared by the bank' }, by);
        if (err) return err;
        if (tell) {
          void sendSms(b.customerPhone, smsTemplates.chequeBounced(b.customerName, r.amount, [r.chequeNo && `no. ${r.chequeNo}`, r.bank].filter(Boolean).join(', ') || undefined),
            { category: 'chequeBounced', role: 'customer', relatedId: id, optIn: get().customers.find((x) => x.phone === b.customerPhone)?.smsOptIn, transactional: true });
        }
        return null;
      },

      handlePaymentReport: (id, reportId, outcome, by) => {
        const b = get().bookings.find((x) => x.id === id);
        const r = b?.paymentReports?.find((x) => x.id === reportId);
        if (!b || !r) return 'Report not found.';
        if (r.status !== 'reported') return 'This report was already handled.';
        if ('reject' in outcome) {
          if (!outcome.reject.trim()) return 'Say why (e.g. not in the bank yet, wrong amount).';
          get().logBookingActivity(id, { by, type: 'Payment', text: `Reported payment of Rs ${r.amount.toLocaleString()} (by ${r.by}) not recorded: ${outcome.reject.trim()}` }, {
            paymentReports: (b.paymentReports ?? []).map((x) => (x.id === reportId ? { ...x, status: 'rejected' as const, handledBy: by, handledAt: now(), handledNote: outcome.reject.trim() } : x)),
          });
          return null;
        }
        const p = outcome.record;
        if (!(p.amount > 0)) return 'Enter the amount received.';
        const paymentId = get().recordPayment(id, { kind: r.kind, amount: Math.round(p.amount), method: p.method, receiptNo: p.receiptNo?.trim() || r.reference, by,
          note: `Reported by ${r.by}${r.note ? ` — ${r.note}` : ''}`, ...(p.accountId ? { accountId: p.accountId } : {}) });
        if (!paymentId) return 'The payment was not recorded.';
        const fresh = get().bookings.find((x) => x.id === id)!;
        get().logBookingActivity(id, { by, type: 'Payment', text: `Reported payment of Rs ${r.amount.toLocaleString()} (by ${r.by}) checked and recorded${Math.round(p.amount) !== r.amount ? ` as Rs ${Math.round(p.amount).toLocaleString()}` : ''}` }, {
          paymentReports: (fresh.paymentReports ?? []).map((x) => (x.id === reportId ? { ...x, status: 'recorded' as const, handledBy: by, handledAt: now(), paymentId } : x)),
        });
        return null;
      },

      completeBill: (id, by) => {
        const b = get().bookings.find((x) => x.id === id);
        const ret = b?.checklists?.return;
        if (!b || !ret) return;
        get().logBookingActivity(id, { by, type: 'Payment', text: `Final bill completed by ${by}` },
          { checklists: { ...(b.checklists ?? {}), return: { ...ret, billPending: false, billedAt: now(), billedBy: by } } });
        textRentalCompleted(id, true);
      },

      setDriverPaid: (id, chargeId, paid, by) => {
        const b = get().bookings.find((x) => x.id === id);
        const c = b?.charges?.find((x) => x.id === chargeId);
        if (!b || !c || c.kind !== 'Driver') return;
        const pay = Math.max(0, Math.round(c.driverPay ?? c.amount));
        get().logBookingActivity(id, { by, type: 'Charge', text: paid
            ? `Driver ${c.driverName ?? ''} paid Rs ${pay.toLocaleString()} (${paid.method}, ${paid.on})`
            : `Driver ${c.driverName ?? ''} pay of Rs ${pay.toLocaleString()} marked not paid` }, {
          charges: (b.charges ?? []).map((x) => (x.id === chargeId
            ? (paid ? { ...x, driverPaidOn: paid.on, driverPaidMethod: paid.method, driverPaidBy: by } : { ...x, driverPaidOn: undefined, driverPaidMethod: undefined, driverPaidBy: undefined })
            : x)),
        });
        toast.success(paid ? 'Driver paid' : 'Marked not paid', `${c.driverName ?? 'Driver'} · Rs ${pay.toLocaleString()}`);
      },

      // Pickup / return handover with its checklist — starts or completes the rental
      adjustOwnerPayout: (bookingId, a) => {
        const b = get().bookings.find((x) => x.id === bookingId);
        if (!b) return 'Booking not found.';
        if (!(Math.abs(a.amount) > 0)) return 'Enter an amount.';
        if (!legsOf(b).some((l) => l.vehicleId === a.vehicleId)) return 'That vehicle is not on this booking.';
        const legs = legsOf(b);
        const leg = [...legs].reverse().find((l) => l.vehicleId === a.vehicleId)!;
        const commId = leg.commissionId ?? mainCommission(get().commissions, b)?.id;
        if (get().commissions.find((c) => c.id === commId)?.status === 'Paid') return 'That owner payout is already marked paid — record a reimbursement from the owner instead.';
        if (a.amount > leg.payout + 0.005) return `The owner only earns Rs ${Math.round(leg.payout).toLocaleString('en-LK')} on this booking — deduct at most that, and record the rest as owed.`;
        const adj: PayoutAdjustment = { ...a, id: a.id ?? uid(), at: now() };
        if ((b.payoutAdjustments ?? []).some((x) => x.id === adj.id)) return null;   // already applied
        get().editBooking(bookingId, { payoutAdjustments: [...(b.payoutAdjustments ?? []), adj] }, {
          by: a.by, type: 'Edited', changes: [`Owner payout ${a.amount > 0 ? 'reduced' : 'increased'} by Rs ${Math.abs(a.amount).toLocaleString('en-LK')}`], reason: a.reason,
        });
        return null;
      },

      reverseOwnerPayoutAdjustment: (bookingId, adjustmentId, by) => {
        const b = get().bookings.find((x) => x.id === bookingId);
        const adj = b?.payoutAdjustments?.find((x) => x.id === adjustmentId);
        if (!b || !adj) return 'Adjustment not found.';
        if (adj.reversedAt) return null;
        get().editBooking(bookingId, {
          payoutAdjustments: (b.payoutAdjustments ?? []).map((x) => (x.id === adjustmentId ? { ...x, reversedAt: now(), reversedBy: by } : x)),
        }, { by, type: 'Edited', changes: [`Owner payout adjustment of Rs ${Math.abs(adj.amount).toLocaleString('en-LK')} reversed`], reason: adj.reason });
        return null;
      },

      exchangeVehicle: (bookingId, x) => {
        const s = get();
        const b = s.bookings.find((v) => v.id === bookingId);
        if (!b) return 'Booking not found.';
        if (b.status !== 'Ongoing') return 'Only a rental in progress can have its vehicle exchanged.';
        const swapNote = breakdownHooks.activeSwapNote?.(bookingId);
        if (swapNote) return swapNote;
        if (pendingStartCar(b)) return 'This rental started with another car — record the change to the booked car first.';
        if (x.toVehicleId === b.vehicleId) return 'Choose a different vehicle.';
        const from = s.vehicles.find((v) => v.id === b.vehicleId);
        const to = s.vehicles.find((v) => v.id === x.toVehicleId);
        if (!from || !to) return 'Vehicle not found.';
        const comm = mainCommission(s.commissions, b);
        if (comm?.status === 'Paid') return 'The owner payout for this booking is already marked paid — change it in Commissions first.';
        const atDate = new Date(x.at);
        if (!get().isVehicleAvailable(to.id, atDate.toLocaleDateString('en-CA'), b.endDate, b.id, atDate.toTimeString().slice(0, 5), b.endTime)) {
          return `${to.brand} ${to.model} is not free from the exchange time to the end of this booking.`;
        }

        const p = previewExchange(b, x.fromDays, to.dailyRent);
        const ownerOf = (vid: string) => s.vehicles.find((v) => v.id === vid)?.ownerId;
        const comp = x.compensation && x.compensation.amount > 0 ? x.compensation : undefined;
        const pickupKm = b.checklists?.pickup?.odometer;
        const ex: VehicleExchange = {
          id: uid(), at: x.at, by: x.by, fromVehicleId: from.id, toVehicleId: to.id,
          fromDays: p.fromDays, fromRevenue: p.fromRevenue, fromPayout: p.fromPayout, toRate: to.dailyRent,
          commissionId: uid(), reason: x.reason, ...(x.details ? { details: x.details } : {}),
          ...(b.checklists?.pickup ? { pickup: b.checklists.pickup } : {}),
          returned: x.returned, delivered: x.delivered,
          ...(pickupKm !== undefined ? { kmDriven: Math.max(0, x.returned.odometer - pickupKm) } : {}),
          ...(x.damage?.description ? { damage: x.damage } : {}),
          ...(comp ? { compensation: comp } : {}),
        };
        const name = (v: Vehicle) => `${v.brand} ${v.model} (${v.vehicleNumber})`;
        const rsF = (n: number) => `Rs ${Math.round(n).toLocaleString('en-LK')}`;

        // customer charges: damage they pay for, and the owner's lost days if they cover them
        const today = x.at.slice(0, 10);
        const newCharges: ExtraCharge[] = [
          ...(x.damage?.payer === 'Customer' && (x.damage.amount ?? 0) > 0
            ? [{ id: uid(), kind: 'Damage' as const, amount: x.damage.amount!, date: today, note: `${name(from)}: ${x.damage.description}`, status: 'Charged' as const, by: x.by, at: now() }] : []),
          ...(comp?.paidBy === 'Customer'
            ? [{ id: uid(), kind: 'Other' as const, amount: comp.amount, date: today, note: `Owner compensation for lost days — ${name(from)}`, status: 'Charged' as const, by: x.by, at: now() }] : []),
        ];
        const extra = newCharges.reduce((sum, c) => sum + c.amount, 0);
        const text = [
          `Vehicle exchanged: ${name(from)} → ${name(to)} — ${x.reason}${x.details ? ` (${x.details})` : ''}`,
          `${from.vehicleNumber}: ${p.fromDays} day${p.fromDays === 1 ? '' : 's'}, owner gets ${rsF(p.fromPayout + (comp?.amount ?? 0))}; ${to.vehicleNumber}: ${p.toDays} day${p.toDays === 1 ? '' : 's'} × ${rsF(to.dailyRent)} = ${rsF(p.toPayout)}`,
          ...(x.damage?.description ? [`Damage: ${x.damage.description} — paid by ${x.damage.payer}${x.damage.amount ? ` (${rsF(x.damage.amount)})` : ''}`] : []),
        ].join('. ');
        const deliveredList: HandoverChecklist = { at: x.at, by: x.by, odometer: x.delivered.odometer, fuel: x.delivered.fuel, items: {}, notes: `Replacement for ${name(from)}` };
        const bookingChanges: Partial<Booking> = {
          vehicleId: to.id,
          exchanges: [...(b.exchanges ?? []), ex],
          checklists: { ...(b.checklists ?? {}), pickup: deliveredList },
          ...(newCharges.length ? { charges: [...(b.charges ?? []), ...newCharges], extraCharges: (b.extraCharges ?? 0) + extra } : {}),
          activity: [...(b.activity ?? []), { at: now(), by: x.by, type: 'Swapped' as const, text }],
        };
        const next: Booking = { ...b, ...bookingChanges };
        const legsBefore = legsOf(b), legsAfter = legsOf(next);
        const curBefore = legsBefore[legsBefore.length - 1], curAfter = legsAfter[legsAfter.length - 1];

        // commissions: the main row follows the new car; the old car's part gets its own row
        const mainUpdates: Partial<Commission> = {
          vehicleId: to.id, ownerId: ownerOf(to.id) ?? '', totalIncome: curAfter.revenue, ownerPayout: curAfter.payout, coordinatorFee: 0,
        };
        const legComm: Commission = {
          id: ex.commissionId, bookingId: b.id, vehicleId: from.id, ownerId: ownerOf(from.id) ?? '',
          referral: b.referral ?? 'Direct', totalIncome: p.fromRevenue, commissionRate: 0, commissionAmount: 0,
          // includes any payout adjustment already made for this car
          ownerPayout: legsAfter.find((l) => l.commissionId === ex.commissionId)?.payout ?? p.fromPayout + (comp?.amount ?? 0), coordinatorFee: p.isFirst ? b.referralFee ?? 0 : 0,
          status: 'Pending', createdAt: now(),
        };

        // older bookings may have no commission row — the replacement's share then gets a new one
        const newMain: Commission | null = comm ? null : {
          id: uid(), bookingId: b.id, referral: b.referral ?? 'Direct', commissionRate: 0, commissionAmount: 0,
          status: 'Pending', createdAt: now(), ...(mainUpdates as Required<Pick<Commission, 'vehicleId' | 'ownerId' | 'totalIncome' | 'ownerPayout' | 'coordinatorFee'>>),
        };
        // owners: rebuild both owners' totals from their commission rows (the record of what they earn),
        // the same way "Recalculate statistics" does — so the split is exact whatever the totals were before
        const commissions = [...s.commissions.map((c) => (comm && c.id === comm.id ? { ...c, ...mainUpdates } : c)), legComm, ...(newMain ? [newMain] : [])];
        const bookingsAfter = s.bookings.map((v) => (v.id === b.id ? next : v));
        const liveIds = new Set(bookingsAfter.filter((v) => v.status !== 'Cancelled').map((v) => v.id));
        const ownerUpdates: Record<string, Partial<Owner>> = {};
        new Set([ownerOf(from.id), ownerOf(to.id)].filter(Boolean) as string[]).forEach((oid) => {
          const mine = commissions.filter((c) => c.ownerId === oid && liveIds.has(c.bookingId));
          const referrals = bookingsAfter.filter((v) => liveIds.has(v.id) && (v.referralFee ?? 0) > 0
            && v.referral && s.owners.find((o) => o.id === oid)?.name.trim().toLowerCase() === v.referral.trim().toLowerCase());
          ownerUpdates[oid] = {
            totalEarnings: mine.reduce((sum, c) => sum + c.ownerPayout, 0) + referrals.reduce((sum, v) => sum + (v.referralFee ?? 0), 0),
            pendingPayout: mine.filter((c) => c.status !== 'Paid').reduce((sum, c) => sum + c.ownerPayout, 0)
              + referrals.filter((v) => !v.referralPaid).reduce((sum, v) => sum + (v.referralFee ?? 0), 0),
          };
        });

        // vehicles: revenue follows each car's share; old car to maintenance (or free), new car on the trip
        const fromUpdates: Partial<Vehicle> = {
          revenue: Math.max(0, from.revenue - curBefore.revenue + p.fromRevenue), status: isOutOfUse(from.status) ? from.status : x.oldCarTo,
          ...(x.returned.odometer > (from.mileage ?? 0) ? { mileage: x.returned.odometer } : {}),
        };
        const toUpdates: Partial<Vehicle> = {
          revenue: to.revenue + curAfter.revenue, rentCount: to.rentCount + 1, status: 'Ongoing',
          ...(x.delivered.odometer > (to.mileage ?? 0) ? { mileage: x.delivered.odometer } : {}),
        };

        // handover records (Handovers page) and a repair expense when the company / owner pays
        const place = x.location || '—';
        const handovers: VehicleHandover[] = [
          { id: uid(), bookingId: b.id, vehicleId: from.id, type: 'return', location: place, dateTime: x.at, mileage: x.returned.odometer, fuelLevel: x.returned.fuel,
            notes: ['Exchanged mid-trip', x.reason, x.returned.damage].filter(Boolean).join(' · '), createdAt: now() },
          { id: uid(), bookingId: b.id, vehicleId: to.id, type: 'delivery', location: place, dateTime: x.at, mileage: x.delivered.odometer, fuelLevel: x.delivered.fuel,
            notes: `Replacement for ${name(from)}`, createdAt: now() },
        ];
        const expense: Expense | null = x.damage && (x.damage.payer === 'Company' || x.damage.payer === 'Owner') && (x.damage.amount ?? 0) > 0
          ? { id: uid(), vehicleId: from.id, category: 'Damage', amount: x.damage.amount!, date: today,
              description: `${x.damage.description} — during booking of ${b.customerName} (paid by ${x.damage.payer === 'Owner' ? 'the owner' : 'the company'})`, createdAt: now() }
          : null;

        set((st) => ({
          bookings: st.bookings.map((v) => (v.id === b.id ? next : v)),
          commissions: [...st.commissions.map((c) => (comm && c.id === comm.id ? { ...c, ...mainUpdates } : c)), legComm, ...(newMain ? [newMain] : [])],
          vehicles: st.vehicles.map((v) => (v.id === from.id ? { ...v, ...fromUpdates } : v.id === to.id ? { ...v, ...toUpdates } : v)),
          owners: st.owners.map((o) => (ownerUpdates[o.id] ? { ...o, ...ownerUpdates[o.id] } : o)),
          handovers: [...st.handovers, ...handovers],
          expenses: expense ? [...st.expenses, expense] : st.expenses,
        }));
        sync(() => db.updateBooking(b.id, bookingChanges));
        if (comm) sync(() => db.updateCommission(comm.id, mainUpdates));
        if (newMain) sync(() => db.insertCommission(newMain));
        sync(() => db.insertCommission(legComm));
        sync(() => db.updateVehicle(from.id, fromUpdates));
        sync(() => db.updateVehicle(to.id, toUpdates));
        Object.entries(ownerUpdates).forEach(([oid, u]) => sync(() => db.updateOwner(oid, u)));
        handovers.forEach((h) => sync(() => db.insertHandover(h)));
        if (expense) sync(() => db.insertExpense(expense));
        toast.success('Vehicle exchanged', `${b.customerName} continues in ${to.brand} ${to.model}.`);
        return null;
      },

      planStartCar: (bookingId, x) => {
        const s = get();
        const b = s.bookings.find((v) => v.id === bookingId);
        if (!b) return 'Booking not found.';
        if (b.status !== 'Confirmed') return 'Only a booking that has not started yet can start with another car — use Exchange vehicle once it is on rent.';
        if (b.exchanges?.length) return 'This booking already has a vehicle change.';
        if (!x.reason.trim()) return 'Give a reason.';
        const steps = x.steps;
        if (!steps.length || !steps[0].vehicleId) return 'Choose the car to start with.';
        const booked = s.vehicles.find((v) => v.id === b.vehicleId);
        if (!booked) return 'Vehicle not found.';
        if (isOutOfUse(booked.status)) return `${booked.brand} ${booked.model} is ${outOfUseText(booked.status)} — it can't come back to this customer. Swap the booking to a car that is free for the whole trip.`;
        const label = (v: Vehicle) => `${v.brand} ${v.model} (${v.vehicleNumber})`;
        const startMs = bookingStartMs(b), endMs = bookingEndMs(b);
        const local = (ms: number) => { const d = new Date(ms); return { date: d.toLocaleDateString('en-CA'), time: d.toTimeString().slice(0, 5) }; };
        let prevMs = startMs;
        for (const st of steps) {
          const ms = new Date(st.until).getTime();
          if (!(ms > prevMs && ms < endMs)) return 'Each change must be after the one before it and before the end of the booking.';
          if (st.vehicleId) {
            if (st.vehicleId === b.vehicleId) return 'The start car must be a different vehicle.';
            const v = s.vehicles.find((y) => y.id === st.vehicleId);
            if (!v) return 'Vehicle not found.';
            if (isOutOfUse(v.status)) return `${v.brand} ${v.model} is ${outOfUseText(v.status)}.`;
            const a = local(prevMs), z = local(ms);
            if (!get().isVehicleAvailable(v.id, a.date, z.date, b.id, a.time, z.time)) return `${label(v)} is not free for its part of the trip.`;
          }
          prevMs = ms;
        }
        // the booked car must be free from the last change (it may be out with another customer until then)
        const a = local(prevMs);
        if (!get().isVehicleAvailable(booked.id, a.date, b.endDate, b.id, a.time, b.endTime)) return `${label(booked)} is busy after that time — choose a later date for it.`;

        const comm = mainCommission(s.commissions, b);
        const rateOf = (vid: string) => s.vehicles.find((v) => v.id === vid)?.dailyRent ?? 0;
        const money = planMoney(b, steps.map((st) => ({ at: st.until, rate: st.vehicleId ? rateOf(st.vehicleId) : 0 })), comm?.ownerPayout);
        const exchanges: VehicleExchange[] = steps.map((st, i) => ({
          id: uid(), at: st.until, by: x.by, fromVehicleId: st.vehicleId, toVehicleId: steps[i + 1]?.vehicleId ?? b.vehicleId,
          fromDays: money.parts[i].days, fromRevenue: money.parts[i].revenue, fromPayout: money.parts[i].payout, toRate: money.toRate,
          rate: st.vehicleId ? rateOf(st.vehicleId) : 0, commissionId: uid(), reason: x.reason.trim(), planned: true,
          returned: { odometer: 0, fuel: '' }, delivered: { odometer: 0, fuel: '' },
        }));
        const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
        const carName = (vid: string) => { const v = s.vehicles.find((y) => y.id === vid); return v ? label(v) : 'a car to be decided'; };
        const text = `Starts with ${steps.map((st) => `${carName(st.vehicleId)} until ${when(st.until)}`).join(', then ')}, then ${label(booked)} — ${x.reason.trim()}`;
        const err = commitLegs(b, { exchanges, activity: [...(b.activity ?? []), { at: now(), by: x.by, type: 'Swapped' as const, text }] });
        if (err) return err;
        toast.success('Start car set', `${b.customerName} starts with ${carName(steps[0].vehicleId)}; ${booked.vehicleNumber} from ${when(steps[steps.length - 1].until)}.`);
        return null;
      },

      assignStartCar: (bookingId, exchangeId, vehicleId, by) => {
        const s = get();
        const b = s.bookings.find((v) => v.id === bookingId);
        if (!b) return 'Booking not found.';
        const exs = b.exchanges ?? [];
        const i = exs.findIndex((e) => e.id === exchangeId);
        const ex = exs[i];
        if (!ex?.planned) return 'That part of the trip is already done.';
        if (b.status === 'Ongoing' && pendingStartCar(b)?.id === ex.id && ex.fromVehicleId) return 'The customer already has this car.';
        const v = s.vehicles.find((y) => y.id === vehicleId);
        if (!v) return 'Choose a vehicle.';
        if (vehicleId === b.vehicleId) return `That is the booked car — move its date instead.`;
        if (vehicleId === ex.fromVehicleId) return 'That car is already chosen for this part.';
        if (vehicleId === exs[i - 1]?.fromVehicleId || vehicleId === exs[i + 1]?.fromVehicleId) return 'That car is already used for the part next to this one — move the date instead.';
        const fromIso = i === 0 ? undefined : exs[i - 1].at;
        const from = fromIso ? new Date(fromIso) : null, to = new Date(ex.at);
        const fd = from ? from.toLocaleDateString('en-CA') : b.startDate, ft = from ? from.toTimeString().slice(0, 5) : b.startTime;
        if (!get().isVehicleAvailable(vehicleId, fd, to.toLocaleDateString('en-CA'), b.id, ft, to.toTimeString().slice(0, 5))) return `${v.brand} ${v.model} is not free for that part of the trip.`;
        const nextExs = exs.map((e, k) => (k === i ? { ...e, fromVehicleId: vehicleId, rate: v.dailyRent, fromPayout: Math.round(v.dailyRent * e.fromDays) }
          : k === i - 1 ? { ...e, toVehicleId: vehicleId } : e));
        const was = s.vehicles.find((y) => y.id === ex.fromVehicleId);
        const text = `${was ? `Planned car changed: ${was.brand} ${was.model} (${was.vehicleNumber}) → ` : ''}${v.brand} ${v.model} (${v.vehicleNumber})${was ? '' : ' chosen'} for ${fromIso ? new Date(fromIso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'the start'} → ${to.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
        const err = commitLegs(b, { exchanges: nextExs, activity: [...(b.activity ?? []), { at: now(), by, type: 'Swapped' as const, text }] });
        if (err) return err;
        toast.success(was ? 'Car changed' : 'Car chosen', text);
        return null;
      },

      changeBookedCar: (bookingId, vehicleId, by) => {
        const s = get();
        const b = s.bookings.find((v) => v.id === bookingId);
        if (!b) return 'Booking not found.';
        const exs = b.exchanges ?? [];
        const last = exs[exs.length - 1];
        if (!last?.planned || !blocksAvailability(b)) return 'This booking has no planned car change.';
        const v = s.vehicles.find((y) => y.id === vehicleId);
        if (!v) return 'Choose a vehicle.';
        if (vehicleId === b.vehicleId) return 'That is already the booked car.';
        if (vehicleId === last.fromVehicleId) return 'The customer already has that car for the part before. To keep it for the whole trip, remove the start car and swap the booking to it.';
        if (isOutOfUse(v.status)) return `${v.brand} ${v.model} is ${outOfUseText(v.status)}.`;
        const d = new Date(last.at);
        if (!get().isVehicleAvailable(vehicleId, d.toLocaleDateString('en-CA'), b.endDate, b.id, d.toTimeString().slice(0, 5), b.endTime)) return `${v.brand} ${v.model} is not free for that part of the trip.`;
        const was = s.vehicles.find((y) => y.id === b.vehicleId);
        const label = (x?: Vehicle) => (x ? `${x.brand} ${x.model} (${x.vehicleNumber})` : 'a deleted car');
        const text = `Booked car changed: ${label(was)} → ${label(v)}, from ${d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
        // the old car is no longer held by this booking, the new one is
        const oldFree = was?.status === 'Reserved' && !s.bookings.some((x) => x.id !== b.id && x.vehicleId === was.id && blocksAvailability(x));
        const err = commitLegs(b, {
          vehicleId,
          exchanges: exs.map((e) => (e.id === last.id ? { ...e, toVehicleId: vehicleId } : e)),
          activity: [...(b.activity ?? []), { at: now(), by, type: 'Swapped' as const, text }],
        }, { vehicles: {
          ...(oldFree ? { [was.id]: { status: 'Available' as const } } : {}),
          ...(v.status === 'Available' ? { [v.id]: { status: 'Reserved' as const } } : {}),
        } });
        if (err) return err;
        toast.success('Car changed', text);
        return null;
      },

      moveStartCarDate: (bookingId, exchangeId, at, by) => {
        const s = get();
        const b = s.bookings.find((v) => v.id === bookingId);
        if (!b) return 'Booking not found.';
        const exs = b.exchanges ?? [];
        const i = exs.findIndex((e) => e.id === exchangeId);
        const ex = exs[i];
        if (!ex?.planned) return 'That change is already done.';
        const ms = new Date(at).getTime();
        if (Number.isNaN(ms)) return 'Choose a date and time.';
        const prevMs = i === 0 ? bookingStartMs(b) : new Date(exs[i - 1].at).getTime();
        const nextEx = exs[i + 1];
        const limitMs = nextEx ? new Date(nextEx.at).getTime() : bookingEndMs(b);
        if (!(ms > prevMs && ms < limitMs)) return nextEx ? 'The date must be between the changes before and after it.' : 'The date must be after the change before it and before the end of the booking.';
        const local = (t: number) => { const d = new Date(t); return { date: d.toLocaleDateString('en-CA'), time: d.toTimeString().slice(0, 5) }; };
        const label = (vid: string) => { const v = s.vehicles.find((y) => y.id === vid); return v ? `${v.brand} ${v.model} (${v.vehicleNumber})` : ''; };
        // the car before must stay free until the new time, the car after must be free from it
        if (ex.fromVehicleId) {
          const a = local(prevMs), z = local(ms);
          if (!get().isVehicleAvailable(ex.fromVehicleId, a.date, z.date, b.id, a.time, z.time)) return `${label(ex.fromVehicleId)} is not free until then.`;
        }
        const nextCar = nextEx?.planned ? nextEx.fromVehicleId : b.vehicleId;
        if (nextCar) {
          const a = local(ms), z = local(limitMs);
          if (!get().isVehicleAvailable(nextCar, a.date, z.date, b.id, a.time, z.time)) return `${label(nextCar)} is not free from then.`;
        }
        const timed = exs.map((e, k) => (k === i ? { ...e, at } : e));
        const money = planMoney(b, timed.map((e, k) => ({ at: e.at, rate: e.rate ?? (e.fromDays ? e.fromPayout / e.fromDays : 0), ...(e.planned && k >= i ? {} : { days: e.fromDays }) })), ex.toRate * Math.max(1, b.totalDays));
        const nextExs = timed.map((e, k) => (e.planned
          ? { ...e, fromDays: money.parts[k].days, fromRevenue: money.parts[k].revenue, fromPayout: money.parts[k].payout, toRate: money.toRate } : e));
        const fmt = (t: number) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
        const text = `Planned car change moved: ${fmt(new Date(ex.at).getTime())} → ${fmt(ms)}${nextCar ? ` (${label(nextCar)} from then)` : ''}`;
        const err = commitLegs(b, { exchanges: nextExs, activity: [...(b.activity ?? []), { at: now(), by, type: 'Swapped' as const, text }] });
        if (err) return err;
        toast.success('Date moved', text);
        return null;
      },

      cancelStartCar: (bookingId, by) => {
        const b = get().bookings.find((v) => v.id === bookingId);
        if (!b) return 'Booking not found.';
        if (!pendingStartCar(b)) return 'This booking has no start car.';
        if (b.status !== 'Confirmed') return 'The rental has started — record the change to the next car instead.';
        const err = commitLegs(b, {
          exchanges: (b.exchanges ?? []).filter((e) => !e.planned),
          activity: [...(b.activity ?? []), { at: now(), by, type: 'Swapped' as const, text: 'Start car removed — the trip is all in the booked car' }],
        });
        if (err) return err;
        toast.success('Start car removed', `${b.customerName}'s trip is all in the booked car again.`);
        return null;
      },

      planCars: async (plans, x) => {
        const s = get();
        const find = (id: string) => get().bookings.find((v) => v.id === id);
        const items: { before: Booking; after: Booking; parts: CarPart[] }[] = [];
        for (const p of plans) {
          const b = find(p.bookingId);
          if (!b) return 'Booking not found.';
          if (!blocksAvailability(b)) return `${bookingNo(b)} is ${b.status.toLowerCase()} — its cars can't be planned.`;
          if (samePlan(p.parts, currentParts(b))) continue;
          const swapNote = breakdownHooks.activeSwapNote?.(b.id);
          if (swapNote) return `${bookingNo(b)}: ${swapNote}`;
          items.push({ before: b, after: b, parts: p.parts });
        }
        if (!items.length) return 'Nothing was changed.';
        if (!x.reason.trim()) return 'Give a reason.';
        const bad = planProblems(items.map((i) => ({ bookingId: i.before.id, parts: i.parts })), { bookings: s.bookings, vehicles: s.vehicles, no: bookingNo, breakdownBusy: breakdownHooks.vehicleBusy })[0];
        if (bad) return `${bookingNo(find(bad.bookingId)!)}: ${bad.text}`;
        const changes: Record<string, Partial<Booking>> = {};
        for (const it of items) {
          const b = it.before;
          const others = items.filter((o) => o !== it).map((o) => bookingNo(o.before));
          const text = `Cars planned: ${planText(it.parts, s.vehicles)} (was: ${planText(currentParts(b), s.vehicles)}) — ${x.reason.trim()}${others.length ? `. Planned together with ${others.join(', ')}` : ''}`;
          changes[b.id] = {
            ...applyPlan(b, it.parts, { vehicles: s.vehicles, commissions: s.commissions, by: x.by, reason: x.reason.trim(), newId: uid }),
            activity: [...(b.activity ?? []), { at: now(), by: x.by, type: 'Swapped' as const, text }],
          };
          it.after = { ...b, ...changes[b.id] };
          const err = commitLegs(b, changes[b.id], { dryRun: true });
          if (err) return `${bookingNo(b)}: ${err}`;
        }

        // the bookings first, one after the other: if the database refuses one, the ones before it are put back
        if (supabaseEnabled) {
          const { order, letGo } = writeOrder(items);
          // what each write replaced: undone last-first, every step back is a state the database already accepted
          const undo: { id: string; back: Partial<Booking> }[] = [];
          const beforeOf = (id: string) => items.find((it) => it.before.id === id)!.before;
          try {
            for (const id of letGo) {
              ok(await db.updateBooking(id, { vehicleId: '' }));
              undo.push({ id, back: { vehicleId: beforeOf(id).vehicleId } });
            }
            for (const id of order) {
              const b = beforeOf(id);
              ok(await db.updateBooking(id, changes[id]));
              undo.push({ id, back: { vehicleId: letGo.includes(id) ? '' : b.vehicleId, exchanges: b.exchanges ?? [], activity: b.activity ?? [] } });
            }
          } catch (err) {
            reportError(err, 'database', 'Plan cars');
            const stuck = new Set<string>();
            for (const u of undo.reverse()) {
              try { ok(await db.updateBooking(u.id, u.back)); } catch { stuck.add(bookingNo(beforeOf(u.id))); }
            }
            const msg = ((err as { message?: string })?.message ?? String(err)).replace(/^[A-Z_]+: /, '');
            return `Not saved: ${msg}${stuck.size ? ` IMPORTANT: ${[...stuck].join(', ')} could not be put back — open it and check its car.` : ' No booking was changed.'}`;
          }
        }
        for (const it of items) {
          const err = commitLegs(it.before, changes[it.before.id], { bookingSaved: true });
          if (err) toast.error('Check the owner payouts', `${bookingNo(it.before)}: ${err}`);
        }

        // Reserved / Available follows the bookings that have each car as their booked car
        const cars = new Set(items.flatMap((i) => [i.before.vehicleId, i.after.vehicleId]));
        const status: Record<string, Vehicle['status']> = {};
        get().vehicles.forEach((v) => {
          if (!cars.has(v.id) || (v.status !== 'Available' && v.status !== 'Reserved')) return;
          const next = get().bookings.some((b) => b.vehicleId === v.id && blocksAvailability(b)) ? 'Reserved' : 'Available';
          if (next !== v.status) status[v.id] = next;
        });
        if (Object.keys(status).length) {
          set((st) => ({ vehicles: st.vehicles.map((v) => (status[v.id] ? { ...v, status: status[v.id] } : v)) }));
          Object.entries(status).forEach(([id, st]) => sync(() => db.updateVehicle(id, { status: st })));
        }
        toast.success('Cars planned', `${items.length} booking${items.length === 1 ? '' : 's'} changed together.`);
        return null;
      },

      completeStartCar: (bookingId, x) => {
        const s = get();
        const b = s.bookings.find((v) => v.id === bookingId);
        if (!b) return 'Booking not found.';
        const exs = b.exchanges ?? [];
        const i = exs.findIndex((e) => e.planned);
        const ex = exs[i];
        if (!ex) return 'This booking has no planned car change.';
        if (b.status !== 'Ongoing' && b.status !== 'Completed') return 'Start the rental first (hand over the start car).';
        // a rental already back: the change is recorded late — the cars' status stays as it is now
        const late = b.status === 'Completed';
        const nextPlanned = exs[i + 1]?.planned ? exs[i + 1] : undefined;
        const nextId = nextPlanned ? nextPlanned.fromVehicleId : b.vehicleId;
        if (!nextId) return 'Choose the car for the next days first.';
        const temp = s.vehicles.find((v) => v.id === ex.fromVehicleId);
        const next = s.vehicles.find((v) => v.id === nextId);
        if (!temp || !next) return 'Vehicle not found.';
        if (isOutOfUse(next.status)) return `${next.brand} ${next.model} is ${outOfUseText(next.status)} — set it back to Available first.`;
        const atMs = new Date(x.at).getTime();
        const prevMs = i === 0 ? bookingStartMs(b) : new Date(exs[i - 1].at).getTime();
        const endMs = Math.max(bookingEndMs(b), b.checklists?.return?.at ? new Date(b.checklists.return.at).getTime() : 0);
        if (!(atMs > prevMs && atMs < endMs)) return 'The change must be after the car was given and before the end of the booking.';
        if (nextPlanned && !(atMs < new Date(nextPlanned.at).getTime())) return 'The change must be before the next planned change.';
        const name = (v: Vehicle) => `${v.brand} ${v.model} (${v.vehicleNumber})`;

        // the money follows the real change time
        const timed = exs.map((e, k) => (k === i ? { ...e, at: x.at } : e));
        // the booked car keeps the daily share it was given when the plan was made
        const money = planMoney(b, timed.map((e, k) => ({ at: e.at, rate: e.rate ?? (e.fromDays ? e.fromPayout / e.fromDays : 0), ...(e.planned && k >= i ? {} : { days: e.fromDays }) })), ex.toRate * Math.max(1, b.totalDays));
        const pickup = b.checklists?.pickup;
        const done: VehicleExchange = {
          ...timed[i], by: x.by,
          ...(pickup ? { pickup } : {}),
          returned: x.returned, delivered: x.delivered,
          ...(pickup?.odometer !== undefined ? { kmDriven: Math.max(0, x.returned.odometer - pickup.odometer) } : {}),
        };
        delete done.planned;
        const nextExs = timed.map((e, k) => {
          const m = { fromDays: money.parts[k].days, fromRevenue: money.parts[k].revenue, fromPayout: money.parts[k].payout, toRate: money.toRate };
          return k === i ? { ...done, ...m } : e.planned ? { ...e, ...m } : e;
        });
        const deliveredList: HandoverChecklist = { at: x.at, by: x.by, odometer: x.delivered.odometer, fuel: x.delivered.fuel, items: {}, notes: `After ${name(temp)}` };
        const text = `Car changed: ${name(temp)} → ${name(next)} — ${temp.vehicleNumber} back at ${x.returned.odometer.toLocaleString()} km, fuel ${x.returned.fuel}; ${next.vehicleNumber} given at ${x.delivered.odometer.toLocaleString()} km, fuel ${x.delivered.fuel}${x.returned.damage ? `. Damage: ${x.returned.damage}` : ''}`;
        const place = x.location || '—';
        const err = commitLegs(b, {
          exchanges: nextExs,
          checklists: { ...(b.checklists ?? {}), pickup: deliveredList },
          activity: [...(b.activity ?? []), { at: now(), by: x.by, type: 'Swapped' as const, text }],
        }, {
          vehicles: {
            [temp.id]: { ...(late ? {} : { status: keepMaintenance(temp.id, 'Available') }), ...(x.returned.odometer > (temp.mileage ?? 0) ? { mileage: x.returned.odometer } : {}) },
            [next.id]: { ...(late ? {} : { status: 'Ongoing' as const }), ...(x.delivered.odometer > (next.mileage ?? 0) ? { mileage: x.delivered.odometer } : {}) },
          },
          handovers: [
            { id: uid(), bookingId: b.id, vehicleId: temp.id, type: 'return', location: place, dateTime: x.at, mileage: x.returned.odometer, fuelLevel: x.returned.fuel,
              notes: [`Start car returned — changed to ${name(next)}`, x.returned.damage].filter(Boolean).join(' · '), createdAt: now() },
            { id: uid(), bookingId: b.id, vehicleId: next.id, type: 'delivery', location: place, dateTime: x.at, mileage: x.delivered.odometer, fuelLevel: x.delivered.fuel,
              notes: `After ${name(temp)}`, createdAt: now() },
          ],
        });
        if (err) return err;
        toast.success('Car changed', late ? `Recorded: ${b.customerName} changed to ${next.brand} ${next.model}.` : `${b.customerName} now has ${next.brand} ${next.model}.`);
        return null;
      },

      correctExchangeKm: (bookingId, exchangeId, x) => {
        const s = get();
        const b = s.bookings.find((v) => v.id === bookingId);
        if (!b) return 'Booking not found.';
        const exs = b.exchanges ?? [];
        const i = exs.findIndex((e) => e.id === exchangeId);
        const ex = exs[i];
        if (!ex) return 'That car change is not on this booking.';
        if (ex.planned) return 'This change is not done yet — record it with Change car.';
        if (!x.reason.trim()) return 'Say why the km are corrected.';
        const ok = (n?: number) => n === undefined || (Number.isFinite(n) && n >= 0);
        if (!ok(x.returned.odometer) || !ok(x.delivered.odometer) || !ok(x.startKm)) return 'Enter the km as whole numbers.';
        if (!x.returned.fuel || !x.delivered.fuel) return 'Choose both fuel levels.';
        const carNo = (vid: string) => s.vehicles.find((v) => v.id === vid)?.vehicleNumber ?? 'the car';
        const from = carNo(ex.fromVehicleId), to = carNo(ex.toVehicleId);
        const startKm = i === 0 && x.startKm !== undefined ? x.startKm : ex.pickup?.odometer;
        if (startKm !== undefined && x.returned.odometer < startKm) return `${from} was given at ${startKm.toLocaleString()} km — it can't come back at less.`;

        const ret = Math.round(x.returned.odometer), del = Math.round(x.delivered.odometer);
        const fixedPickup: HandoverChecklist | undefined = i === 0 && x.startKm !== undefined
          ? { ...(ex.pickup ?? { at: b.pickupAt ?? b.startDate, by: x.by, fuel: '', items: {} }), odometer: Math.round(x.startKm) }
          : ex.pickup;
        if (fixedPickup) delete fixedPickup.meter;
        const kmOf = (start: number | undefined, end: number) => (start !== undefined ? { kmDriven: Math.max(0, end - start) } : {});
        const done: VehicleExchange = {
          ...ex, ...(fixedPickup ? { pickup: fixedPickup } : {}),
          returned: { ...ex.returned, odometer: ret, fuel: x.returned.fuel }, delivered: { odometer: del, fuel: x.delivered.fuel },
          ...kmOf(fixedPickup?.odometer, ret),
        };
        // the next car starts at the delivered reading: kept on the next (done) change, or on the booking's pickup
        const nextEx = exs[i + 1] && !exs[i + 1].planned ? exs[i + 1] : undefined;
        const deliveredChanged = del !== ex.delivered.odometer || x.delivered.fuel !== ex.delivered.fuel;
        const nextExs = exs.map((e, k) => {
          if (k === i) return done;
          if (nextEx && e === nextEx && deliveredChanged) {
            const p: HandoverChecklist = { ...(e.pickup ?? { at: ex.at, by: x.by, items: {} }), odometer: del, fuel: x.delivered.fuel };
            delete p.meter;
            return { ...e, pickup: p, ...kmOf(del, e.returned.odometer) };
          }
          return e;
        });
        let checklists = b.checklists;
        if (!nextEx && deliveredChanged) {
          const p: HandoverChecklist = { ...(b.checklists?.pickup ?? { at: ex.at, by: x.by, items: {} }), odometer: del, fuel: x.delivered.fuel };
          delete p.meter;
          checklists = { ...(b.checklists ?? {}), pickup: p };
        }

        const km = (n?: number) => (!n ? 'not recorded' : `${n.toLocaleString()} km`);
        const parts = [
          ...(i === 0 && x.startKm !== undefined && x.startKm !== ex.pickup?.odometer ? [`${from} at pickup ${km(ex.pickup?.odometer)} → ${km(Math.round(x.startKm))}`] : []),
          ...(ret !== ex.returned.odometer || x.returned.fuel !== ex.returned.fuel ? [`${from} back ${km(ex.returned.odometer)}, fuel ${ex.returned.fuel || '—'} → ${km(ret)}, fuel ${x.returned.fuel}`] : []),
          ...(deliveredChanged ? [`${to} given ${km(ex.delivered.odometer)}, fuel ${ex.delivered.fuel || '—'} → ${km(del)}, fuel ${x.delivered.fuel}`] : []),
        ];
        if (!parts.length) return 'Nothing was changed.';
        const when = new Date(ex.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
        const text = `Km corrected for the car change of ${when} (${from} → ${to}): ${parts.join('; ')} — ${x.reason.trim()}`;

        // the handover records of that change (Handovers page), and each car's mileage when the reading is higher
        const atMs = new Date(ex.at).getTime();
        const near = (h: VehicleHandover) => Math.abs(new Date(h.dateTime).getTime() - atMs) < 60_000;
        const hUpd: Record<string, { mileage: number; fuelLevel: string }> = {};
        const back = s.handovers.find((h) => h.bookingId === b.id && h.vehicleId === ex.fromVehicleId && h.type === 'return' && near(h));
        if (back) hUpd[back.id] = { mileage: ret, fuelLevel: x.returned.fuel };
        const out = s.handovers.find((h) => h.bookingId === b.id && h.vehicleId === ex.toVehicleId && h.type === 'delivery' && near(h));
        if (out && deliveredChanged) hUpd[out.id] = { mileage: del, fuelLevel: x.delivered.fuel };
        if (i === 0 && x.startKm !== undefined) {
          const first = s.handovers.filter((h) => h.bookingId === b.id && h.vehicleId === ex.fromVehicleId && h.type === 'delivery' && new Date(h.dateTime).getTime() < atMs)
            .sort((a, c) => a.dateTime.localeCompare(c.dateTime))[0];
          if (first) hUpd[first.id] = { mileage: Math.round(x.startKm), fuelLevel: first.fuelLevel };
        }
        const vUpd: Record<string, Partial<Vehicle>> = {};
        const bump = (vid: string, n: number) => { const v = s.vehicles.find((y) => y.id === vid); if (v && n > (v.mileage ?? 0)) vUpd[vid] = { mileage: n }; };
        bump(ex.fromVehicleId, ret); bump(ex.toVehicleId, del);

        set((st) => ({
          handovers: st.handovers.map((h) => (hUpd[h.id] ? { ...h, ...hUpd[h.id] } : h)),
          vehicles: st.vehicles.map((v) => (vUpd[v.id] ? { ...v, ...vUpd[v.id] } : v)),
        }));
        get().logBookingActivity(b.id, { by: x.by, type: 'Swapped', text }, { exchanges: nextExs, ...(checklists !== b.checklists ? { checklists } : {}) });
        Object.entries(hUpd).forEach(([id, u]) => sync(() => db.updateHandover(id, u)));
        Object.entries(vUpd).forEach(([id, u]) => sync(() => db.updateVehicle(id, u)));
        toast.success('Km corrected', parts.join('; '));
        return null;
      },

      recordHandover: (id, kind, list, location) => {
        const st = get();
        const b = st.bookings.find((x) => x.id === id);
        if (!b) return;
        // a booking that starts with another car hands that car over; the booked car comes at the planned change
        if (kind === 'return' && pendingStartCar(b)) {
          toast.error('Change to the booked car first', 'This rental started with another car — record the change to the booked car before the return.');
          return;
        }
        const car = carNow(b);
        const vehicle = st.vehicles.find((v) => v.id === car);
        const swapNote = kind === 'return' ? breakdownHooks.activeSwapNote?.(id) : null;
        if (swapNote) { toast.error('Breakdown replacement still out', swapNote); return; }
        if (kind === 'pickup' && isOutOfUse(vehicle?.status)) {
          toast.error(`Vehicle ${outOfUseText(vehicle?.status)}`, vehicle?.status === 'Maintenance'
            ? 'It is not cleared for rental — swap the vehicle or confirm it ready from its breakdown first.'
            : 'Set it back to Available on the Vehicles page first — or swap the vehicle.');
          return;
        }
        const status = kind === 'pickup' ? 'Ongoing' as const : 'Completed' as const;
        // a trip meter (Trip A/B) reading is not the car's total km — never written as its mileage
        const trip = meterOf(list.meter) !== 'odo';
        const handover: VehicleHandover = {
          id: uid(), bookingId: id, vehicleId: car, type: kind === 'pickup' ? 'delivery' : 'return',
          location: location || (kind === 'pickup' ? b.pickupLocation : b.dropLocation) || '—', dateTime: list.at,
          // 0 = not recorded (a recovery without a reading; the column is not null)
          mileage: list.odometer ?? 0, fuelLevel: list.fuel, notes: [trip ? `Reading from ${METER_LABEL[list.meter!]}, not the odometer` : '', list.damage, list.notes].filter(Boolean).join(' · ') || undefined,
          createdAt: now(),
        };
        const pickupKm = kind === 'return' && meterOf(b.checklists?.pickup?.meter) === meterOf(list.meter) ? b.checklists?.pickup?.odometer : undefined;
        const text = kind === 'pickup'
          ? `Vehicle handed over — ${kmWithMeter(list.odometer, list.meter)}, fuel ${list.fuel}`
          : `${list.recovery ? `Vehicle recovered by the company (${list.recovery.reason.toLowerCase()}${list.recovery.details ? `: ${list.recovery.details}` : ''}${list.recovery.policeRef ? `; police ref ${list.recovery.policeRef}` : ''})` : 'Vehicle returned'} — ${list.odometer == null ? 'odometer not recorded' : kmWithMeter(list.odometer, list.meter)}${pickupKm && list.odometer != null ? ` (${(list.odometer - pickupKm).toLocaleString()} km driven)` : ''}, fuel ${list.fuel}`;
        const vehicleUpdates: Partial<Vehicle> = { status: kind === 'pickup' ? 'Ongoing' : keepMaintenance(car, 'Available'), ...(!trip && list.odometer != null && list.odometer > (vehicle?.mileage ?? 0) ? { mileage: list.odometer } : {}) };
        set((x) => ({
          handovers: [...x.handovers, handover],
          vehicles: x.vehicles.map((v) => (v.id === car ? { ...v, ...vehicleUpdates } : v)),
        }));
        get().logBookingActivity(id, { by: list.by, type: 'Handover', text }, {
          status, checklists: { ...(b.checklists ?? {}), [kind]: list },
          ...(kind === 'pickup' ? { pickupAt: list.at } : { returnAt: list.at }),
        });
        sync(() => db.insertHandover(handover));
        sync(() => db.updateVehicle(car, vehicleUpdates));
        if (list.recovery) toast.warning('Vehicle recovered', `${b.customerName}'s rental is closed as Recovered.`);
        else toast.success(kind === 'pickup' ? 'Rental started' : 'Rental completed', `${b.customerName}: ${text.toLowerCase()}.`);
        if (kind === 'pickup' && b.status === 'Confirmed') textRentalStarted(id, list.by);
        if (kind === 'return' && !list.recovery && b.status !== 'Completed') {
          if (list.billPending) textReturnReceived(id, list.by); else textRentalCompleted(id, true);
        }
      },

      // Settle a customer's credit due — what is still owed on it has been collected: it goes into the
      // payment log like any other payment (so the booking shows when and how), and the credit is closed.
      settleCredit: (bookingId, by = 'Admin', method = 'Cash') => {
        const b = get().bookings.find((x) => x.id === bookingId);
        if (!b || b.creditSettled) return;
        const credit = bookingCredit(b);   // never more than the balance (and the deposit) still owed
        const part = creditParts(b);
        const entries: PaymentEntry[] = [
          ...(part.rent > 0 ? [{ id: uid(), at: now(), kind: 'Payment' as const, amount: part.rent, method, by, note: 'Credit collected' }] : []),
          ...(part.deposit > 0 ? [{ id: uid(), at: now(), kind: 'Deposit received' as const, amount: part.deposit, method, by, note: 'Security deposit on credit collected' }] : []),
        ];
        const updates: Partial<Booking> = {
          creditSettled: true,
          ...(part.rent > 0 ? { paidAmount: b.paidAmount + part.rent } : {}),
          ...(part.deposit > 0 ? { depositAmount: (b.depositAmount ?? 0) + part.deposit, depositType: 'cash' as const } : {}),
          ...(entries.length ? { payments: [...(b.payments ?? []), ...entries] } : {}),
        };
        get().logBookingActivity(bookingId, { by, type: 'Payment', text: credit > 0 ? `Credit settled — Rs ${credit.toLocaleString()} collected by ${method}` : 'Credit closed — nothing left to collect' }, updates);
        toast.success('Credit settled', credit > 0 ? `Rs ${credit.toLocaleString()} collected from ${b.customerName}.` : `Nothing was left to collect from ${b.customerName}.`);
      },

      // A balance wrongly recorded as credit (it is simply the balance due, paid at return): no credit on the booking any more
      clearCredit: (bookingId, by, reason) => {
        const b = get().bookings.find((x) => x.id === bookingId);
        if (!b || !(b.creditAmount ?? 0)) return;
        get().editBooking(bookingId, { creditAmount: 0, creditSettled: false }, {
          by, type: 'Edited', changes: [`Credit Rs ${(b.creditAmount ?? 0).toLocaleString()} removed — the balance is an ordinary balance due`], reason,
        });
      },

      // ── Customers ─────────────────────────────────────────────────────────
      addCustomer: (c) => {
        const newC = { ...c, id: uid(), createdAt: now() };
        set((s) => ({ customers: [...s.customers, newC] }));
        sync(() => db.insertCustomer(newC));
        toast.success('Customer added', `${newC.name} has been saved.`);
      },

      updateCustomer: (id, updates) => {
        set((s) => ({ customers: s.customers.map((c) => (c.id === id ? { ...c, ...updates } : c)) }));
        sync(() => db.updateCustomer(id, updates));
        toast.success('Customer updated', 'Changes have been saved.');
      },

      deleteCustomer: (id) => {
        set((s) => ({ customers: s.customers.filter((c) => c.id !== id) }));
        sync(() => db.deleteCustomer(id));
        toast.warning('Customer removed', 'The customer has been deleted.');
      },

      // ── Process Drafts ───────────────────────────────────────────────────
      saveDraft: (d: Omit<ProcessDraft, 'id' | 'createdAt' | 'updatedAt'>) => {
        // Dedup: update existing draft if same type + bookingId, or same type + vehicleId (no bookingId)
        const match = get().drafts.find((x) =>
          x.type === d.type &&
          (d.bookingId ? x.bookingId === d.bookingId : d.vehicleId ? x.vehicleId === d.vehicleId : false),
        );
        if (match) {
          set((s) => ({
            drafts: s.drafts.map((x) =>
              x.id === match.id ? { ...x, ...d, updatedAt: now() } : x,
            ),
          }));
          return match.id;
        }
        const id = uid();
        set((s) => ({ drafts: [...s.drafts, { ...d, id, createdAt: now(), updatedAt: now() }] }));
        toast.warning('Draft saved', 'The incomplete process was saved. Continue it from the Incomplete page.');
        return id;
      },

      discardDraft: (id: string) => {
        set((s) => ({ drafts: s.drafts.filter((d) => d.id !== id) }));
      },

      // ── Helpers ───────────────────────────────────────────────────────────
      isVehicleAvailable: (vehicleId, startDate, endDate, excludeBookingId, startTime, endTime) => {
        const { bookings, vehicles } = get();
        if (isOutOfUse(vehicles.find((v) => v.id === vehicleId)?.status)) {
          const own = excludeBookingId ? bookings.find((b) => b.id === excludeBookingId) : undefined;
          if (own?.vehicleId !== vehicleId) return false;
        }
        // Compare full date-times so a same-day return + re-hire doesn't clash
        // (e.g. returned 08:00, handed to the next hire from 12:00 the same day).
        const candStart = bookingStartMs({ startDate, startTime });
        const candEnd   = bookingEndMs({ endDate, endTime });
        if (breakdownHooks.vehicleBusy?.(vehicleId, candStart, candEnd)) return false;   // out as a breakdown replacement
        return !bookings.some((b) => {
          // Only live bookings (Confirmed/Ongoing) hold the vehicle — Completed
          // and Cancelled bookings release it, so they never block new dates.
          if (!blocksAvailability(b)) return false;
          if (excludeBookingId && b.id === excludeBookingId) return false;
          // After a mid-trip exchange each car is held only for its own part of the trip
          return legsOf(b).some((leg) => leg.vehicleId === vehicleId && rangesOverlap(
            candStart, candEnd,
            leg.from ? new Date(leg.from).getTime() : bookingStartMs(b),
            leg.until ? new Date(leg.until).getTime() : bookingEndMs(b)));
        });
      },
    }),
    {
      name: 'emrac-store-v7',
      version: 2,
      // When Supabase is the source of truth, only persist local-only state
      // (drafts). Persisting DB-backed data caused stale sample/demo data to
      // survive in localStorage and appear as "pending" bookings after the DB
      // was cleared, because loadAll() merges local-only records with DB data.
      partialize: supabaseEnabled
        ? (state: AppState) => ({ drafts: state.drafts })
        : (state: AppState) => state,
    }
  )
);

// fixed-amount cars: the commission maths looks up a booking's car here
setVehicleLookup((id) => useStore.getState().vehicles.find((v) => v.id === id));
