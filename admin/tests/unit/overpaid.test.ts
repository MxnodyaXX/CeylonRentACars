import { describe, it, expect } from 'vitest'
import { bookingOverpaid } from '../../src/lib/credit'
import { missingInfo } from '../../src/lib/bookingRecord'
import type { Booking } from '../../src/types'

// like CRC-2026-IFN9: bill 49,700, 60,000 paid at the pickup
const b = { id: 'x', status: 'Completed', startDate: '2026-11-16', endDate: '2026-11-23', totalDays: 7, totalAmount: 49700, paidAmount: 60000, advanceAmount: 0,
  extraCharges: 0, discount: 0, customerName: 'P', customerPhone: '0700000000', checklists: { return: {} } } as unknown as Booking

describe('overpayment to refund', () => {
  it('paid − bill, until a refund is recorded', () => {
    expect(bookingOverpaid(b)).toBe(10300)
    expect(bookingOverpaid({ ...b, paidAmount: 49700 })).toBe(0)                       // refunded (a Refund takes it off what's paid)
    expect(bookingOverpaid({ ...b, paidAmount: 40000 })).toBe(0)                       // still owes
    expect(bookingOverpaid({ ...b, status: 'Cancelled' } as Booking)).toBe(0)          // a cancellation settles its own advance
  })
  it('flagged on the booking to settle', () => {
    expect(missingInfo(b).find((m) => m.label === 'Overpayment to refund')).toMatchObject({ tab: 'payments', critical: true })
    expect(missingInfo({ ...b, paidAmount: 49700 }).some((m) => m.label === 'Overpayment to refund')).toBe(false)
  })
})
