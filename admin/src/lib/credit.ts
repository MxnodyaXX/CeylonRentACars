import { Booking, Customer } from '../types';

/** Booking payment method for a breakdown repair the customer paid at a shop and that was taken off their
 *  bill — it settles part of the bill, but no money reaches the company's accounts. */
export const SHOP_PAID_METHOD = 'Paid at a repair shop';

/** The customer's net bill for a booking: rental + extra charges − discount. */
export function bookingBill(b: Booking): number {
  return b.totalAmount + (b.extraCharges ?? 0) - (b.discount ?? 0);
}

/** Total the customer has put in: paid + advance. */
export function bookingPaid(b: Booking): number {
  return b.paidAmount + (b.advanceAmount ?? 0);
}

/** Money the customer paid over the bill that we still hold — to give back (not on a cancelled booking: its
 *  advance is settled by the cancellation). Refunds already given are taken off; the deposit is separate. */
export function bookingOverpaid(b: Booking): number {
  return b.status === 'Cancelled' ? 0 : Math.max(0, bookingPaid(b) - bookingBill(b));
}

/** Remaining balance on a booking (never negative). */
export function bookingDue(b: Booking): number {
  return Math.max(0, bookingBill(b) - bookingPaid(b));
}

/** Cash security deposit agreed but not received yet (agreement.depositRequired − received) */
export const depositOwed = (b: Pick<Booking, 'depositType' | 'depositAmount' | 'agreement'>) =>
  b.depositType && b.depositType !== 'cash' ? 0 : Math.max(0, (b.agreement?.depositRequired ?? 0) - (b.depositAmount ?? 0));

/** Outstanding credit on a booking: the part of the balance due the customer was allowed to pay
 *  later — and, while the car is out, the part of the security deposit not handed over at the pickup.
 *  It is never more than what is still owed (less any bad debt written off) — when the bill
 *  goes down (deductions, discount) or payments come in, the credit goes down with it.
 *  Cancelled bookings carry no credit. */
export function bookingCredit(b: Booking): number {
  const p = creditParts(b);
  return p.rent + p.deposit;
}

/** The open credit split: the rent part (counted first) and the security-deposit part */
export function creditParts(b: Booking): { rent: number; deposit: number } {
  if (b.status === 'Cancelled' || b.personal || b.creditSettled) return { rent: 0, deposit: 0 };
  const total = b.creditAmount ?? 0;
  const rent = Math.min(total, Math.max(0, bookingDue(b) - (b.badDebt ?? 0)));
  const depOwed = b.status === 'Ongoing' ? depositOwed(b) : 0;   // once the car is back there is no deposit to collect any more — only the bill
  return { rent, deposit: Math.min(total - rent, depOwed) };
}

export interface CustomerCredit {
  outstanding: number;                 // total unsettled credit
  count: number;                       // number of bookings with credit
  bookings: { booking: Booking; amount: number }[];
}

/** Aggregate a customer's outstanding credit across their bookings.
 *  Customers are matched by id when present, otherwise by phone. */
export function customerCredit(customer: Customer, bookings: Booking[]): CustomerCredit {
  const mine = bookings.filter(
    (b) => b.customerId === customer.id || b.customerPhone === customer.phone,
  );
  const withCredit = mine
    .map((b) => ({ booking: b, amount: bookingCredit(b) }))
    .filter((x) => x.amount > 0)
    .sort((a, b) => (a.booking.createdAt < b.booking.createdAt ? 1 : -1));
  return {
    outstanding: withCredit.reduce((s, x) => s + x.amount, 0),
    count: withCredit.length,
    bookings: withCredit,
  };
}

export interface CreditTotals {
  total: number;            // total credit to be received
  customers: number;        // distinct customers with outstanding credit
  bookings: number;         // bookings with outstanding credit
}

/** Company-wide credit totals for the dashboard. Keyed by customerId||phone. */
export function creditTotals(bookings: Booking[]): CreditTotals {
  const byCustomer = new Map<string, number>();
  let bookingCount = 0;
  bookings.forEach((b) => {
    const amt = bookingCredit(b);
    if (amt <= 0) return;
    bookingCount += 1;
    const key = b.customerId || b.customerPhone;
    byCustomer.set(key, (byCustomer.get(key) ?? 0) + amt);
  });
  let total = 0;
  byCustomer.forEach((v) => { total += v; });
  return { total, customers: byCustomer.size, bookings: bookingCount };
}

export interface CreditRecord { booking: Booking; amount: number; settled: boolean; }

/** Every booking that has a recorded credit amount (settled or not), newest first.
 *  An open credit shows what is still owed on it; one fully covered by payments counts as settled. */
export function creditRecords(bookings: Booking[]): CreditRecord[] {
  return bookings
    .filter((b) => (b.creditAmount ?? 0) > 0 && b.status !== 'Cancelled' && !b.personal)
    .map((b) => {
      const open = bookingCredit(b);
      return { booking: b, amount: b.creditSettled || open === 0 ? b.creditAmount ?? 0 : open, settled: !!b.creditSettled || open === 0 };
    })
    .sort((a, b) => (a.booking.createdAt < b.booking.createdAt ? 1 : -1));
}

/** Who is liable for a booking's credit, from the referral source. */
export function creditResponsibilityOf(
  referral: string | undefined,
  isOwnerReferral: boolean,
): 'self' | 'owner' | 'company' {
  if (referral === 'Company') return 'company';
  if (isOwnerReferral) return 'owner';   // referred by another owner
  return 'self';                          // direct / walk-in → vehicle owner's own risk
}
