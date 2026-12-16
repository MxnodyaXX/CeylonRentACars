import { describe, expect, it } from 'vitest'
import { describeChange, describeGroup, groupChanges } from '../../src/lib/changeStory'
import type { ChangeRow } from '../../src/pages/ChangeLog'

let id = 100
const row = (at: string, old_values: Record<string, unknown>, new_values: Record<string, unknown>, over: Partial<ChangeRow> = {}): ChangeRow => ({
  id: id--, at, table_name: 'bookings', row_key: 'b1', op: 'UPDATE', label: 'Kumari', old_values, new_values,
  by_name: 'Dinithi', by_role: 'staff', undo_of: null, undone_at: null, undone_by: null, ...over,
})
const hist = (...texts: string[]) => texts.map((text) => ({ at: '', by: 'Dinithi', type: 'Note', text }))

describe('Undo changes in plain words', () => {
  it("says what happened with the booking's own History line, not the totals behind it", () => {
    const r = row('2026-12-02T10:00:00Z',
      { status: 'Ongoing', paid_amount: 10000, activity: hist('Created') },
      { status: 'Completed', paid_amount: 15000, activity: hist('Created', 'Rs 5,000 payment by Cash') })
    expect(describeChange(r)).toEqual(['Rs 5,000 payment by Cash', 'Status: Ongoing → Completed'])
  })
  it('without a History line, each field before → after', () => {
    expect(describeChange(row('2026-12-02T10:00:00Z', { status: 'Confirmed' }, { status: 'Cancelled' }))).toEqual(['Status: Confirmed → Cancelled'])
  })
  it('one person completing a rental (many saves within minutes) is one action; a later change is another', () => {
    const rows = [
      row('2026-12-02T10:03:00Z', { activity: hist('a', 'b') }, { activity: hist('a', 'b', 'Rs 5,000 payment by Cash') }),
      row('2026-12-02T10:02:30Z', { activity: hist('a') }, { activity: hist('a', 'Fuel Rs 1,500 added') }),
      row('2026-12-02T10:02:00Z', { status: 'Ongoing', activity: [] }, { status: 'Completed', activity: hist('Vehicle returned — 48,250 km, fuel Full') }),
      row('2026-12-02T09:00:00Z', { status: 'Confirmed' }, { status: 'Ongoing' }),
      row('2026-12-02T10:02:10Z', { name: 'X' }, { name: 'Y' }, { table_name: 'vehicles', row_key: 'v1' }),
    ]
    const g = groupChanges(rows)
    expect(g.map((x) => x.rows.length)).toEqual([3, 1, 1])
    expect(describeGroup(g[0])).toEqual(['Vehicle returned — 48,250 km, fuel Full', 'Status: Ongoing → Completed', 'Fuel Rs 1,500 added', 'Rs 5,000 payment by Cash'])
  })
  it('a charge waived a couple of minutes after the pickup is its own action', () => {
    const g = groupChanges([
      row('2026-12-15T13:47:00Z', { activity: hist('a') }, { activity: hist('a', 'Driver Rs 5,000 waived') }),
      row('2026-12-15T13:45:05Z', { activity: [] }, { activity: hist('Rs 35,000 payment by Cash') }),
      row('2026-12-15T13:45:00Z', { status: 'Confirmed' }, { status: 'Ongoing' }),
    ])
    expect(g.map((x) => x.rows.length)).toEqual([1, 2])
    expect(describeGroup(g[0])).toEqual(['Driver Rs 5,000 waived'])
  })
  it('different people are never grouped together', () => {
    const g = groupChanges([row('2026-12-02T10:01:00Z', { status: 'A' }, { status: 'B' }), row('2026-12-02T10:00:00Z', { status: 'X' }, { status: 'A' }, { by_name: 'Kavindi' })])
    expect(g).toHaveLength(2)
  })
})
