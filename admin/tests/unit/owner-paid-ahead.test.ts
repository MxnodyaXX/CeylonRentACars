import { beforeEach, describe, expect, it } from 'vitest';
import { paidAheadLines, paidAheadWaiting, totalsOf, useSettlements } from '../../src/lib/settlements';
import { useStore } from '../../src/store/useStore';
import type { OwnerPayment, SettlementLine } from '../../src/types';

const rental = (bookingId: string, amount: number): SettlementLine => ({ kind: 'rental', id: `c-${bookingId}`, bookingId, label: bookingId, date: '2026-12-05', amount });
const pay = (id: string, amount: number, extra: Partial<OwnerPayment> = {}): OwnerPayment =>
  ({ id, ownerId: 'o1', amount, paidOn: '2026-12-10', method: 'Bank transfer', ref: 'R', ...extra });

describe('owner paid before the monthly payout', () => {
  beforeEach(() => {
    useSettlements.setState({ list: [], paidAhead: [] });
    useStore.setState({ commissions: [], bookings: [] });
  });

  it('part of the payout paid early comes off the statement — the payout pays the rest', () => {
    useSettlements.setState({ paidAhead: [pay('p1', 50000)] });
    const due = [rental('b1', 60000), rental('b2', 40000)];
    const adv = paidAheadLines('o1', '2026-12', due);
    expect(adv).toMatchObject([{ kind: 'advance', id: 'p1', amount: -50000 }]);
    const t = totalsOf([...due, ...adv]);
    expect(t).toMatchObject({ rentals: 100000, paidAhead: 50000, net: 50000 });
  });

  it('a rental paid on its own comes off with that rental: nothing left to pay for it', () => {
    useSettlements.setState({ paidAhead: [pay('p1', 9500, { bookingId: 'b1' })] });
    const due = [rental('b1', 9500)];
    const t = totalsOf([...due, ...paidAheadLines('o1', '2026-12', due)]);
    expect(t.net).toBe(0);
  });

  it('paid for a rental not completed yet: waits for it', () => {
    useStore.setState({ commissions: [{ id: 'c-b9', bookingId: 'b9', vehicleId: 'v', ownerId: 'o1', referral: 'Direct', totalIncome: 20000, commissionRate: 0, commissionAmount: 0, ownerPayout: 15000, status: 'Pending', createdAt: '' }] });
    useSettlements.setState({ paidAhead: [pay('p1', 15000, { bookingId: 'b9' })] });
    const due = [rental('b1', 30000)];
    expect(paidAheadLines('o1', '2026-12', due)).toEqual([]);
    expect(paidAheadWaiting('o1', due).map((p) => p.id)).toEqual(['p1']);
  });

  it('more than is due this month, paid later than the month, or on another statement: not taken off here', () => {
    useSettlements.setState({ paidAhead: [pay('big', 80000), pay('jan', 1000, { paidOn: '2027-01-03' }), pay('other', 500)],
      list: [{ id: 's0', ownerId: 'o1', period: '2026-11', status: 'pending_approval', lines: [{ kind: 'advance', id: 'other', label: '', date: '2026-11-30', amount: -500 }], rentals: 0, deductions: 0, expenses: 0, referralFees: 0, net: 0 }] });
    expect(paidAheadLines('o1', '2026-12', [rental('b1', 30000)])).toEqual([]);
  });
});
