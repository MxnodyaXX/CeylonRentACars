import { describe, expect, it } from 'vitest'
import { COMPLETED_TEXT_NOTE, shouldTextCompleted } from '../../src/store/useStore'
import { smsTemplates, smsUnits } from '../../src/lib/smsTemplates'
import { billsToComplete, isBillPending } from '../../src/lib/billing'
import type { Booking } from '../../src/types'

const today = new Date('2026-12-02T10:00:00')
const b = (over: Partial<Booking> = {}) => ({ id: 'b1', status: 'Completed', startDate: '2026-11-28', endDate: '2026-12-01', activity: [], ...over } as unknown as Booking)
const ret = (extra: Record<string, unknown> = {}) => ({ checklists: { return: { at: '2026-12-02T09:00:00Z', by: 'Thisaga', fuel: 'Full', items: {}, ...extra } } } as Partial<Booking>)

describe('the final bill text', () => {
  it('goes to a rental completed now', () => {
    expect(shouldTextCompleted(b(), today)).toBe(true)
  })
  it('not to old trips being tidied up, recovered cars, or twice', () => {
    expect(shouldTextCompleted(b({ endDate: '2026-10-05' }), today)).toBe(false)
    expect(shouldTextCompleted(b({ endDate: '2026-10-05', returnAt: '2026-12-02T09:00:00Z' }), today)).toBe(true)   // returned late — just now
    expect(shouldTextCompleted(b({ checklists: { return: { recovery: { reason: 'Non-payment' } } } } as never), today)).toBe(false)
    expect(shouldTextCompleted(b({ activity: [{ at: '', by: 'System', type: 'Message', text: `${COMPLETED_TEXT_NOTE}: final bill Rs 1` }] }), today)).toBe(false)
    expect(shouldTextCompleted(b({ status: 'Ongoing' }), today)).toBe(false)
  })
  it('a car received through the return form (or a bill completed) always gets it, even when the return date is old', () => {
    const old = b({ endDate: '2026-11-20', returnAt: '2026-11-20T11:00:00Z' })
    expect(shouldTextCompleted(old, today)).toBe(false)          // set to Completed by hand (tidying up)
    expect(shouldTextCompleted(old, today, false)).toBe(true)    // the return form / Finance completing the bill
  })
  it('waits while Finance still has to complete the bill, then goes', () => {
    expect(shouldTextCompleted(b(ret({ billPending: true })), today)).toBe(false)
    expect(shouldTextCompleted(b(ret({ billPending: false, billedAt: '2026-12-02T09:20:00Z', billedBy: 'Dinithi' })), today)).toBe(true)
  })
  it('shows the bill, what was paid, a balance only when one is due, and the invoice link', () => {
    const paid = smsTemplates.rentalCompleted('Kumari', 'Toyota Raize (CBW-0242)', 45000, 45000, 0)
    expect(paid).toBe('Dear Kumari,\nHere is your final bill. Thank you for choosing us.\n\nVehicle: Toyota Raize (CBW-0242)\nFinal bill: Rs 45,000\nPaid: Rs 45,000\n\nTell us how it went: ceylonrentacars.lk/feedback\n\nCeylon Rent a Cars - CRAC')
    const owed = smsTemplates.rentalCompleted('Kumari', 'Raize', 51500, 45000, 6500, 'https://x.test/inv.pdf')
    expect(owed).toContain('Paid: Rs 45,000\nBalance due: Rs 6,500\n\nInvoice: https://x.test/inv.pdf\n\nCeylon')
    expect(owed).not.toContain('Tell us how it went')   // one link keeps it short
    expect(smsUnits(paid).unicode).toBe(false)
  })
})

describe('returns the team records — Finance completes the bill', () => {
  it('tells the customer the car is back and the final bill follows', () => {
    const t = smsTemplates.returnReceived('Kumari', 'Toyota Raize (CBW-0242)', '2 Dec, 4:30 pm')
    expect(t).toContain('We have received your vehicle back. Your rental is now complete.')
    expect(t).toContain('Your final bill will be sent to you within a few minutes.')
    expect(smsUnits(t).unicode).toBe(false)
  })
  it('is pending until Finance completes it, oldest first in the list', () => {
    expect(isBillPending(b(ret({ billPending: true })))).toBe(true)
    expect(isBillPending(b(ret({ billPending: false, billedAt: 'x' })))).toBe(false)
    expect(isBillPending(b())).toBe(false)
    const older = b({ id: 'old', ...ret({ billPending: true, at: '2026-12-01T09:00:00Z' }) })
    const newer = b({ id: 'new', ...ret({ billPending: true, at: '2026-12-02T09:00:00Z' }) })
    expect(billsToComplete([newer, b(), older]).map((x) => x.id)).toEqual(['old', 'new'])
  })
})
