import { describe, expect, it } from 'vitest'
import { fromBooksStart, buildLedger, balances, type Books } from '../../src/lib/ledger'

const bk = (id: string, createdAt: string, amount: number) => ({ id, createdAt, status: 'Ongoing', vehicleId: 'v', customerName: id, startDate: createdAt.slice(0, 10), endDate: createdAt.slice(0, 10),
  totalDays: 1, totalAmount: amount, paidAmount: amount, payments: [{ id: 'p', at: createdAt, kind: 'Payment', amount, method: 'Bank transfer', by: 'x' }] })

const books = (booksFrom?: string): Books => ({
  bookings: [bk('old', '2026-11-20T10:00:00Z', 500000), bk('watch', '2026-12-03T10:43:00Z', 180000)] as never,
  commissions: [{ id: 'c1', bookingId: 'old', ownerId: 'o', ownerPayout: 400000, status: 'Pending' }, { id: 'c2', bookingId: 'watch', ownerId: 'o', ownerPayout: 100000, status: 'Pending' }] as never,
  expenses: [{ id: 'e1', date: '2026-11-25', amount: 9000, paidBy: 'company' }] as never, vehicles: [], owners: [],
  settlements: [{ id: 's1', ownerId: 'o', status: 'paid', paidAt: '2026-12-01T09:00:00Z', net: 2000000, lines: [], payMethod: 'Bank transfer' }] as never,
  accounts: [{ id: 'bank', name: 'Ceylon Rent A Cars', kind: 'bank', openingBalance: 0, openingDate: '2026-10-01', active: true }],
  companyExpenses: [], transfers: [], from: '2026-10-01',
  settings: { approvalAbove: 0, methodAccounts: { 'Bank transfer': 'bank', Cash: 'bank' }, ...(booksFrom ? { booksFrom } : {}) },
})

describe('books start date', () => {
  it('a booking taken before it still shows the money paid on or after it (not the advance from before)', () => {
    const b = books('2026-12-03')
    const y = { ...bk('ygd4', '2026-11-17T08:28:00Z', 45000), payments: [
      { id: 'a', at: '2026-11-20T10:00:00Z', kind: 'Advance', amount: 10000, method: 'Bank transfer', by: 'x' },
      { id: 'p', at: '2026-12-13T10:00:00Z', kind: 'Payment', amount: 35000, method: 'Cash', by: 'x' }] }
    const d = fromBooksStart({ ...b, bookings: [...b.bookings, y] as never })
    expect(d.bookings.map((x) => x.id)).toEqual(['watch', 'ygd4'])
    expect(balances(d, buildLedger(d)).byAccount.get('bank')).toBe(180000 + 35000)
  })
  it('without one, everything counts', () => {
    const d = fromBooksStart(books())
    expect(balances(d, buildLedger(d)).byAccount.get('bank')).toBe(500000 + 180000 - 9000 - 2000000)
  })
  it('from 3 Dec: only what is on or after it — the Watch Guard payment, not the older booking, expense or payout', () => {
    const d = fromBooksStart(books('2026-12-03'))
    expect(d.bookings.map((b) => b.id)).toEqual(['watch'])
    expect(d.commissions.map((c) => c.id)).toEqual(['c2'])
    expect(d.expenses).toHaveLength(0)
    expect(d.settlements).toHaveLength(0)
    expect(d.from).toBe('2026-12-03')
    expect(balances(d, buildLedger(d)).byAccount.get('bank')).toBe(180000)
  })
})
