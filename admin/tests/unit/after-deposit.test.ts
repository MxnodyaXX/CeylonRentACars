import { describe, expect, it } from 'vitest'
import { agreementValues, invoiceCaseOf } from '../../src/lib/agreementTemplate'
import type { Booking } from '../../src/types'

// like Tharushi Dinali (CBQ-8911): bill 152,660 · advance 10,000 · 133,000 paid during the rental · 50,000 cash deposit
const bk = (paidDuring: number) => ({
  id: 'b1', createdAt: '2026-11-05T08:00:00Z', vehicleId: 'v1', customerName: 'Tharushi', customerPhone: '0711111111',
  startDate: '2026-11-05', endDate: '2026-11-25', totalDays: 19, totalAmount: 152660, extraCharges: 0, discount: 0, status: 'Completed',
  depositType: 'cash', depositAmount: 50000, depositDeduction: 0, depositReturned: 0,
  advanceAmount: 10000, paidAmount: paidDuring,
  checklists: { return: { at: '2026-11-25T11:00:00Z', by: 'Thisaga', fuel: 'Full', items: {} } },
  payments: [
    { id: 'a', at: '2026-11-05T08:00:00Z', kind: 'Advance', amount: 10000, method: 'Cash', by: 'D' },
    { id: 'd', at: '2026-11-05T08:00:00Z', kind: 'Deposit received', amount: 50000, method: 'Cash', by: 'D' },
    ...(paidDuring ? [{ id: 'p', at: '2026-11-15T08:00:00Z', kind: 'Payment', amount: paidDuring, method: 'Bank transfer', by: 'D' }] : []),
  ],
} as unknown as Booking)
const v = (b: Booking) => agreementValues(b, undefined, { staff: 'IT' })

describe('after the deposit — one line that turns around by itself', () => {
  it('the deposit is more than what is owed: 9,660 comes out of it, the other 40,340 goes back', () => {
    const x = v(bk(133000))
    expect(x).toMatchObject({ amountPayable: '9,660.00', afterDepositLabel: 'Deposit Balance Receivable', afterDepositAmount: '40,340.00', amountReceivable: '40,340.00', payableAfterDeposit: '0.00' })
    expect(invoiceCaseOf(bk(133000))).toBe('depositBack')
  })
  it('paid more than the bill (like Punsisi Keshan, CAH-9129): the overpayment and the whole deposit go back', () => {
    const b = { ...bk(0), totalAmount: 49700, advanceAmount: 0, paidAmount: 60000, depositAmount: 10000, payments: [
      { id: 'p', at: '2026-11-05T08:00:00Z', kind: 'Payment', amount: 60000, method: 'Cash', by: 'D' },
      { id: 'd', at: '2026-11-05T08:00:00Z', kind: 'Deposit received', amount: 10000, method: 'Cash', by: 'D' },
    ] } as unknown as Booking
    expect(v(b)).toMatchObject({
      advancePaid: '0.00', paidAtHandover: '60,000.00',
      balanceLabel: 'Overpayment To Be Returned', balanceAmount: '10,300.00', amountPayable: '0.00',
      afterDepositLabel: 'Deposit Balance Receivable', afterDepositAmount: '20,300.00', amountReceivable: '20,300.00',
    })
  })
  it('still owed before the deposit: the usual wording', () => {
    expect(v(bk(0))).toMatchObject({ balanceLabel: 'Amount Payable (Excl. Deposit)', balanceAmount: '142,660.00' })
  })
  it('more is owed than the deposit: the rest is to pay', () => {
    const x = v(bk(0))
    expect(x).toMatchObject({ amountPayable: '142,660.00', afterDepositLabel: 'Payable After Security Deposit', afterDepositAmount: '92,660.00', payableAfterDeposit: '92,660.00' })
  })
})
