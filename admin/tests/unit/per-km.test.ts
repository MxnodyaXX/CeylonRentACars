import { describe, it, expect } from 'vitest'
import { isPerKm, perKmFields, rateText } from '../../src/lib/perKm'

describe('cars charged per km (electric)', () => {
  it('a per-km car: no daily rent, no free km, a rate per km', () => {
    expect(isPerKm(perKmFields(120))).toBe(true)
    expect(rateText({ ...perKmFields(120) })).toBe('Rs 120 / km')
    expect(rateText({ ...perKmFields(120) }, true)).toBe('Rs 120/km')
  })
  it('ordinary cars are not, and a car with no km terms set (free km default 100) is not', () => {
    expect(isPerKm({ dailyRent: 9000, includedKmPerDay: 100, extraKmRate: 50 })).toBe(false)
    expect(isPerKm({ dailyRent: 0, extraKmRate: 50 })).toBe(false)
    expect(isPerKm({ dailyRent: 0, includedKmPerDay: 0, extraKmRate: 0 })).toBe(false)
    expect(isPerKm(undefined)).toBe(false)
    expect(rateText({ dailyRent: 9000, includedKmPerDay: 100, extraKmRate: 50 })).toBe('Rs 9,000 / day')
  })
})
