import { describe, expect, it } from 'vitest'
import { groupOrder, matchScore, searchAll, SETTINGS, type SearchData } from '../../src/lib/searchIndex'
import type { Booking, Customer, Vehicle } from '../../src/types'

const vehicle = { id: 'v1', brand: 'Toyota', model: 'Raize', vehicleNumber: 'CBW-0242', status: 'Available' } as unknown as Vehicle
const booking = { id: 'b1', createdAt: '2026-11-01T08:00:00Z', vehicleId: 'v1', customerName: 'Kumari Perera', customerPhone: '0712345678',
  startDate: '2026-12-01', endDate: '2026-12-05', status: 'Confirmed' } as unknown as Booking
const customer = { id: 'c1', name: 'Kumari Perera', phone: '0712345678', nic: '199012345678' } as unknown as Customer

const data = (over: Partial<SearchData> = {}): SearchData => ({
  pages: [{ to: '/bookings', label: 'Bookings', group: 'Operations' }, { to: '/settings', label: 'Settings', group: 'Admin' }, { to: '/permissions', label: 'Permissions', group: 'Admin' }],
  bookings: [booking], vehicles: [vehicle], customers: [customer], owners: [], drivers: [], inquiries: [],
  canOpen: () => true, isAdmin: true, ...over,
})
const titles = (q: string, d = data()) => searchAll(q, d).map((r) => `${r.kind}: ${r.title}`)

describe('search bar', () => {
  it('finds a setting by the words people use for it, with where it is', () => {
    const r = searchAll('sms', data()).filter((x) => x.kind === 'setting')
    expect(r.map((x) => x.title)).toContain('SMS sending on / off')
    expect(r.find((x) => x.title === 'SMS sending on / off')).toMatchObject({ to: '/settings#set-sms', sub: 'Settings → Messaging & security' })
    expect(titles('change password')).toContain('setting: My password')
    expect(titles('approval limit')[0]).toBe('setting: Expense approval limit')
    expect(titles('extra km rate')).toContain('setting: Extra km rate and km included per day')
    expect(titles('staff role')).toContain('setting: Team logins and job roles')
  })
  it('opens a setting on its tab and at its spot', () => {
    expect(searchAll('payment method', data()).find((x) => x.kind === 'setting')?.to).toBe('/accounts?tab=accounts#set-finance')
  })
  it("leaves out settings and pages the user can't open", () => {
    const staff = data({ isAdmin: false, canOpen: (p) => p !== '/permissions' && p !== '/accounts' })
    expect(titles('sms sending', staff)).not.toContain('setting: SMS sending on / off')    // admin only
    expect(titles('staff role', staff).some((t) => t.startsWith('setting: Team logins'))).toBe(false)
    expect(titles('approval', staff).some((t) => t.includes('approval limit'))).toBe(false)
    expect(titles('my password', staff)).toContain('setting: My password')
    expect(titles('kumari', data({ canOpen: (p) => p !== '/bookings' })).some((t) => t.startsWith('booking'))).toBe(false)
  })
  it('finds pages, without listing one twice when it is also a setting', () => {
    expect(titles('perm')).toContain('page: Permissions')
    const d = data({ pages: [{ to: '/sms-templates', label: 'SMS templates', group: 'Operations' }] })
    expect(titles('sms templates', d).filter((t) => t.includes('SMS templates'))).toEqual(['setting: SMS templates (wording of the texts)'])
  })
  it('finds bookings, cars and customers by name, number or phone in any form', () => {
    expect(titles('kumari')).toEqual(expect.arrayContaining([expect.stringMatching(/^booking: Kumari Perera · /), 'customer: Kumari Perera']))
    expect(titles('071 234 5678')).toEqual(expect.arrayContaining([expect.stringMatching(/^booking: Kumari/), 'customer: Kumari Perera']))
    expect(titles('+94712345678')).toContain('customer: Kumari Perera')
    expect(titles('CBW-0242')).toContain('vehicle: Toyota Raize · CBW-0242')
    expect(titles('0242')).toContain('vehicle: Toyota Raize · CBW-0242')
    expect(titles('raize')).toContain('vehicle: Toyota Raize · CBW-0242')
    expect(searchAll('kumari', data()).find((r) => r.kind === 'booking')?.to).toBe('/bookings/b1')
  })
  it('a car number shows the car first, and a few digits are not taken for a phone number', () => {
    expect(groupOrder(searchAll('CBW-0242', data()))[0]).toBe('vehicle')
    expect(titles('0712').some((t) => t.startsWith('customer'))).toBe(false)   // only 4 digits of the phone
  })
  it('needs every word, and at least 2 letters', () => {
    expect(titles('k')).toEqual([])
    expect(titles('kumari silva')).toEqual([])
  })
  it('ranks a title match above a keyword match', () => {
    expect(matchScore('invoice', 'Invoice design')).toBeGreaterThan(matchScore('invoice', 'Agreement design', 'invoice'))
  })
  it('every setting points at a page', () => {
    SETTINGS.forEach((s) => expect(s.to, s.title).toMatch(/^\//))
  })
})
