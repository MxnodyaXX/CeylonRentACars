import { describe, expect, it } from 'vitest'
import { messageSteps, stepState, hasLink, type SmsRow } from '../../src/lib/messageChecklist'
import type { Booking } from '../../src/types'

const row = (category: string, created_at: string, message: string, status = 'sent', error: string | null = null): SmsRow =>
  ({ category, created_at, message, status, error, recipient_role: 'customer' })

// like CRC-2026-TDR7: confirmed at 10:43, paid Rs 130,000 at 10:56, started at 15:35 — no "rental started" text
const b = (over: Partial<Booking> = {}) => ({
  id: 'l30jtdr7', createdAt: '2026-12-03T05:13:00Z', vehicleId: 'v1', customerName: 'Watch Guard', customerPhone: '0740835902',
  startDate: '2026-12-03', endDate: '2027-01-03', totalDays: 31, totalAmount: 130000, paidAmount: 130000, advanceAmount: 0, status: 'Ongoing',
  checklists: { pickup: { at: '2026-12-03T10:05:00Z', by: 'Thisaga', fuel: '1/4', items: {} } },
  payments: [{ id: 'p1', at: '2026-12-03T05:26:00Z', kind: 'Payment', amount: 130000, method: 'Cash', by: 'Dinithi' }],
  activity: [], ...over,
} as unknown as Booking)

const log = [
  row('bookingConfirmation', '2026-12-03T05:14:00Z', 'Dear Watch Guard,\nYour booking is confirmed.\n\nView your booking confirmation receipt:\nhttps://x.supabase.co/r.pdf', 'delivered'),
  row('paymentReceived', '2026-12-03T05:26:30Z', 'Dear Watch Guard,\nWe have received your payment of Rs 130,000.\nYour rental is now fully paid.'),
]

describe('messages checklist', () => {
  it('shows what went, what did not, and what comes later', () => {
    const s = messageSteps(b(), undefined, log)
    const by = Object.fromEntries(s.map((x) => [x.id, x]))
    expect(stepState(by.confirmation)).toBe('delivered')
    expect(hasLink(by.confirmation.row)).toBe(true)
    expect(stepState(by['pay-p1'])).toBe('sent')
    expect(hasLink(by['pay-p1'].row)).toBe(false)          // the text went without the receipt link
    expect(stepState(by.started)).toBe('missing')           // → Send
    expect(stepState(by.final)).toBe('later')               // not returned yet
    expect(by.received).toBeUndefined()                     // only when the team records the return first
  })
  it('the history counts when the log can not be read; a failed text shows as failed', () => {
    const withMark = b({ activity: [{ at: '2026-12-03T10:06:00Z', by: 'System', type: 'Message', text: 'Customer texted that the rental has started (recorded by Thisaga)' }] } as Partial<Booking>)
    expect(stepState(messageSteps(withMark, undefined, []).find((x) => x.id === 'started')!)).toBe('sent')
    const failed = [row('vehicleHandedOver', '2026-12-03T10:06:00Z', 'Dear…', 'failed', 'invalid number')]
    expect(stepState(messageSteps(b(), undefined, failed).find((x) => x.id === 'started')!)).toBe('failed')
  })
  it('two payments of the same amount are matched one each, in order', () => {
    const two = b({ payments: [
      { id: 'a', at: '2026-12-03T05:00:00Z', kind: 'Advance', amount: 10000, method: 'Cash', by: 'D' },
      { id: 'c', at: '2026-12-04T05:00:00Z', kind: 'Payment', amount: 10000, method: 'Cash', by: 'D' },
    ], advanceAmount: 10000, paidAmount: 10000 } as Partial<Booking>)
    const s = messageSteps(two, undefined, [row('paymentReceived', '2026-12-03T05:01:00Z', 'Paid: Rs 10,000')])
    expect(stepState(s.find((x) => x.id === 'pay-a')!)).toBe('sent')
    expect(stepState(s.find((x) => x.id === 'pay-c')!)).toBe('missing')
  })
})
