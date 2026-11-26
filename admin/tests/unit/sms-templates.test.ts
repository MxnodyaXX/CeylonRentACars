import { afterEach, describe, expect, it } from 'vitest';
import { SMS_TEMPLATES, fillTemplate, sampleValues, setSmsTemplateTexts, smsTemplates, smsUnits } from '../../src/lib/smsTemplates';
import { PARTS, partOn } from '../../src/lib/staffRoles';

afterEach(() => setSmsTemplateTexts({}));

describe('SMS templates', () => {
  it('say Ceylon Rent a Cars - CRAC, never EMRAC', () => {
    SMS_TEMPLATES.forEach((t) => expect(t.text).not.toMatch(/EMRAC/));
    expect(smsTemplates.bookingConfirmation('Kumari', 'Raize', '2026-12-01', '2026-12-05', 45000)).toContain('Ceylon Rent a Cars - CRAC');
    expect(smsTemplates.adminNewBooking('Kumari', 'Raize', '2026-12-01', '2026-12-05', 45000)).toMatch(/^CRAC: New booking/);
  });

  it('are laid out in lines: greeting, details, sign-off on its own line', () => {
    expect(smsTemplates.paymentReceived('Kumari', 14000, 0)).toBe(
      'Dear Kumari,\nWe have received your payment of Rs 14,000.\nYour rental is now fully paid.\n\nThank you,\nCeylon Rent a Cars - CRAC');
    expect(smsTemplates.pickupReminder('Kumari', 'Raize', '2026-12-01')).toBe(
      'Dear Kumari,\nYour vehicle is ready for pickup.\n\nVehicle: Raize\nDate: 2026-12-01\n\nWe look forward to serving you.\nCeylon Rent a Cars - CRAC');
    expect(smsTemplates.pickupReminder('Kumari', 'Raize', '2026-12-01', 'Colombo')).toContain('Date: 2026-12-01\nPlace: Colombo\n');
  });

  it('fills the values and drops a [part] whose value is empty', () => {
    expect(fillTemplate('Hi {name}[ at {place}].', { name: 'Kumari', place: '' })).toBe('Hi Kumari.');
    expect(fillTemplate('Hi {name}[ at {place}].', { name: 'Kumari', place: 'Colombo' })).toBe('Hi Kumari at Colombo.');
    expect(smsTemplates.pickupReminder('Kumari', 'Raize', '2026-12-01')).not.toMatch(/ at \./);
  });

  it('uses the changed wording once it is saved', () => {
    setSmsTemplateTexts({ returnReminder: 'CRAC: Hi {name}, please return {vehicle} by {end}.' });
    expect(smsTemplates.returnReminder('Kumari', 'Raize', '2026-12-05')).toBe('CRAC: Hi Kumari, please return Raize by 2026-12-05.');
  });

  it('payment received: balance left vs fully paid', () => {
    expect(smsTemplates.paymentReceived('Kumari', 14000, 31000)).toMatch(/Balance due: Rs 31,000/);
    expect(smsTemplates.paymentReceived('Kumari', 14000, 0)).toMatch(/fully paid/);
  });

  it('counts SMS units like the gateway', () => {
    expect(smsUnits('a'.repeat(160))).toMatchObject({ units: 1, unicode: false });
    expect(smsUnits('a'.repeat(161)).units).toBe(2);
    expect(smsUnits(`${'a'.repeat(60)} — x`)).toMatchObject({ units: 1, unicode: true });
    expect(smsUnits(`${'a'.repeat(70)}—`).units).toBe(2);
  });

  it('every built-in text is plain GSM (no Unicode)', () => {
    SMS_TEMPLATES.forEach((t) => expect(smsUnits(fillTemplate(t.text, sampleValues(t))).unicode, t.key).toBe(false));
  });

  it('Permissions: view and edit are two parts of the SMS templates ability', () => {
    expect(PARTS.canSmsTemplates?.map((p) => p.key)).toEqual(['canSmsTemplatesView', 'canSmsTemplatesEdit']);
    expect(partOn({ canSmsTemplates: true, canSmsTemplatesEdit: false }, 'canSmsTemplatesView')).toBe(true);
    expect(partOn({ canSmsTemplates: true, canSmsTemplatesEdit: false }, 'canSmsTemplatesEdit')).toBe(false);
  });
});
