import { describe, it, expect, beforeEach, vi } from 'vitest'

// ── Mock all external side-effects BEFORE importing the store ────────────────
// (vitest hoists vi.mock() calls to the top of the module automatically)

vi.mock('../../src/lib/supabase', () => ({
  supabaseEnabled: true,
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
    updateBooking:    vi.fn(),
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
// Planning the cars of several bookings together (Booking → Plan cars)
// ─────────────────────────────────────────────────────────────────────────────
import { carNow, legsOf } from '../../src/lib/exchange'
import { currentParts, firstBookedCar, freedCars, planProblems, writeOrder } from '../../src/lib/carPlan'
import { db } from '../../src/lib/db'
import { rangesOverlap, bookingStartMs, bookingEndMs } from '../../src/lib/availability'

const at = (d: string) => new Date(d).toISOString()
const st = () => useStore.getState()
const book = (id: string) => st().bookings.find((b) => b.id === id)!
const veh = (id: string) => st().vehicles.find((v) => v.id === id)!
const D17 = at('2026-12-17T14:00:00')

/** A database that refuses one car on two bookings at once, like SQL 44 */
let rows: Record<string, Booking> = {}
let refuse = ''
let writes: string[] = []
beforeEach(() => {
  refuse = ''; writes = []
  vi.mocked(db.updateBooking).mockImplementation((async (id: string, u: Partial<Booking>) => {
    const next = { ...rows[id], ...u }
    const held = (b: Booking) => ({ v: b.vehicleId, from: b.exchanges?.length ? new Date(b.exchanges.at(-1)!.at).getTime() : bookingStartMs(b), to: bookingEndMs(b) })
    const n = held(next)
    const clash = Object.values(rows).find((r) => { const h = held(r); return r.id !== id && n.v && h.v === n.v && rangesOverlap(n.from, n.to, h.from, h.to) })
    if (clash || refuse === id) return { error: { message: `DOUBLE_BOOKING: already booked for ${clash?.customerName ?? 'someone'}` } }
    rows[id] = next; writes.push(id)
    return { error: null }
  }) as never)
})

const mk = (id: string, vehicleId: string, startDate: string, endDate: string, days: number, o: Partial<Booking> = {}): Booking => ({
  ...makeBookingInput({ vehicleId, startDate, endDate, startTime: '14:00', endTime: '14:00', totalDays: days, totalAmount: days * 10000, customerName: id, ...o }),
  id, createdAt: '2026-12-01T00:00:00Z',
} as Booking)
const planned = (id: string, from: string, to: string, when: string, days: number, rate: number) => ({
  id, at: when, by: 'S', fromVehicleId: from, toVehicleId: to, fromDays: days, fromRevenue: days * 10000, fromPayout: days * rate, toRate: 10000, rate,
  commissionId: 'c-' + id, reason: 'x', planned: true, returned: { odometer: 0, fuel: '' }, delivered: { odometer: 0, fuel: '' },
})

function setup(bookings: Booking[]) {
  const comm = (b: Booking): Commission[] => legsOf(b).map((l) => ({
    id: l.commissionId ?? 'main-' + b.id, bookingId: b.id, vehicleId: l.vehicleId, ownerId: 'o-' + l.vehicleId, referral: 'Direct', totalIncome: l.revenue,
    commissionRate: 0, commissionAmount: 0, ownerPayout: l.payout, coordinatorFee: 0, status: 'Pending', createdAt: '2026-12-01T00:00:00Z' } as Commission))
  const cars = [['wagon', 8000], ['days', 7000], ['raize', 10000], ['spacia', 9000]] as const
  useStore.setState({ ...EMPTY_STATE,
    vehicles: cars.map(([id, r]) => makeVehicle({ id, vehicleNumber: id.toUpperCase(), ownerId: 'o-' + id, dailyRent: r, status: 'Reserved' })),
    owners: cars.map(([id]) => makeOwner({ id: 'o-' + id, name: id })),
    bookings, commissions: bookings.flatMap(comm) })
  rows = Object.fromEntries(bookings.map((b) => [b.id, b]))
}

/** The real case: VHSA starts in the Wagon R until the Raize is back; 29XP has the Dayz; W58M is out in the Spacia */
const real = () => setup([
  mk('VHSA', 'raize', '2026-12-14', '2026-12-24', 10, { exchanges: [planned('e1', 'wagon', 'raize', D17, 3, 8000)] }),
  mk('29XP', 'days', '2026-12-16', '2026-12-26', 10),
  mk('W58M', 'spacia', '2026-12-14', '2026-12-24', 10, { status: 'Ongoing' }),
])
const CHAIN = [
  { bookingId: 'VHSA', parts: [{ vehicleId: 'days', until: D17 }, { vehicleId: 'raize' }] },
  { bookingId: '29XP', parts: [{ vehicleId: 'wagon', until: D17 }, { vehicleId: 'days' }] },
  { bookingId: 'W58M', parts: [{ vehicleId: 'spacia', until: D17 }, { vehicleId: 'wagon' }] },
]
const go = (plans = CHAIN) => st().planCars(plans, { by: 'Staff', reason: 'Raize back on the 17th' })

describe('planCars — several bookings at once', () => {
  it('one booking alone is stopped by the car the other one holds; together they fit', async () => {
    real()
    const o = { bookings: st().bookings, vehicles: st().vehicles, no: (b: Booking) => b.id }
    expect(planProblems([CHAIN[1]], o)[0]).toMatchObject({ kind: 'busy', other: { id: 'VHSA' } })
    expect(planProblems([CHAIN[0]], o)[0]).toMatchObject({ kind: 'busy', other: { id: '29XP' } })
    expect(planProblems(CHAIN, o)).toEqual([])
    expect(freedCars(CHAIN, st().bookings)).toEqual([{ vehicleId: 'spacia', fromMs: new Date(D17).getTime() }])
  })

  it('saves the whole chain: cars, money and history; the prices stay', async () => {
    real()
    expect(await go()).toBeNull()
    expect(legsOf(book('VHSA')).map((l) => [l.vehicleId, l.days, l.payout])).toEqual([['days', 3, 21000], ['raize', 7, 70000]])
    expect(legsOf(book('29XP')).map((l) => [l.vehicleId, l.days, l.payout])).toEqual([['wagon', 1, 8000], ['days', 9, 90000]])
    // the car the customer has keeps its agreed daily share; its replacement earns its own rent
    expect(legsOf(book('W58M')).map((l) => [l.vehicleId, l.days, l.payout])).toEqual([['spacia', 3, 30000], ['wagon', 7, 56000]])
    expect(carNow(book('W58M'))).toBe('spacia')
    expect(st().bookings.map((b) => b.totalAmount)).toEqual([100000, 100000, 100000])
    for (const b of st().bookings) {
      const c = st().commissions.filter((x) => x.bookingId === b.id)
      for (const l of legsOf(b)) expect(c.find((x) => x.vehicleId === l.vehicleId && x.ownerPayout === l.payout)).toBeTruthy()
      expect(c.reduce((n, x) => n + x.ownerPayout, 0)).toBe(legsOf(b).reduce((n, l) => n + l.payout, 0))
    }
    expect(st().owners.find((o) => o.id === 'o-wagon')!.pendingPayout).toBe(64000)
    expect(book('W58M').activity!.at(-1)!.text).toMatch(/SPACIA.*until .*then.*WAGON.*Planned together with/)
    expect(rows['29XP'].exchanges![0].fromVehicleId).toBe('wagon')
    expect(st().isVehicleAvailable('spacia', '2026-12-18', '2026-12-20')).toBe(true)
  })

  it('the day itself: each customer changes car with the usual "Change car"', async () => {
    real()
    await go()
    expect(st().completeStartCar('W58M', { at: D17, by: 'S', returned: { odometer: 10, fuel: 'Full' }, delivered: { odometer: 5, fuel: 'Full' } })).toBeNull()
    expect(carNow(book('W58M'))).toBe('wagon')
    expect(veh('spacia').status).toBe('Available')
    expect(veh('wagon').status).toBe('Ongoing')
    // planning again keeps the finished part
    expect(await st().planCars([{ bookingId: 'W58M', parts: [{ vehicleId: 'wagon', until: at('2026-12-20T14:00:00') }, { vehicleId: 'spacia' }] }], { by: 'S', reason: 'back' })).toBeNull()
    expect(legsOf(book('W58M')).map((l) => [l.vehicleId, l.days, l.payout])).toEqual([['spacia', 3, 30000], ['wagon', 3, 24000], ['spacia', 4, 36000]])
  })

  it('if the database refuses one, the others are put back and nothing changes here', async () => {
    real()
    const before = JSON.stringify(rows), here = JSON.stringify(st().bookings)
    refuse = 'W58M'
    expect(await go()).toMatch(/Not saved: already booked.*No booking was changed/)
    const strip = (x: string) => JSON.parse(x.replace(/"activity":\[\],?/g, '').replace(/"exchanges":\[\],?/g, '').replace(/,}/g, '}'))
    expect(strip(JSON.stringify(rows))).toEqual(strip(before))
    expect(JSON.stringify(st().bookings)).toBe(here)
  })

  it('two bookings trade cars for the whole trip', async () => {
    setup([mk('A', 'wagon', '2026-12-20', '2026-12-25', 5), mk('B', 'days', '2026-12-20', '2026-12-25', 5)])
    expect(writeOrder([{ before: book('A'), after: { ...book('A'), vehicleId: 'days' } }, { before: book('B'), after: { ...book('B'), vehicleId: 'wagon' } }]).letGo).toHaveLength(1)
    expect(await go([{ bookingId: 'A', parts: [{ vehicleId: 'days' }] }, { bookingId: 'B', parts: [{ vehicleId: 'wagon' }] }])).toBeNull()
    expect([rows.A.vehicleId, rows.B.vehicleId]).toEqual(['days', 'wagon'])
    expect([book('A').vehicleId, book('B').vehicleId]).toEqual(['days', 'wagon'])
    // a refusal half way through a trade also goes back
    refuse = 'B'
    expect(await go([{ bookingId: 'A', parts: [{ vehicleId: 'wagon' }] }, { bookingId: 'B', parts: [{ vehicleId: 'days' }] }])).toMatch(/Not saved/)
    expect([rows.A.vehicleId, rows.B.vehicleId]).toEqual(['days', 'wagon'])
  })

  it('taking the plan away puts the whole trip on one car, and the money with it', async () => {
    real()
    expect(await go([{ bookingId: 'VHSA', parts: [{ vehicleId: 'wagon' }] }])).toBeNull()
    expect(book('VHSA').exchanges).toEqual([])
    const c = st().commissions.filter((x) => x.bookingId === 'VHSA')
    expect(c.reduce((n, x) => n + x.ownerPayout, 0)).toBe(100000)
    expect(currentParts(book('VHSA'))).toEqual([{ vehicleId: 'wagon' }])
  })

  it('refuses: the car of a customer already on the road, a paid owner, bad dates, a car out of use', async () => {
    real()
    expect(await go([{ bookingId: 'W58M', parts: [{ vehicleId: 'raize' }] }])).toMatch(/already has/)
    expect(await go([{ bookingId: '29XP', parts: [{ vehicleId: 'spacia', until: at('2026-12-30T14:00:00') }, { vehicleId: 'days' }] }])).toMatch(/must be/)
    useStore.setState({ vehicles: st().vehicles.map((v) => (v.id === 'wagon' ? { ...v, status: 'Maintenance' as const } : v)) })
    expect(await go()).toMatch(/29XP: .*maintenance/i)
    real()
    useStore.setState({ commissions: st().commissions.map((c) => (c.id === 'main-W58M' ? { ...c, status: 'Paid' as const } : c)) })
    expect(await go()).toMatch(/marked paid/)
    expect(writes).toEqual([])
  })

  it('remembers the car the customer first booked, after swaps and plans', async () => {
    real()
    const first = (id: string) => firstBookedCar(book(id), st().vehicles)
    expect(first('W58M')).toBe('Toyota Prius (SPACIA)')
    expect(await go()).toBeNull()
    expect([first('VHSA'), first('29XP'), first('W58M')]).toEqual(['Toyota Prius (RAIZE)', 'Toyota Prius (DAYS)', 'Toyota Prius (SPACIA)'])
    expect(await go([{ bookingId: '29XP', parts: [{ vehicleId: 'spacia', until: at('2026-12-27T14:00:00') }, { vehicleId: 'days' }] }])).toMatch(/must be/)
    // the swap and the correction form write "Vehicle: old → new"
    const b = { ...book('29XP'), activity: [{ at: at('2026-12-02T10:00:00'), by: 'S', type: 'Edited' as const, text: 'Phone: 1 → 2; Vehicle: Old Name (WAGON) → Toyota Prius (DAYS) — asked' }, ...book('29XP').activity!] }
    expect(firstBookedCar(b, st().vehicles)).toBe('Toyota Prius (WAGON)')
  })
})
