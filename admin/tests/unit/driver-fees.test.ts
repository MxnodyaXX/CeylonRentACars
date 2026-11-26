import { describe, it, expect } from 'vitest'
import { shareBaseOf, companyShareOf } from '../../src/lib/companyShare'
import { bookingProfit, buildLedger, type Books } from '../../src/lib/ledger'
import { chargeLine } from '../../src/lib/bookingRecord'
import { bookingBill } from '../../src/lib/credit'
import { driverTotals } from '../../src/lib/driverFees'
import type { Booking, ExtraCharge } from '../../src/types'

// Thisga takes the car to the airport: Rs 3,500 on the bill, Thisga gets Rs 3,000
const drive: ExtraCharge = { id: 'd1', kind: 'Driver', amount: 3500, date: '2026-11-25', status: 'Charged', by: 'Ops', at: '2026-11-25T08:00:00Z',
  note: 'Thisga — took the car to the customer (BIA airport) · driver gets Rs 3,000', driverId: 'thisga', driverName: 'Thisga', driverTrip: 'delivery', driverPay: 3000 }
const fuel: ExtraCharge = { id: 'f1', kind: 'Fuel', amount: 2000, date: '2026-11-28', status: 'Charged', by: 'Ops', at: '2026-11-28T08:00:00Z' }
const b = { id: 'b1', status: 'Completed', vehicleId: 'v1', startDate: '2026-11-25', endDate: '2026-11-28', totalDays: 3, totalAmount: 30000,
  paidAmount: 35500, extraCharges: 5500, discount: 0, charges: [drive, fuel], customerName: 'Kumari', customerPhone: '0700000000',
  companyShareType: 'percent', companyShareValue: 20 } as unknown as Booking

describe('driver fee on the bill', () => {
  it('is on the customer bill', () => {
    expect(bookingBill(b)).toBe(35500)
  })
  it('is not shared with the car owner (not in the commission base)', () => {
    expect(shareBaseOf(b)).toBe(32000)                 // rent 30,000 + fuel 2,000 — no driver fee
    expect(companyShareOf(b, shareBaseOf(b))).toBe(6400)
  })
  it("comes off the company's profit as the driver's pay", () => {
    const owner = 32000 - 6400
    const p = bookingProfit(b, [{ id: 'c1', bookingId: 'b1', ownerPayout: owner, commissionAmount: 6400 } as never])
    expect(p.drivers).toBe(3000)
    // bill 35,500 − owner 25,600 − driver 3,000 = 6,900 = commission 6,400 + 500 the company keeps of the driver fee
    expect(p.gross).toBe(6900)
    expect(p.other).toBe(500)
  })
  it('owed until paid, then money out in the books', () => {
    expect(driverTotals([b], 'thisga')).toMatchObject({ owed: 3000, paid: 0 })
    const paid = { ...b, charges: [{ ...drive, driverPaidOn: '2026-11-26', driverPaidMethod: 'Cash', driverPaidBy: 'Admin' }, fuel] } as Booking
    expect(driverTotals([paid], 'thisga')).toMatchObject({ owed: 0, paid: 3000 })
    const books = { bookings: [paid], commissions: [], expenses: [], vehicles: [], owners: [], settlements: [], accounts: [], companyExpenses: [], transfers: [],
      settings: { approvalAbove: 0, methodAccounts: {} }, from: '2026-01-01' } as unknown as Books
    expect(buildLedger(books).find((e) => e.kind === 'driver_pay')).toMatchObject({ amount: -3000, date: '2026-11-26' })
  })
  it('a waived driver fee is neither billed nor owed', () => {
    const w = { ...b, extraCharges: 2000, charges: [{ ...drive, status: 'Waived' }, fuel] } as Booking
    expect(driverTotals([w], 'thisga').owed).toBe(0)
    expect(bookingProfit(w, []).drivers).toBe(0)
  })
  it("the invoice shows the trip, not the driver's pay", () => {
    expect(chargeLine(drive)).toMatchObject({ label: 'Driver — vehicle delivered', detail: 'Thisga — took the car to the customer (BIA airport)', amount: 3500 })
  })
})
