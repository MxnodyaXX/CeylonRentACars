/* =====================================================================
   Settings → Agreement documents: the company's three Word agreements —
   vehicle owners, drivers, renters (customers) — edited in the browser.

   Upload the .docx once: the body (text, headings, lists, tables) becomes editable; the cover page,
   the letterhead at the top of every page and the footer at the bottom come out as pictures and are
   printed the same way on every page. Every save is a new version (the latest is the one in use);
   an older one can be put back. Print → PDF, or download a copy that opens in Word.

   Table agreement_documents + pictures in the public vehicle-images bucket under templates/documents/
   (security/43_agreement_documents.sql).
   ===================================================================== */
import { supabase, supabaseEnabled } from './supabase';
import { fillHtml } from './agreementFields';

export type AgreementKind = 'owner' | 'driver' | 'renter';
export const AGREEMENT_KINDS: { kind: AgreementKind; label: string; title: string; file: string; who: string }[] = [
  { kind: 'owner', label: 'Vehicle owners', title: 'Vehicle Owner & Rental Management Agreement', file: 'CRC_Owner_Agreement', who: 'owners who list their car with us' },
  { kind: 'driver', label: 'Drivers', title: 'Driver Agreement', file: 'CRC_Driver_Agreement', who: 'the drivers who work with us' },
  { kind: 'renter', label: 'Renters', title: 'Vehicle Rental Agreement', file: 'CRC_Rental_Agreement', who: 'customers who rent a car' },
];
export const kindInfo = (k: AgreementKind) => AGREEMENT_KINDS.find((x) => x.kind === k)!;

export interface AgreementDoc {
  id: string;
  kind: AgreementKind;
  version: number;
  title: string;
  html: string;
  /** full-page cover (first page); letterhead banner on top of every page; footer at the bottom of every page */
  cover?: string;
  header?: string;
  footer?: string;
  note?: string;
  sourceName?: string;
  createdBy?: string;
  createdAt: string;
}

const fromDb = (r: Record<string, unknown>): AgreementDoc => ({
  id: r.id as string, kind: r.kind as AgreementKind, version: r.version as number, title: r.title as string, html: r.html as string,
  cover: (r.cover as string) || undefined, header: (r.header as string) || undefined, footer: (r.footer as string) || undefined,
  note: (r.note as string) || undefined, sourceName: (r.source_name as string) || undefined,
  createdBy: (r.created_by as string) || undefined, createdAt: r.created_at as string,
});

const missingTable = (e: { message?: string }) => /agreement_documents/.test(e.message ?? '');
const RUN_SQL = 'Run admin/supabase/security/43_agreement_documents.sql in the Supabase SQL Editor first.';

/** Every version of one agreement, newest (the one in use) first */
export async function loadVersions(kind: AgreementKind): Promise<AgreementDoc[]> {
  if (!supabaseEnabled) return [];
  const { data, error } = await supabase.from('agreement_documents').select('*').eq('kind', kind).order('version', { ascending: false });
  if (error) throw missingTable(error) ? new Error(RUN_SQL) : error;
  return (data ?? []).map(fromDb);
}

/** Save as a new version */
export async function saveVersion(d: Omit<AgreementDoc, 'id' | 'version' | 'createdAt' | 'createdBy'>, by: string): Promise<AgreementDoc> {
  const { data: last } = await supabase.from('agreement_documents').select('version').eq('kind', d.kind).order('version', { ascending: false }).limit(1);
  const version = ((last?.[0]?.version as number | undefined) ?? 0) + 1;
  const { data, error } = await supabase.from('agreement_documents').insert({
    kind: d.kind, version, title: d.title, html: d.html, cover: d.cover ?? null, header: d.header ?? null, footer: d.footer ?? null,
    note: d.note ?? null, source_name: d.sourceName ?? null, created_by: by,
  }).select('*').single();
  if (error) throw missingTable(error) ? new Error(RUN_SQL) : /duplicate key/.test(error.message) ? new Error('Someone saved this agreement at the same time — open it again and save.') : error;
  return fromDb(data);
}

/* ── Pictures ─────────────────────────────────────────────────────────── */
async function sha1(bytes: Uint8Array): Promise<string> {
  const h = await crypto.subtle.digest('SHA-1', bytes as BufferSource);
  return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 20);
}

/** Upload a picture (same picture = same file, so re-imports don't pile up copies) → its public link */
export async function uploadPicture(kind: AgreementKind, bytes: Uint8Array, type: string): Promise<string> {
  const ext = type.includes('png') ? 'png' : type.includes('gif') ? 'gif' : type.includes('webp') ? 'webp' : 'jpg';
  const path = `templates/documents/${kind}/${await sha1(bytes)}.${ext}`;
  // no upsert: replacing needs a read rule the public bucket doesn't have. The name is the picture's
  // fingerprint, so "already there" means this exact picture is already uploaded — fine.
  const { error } = await supabase.storage.from('vehicle-images').upload(path, new Blob([bytes as BlobPart], { type }), { cacheControl: '31536000', contentType: type });
  if (error && !/already exists|duplicate|409/i.test(`${error.message} ${(error as { statusCode?: string }).statusCode ?? ''}`)) throw new Error(`The picture was not uploaded: ${error.message}`);
  return supabase.storage.from('vehicle-images').getPublicUrl(path).data.publicUrl;
}

/* ── Word → editable ──────────────────────────────────────────────────── */
// Word's own styles → plain HTML the editor understands
const STYLE_MAP = [
  "p[style-name='Title'] => h1:fresh",
  "p[style-name='Subtitle'] => h2:fresh",
  "p[style-name='List Bullet'] => ul > li:fresh",
  "p[style-name='List Paragraph'] => ul > li:fresh",
  "p[style-name='No Spacing'] => p:fresh",
  'u => u',
];

/** The first picture of a header / footer part (Word keeps the letterhead there, which the converter skips) */
async function partPicture(zip: import('jszip'), part: 'header' | 'footer'): Promise<{ bytes: Uint8Array; type: string } | null> {
  const names = Object.keys(zip.files).filter((n) => new RegExp(`^word/${part}\\d*\\.xml$`).test(n)).sort();
  for (const name of names) {
    const xml = await zip.file(name)!.async('string');
    const id = xml.match(/r:embed="([^"]+)"/)?.[1];
    if (!id) continue;
    const rels = await zip.file(name.replace('word/', 'word/_rels/') + '.rels')?.async('string');
    const target = rels?.match(new RegExp(`Id="${id}"[^>]*Target="([^"]+)"`))?.[1] ?? rels?.match(new RegExp(`Target="([^"]+)"[^>]*Id="${id}"`))?.[1];
    if (!target) continue;
    const file = zip.file(`word/${target.replace(/^\.\//, '')}`);
    if (!file) continue;
    const bytes = await file.async('uint8array');
    return { bytes, type: /\.jpe?g$/i.test(target) ? 'image/jpeg' : 'image/png' };
  }
  return null;
}

/** A picture filling a whole A4 page — the cover */
const isCover = (alt: string | undefined, w: number, h: number) =>
  /cover/i.test(alt ?? '') || (w >= 1500 && Math.abs(h / w - 297 / 210) < 0.06);

function pngSize(b: Uint8Array): [number, number] {
  if (b[0] === 0x89 && b[1] === 0x50) return [(b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19], (b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23]];
  return [0, 0];
}

export interface Imported { html: string; cover?: string; header?: string; footer?: string; warnings: string[] }

/** Read a .docx: the body as HTML, and the cover, letterhead and footer as pictures */
export async function importDocx(file: File, kind: AgreementKind, onStep?: (text: string) => void): Promise<Imported> {
  if (!/\.docx$/i.test(file.name)) throw new Error('Choose a Word file (.docx). An old .doc file: open it in Word and Save As .docx first.');
  const [{ default: JSZip }, mammoth] = await Promise.all([import('jszip'), import('mammoth')]);
  const buf = await file.arrayBuffer();
  onStep?.('Reading the Word file…');
  const zip = await JSZip.loadAsync(buf);

  onStep?.('Uploading the letterhead and footer…');
  const [head, foot] = await Promise.all([partPicture(zip, 'header'), partPicture(zip, 'footer')]);
  const header = head ? await uploadPicture(kind, head.bytes, head.type) : undefined;
  const footer = foot ? await uploadPicture(kind, foot.bytes, foot.type) : undefined;

  onStep?.('Converting the text and tables…');
  let cover: string | undefined;
  const result = await mammoth.convertToHtml({ arrayBuffer: buf }, {
    styleMap: STYLE_MAP,
    convertImage: mammoth.images.imgElement(async (img) => {
      const b64 = await img.read('base64');
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const [w, h] = pngSize(bytes);
      const alt = (img as { altText?: string }).altText;   // there, but not in mammoth's types
      if (isCover(alt, w, h)) {
        cover ??= await uploadPicture(kind, bytes, img.contentType);
        return { src: '', alt: '__cover__' };          // taken out of the text below
      }
      return { src: await uploadPicture(kind, bytes, img.contentType), alt: alt ?? '' };
    }),
  });
  const html = cleanImported(result.value);
  const warnings = [...new Set(result.messages.filter((m) => m.type === 'warning').map((m) => m.message))]
    .filter((m) => !/v:fill|v:stroke|imagedata|office\}lock|tblPrEx|Unrecognised (paragraph|run) style/.test(m));
  return { html, cover, header, footer, warnings };
}

/** Tidy what the converter gives: the cover's place, empty paragraphs left by pictures, Word's bullets in tables */
export function cleanImported(html: string): string {
  return html
    .replace(/<img[^>]*alt="__cover__"[^>]*\/?>/g, '')
    .replace(/<p>(\s|<strong>\s*<\/strong>|<em>\s*<\/em>)*<\/p>/g, '')
    // "• Name" bullets used as labels inside table cells → plain bold labels
    .replace(/<td><ul><li>([\s\S]*?)<\/li><\/ul><\/td>/g, '<td><p>$1</p></td>')
    .trim();
}

/* ── Print / PDF and Word ─────────────────────────────────────────────── */
const SAFE_TAGS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'STRONG', 'B', 'EM', 'I', 'U', 'S', 'BR', 'HR', 'UL', 'OL', 'LI', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH', 'COLGROUP', 'COL', 'IMG', 'A', 'SPAN', 'BLOCKQUOTE', 'CODE', 'PRE', 'SUB', 'SUP']);
const SAFE_ATTRS = new Set(['style', 'class', 'colspan', 'rowspan', 'colwidth', 'src', 'alt', 'href', 'width', 'height', 'data-type', 'data-field', 'data-label', 'data-line', 'data-width']);

/** Only the tags and attributes an agreement uses — the saved text is printed inside the admin site, so no scripts or event handlers */
export function safeHtml(html: string): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const walk = (el: Element) => {
    for (const c of [...el.children]) {
      if (!SAFE_TAGS.has(c.tagName)) { if (/^(SCRIPT|STYLE|IFRAME|OBJECT|EMBED|LINK|META|FORM|INPUT|BUTTON|TEXTAREA|SELECT|SVG|MATH)$/.test(c.tagName)) c.remove(); else { walk(c); c.replaceWith(...c.childNodes); } continue; }
      for (const a of [...c.attributes]) {
        const v = a.value.trim().toLowerCase();
        if (!SAFE_ATTRS.has(a.name) || ((a.name === 'src' || a.name === 'href') && !/^(https?:|mailto:|tel:|data:image\/|#)/.test(v)) || (a.name === 'style' && /url\(|expression|javascript/.test(v))) c.removeAttribute(a.name);
      }
      walk(c);
    }
  };
  walk(doc.body);
  return doc.body.innerHTML;
}

/** a picture link: only http(s) */
const pic = (u?: string) => (u && /^https?:\/\//i.test(u) ? u : undefined);
/** the saved row, made safe to put on a page; fields not filled in print as a line to write on */
const safeDoc = (doc: AgreementDoc): AgreementDoc => ({ ...doc, html: fillHtml(safeHtml(doc.html), {}), cover: pic(doc.cover), header: pic(doc.header), footer: pic(doc.footer) });
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/** The look shared by the editor, the print and the Word copy */
export const DOC_CSS = `
  .crc-doc { font-family: Arial, 'Helvetica Neue', sans-serif; font-size: 10.5pt; line-height: 1.5; color: #111; }
  .crc-doc h1 { font-size: 13pt; font-weight: 700; color: #c8102e; margin: 16pt 0 6pt; padding-bottom: 3pt; border-bottom: 1.5px solid #c8102e; text-transform: uppercase; }
  .crc-doc h2 { font-size: 11.5pt; font-weight: 700; margin: 12pt 0 4pt; }
  .crc-doc h3 { font-size: 10.5pt; font-weight: 700; margin: 10pt 0 3pt; }
  .crc-doc p { margin: 0 0 5pt; }
  .crc-doc ul, .crc-doc ol { margin: 0 0 6pt; padding-left: 20pt; }
  .crc-doc li { margin: 0 0 2pt; }
  .crc-doc li p { margin: 0; }
  .crc-doc table { border-collapse: collapse; width: 100%; margin: 4pt 0 8pt; }
  .crc-doc td, .crc-doc th { vertical-align: top; padding: 3pt 5pt; border: 1px solid #d9d9d9; }
  .crc-doc td p, .crc-doc th p { margin: 0; }
  .crc-doc th { background: #f3f3f3; text-align: left; }
  .crc-doc img { max-width: 100%; height: auto; }
  .crc-doc hr { border: 0; border-top: 1px solid #999; margin: 10pt 0; }
  .crc-doc .on-line { display: inline-block; border-bottom: 1px dotted #444; padding: 0 4px; line-height: 1.25; }
  .crc-doc .page-break { page-break-after: always; break-after: page; height: 0; border: 0; }
`;

/** Print window: the cover on its own page, then the text with the letterhead and footer on every page */
export function printAgreementDoc(doc: AgreementDoc): boolean {
  const d = safeDoc(doc);
  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(d.title)} — v${d.version}</title>
<style>
  @page { size: A4; margin: 0; }
  html, body { margin: 0; }
  ${DOC_CSS}
  .cover { width: 210mm; height: 297mm; page-break-after: always; break-after: page; }
  .cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
  table.frame { width: 100%; border-collapse: collapse; }
  table.frame > thead td, table.frame > tfoot td, table.frame > tbody > tr > td { padding: 0; border: 0; }
  .head img, .foot img { width: 100%; display: block; }
  .head { padding: 6mm 0 2mm; } .foot { padding: 2mm 0 5mm; }
  .head-space { height: 30mm; } .foot-space { height: 18mm; }
  .body { padding: 0 18mm; }
  @media screen { body { background: #888; } .sheet { background: #fff; width: 210mm; margin: 10px auto; } }
</style></head><body><div class="sheet">
${d.cover ? `<div class="cover"><img src="${esc(d.cover)}" alt=""></div>` : ''}
<table class="frame">
  ${d.header ? `<thead><tr><td><div class="head"><img src="${esc(d.header)}" alt=""></div></td></tr></thead>` : '<thead><tr><td><div style="height:15mm"></div></td></tr></thead>'}
  ${d.footer ? `<tfoot><tr><td><div class="foot"><img src="${esc(d.footer)}" alt=""></div></td></tr></tfoot>` : '<tfoot><tr><td><div style="height:12mm"></div></td></tr></tfoot>'}
  <tbody><tr><td><div class="body crc-doc">${d.html}</div></td></tr></tbody>
</table></div>
<script>
  // wait for the pictures, then open the print dialog
  Promise.all([...document.images].map((i) => i.complete ? 0 : new Promise((r) => { i.onload = i.onerror = r; }))).then(() => setTimeout(() => window.print(), 150));
</script></body></html>`);
  w.document.close();
  return true;
}

/** A copy that opens in Word (.doc made from the same HTML — Word keeps the text, tables and pictures) */
export function wordFile(doc: AgreementDoc): Blob {
  const d = safeDoc(doc);
  const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head><meta charset="utf-8"><title>${esc(d.title)}</title>
<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom></w:WordDocument></xml><![endif]-->
<style>@page Section1 { size: 21cm 29.7cm; margin: 2cm 2cm 2cm 2cm; } div.Section1 { page: Section1; } ${DOC_CSS.replace(/\.crc-doc /g, '')}</style></head>
<body><div class="Section1">
${d.cover ? `<p style="text-align:center"><img src="${esc(d.cover)}" width="600"></p><br clear="all" style="page-break-before:always">` : ''}
${d.header ? `<p><img src="${esc(d.header)}" width="640"></p>` : ''}
${d.html.replace(/<hr class="page-break"[^>]*>/g, '<br clear="all" style="page-break-before:always">')}
${d.footer ? `<p><img src="${esc(d.footer)}" width="640"></p>` : ''}
</div></body></html>`;
  return new Blob(['﻿', html], { type: 'application/msword' });
}

export function downloadWord(d: AgreementDoc, forWhom?: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(wordFile(d));
  const who = (forWhom ?? '').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  a.download = who ? `${kindInfo(d.kind).file}_${who}.doc` : `${kindInfo(d.kind).file}_v${d.version}.doc`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
