import type { Booking, Driver, Owner, Vehicle } from '../types';
import { normalizeLkPhone } from './sms';
import { bookingNo } from './bookingRecord';

/*
 * "Send a message": a text written by hand, to a booking's customer / car owner / driver or to any number.
 * Sent with category 'customMessage' — the send-sms function lets a team member send it only with the
 * "Write your own SMS" ability (Permissions → Team), and the SMS log keeps it word for word.
 */

export const CUSTOM_SMS_CATEGORY = 'customMessage';

export type CustomRole = 'customer' | 'owner' | 'driver';
export interface Recipient { role: CustomRole; label: string; name: string; phone: string }

/** Who can get a text for this booking (only those with a valid mobile number) */
export function bookingRecipients(b: Booking, vehicles: Vehicle[], owners: Owner[], drivers: Driver[]): Recipient[] {
  const v = vehicles.find((x) => x.id === b.vehicleId);
  const o = v && owners.find((x) => x.id === v.ownerId);
  const d = b.driverId ? drivers.find((x) => x.id === b.driverId) : undefined;
  const all: Recipient[] = [
    { role: 'customer', label: 'Customer', name: b.customerName, phone: b.customerPhone },
    ...(o ? [{ role: 'owner' as const, label: 'Car owner', name: o.name, phone: o.phone }] : []),
    ...(d ? [{ role: 'driver' as const, label: 'Driver', name: d.name, phone: d.phone }] : []),
  ];
  return all.filter((r) => normalizeLkPhone(r.phone));
}

/** Bookings matching a search (ref, customer name, phone, car number), newest pickup first */
export function findBookings(bookings: Booking[], vehicles: Vehicle[], q: string, max = 8): Booking[] {
  const t = q.trim().toLowerCase();
  if (!t) return [];
  const digits = t.replace(/\D/g, '');
  const plate = (b: Booking) => (vehicles.find((v) => v.id === b.vehicleId)?.vehicleNumber ?? '').toLowerCase().replace(/[\s-]/g, '');
  return bookings
    .filter((b) => {
      if (bookingNo(b).toLowerCase().includes(t) || b.customerName.toLowerCase().includes(t)) return true;
      if (plate(b).includes(t.replace(/[\s-]/g, ''))) return true;
      if (digits.length >= 4) {
        const p = (b.customerPhone ?? '').replace(/\D/g, '');
        const local = digits.startsWith('0') ? digits.slice(1) : digits;
        return p.includes(local);
      }
      return false;
    })
    .sort((a, b) => (b.startDate ?? '').localeCompare(a.startDate ?? ''))
    .slice(0, max);
}

/** The first name to greet with ("D ANURA WETTASINGHE" → "Anura") */
export { firstNameOf as greetName } from './contactsExport';

/** The history line on the booking (the text cut to a readable length) */
export const historyLine = (r: Pick<Recipient, 'label' | 'name'>, text: string) =>
  `Own SMS sent to the ${r.label.toLowerCase()} (${r.name}): "${text.length > 120 ? text.slice(0, 117) + '...' : text}"`;
