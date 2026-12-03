import { describe, expect, it } from 'vitest'
import { invoiceCaseOf, settlement, templateIdFor } from '../../src/lib/agreementTemplate'
import type { Booking } from '../../src/types'

const bk = (over: Partial<Booking>) => ({
  id: 'b1', createdAt: '2026-12-01T08:00:00Z', vehicleId: 'v1', customerName: 'K', customerPhone: '0711111111',
  startDate: '2026-12-01', endDate: '2026-12-05', totalDays: 4, totalAmount: 90000, extraCharges: 0, discount: 0,
  paidAmount: 0, advanceAmount: 0, status: 'Completed', payments: [], ...over,
} as unknown as Booking)

describe('which invoice prints', () => {
  it('the customer still has to pay → "the customer owes us"', () => {
    expect(invoiceCaseOf(bk({ paidAmount: 10000 }))).toBe('customerOwes')
  })
  it('the deposit is less than what is still owed → the customer owes the rest', () => {
    const b = bk({ paidAmount: 10000, depositType: 'cash', depositAmount: 50000 })
    expect(settlement(b).net).toBe(30000)
    expect(invoiceCaseOf(b)).toBe('customerOwes')
  })
  it('paid in full with a cash deposit held → the deposit goes back: "we owe the customer"', () => {
    const b = bk({ paidAmount: 90000, depositType: 'cash', depositAmount: 50000 })
    expect(settlement(b).net).toBe(-50000)
    expect(invoiceCaseOf(b)).toBe('depositBack')
  })
  it('part of the deposit pays the bill, the rest goes back → "we owe the customer"', () => {
    expect(invoiceCaseOf(bk({ paidAmount: 70000, depositType: 'cash', depositAmount: 50000 }))).toBe('depositBack')
  })
  it('paid too much → "we owe the customer"; settled exactly with nothing to give back → "the customer owes us" invoice (shows Rs 0)', () => {
    expect(invoiceCaseOf(bk({ paidAmount: 95000 }))).toBe('overpaidBack')
    expect(invoiceCaseOf(bk({ paidAmount: 90000 }))).toBe('customerOwes')
  })
  it('your three templates are found by their names until one is chosen; a choice wins', () => {
    const lib = [{ id: 'c', name: 'CustomerDueInvoice' }, { id: 'd', name: 'IfAnyDepositAmountIsRetaineToBeReturned' }, { id: 'h', name: 'IfAnyAmountOfThePaymentAtHandoverIsAlsoToBeReturned' }]
    expect(templateIdFor({}, 'customerOwes', lib)).toEqual({ id: 'c', byName: true })
    expect(templateIdFor({}, 'depositBack', lib)).toEqual({ id: 'd', byName: true })
    expect(templateIdFor({}, 'overpaidBack', lib)).toEqual({ id: 'h', byName: true })
    expect(templateIdFor({ depositBack: 'c' }, 'depositBack', lib)).toEqual({ id: 'c' })                 // chosen
    expect(templateIdFor({ companyOwes: 'h' }, 'depositBack', lib)).toEqual({ id: 'h' })                // the earlier single choice
    expect(templateIdFor({ customerOwes: 'gone' }, 'customerOwes', lib)).toEqual({ id: 'c', byName: true }) // a deleted choice
    expect(templateIdFor({}, 'depositBack', [{ id: 'x', name: 'Invoice 2026' }])).toEqual({})           // nothing fits → the invoice in use
  })
})
