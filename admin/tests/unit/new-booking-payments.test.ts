import { describe, expect, it } from 'vitest';
import { newBookingPayments } from '../../src/components/ui/NewBookingPayments';
import { openingPayments } from '../../src/lib/bookingRecord';
import { blankRow } from '../../src/lib/paymentDraft';

const today = new Date().toLocaleDateString('en-CA');
const row = (kind: 'Advance' | 'Payment' | 'Deposit received', amount: number, extra = {}) => ({ ...blankRow(today), kind, amount, ...extra });

describe('new booking — money taken', () => {
  it('each line becomes a payment-log entry, and the totals come from them', () => {
    const r = newBookingPayments([
      row('Advance', 10000, { method: 'Bank transfer', receiptNo: 'Slip 22', date: '2026-12-01' }),
      row('Payment', 40000, { method: 'Cash' }),
      row('Deposit received', 25000),
    ], 'Thisaga');
    expect(r.error).toBeUndefined();
    expect(r.payments.map((p) => [p.kind, p.amount, p.method])).toEqual([
      ['Advance', 10000, 'Bank transfer'], ['Payment', 40000, 'Cash'], ['Deposit received', 25000, 'Cash'],
    ]);
    expect(r.payments[0]).toMatchObject({ receiptNo: 'Slip 22', by: 'Thisaga', at: new Date('2026-12-01T12:00:00').toISOString() });
    expect(r).toMatchObject({ advanceAmount: 10000, paidAmount: 40000, depositIn: 25000, paymentMethod: 'Cash' });
  });

  it('the booking then adds no second copy of the same money', () => {
    const r = newBookingPayments([row('Advance', 10000), row('Deposit received', 25000)], 'X');
    const extra = openingPayments({ payments: r.payments, paidAmount: r.paidAmount, advanceAmount: r.advanceAmount, depositType: 'cash', depositAmount: r.depositIn }, 'X', new Date().toISOString());
    expect(extra).toEqual([]);
  });

  it('nothing taken → nothing recorded; a line without an amount or date, or a future date, is refused', () => {
    expect(newBookingPayments([], 'X')).toMatchObject({ payments: [], paidAmount: 0, advanceAmount: 0, depositIn: 0 });
    expect(newBookingPayments([row('Advance', 0)], 'X').payments).toEqual([]);   // an untouched line is ignored
    expect(newBookingPayments([row('Advance', 0, { receiptNo: 'R1' })], 'X').error).toMatch(/amount/);
    expect(newBookingPayments([row('Advance', 500, { date: '' })], 'X').error).toMatch(/date/);
    expect(newBookingPayments([row('Advance', 500, { date: '2999-01-01' })], 'X').error).toMatch(/future/);
  });
});
