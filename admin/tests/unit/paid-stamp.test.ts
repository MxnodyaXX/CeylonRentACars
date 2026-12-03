import { describe, expect, it } from 'vitest'
import { isPaidInFull, withPaidStamp } from '../../src/lib/printInvoice'
import type { Booking } from '../../src/types'

const bk = (over: Partial<Booking>) => ({
  id: 'b1', createdAt: '2026-12-01T08:00:00Z', vehicleId: 'v1', customerName: 'K', customerPhone: '0711111111',
  startDate: '2026-12-01', endDate: '2026-12-05', totalDays: 4, totalAmount: 90000, extraCharges: 0, discount: 0,
  paidAmount: 90000, advanceAmount: 0, status: 'Completed', payments: [], ...over,
} as unknown as Booking)

describe('"Paid in full — system reprint" stamp', () => {
  it('goes on a completed rental with nothing left to pay', () => {
    expect(isPaidInFull(bk({}))).toBe(true)
    expect(isPaidInFull(bk({ paidAmount: 95000 }))).toBe(true)          // paid a little more — still fully paid
  })
  it('not while something is owed, the rental is still on, or the bill is pending', () => {
    expect(isPaidInFull(bk({ paidAmount: 10000 }))).toBe(false)
    expect(isPaidInFull(bk({ status: 'Ongoing' }))).toBe(false)
    expect(isPaidInFull(bk({ checklists: { return: { at: '2026-12-05T10:00:00Z', by: 'T', fuel: 'Full', items: {}, billPending: true } } } as Partial<Booking>))).toBe(false)
  })
  it("sits on a design's first page, or over the built-in invoice", () => {
    const design = '<body><section class="page" style="width:210mm"><img class="bg"></section><section class="page"></section></body>'
    const stamped = withPaidStamp(design)
    expect(stamped.match(/paid-stamp/g)).toHaveLength(1)
    expect(stamped).toMatch(/<section class="page" style="width:210mm"><img class="paid-stamp" src="[^"]*\/img\/paidInFull\.png"/)
    expect(withPaidStamp('<html><body><h1>Invoice</h1></body></html>')).toMatch(/<body style="position:relative"><img class="paid-stamp"/)
  })
})
