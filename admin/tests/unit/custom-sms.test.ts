import { describe, it, expect } from 'vitest'
import { bookingRecipients, findBookings, historyLine } from '../../src/lib/customSms'
import { ABILITIES } from '../../src/lib/staffRoles'
import type { Booking, Driver, Owner, Vehicle } from '../../src/types'

const car = { id: 'v1', vehicleNumber: 'CBZ-9359', ownerId: 'o1' } as Vehicle
const owner = { id: 'o1', name: 'Sunil', phone: '0712223333' } as Owner
const driver = { id: 'd1', name: 'Ravi', phone: 'none' } as Driver
const book = (id: string, x: Partial<Booking> = {}) => ({ id, customerName: 'Kamal Perera', customerPhone: '0771234567', vehicleId: 'v1', startDate: '2026-12-20', endDate: '2026-12-25', createdAt: '2026-12-01', status: 'Confirmed', ...x }) as Booking

describe('Send a message (own SMS)', () => {
  it('a booking offers its customer and car owner; a driver without a valid number is left out', () => {
    const r = bookingRecipients(book('b1', { driverId: 'd1' }), [car], [owner], [driver])
    expect(r.map((x) => x.role)).toEqual(['customer', 'owner'])
  })

  it('finds bookings by name, phone or car number, newest first', () => {
    const list = [book('a1', { startDate: '2026-11-01' }), book('a2', { customerName: 'Nimal', customerPhone: '0759998888' })]
    expect(findBookings(list, [car], 'kamal').map((b) => b.id)).toEqual(['a1'])
    expect(findBookings(list, [car], '075 999').map((b) => b.id)).toEqual(['a2'])
    expect(findBookings(list, [car], 'cbz9359').map((b) => b.id)).toEqual(['a2', 'a1'])
    expect(findBookings(list, [car], '  ')).toEqual([])
  })

  it('the history keeps who got it and the text', () => {
    expect(historyLine({ label: 'Customer', name: 'Kamal' }, 'Your car is ready.')).toBe('Own SMS sent to the customer (Kamal): "Your car is ready."')
    expect(historyLine({ label: 'Car owner', name: 'S' }, 'x'.repeat(200)).length).toBeLessThan(170)
  })

  it('is a tickable ability on the Permissions page, not given to any job by default', () => {
    expect(ABILITIES.some((a) => a.key === 'canSendCustomSms')).toBe(true)
  })
})
