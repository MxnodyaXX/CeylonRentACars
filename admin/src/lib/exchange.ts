import type { Booking, Commission } from '../types';
import { bookingEndMs, rentalDays } from './availability';
import { companyShareOf, shareBaseOf } from './companyShare';

/*
 * Mid-trip vehicle exchange — how a booking's money is split between the cars it used.
 *
 *   • The car that was booked earns the agreed price for the days it was used (pro rata),
 *     minus the company's share (and an old booking's referral fee).
 *   • A replacement car earns its own daily rent × the days it was with the customer.
 *   • The customer still pays the booking price; the difference is the company's.
 *
 * Each car's part of the trip is a "leg". Past legs are fixed when the exchange is saved;
 * the current car's leg is the rest of the booking, so extending the trip only adds days to it.
 */

export interface Leg {
  vehicleId: string;
  days: number;
  revenue: number;       // share of the booking price
  payout: number;        // what the car's owner earns (incl. any compensation for lost days)
  referralFee: number;
  from?: string;         // ISO — when this car's part began (undefined = the booking start)
  until?: string;        // ISO — when it was exchanged (undefined = still with the customer)
  commissionId?: string; // past legs: their own commission row
}

/** Live payout adjustments (owner offsets) per car on this booking */
export const adjustmentsFor = (b: Booking, vehicleId: string) =>
  (b.payoutAdjustments ?? []).filter((a) => !a.reversedAt && a.vehicleId === vehicleId).reduce((s, a) => s + a.amount, 0);

export function legsOf(b: Booking): Leg[] {
  const legs = baseLegs(b);
  // an adjustment applies once, to that car's latest part of the booking
  const seen = new Set<string>();
  for (let i = legs.length - 1; i >= 0; i--) {
    const l = legs[i];
    if (seen.has(l.vehicleId)) continue;
    seen.add(l.vehicleId);
    const adj = adjustmentsFor(b, l.vehicleId);
    if (adj) legs[i] = { ...l, payout: Math.max(0, Math.round((l.payout - adj) * 100) / 100) };
  }
  return legs;
}

function baseLegs(b: Booking): Leg[] {
  const ex = b.exchanges ?? [];
  const fee = b.referralFee ?? 0;
  if (!ex.length) {
    // with a company commission the owner's share is taken from the final bill (rent + charges − discount);
    // older bookings without one keep their share of the rent, as before
    const base = b.companyShareType ? shareBaseOf(b) : b.totalAmount;
    return [{ vehicleId: b.vehicleId, days: b.totalDays, revenue: b.totalAmount, payout: Math.max(0, base - fee - companyShareOf(b, base)), referralFee: fee }];
  }
  const past: Leg[] = ex.map((e, i) => ({
    vehicleId: e.fromVehicleId, days: e.fromDays, revenue: e.fromRevenue,
    payout: e.fromPayout + (e.compensation?.amount ?? 0), referralFee: i === 0 ? fee : 0,
    from: i === 0 ? undefined : ex[i - 1].at, until: e.at, commissionId: e.commissionId,
  }));
  const usedDays = ex.reduce((s, e) => s + e.fromDays, 0);
  const usedRevenue = ex.reduce((s, e) => s + e.fromRevenue, 0);
  const last = ex[ex.length - 1];
  const days = Math.max(0, b.totalDays - usedDays);
  return [...past, {
    vehicleId: b.vehicleId, days, revenue: Math.max(0, b.totalAmount - usedRevenue),
    payout: Math.round(last.toRate * days), referralFee: 0, from: last.at,
  }];
}

/** The commission row for the car the customer has now (past legs have their own rows) */
export function mainCommission(commissions: Commission[], b: Booking): Commission | undefined {
  const legIds = new Set((b.exchanges ?? []).map((e) => e.commissionId));
  // breakdown swap rows ("sw-…": a replacement's earnings, or an amount an owner owes back) are never the main one
  const rows = commissions.filter((c) => c.bookingId === b.id && !legIds.has(c.id) && !c.id.startsWith('sw-'));
  // (a removed plan leaves its row behind at nothing — a row with money comes first)
  const live = rows.filter((c) => c.totalIncome || c.ownerPayout);
  return live.find((c) => c.vehicleId === b.vehicleId) ?? rows.find((c) => c.vehicleId === b.vehicleId) ?? live[0] ?? rows[0];
}

/** The payout row that a car's part of this booking is paid from (its latest leg) */
export function payoutRowFor(commissions: Commission[], b: Booking, vehicleId?: string): Commission | undefined {
  const leg = [...legsOf(b)].reverse().find((l) => l.vehicleId === vehicleId);
  if (!leg) return undefined;
  return leg.commissionId ? commissions.find((c) => c.id === leg.commissionId) : mainCommission(commissions, b);
}

/** Every commission row of a booking that belongs to one owner (an owner can own two of its cars) */
export const ownerCommissions = (commissions: Commission[], bookingId: string, ownerId: string) =>
  commissions.filter((c) => c.bookingId === bookingId && c.ownerId === ownerId);

/** True when the owner had any car on this booking (booked car or a replacement) */
export const bookingTouchesVehicles = (b: Booking, vehicleIds: Set<string>) =>
  vehicleIds.has(b.vehicleId) || (b.exchanges ?? []).some((e) => vehicleIds.has(e.fromVehicleId));

/** When the current car's part of the booking began (the start, or the last exchange) */
export const currentLegStart = (b: Booking): { date: string; time?: string } => {
  const last = b.exchanges?.[b.exchanges.length - 1];
  if (!last) return { date: b.startDate, time: b.startTime };
  const d = new Date(last.at);
  return { date: d.toLocaleDateString('en-CA'), time: d.toTimeString().slice(0, 5) };
};

/** Suggested days for the car being taken back: from its part's start to the exchange time (24h rule) */
export function suggestedDays(b: Booking, atIso: string): number {
  const start = currentLegStart(b);
  const at = new Date(atIso);
  const date = at.toLocaleDateString('en-CA'), time = at.toTimeString().slice(0, 5);
  const remaining = Math.max(1, b.totalDays - (b.exchanges ?? []).reduce((s, e) => s + e.fromDays, 0));
  const days = start.time
    ? rentalDays(start.date, date, start.time, time)
    : Math.max(1, Math.round((new Date(`${date}T00:00:00`).getTime() - new Date(`${start.date}T00:00:00`).getTime()) / 864e5));
  // the replacement is with the customer for at least part of a day — leave it at least one
  return Math.max(1, Math.min(remaining > 1 ? remaining - 1 : 1, days));
}

/** km driven over the whole trip so far: earlier cars + the current car */
export const earlierKm = (b: Booking) => (b.exchanges ?? []).reduce((s, e) => s + (e.kmDriven ?? 0), 0);

/**
 * What an exchange would do to the money — shown on the screen before saving and used to save it.
 * `fromDays` is how long the old car was with the customer (this part of the trip).
 */
export function previewExchange(b: Booking, fromDays: number, toRate: number) {
  const legs = legsOf(b);
  const cur = legs[legs.length - 1];
  const isFirst = !(b.exchanges ?? []).length;
  const days = Math.max(0, Math.min(fromDays, cur.days));
  const fromRevenue = cur.days > 0 ? Math.round((cur.revenue * days) / cur.days) : 0;
  const prevRate = isFirst ? 0 : b.exchanges![b.exchanges!.length - 1].toRate;
  const fromPayout = isFirst ? Math.max(0, fromRevenue - (b.referralFee ?? 0)) : Math.round(prevRate * days);
  const toDays = Math.max(0, cur.days - days);
  const toRevenue = Math.max(0, cur.revenue - fromRevenue);
  const toPayout = Math.round(toRate * toDays);
  // the company's part of the whole booking after the exchange (price − all owner payouts − referral fee)
  const otherPayouts = legs.slice(0, -1).reduce((s, l) => s + l.payout, 0);
  const company = b.totalAmount - (b.referralFee ?? 0) - otherPayouts - fromPayout - toPayout;
  return { isFirst, fromDays: days, fromRevenue, fromPayout, toDays, toRevenue, toPayout, company };
}

/** "Breakdown replacement: CBU-0649 replaced …" → ["Breakdown replacement", "CBU-0649 replaced …"] (payout notes) */
export function splitNote(note?: string): [string | undefined, string | undefined] {
  if (!note) return [undefined, undefined];
  const i = note.indexOf(': ');
  return i > 0 && i < 40 ? [note.slice(0, i), note.slice(i + 2)] : ['Payout note', note];
}

/* ── Starting with another car (planned before the trip) ─────────────────────────────
 * The booked car is busy / not ready for the first days, so the customer starts with a
 * stand-in and changes to the booked car later. It is saved as an exchange marked
 * `planned` (stand-in → booked car at the change time), so availability and the money
 * split work as for any exchange; the readings are filled in when the change is done. */

/** The planned change still to happen (undefined once done, or when there is none) */
export const pendingStartCar = (b: Booking) => b.exchanges?.find((e) => e.planned);

/** The car the customer has (or gets at pickup): the stand-in until the planned change, else the booked car */
export const carNow = (b: Booking) => pendingStartCar(b)?.fromVehicleId || b.vehicleId;

/** Money for a planned start: each stand-in's owner earns its daily rent for its days (a car not
 *  chosen yet — vehicleId '' — earns nothing until it is); the booked car keeps its share of the
 *  booking (`bookedPayout`, its owner payout for the whole booking) for the days that are left.
 *  `steps[i].at` is when stand-in i is changed for the next car; `days` fixes a part already done. */
export function planMoney(b: Booking, steps: { at: string; rate: number; days?: number }[], bookedPayout?: number) {
  const [whole] = baseLegs({ ...b, exchanges: undefined });
  const T = Math.max(1, b.totalDays);
  const P = bookedPayout ?? whole.payout;
  const endMs = bookingEndMs(b);
  let prev = 0;
  const parts = steps.map((st, i) => {
    const at = new Date(st.at);
    const raw = at.getTime() >= endMs ? T
      : rentalDays(b.startDate, at.toLocaleDateString('en-CA'), b.startTime, at.toTimeString().slice(0, 5));
    const cum = Math.min(T, st.days !== undefined ? prev + st.days : Math.max(i === 0 ? 1 : prev, raw));
    const days = cum - prev; prev = cum;
    return { days, revenue: Math.round((whole.revenue * days) / T), payout: Math.round(st.rate * days) };
  });
  const restDays = T - prev;
  const toRate = P / T;
  const toPayout = Math.round(toRate * restDays);
  const company = b.totalAmount - (b.referralFee ?? 0) - parts.reduce((x, p) => x + p.payout, 0) - toPayout;
  return { parts, restDays, toRate, toPayout, company };
}

/** The planned changes still to come, oldest first */
export const plannedSteps = (b: Booking) => (b.exchanges ?? []).filter((e) => e.planned);
