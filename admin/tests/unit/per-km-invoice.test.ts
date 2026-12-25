import { describe, it, expect } from 'vitest'
import { agreementValues, chargeRows, invoiceTableHtml, rentalRows, summaryRows, type TplElement } from '../../src/lib/agreementTemplate'
import type { Booking, Vehicle } from '../../src/types'

// an electric car charged per km: no daily rent, no free km, Rs 150 a km
const ev = { id: 'ev', brand: 'BYD', model: 'Atto 1', vehicleNumber: 'CBW-9792', dailyRent: 0, includedKmPerDay: 0, extraKmRate: 150 } as unknown as Vehicle
const base = {
  id: 'ev-booking-1', createdAt: '2026-12-25T08:00:00Z', vehicleId: 'ev', customerName: 'Bhawantha', customerPhone: '0772277675',
  startDate: '2026-12-25', endDate: '2026-12-27', totalDays: 2, totalAmount: 0, paidAmount: 0, extraCharges: 0, discount: 0, status: 'Confirmed',
  payments: [{ id: 'p1', at: '2026-12-25T08:00:00Z', kind: 'Advance', amount: 10000, method: 'Cash', by: 'A' }], advanceAmount: 10000,
} as unknown as Booking
const returned = { ...base, status: 'Completed', extraCharges: 48000,
  charges: [{ id: 'k', kind: 'Other', amount: 48000, date: '2026-12-27', note: 'Extra km: 320 km × Rs 150 (charged per km driven — no daily rent)', status: 'Charged', by: 'A', at: '2026-12-27T19:00:00Z' }],
} as unknown as Booking
const table = (): TplElement => ({ id: 't', page: 0, kind: 'rentalTable', x: 0, y: 0, w: 180, h: 30 })

describe('invoice of a car charged per km', () => {
  it('before the return: rate per km, km at the return, Rs 0', () => {
    expect(rentalRows(base, ev)).toEqual([{ desc: 'Car Rental Charges (per km driven)', qty: 'At the return', rate: 150, unit: 'km', amount: 0 }])
    const html = invoiceTableHtml(table(), agreementValues(base, ev, { staff: 'A' }).rentalTable)
    for (const s of ['Rate (Per Km)', '150.00 / km', 'At the return']) expect(html).toContain(s)
    expect(html).not.toContain('Per Day')
    expect(agreementValues(base, ev, { staff: 'A' }).rate).toBe('Rs 150 per km driven')
  })
  it('after the return: the km driven are the rent, not an extra charge; the totals stay the same', () => {
    expect(rentalRows(returned, ev)).toEqual([{ desc: 'Car Rental Charges (per km driven)', qty: '320 km', rate: 150, unit: 'km', amount: 48000 }])
    expect(chargeRows(returned, ev).some((r) => /km/i.test(r.desc))).toBe(false)
    const v = agreementValues(returned, ev, { staff: 'A' })
    expect(v.rentalAmount).toBe('48,000.00')
    expect(JSON.parse(v.rentalTable).charges).toEqual([])
    expect(summaryRows(returned, ev)[0]).toEqual({ key: 'total', amount: 48000 })
  })
})
