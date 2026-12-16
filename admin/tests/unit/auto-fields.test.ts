import { describe, expect, it } from 'vitest'
import { findFields, withoutOverlap, type PdfTextPage } from '../../src/lib/autoFields'
import { FIELDS, agreementValues } from '../../src/lib/agreementTemplate'
import type { Booking, Vehicle } from '../../src/types'

/** lines as [baseline, [x, text]…]; a character is 1.93 mm wide */
const page = (...lines: [number, ...[number, string][]][]): PdfTextPage => ({ w: 210, h: 297,
  words: lines.flatMap(([y, ...ws]) => ws.map(([x, s]) => ({ s, x, y, w: s.length * 1.93 }))) })
let n = 0
const id = () => 'f' + ++n

const p1 = page(
  [58, [116, 'this'], [125, '____'], [133, 'day'], [140, 'of'], [144, '__________'], [164, '20___'], [175, 'between:']],
  [79, [18, '✧'], [24, 'Telephone'], [77, ':'], [82, '+94'], [88, '77']],
  [129, [18, '✧'], [24, 'Client'], [34, '(Renter)'], [77, ':']],
  [151, [18, '✧'], [24, 'Telephone'], [77, ':']],
  [200, [18, '✧'], [24, 'Chassis/Engine'], [49, 'No'], [77, ':']],
  [223, [18, '✧'], [24, 'Rental'], [35, 'Type'], [77, ':'], [82, '☐'], [87, 'Short'], [96, 'Term'], [108, '☐'], [113, 'Long'], [121, 'Term']],
  [230, [18, '✧'], [24, 'From'], [77, ':'], [82, '__________________'], [118, 'Time:'], [128, '_______']],
)
const p2 = page(
  [74, [24, 'Lessee'], [35, 'Signature'], [77, ':']],
  [102, [24, 'For'], [30, 'BS'], [35, 'Motors'], [47, '(Lessor)'], [77, ':']],
  [270, [24, 'Lessee'], [35, 'Signature'], [83, ':'], [88, '______________________'], [132, 'Date:'], [141, '__________']],
  [280, [24, 'BS'], [29, 'Motors'], [41, 'Representative'], [83, ':'], [88, '______________________'], [132, 'Date:'], [141, '__________']],
)

describe('Fill in the fields (agreement PDF)', () => {
  const { elements, unknown } = findFields([p1, p2], id)
  const on = (pg: number) => elements.filter((e) => e.page === pg).map((e) => e.text ?? `${e.kind}:${e.field}${e.equals ? '=' + e.equals : ''}`)
  it('puts the right field on each blank, and leaves filled and unknown ones alone', () => {
    expect(on(0)).toEqual(['{{agreementDay}}', '{{agreementMonth}}', '{{agreementYear}}', '{{customerName}}', '{{mobile}}',
      'check:termType=Short Term', 'check:termType=Long Term', '{{pickupDate}}', '{{pickupTime}}'])
    expect(unknown).toEqual(['chassis/engine no', 'bs motors representative'])
  })
  it("the return's signature is its own; the company's is never put on the return", () => {
    expect(on(1)).toEqual(['signature:pickup', 'signature:company', 'signature:return', '{{returnedOn}}', '{{returnedOn}}'])
  })
  it('every field it uses exists', () => {
    const keys = new Set(FIELDS.map((f) => f.key))
    elements.filter((e) => e.text).forEach((e) => expect(keys.has(e.text!.slice(2, -2))).toBe(true))
  })
  it('pressing it again adds nothing', () => {
    expect(withoutOverlap(findFields([p1, p2], id).elements, elements)).toEqual([])
    expect(withoutOverlap(elements, elements.slice(1))).toHaveLength(1)
  })
})

describe('the new agreement fields', () => {
  const b = { id: 'b1', createdAt: '2026-12-01T08:00:00Z', customerName: 'A', customerPhone: '1', startDate: '2026-12-01', endDate: '2026-12-06', totalDays: 5, totalAmount: 42500,
    paidAmount: 0, status: 'Ongoing', payments: [], depositType: 'cash', depositAmount: 15000, agreement: { depositRequired: 50000 },
    checklists: { pickup: { at: '2026-12-01T10:00:00', by: 'x', odometer: 1000, fuel: 'Full', items: {} } } } as unknown as Booking
  const v = (x: Booking) => agreementValues(x, {} as Vehicle, { staff: 'x' })
  it('date of the handover, the whole agreed deposit, nothing about the return before it', () => {
    expect(v(b)).toMatchObject({ agreementDay: '1st', agreementMonth: 'December', agreementYear: '26', rateAmount: '8,500 a day', depositAgreed: '50,000', termType: 'Short Term',
      kmDriven: '', returnCondition: '', returnedOn: '' })
  })
  it('after the return: km, and Good only with no damage noted', () => {
    const back = (damage?: string) => ({ ...b, checklists: { ...b.checklists, return: { at: '2026-12-06T10:00:00', by: 'x', odometer: 1720, fuel: 'Full', items: {}, damage } } }) as unknown as Booking
    expect(v(back())).toMatchObject({ kmDriven: '720', returnCondition: 'Good', returnedOn: '6 Dec 2026' })
    expect(v(back('Scratch')).returnCondition).not.toBe('Good')
  })
})
