import { beforeEach, describe, expect, it } from 'vitest'
import { resetReportLimits, shouldReport } from '../../src/lib/errorReport'

beforeEach(() => resetReportLimits())

describe('error reports', () => {
  it('sends the same problem once a minute at most', () => {
    expect(shouldReport('x is undefined', 0)).toBe(true)
    expect(shouldReport('x is undefined', 30_000)).toBe(false)
    expect(shouldReport('x is undefined', 61_000)).toBe(true)
    expect(shouldReport('another problem', 61_000)).toBe(true)
  })
  it('stops after 30 reports in one session (a loop cannot flood the table)', () => {
    const sent = Array.from({ length: 40 }, (_, i) => shouldReport(`problem ${i}`, 0)).filter(Boolean).length
    expect(sent).toBe(30)
  })
  it('leaves out browser-extension and lost-connection noise', () => {
    expect(shouldReport('ResizeObserver loop completed with undelivered notifications.')).toBe(false)
    expect(shouldReport('Script error.')).toBe(false)
    expect(shouldReport('TypeError: Failed to fetch')).toBe(false)
    expect(shouldReport('Failed to fetch dynamically imported module: /assets/x.js')).toBe(false)
    expect(shouldReport('')).toBe(false)
  })
})
