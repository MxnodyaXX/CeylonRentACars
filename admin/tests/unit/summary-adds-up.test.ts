import { describe, expect, it } from 'vitest'
import { chargeRows, invoiceCaseOf, summaryRows, summaryTableHtml } from '../../src/lib/agreementTemplate'
import type { Booking, TplElement } from '../../src/types'

// INV-2026-5HNL: rent 98,000 + extra km 70,500 − discount 4,500 = 164,000; a 30,000 advance and a 50,000 cash deposit.
// The car came back on 7 Nov; the invoice was sent and the customer then paid 84,000, the deposit covering the rest.
const base = {
  id: 'b1', createdAt: '2026-10-26T08:00:00Z', vehicleId: 'v1', customerName: 'D', customerPhone: '0761111111',
  startDate: '2026-10-26', endDate: '2026-11-07', totalDays: 14, totalAmount: 98000, discount: 0, status: 'Completed',
  charges: [
    { id: 'k', kind: 'Other', amount: 70500, date: '2026-11-07', note: 'Extra km: 1,175 km × Rs 60', status: 'Charged', by: 'D', at: '' },
    { id: 'd', kind: 'Deduction', amount: -4500, date: '2026-11-07', note: 'Off the bill: Discount given', status: 'Charged', by: 'D', at: '' },
  ],
  extraCharges: 66000, depositType: 'cash', depositAmount: 50000, depositDeduction: 0, depositReturned: 0,
  checklists: { return: { at: '2026-11-07T10:00:00Z', by: 'Thisaga', fuel: 'Full', items: {} } },
} as unknown as Booking
const after = { ...base, paidAmount: 134000, advanceAmount: 30000, payments: [
  { id: 'a', at: '2026-10-26T08:00:00Z', kind: 'Advance', amount: 30000, method: 'Cash', by: 'D' },
  { id: 'dr', at: '2026-10-26T08:00:00Z', kind: 'Deposit received', amount: 50000, method: 'Cash', by: 'D' },
  { id: 'p', at: '2026-11-10T08:00:00Z', kind: 'Payment', amount: 84000, method: 'Cash', by: 'D' },
  { id: 'dp', at: '2026-11-10T08:00:00Z', kind: 'Payment', amount: 50000, method: 'Security deposit', by: 'D' },
] } as unknown as Booking
const rowsOf = (b: Booking) => Object.fromEntries(summaryRows(b).map((x) => [x.key, x.amount]))

describe('the invoice is the bill the customer pays from', () => {
  it('asks for what is still to pay: 164,000 − advance 30,000 = 134,000; less the 50,000 deposit = 84,000', () => {
    expect(rowsOf(after)).toEqual({ total: 164000, advance: -30000, payable: 134000, deposit: 50000, final: 84000 })
  })
  it('the same once the customer has paid — reprinting it shows the bill as sent, not 0', () => {
    const before = { ...base, paidAmount: 0, advanceAmount: 30000, payments: (after.payments ?? []).slice(0, 2) } as unknown as Booking
    expect(rowsOf(before)).toEqual(rowsOf(after))
    expect(invoiceCaseOf(after)).toBe('customerOwes')
  })
  it("the charges table doesn't list the final payment or the deposit used for it", () => {
    const descs = chargeRows(after).map((r) => r.desc)
    expect(descs).not.toContain('Payments Received')
    expect(descs).not.toContain('Paid From the Security Deposit')
    expect(descs).toContain('Advance Payment (Already Received)')
  })
  it('a payment made during the rental is taken off (and always prints, even if the design hides that line)', () => {
    const mid = { ...after, payments: [...(after.payments ?? []), { id: 'm', at: '2026-11-01T08:00:00Z', kind: 'Payment', amount: 20000, method: 'Bank transfer', by: 'D' }] } as unknown as Booking
    expect(rowsOf(mid)).toMatchObject({ advance: -30000, paid: -20000, payable: 114000, final: 64000 })
    const el = { id: 's', kind: 'summaryTable', page: 0, x: 0, y: 0, w: 100, h: 60, text: 'LKR ', hideRows: ['paid'] } as unknown as TplElement
    expect(summaryTableHtml(el, JSON.stringify({ rows: summaryRows(mid) }))).toContain('(LKR 20,000.00)')
  })
  it('paid in full before the return with the deposit held → the deposit goes back: "we owe the customer"', () => {
    const full = { ...base, totalAmount: 93500, extraCharges: 70500 - 4500, payments: [
      { id: 'a', at: '2026-10-26T08:00:00Z', kind: 'Advance', amount: 30000, method: 'Cash', by: 'D' },
      { id: 'dr', at: '2026-10-26T08:00:00Z', kind: 'Deposit received', amount: 50000, method: 'Cash', by: 'D' },
      { id: 'm', at: '2026-11-01T08:00:00Z', kind: 'Payment', amount: 130000, method: 'Bank transfer', by: 'D' },
    ], paidAmount: 130000, advanceAmount: 30000 } as unknown as Booking
    expect(rowsOf(full)).toMatchObject({ total: 159500, overpaid: 500, deposit: 50000, refund: 50500 })
    expect(invoiceCaseOf(full)).toBe('overpaidBack')
  })
})
