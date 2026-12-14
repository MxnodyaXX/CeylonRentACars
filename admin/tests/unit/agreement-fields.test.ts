import { describe, it, expect } from 'vitest';
import { BLANK, askKey, commissionText, driverValues, fieldsFor, fieldsIn, fillHtml, ownerValues } from '../../src/lib/agreementFields';
import { safeHtml, wordFile } from '../../src/lib/agreementDocs';
import type { Driver, Owner, Vehicle } from '../../src/types';

const f = (key: string, label = key) => `<span data-field="${key}" data-label="${label}" class="doc-field">${label}</span>`;
const vehicle = { id: 'v1', vehicleNumber: 'CBU 1352', brand: 'Toyota', model: 'Raize', year: 2022, ownerId: 'o1', dailyRent: 8000, color: 'White', fuelType: 'Petrol',
  transmission: 'Auto', insurance: { provider: 'Ceylinco', policyNumber: 'VP-1', expiryDate: '2027-03-12', premium: 0 } } as unknown as Vehicle;
const owner = { id: 'o1', name: 'Brian Perera', phone: '0771234567', email: 'b@x.lk', nic: '199012345678', address: 'Panadura', bankName: 'BOC', accountNumber: '123', commissionRate: 20 } as unknown as Owner;

describe('agreement fields — filling in', () => {
  it('puts the values in place of the fields, and a line to write on where there is none', () => {
    const html = `<p>Name: ${f('ownerName')}</p><p>Chassis: ${f('ask:chassis-number', 'Chassis number')}</p>`;
    const out = fillHtml(html, { ownerName: 'Brian <b>Perera</b>' });
    expect(out).toContain('Name: <span>Brian &lt;b&gt;Perera&lt;/b&gt;</span>');   // values are text, never HTML
    expect(out).toContain(`<span class="blank">${BLANK}</span>`);
    expect(out).not.toContain('data-field');
  });
  it('a field put on dots writes the value on a dotted line of the same length, and keeps bold / italic / colour', () => {
    const html = `<p><strong><span style="color: #c8102e">LKR <span data-field="dailyRate" data-label="Owner daily rate" data-line="1" data-width="40" class="doc-field on-line">Owner daily rate</span></span> per rental day.</strong></p>`;
    const kept = safeHtml(html);
    expect(kept).toContain('data-line="1"');
    expect(kept).toContain('data-width="40"');
    const out = fillHtml(kept, { dailyRate: '7,500' });
    expect(out).toContain('<strong><span style="color: #c8102e">LKR <span class="on-line" style="min-width: 11.2em;">7,500</span></span> per rental day.</strong>');
    // empty: the same 40 dots as before
    expect(fillHtml(kept, {})).toContain(`<span class="blank">${'.'.repeat(40)}</span>`);
  });
  it('lists each field once, in order, with fill-in fields grouped on their own', () => {
    const got = fieldsIn(`${f('ownerName')} ${f('vehicleNo')} ${f('ownerName')} ${f('ask:engine-no', 'Engine no')}`, 'owner');
    expect(got.map((x) => x.key)).toEqual(['ownerName', 'vehicleNo', 'ask:engine-no']);
    expect(got[2]).toMatchObject({ label: 'Engine no', group: 'Fill in by hand' });
  });
  it('makes fill-in keys from the label', () => {
    expect(askKey('  Chassis Number! ')).toBe('ask:chassis-number');
  });
  it('fills an owner agreement from the vehicle and its owner', () => {
    const v = ownerValues(vehicle, owner, 'Manodya');
    expect(v).toMatchObject({ ownerName: 'Brian Perera', ownerNic: '199012345678', vehicleNo: 'CBU 1352', make: 'Toyota', year: '2022', insuranceCompany: 'Ceylinco',
      insuranceExpiry: '12 Mar 2027', dailyRate: '8,000', commission: '20%', companyRep: 'Manodya', bankName: 'BOC' });
    expect(v.agreementNo).toMatch(/^CRC\/OA\/CBU1352\/\d{4}$/);
    // the price agreed with the owner on the first call wins over the car's rent
    expect(ownerValues(vehicle, owner, 'M', { agreedDaily: 7500, agreedMonthly: 200000 } as never)).toMatchObject({ dailyRate: '7,500', monthlyRate: '200,000' });
  });
  it('says the commission the way it was agreed', () => {
    expect(commissionText({ ...vehicle, ownerShare: { type: 'percent_min', value: 15, min: 1000 } } as Vehicle)).toBe('15% (at least LKR 1,000)');
    expect(commissionText({ ...vehicle, ownerTerms: { type: 'fixed', schedule: 'monthly', amount: 90000, start: '2026-01-01' } } as Vehicle)).toMatch(/LKR 90,000 a month/);
  });
  it('fills a driver agreement', () => {
    const d = { id: 'drv-abc123', name: 'Sunil', phone: '0711', licenseNumber: 'B123', licenseExpiry: '2030-01-05', status: 'Available', dailyRate: 3500, totalEarnings: 0, joinedAt: '2025-06-01' } as Driver;
    expect(driverValues(d, 'M')).toMatchObject({ driverName: 'Sunil', licenceNoExpiry: 'B123 / 5 Jan 2030', driverDailyRate: '3,500' });
  });
  it('each agreement has its own fields', () => {
    expect(fieldsFor('owner').some((x) => x.key === 'ownerName')).toBe(true);
    expect(fieldsFor('driver').some((x) => x.key === 'licenceNo')).toBe(true);
    expect(fieldsFor('renter').some((x) => x.key === 'customerName')).toBe(true);
    expect(fieldsFor('renter').some((x) => x.key === 'invoiceNo')).toBe(false);
  });
  it('the fields survive saving and print as lines on the blank agreement', async () => {
    const html = `<p>${f('ownerName')}</p>`;
    expect(safeHtml(html)).toContain('data-field="ownerName"');
    const text = await wordFile({ id: '1', kind: 'owner', version: 1, title: 'T', html, createdAt: '' }).text();
    expect(text).toContain(BLANK);
    expect(text).not.toContain('data-field');
  });
});
