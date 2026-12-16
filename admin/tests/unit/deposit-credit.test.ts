import { describe, it, expect } from 'vitest';
import { bookingCredit, creditParts, depositOwed } from '../../src/lib/credit';
import type { Booking } from '../../src/types';

const bk = (over: Partial<Booking>): Booking => ({
  id: 'b1', customerName: 'C', customerPhone: '1', vehicleId: 'v1', pickupDate: '2026-12-15', returnDate: '2026-12-18',
  totalDays: 3, totalAmount: 45000, paidAmount: 45000, status: 'Ongoing', createdAt: '2026-12-01',
  depositType: 'cash', depositAmount: 15000, agreement: { depositRequired: 50000 } as Booking['agreement'],
  ...over,
} as Booking);

describe('security deposit kept as credit at the pickup', () => {
  it('counts the deposit not handed over as credit once the car is out', () => {
    const b = bk({ creditAmount: 35000 });
    expect(depositOwed(b)).toBe(35000);
    expect(creditParts(b)).toEqual({ rent: 0, deposit: 35000 });
    expect(bookingCredit(b)).toBe(35000);
  });
  it('goes down when the deposit comes in', () => {
    expect(bookingCredit(bk({ creditAmount: 35000, depositAmount: 40000 }))).toBe(10000);
    expect(bookingCredit(bk({ creditAmount: 35000, depositAmount: 50000 }))).toBe(0);
  });
  it('rent credit is counted first', () => {
    expect(creditParts(bk({ creditAmount: 45000, paidAmount: 35000 }))).toEqual({ rent: 10000, deposit: 35000 });
  });
  it('once the car is back, the deposit never handed over is not owed any more — only an unpaid bill is', () => {
    expect(bookingCredit(bk({ creditAmount: 35000, status: 'Completed' }))).toBe(0);
    expect(creditParts(bk({ creditAmount: 45000, paidAmount: 35000, status: 'Completed' }))).toEqual({ rent: 10000, deposit: 0 });
  });
  it('a confirmed booking (car not out) has no deposit credit', () => {
    expect(bookingCredit(bk({ creditAmount: 35000, status: 'Confirmed' }))).toBe(0);
  });
});
