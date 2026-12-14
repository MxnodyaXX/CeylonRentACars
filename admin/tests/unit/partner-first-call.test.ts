import { describe, it, expect } from 'vitest'
import { agreedPriceText, docsInfoRequest, docsRequestText, firstCallOk, missingDocs, priceConfirm, stageOf, whatsappLink, PHOTOS_NEEDED } from '../../src/lib/partnerFirstCall'
import { fill, missingForApproval } from '../../src/lib/partnerVerification'
import { partOn, parentOf } from '../../src/lib/staffRoles'
import type { PartnerApplication } from '../../src/types'

const base = {
  id: 'PA-ABC123', applicantType: 'individual', status: 'Pending', phone: '94779726761', name: 'Nimal Perera', nic: '199012345678',
  address: 'Panadura', vehicleNumber: 'CBU-0745', brand: 'Toyota', model: 'Yaris', askingDaily: 8000, photos: [], documents: {},
  agreement: { version: 'v1', text: '', name: 'Nimal Perera', signature: 'x', acceptedAt: '' }, history: [], createdAt: '', updatedAt: '',
} as unknown as PartnerApplication

const ok = { calls: [], explained: [], decision: 'Interested' as const, decidedAt: 'x', decidedBy: 'Buddhi' }
const finished = { attempts: [], answers: {}, startedAt: 'x', finishedAt: 'x', verdict: 'Verified — OK to continue' as const }
const allDocs = { cr: 'x', nicFront: 'x', nicBack: 'x', insurance: 'x', revenueLicence: 'x' }

describe('the steps of an application', () => {
  it('first call → consultation → documents → review', () => {
    expect(stageOf(base)).toBe('call')
    expect(stageOf({ ...base, firstCall: { calls: [{ at: 'x', by: 'B', result: 'No answer' }], explained: [] } })).toBe('call')
    expect(stageOf({ ...base, status: 'Under review', firstCall: ok })).toBe('consult')
    // consultation done, documents not asked yet: still with the consultation
    expect(stageOf({ ...base, firstCall: ok, verification: finished })).toBe('consult')
    expect(stageOf({ ...base, status: 'Needs info', firstCall: ok, verification: { ...finished, docsRequest: { at: 'x', by: 'K', items: [] } } })).toBe('info')
    // the owner replied on the website (back to Pending), or everything was already in
    expect(stageOf({ ...base, firstCall: ok, verification: { ...finished, docsRequest: { at: 'x', by: 'K', items: [] } } })).toBe('review')
    expect(stageOf({ ...base, firstCall: ok, verification: finished, documents: allDocs, photos: Array(PHOTOS_NEEDED).fill('p') })).toBe('review')
    expect(stageOf({ ...base, status: 'Withdrawn' })).toBe('closed')
    expect(stageOf({ ...base, status: 'Approved' })).toBe('approved')
  })

  it('an application from before the first call counts the started consultation as the OK', () => {
    const old = { ...base, verification: { attempts: [], answers: {}, startedAt: 'x' } }
    expect(firstCallOk(old)).toBe(true)
    expect(missingForApproval(old).some((m) => m.where === 'firstcall')).toBe(false)
    expect(missingForApproval(base)[0]).toMatchObject({ label: 'First call', critical: true, where: 'firstcall' })
  })
})

describe('the price is agreed on the first call; the consultation only confirms it', () => {
  const priced = { ...ok, agreedDaily: 8000, agreedMonthly: 200000 }
  const answer = (value?: string) => ({ ...finished, docsRequest: { at: 'x', by: 'K', items: [] }, answers: value ? { priceAgreed: { value } } : {} })

  it('words the question with the agreed price and who agreed it', () => {
    expect(fill('On our first call we agreed {agreedPrice}. Ask {firstCaller}.', { ...base, firstCall: priced }))
      .toBe('On our first call we agreed Rs 8,000 a day and Rs 200,000 a month. Ask Buddhi.')
    expect(agreedPriceText(base)).toBe('')
  })

  it('"no" sends it back to the first call; a new price is asked again; "yes" goes on to review', () => {
    expect(priceConfirm({ ...base, firstCall: priced, verification: answer('No') })).toBe('no')
    expect(stageOf({ ...base, firstCall: priced, verification: answer('No') })).toBe('call')
    expect(stageOf({ ...base, firstCall: priced, verification: answer() })).toBe('consult')
    expect(stageOf({ ...base, firstCall: priced, verification: answer('Yes') })).toBe('review')
  })

  it('approval waits for the owner to agree to the price', () => {
    const labels = (value?: string) => missingForApproval({ ...base, firstCall: priced, verification: answer(value) }).map((m) => m.label)
    expect(labels('No')).toContain('Owner did not agree to the price')
    expect(labels()).toContain('Owner to confirm the price')
    expect(labels('Yes').some((l) => /price/.test(l))).toBe(false)
    // applications from before (no price on the first call) are not held up
    expect(missingForApproval({ ...base, firstCall: ok, verification: answer() }).some((m) => /price/.test(m.label))).toBe(false)
  })
})

describe('asking for the documents on WhatsApp', () => {
  it('lists only what is missing', () => {
    const some = { ...base, documents: { nicFront: 'x', cr: 'x' }, photos: ['a', 'b'] }
    const m = missingDocs(some)
    expect(m).toHaveLength(4)
    expect(m[0]).toMatch(/^NIC — back/)
    expect(m[3]).toMatch(/^4 more vehicle photos/)
    expect(missingDocs({ ...base, documents: allDocs, photos: Array(PHOTOS_NEEDED).fill('p') })).toEqual([])
  })

  it('writes the message with the name, the car, the reference and the upload page', () => {
    const t = docsRequestText(base, 'https://ceylonrentacars.lk/')
    expect(t).toMatch(/^Hi Nimal, /)
    expect(t).toContain('Toyota Yaris (CBU-0745)')
    expect(t).toContain('• NIC — front side')
    expect(t).toContain('https://ceylonrentacars.lk/list-your-vehicle')
    expect(t).toContain('Reference: PA-ABC123')
    expect(docsInfoRequest(base)).toMatch(/^Please send: NIC — front side; NIC — back side;/)
  })

  it('opens WhatsApp to the owner with the text filled in', () => {
    expect(whatsappLink('94779726761', 'Hi & bye')).toBe('https://wa.me/94779726761?text=Hi%20%26%20bye')
  })
})

describe('the permission', () => {
  it('has two parts that follow it unless switched off', () => {
    expect(parentOf('canPartnerFirstCall')).toBe('canHandlePartners')
    expect(partOn({ canHandlePartners: true }, 'canPartnerConsult')).toBe(true)
    expect(partOn({ canHandlePartners: true, canPartnerConsult: false }, 'canPartnerConsult')).toBe(false)
    expect(partOn({}, 'canPartnerFirstCall')).toBe(false)
  })
})
