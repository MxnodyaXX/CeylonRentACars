import { describe, expect, it } from 'vitest'
import { sortBookings, type SortKey } from '../../src/lib/bookingSort'
import type { Booking } from '../../src/types'

const bk = (id: string, o: Partial<Booking>) => ({ id, createdAt: '2026-12-01T00:00:00Z', status: 'Confirmed', vehicleId: 'v', customerName: id,
  startDate: '2026-12-10', endDate: '2026-12-12', totalDays: 2, totalAmount: 10000, paidAmount: 0, ...o }) as Booking

const list = [
  bk('a', { createdAt: '2026-12-03T10:00:00Z', status: 'Completed', startDate: '2026-12-01', endDate: '2026-12-02', checklists: { return: { at: '2026-12-02T18:00:00Z' } } as never, totalAmount: 50000, totalDays: 1 }),
  bk('b', { createdAt: '2026-12-02T10:00:00Z', status: 'Ongoing', startDate: '2026-11-28', totalAmount: 20000, totalDays: 9 }),
  bk('c', { createdAt: '2026-12-01T10:00:00Z', status: 'Completed', startDate: '2026-11-20', endDate: '2026-11-25', checklists: { return: { at: '2026-11-25T09:00:00Z' } } as never, totalAmount: 90000, totalDays: 5 }),
]
const h = { vehicle: () => 'Car', amount: (b: Booking) => b.totalAmount, due: () => 0, customer: (b: Booking) => b.customerName }
const ids = (k: SortKey, asc: boolean) => sortBookings(list, k, asc, h).map((b) => b.id).join('')

describe('booking sort', () => {
  it('date booked, started, amount and length', () => {
    expect(ids('booked', false)).toBe('abc')
    expect(ids('booked', true)).toBe('cba')
    expect(ids('started', false)).toBe('abc')
    expect(ids('amount', false)).toBe('cab')
    expect(ids('days', false)).toBe('bca')
    expect(ids('customer', true)).toBe('abc')
  })
  it('completed date: completed ones in order, the rest last either way', () => {
    expect(ids('completed', false)).toBe('acb')
    expect(ids('completed', true)).toBe('cab')
  })
})
