import { describe, expect, it } from 'vitest'
import { COMPLETED_TEXT_NOTE, shouldTextCompleted } from '../../src/store/useStore'
import { smsTemplates, smsUnits } from '../../src/lib/smsTemplates'
import type { Booking } from '../../src/types'

const today = new Date('2026-12-02T10:00:00')
const b = (over: Partial<Booking> = {}) => ({ id: 'b1', status: 'Completed', startDate: '2026-11-28', endDate: '2026-12-01', activity: [], ...over } as unknown as Booking)

describe('"Rental completed" text', () => {
  it('goes to a rental completed now', () => {
    expect(shouldTextCompleted(b(), today)).toBe(true)
  })
  it('not to old trips being tidied up, recovered cars, or twice', () => {
    expect(shouldTextCompleted(b({ endDate: '2026-10-05' }), today)).toBe(false)
    expect(shouldTextCompleted(b({ endDate: '2026-10-05', returnAt: '2026-12-02T09:00:00Z' }), today)).toBe(true)   // returned late — just now
    expect(shouldTextCompleted(b({ checklists: { return: { recovery: { reason: 'Non-payment' } } } } as never), today)).toBe(false)
    expect(shouldTextCompleted(b({ activity: [{ at: '', by: 'System', type: 'Message', text: COMPLETED_TEXT_NOTE }] }), today)).toBe(false)
    expect(shouldTextCompleted(b({ status: 'Ongoing' }), today)).toBe(false)
  })
  it('thanks the customer, shows a balance only when one is due, and links to the feedback page', () => {
    const paid = smsTemplates.rentalCompleted('Kumari', 'Toyota Raize (CBW-0242)', 0)
    expect(paid).toBe('Dear Kumari,\nYour rental is complete. Thank you for choosing us.\n\nVehicle: Toyota Raize (CBW-0242)\n\nTell us how it went: ceylonrentacars.lk/feedback\n\nCeylon Rent a Cars - CRAC')
    expect(smsTemplates.rentalCompleted('Kumari', 'Raize', 6500)).toContain('Vehicle: Raize\nBalance due: Rs 6,500\n')
    expect(smsUnits(paid).unicode).toBe(false)
  })
})
