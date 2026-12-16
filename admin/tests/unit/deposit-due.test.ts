import { describe, it, expect } from 'vitest';
import { depositDue } from '../../src/lib/bookingRecord';
import { summaryRows, agreementValues, depositBeforeBalance, type TplElement } from '../../src/lib/agreementTemplate';
import type { Booking } from '../../src/types';

const base = {
  id: 'b1', vehicleId: 'v1', customerName: 'Shaluka', customerPhone: '0761234567', startDate: '2026-12-13', endDate: '2026-12-17',
  totalDays: 5, totalAmount: 40000, paidAmount: 0, advanceAmount: 10000, status: 'Confirmed', createdAt: '2026-11-17T08:28:00Z',
  payments: [{ id: 'p1', at: '2026-12-12T10:00:00Z', kind: 'Advance', amount: 10000, method: 'Bank Transfer', by: 'M' }],
} as unknown as Booking;

describe('security deposit due at the handover', () => {
  it('is the agreed deposit less what was received', () => {
    expect(depositDue(base)).toBe(0);
    expect(depositDue({ ...base, depositType: 'cash', agreement: { depositRequired: 50000 } })).toBe(50000);
    expect(depositDue({ ...base, depositType: 'cash', depositAmount: 20000, agreement: { depositRequired: 50000 } })).toBe(30000);
    expect(depositDue({ ...base, depositType: 'cash', depositAmount: 50000, agreement: { depositRequired: 50000 } })).toBe(0);
    expect(depositDue({ ...base, depositType: 'vehicle', agreement: { depositRequired: 50000 } })).toBe(0);   // an item held, not cash
  });
  it('the invoice shows the deposit due and the total due at the handover (rental due + deposit due)', () => {
    const b = { ...base, depositType: 'cash', agreement: { depositRequired: 50000 } } as Booking;
    const rows = summaryRows(b);
    expect(rows.map((r) => r.key)).toEqual(['total', 'advance', 'payable', 'depositDue', 'handoverDue']);
    expect(rows.find((r) => r.key === 'payable')?.amount).toBe(30000);
    expect(rows.find((r) => r.key === 'depositDue')?.amount).toBe(50000);
    expect(rows.find((r) => r.key === 'handoverDue')?.amount).toBe(80000);
    const v = agreementValues(b, undefined, { staff: 'M' });
    expect(v.depositDue).toBe('50,000.00');
    expect(v.totalDueAtHandover).toBe('80,000.00');
    expect(v.depositStatus).toMatch(/50,000\.00 — due at pickup/);
  });
  it('once the car is out, the bill is settled with the deposit received — the part never handed over is not on it', async () => {
    const { chargeRows, invoiceCaseOf } = await import('../../src/lib/agreementTemplate');
    const { invoiceHtml } = await import('../../src/lib/printInvoice');
    // 40,000 rent + 13,500 charges; 10,000 advance + 50,000 at the handover = 35,000 of the bill and 15,000 deposit
    const b = { ...base, status: 'Ongoing', paidAmount: 35000, extraCharges: 13500, depositType: 'cash', depositAmount: 15000, agreement: { depositRequired: 50000 },
      charges: [3000, 5000, 5500].map((amount) => ({ id: 'c' + amount, kind: 'Other', amount, date: '2026-12-13', status: 'Charged', by: 'M', at: '', collect: 'final' })),
      payments: [...base.payments!, { id: 'p2', at: '2026-12-13T10:00:00Z', kind: 'Payment', amount: 35000, method: 'Cash', by: 'M' },
        { id: 'd', at: '2026-12-13T10:00:00Z', kind: 'Deposit received', amount: 15000, method: 'Cash', by: 'M' }] } as unknown as Booking;
    for (const x of [b, { ...b, status: 'Completed' } as Booking]) {
      expect(summaryRows(x)).toEqual([{ key: 'total', amount: 53500 }, { key: 'advance', amount: -10000 }, { key: 'paid', amount: -35000 },
        { key: 'payable', amount: 8500 }, { key: 'deposit', amount: 15000 }, { key: 'refund', amount: 6500 }]);
      expect(chargeRows(x).map((r) => r.desc).join()).not.toContain('Deposit Due');
      expect(invoiceHtml(x)).not.toContain('Security deposit due');
      expect(invoiceCaseOf(x)).toBe('depositBack');
    }
  });
  it('with no deposit due the summary ends as before', () => {
    expect(summaryRows(base).map((r) => r.key)).toEqual(['total', 'advance', 'payable', 'final']);
  });
});


describe('booking confirmation — deposit line above the balance due at pickup', () => {
  // the lines as the ready-made design used to lay them out: the balance (on a red band) above the deposit
  const row = (i: number, label: string, value: string, band: boolean, y0 = 150): TplElement[] => {
    const y = y0 + i * 8;
    return [
      ...(band ? [{ id: `band${i}`, page: 0, kind: 'box', x: 100, y, w: 90, h: 7 } as TplElement] : []),
      { id: `l${i}`, page: 0, kind: 'text', x: 103, y: y + 1, w: 54, h: 5, text: label },
      { id: `v${i}`, page: 0, kind: 'text', x: 149, y: y + 1, w: 38, h: 5, text: value },
    ];
  };
  const old = [...row(0, 'Total Rental Charges', 'LKR {{confirmTotal}}', true), ...row(1, 'Less: Advance Received', 'LKR ({{confirmReceived}})', false),
    ...row(2, 'Balance Due At Pickup', 'LKR {{confirmBalance}}', true), ...row(3, 'Security Deposit', '{{depositStatus}}', false)];
  const y = (els: TplElement[], id: string) => els.find((e) => e.id === id)!.y;

  it('swaps the two lines, band and all, and leaves the rest', () => {
    const out = depositBeforeBalance(old);
    expect(y(out, 'l3')).toBe(y(old, 'l2'));     // deposit label moved up
    expect(y(out, 'v3')).toBe(y(old, 'v2'));
    expect(y(out, 'l2')).toBe(y(old, 'l3'));     // balance label moved down
    expect(y(out, 'band2')).toBe(y(old, 'band2') + 8);   // its red band with it
    for (const id of ['band0', 'l0', 'v0', 'l1', 'v1']) expect(y(out, id)).toBe(y(old, id));
  });
  it('a design already in that order is left alone', () => {
    const once = depositBeforeBalance(old);
    expect(depositBeforeBalance(once)).toEqual(once);
  });
  it('the balance due at pickup includes the deposit not received yet', () => {
    const b = { ...base, depositType: 'cash', agreement: { depositRequired: 50000 } } as Booking;
    expect(agreementValues(b, undefined, { staff: 'M' }).confirmBalance).toBe('80,000.00');
    expect(agreementValues(base, undefined, { staff: 'M' }).confirmBalance).toBe('30,000.00');
  });
});

describe('charges: paid now / at the handover / on the final bill', () => {
  const ch = (amount: number, collect?: 'paid' | 'handover' | 'final') => ({ id: `c${amount}${collect}`, kind: 'Driver', amount, date: '2026-12-13', status: 'Charged', by: 'M', at: '', collect });
  it('a charge for the final bill is not collected at the handover; the rest is', async () => {
    const { dueAtPickup, finalBillCharges } = await import('../../src/lib/bookingRecord');
    const b = { ...base, depositType: 'cash', agreement: { depositRequired: 50000 }, extraCharges: 8000, charges: [ch(5000), ch(3000, 'final')] } as unknown as Booking;
    expect(finalBillCharges(b)).toBe(3000);
    // bill 48,000 − advance 10,000 = 38,000 due; 3,000 waits for the return → 35,000 + deposit 50,000
    expect(dueAtPickup(b)).toBe(85000);
    expect(agreementValues(b, undefined, { staff: 'M' }).confirmBalance).toBe('85,000.00');
  });
});

describe('the rent table lists the charges when the design has no charges table', () => {
  it('a delivery charge shows as its own line in the rent table', async () => {
    const { agreementHtml } = await import('../../src/lib/agreementTemplate');
    const b = { ...base, extraCharges: 5000, charges: [{ id: 'c1', kind: 'Driver', amount: 5000, date: '2026-12-13', status: 'Charged', by: 'M', at: '', note: 'Katunayake airport' }] } as unknown as Booking;
    const v = agreementValues(b, undefined, { staff: 'M' });
    const table = { id: 't', page: 0, kind: 'rentalTable', x: 10, y: 50, w: 190, h: 16 } as TplElement;
    const only = agreementHtml({ pages: [{ src: '', w: 210, h: 297 }], elements: [table] }, v, 'x');
    expect(only).toContain('40,000.00');
    expect(only).toContain('5,000.00');
    // a design with its own charges table: the charge is listed there, not twice
    const both = agreementHtml({ pages: [{ src: '', w: 210, h: 297 }], elements: [table, { ...table, id: 'c', kind: 'chargesTable', y: 80 }] }, v, 'x');
    expect(both.match(/5,000\.00/g)?.length).toBe(1);
  });
});
