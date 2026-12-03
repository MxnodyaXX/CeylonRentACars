import { describe, expect, it } from 'vitest'
import { amountTexts, hasReceipt, methodOf, paymentReceiptFor } from '../../src/lib/paymentReceipts'
import { smsTemplates } from '../../src/lib/sms'
import type { Booking, Vehicle } from '../../src/types'

const v = { id: 'v1', brand: 'Toyota', model: 'Raize', vehicleNumber: 'CBW-0242' } as Vehicle
const bk = (over: Partial<Booking> = {}) => ({
  id: 'abc7bkh', createdAt: '2026-11-20T08:00:00Z', vehicleId: 'v1', customerName: 'K', customerPhone: '0711111111',
  startDate: '2026-12-05', endDate: '2026-12-25', totalDays: 20, totalAmount: 150000, extraCharges: 14000, discount: 0,
  paidAmount: 154000, advanceAmount: 10000, status: 'Completed', depositType: 'cash', depositAmount: 50000, depositReturned: 50000,
  charges: [{ id: 'c1', kind: 'Extra km', amount: 14000, date: '2026-12-25', status: 'Charged', by: 'x', at: '2026-12-25T10:00:00Z' }],
  checklists: { pickup: { at: '2026-12-05T09:00:00Z', by: 'x', fuel: 'Full', items: {} }, return: { at: '2026-12-25T10:00:00Z', by: 'x', fuel: 'Full', items: {} } },
  payments: [
    { id: 'p1', at: '2026-11-20T08:10:00Z', kind: 'Advance', amount: 10000, method: 'Bank transfer', receiptNo: 'NTB-1', by: 'D' },
    { id: 'p2', at: '2026-12-05T09:05:00Z', kind: 'Payment', amount: 140000, method: 'Cash', by: 'D' },
    { id: 'p3', at: '2026-12-05T09:05:30Z', kind: 'Deposit received', amount: 50000, method: 'Cash', by: 'D' },
    { id: 'p4', at: '2026-12-25T10:20:00Z', kind: 'Payment', amount: 14000, method: 'Card', by: 'D' },
    { id: 'p5', at: '2026-12-25T10:25:00Z', kind: 'Deposit returned', amount: 50000, method: 'Cash', by: 'D' },
  ], ...over,
} as unknown as Booking)

describe('payment receipts', () => {
  it('an advance before the pickup: the bill as it was (no extra km yet), the advance, what is left', () => {
    const r = paymentReceiptFor(bk(), v, 'p1')!
    expect(r.kind).toBe('advance')
    expect(r.receiptNo).toBe('CRC-ADV-7BKH-1')
    expect([r.total, r.paid, r.due]).toEqual([150000, 10000, 140000])
    expect(r.method).toBe('bank')
    expect(r.reference).toBe('NTB-1')
  })
  it('the rent and the deposit paid at the pickup are one handover receipt, the deposit named', () => {
    const a = paymentReceiptFor(bk(), v, 'p2')!, b = paymentReceiptFor(bk(), v, 'p3')!
    expect(a.kind).toBe('handover')
    expect(b.receiptNo).toBe(a.receiptNo)
    expect(a).toMatchObject({ total: 150000, paid: 10000, dueAtHandover: 140000, paidNow: 190000, deposit: 50000, due: 0 })
  })
  it('at the return: the deposit counts as paid; what the company gives back is shown in brackets and settles it', () => {
    const pay = paymentReceiptFor(bk(), v, 'p4')!
    expect(pay).toMatchObject({ kind: 'final', receiptNo: 'CRC-FINAL-7BKH-1', total: 164000, paid: 200000, dueAtHandover: -36000, paidBy: 'Customer', due: -50000 })
    const back = paymentReceiptFor(bk(), v, 'p5')!
    expect(back).toMatchObject({ receiptNo: 'CRC-FINAL-7BKH-2', paidBy: 'Company', paidNow: 50000, due: 0 })
    expect(amountTexts(back)[2]).toBe('(LKR 50,000.00)')
  })
  it('deposit money paying the bill and money recorded before the payment log get no receipt', () => {
    expect(hasReceipt({ id: 'x', at: '', kind: 'Payment', amount: 1, method: 'Security deposit', by: '' })).toBe(false)
    expect(hasReceipt({ id: 'legacy', at: '', kind: 'Payment', amount: 1, method: 'Cash', by: '' })).toBe(false)
    expect(paymentReceiptFor(bk(), v, 'nope')).toBeNull()
  })
  it('the method box to tick', () => {
    expect(['Cash', 'Bank transfer', 'Card', 'Online'].map(methodOf)).toEqual(['cash', 'bank', 'card', 'other'])
  })
  it('the payment text carries the receipt link', () => {
    expect(smsTemplates.paymentReceived('K', 1000, 500, 'https://x.y/r.pdf')).toContain('Receipt: https://x.y/r.pdf')
    expect(smsTemplates.paymentReceived('K', 1000, 500)).not.toContain('Receipt')
  })
})
