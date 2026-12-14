/*
 * Payment receipts — the three receipt pictures (public/img/receipts: advance, handover, final), filled in for one
 * payment and ready to send: printed from the payment log, and linked in the "payment received" text.
 *
 *   advance   a payment before the pickup (the booking is confirmed, not started)
 *   handover  what's paid at the pickup: the rent still due + the security deposit, as one sum
 *   final     a payment at / after the return, or money given back by the company (refund, deposit returned)
 *
 * The amounts are as they stood at that payment (the payments before it), so a receipt printed again later still
 * says the same. Deposit money that paid the bill ("Security deposit" payments) moves money already held: no receipt.
 */
import type { Booking, PaymentEntry, Vehicle } from '../types';
import { SHOP_PAID_METHOD, bookingBill } from './credit';
import { bookingNo, ledgerOf } from './bookingRecord';
import { askSignatory, defaultSignature } from './signatures';

export type ReceiptKind = 'advance' | 'handover' | 'final';
export type ReceiptMethod = 'cash' | 'bank' | 'card' | 'other';

export interface PaymentReceipt {
  kind: ReceiptKind;
  /** the payment the receipt was made for (at the handover: the first of the rent / deposit paid together) */
  entryId: string;
  bookingNo: string;
  receiptNo: string;
  date: string;
  payee: string;
  vehicle: string;
  period: string;
  method: ReceiptMethod;
  methodText: string;
  reference: string;
  /** advance: total / paid / due.  handover: total / paid (advance) / dueAtHandover / paidNow (rent + deposit) / due / deposit.
   *  final: total / paid (already paid incl. the deposit) / dueAtHandover (final due, − = to give back) / paidNow / paidBy / due */
  total: number;
  paid: number;
  due: number;
  dueAtHandover?: number;
  paidNow?: number;
  deposit?: number;
  paidBy?: 'Customer' | 'Company';
  /** the "Authorized by" signature (a picture, transparent PNG) of whoever signs for the company */
  signature?: string;
}

const HOUR = 3600_000;
const ms = (iso: string) => new Date(iso).getTime();
const isDepositUse = (p: PaymentEntry) => p.method === 'Security deposit';
/** money towards the bill (+ in, − back) — deposit money paying the bill isn't new money */
const billNet = (p: PaymentEntry) => (isDepositUse(p) ? 0 : p.kind === 'Payment' || p.kind === 'Advance' ? p.amount : p.kind === 'Refund' ? -p.amount : 0);
const depNet = (p: PaymentEntry) => (p.kind === 'Deposit received' ? p.amount : p.kind === 'Deposit returned' ? -p.amount : 0);

/** a payment that gets a receipt: a real entry (not "recorded before the payment log", not deposit money moving to the bill) */
export const hasReceipt = (p: PaymentEntry) => !p.id.startsWith('legacy') && !isDepositUse(p) && p.method !== SHOP_PAID_METHOD;

/** which receipt a payment gets — by when it was paid against the pickup and the return */
export function receiptKindOf(b: Booking, p: PaymentEntry): ReceiptKind {
  if (p.kind === 'Advance') return 'advance';
  // a deposit is always taken for the rental: it goes on the handover receipt, never numbered as an advance
  if (p.kind === 'Deposit received') return 'handover';
  if (p.kind === 'Refund' || p.kind === 'Deposit returned') return 'final';
  const at = ms(p.at);
  const pick = b.checklists?.pickup?.at, ret = b.checklists?.return?.at;
  if (ret && at >= ms(ret) - 3 * HOUR) return 'final';
  if (pick) return at >= ms(pick) - 3 * HOUR ? 'handover' : 'advance';
  // older bookings without the handover forms: by the dates
  const day = p.at.slice(0, 10);
  if (b.status === 'Completed' && day >= b.endDate.slice(0, 10)) return 'final';
  if (b.status !== 'Confirmed' && day >= b.startDate.slice(0, 10)) return 'handover';
  return 'advance';
}

/** the rent and the deposit paid together at the pickup are one handover receipt */
function handoverGroup(b: Booking, list: PaymentEntry[], p: PaymentEntry) {
  return list.filter((x) => hasReceipt(x) && (x.kind === 'Payment' || x.kind === 'Deposit received')
    && receiptKindOf(b, x) === 'handover' && Math.abs(ms(x.at) - ms(p.at)) <= 2 * HOUR);
}

export function methodOf(method: string): ReceiptMethod {
  if (/cash/i.test(method)) return 'cash';
  if (/bank|transfer|deposit slip/i.test(method)) return 'bank';
  if (/card|visa|master|amex/i.test(method)) return 'card';
  return 'other';
}

const niceDate = (iso?: string) => (iso ? new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

/** the receipt for one payment of a booking — null when that payment gets none */
export function paymentReceiptFor(b: Booking, vehicle: Vehicle | undefined, entryId: string): PaymentReceipt | null {
  const list = ledgerOf(b);
  const p0 = list.find((x) => x.id === entryId);
  if (!p0 || !hasReceipt(p0)) return null;
  const kind = receiptKindOf(b, p0);
  const group = kind === 'handover' ? handoverGroup(b, list, p0) : [p0];
  const lead = group[0] ?? p0;
  const before = list.slice(0, list.indexOf(lead));
  const paidBefore = before.reduce((s, x) => s + billNet(x), 0);
  const depBefore = before.reduce((s, x) => s + depNet(x), 0);
  // the bill as it stood: charges added after this payment weren't on it yet
  const later = (b.charges ?? []).filter((c) => c.status === 'Charged' && c.at && ms(c.at) > ms(lead.at)).reduce((s, c) => s + c.amount, 0);
  const total = bookingBill(b) - later;

  // its number: CRC-ADV-K3F9-1 (the booking's code, then the how-manyth receipt of that kind)
  const code = bookingNo(b).split('-').pop()!;
  const leads: string[] = [];
  for (const x of list) {
    if (!hasReceipt(x) || receiptKindOf(b, x) !== kind) continue;
    const l = kind === 'handover' ? handoverGroup(b, list, x)[0] ?? x : x;
    if (!leads.includes(l.id)) leads.push(l.id);
  }
  const n = leads.indexOf(lead.id) + 1;
  const receiptNo = `CRC-${kind === 'advance' ? 'ADV' : kind === 'handover' ? 'HND' : 'FINAL'}-${code}-${n}`;

  const money = group.find((x) => x.kind !== 'Deposit received') ?? lead;
  const v = vehicle ? `${vehicle.brand} ${vehicle.model}${vehicle.vehicleNumber ? ` · ${vehicle.vehicleNumber}` : ''}` : '';
  const days = b.totalDays ? ` · ${b.totalDays} day${b.totalDays === 1 ? '' : 's'}` : '';
  const base = {
    kind, entryId: lead.id, bookingNo: bookingNo(b), receiptNo, date: niceDate(money.at),
    payee: b.customerName, vehicle: v, period: `${niceDate(b.startDate)} – ${niceDate(b.endDate)}${days}`,
    method: methodOf(money.method), methodText: money.method, reference: [money.receiptNo, ...group.filter((x) => x !== money).map((x) => x.receiptNo)].filter(Boolean).filter((r, i, a) => a.indexOf(r) === i).join(', '),
  };

  if (kind === 'advance') {
    const paid = paidBefore + billNet(p0);
    return { ...base, total, paid, due: Math.max(0, total - paid) };
  }
  if (kind === 'handover') {
    const rent = group.filter((x) => x.kind === 'Payment').reduce((s, x) => s + x.amount, 0);
    const deposit = group.filter((x) => x.kind === 'Deposit received').reduce((s, x) => s + x.amount, 0);
    const dueAtHandover = Math.max(0, total - paidBefore);
    return { ...base, total, paid: paidBefore, dueAtHandover, paidNow: rent + deposit, deposit, due: Math.max(0, dueAtHandover - rent) };
  }
  // final: what's owed after everything paid so far, the deposit included (− = the company gives it back)
  const finalDue = total - paidBefore - depBefore;
  const company = p0.kind === 'Refund' || p0.kind === 'Deposit returned';
  return { ...base, total, paid: paidBefore + depBefore, dueAtHandover: finalDue, paidNow: p0.amount,
    paidBy: company ? 'Company' : 'Customer', due: company ? finalDue + p0.amount : finalDue - p0.amount };
}

/* ---------- the picture, filled in ---------- */

interface Spot { x: number; y: number; size?: number; bold?: boolean; color?: string; right?: boolean; w?: number; center?: boolean }
interface Layout {
  img: string; W: number; H: number;
  bookingNo: Spot; receiptNo: Spot; date: Spot;
  payee: Spot; vehicle: Spot; period: Spot; reference: Spot;
  ticks: Record<ReceiptMethod, { x: number; y: number }>;
  amounts: Spot[];          // top to bottom, in the order of the picture's lines
  deposit?: Spot;
  /** final: "Paid (Customer/Company)" — the word circled for who paid */
  paidBy?: Record<'Customer' | 'Company', { x: number; y: number; w: number; h: number }>;
  /** the space above the "Authorized By" line, for the signature */
  sig: Box;
}
interface Box { x: number; y: number; w: number; h: number }
const RED = '#e3161d', INK = '#151515';
const head = (y: number) => ({ bookingNo: { x: 193, y, size: 29, bold: true, color: INK }, receiptNo: { x: 653, y, size: 29, bold: true, color: RED }, date: { x: 1146, y: y + 2, size: 26, bold: true, color: INK } });
const LAYOUT: Record<ReceiptKind, Layout> = {
  advance: {
    img: '/img/receipts/advance.png', W: 1448, H: 1086, ...head(247),
    payee: { x: 392, y: 340, w: 480 }, vehicle: { x: 392, y: 398, w: 480 }, period: { x: 392, y: 455, w: 480 }, reference: { x: 392, y: 572, w: 480 },
    ticks: { cash: { x: 400, y: 538 }, bank: { x: 498, y: 538 }, card: { x: 673, y: 538 }, other: { x: 776, y: 538 } },
    amounts: [{ x: 1402, y: 463, right: true }, { x: 1402, y: 522, right: true }, { x: 1395, y: 594, right: true, size: 30, bold: true, color: RED }],
    sig: { x: 880, y: 816, w: 355, h: 84 },
  },
  final: {
    img: '/img/receipts/final.png', W: 1448, H: 1086, ...head(247),
    payee: { x: 392, y: 386, w: 480 }, vehicle: { x: 392, y: 444, w: 480 }, period: { x: 392, y: 501, w: 480 }, reference: { x: 392, y: 618, w: 480 },
    ticks: { cash: { x: 400, y: 584 }, bank: { x: 498, y: 584 }, card: { x: 673, y: 584 }, other: { x: 776, y: 584 } },
    amounts: [{ x: 1402, y: 382, right: true }, { x: 1402, y: 449, right: true, size: 22 }, { x: 1402, y: 510, right: true, bold: true, color: RED },
      { x: 1402, y: 569, right: true }, { x: 1395, y: 640, right: true, size: 30, bold: true, color: RED }],
    paidBy: { Customer: { x: 966, y: 566, w: 108, h: 36 }, Company: { x: 1072, y: 566, w: 100, h: 36 } },
    sig: { x: 880, y: 816, w: 355, h: 84 },
  },
  handover: {
    img: '/img/receipts/handover.png', W: 1536, H: 1024,
    bookingNo: { x: 210, y: 224, size: 29, bold: true, color: INK }, receiptNo: { x: 697, y: 224, size: 29, bold: true, color: RED }, date: { x: 1212, y: 228, size: 26, bold: true, color: INK },
    payee: { x: 410, y: 308, w: 505 }, vehicle: { x: 410, y: 369, w: 505 }, period: { x: 410, y: 428, w: 505 }, reference: { x: 410, y: 552, w: 505 },
    ticks: { cash: { x: 418, y: 514 }, bank: { x: 521, y: 514 }, card: { x: 706, y: 514 }, other: { x: 817, y: 514 } },
    amounts: [{ x: 1480, y: 302, right: true }, { x: 1480, y: 371, right: true }, { x: 1480, y: 437, right: true, bold: true, color: RED },
      { x: 1480, y: 501, right: true }, { x: 1474, y: 575, right: true, size: 30, bold: true, color: RED }],
    deposit: { x: 589, y: 747, size: 24, bold: true, center: true, w: 256 },
    sig: { x: 935, y: 808, w: 355, h: 70 },
  },
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const lkr = (n: number) => `LKR ${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** a sum the company owes back is shown in brackets */
const signed = (n: number) => (n < 0 ? `(${lkr(n)})` : lkr(n));

/** the values for the right-hand column, in the picture's order */
export function amountTexts(r: PaymentReceipt): string[] {
  if (r.kind === 'advance') return [lkr(r.total), lkr(r.paid), lkr(r.due)];
  if (r.kind === 'handover') return [lkr(r.total), lkr(r.paid), lkr(r.dueAtHandover ?? 0), lkr(r.paidNow ?? 0), lkr(r.due)];
  return [lkr(r.total), lkr(r.paid), signed(r.dueAtHandover ?? 0), lkr(r.paidNow ?? 0), signed(r.due)];
}

/** what goes where on the picture — drawn as HTML for the print window, and straight onto a canvas for the PDF */
type Op =
  | { t: 'text'; s: Spot; text: string }
  | { t: 'tick'; x: number; y: number }
  | { t: 'ring'; x: number; y: number; w: number; h: number }
  | { t: 'sig'; src: string; x: number; y: number; w: number; h: number };

function opsFor(r: PaymentReceipt): Op[] {
  const L = LAYOUT[r.kind];
  const tk = L.ticks[r.method];
  const ref = r.method === 'other' ? [r.methodText, r.reference].filter(Boolean).join(' · ') : r.reference;
  const text = (s: Spot, v: string): Op => ({ t: 'text', s, text: v });
  return [
    text(L.bookingNo, r.bookingNo), text(L.receiptNo, r.receiptNo), text(L.date, r.date),
    text(L.payee, r.payee), text(L.vehicle, r.vehicle || '—'), text(L.period, r.period), text(L.reference, ref || '—'),
    { t: 'tick', x: tk.x - 12, y: tk.y - 23 },
    ...(L.paidBy && r.paidBy ? [{ t: 'ring' as const, ...L.paidBy[r.paidBy] }] : []),
    ...amountTexts(r).map((a, i) => text(L.amounts[i], a)),
    ...(L.deposit ? [text(L.deposit, r.deposit ? r.deposit.toLocaleString('en-US') : '—')] : []),
    ...(r.signature ? [{ t: 'sig' as const, src: r.signature, ...L.sig }] : []),
  ];
}

const FONT = `'Plus Jakarta Sans','Poppins',Arial,sans-serif`;
const LINE = 1.25;   // the text's line height: the letters sit (1.25 − 1) / 2 of their size below the spot's top

function opHtml(W: number, o: Op): string {
  if (o.t === 'tick') return `<div class="t tick" style="left:${o.x}px;top:${o.y}px">✓</div>`;
  if (o.t === 'sig') return `<img class="sig" src="${esc(o.src)}" alt="" style="left:${o.x}px;top:${o.y}px;width:${o.w}px;height:${o.h}px">`;
  if (o.t === 'ring') return `<div class="ring" style="left:${o.x}px;top:${o.y}px;width:${o.w}px;height:${o.h}px"></div>`;
  const s = o.s, size = s.size ?? 25;
  const pos = s.right ? `right:${W - s.x}px;text-align:right;` : s.center ? `left:${s.x - (s.w ?? 0) / 2}px;width:${s.w}px;text-align:center;` : `left:${s.x}px;`;
  const width = s.w && !s.center ? `max-width:${s.w}px;` : '';
  return `<div class="t" style="${pos}top:${s.y}px;font-size:${size}px;${s.bold ? 'font-weight:700;' : ''}color:${s.color ?? INK};${width}">${esc(o.text)}</div>`;
}

/** the receipt as one fixed-size block (the picture's own pixels), for the print window */
export function paymentReceiptBlock(r: PaymentReceipt, origin = typeof location !== 'undefined' ? location.origin : ''): string {
  const L = LAYOUT[r.kind];
  return `<div class="rc" style="width:${L.W}px;height:${L.H}px"><img src="${origin}${L.img}" alt="">${opsFor(r).map((o) => opHtml(L.W, o)).join('')}</div>`;
}
const STYLE = `
  *{box-sizing:border-box;margin:0;padding:0}
  body{background:#e9ebef;font-family:'Plus Jakarta Sans','Poppins',Arial,sans-serif}
  .rc{position:relative;background:#fff;overflow:hidden}
  .rc img{position:absolute;left:0;top:0;width:100%;height:100%}
  .rc img.sig{left:auto;top:auto;object-fit:contain;object-position:center bottom}
  .t{position:absolute;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:1.25;letter-spacing:.1px}
  .ring{position:absolute;border:3px solid ${RED};border-radius:50%}
  .tick{font-size:34px;font-weight:800;color:${RED};line-height:1}
  .page{padding:24px;display:flex;justify-content:center}
  .page .rc{box-shadow:0 4px 24px rgba(0,0,0,.12);zoom:.8}
  @page{size:A4 landscape;margin:0}
  @media print{body{background:#fff}.page{padding:0}.page .rc{box-shadow:none;zoom:.72}}
`;

export function paymentReceiptHtml(r: PaymentReceipt): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(r.receiptNo)} — ${esc(r.payee)}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;600;700;800&display=swap">
<style>${STYLE}</style></head><body><div class="page">${paymentReceiptBlock(r)}</div></body></html>`;
}

/**
 * The Receipt button on a payment: asks whose signature goes on the "Authorized by" line, then opens it to print / save
 * (the click on the answer lets the window open without the pop-up blocker stopping it).
 * Resolves false when there's no receipt for it, the window was blocked, or the asking was cancelled (null).
 */
export async function printPaymentReceipt(b: Booking, vehicle: Vehicle | undefined, entryId: string,
  /** usual: don't ask, put the usual signature (to look at the receipt as it is sent) */
  opts: { usual?: boolean } = {}): Promise<boolean | null> {
  const r = paymentReceiptFor(b, vehicle, entryId);
  if (!r) return false;
  const who = opts.usual ? await defaultSignature().catch(() => null) : await askSignatory('this receipt');
  if (who === undefined) return null;
  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.write(paymentReceiptHtml({ ...r, signature: who?.image }));
  w.document.close();
  return true;
}

/** a picture drawn into a box, kept in shape, sitting on the box's bottom (the signature line) */
function drawContained(g: CanvasRenderingContext2D, img: HTMLImageElement, o: Box) {
  const k = Math.min(o.w / img.naturalWidth, o.h / img.naturalHeight);
  const w = img.naturalWidth * k, h = img.naturalHeight * k;
  g.drawImage(img, o.x + (o.w - w) / 2, o.y + o.h - h, w, h);
}

/** a text cut to fit its line, with "…" */
function fitText(g: CanvasRenderingContext2D, text: string, max?: number) {
  if (!max || g.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && g.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t}…`;
}

/** the filled receipt drawn on a canvas — the picture, then each value where it belongs */
export async function paymentReceiptCanvas(r: PaymentReceipt, scale = 1.25): Promise<HTMLCanvasElement> {
  const L = LAYOUT[r.kind];
  const img = new Image();
  img.src = `${location.origin}${L.img}`;
  await img.decode();
  const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
  await Promise.all(['400 25px', '700 29px', '800 34px'].map((w) => fonts?.load(`${w} ${FONT}`).catch(() => undefined)));
  const c = document.createElement('canvas');
  c.width = Math.round(L.W * scale); c.height = Math.round(L.H * scale);
  const g = c.getContext('2d')!;
  g.scale(scale, scale);
  g.fillStyle = '#fff'; g.fillRect(0, 0, L.W, L.H);
  g.drawImage(img, 0, 0, L.W, L.H);
  g.textBaseline = 'top';
  for (const o of opsFor(r)) {
    if (o.t === 'sig') {
      const sig = new Image();
      sig.src = o.src;
      const ok = await sig.decode().then(() => true, () => false);
      if (ok && sig.naturalWidth) drawContained(g, sig, o);
    } else if (o.t === 'ring') {
      g.strokeStyle = RED; g.lineWidth = 3;
      g.beginPath(); g.ellipse(o.x + o.w / 2, o.y + o.h / 2, o.w / 2, o.h / 2, 0, 0, Math.PI * 2); g.stroke();
    } else if (o.t === 'tick') {
      g.font = `800 34px ${FONT}`; g.fillStyle = RED; g.textAlign = 'left';
      g.fillText('✓', o.x, o.y);
    } else {
      const s = o.s, size = s.size ?? 25;
      g.font = `${s.bold ? 700 : 400} ${size}px ${FONT}`;
      g.fillStyle = s.color ?? INK;
      g.textAlign = s.right ? 'right' : s.center ? 'center' : 'left';
      g.fillText(fitText(g, o.text, s.w), s.x, s.y + ((LINE - 1) / 2) * size);
    }
  }
  return c;
}

/** the filled receipt as a one-page PDF the shape of the picture */
export async function paymentReceiptPdf(r: PaymentReceipt): Promise<Blob | null> {
  try {
    const L = LAYOUT[r.kind];
    const [canvas, { default: jsPDF }] = await Promise.all([paymentReceiptCanvas(r), import('jspdf')]);
    const wMm = 297, hMm = (wMm * L.H) / L.W;
    const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: [wMm, hMm] });
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, wMm, hMm);
    return pdf.output('blob');
  } catch (e) {
    console.error('[payment receipt] PDF failed:', e);
    return null;
  }
}

/** made, stored in the private receipts store, and a 30-day link to send */
export async function paymentReceiptLink(b: Booking, vehicle: Vehicle | undefined, entryId: string): Promise<string | null> {
  const r = paymentReceiptFor(b, vehicle, entryId);
  if (!r) return null;
  // sent without anyone to ask: the usual signature (Permissions → Team)
  const sig = await defaultSignature().catch(() => null);
  const blob = await paymentReceiptPdf({ ...r, signature: sig?.image });
  if (!blob) return null;
  const { uploadReceiptPdf } = await import('./printReceipt');
  return uploadReceiptPdf(b.id, blob);
}

/** Settings → Documents: each receipt filled with made-up values, to see how it looks */
export function sampleReceipt(kind: ReceiptKind): PaymentReceipt {
  const base = { entryId: 'sample', bookingNo: 'CRC-2026-K3F9', date: '5 Dec 2026', payee: 'Sample Customer', vehicle: 'Toyota Raize · CBW-0242',
    period: '5 Dec 2026 – 12 Dec 2026 · 7 days', method: 'cash' as const, methodText: 'Cash', reference: 'Sample' };
  if (kind === 'advance') return { ...base, kind, receiptNo: 'CRC-ADV-K3F9-1', method: 'bank', methodText: 'Bank transfer', total: 52500, paid: 10000, due: 42500 };
  if (kind === 'handover') return { ...base, kind, receiptNo: 'CRC-HND-K3F9-1', total: 52500, paid: 10000, dueAtHandover: 42500, paidNow: 72500, deposit: 30000, due: 0 };
  return { ...base, kind, receiptNo: 'CRC-FINAL-K3F9-1', total: 58500, paid: 82500, dueAtHandover: -24000, paidNow: 24000, paidBy: 'Company', due: 0 };
}

/** open a sample receipt in a new window (inside the click, so pop-up blockers allow it) */
export function previewReceipt(kind: ReceiptKind): boolean {
  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.write(paymentReceiptHtml(sampleReceipt(kind)));
  w.document.close();
  return true;
}
