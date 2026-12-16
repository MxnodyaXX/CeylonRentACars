import type { Booking, Commission, Vehicle, VehicleExchange } from '../types';
import { blocksAvailability, bookingEndMs, bookingStartMs, rangesOverlap } from './availability';
import { adjustmentsFor, carNow, legsOf, mainCommission, planMoney, plannedSteps } from './exchange';
import { isOutOfUse, outOfUseText } from './vehicleStatus';

/*
 * Planning the cars of several bookings together.
 *
 * Each customer's trip is a list of parts: a car until a time, then the next car … the last one to the
 * end. A change often needs the others to change too (A gets B's car, B gets C's car, C gets A's car):
 * one at a time, every step is "car not free". Here all the trips are changed on paper first, checked
 * against each other and every other booking, and saved together.
 */

/** A car until a time; the last part has no `until` (it runs to the end of the booking). '' = not chosen yet. */
export interface CarPart { vehicleId: string; until?: string }
export interface CarPlan { bookingId: string; parts: CarPart[] }



/** The cars of a booking from now on, as it is saved (parts already finished are not in it — they are fixed) */
export const currentParts = (b: Booking): CarPart[] =>
  [...plannedSteps(b).map((e) => ({ vehicleId: e.fromVehicleId, until: e.at })), { vehicleId: b.vehicleId }];

const doneExchanges = (b: Booking) => (b.exchanges ?? []).filter((e) => !e.planned);

/** When the first part that can still be planned began */
export const planStartMs = (b: Booking) => {
  const done = doneExchanges(b);
  return done.length ? new Date(done[done.length - 1].at).getTime() : bookingStartMs(b);
};

/** The customer has the first car already: it can't be swapped on paper, only followed by another one */
export const firstCarFixed = (b: Booking) => b.status === 'Ongoing' && !!carNow(b);

export const partRange = (b: Booking, parts: CarPart[], i: number): { fromMs: number; untilMs: number } => ({
  fromMs: i === 0 ? planStartMs(b) : new Date(parts[i - 1].until ?? NaN).getTime(),
  untilMs: i === parts.length - 1 ? bookingEndMs(b) : new Date(parts[i].until ?? NaN).getTime(),
});

const sameTime = (a?: string, b?: string) => (a ? new Date(a).getTime() : 0) === (b ? new Date(b).getTime() : 0);
export const samePlan = (a: CarPart[], b: CarPart[]) =>
  a.length === b.length && a.every((p, i) => p.vehicleId === b[i].vehicleId && sameTime(p.until, b[i].until));

/**
 * The booking with the new parts. The money follows the rules already used for start cars and exchanges:
 * a car that was in the trip keeps the daily amount its owner had; a new car earns its own daily rent;
 * a car that simply takes the booked car's place gets the booked car's share. The price doesn't change.
 */
export function applyPlan(b: Booking, parts: CarPart[], o: { vehicles: Vehicle[]; commissions: Commission[]; by: string; reason: string; newId: () => string }): Pick<Booking, 'vehicleId' | 'exchanges'> {
  const done = doneExchanges(b);
  const old = plannedSteps(b);
  const steps = parts.slice(0, -1);
  const last = parts[parts.length - 1].vehicleId;
  const T = Math.max(1, b.totalDays);
  const rent = (id: string) => o.vehicles.find((v) => v.id === id)?.dailyRent ?? 0;
  const exs = b.exchanges ?? [];
  const paidOut = mainCommission(o.commissions, b)?.ownerPayout;
  const share = exs.length ? exs[exs.length - 1].toRate
    : planMoney(b, [], paidOut === undefined ? undefined : paidOut + adjustmentsFor(b, b.vehicleId)).toRate;
  const had = (id: string) => (!id ? 0 : id === b.vehicleId ? share : old.find((e) => e.fromVehicleId === id)?.rate);
  const bookedMovedEarlier = steps.some((p) => p.vehicleId === b.vehicleId);
  const toRate = had(last) ?? (bookedMovedEarlier ? rent(last) : share);
  const rates = steps.map((p) => had(p.vehicleId) ?? rent(p.vehicleId));
  const money = planMoney(b, [
    ...done.map((e) => ({ at: e.at, rate: 0, days: e.fromDays })),
    ...steps.map((p, i) => ({ at: p.until!, rate: rates[i] })),
  ], toRate * T);

  const spare = [...old];                                  // a part that stays keeps its id and commission row
  const planned: VehicleExchange[] = steps.map((p, i) => {
    const k = spare.findIndex((e) => e.fromVehicleId === p.vehicleId);
    const keep = k >= 0 ? spare.splice(k, 1)[0] : undefined;
    const m = money.parts[done.length + i];
    return {
      id: keep?.id ?? o.newId(), commissionId: keep?.commissionId ?? o.newId(), by: keep?.by ?? o.by, reason: keep?.reason || o.reason,
      at: p.until!, fromVehicleId: p.vehicleId, toVehicleId: parts[i + 1].vehicleId,
      fromDays: m.days, fromRevenue: m.revenue, fromPayout: m.payout, toRate, rate: rates[i], planned: true,
      returned: { odometer: 0, fuel: '' }, delivered: { odometer: 0, fuel: '' },
    };
  });
  // nothing planned after a finished exchange: that exchange is the one that brought the last car
  const past = !steps.length && done.length ? done.map((e, i) => (i === done.length - 1 ? { ...e, toVehicleId: last, toRate } : e)) : done;
  return { vehicleId: last, exchanges: [...past, ...planned] };
}

export interface PlanProblem {
  bookingId: string; part: number; text: string;
  kind: 'choose' | 'date' | 'same' | 'off' | 'fixed' | 'breakdown' | 'busy';
  /** busy: who has the car, and when */
  other?: Booking; fromMs?: number; untilMs?: number;
}

/** Everything that stops these plans from being saved together (empty = they all fit) */
export function planProblems(plans: CarPlan[], o: {
  bookings: Booking[]; vehicles: Vehicle[]; no: (b: Booking) => string;
  breakdownBusy?: (vehicleId: string, fromMs: number, untilMs: number) => boolean;
}): PlanProblem[] {
  const out: PlanProblem[] = [];
  const planOf = new Map(plans.map((p) => [p.bookingId, p.parts]));
  const name = (id: string) => { const v = o.vehicles.find((x) => x.id === id); return v ? `${v.brand} ${v.model} (${v.vehicleNumber})` : 'This car'; };
  const when = (ms: number) => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
  // when each car is taken once the plans are in: [booking, car, from, until]
  const taken: { b: Booking; vehicleId: string; fromMs: number; untilMs: number }[] = [];
  for (const b of o.bookings) {
    if (!blocksAvailability(b)) continue;
    const parts = planOf.get(b.id);
    for (const l of legsOf(b)) {
      const fromMs = l.from ? new Date(l.from).getTime() : bookingStartMs(b);
      if (parts && fromMs >= planStartMs(b)) continue;       // replaced by the plan below
      if (l.vehicleId) taken.push({ b, vehicleId: l.vehicleId, fromMs, untilMs: l.until ? new Date(l.until).getTime() : bookingEndMs(b) });
    }
    parts?.forEach((p, i) => { if (p.vehicleId) taken.push({ b, vehicleId: p.vehicleId, ...partRange(b, parts, i) }); });
  }
  for (const { bookingId, parts } of plans) {
    const b = o.bookings.find((x) => x.id === bookingId);
    if (!b) continue;
    const saved = currentParts(b);
    const inTrip = new Set(saved.map((p) => p.vehicleId));
    parts.forEach((p, i) => {
      const add = (kind: PlanProblem['kind'], text: string, more: Partial<PlanProblem> = {}) => out.push({ bookingId, part: i, kind, text, ...more });
      const { fromMs, untilMs } = partRange(b, parts, i);
      if (!(untilMs > fromMs)) return add('date', i === parts.length - 1
        ? 'The last change must be before the end of the booking.' : `This date must be after ${Number.isNaN(fromMs) ? 'the change before it' : when(fromMs)}.`);
      if (i < parts.length - 1 && untilMs >= bookingEndMs(b)) return add('date', `The booking ends ${when(bookingEndMs(b))} — the change must be before that.`);
      if (i === 0 && firstCarFixed(b) && p.vehicleId !== carNow(b)) return add('fixed', `The customer already has ${name(carNow(b))}. Add a change after it instead.`);
      if (!p.vehicleId) {
        // a part in the middle may be decided later; the first and last car may not
        if (i === 0 || i === parts.length - 1) add('choose', 'Choose the car.');
        return;
      }
      if (i > 0 && parts[i - 1].vehicleId === p.vehicleId) return add('same', 'Same car as the part before — remove this change.');
      const v = o.vehicles.find((x) => x.id === p.vehicleId);
      if (!v) return add('choose', 'Choose the car.');
      if (isOutOfUse(v.status) && !inTrip.has(v.id)) return add('off', `${name(v.id)} is ${outOfUseText(v.status)}.`);
      const hit = taken.filter((t) => t.b.id !== b.id && t.vehicleId === p.vehicleId && rangesOverlap(fromMs, untilMs, t.fromMs, t.untilMs))
        .sort((x, y) => x.fromMs - y.fromMs)[0];
      if (hit) return add('busy', `${name(v.id)} is with ${hit.b.customerName} (${o.no(hit.b)}) from ${when(hit.fromMs)} to ${when(hit.untilMs)}.`,
        { other: hit.b, fromMs: hit.fromMs, untilMs: hit.untilMs });
      if (o.breakdownBusy?.(v.id, fromMs, untilMs)) add('breakdown', `${name(v.id)} is out as a breakdown replacement then.`);
    });
  }
  return out;
}

/** Cars these bookings no longer need, and from when */
export function freedCars(plans: CarPlan[], bookings: Booking[]): { vehicleId: string; fromMs: number }[] {
  const before: Record<string, { from: number; until: number }> = {}, after: Record<string, number> = {};
  for (const { bookingId, parts } of plans) {
    const b = bookings.find((x) => x.id === bookingId);
    if (!b) continue;
    const saved = currentParts(b);
    saved.forEach((p, i) => {
      if (!p.vehicleId) return;
      const r = partRange(b, saved, i), x = before[p.vehicleId];
      before[p.vehicleId] = { from: Math.min(x?.from ?? Infinity, r.fromMs), until: Math.max(x?.until ?? 0, r.untilMs) };
    });
    parts.forEach((p, i) => { if (p.vehicleId) after[p.vehicleId] = Math.max(after[p.vehicleId] ?? 0, partRange(b, parts, i).untilMs); });
  }
  return Object.entries(before).filter(([id, x]) => (after[id] ?? 0) < x.until).map(([vehicleId, x]) => ({ vehicleId, fromMs: after[vehicleId] ?? x.from }));
}

/**
 * The order to write the bookings in. The database refuses one car on two bookings at once (it looks at
 * each booking's last car, from its last change), so a booking is written once its new car has been let
 * go by the others. Two bookings trading their last cars can't go first either way: those are listed in
 * `letGo` — their car is cleared first.
 */
export function writeOrder(items: { before: Booking; after: Booking }[]): { order: string[]; letGo: string[] } {
  const held = (b: Booking) => { const p = currentParts(b); return { vehicleId: b.vehicleId, ...partRange(b, p, p.length - 1) }; };
  const left = [...items], order: string[] = [], letGo: string[] = [];
  const blocks = (x: { after: Booking }, y: { before: Booking }) => {
    const a = held(x.after), h = held(y.before);
    return a.vehicleId === h.vehicleId && !letGo.includes(y.before.id) && rangesOverlap(a.fromMs, a.untilMs, h.fromMs, h.untilMs);
  };
  while (left.length) {
    const i = left.findIndex((x) => !left.some((y) => y !== x && blocks(x, y)));
    if (i >= 0) { order.push(left.splice(i, 1)[0].before.id); continue; }
    // everyone waits for someone: clear the car of one that blocks another
    const y = left.find((c) => !letGo.includes(c.before.id) && left.some((x) => x !== c && blocks(x, c)))!;
    letGo.push(y.before.id);
  }
  return { order, letGo };
}

/** "Wagon R (…) until 17 Dec, 2:00 pm, then Dayz (…)" */
export function planText(parts: CarPart[], vehicles: Vehicle[]): string {
  const name = (id: string) => { const v = vehicles.find((x) => x.id === id); return v ? `${v.brand} ${v.model} (${v.vehicleNumber})` : 'a car to be decided'; };
  return parts.map((p) => `${name(p.vehicleId)}${p.until ? ` until ${new Date(p.until).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })}` : ''}`).join(', then ');
}



/** The car the customer booked in the first place: the booking's car before the first change in its history */
export function firstBookedCar(b: Booking, vehicles: Vehicle[]): string {
  const name = (v?: Vehicle) => (v ? `${v.brand} ${v.model} (${v.vehicleNumber})` : '');
  for (const a of [...(b.activity ?? [])].sort((x, y) => x.at.localeCompare(y.at))) {
    if (a.type !== 'Swapped' && a.type !== 'Edited') continue;
    const was = a.text.match(/(?:^|; )(?:Vehicle|Vehicle exchanged|Booked car changed): (.+?) → /)?.[1]
      // a plan: its last car was the booked one
      ?? a.text.match(/^Cars planned: .*? \(was: (.+?)\) — /)?.[1].split(', then ').pop();
    // the number is what stays the same when a car's make or model is corrected later
    if (was) return name(vehicles.find((v) => v.vehicleNumber && was.includes(`(${v.vehicleNumber})`))) || was;
  }
  return name(vehicles.find((v) => v.id === b.vehicleId));
}
