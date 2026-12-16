import type { TplElement } from './agreementTemplate';

/*
 * "Fill in the fields" (Agreement design): reads the agreement PDF's text, finds its blanks — the empty cell after "Label :",
 * the ____ lines and the ☐ boxes — and puts the booking field that belongs there on each.
 * A blank it doesn't know (chassis no., final remarks…) stays empty, to write by hand.
 */

/** a piece of text on a page, in mm (y = its baseline from the top) */
export interface PdfWord { s: string; x: number; y: number; w: number }
export interface PdfTextPage { w: number; h: number; words: PdfWord[] }
export interface FoundFields { elements: TplElement[]; unknown: string[] }

const FONT = "Calibri, Carlito, 'Segoe UI', sans-serif";
const BLANK = /_{3,}/;

/** label (without its bullet, small letters) → field; first match wins */
const LABELS: [RegExp, string][] = [
  [/^(client|renter|lessee|customer)\b(?!.*signature)/, 'customerName'],
  [/nic|passport/, 'nic'],
  [/licen[cs]e/, 'licence'],
  [/address/, 'address'],
  [/telephone|mobile|phone|contact/, 'mobile'],
  [/e-?mail/, 'email'],
  [/registration|vehicle no|plate/, 'vehicleNo'],
  [/vehicle condition/, 'returnCondition'],
  [/^(vehicle|vehicle make.*|make.*model)$/, 'makeModel'],
  [/^colou?r/, 'colour'],
  [/^(rental type|term)$/, 'termType'],
  [/^(from|pick-?up( date)?)$/, 'pickupDate'],
  [/^(to|return( date)?)$/, 'returnDate'],
  [/rental rate|^rate/, 'rateAmount'],
  [/security deposit|^deposit/, 'depositAgreed'],
  [/payment method/, 'paymentMethod'],
  [/odometer.*(handover|pick-?up|start)/, 'pickupOdometer'],
  [/odometer.*(return|end)/, 'returnOdometer'],
  [/total km|km driven/, 'kmDriven'],
  [/fuel.*return/, 'returnFuel'],
  [/fuel.*(handover|pick-?up)/, 'pickupFuel'],
  [/damage.*return/, 'returnDamage'],
  [/damage.*(handover|pick-?up)/, 'pickupDamage'],
  [/^name.*designation/, 'signedBy'],
  [/^name$/, 'customerName'],
  [/^date$/, 'agreementDate'],
];

/** words; a long run of text is cut into words by its length, so a blank inside it keeps its place */
function wordsOf(list: PdfWord[]): PdfWord[] {
  return list.flatMap((it) => {
    const parts = [...it.s.matchAll(/_+|[☐□]|[^\s_☐□]+/g)];
    if (parts.length === 1 && parts[0][0] === it.s) return [it];
    const per = it.w / Math.max(1, it.s.length);
    return parts.map((m) => ({ s: m[0], x: it.x + per * m.index!, y: it.y, w: per * m[0].length }));
  });
}

function linesOf(words: PdfWord[]): PdfWord[][] {
  const out: PdfWord[][] = [];
  for (const w of [...words].sort((a, b) => a.y - b.y)) {
    const l = out[out.length - 1];
    if (l && Math.abs(l[0].y - w.y) < 1.2) l.push(w); else out.push([w]);
  }
  return out.map((l) => l.sort((a, b) => a.x - b.x));
}

export function findFields(pages: PdfTextPage[], newId: () => string): FoundFields {
  const elements: TplElement[] = [], unknown: string[] = [];
  pages.forEach((pg, page) => {
    const r1 = (n: number) => +n.toFixed(1);
    /** a field whose text sits on the line's own baseline */
    const text = (key: string, x: number, base: number, w: number) => elements.push({ id: newId(), page, kind: 'text', x: r1(x), y: r1(base - 3.7), w: r1(w), h: 5.5,
      text: `{{${key}}}`, size: 11, fit: true, color: '#0b1a3a', font: FONT });
    const sign = (field: string, x: number, base: number, w: number) => elements.push({ id: newId(), page, kind: 'signature', field, x: r1(x), y: r1(base - 5.6), w: r1(Math.min(w, 45)), h: 8 });

    for (const line of linesOf(wordsOf(pg.words.filter((w) => w.s.trim())))) {
      const c = line.findIndex((w) => w.s === ':');
      if (c < 1) {
        // "entered into on this ____ day of ______ 20___"
        line.forEach((w, i) => {
          if (!/_{2,}/.test(w.s)) return;
          const next = line[i + 1]?.s.toLowerCase() ?? '', prev = line[i - 1]?.s.toLowerCase() ?? '';
          if (next === 'day') text('agreementDay', w.x, w.y, w.w);
          else if (prev === 'of') text('agreementMonth', w.x, w.y, w.w);
          else if (prev === '20') text('agreementYear', w.x, w.y, w.w);
        });
        continue;
      }
      const label = line.slice(0, c).map((w) => w.s).join(' ').replace(/^[^\p{L}\p{N}]+/u, '').trim().toLowerCase();
      const after = line.slice(c + 1), base = line[c].y;
      const isSign = /signature/.test(label), forCompany = /^for\b|lessor|representative/.test(label);
      const key = LABELS.find(([re]) => re.test(label))?.[1];
      // a signature with its own "Date:" beside it is the one at the return (the confirmation of the readings)
      const atReturn = (isSign || forCompany) && after.some((w) => /^date:?$/i.test(w.s));

      const boxes = after.filter((w) => /^[☐□]$/.test(w.s));
      if (boxes.length) {
        if (!key) { unknown.push(label); continue; }
        boxes.forEach((b, i) => {
          const end = boxes[i + 1]?.x ?? Infinity;
          const equals = after.filter((w) => w.x > b.x && w.x < end && w !== b).map((w) => w.s).join(' ');
          elements.push({ id: newId(), page, kind: 'check', x: r1(b.x), y: r1(base - 3.9), w: r1(b.w), h: 4.4, size: 11, color: '#0b1a3a', field: key, equals });
        });
        continue;
      }
      if (!after.length) {
        const x = line[c].x + 4.8, w = pg.w - 18 - x;   // the whole cell
        if (isSign) sign('pickup', x, base, w);
        else if (forCompany) sign('company', x, base, w);
        else if (key) text(key, x, base, w);
        else unknown.push(label);
        continue;
      }
      after.forEach((b, i) => {
        if (!BLANK.test(b.s)) return;
        const before = after[i - 1]?.s.toLowerCase() ?? '';
        if (before.startsWith('time')) { const t = key === 'returnDate' ? 'returnTime' : key === 'pickupDate' ? 'pickupTime' : ''; if (t) text(t, b.x, base, b.w); return; }
        if (before.startsWith('date')) { text(atReturn ? 'returnedOn' : 'agreementDate', b.x, base, b.w); return; }
        if (isSign) return void sign(atReturn ? 'return' : 'pickup', b.x, base, b.w);
        // the company signs the return by hand: its signature must not be there before the car is back
        if (forCompany) { if (atReturn) unknown.push(label); else sign('company', b.x, base, b.w); return; }
        if (key) text(key, b.x, base, b.w); else unknown.push(label);
      });
    }
  });
  return { elements, unknown };
}

/** The new ones that aren't on something already placed (so it can be pressed again, or after placing some by hand) */
export function withoutOverlap(found: TplElement[], placed: TplElement[]): TplElement[] {
  const on = placed.filter((e) => !e.zone && ['text', 'check', 'signature'].includes(e.kind));
  return found.filter((f) => !on.some((e) => e.page === f.page
    && Math.min(e.x + e.w, f.x + f.w) - Math.max(e.x, f.x) > 1 && Math.min(e.y + e.h, f.y + f.h) - Math.max(e.y, f.y) > 1.5));
}

/** The PDF's text with its places (pdf.js is loaded only here) */
export async function pdfTextPages(file: File): Promise<PdfTextPage[]> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const MM = 25.4 / 72, out: PdfTextPage[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i), v = p.getViewport({ scale: 1 });
    const words = (await p.getTextContent()).items.flatMap((it) => ('str' in it && it.str.trim()
      ? [{ s: it.str, x: it.transform[4] * MM, y: (v.height - it.transform[5]) * MM, w: it.width * MM }] : []));
    out.push({ w: v.width * MM, h: v.height * MM, words });
  }
  return out;
}
