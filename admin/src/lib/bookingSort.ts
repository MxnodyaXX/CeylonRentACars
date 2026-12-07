/*
 * The Bookings page's order. Each option has a natural direction (newest first, highest first, A–Z) and can be flipped.
 * A booking with nothing to sort by (e.g. not completed yet, under "Completed date") always goes last, either way.
 */
import type { Booking } from '../types';
import { completedOn } from './settlements';

export type SortKey = 'booked' | 'started' | 'return' | 'completed' | 'amount' | 'due' | 'days' | 'customer' | 'vehicle';

export const SORT_OPTIONS: { key: SortKey; label: string; asc: boolean; descText: string; ascText: string }[] = [
  { key: 'booked',    label: 'Date booked',      asc: false, descText: 'Newest first',  ascText: 'Oldest first' },
  { key: 'started',   label: 'Started date',     asc: false, descText: 'Latest first',  ascText: 'Earliest first' },
  { key: 'return',    label: 'Return date',      asc: true,  descText: 'Latest first',  ascText: 'Soonest first' },
  { key: 'completed', label: 'Completed date',   asc: false, descText: 'Latest first',  ascText: 'Earliest first' },
  { key: 'amount',    label: 'Amount',           asc: false, descText: 'Highest first', ascText: 'Lowest first' },
  { key: 'due',       label: 'Balance due',      asc: false, descText: 'Highest first', ascText: 'Lowest first' },
  { key: 'days',      label: 'Rental length',    asc: false, descText: 'Longest first', ascText: 'Shortest first' },
  { key: 'customer',  label: 'Customer name',    asc: true,  descText: 'Z–A',           ascText: 'A–Z' },
  { key: 'vehicle',   label: 'Vehicle',          asc: true,  descText: 'Z–A',           ascText: 'A–Z' },
];

/** when the rental really started: the pickup form's time, else the booked pickup date */
const startedOn = (b: Booking) => (b.checklists?.pickup?.at ?? `${b.startDate}T${b.startTime ?? '00:00'}`);

export interface SortHelpers {
  vehicle: (b: Booking) => string;
  amount: (b: Booking) => number | undefined;
  due: (b: Booking) => number | undefined;
  customer: (b: Booking) => string;
}

export function sortBookings(list: Booking[], key: SortKey, asc: boolean, h: SortHelpers): Booking[] {
  const val = (b: Booking): string | number | undefined => {
    switch (key) {
      case 'booked': return b.createdAt;
      case 'started': return b.status === 'Cancelled' ? undefined : startedOn(b);
      case 'return': return `${b.endDate}T${b.endTime ?? '00:00'}`;
      case 'completed': return b.status === 'Completed' ? (b.checklists?.return?.at ?? completedOn(b)) : undefined;
      case 'amount': return h.amount(b);
      case 'due': return h.due(b);
      case 'days': return b.totalDays;
      case 'customer': return h.customer(b).toLowerCase() || undefined;
      case 'vehicle': return h.vehicle(b).toLowerCase() || undefined;
    }
  };
  const rows = list.map((b) => ({ b, v: val(b) }));
  rows.sort((x, y) => {
    if (x.v == null || x.v === '') return y.v == null || y.v === '' ? 0 : 1;
    if (y.v == null || y.v === '') return -1;
    const c = typeof x.v === 'number' && typeof y.v === 'number' ? x.v - y.v : String(x.v).localeCompare(String(y.v));
    // ties: the newest booked first
    return (asc ? c : -c) || y.b.createdAt.localeCompare(x.b.createdAt);
  });
  return rows.map((r) => r.b);
}
