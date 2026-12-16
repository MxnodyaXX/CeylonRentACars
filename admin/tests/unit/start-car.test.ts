import { describe, it, expect, beforeEach, vi } from 'vitest'

// ── Mock all external side-effects BEFORE importing the store ────────────────
// (vitest hoists vi.mock() calls to the top of the module automatically)

vi.mock('../../src/lib/supabase', () => ({
  supabaseEnabled: false,
  supabase: null,
}))

vi.mock('../../src/lib/db', () => ({
  db: {
    insertBooking:    vi.fn().mockResolvedValue({ error: null }),
    insertCommission: vi.fn().mockResolvedValue({ error: null }),
    insertOwner:      vi.fn().mockResolvedValue({ error: null }),
    insertVehicle:    vi.fn().mockResolvedValue({ error: null }),
    insertNotification: vi.fn().mockResolvedValue({ error: null }),
    insertCustomer:   vi.fn().mockResolvedValue({ error: null }),
    insertInquiry:    vi.fn().mockResolvedValue({ error: null }),
    insertExpense:    vi.fn().mockResolvedValue({ error: null }),
    insertDriver:     vi.fn().mockResolvedValue({ error: null }),
    insertHandover:   vi.fn().mockResolvedValue({ error: null }),
    updateBooking:    vi.fn().mockResolvedValue({ error: null }),
    updateCommission: vi.fn().mockResolvedValue({ error: null }),
    updateOwner:      vi.fn().mockResolvedValue({ error: null }),
    updateVehicle:    vi.fn().mockResolvedValue({ error: null }),
    updateNotification: vi.fn().mockResolvedValue({ error: null }),
    updateCustomer:   vi.fn().mockResolvedValue({ error: null }),
    updateInquiry:    vi.fn().mockResolvedValue({ error: null }),
    updateDriver:     vi.fn().mockResolvedValue({ error: null }),
    deleteExpense:    vi.fn().mockResolvedValue({ error: null }),
    deleteCustomer:   vi.fn().mockResolvedValue({ error: null }),
  },
  dbFetchAll: vi.fn().mockResolvedValue({
    vehicles: [], owners: [], bookings: [], commissions: [],
    expenses: [], inquiries: [], drivers: [], notifications: [],
    handovers: [], customers: [],
  }),
}))

vi.mock('../../src/lib/sms', () => ({
  sendSms:      vi.fn(),
  smsTemplates: {
    bookingConfirmation: vi.fn().mockReturnValue(''),
    ownerVehicleBooked:  vi.fn().mockReturnValue(''),
    referralConverted:   vi.fn().mockReturnValue(''),
    adminNewBooking:     vi.fn().mockReturnValue(''),
    paymentReceived:     vi.fn().mockReturnValue(''),
    referralReceived:    vi.fn().mockReturnValue(''),
    ownerExpenseLogged:  vi.fn().mockReturnValue(''),
    adminNewInquiry:     vi.fn().mockReturnValue(''),
    vehicleHandedOver:   vi.fn().mockReturnValue(''),
  },
  ADMIN_PHONE: null,
}))

vi.mock('../../src/store/useToast', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}))

// Mock sampleData so the PNG image import inside it doesn't cause issues
vi.mock('../../src/data/sampleData', () => ({
  sampleData: {
    vehicles: [], owners: [], bookings: [], inquiries: [],
    commissions: [], expenses: [], drivers: [], notifications: [],
  },
}))

// ── Now import the store (after all mocks are declared) ──────────────────────
import { useStore } from '../../src/store/useStore'
import type { Owner, Vehicle, Booking, Commission } from '../../src/types'

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

const EMPTY_STATE = {
  vehicles:      [] as Vehicle[],
  owners:        [] as Owner[],
  bookings:      [] as Booking[],
  commissions:   [] as Commission[],
  expenses:      [],
  inquiries:     [],
  drivers:       [],
  notifications: [],
  handovers:     [],
  customers:     [],
  drafts:        [],
  loaded:        true,
}

function makeOwner(overrides: Partial<Owner> = {}): Owner {
  return {
    id: 'o1', name: 'Test Owner', phone: '0771000001', email: 'owner@test.com',
    commissionRate: 0, totalEarnings: 0, pendingPayout: 0, createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

function makeVehicle(overrides: Partial<Vehicle> = {}): Vehicle {
  return {
    id: 'v1', vehicleNumber: 'WP-TEST-01', brand: 'Toyota', model: 'Prius', year: 2022,
    ownerId: 'o1', dailyRent: 5000, status: 'Available', revenue: 0, rentCount: 0,
    insurance: { provider: 'AIA', policyNumber: 'P001', expiryDate: '2027-01-01', premium: 12000 },
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

function makeBookingInput(overrides: Partial<Booking> = {}): Omit<Booking, 'id' | 'createdAt'> {
  return {
    vehicleId: 'v1', customerId: 'c1', customerName: 'Test Customer',
    customerPhone: '0770000001',
    startDate: '2026-07-01', endDate: '2026-07-05', totalDays: 5,
    totalAmount: 25000, paidAmount: 0, status: 'Confirmed',
    referral: 'Direct',
    ...overrides,
  }
}


// ─────────────────────────────────────────────────────────────────────────────
// Starting with another car until a date (the booked car's start is covered by a stand-in
// that is booked by someone else later) — Swap vehicle → "give X for the first days"
// ─────────────────────────────────────────────────────────────────────────────
import { carNow, legsOf, pendingStartCar, planMoney } from '../../src/lib/exchange'

const at = (d: string) => new Date(d).toISOString()
const st = () => useStore.getState()
const veh = (id: string) => st().vehicles.find((v) => v.id === id)!
const book = (id: string) => st().bookings.find((b) => b.id === id)!
const own = (id: string) => st().owners.find((o) => o.id === id)!

function setup() {
  useStore.setState(EMPTY_STATE)
  useStore.setState({
    owners: [makeOwner({ id: 'oA', name: 'Owner A' }), makeOwner({ id: 'oB', name: 'Owner B' })],
    vehicles: [
      makeVehicle({ id: 'vA', ownerId: 'oA', vehicleNumber: 'CBW-0242', dailyRent: 10000 }),
      makeVehicle({ id: 'vB', ownerId: 'oB', vehicleNumber: 'DAYZ-01', dailyRent: 8000, mileage: 50000 }),
      makeVehicle({ id: 'vC', ownerId: 'oB', vehicleNumber: 'CCC-3333', dailyRent: 7000, mileage: 30000 }),
    ],
  })
  // 10 days in vA at Rs 10,000/day
  const id = st().addBooking(makeBookingInput({
    vehicleId: 'vA', startDate: '2026-07-01', endDate: '2026-07-11', startTime: '09:00', endTime: '09:00', totalDays: 10, totalAmount: 100000,
  }))
  // vB is booked by someone else from 4 July
  const other = st().addBooking(makeBookingInput({
    vehicleId: 'vB', customerName: 'Other', startDate: '2026-07-04', endDate: '2026-07-08', startTime: '09:00', endTime: '09:00', totalDays: 4, totalAmount: 32000,
  }))
  return { id, other }
}
const plan = (id: string, until = '2026-07-03T09:00:00') => st().planStartCar(id, { steps: [{ vehicleId: 'vB', until: at(until) }], reason: 'Booked car not ready', by: 'Staff' })

describe('planStartCar — start with a stand-in, then the booked car', () => {
  it('money: the stand-in earns its daily rent for its days, the booked car the rest of its share', () => {
    const { id } = setup()
    expect(planMoney(book(id), [{ at: at('2026-07-03T09:00:00'), rate: 8000 }])).toMatchObject({ parts: [{ days: 2, revenue: 20000, payout: 16000 }], restDays: 8, toPayout: 80000, company: 4000 })
    expect(plan(id)).toBeNull()
    const b = book(id)
    expect(b.vehicleId).toBe('vA')                       // the booking (and the database's car) stays on the booked car
    expect(pendingStartCar(b)).toMatchObject({ fromVehicleId: 'vB', toVehicleId: 'vA', fromDays: 2, planned: true })
    expect(carNow(b)).toBe('vB')
    expect(legsOf(b).map((l) => [l.vehicleId, l.days, l.payout])).toEqual([['vB', 2, 16000], ['vA', 8, 80000]])
    const comms = st().commissions.filter((c) => c.bookingId === id)
    expect(comms.find((c) => c.vehicleId === 'vB')).toMatchObject({ ownerId: 'oB', totalIncome: 20000, ownerPayout: 16000 })
    expect(comms.find((c) => c.vehicleId === 'vA')).toMatchObject({ totalIncome: 80000, ownerPayout: 80000 })
    expect(own('oB').pendingPayout).toBe(16000 + 32000)
  })

  it('availability: the booked car is free for the first days, the stand-in only until the change', () => {
    const { id } = setup()
    expect(plan(id)).toBeNull()
    expect(st().isVehicleAvailable('vA', '2026-07-01', '2026-07-02', undefined, '10:00', '18:00')).toBe(true)
    expect(st().isVehicleAvailable('vA', '2026-07-05', '2026-07-06', undefined, '10:00', '18:00')).toBe(false)
    expect(st().isVehicleAvailable('vB', '2026-07-02', '2026-07-02', undefined, '10:00', '18:00')).toBe(false)
  })

  it('refuses a change after the stand-in\'s next booking begins, or a booking already on rent', () => {
    const { id } = setup()
    expect(plan(id, '2026-07-05T09:00:00')).toMatch(/not free/)
    st().startBooking(id)
    expect(plan(id)).toMatch(/not started yet/)
  })

  it('pickup hands over the stand-in; the return waits for the change; the change moves the cars', () => {
    const { id } = setup()
    expect(plan(id)).toBeNull()
    st().recordHandover(id, 'pickup', { at: at('2026-07-01T09:00:00'), by: 'Staff', odometer: 50000, fuel: 'Full', items: {} })
    expect(book(id).status).toBe('Ongoing')
    expect(veh('vB').status).toBe('Ongoing')
    expect(veh('vA').status).not.toBe('Ongoing')
    expect(st().handovers.at(-1)).toMatchObject({ vehicleId: 'vB', type: 'delivery' })

    st().recordHandover(id, 'return', { at: at('2026-07-11T09:00:00'), by: 'Staff', odometer: 1, fuel: 'Full', items: {} })
    expect(book(id).status).toBe('Ongoing')               // blocked: change to the booked car first

    expect(st().completeStartCar(id, { at: at('2026-07-03T09:00:00'), by: 'Staff', returned: { odometer: 50400, fuel: '1/2' }, delivered: { odometer: 20000, fuel: 'Full' } })).toBeNull()
    const b = book(id)
    expect(pendingStartCar(b)).toBeUndefined()
    expect(b.exchanges![0]).toMatchObject({ kmDriven: 400, returned: { odometer: 50400 } })
    expect(b.exchanges![0].planned).toBeUndefined()
    expect(b.checklists?.pickup).toMatchObject({ odometer: 20000 })
    expect(carNow(b)).toBe('vA')
    expect(veh('vB')).toMatchObject({ status: 'Available', mileage: 50400 })
    expect(veh('vA').status).toBe('Ongoing')
  })

  it('a change a day late moves the owners\' split with it', () => {
    const { id } = setup()
    expect(plan(id, '2026-07-02T09:00:00')).toBeNull()
    st().startBooking(id)
    expect(st().completeStartCar(id, { at: at('2026-07-03T09:00:00'), by: 'Staff', returned: { odometer: 50400, fuel: '1/2' }, delivered: { odometer: 20000, fuel: 'Full' } })).toBeNull()
    const comms = st().commissions.filter((c) => c.bookingId === id)
    expect(comms.find((c) => c.vehicleId === 'vB')?.ownerPayout).toBe(16000)
    expect(comms.find((c) => c.vehicleId === 'vA')?.ownerPayout).toBe(80000)
  })

  it('removing the start car puts the whole trip back on the booked car', () => {
    const { id } = setup()
    expect(plan(id)).toBeNull()
    expect(st().cancelStartCar(id, 'Staff')).toBeNull()
    const b = book(id)
    expect(b.exchanges ?? []).toHaveLength(0)
    const comms = st().commissions.filter((c) => c.bookingId === id)
    expect(comms.find((c) => c.vehicleId === 'vA')?.ownerPayout).toBe(100000)
    expect(comms.find((c) => c.vehicleId === 'vB')?.ownerPayout).toBe(0)
    expect(own('oB').pendingPayout).toBe(32000)
  })

  it('decide later: stand-in, then a car chosen later, then the booked car — the booked car is free for someone else meanwhile', () => {
    const { id } = setup()
    expect(st().planStartCar(id, { steps: [{ vehicleId: 'vB', until: at('2026-07-03T09:00:00') }, { vehicleId: '', until: at('2026-07-05T09:00:00') }], reason: 'Booked car out', by: 'Staff' })).toBeNull()
    expect(legsOf(book(id)).map((l) => [l.vehicleId, l.days, l.payout])).toEqual([['vB', 2, 16000], ['', 2, 0], ['vA', 6, 60000]])
    // the booked car is free until it comes to this customer
    expect(st().isVehicleAvailable('vA', '2026-07-01', '2026-07-05', undefined, '09:00', '08:00')).toBe(true)
    // the car can't change to an undecided car
    st().startBooking(id)
    expect(st().completeStartCar(id, { at: at('2026-07-03T09:00:00'), by: 'Staff', returned: { odometer: 50300, fuel: 'Full' }, delivered: { odometer: 30000, fuel: 'Full' } })).toMatch(/Choose the car/)
    // choose it: its owner earns its rate for its days
    const gap = book(id).exchanges![1]
    expect(st().assignStartCar(id, gap.id, 'vC', 'Staff')).toBeNull()
    expect(st().commissions.find((c) => c.id === gap.commissionId)).toMatchObject({ vehicleId: 'vC', ownerPayout: 14000 })
    expect(st().completeStartCar(id, { at: at('2026-07-03T09:00:00'), by: 'Staff', returned: { odometer: 50300, fuel: 'Full' }, delivered: { odometer: 30000, fuel: 'Full' } })).toBeNull()
    expect(carNow(book(id))).toBe('vC')
    expect(veh('vC').status).toBe('Ongoing')
    expect(st().completeStartCar(id, { at: at('2026-07-05T09:00:00'), by: 'Staff', returned: { odometer: 30200, fuel: 'Full' }, delivered: { odometer: 20000, fuel: 'Full' } })).toBeNull()
    expect(pendingStartCar(book(id))).toBeUndefined()
    expect(carNow(book(id))).toBe('vA')
    expect(veh('vC').status).toBe('Available')
    expect(veh('vA').status).toBe('Ongoing')
  })
})

describe('moveStartCarDate', () => {
  it('moves a planned change; the owners\' split follows; refuses a time the next car is busy', () => {
    const { id } = setup()
    expect(plan(id, '2026-07-02T09:00:00')).toBeNull()
    const ex = book(id).exchanges![0]
    expect(st().moveStartCarDate(id, ex.id, at('2026-07-03T09:00:00'), 'Staff')).toBeNull()
    expect(book(id).exchanges![0]).toMatchObject({ fromDays: 2, fromPayout: 16000 })
    const comms = st().commissions.filter((c) => c.bookingId === id)
    expect(comms.find((c) => c.vehicleId === 'vA')?.ownerPayout).toBe(80000)
    // vB is booked by someone else from 4 July
    expect(st().moveStartCarDate(id, ex.id, at('2026-07-05T09:00:00'), 'Staff')).toMatch(/not free/)
  })
})

describe('changing the cars of a planned trip', () => {
  it('another stand-in: its owner earns its rate, the first one earns nothing, the history says old → new', () => {
    const { id } = setup()
    expect(plan(id)).toBeNull()
    const ex = book(id).exchanges![0]
    expect(st().assignStartCar(id, ex.id, 'vC', 'Staff')).toBeNull()
    expect(carNow(book(id))).toBe('vC')
    expect(legsOf(book(id)).map((l) => [l.vehicleId, l.days, l.payout])).toEqual([['vC', 2, 14000], ['vA', 8, 80000]])
    expect(st().commissions.find((c) => c.id === ex.commissionId)).toMatchObject({ vehicleId: 'vC', ownerPayout: 14000 })
    expect(book(id).activity!.at(-1)!.text).toMatch(/DAYZ-01\) → .*CCC-3333/)
    // the first stand-in is free again for those days
    expect(st().isVehicleAvailable('vB', '2026-07-01', '2026-07-03', undefined, '09:00', '09:00')).toBe(true)
  })

  it('another booked car, even when the old one is off the road: same price and share, paid to the new owner', () => {
    const { id } = setup()
    expect(plan(id)).toBeNull()
    useStore.setState({ vehicles: st().vehicles.map((v) => (v.id === 'vA' ? { ...v, status: 'Maintenance' as const } : v)) })
    expect(st().changeBookedCar(id, 'vC', 'Staff')).toBeNull()
    const b = book(id)
    expect(b).toMatchObject({ vehicleId: 'vC', totalAmount: 100000 })
    expect(b.exchanges![0]).toMatchObject({ fromVehicleId: 'vB', toVehicleId: 'vC', planned: true })
    expect(legsOf(b).map((l) => [l.vehicleId, l.days, l.payout])).toEqual([['vB', 2, 16000], ['vC', 8, 80000]])
    expect(st().commissions.filter((c) => c.bookingId === id)).toHaveLength(2)
    expect(own('oA').pendingPayout).toBe(0)
    expect(own('oB').pendingPayout).toBe(16000 + 80000 + 32000)
    expect(veh('vA').status).toBe('Maintenance')
    expect(veh('vC').status).toBe('Reserved')
    expect(st().isVehicleAvailable('vC', '2026-07-05', '2026-07-06', undefined, '10:00', '18:00')).toBe(false)
  })

  it('refuses a busy car, the stand-in itself, and the car the customer already has', () => {
    const { id } = setup()
    expect(plan(id)).toBeNull()
    expect(st().changeBookedCar(id, 'vB', 'Staff')).toMatch(/remove the start car/)
    st().addBooking(makeBookingInput({ vehicleId: 'vC', startDate: '2026-07-06', endDate: '2026-07-07', startTime: '09:00', endTime: '09:00', totalDays: 1, totalAmount: 7000 }))
    expect(st().changeBookedCar(id, 'vC', 'Staff')).toMatch(/not free/)
    st().startBooking(id)
    expect(st().assignStartCar(id, book(id).exchanges![0].id, 'vC', 'Staff')).toMatch(/already has/)
  })
})
