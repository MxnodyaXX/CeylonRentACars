import { describe, expect, it, vi } from 'vitest'

const sent: { to: string; text: string; category?: string }[] = []
vi.mock('../../src/lib/sms', async (orig) => {
  const real = await orig<typeof import('../../src/lib/sms')>()
  return { ...real, sendSms: vi.fn(async (to: string, text: string, o?: { category?: string }) => { sent.push({ to, text, category: o?.category }); return true }) }
})

import { useStore } from '../../src/store/useStore'
import { smsTemplates } from '../../src/lib/smsTemplates'
import type { Booking, Vehicle } from '../../src/types'

describe('rental started text', () => {
  it('the customer is texted when the pickup form starts the rental — once, with the return date', async () => {
    const v = { id: 'v9', brand: 'Suzuki', model: 'Wagon R', vehicleNumber: 'CAB-1111', status: 'Available', mileage: 1000 } as unknown as Vehicle
    const b = { id: 'b9', vehicleId: 'v9', customerName: 'Watch Guard', customerPhone: '0740835902', status: 'Confirmed',
      startDate: '2026-12-03', endDate: '2027-01-03', endTime: '10:00', totalDays: 31, totalAmount: 130000, paidAmount: 0, activity: [] } as unknown as Booking
    useStore.setState({ vehicles: [v], bookings: [b] })
    const list = { at: '2026-12-03T05:00:00Z', by: 'Thisaga', odometer: 1000, fuel: 'Full', items: {} }
    useStore.getState().recordHandover('b9', 'pickup', list as never)
    await new Promise((r) => setTimeout(r, 0))
    const texts = sent.filter((s) => s.category === 'vehicleHandedOver')
    expect(texts).toHaveLength(1)
    expect(texts[0].to).toBe('0740835902')
    expect(texts[0].text).toContain('Your rental has started')
    expect(texts[0].text).toContain('Return: 3 Jan 2027, 10:00 am')
    // saving the pickup form again does not text again
    useStore.getState().recordHandover('b9', 'pickup', list as never)
    expect(sent.filter((s) => s.category === 'vehicleHandedOver')).toHaveLength(1)
  })
  it('without a return date the line is left out', () => {
    expect(smsTemplates.vehicleHandedOver('K', 'Raize')).not.toContain('Return:')
  })
})
