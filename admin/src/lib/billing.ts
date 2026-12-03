import type { Booking } from '../types';

/*
 * Returns recorded by someone who doesn't handle money (Fleet — e.g. Thisaga): the car is back and the rental is
 * complete, but the final bill (extra km, charges, deposit, payment) is Finance's. The return checklist carries
 * billPending until Finance completes the bill (billedAt / billedBy). Nothing extra in the database: it lives in the
 * booking's return checklist.
 *
 *   Fleet saves the return  → booking Completed + bill pending · the customer gets "we've received the vehicle, your
 *                             final bill follows in a few minutes" · Finance gets an alert and a "Bills to complete" list
 *   Finance completes it    → charges, deposit, payment · the customer gets the final bill with the invoice link
 */
export const isBillPending = (b: Pick<Booking, 'status' | 'checklists'>) =>
  b.status === 'Completed' && !!b.checklists?.return?.billPending && !b.checklists?.return?.billedAt;

/** the bills Finance still has to complete, the oldest return first */
export const billsToComplete = (bookings: Booking[]) =>
  bookings.filter(isBillPending).sort((a, b) => (a.checklists?.return?.at ?? '').localeCompare(b.checklists?.return?.at ?? ''));

/** minutes since the car came back, as a short text */
export function waitingText(iso?: string, now = Date.now()) {
  if (!iso) return '';
  const m = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h ${m % 60} min` : `${Math.floor(h / 24)} day${h >= 48 ? 's' : ''}`;
}
