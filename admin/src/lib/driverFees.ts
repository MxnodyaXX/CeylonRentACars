import type { Booking, ExtraCharge } from '../types';

/*
 * Driver fees: a company driver (e.g. Thisga) takes the car to the customer (airport, hotel…) at the start of a rental,
 * or brings it back at the end. The customer is charged for it on the bill (a 'Driver' charge), and the driver is paid
 * for it. The fee is passed on to the driver, so it is NOT part of the income shared with the car's owner.
 */

export const isDriverCharge = (c: Pick<ExtraCharge, 'kind'>) => c.kind === 'Driver';

/** what the driver gets for a charge (the charge itself when no separate amount was set) */
export const driverPayOf = (c: ExtraCharge) => Math.max(0, Math.round(c.driverPay ?? c.amount));

export const TRIP_LABEL: Record<NonNullable<ExtraCharge['driverTrip']>, string> = {
  delivery: 'Took the car to the customer',
  collection: 'Brought the car back from the customer',
};

/** the driver's pay on one booking (charged driver fees only — a waived fee is not paid) */
export const bookingDriverPay = (b: Pick<Booking, 'charges'>) =>
  (b.charges ?? []).filter((c) => c.status === 'Charged' && isDriverCharge(c)).reduce((s, c) => s + driverPayOf(c), 0);

export interface DriverJob { b: Booking; c: ExtraCharge; pay: number; paid: boolean }

/** every driving job (newest first), for one driver or all */
export function driverJobs(bookings: Booking[], driverId?: string): DriverJob[] {
  const out: DriverJob[] = [];
  bookings.forEach((b) => {
    if (b.status === 'Cancelled') return;
    (b.charges ?? []).forEach((c) => {
      if (c.status !== 'Charged' || !isDriverCharge(c) || !c.driverId) return;
      if (driverId && c.driverId !== driverId) return;
      out.push({ b, c, pay: driverPayOf(c), paid: !!c.driverPaidOn });
    });
  });
  return out.sort((x, y) => (y.c.date || '').localeCompare(x.c.date || ''));
}

/** what a driver is owed (not paid yet) and has been paid */
export function driverTotals(bookings: Booking[], driverId: string) {
  const jobs = driverJobs(bookings, driverId);
  return {
    jobs,
    owed: jobs.filter((j) => !j.paid).reduce((s, j) => s + j.pay, 0),
    paid: jobs.filter((j) => j.paid).reduce((s, j) => s + j.pay, 0),
  };
}
