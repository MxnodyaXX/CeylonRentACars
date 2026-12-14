import { isOutOfUse, outOfUseText } from '../lib/vehicleStatus';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { supabaseEnabled } from '../lib/supabase';
import {
  BdAllocation, BdData, BdDocument, BdEvent, BdExpense, BdIncident, BdPayment, BdSolution, ExpenseCategory, Party, PaymentKind,
  SolutionKind, SolutionStatus, TableKey, bdId, insertRow, loadBreakdowns, newRef, updateRow, CATEGORY_LABEL, SOLUTION_LABEL, SOLUTION_STATUS_LABEL, PARTY_LABEL,
  markReadyOnServer, BdSwap, SwapMeters, loadSwaps, swapDays, describeChanges,
} from '../lib/breakdowns';
import { fmt, ledgerFor, resolveShares, sharesProblem, swapMoney, terminationProposal, vehicleHistory } from '../lib/breakdownLedger';
import { bookingEndMs, rangesOverlap } from '../lib/availability';
import { legsOf, payoutRowFor } from '../lib/exchange';
import { useStore, breakdownHooks } from './useStore';
import { MANUAL_INCIDENT, cleanMeters, kmWithMeter, manualSwaps, meterOf, tripKm, tripKmProvider, type TripKm } from '../lib/tripKm';
import type { Booking, KmMeter } from '../types';
import { toast } from './useToast';
import { SHOP_PAID_METHOD, bookingDue } from '../lib/credit';

/*
 * Breakdown management state. Records are written to the breakdown_* tables (Supabase) or kept in
 * this browser in offline demo mode. Every change adds a line to the incident's timeline.
 * Money that touches the booking goes through the booking itself, so its bill, payouts and
 * history stay in step:
 *   customer share      → a charge on the booking bill (once per decision)
 *   owner share         → a payout adjustment on the booking (owner earns less; reversible)
 *   price difference    → a booking charge (surcharge) or discount (credit) — the price is not rewritten
 *   termination         → the booking is shortened to the used days (audited) and the refund recorded
 *                         in the booking's payment ledger
 */

export interface ReportInput {
  bookingId: string;
  occurredAt?: string; location?: string; lat?: number; lng?: number;
  reportedBy: BdIncident['reportedBy']; contactPhone?: string; mileage?: number; fuel?: string;
  category: BdIncident['category']; description: string;
  driveable: BdIncident['driveable']; passengersSafe: BdIncident['passengersSafe']; urgency: BdIncident['urgency'];
  notes?: string; by: string;
}
export interface ExpenseInput {
  incidentId: string; solutionId?: string; category: ExpenseCategory; description: string;
  quantity: number; unitCost: number; vendor?: string; by: string;
  paidNow?: { payer: Party; method?: string; reference?: string; receiptPath?: string; key: string };
}
export interface PaymentInput {
  incidentId: string; expenseId?: string; kind: PaymentKind; payer: Party; payee: string; amount: number;
  method?: string; reference?: string; receiptPath?: string; paidAt?: string; key: string; by: string;
}

export interface ShopRepairInput {
  mode: 'company_paid' | 'company_later' | 'customer_bill';
  amount: number; description: string; category?: ExpenseCategory; method?: string; reference?: string; key: string; by: string;
}

export interface SwapOutInput {
  at: string; by: string; replacementVehicleId?: string; location?: string;
  /** The replacement owner's agreed daily rate, when it differs from the listed rent */
  rate?: number;
  originalOdometer?: number; originalFuel?: string; replacementOdometer?: number; replacementFuel?: string; notes?: string;
  /** a reading taken from a trip meter (Trip A/B/C) instead of the odometer */
  originalMeter?: KmMeter; replacementMeter?: KmMeter;
}
export interface SwapBackInput {
  at: string; by: string; outcome: 'swapped_back' | 'customer_kept' | 'replaced'; location?: string; days?: number;
  /** The replacement owner's agreed daily rate (can still be changed when it comes back) */
  rate?: number;
  replacementOdometer?: number; replacementFuel?: string; originalOdometer?: number; originalFuel?: string;
  replacementTo?: 'Available' | 'Maintenance'; notes?: string;
  originalMeter?: KmMeter; replacementMeter?: KmMeter;
}
/** The replacement itself is changed for another fleet car (e.g. it broke down too) */
export interface SwapReplaceInput {
  at: string; by: string; location?: string; days?: number; rate?: number;
  /** the replacement coming back */
  replacementOdometer?: number; replacementFuel?: string; replacementTo?: 'Available' | 'Maintenance';
  /** the next replacement */
  nextVehicleId: string; nextRate?: number; nextOdometer?: number; nextFuel?: string; notes?: string;
  replacementMeter?: KmMeter; nextMeter?: KmMeter;
}
/** Odometer readings of a swap entered afterwards (from the agreement, photos, the car's records) */
export type SwapReadings = Partial<Pick<BdSwap, 'originalOdometer' | 'replacementOdometerOut' | 'replacementOdometerIn' | 'originalOdometerBack'>>;
/** What can be corrected on a finished replacement — the cars and the outcome stay as recorded */
export type SwapEdit = SwapReadings & Partial<Pick<BdSwap, 'meters' | 'outAt' | 'backAt' | 'outLocation' | 'backLocation' | 'days' | 'replacementRate'
  | 'originalFuel' | 'replacementFuelOut' | 'replacementFuelIn' | 'originalFuelBack' | 'outNotes' | 'backNotes'>>;

interface BdState extends BdData {
  ready: boolean;
  missing: boolean;            // Supabase tables not created yet
  swaps: BdSwap[];             // breakdown_vehicle_swaps (08)
  swapsMissing: boolean;       // 08_breakdown_swaps.sql not run yet
  load: () => Promise<void>;
  report: (x: ReportInput) => { incident?: BdIncident; error?: string };
  updateIncident: (id: string, patch: Partial<BdIncident>, by: string, text?: string) => void;
  note: (incidentId: string, by: string, text: string, type?: string, data?: Record<string, unknown>) => void;
  addSolution: (incidentId: string, kind: SolutionKind, by: string) => { solution?: BdSolution; error?: string; existing?: boolean };
  updateSolution: (id: string, patch: Partial<BdSolution>, by: string, text?: string) => void;
  setSolutionStatus: (id: string, status: SolutionStatus, by: string, extra?: Partial<BdSolution>) => string | null;
  addExpense: (x: ExpenseInput) => string | null;
  voidExpense: (id: string, reason: string, by: string) => string | null;
  decideResponsibility: (incidentId: string, rows: { party: Party; mode: 'percent' | 'amount'; value: number }[], reason: string, by: string) => string | null;
  postPayment: (x: PaymentInput) => string | null;
  reversePayment: (id: string, reason: string, by: string) => string | null;
  chargeCustomerShare: (incidentId: string, by: string, key: string) => string | null;
  offsetOwnerShare: (incidentId: string, amount: number, by: string, key: string) => string | null;
  approveQuote: (solutionId: string, by: string) => string | null;
  confirmRoadworthy: (solutionId: string, by: string) => string | null;
  /** The active maintenance hold on a vehicle (the incident that placed it), if any */
  activeHold: (vehicleId?: string) => BdIncident | undefined;
  /** The replacement currently out on a booking (fleet or partner car), if any */
  activeSwap: (bookingId?: string) => BdSwap | undefined;
  /** Hand the customer a replacement (fleet car or the partner's car); the booking stays on the original */
  startSwap: (solutionId: string, x: SwapOutInput, opts?: { afterReplaced?: boolean }) => string | null;
  /** The replacement comes back: the repaired original goes back to the customer, the trip ended, or it is replaced again */
  closeSwap: (swapId: string, x: SwapBackInput) => string | null;
  /** Change the replacement for another fleet car: this swap closes ("replaced") and the next one starts */
  replaceSwap: (swapId: string, x: SwapReplaceInput) => string | null;
  /** Missing odometer readings of a swap, entered afterwards (admin) — logged on the breakdown and the booking */
  fillSwapReadings: (swapId: string, readings: SwapReadings, reason: string, by: string, isAdmin: boolean, meters?: SwapMeters) => string | null;
  /** Correct a finished replacement (times, days, rate, readings, notes) — owner payouts follow (admin) */
  editSwap: (swapId: string, patch: SwapEdit, reason: string, by: string, isAdmin: boolean) => string | null;
  /** Explicit return to service: outcome + safety confirmation; checked again by the database */
  markVehicleReady: (incidentId: string, x: { outcome: string; safe: boolean; comments?: string; approvedAt?: string; by: string; allowed: boolean }) => Promise<string | null>;
  linkLatestExchange: (solutionId: string, by: string) => string | null;
  applyPriceDifference: (solutionId: string, amount: number, by: string) => string | null;
  /** Customer fixes it at a shop: the company pays the shop (now or later), or the customer paid and it comes off their final bill */
  settleShopRepair: (solutionId: string, x: ShopRepairInput) => string | null;
  applyOwnerShareAdjustment: (solutionId: string, amount: number, by: string) => string | null;
  proposeTermination: (solutionId: string, x: { terminateAt: string; reason: string; deductions?: number; deductionsNote?: string; credits?: number }, by: string) => string | null;
  approveRefund: (solutionId: string, amount: number, by: string) => string | null;
  amendBookingForTermination: (solutionId: string, by: string) => string | null;
  payRefund: (solutionId: string, x: { method: string; reference?: string; key: string }, by: string) => string | null;
  setRecovery: (solutionId: string, status: NonNullable<BdSolution['recoveryStatus']>, by: string) => string | null;
  addDocument: (d: Omit<BdDocument, 'id' | 'uploadedAt'>) => void;
  resolve: (incidentId: string, resolution: string, by: string) => string | null;
  close: (incidentId: string, by: string) => string | null;
  setDisputed: (incidentId: string, on: boolean, reason: string, by: string) => void;
  reopen: (incidentId: string, reason: string, by: string) => void;
}

const nowIso = () => new Date().toISOString();
const rs = (n: number) => `Rs ${fmt(n)}`;
const EMPTY: BdData = { incidents: [], events: [], solutions: [], expenses: [], allocations: [], payments: [], documents: [] };

/** Write to Supabase in the background; a failure is shown (the screen already has the change) */
// swap writes go one after another: closing a replacement must land before the next one is inserted
// (the database allows one active swap per booking)
let swapWrites: Promise<unknown> = Promise.resolve();
function save(table: TableKey, op: 'insert' | 'update', row: { id: string } & object, patch?: object) {
  if (!supabaseEnabled) return;
  const write = () => (op === 'insert' ? insertRow(table, row) : updateRow(table, row.id, patch ?? row));
  const p = table === 'swaps' ? (swapWrites = swapWrites.catch(() => undefined).then(write)) : write();
  p.catch((e: { message?: string }) => {
    console.error(`[breakdowns] ${table} ${op} failed:`, e);
    toast.error('Breakdown not saved', e?.message ?? 'Please check your connection and try again.');
  });
}

export const useBreakdownStore = create<BdState>()(persist((set, get) => {
  const event = (incidentId: string, by: string, type: string, text: string, data?: Record<string, unknown>) => {
    const e: BdEvent = { id: bdId(), incidentId, at: nowIso(), by, type, text, ...(data ? { data } : {}) };
    set((s) => ({ events: [...s.events, e] }));
    save('events', 'insert', e);
  };
  const incidentOf = (id: string) => get().incidents.find((i) => i.id === id);
  /** Admin alert (Alerts page) for a step in an incident — internal only, never sent to the customer */
  const notify = (incidentId: string, title: string, message: string) => {
    const i = incidentOf(incidentId);
    if (i) useStore.getState().addNotification({ type: 'General', title: `${title} · ${i.ref}`, message, relatedId: i.bookingId });
  };
  const solutionOf = (id: string) => get().solutions.find((s) => s.id === id);
  const bookingOf = (incidentId: string) => useStore.getState().bookings.find((b) => b.id === incidentOf(incidentId)?.bookingId);
  const patchSolution = (id: string, patch: Partial<BdSolution>) => {
    const p = { ...patch, updatedAt: nowIso() };
    set((s) => ({ solutions: s.solutions.map((x) => (x.id === id ? { ...x, ...p } : x)) }));
    save('solutions', 'update', { id }, patch);
  };
  const patchIncident = (id: string, patch: Partial<BdIncident>) => {
    const p = { ...patch, updatedAt: nowIso() };
    set((s) => ({ incidents: s.incidents.map((x) => (x.id === id ? { ...x, ...p } : x)) }));
    save('incidents', 'update', { id }, patch);
  };
  /** The one-time key was used before → the action already happened */
  const used = (key: string) => get().payments.some((p) => p.idempotencyKey === key);
  const insertPayment = (p: BdPayment) => { set((s) => ({ payments: [...s.payments, p] })); save('payments', 'insert', p); };

  const carName = (id?: string) => {
    const v = useStore.getState().vehicles.find((x) => x.id === id);
    return v ? `${v.brand} ${v.model} (${v.vehicleNumber})` : 'the vehicle';
  };
  const swapLabel = (w: BdSwap) => w.source === 'fleet' ? carName(w.replacementVehicleId)
    : [w.partnerVehicle, w.partnerReg].filter(Boolean).join(' ') || `${w.partnerName ?? 'partner'}'s car`;
  /** Readings of one swap that contradict each other */
  /** two readings of a swap that can be compared: read from the same meter */
  const sameMeter = (w: BdSwap, a: keyof SwapMeters, b: keyof SwapMeters) => meterOf(w.meters?.[a]) === meterOf(w.meters?.[b]);
  const readingsProblem = (w: BdSwap): string | null => {
    if (w.replacementOdometerOut != null && w.replacementOdometerIn != null && sameMeter(w, 'replacementOdometerOut', 'replacementOdometerIn') && w.replacementOdometerIn < w.replacementOdometerOut) {
      return `${swapLabel(w)}: the reading when collected (${fmt(w.replacementOdometerIn)} km) is lower than when handed over (${fmt(w.replacementOdometerOut)} km).`;
    }
    if (w.originalOdometer != null && w.originalOdometerBack != null && sameMeter(w, 'originalOdometer', 'originalOdometerBack') && w.originalOdometerBack < w.originalOdometer) {
      return `${carName(w.originalVehicleId)}: the reading going back to the customer (${fmt(w.originalOdometerBack)} km) is lower than at the breakdown (${fmt(w.originalOdometer)} km).`;
    }
    return null;
  };
  /** The booked car's last reading on this trip before a swap: pickup, or going back to the customer after an earlier swap */
  const lastBookedKm = (bookingId: string, beforeIso: string): { km: number; meter: KmMeter } | undefined => {
    const b = useStore.getState().bookings.find((v) => v.id === bookingId);
    const back = get().swaps.filter((w) => w.bookingId === bookingId && w.outcome === 'swapped_back' && w.backAt && w.backAt <= beforeIso && w.originalOdometerBack != null)
      .sort((a, c) => (c.backAt ?? '').localeCompare(a.backAt ?? ''))[0];
    if (back) return { km: back.originalOdometerBack!, meter: meterOf(back.meters?.originalOdometerBack) };
    const p = b?.checklists?.pickup;
    return p?.odometer != null ? { km: p.odometer, meter: meterOf(p.meter) } : undefined;
  };
  /** Keep the car's own mileage up to date from a reading (never lowered) */
  const bumpMileage = (vehicleId: string | undefined, km: number | undefined, meter?: KmMeter) => {
    if (!vehicleId || km == null || meterOf(meter) !== 'odo') return;   // a trip meter is not the car's total
    const v = useStore.getState().vehicles.find((x) => x.id === vehicleId);
    if (v && km > (v.mileage ?? 0)) useStore.getState().updateVehicle(vehicleId, { mileage: km });
  };

  return {
    ...EMPTY,
    swaps: [],
    swapsMissing: false,
    ready: !supabaseEnabled,
    missing: false,

    load: async () => {
      if (!supabaseEnabled) { set({ ready: true }); return; }
      try {
        const d = await loadBreakdowns();
        if (!d) { set({ ...EMPTY, swaps: [], ready: true, missing: true }); return; }
        const sw = await loadSwaps();
        set({ ...d, swaps: sw ?? [], swapsMissing: sw === null, ready: true, missing: false });
      } catch (e) {
        console.error('[breakdowns] load failed:', e);
        toast.error('Breakdowns not loaded', (e as Error).message);
        set({ ready: true });
      }
    },

    report: (x) => {
      const b = useStore.getState().bookings.find((v) => v.id === x.bookingId);
      if (!b) return { error: 'Choose the booking this breakdown belongs to.' };
      if (!x.description.trim()) return { error: 'Describe the problem.' };
      if (x.mileage !== undefined && !(x.mileage >= 0)) return { error: 'Mileage cannot be negative.' };
      const vehicle = useStore.getState().vehicles.find((v) => v.id === b.vehicleId);
      // one maintenance hold per vehicle: a second breakdown while it is held is linked to that hold
      const existingHold = get().activeHold(b.vehicleId);
      const history = vehicleHistory(b.vehicleId, get().incidents);
      const i: BdIncident = {
        id: bdId(), ref: newRef(), bookingId: b.id, vehicleId: b.vehicleId, ownerId: vehicle?.ownerId,
        reportedAt: nowIso(), occurredAt: x.occurredAt, location: x.location?.trim() || undefined, lat: x.lat, lng: x.lng,
        reportedBy: x.reportedBy, contactPhone: x.contactPhone?.trim() || b.customerPhone, mileage: x.mileage, fuel: x.fuel,
        category: x.category, description: x.description.trim(), driveable: x.driveable, passengersSafe: x.passengersSafe,
        urgency: x.urgency, causeStatus: 'pending', status: 'open', notes: x.notes?.trim() || undefined,
        createdBy: x.by, createdAt: nowIso(), updatedAt: nowIso(),
        ...(existingHold || !b.vehicleId ? {} : { holdVehicleId: b.vehicleId, holdPlacedAt: nowIso() }),
      };
      set((s) => ({ incidents: [...s.incidents, i] }));
      save('incidents', 'insert', i);
      event(i.id, x.by, 'created', `Breakdown reported — ${CATEGORY_LABEL[i.category]}${i.location ? ` at ${i.location}` : ''} (${i.urgency} urgency)`);
      if (i.holdVehicleId) {
        // the database does this too (same transaction as the insert); keep this screen in step
        if (vehicle && vehicle.status !== 'Maintenance') useStore.getState().setVehicleStatus(vehicle.id, 'Maintenance');
        event(i.id, x.by, 'hold', `${vehicle?.vehicleNumber ?? 'Vehicle'} placed under maintenance — no new bookings until an admin confirms it is safe`);
      } else if (existingHold) {
        event(i.id, x.by, 'hold', `${vehicle?.vehicleNumber ?? 'Vehicle'} is already under maintenance (hold from ${existingHold.ref}) — it returns to service from there`);
      }
      if (history.previous.length) {
        const after = vehicleHistory(b.vehicleId, [...get().incidents]);
        event(i.id, x.by, 'note', `This vehicle had ${history.previous.length} earlier breakdown${history.previous.length === 1 ? '' : 's'} (last: ${history.previous[history.previous.length - 1].ref})${after.repeat ? ` — repeated breakdowns (${after.reason}): full inspection recommended` : ''}`);
        if (after.repeat) {
          useStore.getState().addNotification({ type: 'General', title: `⚠ Repeated breakdowns · ${vehicle?.vehicleNumber ?? 'vehicle'}`, message: `${after.reason} — schedule a full inspection before renting it again.`, relatedId: b.id });
        }
      }
      useStore.getState().addNotification({
        type: 'General', title: `${i.urgency === 'emergency' ? '🚨 ' : ''}Breakdown reported · ${i.ref}`,
        message: `${b.customerName} · ${vehicle ? `${vehicle.brand} ${vehicle.model} (${vehicle.vehicleNumber})` : 'vehicle'} — ${CATEGORY_LABEL[i.category]}${i.location ? ` at ${i.location}` : ''}`,
        relatedId: b.id,
      });
      useStore.getState().logBookingActivity(b.id, { by: x.by, type: 'Note', text: `Breakdown ${i.ref} reported — ${CATEGORY_LABEL[i.category]}` });
      return { incident: i };
    },

    updateIncident: (id, patch, by, text) => {
      if (!incidentOf(id)) return;
      patchIncident(id, patch);
      if (text) event(id, by, 'update', text);
    },

    note: (incidentId, by, text, type = 'note', data) => { if (text.trim()) event(incidentId, by, type, text.trim(), data); },

    addSolution: (incidentId, kind, by) => {
      const i = incidentOf(incidentId);
      if (!i) return { error: 'Incident not found.' };
      if (i.status === 'closed' || i.status === 'cancelled') return { error: 'This incident is closed — reopen it first.' };
      if (kind === 'termination' && get().solutions.some((s) => s.incidentId === incidentId && s.kind === 'termination' && s.status !== 'cancelled')) {
        return { error: 'This incident already has a termination — open it below.' };
      }
      // One open solution of each kind: picking it again returns the one already running
      const open = get().solutions.find((s) => s.incidentId === incidentId && s.kind === kind && (s.status === 'planned' || s.status === 'in_progress'));
      if (open) return { solution: open, existing: true };
      const s: BdSolution = {
        id: bdId(), incidentId, kind, status: 'planned', createdBy: by, createdAt: nowIso(), updatedAt: nowIso(),
        ...(kind === 'replacement' || kind === 'partner_vehicle' ? { fromVehicleId: i.vehicleId } : {}),
        ...(kind === 'termination' ? { refundStatus: 'pending_approval' as const, recoveryStatus: 'pending' as const } : {}),
      };
      set((st) => ({ solutions: [...st.solutions, s] }));
      save('solutions', 'insert', s);
      event(incidentId, by, 'solution', `${SOLUTION_LABEL[kind]} started`, { solutionId: s.id });
      return { solution: s };
    },

    updateSolution: (id, patch, by, text) => {
      const s = solutionOf(id);
      if (!s) return;
      // the timeline shows exactly what was entered (field: new value), so a reviewer can check it
      const changes = describeChanges(s, patch);
      patchSolution(id, patch);
      if (changes.length) {
        const shown = changes.slice(0, 6).map((c) => `${c.label}: ${c.to}`).join('; ');
        event(s.incidentId, by, 'solution', `${SOLUTION_LABEL[s.kind]} updated — ${shown}${changes.length > 6 ? ` (+${changes.length - 6} more)` : ''}`, { solutionId: id, changes });
      } else if (text && text !== 'details updated') {
        event(s.incidentId, by, 'solution', `${SOLUTION_LABEL[s.kind]}: ${text}`, { solutionId: id });
      }
      if (patch.providerName && patch.providerName !== s.providerName) {
        patchIncident(s.incidentId, { assignedTo: patch.providerName });
        notify(s.incidentId, s.kind === 'onsite_repair' ? 'Technician assigned' : s.kind === 'partner_vehicle' ? 'Partner assigned' : 'Provider assigned', `${patch.providerName}${patch.providerPhone ? ` (${patch.providerPhone})` : ''} — ${SOLUTION_LABEL[s.kind]}`);
      }
      if (patch.arriveAt && !s.arriveAt && s.kind === 'onsite_repair') notify(s.incidentId, 'Technician arrived', s.providerName ?? 'Technician on site');
      if (patch.deliveredAt && !s.deliveredAt && s.kind === 'partner_vehicle') notify(s.incidentId, 'Partner vehicle delivered', `${s.partnerVehicle ?? patch.partnerVehicle ?? 'Vehicle'} handed to the customer`);
    },

    setSolutionStatus: (id, status, by, extra = {}) => {
      const s = solutionOf(id);
      if (!s) return 'Solution not found.';
      if (status === 'completed') {
        if (s.kind === 'onsite_repair' && (extra.repairResult ?? s.repairResult) === 'repaired' && !((extra.clearanceAt ?? s.clearanceAt) && (extra.customerConfirmedAt ?? s.customerConfirmedAt))) {
          return 'Before the rental continues, record the technician’s safety clearance and the customer’s confirmation.';
        }
        if (s.kind === 'replacement' && !s.exchangeId && !get().swaps.some((w) => w.solutionId === s.id && w.status === 'closed')) {
          return 'Hand over the replacement and record its return first.';
        }
        if (get().swaps.some((w) => w.solutionId === s.id && w.status === 'active')) return 'The replacement is still out — record its return first.';
        if (s.kind === 'towing_garage' && !s.roadworthyAt && !(extra.roadworthyAt)) return 'Confirm the vehicle is roadworthy before completing the garage repair.';
        if (s.kind === 'customer_repair' && !s.repairPayMode) return 'Record how the shop was paid (we paid / customer paid — off the bill) first.';
        if (s.kind === 'termination' && s.recoveryStatus !== 'recovered') return 'The vehicle has not been recovered yet.';
        if (s.kind === 'termination' && s.refundStatus !== 'paid' && s.refundStatus !== 'not_required') return 'Pay (or mark as not required) the refund first.';
      }
      const patch: Partial<BdSolution> = {
        ...extra, status,
        ...(status === 'in_progress' && !s.startedAt ? { startedAt: nowIso() } : {}),
        ...(status === 'completed' || status === 'failed' ? { completedAt: nowIso() } : {}),
      };
      patchSolution(id, patch);
      event(s.incidentId, by, 'solution', `${SOLUTION_LABEL[s.kind]} → ${SOLUTION_STATUS_LABEL[status]}${extra.result ? `: ${extra.result}` : ''}`, { solutionId: id });
      if (status === 'completed' && s.kind === 'onsite_repair') notify(s.incidentId, 'Repair completed', extra.result ?? 'On-site repair finished');
      if (status === 'failed') notify(s.incidentId, `${SOLUTION_LABEL[s.kind]} failed`, extra.result ?? 'Another solution is needed');
      return null;
    },

    addExpense: (x) => {
      const i = incidentOf(x.incidentId);
      if (!i) return 'Incident not found.';
      if (i.status === 'closed') return 'This incident is closed — reopen it to add costs.';
      if (!x.description.trim()) return 'Describe the expense.';
      if (!(x.quantity > 0)) return 'Quantity must be more than zero.';
      if (!(x.unitCost >= 0)) return 'Unit cost cannot be negative.';
      const amount = Math.round(x.quantity * x.unitCost * (x.category === 'discount' ? -1 : 1) * 100) / 100;
      if (x.category !== 'discount' && amount === 0) return 'Enter the cost.';
      if (x.paidNow && used(x.paidNow.key)) return null;   // double submit
      const e: BdExpense = {
        id: bdId(), incidentId: x.incidentId, solutionId: x.solutionId, category: x.category, description: x.description.trim(),
        quantity: x.quantity, unitCost: x.unitCost, amount, vendor: x.vendor?.trim() || undefined, createdBy: x.by, createdAt: nowIso(),
      };
      set((s) => ({ expenses: [...s.expenses, e] }));
      save('expenses', 'insert', e);
      event(x.incidentId, x.by, 'expense', `Expense: ${e.description} — ${rs(amount)}${e.vendor ? ` (${e.vendor})` : ''}`, { expenseId: e.id, ...(e.solutionId ? { solutionId: e.solutionId } : {}) });
      if (x.paidNow && amount > 0) {
        return get().postPayment({
          incidentId: x.incidentId, expenseId: e.id, kind: 'vendor_payment', payer: x.paidNow.payer, payee: e.vendor || 'Provider',
          amount, method: x.paidNow.method, reference: x.paidNow.reference, receiptPath: x.paidNow.receiptPath, key: x.paidNow.key, by: x.by,
        });
      }
      return null;
    },

    voidExpense: (id, reason, by) => {
      const e = get().expenses.find((x) => x.id === id);
      if (!e || e.voidedAt) return null;
      if (!reason.trim()) return 'Say why this expense is removed.';
      if (get().payments.some((p) => p.expenseId === id && p.status === 'posted')) return 'Reverse the payments for this expense first.';
      const patch = { voidedAt: nowIso(), voidedBy: by, voidReason: reason.trim() };
      set((s) => ({ expenses: s.expenses.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
      save('expenses', 'update', { id }, patch);
      event(e.incidentId, by, 'expense', `Expense removed: ${e.description} (${rs(e.amount)}) — ${reason.trim()}`, { expenseId: id, ...(e.solutionId ? { solutionId: e.solutionId } : {}) });
      return null;
    },

    decideResponsibility: (incidentId, rows, reason, by) => {
      const l = ledgerFor(incidentId, get());
      const problem = sharesProblem(l.cost, rows);
      if (problem) return problem;
      if (!reason.trim()) return 'Record the reason for this decision (evidence, agreement, insurance cover…).';
      const current = get().allocations.filter((a) => a.incidentId === incidentId && !a.supersededAt);
      // shares already settled through the booking (customer charged / owner deducted) must not shrink below that
      const charged = l.contributed.customer, offset = l.contributed.owner;
      const next = resolveShares(l.cost, rows);
      const amountOf = (p: Party) => next.find((r) => r.party === p)?.amount ?? 0;
      if (amountOf('customer') + 0.5 < charged) return `The customer has already been charged ${rs(charged)} — reverse that first to lower their share.`;
      if (amountOf('owner') + 0.5 < offset) return `The owner has already paid / been deducted ${rs(offset)} — reverse that first to lower their share.`;
      const at = nowIso();
      current.forEach((a) => {
        set((s) => ({ allocations: s.allocations.map((x) => (x.id === a.id ? { ...x, supersededAt: at } : x)) }));
        save('allocations', 'update', { id: a.id }, { supersededAt: at });
      });
      const prevCharge = current.find((a) => a.party === 'customer')?.customerChargeId;
      const fresh: BdAllocation[] = next.filter((r) => r.value > 0).map((r) => ({
        id: bdId(), incidentId, party: r.party, mode: r.mode, value: r.value, amount: r.amount, reason: reason.trim(),
        decidedBy: by, decidedAt: at, ...(r.party === 'customer' && prevCharge ? { customerChargeId: prevCharge } : {}),
      }));
      set((s) => ({ allocations: [...s.allocations, ...fresh] }));
      fresh.forEach((a) => save('allocations', 'insert', a));
      event(incidentId, by, 'allocation',
        `Responsibility decided: ${fresh.map((a) => `${PARTY_LABEL[a.party]} ${rs(a.amount)}${a.mode === 'percent' ? ` (${a.value}%)` : ''}`).join(', ')}${l.cost - fresh.reduce((s, a) => s + a.amount, 0) > 0.5 ? ' — rest pending investigation' : ''}. Reason: ${reason.trim()}`);
      return null;
    },

    postPayment: (x) => {
      if (used(x.key)) return null;    // already posted (double click / retry)
      const i = incidentOf(x.incidentId);
      if (!i) return 'Incident not found.';
      if (!(x.amount > 0)) return 'Enter an amount above zero.';
      if (x.kind === 'vendor_payment' && x.expenseId) {
        const e = get().expenses.find((v) => v.id === x.expenseId);
        const paid = get().payments.filter((p) => p.expenseId === x.expenseId && p.status === 'posted' && p.kind === 'vendor_payment').reduce((s, p) => s + p.amount, 0);
        if (e && x.amount > e.amount - paid + 0.5) return `Only ${rs(e.amount - paid)} is left to pay on this expense.`;
      }
      const p: BdPayment = {
        id: bdId(), incidentId: x.incidentId, expenseId: x.expenseId, kind: x.kind, payer: x.payer, payee: x.payee, amount: Math.round(x.amount * 100) / 100,
        method: x.method, reference: x.reference?.trim() || undefined, receiptPath: x.receiptPath, paidAt: x.paidAt ?? nowIso(),
        status: 'posted', idempotencyKey: x.key, createdBy: x.by, createdAt: nowIso(),
      };
      insertPayment(p);
      event(x.incidentId, x.by, 'payment', `${({ vendor_payment: 'Paid', reimbursement: 'Reimbursed', owner_offset: 'Deducted from owner payout', customer_charge: 'Added to customer bill', refund: 'Refunded' } as const)[x.kind]}: ${rs(p.amount)} — ${PARTY_LABEL[p.payer]} → ${p.payee}${p.method ? ` by ${p.method}` : ''}${p.reference ? ` (ref ${p.reference})` : ''}`, { paymentId: p.id });
      return null;
    },

    reversePayment: (id, reason, by) => {
      const p = get().payments.find((x) => x.id === id);
      if (!p || p.status === 'reversed') return null;
      if (!reason.trim()) return 'Say why this payment is reversed.';
      const b = bookingOf(p.incidentId);
      if (p.kind === 'refund') return 'A refund is reversed in the booking’s payments (Booking → Payments).';
      if (p.kind === 'customer_charge' && b && p.bookingRef) useStore.getState().waiveCharge(b.id, p.bookingRef, by);
      if (p.kind === 'reimbursement' && p.method === SHOP_PAID_METHOD && b) {
        // a shop repair taken off the bill: put it back on the bill (a non-cash line, like the credit itself)
        useStore.getState().recordPayment(b.id, { kind: 'Refund', amount: p.amount, method: SHOP_PAID_METHOD, note: `Breakdown shop repair credit reversed — ${reason.trim()}`, by });
        const sol = get().solutions.find((x) => x.kind === 'customer_repair' && x.billCreditRef && x.billCreditRef === p.bookingRef);
        if (sol) patchSolution(sol.id, { repairPayMode: undefined, billCreditRef: undefined });
      }
      if (p.kind === 'owner_offset' && b && p.bookingRef) {
        const err = useStore.getState().reverseOwnerPayoutAdjustment(b.id, p.bookingRef, by);
        if (err) return err;
      }
      const patch = { status: 'reversed' as const, reversedBy: by, reversedAt: nowIso(), reverseReason: reason.trim() };
      set((s) => ({ payments: s.payments.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
      save('payments', 'update', { id }, patch);
      if (p.kind === 'customer_charge') {
        const a = get().allocations.find((x) => x.incidentId === p.incidentId && !x.supersededAt && x.party === 'customer' && x.customerChargeId === p.bookingRef);
        if (a) {
          set((s) => ({ allocations: s.allocations.map((x) => (x.id === a.id ? { ...x, customerChargeId: undefined } : x)) }));
          save('allocations', 'update', { id: a.id }, { customerChargeId: null });
        }
      }
      event(p.incidentId, by, 'payment', `Reversed: ${rs(p.amount)} (${p.kind.replace('_', ' ')}) — ${reason.trim()}`, { paymentId: id });
      return null;
    },

    chargeCustomerShare: (incidentId, by, key) => {
      if (used(key)) return null;
      const i = incidentOf(incidentId); const b = bookingOf(incidentId);
      if (!i || !b) return 'Booking not found.';
      const l = ledgerFor(incidentId, get());
      const due = Math.round(l.outstanding.customer * 100) / 100;
      if (!(due > 0.5)) return 'Nothing is outstanding from the customer.';
      const chargeId = bdId();
      useStore.getState().addCharge(b.id, { id: chargeId, kind: 'Damage', amount: due, date: nowIso().slice(0, 10), note: `Breakdown ${i.ref} — customer's share`, by });
      const p: BdPayment = {
        id: bdId(), incidentId, kind: 'customer_charge', payer: 'customer', payee: 'company', amount: due, paidAt: nowIso(),
        status: 'posted', idempotencyKey: key, bookingRef: chargeId, createdBy: by, createdAt: nowIso(),
      };
      insertPayment(p);
      const a = get().allocations.find((x) => x.incidentId === incidentId && !x.supersededAt && x.party === 'customer');
      if (a) {
        set((s) => ({ allocations: s.allocations.map((x) => (x.id === a.id ? { ...x, customerChargeId: chargeId } : x)) }));
        save('allocations', 'update', { id: a.id }, { customerChargeId: chargeId });
      }
      event(incidentId, by, 'approval', `Customer's share ${rs(due)} approved and added to the booking bill`, { paymentId: p.id });
      return null;
    },

    offsetOwnerShare: (incidentId, amount, by, key) => {
      if (used(key)) return null;
      const i = incidentOf(incidentId); const b = bookingOf(incidentId);
      if (!i || !b || !i.vehicleId) return 'Booking not found.';
      const l = ledgerFor(incidentId, get());
      if (!(amount > 0)) return 'Enter the amount to deduct.';
      if (amount > l.outstanding.owner + 0.5) return `The owner owes ${rs(Math.max(0, l.outstanding.owner))} — you can't deduct more.`;
      const adjId = bdId();
      const err = useStore.getState().adjustOwnerPayout(b.id, { id: adjId, vehicleId: i.vehicleId, amount, reason: `Breakdown ${i.ref} — owner's share`, source: i.ref, by });
      if (err) return err;
      insertPayment({
        id: bdId(), incidentId, kind: 'owner_offset', payer: 'owner', payee: 'company', amount, paidAt: nowIso(),
        status: 'posted', idempotencyKey: key, bookingRef: adjId, createdBy: by, createdAt: nowIso(),
      });
      event(incidentId, by, 'payment', `${rs(amount)} deducted from the owner's payout for this booking`);
      return null;
    },

    approveQuote: (solutionId, by) => {
      const s = solutionOf(solutionId);
      if (!s) return 'Solution not found.';
      if (!(s.quoteAmount && s.quoteAmount > 0)) return 'Enter the garage quotation amount first.';
      patchSolution(solutionId, { quoteApprovedBy: by, quoteApprovedAt: nowIso(), status: s.status === 'planned' ? 'in_progress' : s.status });
      event(s.incidentId, by, 'approval', `Garage quotation ${rs(s.quoteAmount)} approved`, { solutionId });
      return null;
    },

    // The garage's statement — the vehicle stays under maintenance until "Mark vehicle as ready"
    confirmRoadworthy: (solutionId, by) => {
      const s = solutionOf(solutionId);
      if (!s) return 'Solution not found.';
      patchSolution(solutionId, { roadworthyBy: by, roadworthyAt: nowIso() });
      event(s.incidentId, by, 'approval', 'Garage confirmed the vehicle roadworthy — waiting for admin confirmation to return it to service', { solutionId });
      return null;
    },

    activeHold: (vehicleId) => (vehicleId ? get().incidents.find((x) => x.holdVehicleId === vehicleId && !x.holdClearedAt) : undefined),

    activeSwap: (bookingId) => (bookingId ? get().swaps.find((w) => w.bookingId === bookingId && w.status === 'active') : undefined),

    startSwap: (solutionId, x, opts) => {
      const sol = solutionOf(solutionId);
      if (!sol) return 'Solution not found.';
      if (sol.kind !== 'replacement' && sol.kind !== 'partner_vehicle') return 'Only a replacement or partner vehicle is handed over.';
      if (sol.exchangeId) return 'This replacement was recorded with Exchange vehicle on the booking.';
      if (['completed', 'failed', 'cancelled'].includes(sol.status)) return 'This solution is finished.';
      if (get().swapsMissing) return 'Run 08_breakdown_swaps.sql in Supabase first.';
      const i = incidentOf(sol.incidentId)!;
      const st = useStore.getState();
      const b = st.bookings.find((v) => v.id === i.bookingId);
      if (!b) return 'Booking not found.';
      if (b.status !== 'Ongoing') return 'Only a rental in progress can get a replacement.';
      if (get().activeSwap(b.id)) return 'A replacement is already out on this booking — record its return first.';
      const at = new Date(x.at);
      if (Number.isNaN(at.getTime())) return 'Enter the handover time.';
      if (at.getTime() > Date.now() + 864e5) return 'The handover time is more than a day ahead.';
      const fleet = sol.kind === 'replacement';
      let rate: number | undefined;
      if (fleet) {
        const car = st.vehicles.find((v) => v.id === x.replacementVehicleId);
        if (!car) return 'Choose the replacement vehicle.';
        if (car.id === b.vehicleId) return 'Choose a different vehicle from the broken one.';
        if (isOutOfUse(car.status)) return `${carName(car.id)} is ${outOfUseText(car.status)}.`;
        if (!st.isVehicleAvailable(car.id, at.toLocaleDateString('en-CA'), b.endDate, undefined, at.toTimeString().slice(0, 5), b.endTime)) {
          return `${carName(car.id)} is not free until the end of this booking.`;
        }
        if (x.rate != null && !(x.rate >= 0)) return 'Enter a valid daily rate.';
        rate = x.rate ?? car.dailyRent;
      } else if (!sol.providerName && !sol.partnerVehicle) {
        return "Enter the partner and the partner's vehicle first.";
      }
      // the km of every car count on the final bill — both readings are needed at the handover
      // (after "replaced" the booked car is already at the garage, so only the next car's reading)
      const replName = fleet ? carName(x.replacementVehicleId) : 'the partner car';
      if (!(x.replacementOdometer != null && x.replacementOdometer > 0)) return `Enter the odometer of ${replName} as it goes to the customer.`;
      if (!opts?.afterReplaced) {
        if (!(x.originalOdometer != null && x.originalOdometer > 0)) return `Enter the odometer of ${carName(b.vehicleId)} at the breakdown.`;
        const last = lastBookedKm(b.id, at.toISOString());
        if (last && last.meter === meterOf(x.originalMeter) && x.originalOdometer < last.km) return `${carName(b.vehicleId)}'s reading (${fmt(x.originalOdometer)} km) is lower than its last one on this trip (${fmt(last.km)} km).`;
      }
      const w: BdSwap = {
        id: bdId(), incidentId: i.id, solutionId, bookingId: b.id, originalVehicleId: b.vehicleId,
        source: fleet ? 'fleet' : 'partner', status: 'active', outAt: at.toISOString(), outBy: x.by,
        ...(fleet ? { replacementVehicleId: x.replacementVehicleId, replacementRate: rate } : { partnerName: sol.providerName, partnerVehicle: sol.partnerVehicle, partnerReg: sol.partnerReg }),
        ...(x.location ? { outLocation: x.location } : {}),
        ...(x.originalOdometer != null ? { originalOdometer: x.originalOdometer } : {}), ...(x.originalFuel ? { originalFuel: x.originalFuel } : {}),
        ...(x.replacementOdometer != null ? { replacementOdometerOut: x.replacementOdometer } : {}), ...(x.replacementFuel ? { replacementFuelOut: x.replacementFuel } : {}),
        ...(x.notes?.trim() ? { outNotes: x.notes.trim() } : {}),
        ...(cleanMeters({ originalOdometer: x.originalMeter, replacementOdometerOut: x.replacementMeter }) ? { meters: cleanMeters({ originalOdometer: x.originalMeter, replacementOdometerOut: x.replacementMeter }) } : {}),
        createdAt: nowIso(), updatedAt: nowIso(),
      };
      set((s) => ({ swaps: [...s.swaps, w] }));
      save('swaps', 'insert', w);
      if (fleet) st.setVehicleStatus(x.replacementVehicleId!, 'Ongoing');
      if (fleet) bumpMileage(x.replacementVehicleId, x.replacementOdometer, x.replacementMeter);
      if (!opts?.afterReplaced) bumpMileage(b.vehicleId, x.originalOdometer, x.originalMeter);
      patchSolution(solutionId, {
        status: 'in_progress', startedAt: sol.startedAt ?? nowIso(), deliveryAt: w.outAt,
        ...(fleet ? { toVehicleId: x.replacementVehicleId, fromVehicleId: b.vehicleId } : {}),
      });
      const listed = fleet ? st.vehicles.find((v) => v.id === x.replacementVehicleId)?.dailyRent : undefined;
      const rateNote = fleet && rate !== listed ? ` — agreed Rs ${fmt(rate ?? 0)}/day with the owner (listed Rs ${fmt(listed ?? 0)})` : '';
      const kmNote = ` — odometer ${fmt(x.replacementOdometer)} km${opts?.afterReplaced ? '' : `, ${carName(b.vehicleId)} at ${fmt(x.originalOdometer!)} km`}`;
      const text = `${opts?.afterReplaced ? 'Next replacement' : 'Replacement'} handed over: ${swapLabel(w)} for ${carName(b.vehicleId)}${fleet ? rateNote : ` (partner: ${sol.providerName ?? '—'})`}${kmNote}`;
      event(i.id, x.by, 'swap', text, { swapId: w.id, solutionId });
      st.logBookingActivity(b.id, { by: x.by, type: 'Swapped', text: `Breakdown ${i.ref}: ${text}` });
      return null;
    },

    closeSwap: (swapId, x) => {
      const w = get().swaps.find((v) => v.id === swapId);
      if (!w) return 'Swap not found.';
      if (w.status !== 'active') return 'This replacement has already come back.';
      const i = incidentOf(w.incidentId)!;
      const st = useStore.getState();
      const b = st.bookings.find((v) => v.id === w.bookingId);
      if (!b) return 'Booking not found.';
      const at = new Date(x.at);
      if (Number.isNaN(at.getTime())) return 'Enter the return time.';
      if (at.getTime() < new Date(w.outAt).getTime()) return 'The return is before the handover.';
      if (at.getTime() > Date.now() + 864e5) return 'The return time is more than a day ahead.';
      // the readings that make up the km on the final bill
      const backName = w.source === 'fleet' ? carName(w.replacementVehicleId) : 'the partner car';
      if (!(x.replacementOdometer != null && x.replacementOdometer > 0)) return `Enter the odometer of ${backName} as it comes back from the customer.`;
      if (w.replacementOdometerOut != null && meterOf(w.meters?.replacementOdometerOut) === meterOf(x.replacementMeter) && x.replacementOdometer < w.replacementOdometerOut) return `${backName}'s reading (${fmt(x.replacementOdometer)} km) is lower than when it was handed over (${fmt(w.replacementOdometerOut)} km).`;
      if (x.outcome === 'swapped_back') {
        if (!(x.originalOdometer != null && x.originalOdometer > 0)) return `Enter the odometer of ${carName(w.originalVehicleId)} as it goes back to the customer.`;
        if (w.originalOdometer != null && meterOf(w.meters?.originalOdometer) === meterOf(x.originalMeter) && x.originalOdometer < w.originalOdometer) return `${carName(w.originalVehicleId)}'s reading (${fmt(x.originalOdometer)} km) is lower than at the breakdown (${fmt(w.originalOdometer)} km).`;
      }
      if (x.outcome === 'replaced' && (w.source !== 'fleet' || b.status !== 'Ongoing')) return 'Only a fleet replacement on a rental in progress can be changed for another car.';
      if (x.outcome === 'swapped_back') {
        if (b.status !== 'Ongoing') return 'The booking is no longer in progress — use "Trip ended" instead.';
        const hold = get().activeHold(w.originalVehicleId);
        if (hold) return `${carName(w.originalVehicleId)} is still under maintenance — use "Mark vehicle as ready" on breakdown ${hold.ref} first.`;
      }
      const days = x.days != null && x.days >= 0 ? Math.round(x.days) : swapDays(w.outAt, at.toISOString());
      const fleet = w.source === 'fleet';
      if (x.rate != null && !(x.rate >= 0)) return 'Enter a valid daily rate.';
      const rate = x.rate ?? w.replacementRate ?? 0;
      const money = fleet ? swapMoney(b, w.originalVehicleId, rate, days) : null;
      // owner payouts: the original owner's days not served, the replacement owner's own row.
      // Original payout still open → reversible payout adjustment on the booking. Already paid →
      // a pending "owed back" line (sw-owed-…) netted off the owner's next payout.
      const alreadyPaid = payoutRowFor(st.commissions, b, w.originalVehicleId)?.status === 'Paid';
      const adjustmentId = money && money.originalDeduction > 0 ? `${alreadyPaid ? 'sw-owed' : 'sw-adj'}-${w.id}` : undefined;
      const commissionId = money ? `sw-pay-${w.id}` : undefined;
      const reason = `Breakdown ${i.ref}: ${days} day${days === 1 ? '' : 's'} served by ${swapLabel(w)}`;
      // reasons the owners see on these payout lines (they can't open the other owner's booking)
      const num = (id?: string) => st.vehicles.find((v) => v.id === id)?.vehicleNumber ?? 'the vehicle';
      const span = `${dayMonth(w.outAt)} to ${dayMonth(at.toISOString())}`;
      const plural = `${days} day${days === 1 ? '' : 's'}`;
      if (adjustmentId && alreadyPaid) {
        const e = st.addSwapPayout({ id: adjustmentId, bookingId: b.id, vehicleId: w.originalVehicleId!, amount: -money!.originalDeduction,
          note: `Owes back: breakdown ${i.ref} — ${num(w.originalVehicleId)} was off the road ${plural} (${span}); the payout for this booking was already paid` });
        if (e) return e;
      } else if (adjustmentId) {
        const e = st.adjustOwnerPayout(b.id, { id: adjustmentId, vehicleId: w.originalVehicleId!, amount: money!.originalDeduction, source: i.ref, by: x.by, reason });
        if (e) return e;
      }
      if (commissionId) {
        const e = st.addSwapPayout({ id: commissionId, bookingId: b.id, vehicleId: w.replacementVehicleId!, amount: money!.replacementPayout,
          note: `Breakdown replacement: ${num(w.replacementVehicleId)} replaced ${num(w.originalVehicleId)} (${i.ref}) — ${span}, ${plural} × Rs ${fmt(rate)}` });
        if (e) return e;
      }
      const closeMeters = cleanMeters({ ...w.meters, replacementOdometerIn: x.replacementMeter, ...(x.outcome === 'swapped_back' ? { originalOdometerBack: x.originalMeter } : {}) });
      const patch: Partial<BdSwap> = {
        status: 'closed', outcome: x.outcome, backAt: at.toISOString(), backBy: x.by, days,
        ...(fleet && rate !== w.replacementRate ? { replacementRate: rate } : {}),
        ...(x.location ? { backLocation: x.location } : {}),
        ...(x.replacementOdometer != null ? { replacementOdometerIn: x.replacementOdometer } : {}), ...(x.replacementFuel ? { replacementFuelIn: x.replacementFuel } : {}),
        ...(x.originalOdometer != null ? { originalOdometerBack: x.originalOdometer } : {}), ...(x.originalFuel ? { originalFuelBack: x.originalFuel } : {}),
        replacementTo: fleet ? (x.replacementTo ?? 'Available') : 'Returned to partner',
        ...(money ? { replacementPayout: money.replacementPayout, originalDeduction: money.originalDeduction } : {}),
        ...(commissionId ? { commissionId } : {}), ...(adjustmentId ? { adjustmentId } : {}),
        ...(x.notes?.trim() ? { backNotes: x.notes.trim() } : {}),
        ...(closeMeters ? { meters: closeMeters } : {}),
      };
      set((s) => ({ swaps: s.swaps.map((v) => (v.id === swapId ? { ...v, ...patch, updatedAt: nowIso() } : v)) }));
      save('swaps', 'update', { id: swapId }, patch);
      if (fleet) st.setVehicleStatus(w.replacementVehicleId!, x.replacementTo ?? 'Available');
      if (x.outcome === 'swapped_back' && w.originalVehicleId) st.setVehicleStatus(w.originalVehicleId, 'Ongoing');
      if (fleet) bumpMileage(w.replacementVehicleId, x.replacementOdometer, x.replacementMeter);
      if (x.outcome === 'swapped_back') bumpMileage(w.originalVehicleId, x.originalOdometer, x.originalMeter);
      const driven = w.replacementOdometerOut != null ? ` (${fmt(x.replacementOdometer - w.replacementOdometerOut)} km in ${swapLabel(w)})` : '';
      const back = x.outcome === 'swapped_back' ? `${carName(w.originalVehicleId)} back with the customer at ${fmt(x.originalOdometer!)} km${driven}`
        : x.outcome === 'replaced' ? `${swapLabel(w)} changed for another replacement${driven}` : `trip ended in the replacement${driven}`;
      const where = fleet ? `${swapLabel(w)} back to the fleet (${x.replacementTo ?? 'Available'})` : `${swapLabel(w)} returned to the partner`;
      const ownerPart = !money ? '' : alreadyPaid && money.originalDeduction > 0
        ? `, original owner was already paid — owes back Rs ${fmt(money.originalDeduction)} (taken from their next payout)`
        : `, original owner's payout −Rs ${fmt(money.originalDeduction)}`;
      const rateChanged = fleet && rate !== w.replacementRate ? ` (agreed rate changed to Rs ${fmt(rate)}/day, was Rs ${fmt(w.replacementRate ?? 0)})` : '';
      const text = `${back}; ${where} — ${days} day${days === 1 ? '' : 's'}${money ? `, replacement owner earns Rs ${fmt(money.replacementPayout)}${rateChanged}` : ''}${ownerPart}`;
      // "replaced": the solution goes on with the next replacement (started right after by replaceSwap)
      if (x.outcome !== 'replaced') patchSolution(w.solutionId, { status: 'completed', completedAt: nowIso(), collectionAt: at.toISOString(), result: x.outcome === 'swapped_back' ? 'Original vehicle returned to the customer' : 'Trip finished in the replacement' });
      event(i.id, x.by, 'swap', text, { swapId, solutionId: w.solutionId });
      st.logBookingActivity(b.id, { by: x.by, type: 'Swapped', text: `Breakdown ${i.ref}: ${text}` });
      if (x.outcome !== 'replaced') notify(i.id, x.outcome === 'swapped_back' ? 'Original vehicle back with the customer' : 'Replacement returned', text);
      return null;
    },

    replaceSwap: (swapId, x) => {
      const w = get().swaps.find((v) => v.id === swapId);
      if (!w) return 'Swap not found.';
      if (w.status !== 'active') return 'This replacement has already come back.';
      if (w.source !== 'fleet') return 'Only a replacement from our fleet is changed here — add a new solution for another partner car.';
      const st = useStore.getState();
      const b = st.bookings.find((v) => v.id === w.bookingId);
      const car = st.vehicles.find((v) => v.id === x.nextVehicleId);
      if (!b) return 'Booking not found.';
      if (!car) return 'Choose the next replacement vehicle.';
      if (car.id === w.replacementVehicleId || car.id === b.vehicleId) return 'Choose a different car from the ones already on this booking.';
      // check the next car before anything is closed, so nothing changes when it can't go
      const at = new Date(x.at);
      if (isOutOfUse(car.status)) return `${carName(car.id)} is ${outOfUseText(car.status)}.`;
      if (!st.isVehicleAvailable(car.id, at.toLocaleDateString('en-CA'), b.endDate, undefined, at.toTimeString().slice(0, 5), b.endTime)) return `${carName(car.id)} is not free until the end of this booking.`;
      if (!(x.nextOdometer != null && x.nextOdometer > 0)) return `Enter the odometer of ${carName(car.id)} as it goes to the customer.`;
      if (x.nextRate != null && !(x.nextRate >= 0)) return 'Enter a valid daily rate for the next car.';
      const e = get().closeSwap(swapId, { at: x.at, by: x.by, outcome: 'replaced', location: x.location, days: x.days, rate: x.rate,
        replacementOdometer: x.replacementOdometer, replacementFuel: x.replacementFuel, replacementTo: x.replacementTo ?? 'Maintenance', notes: x.notes, replacementMeter: x.replacementMeter });
      if (e) return e;
      return get().startSwap(w.solutionId, { at: x.at, by: x.by, replacementVehicleId: car.id, location: x.location, rate: x.nextRate,
        replacementOdometer: x.nextOdometer, replacementFuel: x.nextFuel, replacementMeter: x.nextMeter }, { afterReplaced: true });
    },

    fillSwapReadings: (swapId, r, reason, by, isAdmin, meters) => {
      const w = get().swaps.find((v) => v.id === swapId);
      if (!w) return 'Swap not found.';
      if (!isAdmin) return 'Only an admin can enter readings afterwards.';
      if (!reason.trim()) return "Say where the readings come from (agreement, photo, the car's records…).";
      const keys = (Object.keys(r) as (keyof SwapReadings)[]).filter((k) => r[k] != null);
      if (keys.some((k) => !(Number(r[k]) > 0))) return 'Enter each reading in km.';
      const nextMeters = cleanMeters({ ...w.meters, ...meters });
      const meterKeys = (Object.keys(meters ?? {}) as (keyof SwapMeters)[]).filter((k) => meterOf(w.meters?.[k]) !== meterOf(nextMeters?.[k]));
      if (!keys.length && !meterKeys.length) return 'Enter at least one reading.';
      const patch = Object.fromEntries(keys.map((k) => [k, Math.round(Number(r[k]))])) as Partial<BdSwap>;
      if (meterKeys.length) patch.meters = nextMeters;
      const next: BdSwap = { ...w, ...patch };
      const problem = readingsProblem(next);
      if (problem) return problem;
      set((s) => ({ swaps: s.swaps.map((v) => (v.id === swapId ? { ...v, ...patch, updatedAt: nowIso() } : v)) }));
      save('swaps', 'update', { id: swapId }, meterKeys.length ? { ...patch, meters: nextMeters ?? null } : patch);
      const label: Record<keyof SwapReadings, string> = {
        originalOdometer: `${carName(w.originalVehicleId)} at the breakdown`, replacementOdometerOut: `${swapLabel(w)} handed over`,
        replacementOdometerIn: `${swapLabel(w)} collected`, originalOdometerBack: `${carName(w.originalVehicleId)} back to the customer`,
      };
      const all = [...new Set([...keys, ...meterKeys])];
      const text = `Odometer ${all.some((k) => w[k] != null) ? 'corrected' : 'entered afterwards'} (${reason.trim()}): ${all.map((k) =>
        `${label[k]} ${kmWithMeter(next[k], next.meters?.[k])}${w[k] != null ? ` (was ${kmWithMeter(w[k], w.meters?.[k])})` : ''}`).join(', ')}`;
      event(w.incidentId, by, 'swap', text, { swapId });
      useStore.getState().logBookingActivity(w.bookingId, { by, type: 'Swapped', text: `Breakdown ${incidentOf(w.incidentId)?.ref ?? ''}: ${text}` });
      return null;
    },

    editSwap: (swapId, x, reason, by, isAdmin) => {
      const w = get().swaps.find((v) => v.id === swapId);
      if (!w) return 'Swap not found.';
      if (!isAdmin) return 'Only an admin can correct a replacement.';
      if (w.status !== 'closed') return 'Record the return first — then it can be corrected.';
      if (!reason.trim()) return 'Say why it is being corrected.';
      const st = useStore.getState();
      const b = st.bookings.find((v) => v.id === w.bookingId);
      if (!b) return 'Booking not found.';
      const keys = (Object.keys(x) as (keyof SwapEdit)[]).filter((k) => k !== 'meters' && x[k] !== w[k] && !(x[k] === '' && w[k] == null));
      // which meter each reading came from (odometer / Trip A, B, C)
      const nextMeters = 'meters' in x ? cleanMeters(x.meters) : w.meters;
      const meterKeys = (['originalOdometer', 'replacementOdometerOut', 'replacementOdometerIn', 'originalOdometerBack'] as const)
        .filter((k) => meterOf(w.meters?.[k]) !== meterOf(nextMeters?.[k]));
      if (!keys.length && !meterKeys.length) return 'Nothing was changed.';
      const next: BdSwap = { ...w, ...Object.fromEntries(keys.map((k) => [k, x[k] === '' ? undefined : x[k]])), meters: nextMeters };
      // times
      const out = new Date(next.outAt).getTime(), back = new Date(next.backAt ?? '').getTime();
      if (Number.isNaN(out) || Number.isNaN(back)) return 'Enter both times.';
      if (back < out) return 'The return is before the handover.';
      if (back > Date.now() + 864e5) return 'The return time is more than a day ahead.';
      // readings: corrected, never removed (the database refuses that too)
      const kmKeys = ['originalOdometer', 'replacementOdometerOut', 'replacementOdometerIn', 'originalOdometerBack'] as const;
      for (const k of kmKeys) {
        if (w[k] != null && next[k] == null) return 'An odometer reading cannot be removed — correct it instead.';
        if (next[k] != null && !(Number(next[k]) > 0)) return 'Enter each reading in km.';
      }
      const problem = readingsProblem(next);
      if (problem) return problem;
      if (next.days == null || !(next.days >= 0)) return 'Enter the days the replacement served.';
      next.days = Math.round(next.days);
      if (w.source === 'fleet' && !(Number(next.replacementRate) >= 0)) return 'Enter a valid daily rate.';

      // owner payouts follow the days and the agreed rate
      const fleet = w.source === 'fleet';
      const moneyChanged = fleet && (next.days !== w.days || next.replacementRate !== w.replacementRate);
      const i = incidentOf(w.incidentId)!;
      const num = (id?: string) => st.vehicles.find((v) => v.id === id)?.vehicleNumber ?? 'the vehicle';
      const plural = `${next.days} day${next.days === 1 ? '' : 's'}`;
      const span = `${dayMonth(next.outAt)} to ${dayMonth(next.backAt!)}`;
      const moneyNotes: string[] = [];
      if (moneyChanged) {
        const money = swapMoney(b, w.originalVehicleId, next.replacementRate ?? 0, next.days);
        // check every payout line first, so nothing changes when one can't
        const replRow = w.commissionId ? st.commissions.find((c) => c.id === w.commissionId) : undefined;
        if (replRow?.status === 'Paid' && replRow.ownerPayout !== money.replacementPayout) {
          return `${num(w.replacementVehicleId)}'s owner was already paid Rs ${fmt(replRow.ownerPayout)} for this replacement — settle the difference with the owner, or change the days/rate back.`;
        }
        const owedRow = w.adjustmentId?.startsWith('sw-owed') ? st.commissions.find((c) => c.id === w.adjustmentId) : undefined;
        if (owedRow?.status === 'Paid' && -owedRow.ownerPayout !== money.originalDeduction) {
          return `The amount ${num(w.originalVehicleId)}'s owner owed back is already settled — change the days/rate back, or settle the difference with the owner.`;
        }
        const adj = w.adjustmentId?.startsWith('sw-adj') ? b.payoutAdjustments?.find((a) => a.id === w.adjustmentId && !a.reversedAt) : undefined;
        const originalPaid = payoutRowFor(st.commissions, b, w.originalVehicleId)?.status === 'Paid';
        if (adj && originalPaid && adj.amount !== money.originalDeduction) {
          return `${num(w.originalVehicleId)}'s payout for this booking is already marked paid — its deduction can't be changed now.`;
        }
        // replacement owner
        const replNote = `Breakdown replacement: ${num(w.replacementVehicleId)} replaced ${num(w.originalVehicleId)} (${i.ref}) — ${span}, ${plural} × Rs ${fmt(next.replacementRate ?? 0)}`;
        if (replRow) {
          const e = st.updateSwapPayout(replRow.id, money.replacementPayout, replNote);
          if (e) return e;
        } else if (money.replacementPayout > 0) {
          const e = st.addSwapPayout({ id: `sw-pay-${w.id}`, bookingId: b.id, vehicleId: w.replacementVehicleId!, amount: money.replacementPayout, note: replNote });
          if (e) return e;
          next.commissionId = `sw-pay-${w.id}`;
        }
        // original owner
        if (owedRow) {
          const e = st.updateSwapPayout(owedRow.id, -money.originalDeduction, `Owes back: breakdown ${i.ref} — ${num(w.originalVehicleId)} was off the road ${plural} (${span}); the payout for this booking was already paid`);
          if (e) return e;
        } else if (adj) {
          const cur = useStore.getState().bookings.find((v) => v.id === b.id)!;
          st.editBooking(b.id, {
            payoutAdjustments: (cur.payoutAdjustments ?? []).map((a) => (a.id !== adj.id ? a
              : money.originalDeduction > 0 ? { ...a, amount: money.originalDeduction, reason: `Breakdown ${i.ref}: ${plural} served by ${swapLabel(w)}` }
              : { ...a, reversedAt: nowIso(), reversedBy: by })),
          }, { by, type: 'Edited', changes: [`Owner payout deduction ${fmt(adj.amount)} → ${fmt(money.originalDeduction)} (breakdown ${i.ref} corrected)`], reason: reason.trim() });
        } else if (money.originalDeduction > 0) {
          const id = `${originalPaid ? 'sw-owed' : 'sw-adj'}-${w.id}`;
          const e = originalPaid
            ? st.addSwapPayout({ id, bookingId: b.id, vehicleId: w.originalVehicleId!, amount: -money.originalDeduction,
                note: `Owes back: breakdown ${i.ref} — ${num(w.originalVehicleId)} was off the road ${plural} (${span}); the payout for this booking was already paid` })
            : st.adjustOwnerPayout(b.id, { id, vehicleId: w.originalVehicleId!, amount: money.originalDeduction, source: i.ref, by, reason: `Breakdown ${i.ref}: ${plural} served by ${swapLabel(w)}` });
          if (e) return e;
          next.adjustmentId = id;
        }
        if (money.replacementPayout !== w.replacementPayout) moneyNotes.push(`replacement owner earns Rs ${fmt(money.replacementPayout)} (was Rs ${fmt(w.replacementPayout ?? 0)})`);
        if (money.originalDeduction !== w.originalDeduction) moneyNotes.push(`original owner's payout −Rs ${fmt(money.originalDeduction)} (was −Rs ${fmt(w.originalDeduction ?? 0)})`);
        next.replacementPayout = money.replacementPayout;
        next.originalDeduction = money.originalDeduction;
      }

      const patch: Partial<BdSwap> = Object.fromEntries(
        (['outAt', 'backAt', 'outLocation', 'backLocation', 'days', 'replacementRate', ...kmKeys, 'originalFuel', 'replacementFuelOut', 'replacementFuelIn', 'originalFuelBack',
          'outNotes', 'backNotes', 'replacementPayout', 'originalDeduction', 'commissionId', 'adjustmentId'] as (keyof BdSwap)[])
          .filter((k) => next[k] !== w[k]).map((k) => [k, next[k] ?? null]),
      );
      if (meterKeys.length) (patch as Record<string, unknown>).meters = nextMeters ?? null;
      set((s) => ({ swaps: s.swaps.map((v) => (v.id === swapId ? { ...v, ...next, updatedAt: nowIso() } : v)) }));
      save('swaps', 'update', { id: swapId }, patch);
      if (fleet) bumpMileage(w.replacementVehicleId, next.replacementOdometerIn, next.meters?.replacementOdometerIn);

      const LABEL: Partial<Record<keyof SwapEdit, string>> = {
        outAt: 'handed over', backAt: 'back', outLocation: 'handover place', backLocation: 'return place', days: 'days', replacementRate: 'agreed rate',
        originalOdometer: `${carName(w.originalVehicleId)} at the breakdown`, replacementOdometerOut: `${swapLabel(w)} handed over`,
        replacementOdometerIn: `${swapLabel(w)} collected`, originalOdometerBack: `${carName(w.originalVehicleId)} back to the customer`,
        originalFuel: `${carName(w.originalVehicleId)} fuel`, replacementFuelOut: 'replacement fuel out', replacementFuelIn: 'replacement fuel back',
        originalFuelBack: `${carName(w.originalVehicleId)} fuel back`, outNotes: 'handover notes', backNotes: 'return notes',
      };
      const show = (k: keyof SwapEdit, v: unknown) => v == null || v === '' ? '—'
        : k === 'outAt' || k === 'backAt' ? new Date(String(v)).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
        : kmKeys.includes(k as typeof kmKeys[number]) ? kmWithMeter(Number(v), (v === w[k] ? w : next).meters?.[k as typeof kmKeys[number]]) : k === 'replacementRate' ? `Rs ${fmt(Number(v))}/day` : String(v);
      const text = `Replacement corrected (${reason.trim()}): ${[...new Set([...keys, ...meterKeys])].map((k) => `${LABEL[k] ?? k} ${kmKeys.includes(k as typeof kmKeys[number]) ? kmWithMeter(w[k] as number | undefined, w.meters?.[k as typeof kmKeys[number]]) : show(k, w[k])} → ${kmKeys.includes(k as typeof kmKeys[number]) ? kmWithMeter(next[k] as number | undefined, next.meters?.[k as typeof kmKeys[number]]) : show(k, next[k])}`).join(', ')}${moneyNotes.length ? ` — ${moneyNotes.join(', ')}` : ''}`;
      event(w.incidentId, by, 'swap', text, { swapId, solutionId: w.solutionId });
      st.logBookingActivity(b.id, { by, type: 'Swapped', text: `Breakdown ${i.ref}: ${text}` });
      return null;
    },

    markVehicleReady: async (incidentId, x) => {
      const i = incidentOf(incidentId);
      if (!i) return 'Breakdown not found.';
      if (!x.allowed) return 'Only an admin, or a team member allowed to return cars to service, can do this.';
      if (!i.holdVehicleId || i.holdClearedAt) return 'This breakdown has no active maintenance hold.';
      if (!x.outcome.trim()) return 'Record the repair or inspection outcome.';
      if (!x.safe) return 'Confirm the vehicle is safe for rental.';
      if (x.approvedAt && new Date(x.approvedAt).getTime() > Date.now() + 5 * 60e3) return 'The approval time cannot be in the future.';
      const st = useStore.getState();
      const vid = i.holdVehicleId;
      let status: string;
      if (supabaseEnabled) {
        try { status = await markReadyOnServer({ incidentId, outcome: x.outcome.trim(), safe: x.safe, comments: x.comments, approvedAt: x.approvedAt, by: x.by }); }
        catch (e) { return (e as Error).message; }
      } else {
        status = st.bookings.some((b) => b.vehicleId === vid && b.status === 'Ongoing') ? 'Ongoing'
          : st.bookings.some((b) => b.vehicleId === vid && b.status === 'Confirmed') ? 'Reserved' : 'Available';
      }
      const patch: Partial<BdIncident> = {
        holdClearedAt: nowIso(), holdClearedBy: x.by, readyOutcome: x.outcome.trim(), readySafeConfirmed: true,
        readyComments: x.comments?.trim() || undefined, readyApprovedAt: x.approvedAt ?? nowIso(), updatedAt: nowIso(),
      };
      set((s) => ({ incidents: s.incidents.map((v) => (v.id === incidentId ? { ...v, ...patch } : v)) }));
      // the database already set the status (and keeps it in step); update this screen without writing again
      useStore.setState((s) => ({ vehicles: s.vehicles.map((v) => (v.id === vid ? { ...v, status: status as typeof v.status } : v)) }));
      // timeline (with Supabase the server already saved this entry — shown here without writing it twice)
      const e: BdEvent = { id: bdId(), incidentId, at: nowIso(), by: x.by, type: 'ready', text: `Vehicle confirmed safe and returned to service (${status}) — ${x.outcome.trim()}` };
      set((s) => ({ events: [...s.events, e] }));
      notify(incidentId, 'Vehicle ready', `${st.vehicles.find((v) => v.id === vid)?.vehicleNumber ?? 'Vehicle'} back in service (${status})`);
      return null;
    },

    linkLatestExchange: (solutionId, by) => {
      const s = solutionOf(solutionId);
      const b = s && bookingOf(s.incidentId);
      const ex = b?.exchanges?.[b.exchanges.length - 1];
      if (!s || !b || !ex) return 'No vehicle exchange found on the booking.';
      if (get().solutions.some((x) => x.exchangeId === ex.id)) return null;   // already linked
      const st = useStore.getState();
      const from = st.vehicles.find((v) => v.id === ex.fromVehicleId), to = st.vehicles.find((v) => v.id === ex.toVehicleId);
      const diff = (to?.dailyRent ?? 0) - (from?.dailyRent ?? 0);
      patchSolution(solutionId, {
        exchangeId: ex.id, fromVehicleId: ex.fromVehicleId, toVehicleId: ex.toVehicleId, deliveryAt: ex.at,
        rateScenario: diff > 0 ? 'higher' : diff < 0 ? 'lower' : 'same', rateDifference: diff, status: 'in_progress', startedAt: s.startedAt ?? nowIso(),
      });
      patchIncident(s.incidentId, { vehicleId: s.fromVehicleId ?? ex.fromVehicleId });
      notify(s.incidentId, 'Replacement arranged', `${from?.vehicleNumber ?? '—'} → ${to?.vehicleNumber ?? '—'}`);
      event(s.incidentId, by, 'solution', `Vehicle exchanged: ${from?.vehicleNumber ?? '—'} → ${to?.vehicleNumber ?? '—'} (${diff === 0 ? 'same daily rate' : diff > 0 ? `${rs(diff)}/day more` : `${rs(-diff)}/day less`})`, { solutionId, exchangeId: ex.id });
      return null;
    },

    applyPriceDifference: (solutionId, amount, by) => {
      const s = solutionOf(solutionId);
      const b = s && bookingOf(s.incidentId);
      const i = s && incidentOf(s.incidentId);
      if (!s || !b || !i) return 'Booking not found.';
      if (s.adjustmentApprovedAt) return 'A price change was already applied for this solution.';
      if (!amount) return 'Enter the agreed amount (+ the customer pays more, − a credit to the customer).';
      if (amount > 0) {
        useStore.getState().addCharge(b.id, { kind: 'Other', amount, date: nowIso().slice(0, 10), note: `Breakdown ${i.ref} — ${SOLUTION_LABEL[s.kind].toLowerCase()} price difference (customer approved)`, by });
      } else {
        useStore.getState().editBooking(b.id, { discount: (b.discount ?? 0) + -amount }, {
          by, changes: [`Credit ${rs(-amount)} for the replacement vehicle`], reason: `Breakdown ${i.ref}`,
        });
      }
      patchSolution(solutionId, { customerAdjustment: amount, adjustmentApprovedBy: by, adjustmentApprovedAt: nowIso() });
      event(s.incidentId, by, 'approval', amount > 0 ? `Customer agreed to pay ${rs(amount)} more — added to the booking bill` : `Credit of ${rs(-amount)} given to the customer`, { solutionId });
      return null;
    },

    settleShopRepair: (solutionId, x) => {
      const s = solutionOf(solutionId);
      const i = s && incidentOf(s.incidentId);
      const b = s && bookingOf(s.incidentId);
      if (!s || !i || !b) return 'Booking not found.';
      if (s.kind !== 'customer_repair') return 'Not a shop repair.';
      if (used(x.key)) return null;   // double click
      if (s.repairPayMode) return 'How the shop was paid is already recorded for this solution.';
      const amount = Math.round(x.amount * 100) / 100;
      if (!(amount > 0)) return 'Enter what the shop charged.';
      if (!x.description.trim()) return 'Say what was replaced or repaired.';
      const shop = s.garageName?.trim() || 'Repair shop';
      if (x.mode === 'customer_bill') {
        const due = bookingDue(b);
        if (amount > due + 0.5) {
          return due > 0.5
            ? `Only ${rs(due)} is left on ${b.customerName}'s bill, so ${rs(amount)} can't all come off it. Choose "We pay the shop" and pay the customer back instead (Expenses & payments → reimbursement).`
            : `${b.customerName} has already paid the whole bill. Choose "We pay the shop" and pay the customer back instead (Expenses & payments → reimbursement).`;
        }
      }
      const err = get().addExpense({
        incidentId: i.id, solutionId, category: x.category ?? 'parts', description: x.description.trim(), quantity: 1, unitCost: amount, vendor: shop, by: x.by,
        ...(x.mode === 'company_paid' ? { paidNow: { payer: 'company' as const, method: x.method, reference: x.reference, key: x.key } } : {}),
      });
      if (err) return err;
      if (x.mode === 'customer_bill') {
        const e = [...get().expenses].reverse().find((v) => v.solutionId === solutionId && !v.voidedAt);
        // 1) the customer paid the shop — their money went into this repair
        insertPayment({ id: bdId(), incidentId: i.id, expenseId: e?.id, kind: 'vendor_payment', payer: 'customer', payee: shop, amount,
          method: x.method, reference: x.reference?.trim() || undefined, paidAt: nowIso(), status: 'posted', idempotencyKey: x.key, createdBy: x.by, createdAt: nowIso() });
        // 2) it settles that much of their bill — a non-cash line on the booking (no SMS, no money into an account)
        const entryId = useStore.getState().recordPayment(b.id, { kind: 'Payment', amount, method: SHOP_PAID_METHOD,
          receiptNo: x.reference?.trim() || undefined, note: `Breakdown ${i.ref} — ${x.description.trim()} at ${shop}, taken off the bill`, by: x.by });
        // 3) …which is the company paying the customer back
        insertPayment({ id: bdId(), incidentId: i.id, kind: 'reimbursement', payer: 'company', payee: 'customer', amount, method: SHOP_PAID_METHOD,
          paidAt: nowIso(), status: 'posted', idempotencyKey: x.key + ':bill', bookingRef: entryId, createdBy: x.by, createdAt: nowIso() });
        patchSolution(solutionId, { repairPayMode: 'customer_bill', billCreditRef: entryId, invoiceAmount: amount });
        event(i.id, x.by, 'payment', `Customer paid ${shop} ${rs(amount)} for ${x.description.trim()} — taken off their final bill`, { solutionId });
      } else {
        patchSolution(solutionId, { repairPayMode: 'company', invoiceAmount: amount });
        if (x.mode === 'company_later') event(i.id, x.by, 'solution', `${shop} to be paid ${rs(amount)} by the company (not paid yet)`, { solutionId });
      }
      return null;
    },

    applyOwnerShareAdjustment: (solutionId, amount, by) => {
      const s = solutionOf(solutionId);
      const b = s && bookingOf(s.incidentId);
      const i = s && incidentOf(s.incidentId);
      if (!s || !b || !i || !s.fromVehicleId) return 'Booking not found.';
      if (s.ownerShareAdjustment) return 'The owner share was already adjusted for this solution.';
      if (!(amount > 0)) return 'Enter the amount to take off the original owner’s payout.';
      const err = useStore.getState().adjustOwnerPayout(b.id, { vehicleId: s.fromVehicleId, amount, reason: `Breakdown ${i.ref} — days covered by a partner vehicle`, source: i.ref, by });
      if (err) return err;
      patchSolution(solutionId, { ownerShareAdjustment: amount });
      event(s.incidentId, by, 'approval', `Original owner's payout reduced by ${rs(amount)} for the days the partner vehicle covered`, { solutionId });
      return null;
    },

    proposeTermination: (solutionId, x, by) => {
      const s = solutionOf(solutionId);
      const b = s && bookingOf(s.incidentId);
      if (!s || !b) return 'Booking not found.';
      if (s.refundStatus === 'paid') return 'The refund is already paid.';
      if (!x.reason.trim()) return 'Enter the termination reason.';
      if (new Date(x.terminateAt).getTime() < new Date(`${b.startDate}T00:00:00`).getTime()) return 'The termination time is before the booking started.';
      const p = terminationProposal(b, x.terminateAt, x.deductions ?? 0, x.credits ?? 0);
      patchSolution(solutionId, {
        terminateAt: x.terminateAt, terminationReason: x.reason.trim(), usedDays: p.usedDays, unusedDays: p.unusedDays,
        originalTotal: s.originalTotal ?? p.originalTotal, previouslyPaid: p.previouslyPaid, deductions: x.deductions ?? 0,
        deductionsNote: x.deductionsNote, credits: x.credits ?? 0, refundProposed: p.refund,
        refundStatus: p.refund > 0 ? 'pending_approval' : 'not_required', refundApproved: undefined, refundApprovedBy: undefined, refundApprovedAt: undefined,
        status: s.status === 'planned' ? 'in_progress' : s.status,
      });
      event(s.incidentId, by, 'solution', `Termination proposed: ${p.usedDays} day(s) used, ${p.unusedDays} unused — proposed refund ${rs(p.refund)}`, { solutionId });
      return null;
    },

    approveRefund: (solutionId, amount, by) => {
      const s = solutionOf(solutionId);
      if (!s) return 'Solution not found.';
      if (s.refundStatus === 'paid') return 'The refund is already paid.';
      if (s.refundProposed === undefined) return 'Work out the termination first.';
      if (!(amount >= 0)) return 'Enter the refund amount.';
      if (amount > (s.previouslyPaid ?? 0) + 0.5) return `The customer has only paid ${rs(s.previouslyPaid ?? 0)}.`;
      patchSolution(solutionId, { refundApproved: amount, refundApprovedBy: by, refundApprovedAt: nowIso(), refundStatus: amount > 0 ? 'approved' : 'not_required' });
      if (amount > 0) notify(s.incidentId, 'Refund approved', `${rs(amount)} to pay the customer`);
      event(s.incidentId, by, 'approval', amount > 0 ? `Refund of ${rs(amount)} approved${Math.abs(amount - (s.refundProposed ?? 0)) > 0.5 ? ` (proposed ${rs(s.refundProposed ?? 0)})` : ''}` : 'No refund due — approved', { solutionId });
      return null;
    },

    amendBookingForTermination: (solutionId, by) => {
      const s = solutionOf(solutionId);
      const b = s && bookingOf(s.incidentId);
      const i = s && incidentOf(s.incidentId);
      if (!s || !b || !i) return 'Booking not found.';
      if (s.bookingAmendedAt) return null;
      if (!s.terminateAt || s.usedDays === undefined) return 'Work out the termination first.';
      if (!s.refundApprovedAt && s.refundStatus !== 'not_required') return 'Approve the refund first.';
      const at = new Date(s.terminateAt);
      const usedValue = Math.round(((s.originalTotal ?? b.totalAmount) * s.usedDays) / Math.max(1, (s.usedDays ?? 0) + (s.unusedDays ?? 0)) * 100) / 100;
      const earlierDays = (b.exchanges ?? []).reduce((sum, e) => sum + e.fromDays, 0);
      if (s.usedDays < earlierDays) return 'The used days are fewer than the days already counted for exchanged vehicles — check the termination time.';
      useStore.getState().editBooking(b.id, {
        endDate: at.toLocaleDateString('en-CA'), endTime: at.toTimeString().slice(0, 5), totalDays: s.usedDays, totalAmount: usedValue,
      }, {
        by, changes: [`Ended early on ${at.toLocaleDateString('en-GB')}: ${s.usedDays} day(s) used of ${(s.usedDays ?? 0) + (s.unusedDays ?? 0)}`, `Price Rs ${fmt(s.originalTotal ?? b.totalAmount)} → Rs ${fmt(usedValue)}`],
        reason: `Breakdown ${i.ref} — ${s.terminationReason ?? 'terminated'}`,
      });
      patchSolution(solutionId, { bookingAmendedAt: nowIso() });
      event(s.incidentId, by, 'approval', `Booking shortened to the used period (${s.usedDays} day(s), ${rs(usedValue)}) — original price ${rs(s.originalTotal ?? b.totalAmount)} kept on record`, { solutionId });
      return null;
    },

    payRefund: (solutionId, x, by) => {
      if (used(x.key)) return null;
      const s = solutionOf(solutionId);
      const b = s && bookingOf(s.incidentId);
      if (!s || !b) return 'Booking not found.';
      if (s.refundStatus === 'paid') return 'The refund is already paid.';
      if (s.refundStatus !== 'approved' || !(s.refundApproved && s.refundApproved > 0)) return 'Approve the refund amount first.';
      if (!s.bookingAmendedAt) return 'Shorten the booking to the used period first.';
      if (!x.method) return 'Choose how the refund was paid.';
      const entryId = bdId();
      useStore.getState().recordPayment(b.id, { id: entryId, kind: 'Refund', amount: s.refundApproved, method: x.method, receiptNo: x.reference, note: 'Breakdown termination refund', by });
      insertPayment({
        id: bdId(), incidentId: s.incidentId, kind: 'refund', payer: 'company', payee: 'customer', amount: s.refundApproved,
        method: x.method, reference: x.reference, paidAt: nowIso(), status: 'posted', idempotencyKey: x.key, bookingRef: entryId,
        createdBy: by, createdAt: nowIso(),
      });
      patchSolution(solutionId, { refundStatus: 'paid', refundMethod: x.method, refundReference: x.reference, refundPaidAt: nowIso(), refundPaidBy: by });
      event(s.incidentId, by, 'payment', `Refund paid: ${rs(s.refundApproved)} by ${x.method}${x.reference ? ` (ref ${x.reference})` : ''}`, { solutionId });
      return null;
    },

    setRecovery: (solutionId, status, by) => {
      const s = solutionOf(solutionId);
      const b = s && bookingOf(s.incidentId);
      if (!s || !b) return 'Booking not found.';
      patchSolution(solutionId, { recoveryStatus: status });
      event(s.incidentId, by, 'update', `Vehicle recovery: ${status.replace('_', ' ')}`, { solutionId });
      if (status === 'recovered' && s.bookingAmendedAt && b.status === 'Ongoing') {
        useStore.getState().editBooking(b.id, { status: 'Completed', returnAt: nowIso() }, { by, changes: ['Status: Ongoing → Completed (terminated after breakdown)'] });
      }
      return null;
    },

    addDocument: (d) => {
      const doc: BdDocument = { ...d, id: bdId(), uploadedAt: nowIso() };
      set((s) => ({ documents: [...s.documents, doc] }));
      save('documents', 'insert', doc);
      event(d.incidentId, d.uploadedBy, 'document', `${d.kind === 'photo' ? 'Photo' : 'Document'} added: ${d.name}`);
    },

    resolve: (incidentId, resolution, by) => {
      const i = incidentOf(incidentId);
      if (!i) return 'Incident not found.';
      const sols = get().solutions.filter((s) => s.incidentId === incidentId && s.status !== 'cancelled');
      if (!sols.some((s) => s.status === 'completed')) return 'Complete at least one solution before resolving.';
      if (sols.some((s) => s.status === 'planned' || s.status === 'in_progress')) return 'Finish or cancel the solutions still in progress.';
      const term = sols.find((s) => s.kind === 'termination');
      if (term && term.recoveryStatus !== 'recovered') return 'The vehicle has not been recovered yet.';
      if (!resolution.trim()) return 'Write how the breakdown was resolved.';
      patchIncident(incidentId, { status: 'resolved', resolution: resolution.trim(), resolvedAt: nowIso() });
      event(incidentId, by, 'status', `Resolved — ${resolution.trim()}`);
      notify(incidentId, 'Incident resolved', resolution.trim());
      const l = ledgerFor(incidentId, get());
      if (!l.settled) {
        useStore.getState().addNotification({ type: 'General', title: `Breakdown ${i.ref}: payments outstanding`, message: l.blockers.join(' · '), relatedId: i.bookingId });
      }
      return null;
    },

    close: (incidentId, by) => {
      const i = incidentOf(incidentId);
      if (!i) return 'Incident not found.';
      if (i.status !== 'resolved') return 'Resolve the incident first.';
      const l = ledgerFor(incidentId, get());
      if (!l.settled) return `Not settled yet: ${l.blockers.join(' · ')}`;
      patchIncident(incidentId, { status: 'closed', closedAt: nowIso() });
      event(incidentId, by, 'status', `Closed — all costs settled (total ${rs(l.cost)}, company paid ${rs(l.companyNet)})`);
      return null;
    },

    setDisputed: (incidentId, on, reason, by) => {
      const i = incidentOf(incidentId);
      if (!i) return;
      patchIncident(incidentId, { status: on ? 'disputed' : 'open' });
      event(incidentId, by, 'status', on ? `Marked as disputed — ${reason || 'under investigation'}` : `Dispute settled — ${reason || 'back to open'}`);
    },

    reopen: (incidentId, reason, by) => {
      const i = incidentOf(incidentId);
      if (!i) return;
      patchIncident(incidentId, { status: 'open', closedAt: undefined });
      event(incidentId, by, 'status', `Reopened — ${reason || 'more work needed'}`);
    },
  };
}, {
  name: 'emrac-breakdowns-v1',
  // With Supabase the records live in the database; offline demo mode keeps them in this browser
  partialize: (s) => (supabaseEnabled ? {} : {
    incidents: s.incidents, events: s.events, solutions: s.solutions, expenses: s.expenses,
    allocations: s.allocations, payments: s.payments, documents: s.documents, swaps: s.swaps,
  }),
}));

function dayMonth(iso: string) {
  return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

// Bookings respect breakdown swaps (see breakdownHooks in useStore)
breakdownHooks.vehicleBusy = (vehicleId, startMs, endMs) => {
  const { swaps } = useBreakdownStore.getState();
  const bookings = useStore.getState().bookings;
  return swaps.some((w) => {
    if (w.status !== 'active' || w.source !== 'fleet' || w.replacementVehicleId !== vehicleId) return false;
    const b = bookings.find((x) => x.id === w.bookingId);
    return !!b && rangesOverlap(startMs, endMs, new Date(w.outAt).getTime(), bookingEndMs(b));
  });
};
breakdownHooks.busyWith = (vehicleId, startMs, endMs) => {
  const { swaps, incidents } = useBreakdownStore.getState();
  const bookings = useStore.getState().bookings;
  for (const w of swaps) {
    if (w.status !== 'active' || w.source !== 'fleet' || w.replacementVehicleId !== vehicleId) continue;
    const b = bookings.find((x) => x.id === w.bookingId);
    if (!b) continue;
    const fromMs = new Date(w.outAt).getTime(), untilMs = bookingEndMs(b);
    if (rangesOverlap(startMs, endMs, fromMs, untilMs)) {
      return { booking: b, ref: incidents.find((i) => i.id === w.incidentId)?.ref ?? 'a breakdown', fromMs, untilMs };
    }
  }
  return null;
};
breakdownHooks.activeSwapNote = (bookingId) => {
  const st = useBreakdownStore.getState();
  const w = st.activeSwap(bookingId);
  if (!w) return null;
  const ref = st.incidents.find((i) => i.id === w.incidentId)?.ref ?? 'the breakdown';
  return `A breakdown replacement is still with the customer — record its return on breakdown ${ref} (swap back or "Trip ended") first.`;
};

/** Km over the whole trip of a booking, every car included (see lib/tripKm.ts) */
export function tripKmFor(b: Booking, opts: { startKm?: number; returnKm?: number; startMeter?: KmMeter; returnMeter?: KmMeter } = {}): TripKm {
  const bd = useBreakdownStore.getState();
  const st = useStore.getState();
  return tripKm({
    // replacements typed in with a manual (past) booking count like live swaps
    booking: b, swaps: [...bd.swaps, ...manualSwaps(b)], startKm: opts.startKm ?? b.checklists?.pickup?.odometer, returnKm: opts.returnKm ?? b.checklists?.return?.odometer,
    startMeter: opts.startMeter ?? b.checklists?.pickup?.meter, returnMeter: opts.returnMeter ?? b.checklists?.return?.meter,
    carNumber: (id) => st.vehicles.find((v) => v.id === id)?.vehicleNumber ?? 'Vehicle',
    incidentRef: (id) => (id === MANUAL_INCIDENT ? '(entered with the booking)' : bd.incidents.find((i) => i.id === id)?.ref),
    incidentMileage: (id) => bd.incidents.find((i) => i.id === id)?.mileage,
    handovers: st.handovers,
  });
}
tripKmProvider.of = (b) => tripKmFor(b);

/* ── Selectors ─────────────────────────────────────────────────────────────── */
export const forIncident = <T extends { incidentId: string }>(list: T[], id: string) => list.filter((x) => x.incidentId === id);
export const newKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
export { legsOf };
