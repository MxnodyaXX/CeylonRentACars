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
    updateHandover:   vi.fn().mockResolvedValue({ error: null }),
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
// Correcting the km of a car change already done (typed in late or wrong), and recording a
// planned change that was never done on a rental already back
// ─────────────────────────────────────────────────────────────────────────────
import { pendingStartCar } from '../../src/lib/exchange'

const at = (d: string) => new Date(d).toISOString()
const st = () => useStore.getState()
const veh = (id: string) => st().vehicles.find((v) => v.id === id)!
const book = (id: string) => st().bookings.find((b) => b.id === id)!

function setup() {
  useStore.setState(EMPTY_STATE)
  useStore.setState({
    owners: [makeOwner({ id: 'oA', name: 'Owner A' }), makeOwner({ id: 'oB', name: 'Owner B' })],
    vehicles: [
      makeVehicle({ id: 'vA', ownerId: 'oA', vehicleNumber: 'CBW-0242', dailyRent: 10000 }),
      makeVehicle({ id: 'vB', ownerId: 'oB', vehicleNumber: 'DAYZ-01', dailyRent: 8000, mileage: 50000 }),
    ],
  })
  const id = st().addBooking(makeBookingInput({
    vehicleId: 'vA', startDate: '2026-07-01', endDate: '2026-07-11', startTime: '09:00', endTime: '09:00', totalDays: 10, totalAmount: 100000,
  }))
  expect(st().planStartCar(id, { steps: [{ vehicleId: 'vB', until: at('2026-07-03T09:00:00') }], reason: 'Booked car not ready', by: 'Staff' })).toBeNull()
  st().recordHandover(id, 'pickup', { at: at('2026-07-01T09:00:00'), by: 'Staff', odometer: 50000, fuel: 'Full', items: {} })
  return id
}
const change = (id: string) => st().completeStartCar(id, { at: at('2026-07-03T09:00:00'), by: 'Staff', returned: { odometer: 0, fuel: 'Full' }, delivered: { odometer: 0, fuel: 'Full' } })

describe('correctExchangeKm', () => {
  it('fixes both cars\' readings; the km driven, the next car\'s start, the handover records and mileage follow', () => {
    const id = setup()
    expect(change(id)).toBeNull()
    const ex = book(id).exchanges![0]
    expect(st().correctExchangeKm(id, ex.id, { by: 'Staff', reason: 'Not recorded at the change', startKm: 50010, returned: { odometer: 50450, fuel: '1/2' }, delivered: { odometer: 20005, fuel: 'Full' } })).toBeNull()
    const b = book(id)
    expect(b.exchanges![0]).toMatchObject({ pickup: { odometer: 50010 }, returned: { odometer: 50450, fuel: '1/2' }, delivered: { odometer: 20005 }, kmDriven: 440 })
    expect(b.checklists?.pickup).toMatchObject({ odometer: 20005 })        // the booked car starts there
    expect(b.activity!.at(-1)!.text).toMatch(/Km corrected .*DAYZ-01 at pickup 50,000 km → 50,010 km; DAYZ-01 back not recorded, fuel Full → 50,450 km, fuel 1\/2; CBW-0242 given not recorded, fuel Full → 20,005 km, fuel Full — Not recorded at the change/)
    const hs = st().handovers.filter((h) => h.bookingId === id)
    expect(hs.find((h) => h.vehicleId === 'vB' && h.type === 'delivery')?.mileage).toBe(50010)
    expect(hs.find((h) => h.vehicleId === 'vB' && h.type === 'return')).toMatchObject({ mileage: 50450, fuelLevel: '1/2' })
    expect(hs.find((h) => h.vehicleId === 'vA' && h.type === 'delivery')?.mileage).toBe(20005)
    expect(veh('vB').mileage).toBe(50450)
    expect(veh('vA').mileage).toBe(20005)
  })

  it('refuses without a reason, a return below the start, a change not done yet, or nothing changed', () => {
    const id = setup()
    const planned = book(id).exchanges![0]
    const x = { by: 'Staff', reason: 'Late', returned: { odometer: 50400, fuel: 'Full' }, delivered: { odometer: 20000, fuel: 'Full' } }
    expect(st().correctExchangeKm(id, planned.id, x)).toMatch(/not done yet/)
    expect(change(id)).toBeNull()
    const ex = book(id).exchanges![0]
    expect(st().correctExchangeKm(id, ex.id, { ...x, reason: ' ' })).toMatch(/why/)
    expect(st().correctExchangeKm(id, ex.id, { ...x, returned: { odometer: 49000, fuel: 'Full' } })).toMatch(/can't come back at less/)
    expect(st().correctExchangeKm(id, ex.id, x)).toBeNull()
    expect(st().correctExchangeKm(id, ex.id, x)).toMatch(/Nothing was changed/)
  })

  it('a later change: the next car\'s start is kept on that change, and its km driven follow', () => {
    const id = setup()
    expect(st().completeStartCar(id, { at: at('2026-07-03T09:00:00'), by: 'Staff', returned: { odometer: 50400, fuel: 'Full' }, delivered: { odometer: 20000, fuel: 'Full' } })).toBeNull()
    // a second change by hand: the customer's start-car change is followed by a done exchange on top
    const b0 = book(id)
    const second = { ...b0.exchanges![0], id: 'x2', at: at('2026-07-06T09:00:00'), fromVehicleId: 'vA', toVehicleId: 'vB',
      pickup: { at: at('2026-07-03T09:00:00'), by: 'Staff', odometer: 20000, fuel: 'Full', items: {} }, returned: { odometer: 20300, fuel: 'Full' }, delivered: { odometer: 50400, fuel: 'Full' }, kmDriven: 300 }
    useStore.setState({ bookings: st().bookings.map((b) => (b.id === id ? { ...b, exchanges: [...b.exchanges!, second] } : b)) })
    const pickupBefore = book(id).checklists?.pickup
    expect(st().correctExchangeKm(id, b0.exchanges![0].id, { by: 'Staff', reason: 'Typo', returned: { odometer: 50400, fuel: 'Full' }, delivered: { odometer: 20050, fuel: 'Full' } })).toBeNull()
    const b = book(id)
    expect(b.exchanges![1]).toMatchObject({ pickup: { odometer: 20050 }, kmDriven: 250 })
    expect(b.checklists?.pickup).toEqual(pickupBefore)                      // the current car's start is not this one
  })
})

describe('completeStartCar on a rental already back', () => {
  it('records a planned change that was never done, without moving the cars\' status', () => {
    const id = setup()
    useStore.setState({
      bookings: st().bookings.map((b) => (b.id === id ? { ...b, status: 'Completed' as const } : b)),
      vehicles: st().vehicles.map((v) => ({ ...v, status: 'Available' as const })),
    })
    expect(st().completeStartCar(id, { at: at('2026-07-03T09:00:00'), by: 'Staff', returned: { odometer: 50400, fuel: '1/2' }, delivered: { odometer: 20000, fuel: 'Full' } })).toBeNull()
    const b = book(id)
    expect(pendingStartCar(b)).toBeUndefined()
    expect(b.exchanges![0]).toMatchObject({ kmDriven: 400, returned: { odometer: 50400 }, delivered: { odometer: 20000 } })
    expect(veh('vA').status).toBe('Available')
    expect(veh('vB').status).toBe('Available')
  })
})
