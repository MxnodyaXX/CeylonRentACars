import { describe, it, expect } from 'vitest'
import { contactList, contactsCsv, firstNameOf } from '../../src/lib/contactsExport'
import type { Booking, Customer } from '../../src/types'

const cust = (name: string, phone: string, x: Partial<Customer> = {}) => ({ id: phone, name, phone, createdAt: '2026-01-01', ...x }) as Customer
const book = (customerName: string, customerPhone: string, x: Partial<Booking> = {}) => ({ id: customerPhone + customerName, customerName, customerPhone, createdAt: '2026-12-01', ...x }) as Booking
const all = { fromBookings: true, optedInOnly: true, skipDoNotRent: true }

describe('contacts export (Text.lk)', () => {
  it('first names skip initials', () => {
    expect(firstNameOf('D ANURA WETTASINGHE')).toBe('Anura')
    expect(firstNameOf('W.A. Kamal Perera')).toBe('Kamal')
    expect(firstNameOf('nimal')).toBe('Nimal')
    expect(firstNameOf('')).toBe('')
  })

  it('94 numbers, each once, customers first then bookings; bad numbers listed', () => {
    const l = contactList(
      [cust('Kamal Perera', '077 123 4567'), cust('Bad One', '12345')],
      [book('K Perera', '0771234567'), book('Sunil Silva', '+94 71 222 3333'), book('Nobody', '')],
      all)
    expect(l.rows).toEqual([{ phone: '94771234567', firstName: 'Kamal' }, { phone: '94712223333', firstName: 'Sunil' }])
    expect(l.badNumbers).toEqual(['Bad One: 12345'])
  })

  it('leaves out SMS switched off, do not rent and personal bookings — also when they are on a booking', () => {
    const cs = [cust('Off Guy', '0711111111', { smsOptIn: false }), cust('Banned Man', '0722222222', { doNotRent: true })]
    const bs = [book('Off Guy', '0711111111'), book('Mine Own', '0733333333', { personal: true })]
    expect(contactList(cs, bs, all)).toMatchObject({ rows: [], leftOut: 2 })
    expect(contactList(cs, bs, { fromBookings: false, optedInOnly: false, skipDoNotRent: false }).rows.map((r) => r.phone)).toEqual(['94711111111', '94722222222'])
  })

  it('the file matches the template', () => {
    expect(contactsCsv([{ phone: '94710000000', firstName: 'Test' }, { phone: '94760000000', firstName: 'O"Neil' }]))
      .toBe('Phone,FirstName\r\n94710000000,Test\r\n94760000000,"O""Neil"\r\n')
  })
})
