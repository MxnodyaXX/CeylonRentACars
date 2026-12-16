import { describe, it, expect } from 'vitest'
import { carOffNote, liveBookingsOf } from '../../src/lib/carOff'
import type { Booking, Vehicle } from '../../src/types'

const car = (id: string, status: Vehicle['status']): Vehicle => ({
  id, vehicleNumber: id.toUpperCase(), brand: 'Toyota', model: 'Raize', year: 2025, ownerId: 'o', dailyRent: 9000, status, revenue: 0, rentCount: 0,
  insurance: { provider: '', policyNumber: '', expiryDate: '', premium: 0 }, createdAt: '',
} as Vehicle)
const booking = (o: Partial<Booking>): Booking => ({
  id: 'b', vehicleId: 'v1', customerId: 'c', customerName: 'C', customerPhone: '0', startDate: '2026-12-20', endDate: '2026-12-25', totalDays: 5,
  totalAmount: 45000, paidAmount: 0, status: 'Confirmed', createdAt: '', ...o,
} as Booking)

describe('carOffNote — bookings whose car was taken out of use', () => {
  it('a confirmed booking on a car marked Not available is flagged', () => {
    const n = carOffNote(booking({}), [car('v1', 'Not available')])
    expect(n?.text).toMatch(/not available — move this booking to another car/)
  })
  it('an on-rent booking asks to exchange the car', () => {
    expect(carOffNote(booking({ status: 'Ongoing' }), [car('v1', 'Not available')])?.text).toMatch(/exchange the car/)
  })
  it('no warning when the car is fine, the booking is closed, or a breakdown replacement is out', () => {
    expect(carOffNote(booking({}), [car('v1', 'Available')])).toBeNull()
    expect(carOffNote(booking({ status: 'Completed' }), [car('v1', 'Not available')])).toBeNull()
    expect(carOffNote(booking({ status: 'Ongoing' }), [car('v1', 'Maintenance')], true)).toBeNull()
  })
  it('lists the live bookings of a car', () => {
    const list = liveBookingsOf('v1', [booking({ id: 'a' }), booking({ id: 'x', status: 'Cancelled' }), booking({ id: 'y', vehicleId: 'v2' })])
    expect(list.map((b) => b.id)).toEqual(['a'])
  })
})
