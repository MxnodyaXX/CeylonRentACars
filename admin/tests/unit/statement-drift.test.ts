import { describe, expect, it } from 'vitest'
import { statementDrift } from '../../src/lib/settlements'
import type { SettlementLine } from '../../src/types'

const line = (id: string, amount: number, kind: SettlementLine['kind'] = 'rental'): SettlementLine =>
  ({ kind, id, label: `Toyota Yaris X CBU-0745 · ${id}`, date: '2026-11-07', amount })

describe("a statement prepared before a booking was corrected", () => {
  it('shows each changed line and what the statement should be now', () => {
    // prepared 10 Nov with the whole Rs 164,000; the Rs 32,000 commission and the discount were added later
    const d = statementDrift([line('c1', 164000)], [line('c1', 132000)])
    expect(d.changed).toEqual([{ line: line('c1', 164000), now: 132000, gone: false }])
    expect(d.delta).toBe(-32000)
    expect(d.netNow).toBe(132000)
  })
  it('a line no longer due counts as 0; a matching statement has no changes', () => {
    // Rs 50,000 rental − Rs 2,000 expense = Rs 48,000 prepared; the rental is no longer due → − Rs 2,000
    const d = statementDrift([line('c1', 50000), line('e1', -2000, 'expense')], [line('e1', -2000, 'expense')])
    expect(d.changed[0]).toMatchObject({ now: 0, gone: true })
    expect(d.netNow).toBe(-2000)
    expect(statementDrift([line('c1', 50000)], [line('c1', 50000)]).changed).toEqual([])
  })
  it('lines that came in later are not counted here (they go into next month)', () => {
    expect(statementDrift([line('c1', 50000)], [line('c1', 50000), line('c2', 20000)]).changed).toEqual([])
  })
})
