import { describe, it, expect } from 'vitest'
import { FONTS, agreementHtml, agreementValues, chargeRows, flowArea, invoiceTableHtml, rentalRows, summaryRows, summaryTableHtml, zoneBox, type AgreementTemplate, type TplElement } from '../../src/lib/agreementTemplate'
import type { Booking, Vehicle } from '../../src/types'

const vehicle = { id: 'v1', brand: 'Toyota', model: 'Yaris', vehicleNumber: 'CBU-0745', dailyRent: 7500, extraKmRate: 65, includedKmPerDay: 100 } as unknown as Vehicle
// like the sample invoice: 12 days × 7,500, a driver fee, a 50,000 cash deposit and a 10,000 advance
const booking = {
  id: 'abcd1234wxyz', createdAt: '2026-12-10T08:00:00Z', vehicleId: 'v1', customerName: 'Virain', customerPhone: '0766547888',
  startDate: '2026-12-16', endDate: '2026-12-28', totalDays: 12, totalAmount: 90000, priceMode: 'standard', standardRate: 7500,
  paidAmount: 0, advanceAmount: 10000, extraCharges: 3000, discount: 0, status: 'Active',
  depositType: 'cash', depositAmount: 50000,
  charges: [{ id: 'c1', kind: 'Driver fee', amount: 3000, date: '2026-12-16', note: 'Up & down', status: 'Charged', by: 'A', at: '2026-12-16T08:00:00Z' }],
  payments: [
    { id: 'p1', at: '2026-12-10T08:00:00Z', kind: 'Advance', amount: 10000, method: 'Bank transfer', by: 'A' },
    { id: 'p2', at: '2026-12-16T08:00:00Z', kind: 'Deposit received', amount: 50000, method: 'Cash', by: 'A' },
  ],
} as unknown as Booking

const table = (kind: TplElement['kind'], extra: Partial<TplElement> = {}): TplElement => ({ id: 't', page: 0, kind, x: 0, y: 0, w: 180, h: 30, ...extra })

describe('invoice — rental days table', () => {
  it('days × the rate', () => {
    expect(rentalRows(booking)).toEqual([{ desc: '', qty: '12 Days', rate: 7500, amount: 90000 }])
    const html = invoiceTableHtml(table('rentalTable'), JSON.stringify({ rows: rentalRows(booking) }))
    for (const s of ['Description', 'Rate (Per Day)', 'Car Rental Charges', '12 Days', '7,500.00', '90,000.00']) expect(html).toContain(s)
  })
  it('a part day on its own line, adding up to the rent', () => {
    const rows = rentalRows({ ...booking, totalDays: 3, totalAmount: 16000, partDayAmount: 4000 } as Booking)
    expect(rows.map((r) => [r.desc, r.qty, r.rate, r.amount])).toEqual([['', '2 Days', 6000, 12000], ['Part day', '1 Day', 4000, 4000]])
  })
  it('months show the monthly rate', () => {
    const b = { ...booking, rentalType: 'Monthly', rentalUnits: 2, unitRate: 75000, totalAmount: 150000, totalDays: 60 } as Booking
    expect(rentalRows(b)).toEqual([{ desc: '', qty: '2 Months', rate: 75000, unit: 'month', amount: 150000 }])
    expect(invoiceTableHtml(table('rentalTable'), JSON.stringify({ rows: rentalRows(b) }))).toContain('75,000.00 / month')
  })
  it('the wording and headings can be changed', () => {
    const html = invoiceTableHtml(table('rentalTable', { text: 'Toyota Yaris hire', cols: ['Item', 'Days', 'Per day', 'LKR'] }), JSON.stringify({ rows: rentalRows(booking) }))
    expect(html).toContain('Toyota Yaris hire'); expect(html).toContain('Per day'); expect(html).not.toContain('Rate (Per Day)')
  })
})

describe('invoice — charges & deductions table', () => {
  it('charges, the deposit, then the advance taken off', () => {
    expect(chargeRows(booking, vehicle).map((r) => [r.desc, r.type, r.amount])).toEqual([
      ['Driver fee (Up & down)', 'Charge', 3000],
      ['Security Deposit (Refundable)', 'Deposit', 50000],
      ['Advance Payment (Already Received)', 'Deduction', -10000],
    ])
    const html = invoiceTableHtml(table('chargesTable'), JSON.stringify({ rows: chargeRows(booking, vehicle) }))
    expect(html).toContain('(10,000.00)'); expect(html).toContain('50,000.00'); expect(html).toContain('>3<')
  })
  it('the deposit and payment lines can be left off', () => {
    const html = invoiceTableHtml(table('chargesTable', { showDeposit: false, showPayments: false }), JSON.stringify({ rows: chargeRows(booking, vehicle) }))
    expect(html).not.toContain('Security Deposit'); expect(html).not.toContain('Advance Payment'); expect(html).toContain('Driver fee')
  })
  it('a discount is a deduction', () => {
    expect(chargeRows({ ...booking, discount: 2000 } as Booking, vehicle).find((r) => r.desc === 'Discount')).toMatchObject({ type: 'Deduction', amount: -2000 })
  })
})

describe('invoice — payment summary table', () => {
  it('total, less the advance, payable, the deposit, payable after the deposit', () => {
    expect(summaryRows(booking, vehicle)).toEqual([
      { key: 'total', amount: 93000 }, { key: 'advance', amount: -10000 }, { key: 'payable', amount: 83000 },
      { key: 'deposit', amount: 50000 }, { key: 'final', amount: 33000 },
    ])
    const html = summaryTableHtml(table('summaryTable', { text: 'Rs. ' }), JSON.stringify({ rows: summaryRows(booking, vehicle) }))
    for (const s of ['Total Charges', 'Rs. 93,000.00', '(Rs. 10,000.00)', 'Amount Payable (Excl. Deposit)', 'Rs. 50,000.00', 'Payable After Security Deposit', 'Rs. 33,000.00', '#d03b3b'])
      expect(html).toContain(s)
  })
  it('the deposit we hold comes off the balance: 315,000 − 50,000 = 265,000; a bigger deposit = we give back the difference', () => {
    const big = { ...booking, totalAmount: 312000, charges: booking.charges, advanceAmount: 0, payments: [booking.payments![1]] } as unknown as Booking
    expect(summaryRows(big, vehicle).slice(-2)).toEqual([{ key: 'deposit', amount: 50000 }, { key: 'final', amount: 265000 }])
    expect(agreementValues(big, vehicle, { staff: 'IT' }).payableAfterDeposit).toBe('265,000.00')
    const small = { ...booking, totalAmount: 20000, totalDays: 2 } as unknown as Booking   // 23,000 − 10,000 advance = 13,000 owed, 50,000 held
    expect(summaryRows(small, vehicle).at(-1)).toEqual({ key: 'refund', amount: 37000 })
    expect(summaryRows(small, vehicle).map((r) => r.key)).not.toContain('final')
    expect(summaryTableHtml(table('summaryTable'), JSON.stringify({ rows: summaryRows(small, vehicle) }))).toContain('Amount Receivable (To Customer)')
    expect(agreementValues(small, vehicle, { staff: 'IT' }).amountReceivable).toBe('37,000.00')
    expect(agreementValues(big, vehicle, { staff: 'IT' }).amountReceivable).toBe('0.00')
    expect(agreementValues(small, vehicle, { staff: 'IT' }).payableAfterDeposit).toBe('0.00')
    const returned = { ...booking, depositReturned: 50000 } as unknown as Booking
    expect(summaryRows(returned, vehicle).at(-2)).toEqual({ key: 'deposit', amount: 50000 })   // the invoice settles the whole deposit, even once it's handed back
    expect(summaryRows(returned, vehicle).at(-1)).toEqual({ key: 'final', amount: 33000 })
  })
  it('deposit money used for the bill is not "paid": paid = all paid − advance − deposit used, and it shows under the deposit', () => {
    // bill 93,000: 10,000 advance, 49,700 paid at handover, 50,000 deposit of which 33,300 paid the rest of the bill
    const used = { ...booking, paidAmount: 49700 + 33300, depositDeduction: 33300, payments: [...booking.payments!,
      { id: 'p3', at: '2026-12-28T08:00:00Z', kind: 'Payment', amount: 49700, method: 'Cash', by: 'A' },
      { id: 'p4', at: '2026-12-28T09:00:00Z', kind: 'Payment', amount: 33300, method: 'Security deposit', by: 'A' }] } as unknown as Booking
    expect(summaryRows(used, vehicle)).toEqual([
      { key: 'total', amount: 93000 }, { key: 'advance', amount: -10000 }, { key: 'paid', amount: -49700 }, { key: 'payable', amount: 33300 },
      { key: 'deposit', amount: 50000 }, { key: 'refund', amount: 16700 },
    ])
    expect(agreementValues(used, vehicle, { staff: 'IT' })).toMatchObject({ amountPayable: '33,300.00', amountReceivable: '16,700.00' })
    // the deposit used for the rest of the bill isn't listed as paid: the invoice is the bill the customer pays from — the summary's
    // deposit line shows how the deposit is used
    expect(chargeRows(used, vehicle).filter((r) => r.part === 'paid').map((r) => r.amount)).toEqual([-10000, -49700])
  })
  it('CRC-2026-IFN9: 60,000 paid at pickup, 10,000 deposit, 10,300 refunded and the deposit returned at the return', () => {
    const ifn9 = { ...booking, totalAmount: 49700, extraCharges: 0, charges: [],
      advanceAmount: 0, paidAmount: 49700, depositType: 'cash', depositAmount: 10000, depositReturned: 10000, payments: [
      { id: 'a', at: '2026-11-16T08:00:00Z', kind: 'Payment', amount: 60000, method: 'Bank transfer', by: 'T' },
      { id: 'b', at: '2026-11-16T08:00:00Z', kind: 'Deposit received', amount: 10000, method: 'Bank transfer', by: 'T' },
      { id: 'c', at: '2026-11-23T08:00:00Z', kind: 'Refund', amount: 10300, method: 'Cash', by: 'M' },
      { id: 'd', at: '2026-11-23T08:00:00Z', kind: 'Deposit returned', amount: 10000, method: 'Cash', by: 'M' }] } as unknown as Booking
    expect(summaryRows(ifn9, vehicle)).toEqual([
      { key: 'total', amount: 49700 }, { key: 'paid', amount: -60000 }, { key: 'overpaid', amount: 10300 },
      { key: 'deposit', amount: 10000 }, { key: 'refund', amount: 20300 },
    ])
  })
  it('IFN9 fields: paid 60,000, overpayment 10,300, deposit 10,000, receivable 20,300', () => {
    const ifn9 = { ...booking, totalAmount: 49700, extraCharges: 0, charges: [], advanceAmount: 0, paidAmount: 49700, depositType: 'cash', depositAmount: 10000, depositReturned: 10000, payments: [
      { id: 'a', at: '2026-11-16T08:00:00Z', kind: 'Payment', amount: 60000, method: 'Bank transfer', by: 'T' },
      { id: 'b', at: '2026-11-16T08:00:00Z', kind: 'Deposit received', amount: 10000, method: 'Bank transfer', by: 'T' },
      { id: 'c', at: '2026-11-23T08:00:00Z', kind: 'Refund', amount: 10300, method: 'Cash', by: 'M' },
      { id: 'd', at: '2026-11-23T08:00:00Z', kind: 'Deposit returned', amount: 10000, method: 'Cash', by: 'M' }] } as unknown as Booking
    expect(agreementValues(ifn9, vehicle, { staff: 'IT' })).toMatchObject({ totalCharges: '49,700.00', paidAtHandover: '60,000.00', amountPayable: '0.00',
      overpayment: '10,300.00', depositAmount: '10,000.00', payableAfterDeposit: '0.00', amountReceivable: '20,300.00' })
  })
  it('lines can be renamed, left off and unfilled; no advance and no deposit = no lines for them', () => {
    const rows = summaryRows({ ...booking, payments: [], advanceAmount: 0, paidAmount: 0, depositType: undefined, depositAmount: 0 } as unknown as Booking, vehicle)
    expect(rows.map((r) => r.key)).toEqual(['total', 'payable', 'final'])
    const html = summaryTableHtml(table('summaryTable', { rowLabels: { total: 'Grand total' }, hideRows: ['final'], rowFills: { payable: '' } }), JSON.stringify({ rows }))
    expect(html).toContain('Grand total'); expect(html).not.toContain('Payable After'); expect(html).not.toContain('#f6dcdf')
  })
})

describe('invoice — payment summary fields', () => {
  it('match the sample invoice', () => {
    const v = agreementValues(booking, vehicle, { staff: 'IT' })
    expect(v.invoiceNo).toMatch(/^INV-2026-/)
    expect(v).toMatchObject({ rentalAmount: '90,000.00', otherCharges: '3,000.00', totalCharges: '93,000.00', advancePaid: '10,000.00',
      amountPayable: '83,000.00', depositAmount: '50,000.00', payableAfterDeposit: '33,000.00', rentalDays: '12 Days', rentalPeriod: '16 Dec 2026 – 28 Dec 2026' })
  })
})

describe('header & footer — on every page', () => {
  const tpl = (els: TplElement[]): AgreementTemplate => ({ pages: [{ src: '', w: 210, h: 297 }, { src: '', w: 210, h: 297 }], elements: els })
  const head = table('text', { id: 'h', zone: 'header', text: 'CEYLON {{invoiceNo}}', x: 10, y: 5, w: 100, h: 20 })
  const dot = table('box', { id: 'c', zone: 'footer', x: 10, y: 260, w: 10, h: 10, fill: '#d03b3b', ellipse: true })
  const body = table('text', { id: 'b', page: 1, text: 'Body text', x: 10, y: 60, w: 100, h: 6 })
  it('the body goes between them', () => {
    expect(flowArea(tpl([head, dot, body]), { w: 210, h: 297 })).toEqual({ top: 30, bottom: 255 })
    expect(flowArea(tpl([body]), { w: 210, h: 297 })).toEqual({ top: 12, bottom: 285 })
    expect(zoneBox(tpl([head, dot]), 'footer')).toEqual({ top: 260, bottom: 270 })
  })
  it('header & footer items print on each page; page items only on theirs', () => {
    const html = agreementHtml(tpl([head, dot, body]), { invoiceNo: 'INV-1' }, 'x')
    const pages = html.split('<section class="page"').slice(1)
    expect(pages).toHaveLength(2)
    for (const p of pages) { expect(p).toContain('CEYLON INV-1'); expect(p).toContain('class="hf el"'); expect(p).toContain('border-radius:50%') }
    expect(pages[0]).not.toContain('Body text'); expect(pages[1]).toContain('Body text')
  })
  it('rounded corners', () => {
    expect(agreementHtml(tpl([table('box', { fill: '#eee', radius: 3 })]), {}, 'x')).toContain('border-radius:3mm')
  })
})

describe('Montserrat', () => {
  const tpl = (font?: string): AgreementTemplate => ({ pages: [{ src: '', w: 210, h: 297 }], elements: [table('text', { text: 'Hello', font })] })
  it('is offered, and the print loads it only when used', () => {
    expect(FONTS.some((f) => f.label === 'Montserrat')).toBe(true)
    expect(FONTS[0].label).toBe('Arial')   // still the default
    const m = FONTS.find((f) => f.label === 'Montserrat')!.css
    expect(agreementHtml(tpl(m), {}, 'x')).toContain('fonts.googleapis.com/css2?family=Montserrat')
    expect(agreementHtml(tpl(), {}, 'x')).not.toContain('fonts.googleapis.com')
  })
})
