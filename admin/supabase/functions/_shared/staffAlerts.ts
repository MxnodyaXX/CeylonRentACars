// Employee notifications (phone / browser push + the bell in the admin).
// Plain TypeScript — used by the staff-alerts Edge Function, by the admin app (Settings → My notifications)
// and by the unit tests. No Deno or browser imports here.
//
// Rows are database rows (snake_case), as the Edge Function reads them with the service key.

export type Job = 'operations' | 'finance' | 'customer' | 'fleet';
export type Audience = Job | 'admin';
export type AlertGroup = 'Booking changes' | 'Every day' | 'Pickups & returns' | 'Money' | 'Cars' | 'Admin';

export interface AlertKind { key: string; group: AlertGroup; label: string; hint: string; to: Audience[] }

/** Every notification an employee can get. `to` = the jobs that get it unless they switch it off;
 *  admins get everything unless they switch it off. Anyone can switch on one their job doesn't get. */
export const ALERT_KINDS: AlertKind[] = [
  { key: 'booking_new',       group: 'Booking changes', label: 'New booking',                  hint: 'From the website, an inquiry or another employee', to: ['operations', 'customer'] },
  { key: 'inquiry_new',       group: 'Booking changes', label: 'New inquiry',                  hint: 'A customer asked for a car', to: ['operations', 'customer', 'finance'] },
  { key: 'booking_dates',     group: 'Booking changes', label: 'Dates or times changed',       hint: 'Pickup or return date / time changed, or the rental extended', to: ['operations', 'customer', 'fleet'] },
  { key: 'booking_car',       group: 'Booking changes', label: 'Car changed',                  hint: 'Swapped, exchanged or planned to another car', to: ['operations', 'customer', 'fleet'] },
  { key: 'booking_place',     group: 'Booking changes', label: 'Pickup or return place changed', hint: 'Where the car is delivered or collected', to: ['operations', 'fleet'] },
  { key: 'booking_cancelled', group: 'Booking changes', label: 'Booking cancelled',            hint: 'With the reason', to: ['operations', 'customer', 'finance', 'fleet'] },
  { key: 'booking_money',     group: 'Booking changes', label: 'Price, discount or charge changed', hint: 'A charge added or waived, a discount, a new total', to: ['finance'] },
  { key: 'booking_edit',      group: 'Booking changes', label: 'Other booking changes',        hint: 'Customer details and anything else corrected', to: ['operations'] },
  { key: 'agreement_signed',  group: 'Booking changes', label: 'Agreement signed',             hint: 'The customer signed or accepted the agreement', to: ['operations', 'customer'] },
  { key: 'change_undone',     group: 'Booking changes', label: 'My change was undone',         hint: 'An admin undid something you changed', to: ['operations', 'customer', 'finance', 'fleet'] },

  { key: 'daily_morning',     group: 'Every day', label: "Today's pickups and returns (7 am)", hint: 'Time, customer, car and place for each one', to: ['operations', 'customer', 'fleet'] },
  { key: 'daily_evening',     group: 'Every day', label: "Tomorrow's pickups and returns (7 pm)", hint: 'So the cars and drivers can be ready', to: ['operations', 'fleet'] },

  { key: 'pickup_done',       group: 'Pickups & returns', label: 'Car handed over',            hint: 'A rental started', to: ['operations'] },
  { key: 'pickup_not_ready',  group: 'Pickups & returns', label: 'Pickup soon, details missing', hint: '2 hours before: NIC, licence or other must-have details missing', to: ['operations', 'customer'] },
  { key: 'pickup_collect',    group: 'Pickups & returns', label: 'Money to collect at a pickup', hint: '2 hours before: the rent still due and the deposit', to: ['operations', 'fleet'] },
  { key: 'pickup_missed',     group: 'Pickups & returns', label: 'Pickup time passed, not handed over', hint: '30 minutes after the pickup time', to: ['operations', 'fleet'] },
  { key: 'return_late',       group: 'Pickups & returns', label: 'Return is late',             hint: '1 hour after the return time', to: ['operations', 'fleet'] },
  { key: 'car_still_out',     group: 'Pickups & returns', label: 'Car needed but still out',   hint: 'The next booking for a car starts soon and it is not back', to: ['operations', 'fleet'] },

  { key: 'payment_reported',  group: 'Money', label: 'Payment to verify',                      hint: 'Someone reported a payment, or a cheque is waiting', to: ['finance'] },
  { key: 'payment_recorded',  group: 'Money', label: 'Payment or deposit recorded',            hint: 'Recorded by another employee', to: ['finance'] },
  { key: 'bill_to_complete',  group: 'Money', label: 'Car back — complete the bill',           hint: 'A rental ended', to: ['finance'] },
  { key: 'deposit_to_return', group: 'Money', label: 'Deposit to give back',                   hint: 'The car is back and a deposit is still held', to: ['finance'] },
  { key: 'balance_unpaid',    group: 'Money', label: 'Balance unpaid 3 days after the return', hint: 'Customer still owes money', to: ['finance'] },
  { key: 'deposit_still_due', group: 'Money', label: 'Deposit still due while the car is out', hint: 'Part of the agreed deposit was not handed over', to: ['finance', 'operations'] },

  { key: 'damage_reported',   group: 'Cars', label: 'Damage at a return',                      hint: 'Damage written on the return checklist', to: ['fleet', 'operations'] },
  { key: 'breakdown',         group: 'Cars', label: 'Breakdown reported',                      hint: 'A car broke down on a rental', to: ['fleet', 'operations'] },
  { key: 'insurance_expiry',  group: 'Cars', label: 'Insurance expiring',                      hint: '30 days and 7 days before', to: ['fleet'] },
  { key: 'driver_licence',    group: 'Cars', label: "Driver's licence expiring",               hint: '30 days and 7 days before', to: ['fleet', 'operations'] },
  { key: 'car_out_of_use',    group: 'Cars', label: 'Car out of use / back in use',            hint: 'Maintenance, service or not available — and back', to: ['fleet', 'operations'] },

  { key: 'booking_deleted',   group: 'Admin', label: 'Booking deleted',                        hint: 'Who deleted which booking', to: [] },
  { key: 'login_changed',     group: 'Admin', label: 'Logins and permissions changed',         hint: 'A login added, removed or given other abilities', to: [] },
];
export const kindOf = (key: string) => ALERT_KINDS.find((k) => k.key === key);

/* ---------- who gets it ---------- */

export interface AlertPrefs { on?: string[]; off?: string[] }
export interface StaffMember { id: string; role: 'admin' | 'staff' | string; job?: string; name?: string; disabled?: boolean; prefs?: AlertPrefs }

/** Does this job get this kind before the person changes anything? */
export const byDefault = (m: Pick<StaffMember, 'role' | 'job'>, kind: string) =>
  m.role === 'admin' || !!kindOf(kind)?.to.includes(m.job as Job);

/** Does this person want this kind (their job's default, changed by their own switches)? */
export function wants(m: StaffMember, kind: string): boolean {
  if (m.prefs?.on?.includes(kind)) return true;
  if (m.prefs?.off?.includes(kind)) return false;
  return byDefault(m, kind);
}

const sameName = (a?: string, b?: string) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Who gets an alert: admins and team members who want this kind — never the person who did it.
 * `only`: just these people (e.g. whose change was undone). `also`: these people as well, even when
 * their job doesn't get it (e.g. who took the booking) — unless they switched the kind off.
 */
export function recipients(team: StaffMember[], kind: string, o: { actorId?: string | null; actorName?: string | null; only?: string[]; alsoNames?: string[] } = {}): string[] {
  return team.filter((m) => {
    if (m.disabled || (m.role !== 'admin' && m.role !== 'staff')) return false;
    if (o.actorId ? m.id === o.actorId : sameName(m.name, o.actorName ?? undefined)) return false;
    if (o.only) return o.only.includes(m.id) && !m.prefs?.off?.includes(kind);
    if (o.alsoNames?.some((n) => sameName(n, m.name)) && !m.prefs?.off?.includes(kind)) return true;
    return wants(m, kind);
  }).map((m) => m.id);
}

/* ---------- wording ---------- */

type Row = Record<string, any>;   // eslint-disable-line @typescript-eslint/no-explicit-any

export const bookingNo = (b: Row) =>
  `CRC-${(String(b.created_at ?? '') || String(b.start_date ?? '')).slice(0, 4) || '0000'}-${String(b.id).replace(/[^a-z0-9]/gi, '').slice(-4).toUpperCase().padStart(4, '0')}`;
export const carName = (v?: Row | null) => (v ? `${v.brand ?? ''} ${v.model ?? ''}`.trim() + (v.vehicle_number ? ` (${v.vehicle_number})` : '') : 'no car');
export const money = (n: number) => `Rs ${Math.round(n).toLocaleString('en-US')}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-12-13" → "13 Dec" */
export const day = (d?: string) => (d && /^\d{4}-\d\d-\d\d/.test(d) ? `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}` : d ?? '');
/** "14:30" → "2:30 pm" */
export function clock(t?: string): string {
  const m = /^(\d{1,2}):(\d\d)/.exec(t ?? '');
  if (!m) return '';
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'am' : 'pm'}`;
}
const who = (b: Row, v?: Row | null) => `${b.customer_name ?? 'Customer'} · ${carName(v)}`;

export interface Draft { kind: string; title: string; body: string; url?: string; bookingId?: string; dedupe?: string }
const bookingUrl = (b: Row) => `/bookings/${b.id}`;
const draft = (kind: string, title: string, b: Row, v: Row | null | undefined, lines: (string | false | undefined | null)[], extra: Partial<Draft> = {}): Draft => ({
  kind, title: `${title} · ${bookingNo(b)}`, body: [who(b, v), ...lines].filter(Boolean).join('\n'), url: bookingUrl(b), bookingId: b.id, ...extra,
});
const byLine = (by?: string) => (by && by !== '—' && by !== 'System' ? `— by ${by}` : '');

/* ---------- money (the same sums as src/lib/credit.ts and bookingRecord.ts) ---------- */

const n = (x: unknown) => Number(x) || 0;
export const billOf = (b: Row) => n(b.total_amount) + n(b.extra_charges) - n(b.discount);
export const dueOf = (b: Row) => Math.max(0, billOf(b) - n(b.paid_amount) - n(b.advance_amount));
const isCash = (b: Row) => !b.deposit_type || b.deposit_type === 'cash';
export const depositDueOf = (b: Row) => (isCash(b) ? Math.max(0, n(b.agreement?.depositRequired) - n(b.deposit_amount)) : 0);
export const depositHeldOf = (b: Row) => (b.deposit_type === 'cash' ? Math.max(0, n(b.deposit_amount) - n(b.deposit_returned) - n(b.deposit_deduction)) : 0);
const finalCharges = (b: Row) => (Array.isArray(b.charges) ? b.charges : [])
  .filter((c: Row) => c.status === 'Charged' && n(c.amount) > 0 && c.collect === 'final').reduce((s: number, c: Row) => s + n(c.amount), 0);
/** to collect at the pickup: the rent still due (less what goes on the final bill) + the deposit not received yet */
export const collectAtPickup = (b: Row) => Math.max(0, dueOf(b) - finalCharges(b)) + depositDueOf(b);

/* ---------- changes made to a booking (one line of its History) ---------- */

export interface ActivityLine { type?: string; text?: string; by?: string }

/** The alerts for one new History line of a booking (none for lines nobody needs to hear about) */
export function alertsForActivity(e: ActivityLine, b: Row, v?: Row | null): Draft[] {
  const text = String(e.text ?? '').trim();
  const by = byLine(e.by);
  const t = e.type;
  if (!text || t === 'Created' || t === 'Message' || t === 'Document' || t === 'Note') return [];
  if (t === 'Cancelled' || (t === 'Status' && /cancel/i.test(text))) {
    const back = n(b.advance_amount) + n(b.paid_amount);
    return [draft('booking_cancelled', 'Booking cancelled', b, v, [`${day(b.start_date)} – ${day(b.end_date)}`, `Reason: ${text}`, back > 0 && `${money(back)} was paid — check the refund`, by])];
  }
  if (t === 'Handover') {
    if (/^Vehicle handed over/i.test(text)) return [draft('pickup_done', 'Car handed over', b, v, [text.replace(/^Vehicle handed over\s*—?\s*/i, ''), by])];
    if (/^Vehicle (returned|recovered)/i.test(text)) {
      const out = [draft('bill_to_complete', 'Car back — complete the bill', b, v, [text, by], { dedupe: `bill:${b.id}` })];
      const damage = String(b.checklists?.return?.damage ?? '').trim();
      if (damage) out.push(draft('damage_reported', 'Damage at the return', b, v, [damage, by], { dedupe: `damage:${b.id}` }));
      return out;
    }
    return [];
  }
  if (t === 'Payment') return /reported/i.test(text) ? [] : [draft('payment_recorded', 'Payment recorded', b, v, [text, by])];
  if (t === 'Deposit') return [draft('payment_recorded', 'Deposit', b, v, [text, by])];
  if (t === 'Charge') return [draft('booking_money', /waiv/i.test(text) ? 'Charge waived' : 'Charge', b, v, [text, by])];
  if (t === 'Agreement') return /signed|accepted/i.test(text) ? [draft('agreement_signed', 'Agreement signed', b, v, [text, by])] : [];
  if (t === 'Swapped') return [draft('booking_car', 'Car changed', b, v, [text, by])];
  if (t === 'Extended') return [draft('booking_dates', 'Rental extended', b, v, [text, by])];
  if (t === 'Status') return /ongoing|completed/i.test(text) ? [] : [draft('booking_edit', 'Status changed', b, v, [text, by])];
  // Edited (and anything else): what kind of change it was
  if (/vehicle|\bcars?\b|booked car|exchanged/i.test(text)) return [draft('booking_car', 'Car changed', b, v, [text, by])];
  if (/\b(start|end|pickup|return)\s*(date|time)|\bdates?\b|\btimes?\b|\bdays\b/i.test(text)) return [draft('booking_dates', 'Dates changed', b, v, [text, by])];
  if (/location|place|drop|deliver/i.test(text)) return [draft('booking_place', 'Place changed', b, v, [text, by])];
  if (/total|price|rate|discount|amount|bill|rent|charge|waiv|deposit|advance|paid|credit|\bRs\b/i.test(text)) return [draft('booking_money', 'Money changed', b, v, [text, by])];
  return [draft('booking_edit', 'Booking changed', b, v, [text, by])];
}

export function alertForNewBooking(b: Row, v?: Row | null): Draft | null {
  if (b.status === 'Cancelled' || b.personal) return null;
  const from = b.channel === 'website' || !b.created_by ? 'from the website' : `by ${b.created_by}`;
  return draft('booking_new', 'New booking', b, v, [
    `${day(b.start_date)}${b.start_time ? ` ${clock(b.start_time)}` : ''} – ${day(b.end_date)}${b.end_time ? ` ${clock(b.end_time)}` : ''}`,
    b.pickup_location && `Pickup: ${b.pickup_location}`, from,
  ], { dedupe: `new:${b.id}` });
}

export function alertForReport(r: Row, b: Row, v?: Row | null): Draft {
  return draft('payment_reported', 'Payment to verify', b, v, [
    `${money(n(r.amount))} ${String(r.kind ?? 'payment').toLowerCase()} by ${r.method ?? '—'}${r.reference ? ` · ref ${r.reference}` : ''}`, byLine(r.by),
  ], { dedupe: `report:${b.id}:${r.id}` });
}

const OFF = ['Maintenance', 'Service', 'Not available'];
export function alertForCarStatus(v: Row, from?: string, to?: string, by?: string): Draft | null {
  const wasOff = OFF.includes(from ?? ''), isOff = OFF.includes(to ?? '');
  if (wasOff === isOff && !(isOff && from !== to)) return null;
  return {
    kind: 'car_out_of_use', title: isOff ? `Out of use · ${carName(v)}` : `Back in use · ${carName(v)}`,
    body: [isOff ? `${from ?? '—'} → ${to}` : `${from} → ${to}`, byLine(by)].filter(Boolean).join('\n'), url: '/vehicles',
  };
}

export function alertForInquiry(q: Row): Draft {
  return {
    kind: 'inquiry_new', title: `New inquiry · ${q.customer_name ?? 'Customer'}`,
    body: [q.requested_vehicle || q.preferred_brand, q.start_date && `${day(q.start_date)} – ${day(q.end_date)}`, q.customer_phone].filter(Boolean).join('\n'),
    url: `/inquiries/${q.id}`, dedupe: `inquiry:${q.id}`,
  };
}

export function alertForBreakdown(i: Row, b?: Row | null, v?: Row | null): Draft {
  return {
    kind: 'breakdown', title: `Breakdown · ${carName(v)}${i.urgency === 'emergency' || i.urgency === 'high' ? ' · URGENT' : ''}`,
    body: [b?.customer_name && `${b.customer_name}${b ? ` (${bookingNo(b)})` : ''}`, `${i.category}: ${i.description}`, i.location && `At: ${i.location}`, i.contact_phone]
      .filter(Boolean).join('\n'),
    url: `/breakdowns/${i.id}`, bookingId: b?.id, dedupe: `breakdown:${i.id}`,
  };
}

export function alertForDeleted(b: Row, v?: Row | null, by?: string): Draft {
  return { kind: 'booking_deleted', title: `Booking deleted · ${bookingNo(b)}`, body: [who(b, v), `${day(b.start_date)} – ${day(b.end_date)}`, byLine(by)].filter(Boolean).join('\n'), url: '/changes' };
}

/* ---------- timed checks (run every few minutes) ---------- */

/** Sri Lanka time (UTC+5:30) parts of a moment */
export function slParts(now: Date) {
  const s = new Date(now.getTime() + 5.5 * 3600_000).toISOString();
  return { date: s.slice(0, 10), minutes: Number(s.slice(11, 13)) * 60 + Number(s.slice(14, 16)) };
}
/** a Sri Lanka date + "HH:mm" as a moment */
export const slMoment = (date: string, time?: string) => new Date(`${date}T${/^\d{1,2}:\d\d/.test(time ?? '') ? time!.padStart(5, '0').slice(0, 5) : '00:00'}:00+05:30`).getTime();
const addDays = (date: string, d: number) => new Date(Date.parse(`${date}T00:00:00Z`) + d * 86400_000).toISOString().slice(0, 10);

function selfDriveMissing(b: Row): string[] {
  const ci = b.customer_info ?? {};
  const out: string[] = [];
  if (!b.customer_nic && !ci.passportNumber) out.push('NIC / passport no.');
  if (!b.driver_id) {
    if (!ci.licenceNumber) out.push('licence number');
    else if (ci.licenceExpiry && ci.licenceExpiry < b.end_date) out.push('licence expires before the return');
    if (ci.licenceType === 'Foreign' && !ci.idp) out.push('International Driving Permit');
  }
  return out;
}

const line = (b: Row, v: Row | undefined, time?: string, place?: string) =>
  `${time ? clock(time) : 'time?'} ${b.customer_name} — ${carName(v)}${place ? ` · ${place}` : ''}`;

function dayList(date: string, bookings: Row[], car: (id: string) => Row | undefined): string {
  const live = bookings.filter((b) => b.status !== 'Cancelled' && !b.personal);
  const ups = live.filter((b) => b.status === 'Confirmed' && b.start_date === date).sort((a, c) => String(a.start_time ?? '').localeCompare(String(c.start_time ?? '')));
  const backs = live.filter((b) => b.status === 'Ongoing' && b.end_date === date).sort((a, c) => String(a.end_time ?? '').localeCompare(String(c.end_time ?? '')));
  const part = (label: string, list: Row[], pick: (b: Row) => [string | undefined, string | undefined]) =>
    list.length ? [`${label} (${list.length}):`, ...list.map((b) => line(b, car(b.vehicle_id), ...pick(b)))].join('\n') : `${label}: none`;
  return [part('Pickups', ups, (b) => [b.start_time, b.pickup_location]), part('Returns', backs, (b) => [b.end_time, b.drop_location])].join('\n');
}

/**
 * Everything due at this moment. Each has a `dedupe` key, so it goes out once even though this runs every
 * few minutes. Only recent things are looked at, so turning this on doesn't send a flood about old bookings.
 */
export function timedAlerts(now: Date, data: { bookings: Row[]; vehicles: Row[]; drivers?: Row[] }): Draft[] {
  const out: Draft[] = [];
  const { date: today, minutes } = slParts(now);
  const t = now.getTime();
  const car = (id: string) => data.vehicles.find((v) => v.id === id);
  const awake = minutes >= 6 * 60 + 30 && minutes <= 21 * 60 + 30;   // not at night — except late pickups and returns
  const live = data.bookings.filter((b) => !b.personal && b.status !== 'Cancelled');

  if (minutes >= 7 * 60 && minutes < 10 * 60) out.push({ kind: 'daily_morning', title: `Today · ${day(today)}`, body: dayList(today, live, car), url: '/bookings', dedupe: `morning:${today}` });
  if (minutes >= 19 * 60 && minutes < 22 * 60) {
    const tomorrow = addDays(today, 1);
    out.push({ kind: 'daily_evening', title: `Tomorrow · ${day(tomorrow)}`, body: dayList(tomorrow, live, car), url: '/bookings', dedupe: `evening:${tomorrow}` });
  }

  for (const b of live) {
    const v = car(b.vehicle_id);
    const start = slMoment(b.start_date, b.start_time);
    const end = slMoment(b.end_date, b.end_time ?? '23:59');
    if (b.status === 'Confirmed') {
      const soon = start - t;
      if (b.start_time && soon > 0 && soon <= 2 * 3600_000) {
        const missing = selfDriveMissing(b);
        if (missing.length) out.push(draft('pickup_not_ready', 'Pickup soon — details missing', b, v, [`Pickup ${clock(b.start_time)}${b.pickup_location ? ` · ${b.pickup_location}` : ''}`, `Missing: ${missing.join(', ')}`], { dedupe: `notready:${b.id}:${b.start_date}` }));
        const collect = collectAtPickup(b);
        if (collect > 0) {
          const dep = depositDueOf(b);
          out.push(draft('pickup_collect', `Collect ${money(collect)} at the pickup`, b, v, [`Pickup ${clock(b.start_time)}${b.pickup_location ? ` · ${b.pickup_location}` : ''}`,
            dep > 0 ? `${money(collect - dep)} rent + ${money(dep)} deposit` : 'Rent still due'], { dedupe: `collect:${b.id}:${b.start_date}` }));
        }
      }
      // pickup time passed (no time typed in → 6 pm), only for the last two days
      const due = slMoment(b.start_date, b.start_time ?? '18:00') + 30 * 60_000;
      if (t > due && t - due < 2 * 86400_000) out.push(draft('pickup_missed', 'Pickup not recorded', b, v, [`Pickup was ${day(b.start_date)}${b.start_time ? ` ${clock(b.start_time)}` : ''}`, 'Handover not recorded yet'], { dedupe: `missed:${b.id}:${b.start_date}:${b.start_time ?? ''}` }));
      // the car is still out with another customer
      if (soon > 0 && soon <= 12 * 3600_000 && b.vehicle_id) {
        const other = data.bookings.find((o) => o.id !== b.id && o.vehicle_id === b.vehicle_id && o.status === 'Ongoing');
        if (other) out.push(draft('car_still_out', 'Car needed but still out', b, v, [`Pickup ${day(b.start_date)}${b.start_time ? ` ${clock(b.start_time)}` : ''}`,
          `Still with ${other.customer_name} (${bookingNo(other)}), due back ${day(other.end_date)}${other.end_time ? ` ${clock(other.end_time)}` : ''}`], { dedupe: `stillout:${b.id}:${b.start_date}:${other.id}` }));
      }
    }
    if (b.status === 'Ongoing') {
      if (t > end + 3600_000 && t - end < 3 * 86400_000) out.push(draft('return_late', 'Return is late', b, v, [`Was due ${day(b.end_date)}${b.end_time ? ` ${clock(b.end_time)}` : ''}`, b.customer_phone && `Customer: ${b.customer_phone}`], { dedupe: `late:${b.id}:${b.end_date}:${b.end_time ?? ''}` }));
      const dep = depositDueOf(b);
      if (dep > 0 && awake) out.push(draft('deposit_still_due', `${money(dep)} deposit still due`, b, v, [`${money(n(b.agreement?.depositRequired))} agreed, ${money(n(b.deposit_amount))} received`], { dedupe: `depdue:${b.id}:${dep}` }));
    }
    if (b.status === 'Completed' && awake) {
      const back = Date.parse(b.checklists?.return?.at ?? b.return_at ?? '') || slMoment(b.end_date, b.end_time);
      const since = t - back;
      if (since >= 0 && since < 14 * 86400_000) {
        const held = depositHeldOf(b);
        if (held > 0 && since > 2 * 3600_000) out.push(draft('deposit_to_return', `Give back ${money(held)} deposit`, b, v, ['The car is back and the deposit is still held'], { dedupe: `depback:${b.id}` }));
        const due = dueOf(b);
        if (due > 0 && since > 3 * 86400_000) out.push(draft('balance_unpaid', `${money(due)} unpaid`, b, v, [`Returned ${day(new Date(back + 5.5 * 3600_000).toISOString().slice(0, 10))}`, b.customer_phone && `Customer: ${b.customer_phone}`], { dedupe: `unpaid3:${b.id}` }));
      }
    }
  }

  if (awake) {
    const expiring = (date: string | undefined, key: string, kind: string, title: (d: number) => string, body: string, url: string) => {
      if (!date || !/^\d{4}-\d\d-\d\d/.test(date)) return;
      const daysLeft = Math.round((Date.parse(`${date.slice(0, 10)}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400_000);
      const step = daysLeft <= 0 && daysLeft > -3 ? 0 : daysLeft > 0 && daysLeft <= 7 ? 7 : daysLeft > 7 && daysLeft <= 30 ? 30 : null;
      if (step !== null) out.push({ kind, title: title(daysLeft), body, url, dedupe: `${key}:${date.slice(0, 10)}:${step}` });
    };
    for (const v of data.vehicles) {
      if (v.status === 'Not available' && !v.insurance?.expiryDate) continue;
      expiring(v.insurance?.expiryDate, `ins:${v.id}`, 'insurance_expiry', (d) => (d <= 0 ? `Insurance expired · ${carName(v)}` : `Insurance ends in ${d} day${d === 1 ? '' : 's'} · ${carName(v)}`),
        `${v.insurance?.provider ?? 'Insurance'} ends ${day(v.insurance?.expiryDate)}`, '/vehicles');
    }
    for (const d of data.drivers ?? []) {
      expiring(d.license_expiry, `dlic:${d.id}`, 'driver_licence', (x) => (x <= 0 ? `Licence expired · ${d.name}` : `Licence ends in ${x} day${x === 1 ? '' : 's'} · ${d.name}`),
        `Driver ${d.name}'s licence ends ${day(d.license_expiry)}`, '/drivers');
    }
  }
  return out;
}
