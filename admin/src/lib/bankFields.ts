import { BANK_FIELDS, type TplElement } from './agreementTemplate';

/*
 * Puts the company's bank fields on a design: beside its own "Bank Name", "Account Name", "Account Num", "Branch" rows
 * (in the box with the ":" when there is one). A design without such rows gets a small block of its own.
 */
const ROWS: [RegExp, string][] = [
  [/^(bank|bank name)\s*:?$/i, 'companyBankName'],
  [/^(account|a\/c|acc\.?) (holder( name)?|name)\s*:?$/i, 'companyAccountName'],
  [/^(account|a\/c|acc\.?) (num(ber)?|no)\.?\s*:?$/i, 'companyAccountNo'],
  [/^(bank )?branch( name)?\s*:?$/i, 'companyBankBranch'],
];

export function placeBankFields(elements: TplElement[], values: Record<string, string>, at: { page: number; y: number; w: number }, newId: () => string): { elements: TplElement[]; added: number } {
  const token = (k: string) => `{{${k}}}`;
  const has = (k: string) => elements.some((e) => (e.text ?? '').includes(token(k)));
  let out = [...elements], added = 0, rows = 0;
  for (const label of elements) {
    if (label.kind !== 'text') continue;
    const key = ROWS.find(([re]) => re.test((label.text ?? '').trim()))?.[1];
    if (!key) continue;
    rows++;
    if (has(key)) continue;
    const mid = (e: TplElement) => e.y + e.h / 2;
    const beside = elements.filter((e) => e.kind === 'text' && e.id !== label.id && (e.zone ?? '') === (label.zone ?? '') && (label.zone || e.page === label.page)
      && e.x > label.x && Math.abs(mid(e) - mid(label)) < Math.max(2, label.h * 0.45)).sort((a, b) => a.x - b.x)[0];
    const box = beside && /^:?$/.test((beside.text ?? '').trim()) ? beside : undefined;
    if (box && box.w >= 25) {
      const colon = (box.text ?? '').includes(':');
      out = out.map((e) => (e.id === box.id ? { ...e, text: `${colon ? ': ' : ''}${token(key)}`, fit: true } : e));
    } else {
      // a narrow ":" (or nothing): the field goes right after it
      const x = box ? box.x + box.w + 1 : label.x + label.w + 2;
      out.push({ ...label, id: newId(), text: token(key), x: +x.toFixed(1), w: Math.max(20, Math.min(80, +(at.w - 10 - x).toFixed(1))), fit: true, bold: false, align: 'left' });
    }
    added++;
  }
  if (!rows) {
    BANK_FIELDS.filter((f) => values[f.key] && !has(f.key)).forEach((f, i) => {
      const y = +(at.y + i * 6).toFixed(1), base = { page: at.page, kind: 'text' as const, y, h: 5.5, size: 10, fit: true, color: '#111111' };
      out.push({ ...base, id: newId(), x: 15, w: 35, text: f.label, bold: true }, { ...base, id: newId(), x: 51, w: 85, text: `: ${token(f.key)}` });
      added++;
    });
  }
  return { elements: out, added };
}
