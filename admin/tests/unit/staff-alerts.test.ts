import { describe, expect, it } from 'vitest';
import {
  ALERT_KINDS, alertForCarStatus, alertForNewBooking, alertsForActivity, recipients, slMoment, timedAlerts, wants, type StaffMember,
} from '../../supabase/functions/_shared/staffAlerts';

const team: StaffMember[] = [
  { id: 'brian', role: 'admin', name: 'Brian' },
  { id: 'manodya', role: 'admin', name: 'Manodya' },
  { id: 'buddhi', role: 'staff', job: 'operations', name: 'Buddhi' },
  { id: 'dinithi', role: 'staff', job: 'finance', name: 'Dinithi' },
  { id: 'care', role: 'staff', job: 'customer', name: 'Kavee' },
  { id: 'thisaga', role: 'staff', job: 'fleet', name: 'Thisaga' },
  { id: 'gone', role: 'staff', job: 'operations', name: 'Old', disabled: true },
  { id: 'owner1', role: 'owner', name: 'Owner' },
];
const raize = { id: 'v1', brand: 'Toyota', model: 'Raize', vehicle_number: 'CBW-0242', status: 'Available' };
const shaluka = {
  id: 'bk_ygd4', created_at: '2026-12-01T08:00:00Z', customer_name: 'Shaluka Gunasekara', customer_phone: '0766547888', vehicle_id: 'v1',
  start_date: '2026-12-13', end_date: '2026-12-17', start_time: '10:00', end_time: '10:00', status: 'Confirmed',
  total_amount: 40000, extra_charges: 13500, discount: 0, paid_amount: 0, advance_amount: 10000, created_by: 'Kavee',
  deposit_type: 'cash', deposit_amount: 15000, agreement: { depositRequired: 50000 }, pickup_location: 'Katunayake airport',
};

describe('who gets a notification', () => {
  it('never the person who did it; never owners or disabled logins', () => {
    const to = recipients(team, 'booking_dates', { actorId: 'buddhi' });
    expect(to).toEqual(['brian', 'manodya', 'care', 'thisaga']);
    expect(to).not.toContain('buddhi');
    expect(to).not.toContain('owner1');
    expect(to).not.toContain('gone');
  });
  it('by name when the change has no login id (made through the website or a function)', () => {
    expect(recipients(team, 'booking_dates', { actorName: 'thisaga' })).not.toContain('thisaga');
  });
  it('each job gets its own kinds; admins get everything', () => {
    expect(recipients(team, 'payment_reported')).toEqual(['brian', 'manodya', 'dinithi']);
    expect(recipients(team, 'insurance_expiry')).toEqual(['brian', 'manodya', 'thisaga']);
    expect(recipients(team, 'login_changed', { actorId: 'brian' })).toEqual(['manodya']);
  });
  it('who took the booking hears about its changes too — unless they switched it off', () => {
    expect(recipients(team, 'booking_money', { actorId: 'dinithi', alsoNames: ['Kavee'] })).toContain('care');
    const off = team.map((m) => (m.id === 'care' ? { ...m, prefs: { off: ['booking_money'] } } : m));
    expect(recipients(off, 'booking_money', { actorId: 'dinithi', alsoNames: ['Kavee'] })).not.toContain('care');
  });
  it("a person's own switches: off one of their job's, on one that isn't", () => {
    const b = { id: 'buddhi', role: 'staff', job: 'operations', prefs: { off: ['booking_new'], on: ['payment_recorded'] } };
    expect(wants(b, 'booking_new')).toBe(false);
    expect(wants(b, 'payment_recorded')).toBe(true);
    expect(wants(b, 'booking_dates')).toBe(true);
  });
  it('an undone change goes only to whoever made it', () => {
    expect(recipients(team, 'change_undone', { actorId: 'brian', only: ['dinithi'] })).toEqual(['dinithi']);
  });
  it('every kind has a label and only known jobs', () => {
    for (const k of ALERT_KINDS) for (const j of k.to) expect(['operations', 'finance', 'customer', 'fleet']).toContain(j);
    expect(new Set(ALERT_KINDS.map((k) => k.key)).size).toBe(ALERT_KINDS.length);
  });
});

describe('a booking change becomes the right notification', () => {
  const kind = (type: string, text: string, b: Record<string, unknown> = shaluka) => alertsForActivity({ type, text, by: 'Buddhi' }, b, raize).map((d) => d.kind);
  it('sorts edits by what changed', () => {
    expect(kind('Edited', 'Start date: 2026-12-13 → 2026-12-14')).toEqual(['booking_dates']);
    expect(kind('Edited', 'Vehicle: Toyota Raize (CBW-0242) → Suzuki Wagon R (CBQ-8911)')).toEqual(['booking_car']);
    expect(kind('Edited', 'Pickup location: Colombo → Katunayake airport')).toEqual(['booking_place']);
    expect(kind('Edited', 'Discount Rs 0 → Rs 2,000')).toEqual(['booking_money']);
    expect(kind('Edited', 'Customer phone corrected')).toEqual(['booking_edit']);
    expect(kind('Swapped', 'Swapped to Wagon R')).toEqual(['booking_car']);
    expect(kind('Extended', 'Return 17 Dec → 20 Dec')).toEqual(['booking_dates']);
  });
  it('a cancellation says the reason and the money paid', () => {
    const [d] = alertsForActivity({ type: 'Cancelled', text: 'Customer request', by: 'Kavee' }, shaluka, raize);
    expect(d.kind).toBe('booking_cancelled');
    expect(d.title).toBe('Booking cancelled · CRC-2026-YGD4');
    expect(d.body).toContain('Shaluka Gunasekara · Toyota Raize (CBW-0242)');
    expect(d.body).toContain('Rs 10,000 was paid');
    expect(d.body).toContain('— by Kavee');
    expect(d.url).toBe('/bookings/bk_ygd4');
  });
  it('a return asks Finance for the bill, and Fleet hears about damage', () => {
    const b = { ...shaluka, checklists: { return: { damage: 'Rear bumper scratch' } } };
    expect(kind('Handover', 'Vehicle returned — 45,210 km, fuel Full', b)).toEqual(['bill_to_complete', 'damage_reported']);
    expect(kind('Handover', 'Vehicle handed over — 44,800 km, fuel Full')).toEqual(['pickup_done']);
    expect(kind('Handover', 'Pickup reading corrected (typo): 44,810 (was 44,800)')).toEqual([]);
  });
  it('quiet lines send nothing; a reported payment is sent once (as a report, not twice)', () => {
    expect(kind('Message', 'SMS sent')).toEqual([]);
    expect(kind('Note', 'x')).toEqual([]);
    expect(kind('Payment', 'Kavee reported: the customer says they paid Rs 35,000')).toEqual([]);
    expect(kind('Payment', 'Rs 35,000 payment by Cash')).toEqual(['payment_recorded']);
    expect(kind('Charge', 'Driver charge Rs 5,000 waived')).toEqual(['booking_money']);
    expect(kind('Agreement', 'Agreement signed by the customer')).toEqual(['agreement_signed']);
    expect(kind('Agreement', 'Rental agreement printed')).toEqual([]);
  });
  it('a new booking says when, where and who took it; a personal one is not announced', () => {
    const d = alertForNewBooking(shaluka, raize)!;
    expect(d.body).toBe('Shaluka Gunasekara · Toyota Raize (CBW-0242)\n13 Dec 10:00 am – 17 Dec 10:00 am\nPickup: Katunayake airport\nby Kavee');
    expect(alertForNewBooking({ ...shaluka, personal: true }, raize)).toBeNull();
  });
  it('a car going out of use and coming back — not the everyday Reserved / Ongoing changes', () => {
    expect(alertForCarStatus(raize, 'Available', 'Maintenance', 'Thisaga')?.title).toBe('Out of use · Toyota Raize (CBW-0242)');
    expect(alertForCarStatus(raize, 'Service', 'Available')?.title).toBe('Back in use · Toyota Raize (CBW-0242)');
    expect(alertForCarStatus(raize, 'Available', 'Reserved')).toBeNull();
  });
});

describe('the timed checks', () => {
  const at = (date: string, time: string) => new Date(slMoment(date, time));
  const run = (now: Date, bookings: Record<string, unknown>[], extra: { vehicles?: Record<string, unknown>[]; drivers?: Record<string, unknown>[] } = {}) =>
    timedAlerts(now, { bookings, vehicles: extra.vehicles ?? [raize], drivers: extra.drivers ?? [] });
  const kinds = (list: { kind: string }[]) => list.map((x) => x.kind).sort();

  it('7 am: today\'s list with time, customer, car and place', () => {
    const out = run(at('2026-12-13', '07:02'), [shaluka]);
    const m = out.find((x) => x.kind === 'daily_morning')!;
    expect(m.dedupe).toBe('morning:2026-12-13');
    expect(m.body).toBe('Pickups (1):\n10:00 am Shaluka Gunasekara — Toyota Raize (CBW-0242) · Katunayake airport\nReturns: none');
  });
  it('2 hours before the pickup: money to collect (rent + deposit), and missing details', () => {
    const out = run(at('2026-12-13', '08:30'), [shaluka]);
    const c = out.find((x) => x.kind === 'pickup_collect')!;
    // bill 53,500 − advance 10,000 = 43,500 + deposit 35,000 not received
    expect(c.title).toBe('Collect Rs 78,500 at the pickup · CRC-2026-YGD4');
    expect(c.body).toContain('Rs 43,500 rent + Rs 35,000 deposit');
    expect(out.find((x) => x.kind === 'pickup_not_ready')!.body).toContain('Missing: NIC / passport no., licence number');
  });
  it('30 minutes after the pickup time with no handover; an hour after a missed return', () => {
    expect(kinds(run(at('2026-12-13', '10:31'), [shaluka])).filter((k) => k === 'pickup_missed')).toEqual(['pickup_missed']);
    expect(run(at('2026-12-13', '10:20'), [shaluka]).some((x) => x.kind === 'pickup_missed')).toBe(false);
    const out = { ...shaluka, status: 'Ongoing' };
    expect(run(at('2026-12-17', '11:05'), [out]).find((x) => x.kind === 'return_late')?.body).toContain('Was due 17 Dec 10:00 am');
    expect(run(at('2026-12-17', '10:50'), [out]).some((x) => x.kind === 'return_late')).toBe(false);
  });
  it('the next customer\'s car is still out', () => {
    const before = { ...shaluka, id: 'bk_prev', customer_name: 'Nimal', status: 'Ongoing', start_date: '2026-12-08', end_date: '2026-12-13', end_time: '09:00' };
    expect(run(at('2026-12-13', '06:00'), [shaluka, before]).find((x) => x.kind === 'car_still_out')?.body).toContain('Still with Nimal');
  });
  it('money: deposit still due while out, deposit to give back, balance unpaid after 3 days', () => {
    const out = { ...shaluka, status: 'Ongoing', paid_amount: 35000 };
    expect(run(at('2026-12-14', '09:00'), [out]).find((x) => x.kind === 'deposit_still_due')?.title).toBe('Rs 35,000 deposit still due · CRC-2026-YGD4');
    const back = { ...out, status: 'Completed', agreement: {}, checklists: { return: { at: '2026-12-17T05:00:00Z' } } };
    expect(run(at('2026-12-17', '16:00'), [back]).find((x) => x.kind === 'deposit_to_return')?.title).toBe('Give back Rs 15,000 deposit · CRC-2026-YGD4');
    expect(run(at('2026-12-21', '09:00'), [back]).find((x) => x.kind === 'balance_unpaid')?.title).toBe('Rs 8,500 unpaid · CRC-2026-YGD4');
  });
  it('no flood about old bookings, and only urgent ones at night', () => {
    const old = { ...shaluka, status: 'Completed', start_date: '2026-10-01', end_date: '2026-10-05', checklists: { return: { at: '2026-10-05T05:00:00Z' } } };
    expect(run(at('2026-12-13', '12:00'), [old])).toEqual([]);
    const night = run(at('2026-12-14', '02:00'), [{ ...shaluka, status: 'Ongoing', end_date: '2026-12-13', end_time: '20:00' }]);
    expect(kinds(night)).toEqual(['return_late']);
  });
  it('insurance and driver licences: 30 days, 7 days, the day', () => {
    const v = { ...raize, insurance: { provider: 'Ceylinco', expiryDate: '2027-01-10' } };
    expect(run(at('2026-12-13', '12:00'), [], { vehicles: [v] }).map((x) => x.dedupe)).toEqual(['ins:v1:2027-01-10:30']);
    expect(run(at('2027-01-05', '12:00'), [], { vehicles: [v] }).map((x) => x.title)).toEqual(['Insurance ends in 5 days · Toyota Raize (CBW-0242)']);
    expect(run(at('2026-12-13', '12:00'), [], { vehicles: [], drivers: [{ id: 'd1', name: 'Sunil', license_expiry: '2026-12-15' }] })[0].title).toBe('Licence ends in 2 days · Sunil');
  });
});
