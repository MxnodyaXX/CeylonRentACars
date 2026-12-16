import { describe, expect, it, vi } from 'vitest'

const sent: { text: string; category?: string }[] = []
vi.mock('../../src/lib/sms', async (orig) => {
  const real = await orig<typeof import('../../src/lib/sms')>()
  return { ...real, sendSms: vi.fn(async (_to: string, text: string, o?: { category?: string }) => { sent.push({ text, category: o?.category }); return true }) }
})

import { useStore } from '../../src/store/useStore'
import { smsTemplates, methodPhrase } from '../../src/lib/smsTemplates'
import { bookingPaid } from '../../src/lib/credit'
import { paymentReceiptFor } from '../../src/lib/paymentReceipts'
import type { Booking, Vehicle } from '../../src/types'

describe('payment texts say how it was paid', () => {
  it('names the payment and the method', () => {
    expect(smsTemplates.paymentReceived('Kumari', 10000, 40000, undefined, { kind: 'Advance', method: 'Cash' }))
      .toContain('We have received your advance payment in cash.')
    expect(smsTemplates.paymentReceived('Kumari', 50000, 0, undefined, { kind: 'Payment', method: 'Bank transfer' }))
      .toContain('We have received your payment of Rs 50,000 by bank transfer.')
    expect(['Cash', 'Bank transfer', 'Card', 'Online', 'Cheque'].map(methodPhrase)).toEqual(['in cash', 'by bank transfer', 'by card', 'online', 'by cheque'])
    expect(smsTemplates.paymentReceipt('K', 'CRC-ADV-K3F9-1', 'https://x/r.pdf', { kind: 'Advance', method: 'Card', amount: 5000 }))
      .toContain('Here is your receipt CRC-ADV-K3F9-1 for your advance payment of Rs 5,000 by card:')
  })
  it('a cheque: received and pending clearance', () => {
    expect(smsTemplates.chequeReceived('Kumari', 75000, 'Payment', 'no. 004512, Commercial Bank'))
      .toContain('We have received your cheque no. 004512, Commercial Bank for Rs 75,000 (payment).\nYour payment is currently pending verification and cheque clearance.')
  })
})

describe('cheques', () => {
  const v = { id: 'v1', brand: 'Toyota', model: 'Raize', vehicleNumber: 'CBW-0242', status: 'Available' } as unknown as Vehicle
  const fresh = () => ({ id: 'b1', vehicleId: 'v1', customerName: 'Kumari', customerPhone: '0711111111', status: 'Confirmed', createdAt: '2026-12-01T00:00:00Z',
    startDate: '2026-12-10', endDate: '2026-12-15', totalDays: 5, totalAmount: 75000, paidAmount: 0, advanceAmount: 0, payments: [], activity: [] } as unknown as Booking)
  const get = () => useStore.getState().bookings.find((x) => x.id === 'b1')!

  it('is not counted as paid until it clears; then it is in the payment log with a receipt and the customer is told', { timeout: 15000 }, async () => {
    useStore.setState({ vehicles: [v], bookings: [fresh()] }); sent.length = 0
    useStore.getState().recordCheque('b1', { kind: 'Payment', amount: 75000, chequeNo: '004512', bank: 'Commercial Bank', chequeDate: '2026-12-08' }, 'Dinithi')
    await Promise.resolve()
    expect(bookingPaid(get())).toBe(0)
    expect(get().payments).toHaveLength(0)
    expect(get().paymentReports?.[0]).toMatchObject({ method: 'Cheque', status: 'reported', chequeNo: '004512', bank: 'Commercial Bank' })
    expect(sent.find((s) => s.category === 'chequeReceived')?.text).toContain('pending verification and cheque clearance')

    expect(useStore.getState().clearCheque('b1', get().paymentReports![0].id, 'Finance')).toBeNull()
    expect(bookingPaid(get())).toBe(75000)
    expect(get().payments?.[0]).toMatchObject({ kind: 'Payment', amount: 75000, method: 'Cheque', receiptNo: '004512' })
    expect(get().paymentReports?.[0].status).toBe('recorded')
    // the receipt: no Cheque box on the picture → "Other", with the cheque written in
    expect(paymentReceiptFor(get(), v, get().payments![0].id)).toMatchObject({ method: 'other', methodText: 'Cheque', reference: '004512' })
    // the "cleared" text goes instead of the usual payment text — a moment later, once its receipt link is ready
    await vi.waitFor(() => expect(sent.some((x) => x.category === 'chequeCleared')).toBe(true), { timeout: 10000 })   // sent after 2.5 s + loading the PDF library
    expect(sent.find((s) => s.category === 'chequeCleared')?.text).toContain('has cleared. Your payment is confirmed.')
  })

  it('part of a payment marked as the deposit: split into its own line, totals follow', () => {
    const p = { id: 'p1', at: '2026-12-03T10:00:00Z', kind: 'Payment', amount: 180000, method: 'Cheque', by: 'Manodya', receiptNo: '004512' }
    useStore.setState({ vehicles: [v], bookings: [{ ...fresh(), paidAmount: 180000, payments: [p] } as unknown as Booking] })
    expect(useStore.getState().splitDeposit('b1', 'p1', 200000, 'Manodya')).toMatch(/between/)
    expect(useStore.getState().splitDeposit('b1', 'p1', 30000, 'Manodya')).toBeNull()
    const b = get()
    expect(b.payments).toHaveLength(2)
    expect(b.payments![0]).toMatchObject({ kind: 'Payment', amount: 150000 })
    expect(b.payments![1]).toMatchObject({ kind: 'Deposit received', amount: 30000, method: 'Cheque', at: p.at, receiptNo: '004512' })
    expect(b.paidAmount).toBe(150000)
    expect(b.depositAmount).toBe(30000)
    expect(b.depositType).toBe('cash')
  })

  it('not cleared: stays unpaid, the reason is kept, and the customer is told only if asked', () => {
    useStore.setState({ vehicles: [v], bookings: [fresh()] }); sent.length = 0
    useStore.getState().recordCheque('b1', { kind: 'Advance', amount: 20000, chequeNo: '1' }, 'Dinithi')
    const id = get().paymentReports![0].id
    expect(useStore.getState().bounceCheque('b1', id, 'Returned — insufficient funds', false, 'Finance')).toBeNull()
    expect(bookingPaid(get())).toBe(0)
    expect(get().paymentReports?.[0]).toMatchObject({ status: 'rejected', handledNote: 'Returned — insufficient funds' })
    expect(sent.some((s) => s.category === 'chequeBounced')).toBe(false)
    // a second time does nothing
    expect(useStore.getState().clearCheque('b1', id, 'Finance')).toMatch(/already handled/)
  })
})
