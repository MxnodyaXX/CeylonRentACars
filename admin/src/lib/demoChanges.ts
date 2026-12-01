import type { Booking, Vehicle } from '../types';
import type { ChangeRow } from '../pages/ChangeLog';

/*
 * Demo mode only (no database): a few made-up changes on the sample bookings, so Undo changes can be seen and
 * tried out. The live admin always reads the real change log (security/33_change_undo.sql).
 */
export function demoChanges(bookings: Booking[], vehicles: Vehicle[]): ChangeRow[] {
  const [b1, b2, b3] = bookings.filter((b) => b.status !== 'Cancelled');
  if (!b1) return [];
  const v = vehicles[0];
  const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
  const h = (type: string, text: string, by = 'Dinithi') => ({ at: '', by, type, text });
  let id = 1000;
  const row = (at: string, b: { id: string; customerName: string }, old_values: Record<string, unknown> | null, new_values: Record<string, unknown> | null,
    over: Partial<ChangeRow> = {}): ChangeRow => ({
    id: id--, at, table_name: 'bookings', row_key: b.id, op: 'UPDATE', label: b.customerName, old_values, new_values,
    by_name: 'Dinithi', by_role: 'staff', undo_of: null, undone_at: null, undone_by: null, ...over,
  });
  const base = [h('Created', 'Booking created', 'Buddhi')];
  const rows: ChangeRow[] = [
    // completing a rental: several saves within a minute
    row(ago(18), b1, { activity: [...base, h('Handover', 'Vehicle returned — 48,250 km (612 km driven), fuel Full'), h('Charge', 'Fuel Rs 1,500 added — top-up 5 L')], paid_amount: 20000 },
      { activity: [...base, h('Handover', 'Vehicle returned — 48,250 km (612 km driven), fuel Full'), h('Charge', 'Fuel Rs 1,500 added — top-up 5 L'), h('Payment', 'Rs 6,500 payment by Cash — Collected at return')], paid_amount: 26500 }),
    row(ago(18.5), b1, { activity: [...base, h('Handover', 'Vehicle returned — 48,250 km (612 km driven), fuel Full')], extra_charges: 0 },
      { activity: [...base, h('Handover', 'Vehicle returned — 48,250 km (612 km driven), fuel Full'), h('Charge', 'Fuel Rs 1,500 added — top-up 5 L')], extra_charges: 1500 }),
    row(ago(19), b1, { status: 'Ongoing', activity: base }, { status: 'Completed', activity: [...base, h('Handover', 'Vehicle returned — 48,250 km (612 km driven), fuel Full')] }),
    // a price corrected
    ...(b2 ? [row(ago(95), b2, { total_amount: 45000, end_date: '2026-12-05', activity: base },
      { total_amount: 39000, end_date: '2026-12-04', activity: [...base, h('Edited', 'Returned early: 3 days used (4 booked); Price Rs 45,000 → Rs 39,000 — Charged for the days used')] })] : []),
    // a vehicle's status, by Thisaga
    ...(v ? [{ ...row(ago(60 * 5), { id: v.id, customerName: `${v.brand} ${v.model} ${v.vehicleNumber}` }, { status: 'Maintenance' }, { status: 'Available' }), table_name: 'vehicles', by_name: 'Thisaga' }] : []),
    // a new booking by the assistant, yesterday
    ...(b3 ? [row(ago(60 * 26), b3, null, { customer_name: b3.customerName, start_date: b3.startDate, end_date: b3.endDate, total_amount: b3.totalAmount, status: 'Confirmed' },
      { op: 'INSERT', by_name: 'Kavindi' })] : []),
    // undone already
    ...(b2 ? [row(ago(60 * 28), b2, { discount: 0 }, { discount: 5000 }, { undone_at: ago(60 * 27), undone_by: 'Manodya' })] : []),
  ];
  return rows;
}
