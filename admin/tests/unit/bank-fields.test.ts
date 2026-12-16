import { describe, expect, it } from 'vitest'
import { placeBankFields } from '../../src/lib/bankFields'
import type { TplElement } from '../../src/lib/agreementTemplate'

let n = 0
const id = () => 'n' + ++n
const t = (i: string, text: string, x: number, y: number, w: number): TplElement => ({ id: i, page: 0, kind: 'text', text, x, y, w, h: 6 })
const at = { page: 0, y: 100, w: 210 }
const v = { companyBankName: 'B', companyAccountName: 'N', companyAccountNo: '1', companyBankBranch: '' }

describe('bank details put on a design', () => {
  it('go in the ":" boxes beside the labels already there', () => {
    const els = [t('h', 'Bank Details (For Payments)', 10, 10, 90), t('a', 'Bank Name', 13, 20, 35), t('a2', ':', 50, 20, 60), t('b', 'Account Name', 13, 27, 35), t('b2', ': ', 50, 27, 60),
      t('c', 'Account Num', 13, 34, 35), t('c2', ':', 50, 34, 60)]
    const r = placeBankFields(els, v, at, id)
    expect(r.added).toBe(3)
    expect(r.elements).toHaveLength(els.length)
    expect(['a2', 'b2', 'c2'].map((i) => r.elements.find((e) => e.id === i)!.text)).toEqual([': {{companyBankName}}', ': {{companyAccountName}}', ': {{companyAccountNo}}'])
    expect(placeBankFields(r.elements, v, at, id).added).toBe(0)
  })
  it('a narrow ":" keeps its place, the field goes after it', () => {
    const r = placeBankFields([t('a', 'Bank Name', 13, 20, 35), t('a2', ':', 50, 20, 3)], v, at, id)
    expect(r.elements).toHaveLength(3)
    expect(r.elements[2]).toMatchObject({ text: '{{companyBankName}}', x: 54, y: 20 })
  })
  it('a design without bank rows gets its own, only for what is entered', () => {
    const r = placeBankFields([], v, at, id)
    expect(r.added).toBe(3)
    expect(r.elements.map((e) => e.text)).toContain(': {{companyAccountNo}}')
  })
})
