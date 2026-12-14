import { A4, flowArea, type AgreementTemplate, type TplElement } from './agreementTemplate';

/*
 * Ready-made designs for the other customer documents (Invoice design → Templates → Start a new document).
 * Each one keeps the header, footer, font and colour of the invoice it's made from, and lays out its own content
 * between them with the booking's fields — then it's opened in the designer to adjust and save like any template.
 * Its name says what it is, so it's picked for the right bookings by itself (agreementTemplate → INVOICE_CASES).
 */

export type StarterKind = 'confirmation';
export const STARTERS: { kind: StarterKind; name: string; label: string; hint: string }[] = [
  { kind: 'confirmation', name: 'BookingConfirmation', label: 'Booking confirmation / advance receipt',
    hint: 'For bookings not started yet: the booking, the advance received and the balance due at pickup' },
];

/** the look of the design it's made from: font and accent colour (the red of its table headings), and its header / footer */
function lookOf(base: AgreementTemplate | null) {
  const els = base?.elements ?? [];
  const fonts = els.filter((e) => e.kind === 'text' && e.font).map((e) => e.font!);
  const font = fonts.sort((a, b) => fonts.filter((f) => f === b).length - fonts.filter((f) => f === a).length)[0];
  const accent = els.find((e) => (e.kind === 'rentalTable' || e.kind === 'chargesTable') && e.headFill)?.headFill || '#b3121b';
  const bands = els.filter((e) => e.zone);
  return { font, accent, bands, page: base?.pages[0] ? { ...base.pages[0], src: base.pages[0].src && bands.length ? '' : base.pages[0].src } : { src: '', ...A4 } };
}

export function starterDesign(kind: StarterKind, base: AgreementTemplate | null): AgreementTemplate {
  const { font, accent, bands, page } = lookOf(base);
  const pageW = page.w || A4.w;
  let n = 0;
  const els: TplElement[] = bands.map((b) => ({ ...b }));
  const add = (e: Omit<TplElement, 'id' | 'page'>) => { els.push({ id: `${kind}-${++n}`, page: 0, ...(font ? { font } : {}), ...e }); };
  const area = flowArea({ elements: els }, { w: pageW, h: page.h || A4.h });
  const L = 15, R = pageW - 15, W = R - L, half = (W - 8) / 2;
  let y = area.top;

  if (kind === 'confirmation') {
    // title and the booking's number / date
    add({ kind: 'text', x: L, y, w: 110, h: 11, text: 'BOOKING CONFIRMATION', size: 20, bold: true, color: '#111111', fit: true });
    add({ kind: 'box', x: L, y: y + 12, w: 22, h: 1.2, fill: accent, border: '' });
    add({ kind: 'box', x: R - 70, y: y - 1, w: 70, h: 16, fill: '#eeeeee', border: '', radius: 2 });
    add({ kind: 'text', x: R - 67, y: y + 1, w: 34, h: 5, text: 'Booking No', size: 9, bold: true, color: '#111111' });
    add({ kind: 'text', x: R - 67, y: y + 6.5, w: 34, h: 7, text: '{{bookingRef}}', size: 12, bold: true, color: accent, fit: true });
    add({ kind: 'text', x: R - 31, y: y + 1, w: 29, h: 5, text: 'Date', size: 9, bold: true, color: '#111111' });
    add({ kind: 'text', x: R - 31, y: y + 7.5, w: 29, h: 5, text: '{{bookingDate}}', size: 9, color: '#333333' });
    y += 24;

    // customer | vehicle & rental
    const head = (x: number, t: string) => {
      add({ kind: 'box', x, y, w: half, h: 6.5, fill: '#e6e6e6', border: '', radius: 1 });
      add({ kind: 'text', x: x + 2.5, y: y + 0.8, w: half - 5, h: 5, text: t, size: 10, bold: true, color: accent });
    };
    head(L, 'Customer'); head(L + half + 8, 'Vehicle & Rental');
    const rows = (x: number, list: [string, string][]) => list.forEach(([k, v], i) => {
      add({ kind: 'text', x: x + 2.5, y: y + 9 + i * 6, w: 27, h: 5, text: k, size: 9, bold: true, color: '#111111' });
      add({ kind: 'text', x: x + 30, y: y + 9 + i * 6, w: half - 32, h: 5, text: v, size: 9, color: '#333333', fit: true });
    });
    rows(L, [['Name', ': {{customerName}}'], ['Contact No.', ': {{mobile}}'], ['NIC / Passport', ': {{nic}}'], ['Email', ': {{email}}']]);
    rows(L + half + 8, [['Vehicle', ': {{makeModel}}'], ['Plate Number', ': {{vehicleNo}}'], ['Pickup', ': {{pickupDateTime}} · {{pickupLocation}}'],
      ['Return', ': {{returnDateTime}} · {{returnLocation}}'], ['Duration', ': {{rentalDays}}']]);
    y += 9 + 5 * 6 + 5;

    // the rent, worked out (grows with the booking)
    add({ kind: 'rentalTable', x: L, y, w: W, h: 16, size: 9, headFill: accent, headColor: '#ffffff' });
    y += 22;

    // what's paid now, what's due at pickup
    add({ kind: 'text', x: L, y: y + 2, w: 60, h: 8, text: 'Payment', size: 15, bold: true, color: '#111111' });
    add({ kind: 'box', x: L, y: y + 11, w: 18, h: 1.2, fill: accent, border: '' });
    const px = L + W * 0.42, pw = R - px;
    const line = (i: number, label: string, value: string, band?: 'grey' | 'accent') => {
      const yy = y + i * 8;
      if (band) add({ kind: 'box', x: px, y: yy, w: pw, h: 7, fill: band === 'accent' ? accent : '#e6e6e6', border: '', radius: 1 });
      const c = band === 'accent' ? '#ffffff' : '#111111';
      add({ kind: 'text', x: px + 3, y: yy + 1, w: pw * 0.6, h: 5, text: label, size: 10, bold: !!band, color: c });
      add({ kind: 'text', x: px + pw * 0.55, y: yy + 1, w: pw * 0.45 - 3, h: 5, text: value, size: 10, bold: !!band, color: c, align: 'right', fit: true });
    };
    line(0, 'Total Rental Charges', 'LKR {{confirmTotal}}', 'grey');
    line(1, 'Less: Advance Received', 'LKR ({{confirmReceived}})');
    line(2, 'Security Deposit', '{{depositStatus}}');
    line(3, 'Balance Due At Pickup', 'LKR {{confirmBalance}}', 'accent');   // everything to collect at pickup (deposit due included)
    y += 4 * 8 + 6;

    // what the customer brings, and what this is (not the final bill)
    add({ kind: 'box', x: L, y, w: W, h: 20, fill: '#f2f2f2', border: '', radius: 2 });
    add({ kind: 'text', x: L + 4, y: y + 2, w: W - 8, h: 5, text: 'At pickup, please bring', size: 10, bold: true, color: '#111111' });
    add({ kind: 'text', x: L + 4, y: y + 7.5, w: W - 8, h: 11, size: 9, color: '#333333',
      text: 'Your NIC or passport and driving licence (with an International Driving Permit for a foreign licence), the balance due and the security deposit. Included: {{includedKm}} · extra km at Rs {{extraKmRate}} per km.' });
    y += 24;
    add({ kind: 'text', x: L, y, w: W, h: 9, size: 8, italic: true, color: '#666666',
      text: 'This is a booking confirmation and advance receipt, not the final invoice. The final bill is worked out when the vehicle is returned (extra km, fuel and any other charges).' });
  }

  return { pages: [{ src: page.src, w: pageW, h: page.h || A4.h }], elements: els };
}
