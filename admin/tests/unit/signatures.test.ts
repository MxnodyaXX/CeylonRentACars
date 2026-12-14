import { beforeEach, describe, expect, it, vi } from 'vitest';

const choice = vi.hoisted(() => ({ answer: null as string | null, seen: [] as { options: { value: string; label: string }[]; preferred?: string }[] }));
vi.mock('../../src/lib/dialog', () => ({
  askChoice: vi.fn(async (_m: string, opts: { options: { value: string; label: string }[]; preferred?: string }) => { choice.seen.push(opts); return choice.answer; }),
}));

import { askSignatory, defaultSignature, signatureValues, useSignatures } from '../../src/lib/signatures';
import { needsCompanySignature } from '../../src/lib/agreementTemplate';
import { paymentReceiptHtml, sampleReceipt } from '../../src/lib/paymentReceipts';
import { useAuthStore } from '../../src/store/useAuthStore';

const IMG = 'data:image/png;base64,AAAA';
const sig = (userId: string, name: string) => ({ userId, name, image: `${IMG}${userId}` });

describe('who signs for the company', () => {
  beforeEach(() => {
    choice.answer = null; choice.seen = [];
    useSignatures.setState({ list: [sig('u-amal', 'Amal'), sig('u-dinithi', 'Dinithi'), sig('u-kasun', 'Kasun')], defaultId: 'u-dinithi', loaded: true });
    useAuthStore.setState({ currentUser: { id: 'u-kasun', name: 'Kasun' } as never });
  });

  it('asks with the usual signature first, then the person printing, then the rest, and "No signature" last', async () => {
    choice.answer = 'u-dinithi';
    const who = await askSignatory('this receipt');
    expect(who?.name).toBe('Dinithi');
    expect(choice.seen[0].options.map((o) => o.label)).toEqual(['Dinithi', 'Kasun', 'Amal', 'No signature']);
    expect(choice.seen[0].preferred).toBe('u-dinithi');
  });

  it('cancelled = don\'t print; "No signature" = print with the place blank', async () => {
    choice.answer = null;
    expect(await askSignatory()).toBeUndefined();
    choice.answer = '-';
    expect(await askSignatory()).toBeNull();
  });

  it('nobody has a signature yet: nothing is asked', async () => {
    useSignatures.setState({ list: [], defaultId: '' });
    expect(await askSignatory()).toBeNull();
    expect(choice.seen).toHaveLength(0);
  });

  it('documents sent automatically get the usual signature', async () => {
    expect((await defaultSignature())?.userId).toBe('u-dinithi');
    expect(signatureValues(sig('u-dinithi', 'Dinithi'))).toEqual({ 'sig:company': `${IMG}u-dinithi`, signedBy: 'Dinithi' });
    expect(signatureValues(null)).toEqual({ 'sig:company': '', signedBy: '' });
  });

  it('only designs with an "Authorized by" signature (or its name) ask', () => {
    const t = (elements: unknown[]) => ({ pages: [{}], elements } as never);
    expect(needsCompanySignature(t([{ kind: 'signature', field: 'pickup' }]))).toBe(false);
    expect(needsCompanySignature(t([{ kind: 'signature', field: 'company' }]))).toBe(true);
    expect(needsCompanySignature(t([{ kind: 'text', text: 'Authorized by {{signedBy}}' }]))).toBe(true);
    expect(needsCompanySignature(null)).toBe(false);
  });

  it('the receipt picture carries the signature above the "Authorized By" line', () => {
    expect(paymentReceiptHtml(sampleReceipt('advance'))).not.toContain('class="sig"');
    const html = paymentReceiptHtml({ ...sampleReceipt('handover'), signature: IMG });
    expect(html).toContain(`<img class="sig" src="${IMG}"`);
  });
});
