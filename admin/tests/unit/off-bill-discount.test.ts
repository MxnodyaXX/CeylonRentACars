import { describe, expect, it } from 'vitest'
import { companyShareOf, shareBaseOf, shareBaseParts } from '../../src/lib/companyShare'
import { bookingBill } from '../../src/lib/credit'
import type { Booking, ExtraCharge } from '../../src/types'

const ch = (amount: number, note: string, kind: ExtraCharge['kind'] = 'Other'): ExtraCharge =>
  ({ id: note, kind, amount, date: '2026-11-10', note, status: 'Charged', by: 'Dinithi', at: '' })

// like the booking in question: rent Rs 98,000 + extra km Rs 70,500, Rs 4,500 taken off the bill as a discount,
// Rs 32,000 fixed commission — the customer paid Rs 164,000
const b = {
  totalAmount: 98000, discount: 0, companyShareType: 'fixed', companyShareValue: 32000, totalDays: 14,
  charges: [ch(70500, 'Extra km: 1,175 km × Rs 60'), ch(-4500, 'Off the bill: Discount given — Discount Was Given', 'Deduction')],
  extraCharges: 70500 - 4500,
} as unknown as Booking

describe('a discount taken off the bill in Edit booking', () => {
  it('comes off the income shared with the owner, like the Discount field', () => {
    expect(bookingBill(b)).toBe(164000)
    expect(shareBaseOf(b)).toBe(164000)
    expect(companyShareOf(b, shareBaseOf(b))).toBe(32000)
    expect(shareBaseOf(b) - companyShareOf(b, shareBaseOf(b))).toBe(132000)   // owner
    expect(shareBaseParts(b)).toEqual({ rent: 98000, charges: 70500, discount: 4500 })
  })
  it('but tyres or parts the customer paid for stay out — they come off the owner payout on their own', () => {
    const tyres = { ...b, charges: [ch(70500, 'Extra km'), ch(-12000, 'Tyres paid by the customer — 2 rear tyres', 'Deduction')], extraCharges: 58500 } as unknown as Booking
    expect(shareBaseOf(tyres)).toBe(168500)
  })
})
