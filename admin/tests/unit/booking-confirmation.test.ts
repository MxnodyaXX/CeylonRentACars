import { describe, expect, it } from 'vitest'
import { invoiceCaseOf, templateIdFor } from '../../src/lib/agreementTemplate'
import { starterDesign } from '../../src/lib/starterDesigns'
import type { AgreementTemplate } from '../../src/lib/agreementTemplate'
import type { Booking } from '../../src/types'

const bk = (over: Partial<Booking>) => ({
  id: 'b1', createdAt: '2026-12-01T08:00:00Z', vehicleId: 'v1', customerName: 'K', customerPhone: '0711111111',
  startDate: '2026-12-10', endDate: '2026-12-14', totalDays: 4, totalAmount: 90000, extraCharges: 0, discount: 0,
  paidAmount: 0, advanceAmount: 10000, status: 'Confirmed', payments: [], ...over,
} as unknown as Booking)

describe('booking confirmation', () => {
  it('a booking not started yet prints the booking confirmation', () => {
    expect(invoiceCaseOf(bk({}))).toBe('confirmation')
    expect(invoiceCaseOf(bk({ status: 'Completed' as Booking['status'] }))).not.toBe('confirmation')
  })
  it('is found by its name; without one it falls back to the "customer owes" invoice, not a deposit one', () => {
    const lib = [{ id: 'c', name: 'CustomerDueInvoice' }, { id: 'k', name: 'BookingConfirmation' }]
    expect(templateIdFor({}, 'confirmation', lib)).toEqual({ id: 'k', byName: true })
    expect(templateIdFor({ companyOwes: 'c' }, 'confirmation', [{ id: 'c', name: 'X' }])).toEqual({})
  })
  it('the ready-made design keeps the header and footer of the invoice and its red', () => {
    const base: AgreementTemplate = { name: 'CustomerDueInvoice', terms: '', pages: [{ src: '', w: 210, h: 297 }], elements: [
      { id: 'hd', page: 0, kind: 'image', zone: 'header', src: '/h.png', x: 0, y: 0, w: 210, h: 38 },
      { id: 'ft', page: 0, kind: 'image', zone: 'footer', src: '/f.png', x: 0, y: 272, w: 210, h: 25 },
      { id: 'rt', page: 0, kind: 'rentalTable', x: 15, y: 80, w: 180, h: 16, headFill: '#aa0000' },
    ] } as unknown as AgreementTemplate
    const d = starterDesign('confirmation', base)
    expect(d.elements.filter((e) => e.zone).map((e) => e.id)).toEqual(['hd', 'ft'])
    const texts = d.elements.map((e) => e.text ?? '').join(' ')
    expect(texts).toContain('BOOKING CONFIRMATION')
    expect(texts).toContain('{{confirmBalance}}')
    expect(d.elements.find((e) => e.kind === 'rentalTable')?.headFill).toBe('#aa0000')
    // the content sits between the header and the footer
    const body = d.elements.filter((e) => !e.zone)
    expect(Math.min(...body.map((e) => e.y))).toBeGreaterThanOrEqual(38)
    expect(Math.max(...body.map((e) => e.y + e.h))).toBeLessThanOrEqual(272)
  })
})
