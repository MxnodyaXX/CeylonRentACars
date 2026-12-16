import { describe, expect, it, vi } from 'vitest'

const sent: { to: string; text: string; category?: string }[] = []
vi.mock('../../src/lib/sms', async (orig) => {
  const real = await orig<typeof import('../../src/lib/sms')>()
  return { ...real, sendSms: vi.fn(async (to: string, text: string, o?: { category?: string }) => { sent.push({ to, text, category: o?.category }); return true }) }
})

import { useStore } from '../../src/store/useStore'
import type { Booking, Vehicle } from '../../src/types'

const v = { id: 'v8', brand: 'Suzuki', model: 'Wagon R', vehicleNumber: 'CBQ-8911', status: 'Available', mileage: 1000 } as unknown as Vehicle
const fresh = (id: string) => ({ id, vehicleId: 'v8', customerName: 'Milinda', customerPhone: '0771234567', status: 'Confirmed', createdAt: '2026-12-03T00:00:00Z',
  startDate: '2026-12-03', endDate: '2026-12-10', endTime: '10:00', totalDays: 7, totalAmount: 185000, paidAmount: 0, advanceAmount: 10000, activity: [], payments: [] } as unknown as Booking)
const list = { at: '2026-12-03T05:00:00Z', by: 'Thisaga', odometer: 1000, fuel: 'Full', items: {} }

describe('payment at the pickup', () => {
  it('one text: the rental started, with the money and the deposit part; the payment waits for Finance to verify', { timeout: 15000 }, async () => {
    useStore.setState({ vehicles: [v], bookings: [fresh('p1')] }); sent.length = 0
    const s = useStore.getState()
    s.recordPayment('p1', { kind: 'Payment', amount: 130000, method: 'Cash', by: 'Thisaga', atPickup: true, toVerify: true, silent: true })
    s.recordPayment('p1', { kind: 'Deposit received', amount: 50000, method: 'Cash', by: 'Thisaga', atPickup: true, toVerify: true, silent: true })
    s.recordHandover('p1', 'pickup', list as never)
    // sent a moment later, with the handover receipt
    await vi.waitFor(() => expect(sent.length).toBeGreaterThan(0), { timeout: 10000 })   // sent after 2.5 s + loading the PDF library
    await new Promise((r) => setTimeout(r, 300))   // and nothing more follows
    expect(sent).toHaveLength(1)
    expect(sent[0].category).toBe('vehicleHandedOver')
    expect(sent[0].text).toContain('Your rental has started on 3 Dec 2026')
    expect(sent[0].text).toContain('We have received your payment of Rs 180,000 in cash, of which Rs 50,000 is the security deposit.')
    expect(sent[0].text).toContain('Balance due: Rs 45,000')
    // counted as paid, not verified yet
    const b = () => useStore.getState().bookings.find((x) => x.id === 'p1')!
    expect(b().paidAmount).toBe(130000)
    expect(b().payments![0]).toMatchObject({ toVerify: true })
    expect(b().payments![0].verifiedAt).toBeUndefined()
    expect(s.verifyPayment('p1', b().payments![0].id, 'Brian')).toBeNull()
    expect(b().payments![0]).toMatchObject({ verifiedBy: 'Brian' })
    expect(s.verifyPayment('p1', b().payments![0].id, 'Brian')).toMatch(/Already verified/)
  })
  it('a bank transfer at the pickup: "being confirmed", no receipt; verifying it sends the receipt', { timeout: 15000 }, async () => {
    useStore.setState({ vehicles: [v], bookings: [fresh('p3')] }); sent.length = 0
    const s = useStore.getState()
    s.recordPayment('p3', { kind: 'Payment', amount: 130000, method: 'Bank transfer', by: 'Thisaga', atPickup: true, toVerify: true, silent: true })
    s.recordPayment('p3', { kind: 'Deposit received', amount: 50000, method: 'Bank transfer', by: 'Thisaga', atPickup: true, toVerify: true, silent: true })
    s.recordHandover('p3', 'pickup', list as never)
    await new Promise((r) => setTimeout(r, 50))
    expect(sent).toHaveLength(1)
    expect(sent[0].text).toContain('We have noted your bank transfer of Rs 180,000, of which Rs 50,000 is the security deposit. We will confirm once it is received.')
    expect(sent[0].text).not.toContain('Receipt:')
    const pays = useStore.getState().bookings.find((x) => x.id === 'p3')!.payments!
    // the first part verified: nothing yet; both verified: one "received" text
    s.verifyPayment('p3', pays[0].id, 'Brian')
    await new Promise((r) => setTimeout(r, 50))
    expect(sent).toHaveLength(1)
    s.verifyPayment('p3', pays[1].id, 'Brian')
    await vi.waitFor(() => expect(sent).toHaveLength(2), { timeout: 8000 })
    expect(sent[1].category).toBe('paymentReceived')
    expect(sent[1].text).toContain('Your bank transfer of Rs 180,000 has been received. Your payment is confirmed.')
  })
  it('no money at the pickup: only the rental started text', async () => {
    useStore.setState({ vehicles: [v], bookings: [fresh('p2')] }); sent.length = 0
    useStore.getState().recordHandover('p2', 'pickup', { ...list, noPaymentReason: 'Customer pays at the return' } as never)
    await new Promise((r) => setTimeout(r, 0))
    expect(sent).toHaveLength(1)
    expect(sent[0].text).toContain('Your rental has started.')
    expect(sent[0].text).not.toContain('received your payment')
  })
})
