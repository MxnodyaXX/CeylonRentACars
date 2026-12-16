import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../src/lib/supabase', () => ({ supabaseEnabled: false, supabase: {} }))
import { FIELDS, agreementHtml, loadCompanyBank, loadDesignLibrary, loadInvoiceUses, saveCompanyBank, saveDesignAs, saveInvoiceUses, usesCompanyBank, type AgreementTemplate } from '../../src/lib/agreementTemplate'

const tpl = { pages: [{ src: '', w: 210, h: 297 }], elements: [
  { id: 'a', page: 0, kind: 'text', x: 10, y: 10, w: 80, h: 6, text: 'Bank: {{companyBankName}} / {{companyAccountNo}}' }] } as unknown as AgreementTemplate

describe('company bank details on the documents', () => {
  beforeEach(() => localStorage.clear())
  it('are fields, and print what was saved', async () => {
    expect(FIELDS.map((f) => f.key)).toEqual(expect.arrayContaining(['companyBankName', 'companyAccountName', 'companyAccountNo', 'companyBankBranch']))
    await saveCompanyBank({ companyBankName: ' Test Bank ', companyAccountNo: '123' })
    expect(usesCompanyBank(tpl)).toBe(true)
    expect(agreementHtml(tpl, await loadCompanyBank(), 'x')).toContain('Bank: Test Bank / 123')
  })
  it('saving a template or which one prints keeps them, and saving them keeps those', async () => {
    await saveCompanyBank({ companyBankName: 'Test Bank' })
    const [d] = await saveDesignAs('One', tpl, 'x', 'invoice')
    await saveInvoiceUses({ customerOwes: d.id })
    expect((await loadCompanyBank()).companyBankName).toBe('Test Bank')
    await saveCompanyBank({ companyBankName: 'Other Bank' })
    expect(await loadDesignLibrary('invoice')).toHaveLength(1)
    expect((await loadInvoiceUses()).customerOwes).toBe(d.id)
  })
})
