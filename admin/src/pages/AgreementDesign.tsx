import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlignCenter, AlignLeft, AlignRight, ArrowLeft, Bold, Check, Circle, Copy, Files, Image as ImageIcon, Italic, ListOrdered, Minus, PenLine,
  FilePlus2, PanelBottom, PanelTop, Printer, ReceiptText, Save, Square, Table2, Trash2, Type, Undo2, Upload, ZoomIn, ZoomOut, Sparkles, Landmark } from 'lucide-react';
import Header from '../components/layout/Header';
import Select, { type SelectOption } from '../components/ui/Select';
import { useStore } from '../store/useStore';
import { useAuthStore } from '../store/useAuthStore';
import { toast } from '../store/useToast';
import { bookingNo } from '../lib/bookingRecord';
import {
  A4, BANK_FIELDS, loadCompanyBank, saveCompanyBank, usesCompanyBank, DEFAULT_FONT, FIELDS, FONTS, SAMPLE_VALUES, TERM_FIELDS, agreementHtml, agreementValues, applyTerms, breakdownHtml, emptyTemplate, fieldLabel, fillText, imageToPage, isTicked,
  loadAgreementTemplate, pdfToPages, saveAgreementTemplate, uploadTemplateImage, GROWS, flowArea, shapeRadius, zoneBox,
  deleteSavedDesign, loadDesignLibrary, saveDesignAs, MUST_SHOW, invoiceCaseOf, templateIdFor, loadInvoiceUses, saveInvoiceUses, INVOICE_CASES, type InvoiceUses, type InvoiceCase, INVOICE_GROUP, TABLE_COLS, TABLE_DEFAULTS, invoiceTableHtml, summaryTableHtml, SUMMARY_ROWS,
  type AgreementTemplate, type DocKind, type SavedDesign, type TplElement, type TplKind,
} from '../lib/agreementTemplate';
import type { StaffPart, StaffAbility } from '../types/auth';
import Modal from '../components/ui/Modal';
import { askConfirm } from '../lib/dialog';
import { signatureValues, useSignatures } from '../lib/signatures';
import { findFields, pdfTextPages, withoutOverlap } from '../lib/autoFields';
import { placeBankFields } from '../lib/bankFields';
import BankDetailsModal from '../components/agreements/BankDetailsModal';
import { STARTERS, starterDesign, type StarterKind } from '../lib/starterDesigns';

/* A scribble shown for signatures in the sample preview */
const SAMPLE_SIG = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 60"><path d="M8 42c18-30 30-30 26-6s14-26 22-10 10 12 22-4 8 20 26 2 20-6 30 8 22-14 50-6" fill="none" stroke="#1d3c8f" stroke-width="3" stroke-linecap="round"/></svg>')}`;
const PT_MM = 0.3528;          // 1pt in mm
const snap = (n: number) => Math.round(n * 2) / 2;
const uid = () => `e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const KIND_NAME: Record<TplKind, string> = { text: 'Text', box: 'Box', line: 'Line', check: 'Tick', signature: 'Signature', image: 'Image', breakdown: 'Breakdown', rentalTable: 'Table', chargesTable: 'Table', summaryTable: 'Table' };
const isTable = (k: TplKind) => k === 'rentalTable' || k === 'chargesTable' || k === 'summaryTable';
const isTextLike = (k: TplKind) => k === 'text' || k === 'breakdown' || isTable(k);

/** What differs between the agreement and the invoice designer */
const COPY: Record<DocKind, { title: string; subtitle: string; noun: string; Noun: string; perm: StaffAbility | StaffPart; permText: string; print: string }> = {
  agreement: { title: 'Agreement design', subtitle: "Your rental agreement with the booking details filled in when it's printed", noun: 'agreement', Noun: 'Agreement',
    perm: 'canAgreementDesign', permText: 'Changing the agreement design needs the “Edit agreements → Printed agreement design” permission.', print: 'Print agreement' },
  invoice: { title: 'Invoice design', subtitle: "Your invoice with the booking's amounts filled in when it's printed", noun: 'invoice', Noun: 'Invoice',
    perm: 'canDesignInvoice', permText: 'Changing the invoice design needs the “Edit invoice design” permission.', print: 'Print invoice' },
};

function elementName(el: TplElement) {
  if (el.kind === 'text') {
    const t = (el.text ?? '').trim();
    const m = t.match(/^\{\{\s*([\w:]+)\s*\}\}$/);
    return m ? fieldLabel(m[1]) : t.slice(0, 34) || 'Text';
  }
  if (el.kind === 'check') return `Tick if ${fieldLabel(el.field ?? '')} = ${el.equals || '…'}`;
  if (el.kind === 'signature') return el.field === 'company' ? 'Authorized by — Ceylon Rent A Cars' : el.field === 'return' ? 'Customer signature (return)' : 'Customer signature (handover)';
  if (el.kind === 'breakdown') return 'Charge breakdown (how the total was worked out)';
  if (el.kind === 'rentalTable') return 'Rental days table';
  if (el.kind === 'chargesTable') return 'Charges & deductions table';
  if (el.kind === 'summaryTable') return 'Payment summary';
  if (el.kind === 'box') return el.fill === '#ffffff' ? 'White box (cover)' : 'Box';
  return KIND_NAME[el.kind];
}

/** quick choices for a tick box on these fields */
const TICK_CHOICES: Record<string, string[]> = {
  rentalPackage: ['Daily', 'Monthly', 'Hourly'],
  packageBox: ['Daily', 'Weekly', 'Monthly', 'Other'],
  tripType: ['Self drive', 'With driver'],
};

/** the agreement: every field but the invoice's own; the invoice: its own first, no company terms */
const FIELD_OPTIONS: Record<DocKind, SelectOption[]> = {
  agreement: FIELDS.filter((f) => f.group !== INVOICE_GROUP).map((f) => ({ value: f.key, label: f.label, sub: `{{${f.key}}}`, group: f.group })),
  invoice: FIELDS.filter((f) => !TERM_FIELDS.includes(f)).map((f) => ({ value: f.key, label: f.label, sub: `{{${f.key}}}`, group: f.group })),
};

/** Text that shrinks until it fits its box (like the printed copy) */
function FitText({ el, text, scale, html }: { el: TplElement; text: string; scale: number; html?: string }) {
  const box = useRef<HTMLDivElement>(null), inner = useRef<HTMLDivElement>(null);
  const base = (el.size || 10) * PT_MM * scale;
  const [size, setSize] = useState(base);
  useLayoutEffect(() => {
    const b = box.current, i = inner.current;
    if (!b || !i) return;
    let s = base;
    b.style.fontSize = `${s}px`;
    if (el.fit !== false) {
      const min = 5 * PT_MM * scale;
      while (s > min && (i.scrollWidth > b.clientWidth + 1 || i.offsetHeight > b.clientHeight + 1)) { s -= 0.5 * PT_MM * scale; b.style.fontSize = `${s}px`; }
    }
    setSize(s);
  }, [text, html, base, el.fit, el.w, el.h, scale, el.bold, el.italic, el.font, el.lineHeight, el.letterSpacing]);
  return (
    <div ref={box} style={{
      position: 'absolute', inset: 0, overflow: 'hidden', display: 'flex', alignItems: html ? 'flex-start' : 'center',
      justifyContent: el.align === 'center' ? 'center' : el.align === 'right' ? 'flex-end' : 'flex-start',
      textAlign: el.align || 'left', fontSize: size, color: el.color || '#111', fontWeight: el.bold ? 700 : 400,
      fontStyle: el.italic ? 'italic' : 'normal', whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: el.font || DEFAULT_FONT,
      lineHeight: el.lineHeight || 1.2, letterSpacing: (el.letterSpacing || 0) * PT_MM * scale,
    }}>
      {html ? <div ref={inner} style={{ width: '100%' }} dangerouslySetInnerHTML={{ __html: html }} /> : <div ref={inner} style={{ display: 'inline' }}>{text}</div>}
    </div>
  );
}

type Drag = { id: string; mode: 'move' | 'resize'; sx: number; sy: number; ox: number; oy: number; ow: number; oh: number; group: Record<string, { x: number; y: number }> };
/** the box drawn on an empty part of the page to pick several things (mm) */
type Band = { x0: number; y0: number; x1: number; y1: number };

export default function AgreementDesign({ doc = 'agreement' }: { doc?: DocKind }) {
  const { bookings, vehicles, owners, drivers } = useStore();
  const copy = COPY[doc];
  const fieldOptions = FIELD_OPTIONS[doc];
  const me = useAuthStore((s) => s.currentUser?.name) ?? 'Admin';

  const [tpl, setTpl] = useState<AgreementTemplate>(emptyTemplate());
  const [loaded, setLoaded] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState('');
  const [pageIdx, setPageIdx] = useState(0);
  const [sels, setSels] = useState<string[]>([]);              // what's selected (several with Shift / Ctrl, or a drawn box)
  const sel = sels.length === 1 ? sels[0] : null;
  const setSel = (id: string | null) => setSels(id ? [id] : []);
  const [band, setBand] = useState<Band | null>(null);
  const [gap, setGap] = useState('');                           // row spacing (mm) for "Same spacing"
  const [zoom, setZoom] = useState(1);
  const [preview, setPreview] = useState<string>('fields');     // 'fields' | 'sample' | booking id
  const past = useRef<AgreementTemplate[]>([]);
  const drag = useRef<Drag | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [wrapW, setWrapW] = useState(800);
  const fileIn = useRef<HTMLInputElement>(null), autoIn = useRef<HTMLInputElement>(null), imgIn = useRef<HTMLInputElement>(null);
  const [libOpen, setLibOpen] = useState(false);
  // invoices: which design is on the canvas — the invoice in use, or a saved template (CustomerDue / CompanyDue…).
  // Save writes to that one; the others are untouched.
  const [target, setTarget] = useState<{ id: string; name: string } | null>(null);
  const [lib, setLib] = useState<SavedDesign[]>([]);
  const [libUses, setLibUses] = useState<InvoiceUses>({});
  const reloadLib = () => {
    if (doc !== 'invoice') return;
    loadDesignLibrary('invoice').then(setLib).catch(() => setLib([]));
    loadInvoiceUses().then(setLibUses).catch(() => setLibUses({}));
  };
  useEffect(reloadLib, [doc, libOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const usedFor = (id: string) => INVOICE_CASES.filter((c) => templateIdFor(libUses, c.key, lib).id === id).map((c) => c.label.toLowerCase());
  /** put another design on the canvas — asks first when there are unsaved changes */
  const editTarget = async (id: string) => {
    if ((target?.id ?? '') === id) return;
    if (dirty && !await askConfirm('The changes on screen are not saved. Switch anyway? They are lost.', { title: 'Unsaved changes', confirmLabel: 'Switch' })) return;
    if (!id) {
      const t = await loadAgreementTemplate(true, doc).catch(() => null);
      setTpl(t ?? emptyTemplate()); setTarget(null);
    } else {
      const d = lib.find((x) => x.id === id);
      if (!d) return;
      setTpl({ ...d.template, name: d.name }); setTarget({ id: d.id, name: d.name });
    }
    past.current = []; setDirty(false); setPageIdx(0); setSels([]);
  };

  useEffect(() => {
    loadAgreementTemplate(true, doc)
      .then((t) => { if (t) setTpl(t); })
      .catch((e) => toast.error(`Could not load the ${copy.noun} design`, e?.message))
      .finally(() => setLoaded(true));
  }, [doc]); // eslint-disable-line react-hooks/exhaustive-deps

  // opened from Settings → Documents (?case=customerOwes…): straight on the template for that situation
  const [params, setParams] = useSearchParams();
  const wantCase = doc === 'invoice' ? (params.get('case') as InvoiceCase | null) : null;
  useEffect(() => {
    if (!wantCase || !loaded) return;
    let off = false;
    Promise.all([loadDesignLibrary('invoice'), loadInvoiceUses()]).then(([l, u]) => {
      if (off) return;
      setLib(l); setLibUses(u);
      const id = templateIdFor(u, wantCase, l).id;
      const d = id ? l.find((x) => x.id === id) : undefined;
      if (d) {
        setTpl({ ...d.template, name: d.name }); setTarget({ id: d.id, name: d.name });
        past.current = []; setDirty(false); setPageIdx(0); setSels([]);
      } else if (wantCase === 'confirmation') {
        setLibOpen(true);
        toast.info('No booking confirmation yet', 'Start a new document → Booking confirmation makes it with the header and footer of your invoice.');
      } else {
        toast.info('Prints with the invoice in use', 'No template of its own for this situation — this is the invoice in use. Templates → Save as a template to give it its own.');
      }
      setParams({}, { replace: true });
    }).catch(() => undefined);
    return () => { off = true; };
  }, [wantCase, loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWrapW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [loaded, tpl.pages.length > 0]);   // the canvas appears only once there's a page — measure it then (first upload)

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  /** Change the template; `record` keeps the old one for undo */
  const commit = useCallback((next: AgreementTemplate | ((t: AgreementTemplate) => AgreementTemplate), record = true) => {
    setTpl((cur) => {
      const n = typeof next === 'function' ? next(cur) : next;
      if (record) { past.current.push(cur); if (past.current.length > 60) past.current.shift(); }
      return n;
    });
    setDirty(true);
  }, []);
  const undo = useCallback(() => {
    const prev = past.current.pop();
    if (prev) { setTpl(prev); setDirty(true); }
  }, []);
  const patch = useCallback((id: string, p: Partial<TplElement>, record = true) =>
    commit((t) => ({ ...t, elements: t.elements.map((e) => (e.id === id ? { ...e, ...p } : e)) }), record), [commit]);
  const remove = useCallback((id: string) => { commit((t) => ({ ...t, elements: t.elements.filter((e) => e.id !== id) })); setSels([]); }, [commit]);
  /** change several at once; `p` may work out each one's change from the element */
  const patchMany = useCallback((ids: string[], p: Partial<TplElement> | ((e: TplElement) => Partial<TplElement>), record = true) => {
    const set = new Set(ids);
    commit((t) => ({ ...t, elements: t.elements.map((e) => (set.has(e.id) ? { ...e, ...(typeof p === 'function' ? p(e) : p) } : e)) }), record);
  }, [commit]);
  const removeMany = useCallback((ids: string[]) => { const set = new Set(ids); commit((t) => ({ ...t, elements: t.elements.filter((e) => !set.has(e.id)) })); setSels([]); }, [commit]);

  const page = tpl.pages[pageIdx] ?? null;
  const pageW = page?.w ?? A4.w, pageH = page?.h ?? A4.h;
  const scale = Math.max(1, ((wrapW - 24) / pageW) * zoom);     // px per mm
  // this page's things, and the header's / footer's (they're on every page)
  const onPage = tpl.elements.filter((e) => e.zone || e.page === pageIdx);
  const selected = tpl.elements.find((e) => e.id === sel) ?? null;
  const selSet = new Set(sels);
  const selEls = tpl.elements.filter((e) => selSet.has(e.id));

  /* values shown on the canvas */
  // the usual 'Authorized by' signature, shown in the preview (the real one is chosen when printing)
  const sigs = useSignatures();
  useEffect(() => { if (!sigs.loaded) void sigs.refresh(); }, [sigs.loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  const usualSig = sigs.list.find((x) => x.userId === sigs.defaultId) ?? null;
  // the company's bank details: one set for every document, saved on its own (not with the design)
  const [bank, setBank] = useState<Record<string, string> | null>(null);
  const [bankOpen, setBankOpen] = useState(false);
  const [bankError, setBankError] = useState('');
  useEffect(() => { loadCompanyBank().then(setBank).catch((e) => setBankError((e as Error)?.message || 'Could not load')); }, []);
  // the design shows the bank fields but nothing is entered: it would print empty lines
  const bankMissing = !bankError && !!bank && usesCompanyBank(tpl) && !bank.companyAccountNo;
  const saveBank = async (v: Record<string, string>, place: boolean) => {
    try { await saveCompanyBank(v); } catch (e) { toast.error('Bank details not saved', (e as Error)?.message || 'Try again.'); return false; }
    setBank(Object.fromEntries(BANK_FIELDS.map((f) => [f.key, (v[f.key] ?? '').trim()])));
    if (!place) { toast.success('Bank details saved', 'Every document with the bank fields prints them.'); return true; }
    const r = placeBankFields(tpl.elements, v, { page: pageIdx, y: Math.min(pageH - 50, snap((wrap.current?.scrollTop ?? 0) / scale + 30)), w: pageW }, uid);
    if (r.added) commit((t) => ({ ...t, elements: r.elements }));
    if (preview === 'fields') setPreview('sample');   // show the real details on the page, not the field names
    toast.success('Bank details saved', r.added ? 'They are on the design now — press Save at the top to keep it.' : 'This design already has the bank fields.');
    return true;
  };
  const values = useMemo(() => {
    if (preview === 'fields') return null;
    if (preview === 'sample') return applyTerms({ ...SAMPLE_VALUES, ...Object.fromEntries(Object.entries(bank ?? {}).filter(([, x]) => x)), 'sig:pickup': SAMPLE_SIG, 'sig:return': SAMPLE_SIG, ...(usualSig ? signatureValues(usualSig) : { 'sig:company': SAMPLE_SIG }) }, tpl.terms);
    const b = bookings.find((x) => x.id === preview);
    if (!b) return null;
    const v = vehicles.find((x) => x.id === b.vehicleId);
    return applyTerms({ ...agreementValues(b, v, { owner: owners.find((o) => o.id === v?.ownerId), driverName: drivers.find((d) => d.id === b.driverId)?.name, staff: me }), ...(bank ?? {}), ...signatureValues(usualSig) }, tpl.terms);
  }, [preview, bookings, vehicles, owners, drivers, me, tpl.terms, usualSig, bank]);

  const bookingOptions: SelectOption[] = useMemo(() => [
    { value: 'fields', label: 'Show field names' },
    { value: 'sample', label: 'Sample customer' },
    ...[...bookings].sort((a, b) => b.startDate.localeCompare(a.startDate)).slice(0, 200).map((b) => {
      const v = vehicles.find((x) => x.id === b.vehicleId);
      return { value: b.id, label: `${b.customerName} · ${v?.vehicleNumber ?? '—'}`, sub: `${bookingNo(b)} · ${b.startDate} · ${b.status}`, group: 'Fill from a booking' };
    }),
  ], [bookings, vehicles]);

  /* ---------- adding ---------- */
  const add = (kind: TplKind, extra: Partial<TplElement> = {}) => {
    if (!page) { toast.warning(`Upload the ${copy.noun} first`, `Add the PDF of your ${copy.noun}, then place fields on it.`); return; }
    // drop it near the top of what's on screen
    const scrollTop = wrap.current?.scrollTop ?? 0;
    // in the header / footer: just inside it; on the page: near the top of what's on screen
    const hb = zoneBox(tpl, 'header'), fb = zoneBox(tpl, 'footer');
    const y = addTo === 'header' ? snap(hb ? Math.min(hb.bottom, 40) - 8 : 4)
      : addTo === 'footer' ? snap(fb ? fb.top + 2 : pageH - 25)
      : Math.min(pageH - 20, snap(scrollTop / scale + 30));
    const base: TplElement = { id: uid(), page: pageIdx, kind, x: 40, y: Math.max(0, y), w: 70, h: 6, ...(addTo !== 'page' && !GROWS(kind) ? { zone: addTo } : {}) };
    const el: TplElement = {
      ...base,
      ...(kind === 'text' ? { text: 'Text', size: 10, fit: true } : {}),
      ...(kind === 'box' ? { w: 60, h: 6, fill: '#ffffff', border: '' } : {}),
      ...(kind === 'line' ? { w: 60, h: 0.4, color: '#111111' } : {}),
      ...(kind === 'check' ? { w: 5, h: 5, size: 12, field: 'packageBox', equals: '' } : {}),
      ...(kind === 'signature' ? { w: 45, h: 14, field: 'pickup' } : {}),
      ...(kind === 'image' ? { w: 40, h: 25 } : {}),
      ...(kind === 'breakdown' ? { w: 100, h: 30, size: 9, fit: true, color: '#0b1a3a' } : {}),
      ...(kind === 'rentalTable' ? { x: 12, w: 186, h: 22, size: 10, fit: true, color: '#111111', ...TABLE_DEFAULTS.rentalTable } : {}),
      ...(kind === 'chargesTable' ? { x: 12, w: 186, h: 40, size: 10, fit: true, color: '#111111', ...TABLE_DEFAULTS.chargesTable } : {}),
      ...(kind === 'summaryTable' ? { x: 90, w: 108, h: 42, size: 10, fit: true, color: '#111111', text: 'Rs. ' } : {}),
      ...extra,
    };
    commit((t) => ({ ...t, elements: [...t.elements, el] }));
    setSel(el.id);
  };
  const addField = (key: string) => add('text', { text: `{{${key}}}`, size: 10, fit: true, color: '#0b1a3a' });

  const duplicate = (el: TplElement) => {
    const c = { ...el, id: uid(), x: snap(el.x + 4), y: snap(el.y + 4) };
    commit((t) => ({ ...t, elements: [...t.elements, c] })); setSel(c.id);
  };
  const duplicateMany = (els: TplElement[]) => {
    const cs = els.map((el) => ({ ...el, id: uid(), x: snap(el.x + 4), y: snap(el.y + 4) }));
    commit((t) => ({ ...t, elements: [...t.elements, ...cs] })); setSels(cs.map((c) => c.id));
  };
  const toEveryPage = (el: TplElement) => {
    const copies = tpl.pages.map((_, i) => i).filter((i) => i !== el.page && !tpl.elements.some((e) => e.page === i && e.kind === el.kind && e.text === el.text && e.x === el.x && e.y === el.y))
      .map((i) => ({ ...el, id: uid(), page: i }));
    if (!copies.length) { toast.info('Already on every page'); return; }
    commit((t) => ({ ...t, elements: [...t.elements, ...copies] }));
    toast.success(`Copied to ${copies.length} more page${copies.length === 1 ? '' : 's'}`, 'Same place on each page.');
  };

  /* ---------- keyboard ---------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement)?.isContentEditable) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void save(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); setSels(onPage.map((x) => x.id)); return; }
      if (!selEls.length) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateMany(selEls); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeMany(sels); return; }
      if (e.key === 'Escape') { setSels([]); return; }
      const step = e.shiftKey ? 5 : 0.5;
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (d) { e.preventDefault(); patchMany(sels, (x) => ({ x: +(x.x + d[0]).toFixed(2), y: +(x.y + d[1]).toFixed(2) }), !e.repeat); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  /* ---------- drag ---------- */
  const startDrag = (e: RPointerEvent, el: TplElement, mode: Drag['mode']) => {
    e.stopPropagation(); e.preventDefault();
    // Shift / Ctrl / ⌘ + click: add it to (or take it out of) the selection
    if (mode === 'move' && (e.shiftKey || e.ctrlKey || e.metaKey)) {
      setSels((cur) => (cur.includes(el.id) ? cur.filter((x) => x !== el.id) : [...cur, el.id]));
      return;
    }
    // dragging one of several selected moves them all
    const inGroup = mode === 'move' && sels.includes(el.id);
    const ids = inGroup ? sels : [el.id];
    if (!inGroup) setSel(el.id);
    past.current.push(tpl);
    const group = Object.fromEntries(tpl.elements.filter((x) => ids.includes(x.id)).map((x) => [x.id, { x: x.x, y: x.y }]));
    drag.current = { id: el.id, mode, sx: e.clientX, sy: e.clientY, ox: el.x, oy: el.y, ow: el.w, oh: el.h, group };
    const move = (ev: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const dx = (ev.clientX - d.sx) / scale, dy = (ev.clientY - d.sy) / scale;
      if (d.mode === 'move') patchMany(Object.keys(d.group), (x) => ({ x: Math.max(-5, Math.min(pageW - 2, snap(d.group[x.id].x + dx))), y: Math.max(-5, Math.min(pageH - 2, snap(d.group[x.id].y + dy))) }), false);
      else patch(d.id, { w: Math.max(1, snap(d.ow + dx)), h: Math.max(el.kind === 'line' ? 0.2 : 2, el.kind === 'line' ? +(d.oh + dy).toFixed(1) : snap(d.oh + dy)) }, false);
    };
    const up = () => { drag.current = null; window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  /** draw a box on an empty part of the page: everything it touches gets selected (Shift / Ctrl adds to the selection) */
  const startBand = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    const r = e.currentTarget.getBoundingClientRect();
    const at = (ev: { clientX: number; clientY: number }) => ({ x: (ev.clientX - r.left) / scale, y: (ev.clientY - r.top) / scale });
    const p0 = at(e), before = e.shiftKey || e.ctrlKey || e.metaKey ? sels : [];
    let b: Band = { x0: p0.x, y0: p0.y, x1: p0.x, y1: p0.y };
    setBand(b);
    setSels(before);
    const move = (ev: PointerEvent) => { const p = at(ev); b = { ...b, x1: p.x, y1: p.y }; setBand(b); };
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      setBand(null);
      const x0 = Math.min(b.x0, b.x1), x1 = Math.max(b.x0, b.x1), y0 = Math.min(b.y0, b.y1), y1 = Math.max(b.y0, b.y1);
      if (x1 - x0 < 1 && y1 - y0 < 1) return;   // just a click: clears the selection
      const hit = onPage.filter((el) => el.x < x1 && el.x + el.w > x0 && el.y < y1 && el.y + Math.max(el.h, 0.5) > y0).map((el) => el.id);
      setSels([...new Set([...before, ...hit])]);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };

  /* ---------- upload / save / print ---------- */
  const uploadAgreement = async (files: FileList | null) => {
    if (!files?.length) return;
    const list = Array.from(files);
    if (tpl.pages.length && !await askConfirm(`Replace the ${tpl.pages.length} page${tpl.pages.length === 1 ? '' : 's'} with the new upload? The fields you placed stay on the same page numbers.`)) return;    try {
      const rendered: { blob: Blob; w: number; h: number }[] = [];
      for (const f of list) {
        if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
          setBusy('Reading the PDF…');
          rendered.push(...await pdfToPages(f, (d, n) => setBusy(`Reading page ${d} of ${n}…`)));
        } else if (f.type.startsWith('image/')) rendered.push(await imageToPage(f));
      }
      if (!rendered.length) { toast.warning('Nothing to add', 'Choose a PDF or page pictures (JPG / PNG).'); return; }
      const pages: AgreementTemplate['pages'] = [];
      for (let i = 0; i < rendered.length; i++) {
        setBusy(`Saving page ${i + 1} of ${rendered.length}…`);
        const src = await uploadTemplateImage(rendered[i].blob, `page-${i + 1}.jpg`, doc);
        pages.push({ src, w: rendered[i].w, h: rendered[i].h });
      }
      commit((t) => ({ ...t, pages }));
      setPageIdx(0);
      toast.success(`${pages.length} page${pages.length === 1 ? '' : 's'} added`, 'Now add fields where the details go, then Save.');
    } catch (e) {
      toast.error(`Could not add the ${copy.noun}`, (e as Error)?.message);
    } finally { setBusy(''); }
  };

  /** finds the blanks in the agreement's PDF and puts the booking fields on them (what's already placed stays) */
  const fillFields = async (file?: File) => {
    if (!file) return;
    try {
      setBusy('Reading the PDF…');
      const pdf = await pdfTextPages(file);
      if (pdf.length !== tpl.pages.length
        && !await askConfirm(`This PDF has ${pdf.length} page${pdf.length === 1 ? '' : 's'}, the agreement here has ${tpl.pages.length}. The fields could land in the wrong places. Go on?`, { title: 'Different number of pages', confirmLabel: 'Go on' })) return;
      const { elements, unknown } = findFields(pdf, uid);
      const add = withoutOverlap(elements.filter((e) => e.page < tpl.pages.length), tpl.elements);
      if (!add.length) {
        toast.info('No fields added', elements.length ? 'The blanks it knows already have their fields.' : 'No blanks were found. A scanned PDF has no text to read — use the PDF saved from Word.');
        return;
      }
      commit((t) => ({ ...t, elements: [...t.elements, ...add] }));
      setSels([]);
      toast.success(`${add.length} fields placed`, `Check each page, then Save (Ctrl+Z takes them off).${unknown.length ? ` Left empty: ${[...new Set(unknown)].join(', ')}.` : ''}`);
    } catch (e) { toast.error('Could not read the PDF', (e as Error)?.message); }
    finally { setBusy(''); }
  };

  /** A blank A4 page (for an invoice made of a header, a footer and fields, with no uploaded PDF) */
  const addBlankPage = () => {
    commit((t) => ({ ...t, pages: [...t.pages, { src: '', w: A4.w, h: A4.h }] }));
    setPageIdx(tpl.pages.length);
  };

  /** where new things go: this page, or the header / footer (printed on every page) */
  const [addTo, setAddTo] = useState<'page' | 'header' | 'footer'>('page');

  /** a picture in the header / footer: the full page width, right at the top / bottom (move and resize it like anything else) */
  const addBandPicture = async (which: 'header' | 'footer', blob: Blob, name: string) => {
    try {
      setBusy(`Saving the ${which} picture…`);
      const url = URL.createObjectURL(blob);
      const shape = await new Promise<number>((res, rej) => { const i = new Image(); i.onload = () => res(i.naturalHeight / i.naturalWidth); i.onerror = () => rej(new Error('That picture could not be read.')); i.src = url; });
      URL.revokeObjectURL(url);
      const src = await uploadTemplateImage(blob, name, doc);
      const h = +(pageW * shape).toFixed(1);
      const el: TplElement = { id: uid(), page: 0, kind: 'image', zone: which, src, x: 0, y: which === 'header' ? 0 : +(pageH - h).toFixed(1), w: pageW, h };
      commit((t) => ({ ...t, elements: [...t.elements, el] }));
      setSel(el.id);
    } catch (e) { toast.error(`Could not add the ${which} picture`, (e as Error)?.message); }
    finally { setBusy(''); }
  };
  const addOurBand = async (which: 'header' | 'footer') => {
    try {
      const r = await fetch(`${import.meta.env.BASE_URL}img/invoice-${which}.png`);
      if (!r.ok) throw new Error(`The ${which} picture is missing.`);
      await addBandPicture(which, await r.blob(), `invoice-${which}.png`);
    } catch (e) { toast.error(`Could not add the ${which} picture`, (e as Error)?.message); }
  };

  const uploadImage = async (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    try {
      setBusy('Saving the picture…');
      const src = await uploadTemplateImage(f, f.name.replace(/[^\w.-]/g, '_'), doc);
      if (selected?.kind === 'image') patch(selected.id, { src }); else add('image', { src });
    } catch (e) { toast.error('Could not save the picture', (e as Error)?.message); }
    finally { setBusy(''); }
  };

  async function save() {
    setSaving(true);
    try {
      if (target) {
        // a saved template, edited on its own: saved back under its name (the invoice in use is untouched)
        setLib(await saveDesignAs(target.name, { ...tpl, name: target.name }, me, doc));
        setDirty(false);
        const when = usedFor(target.id);
        toast.success(`“${target.name}” saved`, when.length ? `It prints when ${when.join(' or ')}.` : 'Choose when it prints in Templates → Which template prints.');
        return;
      }
      await saveAgreementTemplate({ ...tpl, updatedBy: me }, doc);
      setDirty(false);
      toast.success(`${copy.Noun} design saved`, `${copy.print} on any booking now fills it in.`);
    } catch (e) {
      toast.error('Could not save', (e as Error)?.message || 'Try again.');
    } finally { setSaving(false); }
  }

  const testPrint = () => {
    if (!tpl.pages.length) return;
    const v = values ?? { ...Object.fromEntries(FIELDS.map((f) => [f.key, `{{${f.key}}}`])),
      breakdown: SAMPLE_VALUES.breakdown, rentalTable: SAMPLE_VALUES.rentalTable, chargesTable: SAMPLE_VALUES.chargesTable, summaryTable: SAMPLE_VALUES.summaryTable };
    const w = window.open('', '_blank', 'width=900,height=1100');
    if (!w) { toast.error('The print window was blocked', 'Allow pop-ups for this site.'); return; }
    w.document.write(agreementHtml(tpl, v, `${copy.Noun} test print`));
    w.document.close();
  };

  if (!useAuthStore.getState().can(copy.perm)) return <p className="text-sm text-navy-500">{copy.permText}</p>;

  /* ---------- element on the canvas ---------- */
  const renderEl = (el: TplElement) => {
    const isSel = selSet.has(el.id);
    const style: CSSProperties = { position: 'absolute', left: el.x * scale, top: el.y * scale, width: el.w * scale, height: Math.max(el.h * scale, 1), cursor: 'move' };
    let body: JSX.Element | null = null;
    if (el.kind === 'text') {
      const raw = el.text ?? '';
      body = <FitText el={el} text={values ? fillText(raw, values) : raw} scale={scale} />;
    } else if (el.kind === 'breakdown') {
      body = <FitText el={{ ...el, size: el.size || 9 }} text="" html={breakdownHtml(el, (values ?? SAMPLE_VALUES).breakdown)} scale={scale} />;
    } else if (GROWS(el.kind)) {
      // field names: the sample rows, so the table's look can be set before any booking.
      // It shows as tall as its rows need (like the print) — what's below moves down when printed.
      const v = values ?? SAMPLE_VALUES;
      const html = el.kind === 'summaryTable' ? summaryTableHtml(el, v.summaryTable) : invoiceTableHtml(el, v[el.kind]);
      body = <div style={{ position: 'absolute', left: 0, top: 0, width: '100%', minHeight: '100%', fontSize: (el.size || 10) * PT_MM * scale, lineHeight: 1.2 }}
                  dangerouslySetInnerHTML={{ __html: html }} />;
    } else if (el.kind === 'box') {
      const r = el.ellipse ? '50%' : el.radius ? el.radius * scale : 0;
      body = <div style={{ position: 'absolute', inset: 0, background: el.fill || 'transparent', borderRadius: r, border: el.border ? `${Math.max(1, (el.borderW ?? 0.3) * scale)}px solid ${el.border}` : undefined }} />;
    } else if (el.kind === 'line') {
      body = <div style={{ position: 'absolute', inset: 0, background: el.color || '#111' }} />;
    } else if (el.kind === 'image') {
      body = el.src ? <img src={el.src} alt="" draggable={false} style={{ width: '100%', height: '100%', objectFit: 'contain', borderRadius: el.radius ? el.radius * scale : 0 }} /> : <div className="absolute inset-0 bg-navy-100/60 grid place-items-center text-[10px] text-navy-500">Image</div>;
    } else if (el.kind === 'signature') {
      const s = values?.[`sig:${el.field || 'pickup'}`];
      body = s ? <img src={s} alt="" draggable={false} style={{ width: '100%', height: '100%', objectFit: 'contain', objectPosition: 'left center' }} />
        : <div className="absolute inset-0 border border-dashed border-sky-400 bg-sky-50/60 grid place-items-center text-sky-700" style={{ fontSize: Math.max(8, 2.6 * scale) }}>{values ? '' : el.field === 'company' ? 'Authorized by (CRAC)' : 'Customer signature'}</div>;
    } else if (el.kind === 'check') {
      // field names: a faint tick + what it's for ("Other"), so it's clear none are ticked yet;
      // a booking / the sample: ticked only when it matches, like the print
      const on = values ? isTicked(el, values) : true;
      body = (
        <>
          <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontWeight: 700, fontSize: (el.size || 12) * PT_MM * scale, color: values ? (el.color || '#111') : '#7c3aed', opacity: values ? (on ? 1 : 0) : 0.35 }}>✓</div>
          {!values && (
            <span className={`absolute left-1/2 -translate-x-1/2 bottom-full mb-0.5 whitespace-nowrap rounded px-1 text-[9px] font-semibold leading-tight pointer-events-none ${el.equals ? 'bg-violet-600 text-white' : 'bg-amber-400 text-amber-950'}`}>
              {el.equals || 'set when'}
            </span>
          )}
        </>
      );
    }
    const outline = isSel ? 'outline outline-2 outline-sky-500' : values ? 'hover:outline hover:outline-1 hover:outline-sky-300'
      : el.zone ? 'outline outline-1 outline-dashed outline-amber-500/80 hover:outline-sky-400' : 'outline outline-1 outline-dashed outline-violet-400/70 hover:outline-sky-400';
    return (
      <div key={el.id} style={style} className={`${outline} ${!values && isTextLike(el.kind) ? 'bg-violet-50/40' : ''}`}
           onPointerDown={(e) => startDrag(e, el, 'move')}>
        {body}
        {el.id === sel && (
          <span onPointerDown={(e) => startDrag(e, el, 'resize')} title="Drag to resize"
                className="absolute -right-1.5 -bottom-1.5 w-3 h-3 rounded-sm bg-white border-2 border-sky-500 cursor-nwse-resize" />
        )}
      </div>
    );
  };

  const btn = 'inline-flex items-center gap-1.5 rounded-lg border border-navy-100 bg-white px-2.5 py-1.5 text-xs font-semibold text-navy-700 hover:bg-navy-50 disabled:opacity-50';
  const tog = (on: boolean) => `p-1.5 rounded ${on ? 'bg-navy-800 text-white' : 'bg-navy-50 text-navy-600'}`;

  /** Font, size, spacing, colour… for one text or several at once (a mixed value shows empty) */
  const styleControls = (els: TplElement[]) => {
    const ids = els.map((e) => e.id);
    const set = (p: Partial<TplElement>, record = true) => patchMany(ids, p, record);
    const same = <T,>(get: (e: TplElement) => T): T | undefined => { const v = els.map(get); return v.every((x) => x === v[0]) ? v[0] : undefined; };
    const defSize = (e: TplElement) => e.size ?? (e.kind === 'breakdown' ? 9 : 10);
    const size = same(defSize), font = same((e) => e.font || DEFAULT_FONT), lh = same((e) => e.lineHeight || 1.2), ls = same((e) => e.letterSpacing || 0);
    const color = same((e) => e.color || '#111111'), align = same((e) => e.align || 'left'), bold = same((e) => !!e.bold), italic = same((e) => !!e.italic), fit = same((e) => e.fit !== false);
    const onlyTables = els.every((e) => e.kind === 'breakdown' || isTable(e.kind));
    const lab = 'text-[11px] text-navy-400';
    const inp = 'input !py-1 !px-2 text-xs mt-0.5';
    return (
      <div className="space-y-2">
        <label className={`block ${lab}`}>Font
          <select className={inp} value={font ?? ''} onChange={(e) => set({ font: e.target.value })}>
            {font === undefined && <option value="">Mixed</option>}
            {FONTS.map((f) => <option key={f.label} value={f.css} style={{ fontFamily: f.css }}>{f.label}</option>)}
          </select>
        </label>
        <div className="flex items-end gap-1.5">
          <label className={`${lab} w-16`}>Size (pt)
            <input className={inp} type="number" min={5} max={72} step={0.5} value={size ?? ''} placeholder="Mixed" onChange={(e) => +e.target.value && set({ size: +e.target.value }, false)} />
          </label>
          <button type="button" className={`${tog(false)} text-xs font-bold w-8`} title="Smaller (each one by 0.5 pt)" onClick={() => patchMany(ids, (e) => ({ size: Math.max(5, defSize(e) - 0.5) }))}>A−</button>
          <button type="button" className={`${tog(false)} text-xs font-bold w-8`} title="Bigger (each one by 0.5 pt)" onClick={() => patchMany(ids, (e) => ({ size: Math.min(72, defSize(e) + 0.5) }))}>A+</button>
          <label className={lab}>Colour
            <input className="block mt-0.5 h-7 w-10 rounded border border-navy-100" type="color" value={color ?? '#111111'} onChange={(e) => set({ color: e.target.value }, false)} />
          </label>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <label className={lab}>Line spacing
            <input className={inp} type="number" min={0.8} max={3} step={0.05} value={lh ?? ''} placeholder="Mixed" onChange={(e) => +e.target.value && set({ lineHeight: +e.target.value }, false)} />
          </label>
          <label className={lab}>Letter spacing (pt)
            <input className={inp} type="number" min={-1} max={5} step={0.1} value={ls ?? ''} placeholder="Mixed" onChange={(e) => e.target.value !== '' && set({ letterSpacing: +e.target.value }, false)} />
          </label>
        </div>
        {!onlyTables && (
          <div className="flex gap-1">
            {([['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight]] as const).map(([a, I]) => (
              <button key={a} type="button" onClick={() => set({ align: a })} className={tog(align === a)}><I size={13} /></button>
            ))}
            <button type="button" onClick={() => set({ bold: !bold })} className={tog(bold === true)}><Bold size={13} /></button>
            <button type="button" onClick={() => set({ italic: !italic })} className={tog(italic === true)}><Italic size={13} /></button>
          </div>
        )}
        {!els.every((e) => GROWS(e.kind)) && <label className="flex items-center gap-2 text-xs text-navy-600">
          <input type="checkbox" checked={fit === true} ref={(i) => { if (i) i.indeterminate = fit === undefined; }} onChange={(e) => set({ fit: e.target.checked })} /> Make long text smaller to fit the box
        </label>}
      </div>
    );
  };

  /* ---------- lining up several ---------- */
  const arrange = (how: 'left' | 'right' | 'top' | 'width' | 'height' | 'even' | 'gap') => {
    const els = selEls;
    if (els.length < 2) return;
    const first = els.find((e) => e.id === sels[0]) ?? els[0];
    const byY = [...els].sort((a, b) => a.y - b.y);
    const minX = Math.min(...els.map((e) => e.x)), maxR = Math.max(...els.map((e) => e.x + e.w)), minY = Math.min(...els.map((e) => e.y));
    const step = how === 'gap' ? Number(gap) : (byY[byY.length - 1].y - byY[0].y) / (byY.length - 1);
    if (how === 'gap' && !(step > 0)) { toast.warning('Enter the row spacing', 'How far apart each line is, in mm — e.g. 7.5'); return; }
    const rowOf = new Map(byY.map((e, i) => [e.id, i]));
    patchMany(sels, (e) => {
      switch (how) {
        case 'left': return { x: minX };
        case 'right': return { x: +(maxR - e.w).toFixed(2) };
        case 'top': return { y: minY };
        case 'width': return { w: first.w };
        case 'height': return { h: first.h };
        default: return { y: +(byY[0].y + rowOf.get(e.id)! * step).toFixed(2) };
      }
    });
  };
  const num = (label: string, key: 'x' | 'y' | 'w' | 'h', step = 0.5) => selected && (
    <label className="text-[11px] text-navy-400">{label}
      <input className="input !py-1 !px-2 text-xs mt-0.5" type="number" step={step} value={selected[key]}
             onChange={(e) => patch(selected.id, { [key]: +e.target.value || 0 })} />
    </label>
  );

  return (
    <div>
      <Header title={copy.title} subtitle={copy.subtitle} />

      {/* toolbar */}
      <div className="sticky top-0 z-20 -mx-1 px-1 py-2 bg-[var(--app-bg,#f8fafc)]/95 backdrop-blur flex flex-wrap items-center gap-2 mb-3">
        <Link to="/settings" className={btn}><ArrowLeft size={13} /> Settings</Link>
        <button type="button" className={btn} onClick={() => fileIn.current?.click()} disabled={!!busy}><Upload size={13} /> {tpl.pages.length ? `Replace ${copy.noun}` : `Upload ${copy.noun} (PDF)`}</button>
        <input ref={fileIn} type="file" accept="application/pdf,image/*" multiple hidden onChange={(e) => { void uploadAgreement(e.target.files); e.target.value = ''; }} />
        {doc === 'invoice' && <button type="button" className={btn} onClick={addBlankPage} title="An empty A4 page — the header and footer are added on it"><FilePlus2 size={13} /> Blank page</button>}
        {tpl.pages.length > 0 && <>
        <span className="w-px h-6 bg-navy-100" />
        <div className="inline-flex items-center rounded-lg border border-navy-100 bg-white p-0.5 text-xs" role="group" aria-label="Add to">
          <span className="px-1.5 text-[11px] text-navy-400">Add to</span>
          {([['page', 'This page'], ['header', 'Header'], ['footer', 'Footer']] as const).map(([z, label]) => (
            <button key={z} type="button" aria-pressed={addTo === z} onClick={() => setAddTo(z)}
                    title={z === 'page' ? 'New things go on this page' : `New things go in the ${z} — printed on every page`}
                    className={`rounded-md px-2 py-1 font-semibold ${addTo === z ? (z === 'page' ? 'bg-navy-800 text-white' : 'bg-amber-500 text-white') : 'text-navy-600 hover:bg-navy-50'}`}>{label}</button>
          ))}
        </div>
        <div className="w-56"><Select value="" onChange={(k) => k && addField(k)} options={fieldOptions} placeholder="+ Add a booking field" searchable /></div>
        {doc === 'agreement' && <>
          <button type="button" className={btn} onClick={() => autoIn.current?.click()} disabled={!!busy}
                  title="Choose the same agreement PDF — the blanks in it get their booking fields (name, NIC, vehicle, dates, deposit, signatures…)"><Sparkles size={13} /> Fill in the fields</button>
          <input ref={autoIn} type="file" accept="application/pdf" hidden onChange={(e) => { void fillFields(e.target.files?.[0]); e.target.value = ''; }} />
        </>}
        {doc === 'invoice' ? <>
          <button type="button" className={btn} onClick={() => add('rentalTable')} title="Description · Quantity · Rate · Amount — the rental days × the rate (a part day on its own line)"><Table2 size={13} /> Rental days table</button>
          <button type="button" className={btn} onClick={() => add('chargesTable')} title="No. · Description · Type · Amount — extra charges, discounts, the security deposit and the advance already received"><ListOrdered size={13} /> Charges &amp; deductions table</button>
          <button type="button" className={btn} onClick={() => add('summaryTable')} title="Total charges, less the advance, amount payable, security deposit — the important lines on a coloured band"><ReceiptText size={13} /> Payment summary</button>
          <button type="button" className={btn} onClick={() => setBankOpen(true)} title="The account customers pay into — type it once and put it on the design"><Landmark size={13} /> Bank details</button>
        </> : (
          <button type="button" className={btn} onClick={() => add('breakdown')} title="How the total rental charge was worked out — each item with its amount, then the total"><ReceiptText size={13} /> Charge breakdown</button>
        )}
        <button type="button" className={btn} onClick={() => add('text')}><Type size={13} /> Text</button>
        <button type="button" className={btn} onClick={() => add('box')} title="A box — a coloured shape, or a white box over the dotted line or old text under it"><Square size={13} /> Box</button>
        <button type="button" className={btn} onClick={() => add('box', { w: 20, h: 20, fill: '#d03b3b', border: '', ellipse: true })} title="A circle or oval (stretch it for an oval)"><Circle size={13} /> Circle</button>
        <button type="button" className={btn} onClick={() => add('line')}><Minus size={13} /> Line</button>
        <button type="button" className={btn} onClick={() => add('check')} title="A tick that shows only when a field matches — e.g. ☐ Daily"><Check size={13} /> Tick box</button>
        <button type="button" className={btn} onClick={() => add('signature')}><PenLine size={13} /> Signature</button>
        <button type="button" className={btn} onClick={() => imgIn.current?.click()} disabled={!!busy}><ImageIcon size={13} /> Image</button>
        <input ref={imgIn} type="file" accept="image/*" hidden onChange={(e) => { void uploadImage(e.target.files); e.target.value = ''; }} />
        </>}
        <span className="flex-1" />
        {doc === 'invoice' ? (
          <label className="flex items-center gap-1.5 text-xs text-navy-500">Editing:
            <select className="input !py-1 !w-auto text-xs font-semibold text-navy-800" value={target?.id ?? ''} onChange={(e) => void editTarget(e.target.value)}
                    title="Each design is edited and saved on its own">
              <option value="">The invoice in use</option>
              {lib.map((d) => <option key={d.id} value={d.id}>{d.name}{usedFor(d.id).length ? ` — prints when ${usedFor(d.id).join(' / ')}` : ''}</option>)}
            </select>
          </label>
        ) : tpl.name && <span className="text-xs text-navy-500" title="The saved template this design came from">Template: <b className="text-navy-800">{tpl.name}</b></span>}
        <button type="button" className={btn} onClick={() => setLibOpen(true)} title="Save this design under a name, open a saved one, or copy its fields"><Files size={13} /> Templates</button>
        <button type="button" className={btn} onClick={undo} title="Undo (Ctrl+Z)"><Undo2 size={13} /></button>
        <button type="button" className={btn} onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))} title="Zoom out"><ZoomOut size={13} /></button>
        <span className="text-xs text-navy-500 w-10 text-center">{Math.round(zoom * 100)}%</span>
        <button type="button" className={btn} onClick={() => setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)))} title="Zoom in"><ZoomIn size={13} /></button>
        <button type="button" className={btn} onClick={testPrint} disabled={!tpl.pages.length}><Printer size={13} /> Test print</button>
        <button type="button" onClick={() => void save()} disabled={saving || !dirty}
                className="inline-flex items-center gap-1.5 rounded-lg bg-navy-800 hover:bg-navy-900 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
          <Save size={13} /> {saving ? 'Saving…' : dirty ? 'Save' : 'Saved'}
        </button>
      </div>
      {bankMissing && <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">This design shows your bank details, but none are entered yet — they print empty.
        {doc === 'invoice' ? <button type="button" className="ml-1 underline" onClick={() => setBankOpen(true)}>Enter them</button> : ' Enter them in Settings → Invoice design → Bank details.'}</p>}
      {doc === 'invoice' && <BankDetailsModal open={bankOpen} onClose={() => setBankOpen(false)} bank={bank} error={bankError} onSave={saveBank} />}
      {busy && <p className="mb-3 text-xs font-semibold text-sky-700 bg-sky-50 rounded-lg px-3 py-2">{busy}</p>}
      <TemplatesModal open={libOpen} onClose={() => setLibOpen(false)} tpl={tpl} me={me} doc={doc}
        onOpen={(d) => { if (doc === 'invoice') { setLib((l) => (l.some((x) => x.id === d.id) ? l : [...l, d])); setTpl({ ...d.template, name: d.name }); setTarget({ id: d.id, name: d.name }); past.current = []; setDirty(false); } else commit({ ...d.template, name: d.name }); setPageIdx(0); setSels([]); }}
        onCopyFields={(d) => {
          // this agreement's pages, the saved template's fields — a field on a page this agreement doesn't have is left out
          const fields = d.template.elements.filter((e) => e.page < tpl.pages.length);
          commit((t) => ({ ...t, elements: fields.map((e) => ({ ...e })), terms: d.template.terms ?? t.terms, name: d.name }));
          setSels([]);
          return d.template.elements.length - fields.length;
        }} />

      {!loaded ? <p className="text-sm text-navy-400">Loading…</p> : !tpl.pages.length ? (
        <div className="rounded-2xl border-2 border-dashed border-navy-200 bg-white p-10 text-center max-w-2xl mx-auto">
          <Files size={34} className="mx-auto text-navy-300" />
          {doc === 'invoice' ? <>
            <p className="mt-3 font-semibold text-navy-800">Upload your invoice design</p>
            <p className="mt-1 text-sm text-navy-500">Choose the invoice PDF (or a picture of it) — your logo, headings and boxes, with the places for the details left empty.
              Then add the fields (name, vehicle, dates, invoice no.…), the rental days table and the charges &amp; deductions table. Print invoice on a booking fills them in.</p>
          </> : <>
            <p className="mt-3 font-semibold text-navy-800">Upload your rental agreement</p>
            <p className="mt-1 text-sm text-navy-500">Choose the agreement PDF (or a picture of each page). Then add booking fields on the dotted lines —
              name, NIC, vehicle, dates, amounts… When a booking's agreement is printed, the fields are filled in from that booking.</p>
          </>}
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <button type="button" onClick={() => fileIn.current?.click()} disabled={!!busy}
                    className="inline-flex items-center gap-2 rounded-xl bg-navy-800 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"><Upload size={15} /> Upload {copy.noun}</button>
            {doc === 'invoice' && (
              <button type="button" onClick={addBlankPage} disabled={!!busy}
                      className="inline-flex items-center gap-2 rounded-xl border border-navy-200 bg-white px-4 py-2.5 text-sm font-semibold text-navy-800 disabled:opacity-50"><FilePlus2 size={15} /> Start with a blank page</button>
            )}
          </div>
          {doc === 'invoice' && <p className="mt-2 text-xs text-navy-400">A blank page + your header and footer pictures: the header and footer print on every page.</p>}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[110px_minmax(0,1fr)_300px] gap-4 items-start">
          {/* pages */}
          <div className="flex lg:flex-col gap-2 overflow-x-auto lg:overflow-y-auto lg:max-h-[calc(100vh-170px)] pb-1">
            {tpl.pages.map((p, i) => {
              const n = tpl.elements.filter((e) => e.page === i).length;
              return (
                <button key={i} type="button" onClick={() => { setPageIdx(i); setSel(null); }}
                        className={`relative shrink-0 w-20 lg:w-full rounded-lg overflow-hidden border-2 bg-white ${i === pageIdx ? 'border-sky-500' : 'border-transparent hover:border-navy-200'}`}>
                  {p.src ? <img src={p.src} alt="" className="w-full block" loading="lazy" />
                    : <div className="w-full grid place-items-center text-[10px] text-navy-300" style={{ aspectRatio: `${p.w} / ${p.h}` }}>Blank</div>}
                  <span className="absolute left-1 top-1 rounded bg-navy-900/80 px-1.5 text-[10px] font-semibold text-white">{i + 1}</span>
                  {n > 0 && <span className="absolute right-1 top-1 rounded bg-violet-600 px-1.5 text-[10px] font-semibold text-white">{n}</span>}
                </button>
              );
            })}
          </div>

          {/* canvas */}
          <div ref={wrap} className="rounded-2xl bg-navy-100/60 p-3 overflow-auto max-h-[calc(100vh-170px)]" onPointerDown={() => setSels([])}>
            {page && (
              <div className="relative mx-auto bg-white shadow-lg select-none" style={{ width: pageW * scale, height: pageH * scale }} onPointerDown={startBand}>
                {page.src && <img src={page.src} alt="" draggable={false} className="absolute inset-0 w-full h-full pointer-events-none" />}
                {(['header', 'footer'] as const).map((z) => {
                  // the header / footer area, tinted — what's in it prints on every page
                  const zb = zoneBox(tpl, z);
                  if (!zb) return null;
                  return (
                    <div key={z} className={`absolute inset-x-0 pointer-events-none ${addTo === z ? 'bg-amber-200/25' : 'bg-amber-100/15'}`} style={{ top: zb.top * scale, height: (zb.bottom - zb.top) * scale }}>
                      <span className={`absolute left-1 ${z === 'header' ? 'bottom-0 translate-y-full' : 'top-0 -translate-y-full'} rounded bg-amber-500/90 px-1 text-[9px] font-semibold text-white`}>{z === 'header' ? 'Header' : 'Footer'} · every page</span>
                    </div>
                  );
                })}
                {(zoneBox(tpl, 'header') || zoneBox(tpl, 'footer') || onPage.some((e) => GROWS(e.kind))) && (() => {
                  // where a table that runs long carries on: under the header, above the footer
                  const a = flowArea(tpl, { w: pageW, h: pageH });
                  return <>
                    <div className="absolute inset-x-0 border-t border-dashed border-rose-300 pointer-events-none" style={{ top: a.bottom * scale }}>
                      <span className="absolute right-1 -top-4 text-[9px] font-semibold text-rose-400">page ends here — more goes on a new page</span>
                    </div>
                    {zoneBox(tpl, 'header') && <div className="absolute inset-x-0 border-t border-dashed border-sky-300 pointer-events-none" style={{ top: a.top * scale }} />}
                  </>;
                })()}
                {onPage.map(renderEl)}
                {band && <div className="absolute border border-sky-500 bg-sky-400/10 pointer-events-none" style={{ left: Math.min(band.x0, band.x1) * scale, top: Math.min(band.y0, band.y1) * scale, width: Math.abs(band.x1 - band.x0) * scale, height: Math.abs(band.y1 - band.y0) * scale }} />}
              </div>
            )}
            <p className="mt-2 text-center text-[11px] text-navy-500">Page {pageIdx + 1} of {tpl.pages.length} · drag to move · corner to resize · Shift+click or draw a box to pick several · Ctrl+A all · arrows nudge (Shift = 5 mm) · Delete removes · Ctrl+D copies</p>
          </div>

          {/* side panel */}
          <div className="space-y-3 lg:max-h-[calc(100vh-170px)] lg:overflow-y-auto">
            <div className="rounded-2xl bg-white border border-navy-100 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-navy-400 mb-1.5">Preview with</p>
              <Select value={preview} onChange={setPreview} options={bookingOptions} searchable />
              {doc === 'invoice' && (() => {
                // which design this booking really prints with (customer owes / we owe the customer)
                const pb = bookings.find((x) => x.id === preview);
                if (!pb) return null;
                const kase = invoiceCaseOf(pb, vehicles.find((v) => v.id === pb.vehicleId));
                const id = templateIdFor(libUses, kase, lib).id, name = id ? lib.find((d) => d.id === id)?.name : undefined;
                const same = (target?.id ?? '') === (id ?? '');
                return <p className={`mt-1.5 rounded-lg px-2 py-1 text-[11px] ${same ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>
                  {INVOICE_CASES.find((c) => c.key === kase)!.label} — this booking prints with <b>{name ?? 'the invoice in use'}</b>{same ? '.' : ', not the one on screen.'}</p>;
              })()}
            </div>

            {selEls.length > 1 ? (() => {
              const texts = selEls.filter((e) => isTextLike(e.kind));
              const a = 'rounded-lg border border-navy-100 bg-white px-2 py-1.5 text-[11px] font-semibold text-navy-700 hover:bg-navy-50';
              return (
                <div className="rounded-2xl bg-white border border-sky-200 p-3 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-navy-800">{selEls.length} selected{texts.length && texts.length < selEls.length ? ` · ${texts.length} text` : ''}</p>
                    <button type="button" className="text-xs font-semibold text-navy-500 underline" onClick={() => setSels([])}>Clear</button>
                  </div>
                  {texts.length > 0 ? (
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-navy-400 mb-1.5">Text style — changes all {texts.length}</p>
                      {styleControls(texts)}
                    </div>
                  ) : <p className="text-xs text-navy-500">No text fields in the selection — you can still move and line them up.</p>}
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-navy-400 mb-1.5">Line up</p>
                    <div className="grid grid-cols-3 gap-1">
                      <button type="button" className={a} onClick={() => arrange('left')}>Left edges</button>
                      <button type="button" className={a} onClick={() => arrange('right')}>Right edges</button>
                      <button type="button" className={a} onClick={() => arrange('top')}>Same top</button>
                      <button type="button" className={a} onClick={() => arrange('width')} title="The width of the first one picked">Same width</button>
                      <button type="button" className={a} onClick={() => arrange('height')} title="The height of the first one picked">Same height</button>
                      <button type="button" className={a} onClick={() => arrange('even')} title="Equal space between the top one and the bottom one">Even rows</button>
                    </div>
                    <div className="mt-1.5 flex items-end gap-1.5">
                      <label className="text-[11px] text-navy-400 flex-1">Row spacing (mm)
                        <input className="input !py-1 !px-2 text-xs mt-0.5" type="number" min={1} step={0.5} value={gap} placeholder="e.g. 7.5" onChange={(e) => setGap(e.target.value)} />
                      </label>
                      <button type="button" className={a} onClick={() => arrange('gap')}>Apply</button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button type="button" className={btn} onClick={() => duplicateMany(selEls)}><Copy size={12} /> Duplicate all</button>
                    <button type="button" className={`${btn} !text-red-600`} onClick={() => removeMany(sels)}><Trash2 size={12} /> Delete all</button>
                  </div>
                </div>
              );
            })() : selected ? (
              <div className="rounded-2xl bg-white border border-navy-100 p-3 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-navy-800 truncate">{elementName(selected)}</p>
                  <span className="text-[10px] font-semibold uppercase text-navy-400">{KIND_NAME[selected.kind]}</span>
                </div>

                {selected.kind === 'text' && (
                  <>
                    <label className="block text-[11px] text-navy-400">Text — fields in {'{{ }}'} are filled from the booking
                      <textarea className="input !py-1.5 text-sm mt-0.5 font-mono" rows={3} value={selected.text ?? ''} onChange={(e) => patch(selected.id, { text: e.target.value }, false)} />
                    </label>
                    <Select value="" onChange={(k) => k && patch(selected.id, { text: `${selected.text ?? ''}{{${k}}}` })} options={fieldOptions} placeholder="{ } Insert a field here" searchable />
                    {styleControls([selected])}
                  </>
                )}

                {selected.kind === 'breakdown' && (
                  <>
                    <p className="text-[11px] text-navy-500">Fills the empty space under <b>Total rental charge</b> with how it was worked out:
                      the rent (days × rate, or the agreed price), each extra charge, any discount, then the total. Make the box as big as the space.</p>
                    {styleControls([selected])}
                    <label className="flex items-center gap-2 text-xs text-navy-600">
                      <input type="checkbox" checked={selected.showDetail !== false} onChange={(e) => patch(selected.id, { showDetail: e.target.checked })} /> Show how each line was worked out (small text)
                    </label>
                    <label className="flex items-center gap-2 text-xs text-navy-600">
                      <input type="checkbox" checked={selected.showTotal !== false} onChange={(e) => patch(selected.id, { showTotal: e.target.checked })} /> Total line at the bottom
                    </label>
                  </>
                )}

                {(selected.kind === 'rentalTable' || selected.kind === 'chargesTable') && (() => {
                  const k = selected.kind as 'rentalTable' | 'chargesTable';
                  const def = TABLE_DEFAULTS[k];
                  const cols = TABLE_COLS[k].map((d, i) => selected.cols?.[i] ?? d);
                  const headFill = selected.headFill ?? def.headFill ?? '';
                  const line = selected.border ?? def.border ?? '';
                  const lab = 'text-[11px] text-navy-400';
                  const tick = 'flex items-center gap-2 text-xs text-navy-600';
                  return (
                    <>
                      <p className="text-[11px] text-navy-500">{k === 'rentalTable'
                        ? <>The rental: days (or months) × the rate, and the amount. A part day prints on its own line. Fills from each booking.</>
                        : <>Each extra charge (extra km, driver, fines…), discounts, the security deposit, and the advance already received — numbered, with its type. Only what the booking has is printed.</>}
                        {' '}Make the box as big as the space on your invoice.</p>
                      {k === 'rentalTable' && (
                        <label className={`block ${lab}`}>Description wording
                          <input className="input !py-1 text-xs mt-0.5" value={selected.text ?? def.text ?? ''} onChange={(e) => patch(selected.id, { text: e.target.value }, false)} />
                        </label>
                      )}
                      <div>
                        <p className={lab}>Column headings</p>
                        <div className="grid grid-cols-2 gap-1.5 mt-0.5">
                          {cols.map((c, i) => (
                            <input key={i} className="input !py-1 !px-2 text-xs" aria-label={`Column ${i + 1} heading`} value={c}
                                   onChange={(e) => patch(selected.id, { cols: cols.map((x, j) => (j === i ? e.target.value : x)) }, false)} />
                          ))}
                        </div>
                      </div>
                      <label className={tick}><input type="checkbox" checked={selected.showHead !== false} onChange={(e) => patch(selected.id, { showHead: e.target.checked })} /> Heading row</label>
                      <div className="flex flex-wrap items-end gap-3">
                        <label className={lab}>Heading fill
                          <input className="block mt-0.5 h-7 w-10 rounded border border-navy-100" type="color" value={headFill || '#333333'} onChange={(e) => patch(selected.id, { headFill: e.target.value }, false)} />
                        </label>
                        <label className={`${tick} pb-1`}><input type="checkbox" checked={!headFill} onChange={(e) => patch(selected.id, { headFill: e.target.checked ? '' : '#333333', headColor: e.target.checked ? selected.color || '#111111' : '#ffffff' })} /> No fill</label>
                        <label className={lab}>Heading text
                          <input className="block mt-0.5 h-7 w-10 rounded border border-navy-100" type="color" value={selected.headColor || def.headColor || '#ffffff'} onChange={(e) => patch(selected.id, { headColor: e.target.value }, false)} />
                        </label>
                        <label className={lab}>Lines
                          <input className="block mt-0.5 h-7 w-10 rounded border border-navy-100" type="color" value={line || '#d4d4d8'} onChange={(e) => patch(selected.id, { border: e.target.value }, false)} />
                        </label>
                        <label className={`${tick} pb-1`}><input type="checkbox" checked={!line} onChange={(e) => patch(selected.id, { border: e.target.checked ? '' : '#d4d4d8' })} /> No lines</label>
                      </div>
                      {k === 'chargesTable' && <>
                        <label className={tick}><input type="checkbox" checked={selected.showDeposit !== false} onChange={(e) => patch(selected.id, { showDeposit: e.target.checked })} /> Security deposit line</label>
                        <label className={tick}><input type="checkbox" checked={selected.showPayments !== false} onChange={(e) => patch(selected.id, { showPayments: e.target.checked })} /> Advance / payments already received (as deductions)</label>
                      </>}
                      {styleControls([selected])}
                    </>
                  );
                })()}

                {selected.kind === 'summaryTable' && (() => {
                  const hidden = new Set(selected.hideRows ?? []);
                  return (
                    <>
                      <p className="text-[11px] text-navy-500">The payment summary, worked out from each booking. A line with nothing to show (no advance, no deposit) is left off. Make the box as big as the space on your invoice.</p>
                      <label className="block text-[11px] text-navy-400">Before each amount
                        <input className="input !py-1 text-xs mt-0.5" value={selected.text ?? 'Rs. '} placeholder="e.g. Rs. or LKR" onChange={(e) => patch(selected.id, { text: e.target.value }, false)} />
                      </label>
                      <div className="space-y-2">
                        {SUMMARY_ROWS.map((r) => {
                          const fill = selected.rowFills?.[r.key] ?? r.fill;
                          const on = !hidden.has(r.key);
                          return (
                            <div key={r.key} className={`rounded-lg border border-navy-100 p-2 space-y-1.5 ${on ? '' : 'opacity-60'}`}>
                              <div className="flex items-center gap-2">
                                <input type="checkbox" aria-label={`Show ${r.label}`} checked={on}
                                       onChange={(e) => patch(selected.id, { hideRows: e.target.checked ? [...hidden].filter((k) => k !== r.key) : [...hidden, r.key] })} />
                                <input className="input !py-1 !px-2 text-xs flex-1" aria-label={`${r.label} wording`} value={selected.rowLabels?.[r.key] ?? r.label}
                                       onChange={(e) => patch(selected.id, { rowLabels: { ...selected.rowLabels, [r.key]: e.target.value } }, false)} />
                              </div>
                              <div className="flex items-center gap-2 pl-6">
                                <input className="h-6 w-9 rounded border border-navy-100" type="color" aria-label={`${r.label} fill`} value={fill || '#d9d9d9'}
                                       onChange={(e) => patch(selected.id, { rowFills: { ...selected.rowFills, [r.key]: e.target.value } }, false)} />
                                <label className="flex items-center gap-1 text-[11px] text-navy-600"><input type="checkbox" checked={!fill}
                                       onChange={(e) => patch(selected.id, { rowFills: { ...selected.rowFills, [r.key]: e.target.checked ? '' : (r.fill || '#d9d9d9') } })} /> No fill</label>
                                <span className="text-[10px] text-navy-400 truncate" title={r.hint}>{r.hint}</span>
                              </div>
                              {!on && MUST_SHOW.includes(r.key) && <p className="pl-6 text-[10px] text-amber-700">Still prints when the booking has an amount here — the summary wouldn't add up without it.</p>}
                            </div>
                          );
                        })}
                      </div>
                      {styleControls([selected])}
                    </>
                  );
                })()}

                {selected.kind === 'box' && (
                  <div className="flex flex-wrap items-end gap-3">
                    <label className="text-[11px] text-navy-400">Fill
                      <input className="block mt-0.5 h-7 w-10 rounded border border-navy-100" type="color" value={selected.fill || '#ffffff'} onChange={(e) => patch(selected.id, { fill: e.target.value }, false)} />
                    </label>
                    <label className="flex items-center gap-1.5 text-xs text-navy-600 pb-1"><input type="checkbox" checked={!selected.fill} onChange={(e) => patch(selected.id, { fill: e.target.checked ? '' : '#ffffff' })} /> No fill</label>
                    <label className="text-[11px] text-navy-400">Border
                      <input className="block mt-0.5 h-7 w-10 rounded border border-navy-100" type="color" value={selected.border || '#111111'} onChange={(e) => patch(selected.id, { border: e.target.value }, false)} />
                    </label>
                    <label className="flex items-center gap-1.5 text-xs text-navy-600 pb-1"><input type="checkbox" checked={!selected.border} onChange={(e) => patch(selected.id, { border: e.target.checked ? '' : '#111111' })} /> No border</label>
                    {selected.border && (
                      <label className="text-[11px] text-navy-400 w-20">Border (mm)
                        <input className="input !py-1 !px-2 text-xs mt-0.5" type="number" min={0.1} max={10} step={0.1} value={selected.borderW ?? 0.3}
                               onChange={(e) => +e.target.value > 0 && patch(selected.id, { borderW: +e.target.value }, false)} />
                      </label>
                    )}
                    <label className="flex items-center gap-1.5 text-xs text-navy-600 pb-1 w-full"><input type="checkbox" checked={!!selected.ellipse} onChange={(e) => patch(selected.id, { ellipse: e.target.checked })} /> Circle / oval</label>
                    {!selected.ellipse && (
                      <label className="text-[11px] text-navy-400 w-24">Round corners (mm)
                        <input className="input !py-1 !px-2 text-xs mt-0.5" type="number" min={0} max={100} step={0.5} value={selected.radius ?? 0}
                               onChange={(e) => patch(selected.id, { radius: Math.max(0, +e.target.value || 0) }, false)} />
                      </label>
                    )}
                    <p className="text-[11px] text-navy-400 w-full">A coloured shape behind text, a band, a badge… A white box hides the dotted line or text under it.</p>
                  </div>
                )}

                {selected.kind === 'line' && (
                  <label className="text-[11px] text-navy-400">Colour
                    <input className="block mt-0.5 h-7 w-10 rounded border border-navy-100" type="color" value={selected.color || '#111111'} onChange={(e) => patch(selected.id, { color: e.target.value }, false)} />
                  </label>
                )}

                {selected.kind === 'check' && (
                  <>
                    <p className="text-[11px] text-navy-500">Prints a ✓ only when the field matches — put one over each ☐ box.</p>
                    <Select value={selected.field ?? ''} onChange={(k) => patch(selected.id, { field: k })} options={fieldOptions} searchable />
                    <label className="block text-[11px] text-navy-400">Tick when it is
                      <input className="input !py-1.5 text-sm mt-0.5" value={selected.equals ?? ''} onChange={(e) => patch(selected.id, { equals: e.target.value }, false)} />
                    </label>
                    {TICK_CHOICES[selected.field ?? ''] && (
                      <div className="flex flex-wrap gap-1.5">{TICK_CHOICES[selected.field ?? ''].map((v) => (
                        <button key={v} type="button" onClick={() => patch(selected.id, { equals: v })} className={`px-2 py-1 rounded text-xs font-semibold ${selected.equals === v ? 'bg-navy-800 text-white' : 'bg-navy-50 text-navy-600'}`}>{v}</button>
                      ))}</div>
                    )}
                    {!selected.equals && <p className="text-[11px] font-semibold text-amber-700 bg-amber-50 rounded-lg px-2 py-1.5">Choose when this box gets ticked — e.g. Other — or it never prints.</p>}
                    {(() => {
                      const twin = tpl.elements.find((e) => e.id !== selected.id && e.kind === 'check' && e.page === selected.page && e.field === selected.field && !!selected.equals
                        && (e.equals ?? '').trim().toLowerCase() === selected.equals.trim().toLowerCase());
                      return twin && <p className="text-[11px] font-semibold text-red-700 bg-red-50 rounded-lg px-2 py-1.5">Another tick box on this page also ticks for “{selected.equals}” — both would print ticked. Change one of them.</p>;
                    })()}
                    <p className="text-[11px] text-navy-400">With <b>Show field names</b> every tick box shows faintly with its label. Pick a booking under <b>Preview with</b> to see only the one that prints.</p>
                    <label className="text-[11px] text-navy-400 w-16 block">Size (pt)
                      <input className="input !py-1 !px-2 text-xs mt-0.5" type="number" min={6} max={40} value={selected.size ?? 12} onChange={(e) => patch(selected.id, { size: +e.target.value || 12 })} />
                    </label>
                  </>
                )}

                {selected.kind === 'signature' && (
                  <div className="flex gap-1.5">
                    {([['pickup', 'Customer · handover'], ['return', 'Customer · return'], ['company', 'Authorized by (CRAC)']] as const).map(([k, l]) => (
                      <button key={k} type="button" onClick={() => patch(selected.id, { field: k })} className={`px-2 py-1 rounded text-xs font-semibold ${(selected.field || 'pickup') === k ? 'bg-navy-800 text-white' : 'bg-navy-50 text-navy-600'}`}>{l}</button>
                    ))}
                  </div>
                )}

                {selected.kind === 'image' && (
                  <button type="button" className={btn} onClick={() => imgIn.current?.click()}><ImageIcon size={13} /> Change picture</button>
                )}

                {selected.kind === 'image' && (
                  <label className="block text-[11px] text-navy-400 w-28">Round corners (mm)
                    <input className="input !py-1 !px-2 text-xs mt-0.5" type="number" min={0} max={100} step={0.5} value={selected.radius ?? 0}
                           onChange={(e) => patch(selected.id, { radius: Math.max(0, +e.target.value || 0) }, false)} />
                  </label>
                )}

                {!GROWS(selected.kind) && (
                  <label className="block text-[11px] text-navy-400">Shows on
                    <select className="input !py-1 !px-2 text-xs mt-0.5" value={selected.zone ?? 'page'}
                            onChange={(e) => { const z = e.target.value; patch(selected.id, z === 'page' ? { zone: undefined, page: pageIdx } : { zone: z as 'header' | 'footer' }); }}>
                      <option value="page">This page only (page {pageIdx + 1})</option>
                      <option value="header">Every page — in the header</option>
                      <option value="footer">Every page — in the footer</option>
                    </select>
                  </label>
                )}

                <div className="grid grid-cols-4 gap-1.5">
                  {num('Left mm', 'x')}{num('Top mm', 'y')}{num('Width', 'w')}{num('Height', 'h', selected.kind === 'line' ? 0.1 : 0.5)}
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <button type="button" className={btn} onClick={() => duplicate(selected)}><Copy size={12} /> Duplicate</button>
                  {tpl.pages.length > 1 && !selected.zone && <button type="button" className={btn} onClick={() => toEveryPage(selected)}><Files size={12} /> Put on every page</button>}
                  <button type="button" className={`${btn} !text-red-600`} onClick={() => remove(selected.id)}><Trash2 size={12} /> Delete</button>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl bg-white border border-navy-100 p-3 text-xs text-navy-500 space-y-1.5">
                <p className="font-semibold text-navy-700">How it works</p>
                <p>1. Pick <b>+ Add a booking field</b> and drag it onto the dotted line.</p>
                {doc === 'invoice'
                  ? <p>2. Add the <b>Rental days table</b> and the <b>Charges &amp; deductions table</b> where your tables go, and the totals (group “Invoice”) in the payment summary.</p>
                  : <p>2. Use a <b>Tick box</b> over ☐ Daily / ☐ Monthly.</p>}
                <p>To change several at once — size, font, spacing — <b>Shift+click</b> them, or <b>draw a box</b> around them on an empty part of the page (Ctrl+A picks the whole page).</p>
                <p>3. Choose a booking under <b>Preview with</b> to check it fits, then <b>Save</b>.</p>
                <p>{copy.print} on a booking then prints these pages filled in.</p>
              </div>
            )}

            <div className="rounded-2xl bg-white border border-navy-100 p-3 space-y-2.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-navy-400">Header &amp; footer · every page</p>
              <p className="text-[11px] text-navy-500">Choose <b>Header</b> or <b>Footer</b> under <b>Add to</b> at the top, then add text, boxes, circles, lines,
                pictures or booking fields — they print on every page. Anything already placed can be moved in or out with <b>Shows on</b> when it's picked.</p>
              {(['header', 'footer'] as const).map((z) => {
                const n = tpl.elements.filter((e) => e.zone === z).length;
                const Icon = z === 'header' ? PanelTop : PanelBottom;
                return (
                  <div key={z} className="flex flex-wrap items-center gap-1.5">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-navy-700 w-full"><Icon size={13} /> {z === 'header' ? 'Header' : 'Footer'} · {n ? `${n} thing${n === 1 ? '' : 's'}` : 'empty'}</span>
                    <button type="button" className={btn} onClick={() => { setAddTo(z); setSels(tpl.elements.filter((e) => e.zone === z).map((e) => e.id)); }} disabled={!n}>Pick all</button>
                    {doc === 'invoice' && <button type="button" className={btn} onClick={() => void addOurBand(z)} disabled={!!busy}><ImageIcon size={12} /> Ceylon {z} picture</button>}
                  </div>
                );
              })}
              {doc === 'invoice' && <p className="text-[11px] text-navy-500">The tables grow with each booking: what's below them moves down, and a long table carries on over a new page (with the header and footer) — nothing overlaps.
                Keep the page's things between the dashed lines.</p>}
            </div>

            {doc === 'agreement' && <details className="rounded-2xl bg-white border border-navy-100 p-3 group">
              <summary className="cursor-pointer text-[11px] font-semibold uppercase tracking-wider text-navy-400">Company terms · {TERM_FIELDS.length}</summary>
              <p className="mt-1.5 text-[11px] text-navy-500">Your standard terms — printed the same on every agreement. Add them with <b>+ Add a booking field</b> (group “Company terms”).
                You can put booking fields inside, e.g. <span className="font-mono">{'{{pickupDateTime}}'}</span>.</p>
              <div className="mt-2 space-y-2">
                {TERM_FIELDS.map((f) => (
                  <label key={f.key} className="block text-[11px] text-navy-500">{f.label}
                    <textarea className="input !py-1 text-xs mt-0.5" rows={2} value={tpl.terms?.[f.key] ?? f.sample}
                              onChange={(e) => commit((t) => ({ ...t, terms: { ...(t.terms ?? {}), [f.key]: e.target.value } }), false)} />
                  </label>
                ))}
              </div>
            </details>}

            <div className="rounded-2xl bg-white border border-navy-100 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-navy-400 mb-1.5">On page {pageIdx + 1} · {onPage.length}</p>
              {onPage.length === 0 ? <p className="text-xs text-navy-400">Nothing placed on this page yet.</p> : (
                <ul className="space-y-1">
                  {onPage.map((el, i) => (
                    <li key={el.id}>
                      <button type="button" onClick={(e) => (e.shiftKey || e.ctrlKey || e.metaKey
                                ? setSels((cur) => (cur.includes(el.id) ? cur.filter((x) => x !== el.id) : [...cur, el.id]))
                                : setSel(el.id))}
                              className={`w-full text-left rounded-lg border px-2 py-1 text-xs truncate ${selSet.has(el.id) ? 'border-sky-500 bg-sky-50 text-navy-900' : 'border-navy-100 text-navy-600 hover:bg-navy-50'}`}>
                        {i + 1}. {el.zone ? <span className="text-amber-600 font-semibold">{el.zone === 'header' ? 'Header' : 'Footer'} · </span> : null}{elementName(el)}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-2 text-[10px] text-navy-400">Later items print on top of earlier ones.</p>
            </div>
            {tpl.updatedAt && <p className="text-[11px] text-navy-400 px-1">Last saved {new Date(tpl.updatedAt).toLocaleString('en-GB')}{tpl.updatedBy ? ` by ${tpl.updatedBy}` : ''}</p>}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- Templates: designs kept under a name ----------
 * Save as template — keeps the design (pages + fields + standard terms) under a name.
 * Open — the whole saved design comes into the editor; Save then makes it the one Print agreement uses.
 * Copy its fields — keeps this agreement's pages and puts the saved template's fields on them (a new PDF,
 * the same fields — no placing them all again). */
function TemplatesModal({ open, onClose, tpl, me, doc, onOpen, onCopyFields }: {
  open: boolean; onClose: () => void; tpl: AgreementTemplate; me: string; doc: DocKind;
  onOpen: (d: SavedDesign) => void; onCopyFields: (d: SavedDesign) => number;
}) {
  const { noun, Noun, print } = COPY[doc];
  const [list, setList] = useState<SavedDesign[] | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState('');
  // invoices: which saved template prints when the customer owes us / we owe the customer
  const [uses, setUses] = useState<InvoiceUses>({});
  useEffect(() => {
    if (!open) return;
    setName(tpl.name ?? '');
    setList(null);
    loadDesignLibrary(doc).then(setList).catch((e) => { setList([]); toast.error('Could not load the templates', (e as Error)?.message); });
    if (doc === 'invoice') loadInvoiceUses().then(setUses).catch(() => setUses({}));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  /** a ready-made design for another document, with the header / footer / font / colour of the invoice for a customer who owes */
  const start = async (kind: StarterKind) => {
    const info = STARTERS.find((x) => x.kind === kind)!;
    const lib0 = list ?? [];
    const same = lib0.find((d) => d.name.toLowerCase() === info.name.toLowerCase());
    if (same && !await askConfirm(`“${same.name}” already exists. Make it again from the ready-made design? Your changes to it are replaced.`, { title: info.label, confirmLabel: 'Make it again' })) return;
    setBusy('start');
    try {
      const baseId = templateIdFor(uses, 'customerOwes', lib0).id;
      const base = lib0.find((d) => d.id === baseId)?.template ?? (await loadAgreementTemplate(false, 'invoice').catch(() => null)) ?? tpl;
      const next = await saveDesignAs(info.name, starterDesign(kind, base), me, doc);
      setList(next);
      const made = next.find((d) => d.name === info.name);
      if (made) { onOpen(made); onClose(); }
      toast.success(`“${info.name}” made`, 'It has your header, footer and colours. Adjust anything on the page, then Save.');
    } catch (e) { toast.error('Could not make it', (e as Error)?.message); }
    finally { setBusy(''); }
  };
  const pickUse = async (key: keyof InvoiceUses, id: string) => {
    const next = { ...uses, [key]: id || undefined };
    setUses(next); setBusy('uses');
    try { await saveInvoiceUses(next); toast.success('Saved', id ? `“${list?.find((d) => d.id === id)?.name}” prints when ${INVOICE_CASES.find((c) => c.key === key)!.label.toLowerCase()}.` : 'The invoice in use prints for this.'); }
    catch (e) { toast.error('Not saved', (e as Error)?.message); }
    finally { setBusy(''); }
  };

  const fieldCount = (t: AgreementTemplate) => t.elements.filter((e) => e.kind === 'text' && /\{\{/.test(e.text ?? '')).length;
  const saveAs = async () => {
    const nm = name.trim();
    if (!nm) { toast.warning('Give the template a name'); return; }
    const same = list?.find((d) => d.name.toLowerCase() === nm.toLowerCase());
    if (same && !await askConfirm(`Replace the saved template “${same.name}” with this design?`)) return;
    setBusy('save');
    try { setList(await saveDesignAs(nm, tpl, me, doc)); toast.success(`Saved as “${nm}”`, 'Open it or copy its fields any time from Templates.'); }
    catch (e) { toast.error('Could not save the template', (e as Error)?.message); }
    finally { setBusy(''); }
  };
  const open1 = async (d: SavedDesign) => {
    if (tpl.pages.length && !await askConfirm(`Open “${d.name}”? The design on screen is replaced (Undo brings it back). Press Save afterwards to print with it.`)) return;
    onOpen(d); onClose();
    toast.success(`“${d.name}” opened`, `Press Save to use it for ${print}.`);
  };
  const copy = async (d: SavedDesign) => {
    if (!await askConfirm(`Put the fields of “${d.name}” on this ${noun}? The fields on screen are replaced (Undo brings them back); the pages stay.`)) return;
    const left = onCopyFields(d); onClose();
    toast.success(`Fields copied from “${d.name}”`, left ? `${left} item${left === 1 ? '' : 's'} on pages this ${noun} doesn't have were left out. Check the places, then Save.` : 'Check they sit on the lines, then Save.');
  };
  const del = async (d: SavedDesign) => {
    if (!await askConfirm(`Delete the saved template “${d.name}”? The ${noun} in use isn't changed.`, { danger: true })) return;
    setBusy(d.id);
    try { setList(await deleteSavedDesign(d.id, doc)); } catch (e) { toast.error('Could not delete', (e as Error)?.message); } finally { setBusy(''); }
  };

  return (
    <Modal open={open} onClose={onClose} title={`${Noun} templates`} width="max-w-2xl" closeOnOutside>
      <div className="space-y-4 text-sm">
        <div className="rounded-xl border border-navy-100 bg-navy-50/50 p-3">
          <p className="font-semibold text-navy-800">Save this design as a template</p>
          <p className="text-xs text-navy-500 mb-2">Keeps the pages, every field and the standard terms under a name. Saving with the same name replaces it.</p>
          <div className="flex gap-2">
            <input className="input flex-1" aria-label="Template name" placeholder={doc === 'invoice' ? 'e.g. Invoice 2026' : 'e.g. Self drive agreement 2026'} value={name} onChange={(e) => setName(e.target.value)}
                   onKeyDown={(e) => { if (e.key === 'Enter') void saveAs(); }} />
            <button type="button" onClick={() => void saveAs()} disabled={!tpl.pages.length || busy === 'save'}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-navy-800 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"><Save size={13} /> {busy === 'save' ? 'Saving…' : 'Save as template'}</button>
          </div>
          {!tpl.pages.length && <p className="mt-1 text-[11px] text-navy-400">Upload the {noun} first.</p>}
        </div>

        {doc === 'invoice' && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
            <p className="font-semibold text-navy-800">Start a new document</p>
            <p className="text-xs text-navy-500 mb-2">A ready-made design with your invoice's header, footer and colours — it opens here to adjust, and prints for the right bookings by itself.</p>
            <div className="flex flex-wrap gap-2">
              {STARTERS.map((x) => {
                const exists = (list ?? []).some((d) => d.name.toLowerCase() === x.name.toLowerCase());
                return (
                  <button key={x.kind} type="button" disabled={busy === 'start'} onClick={() => void start(x.kind)} title={x.hint}
                          className="rounded-xl border border-emerald-300 bg-white px-3 py-2 text-left text-xs hover:bg-emerald-50 disabled:opacity-50">
                    <span className="block font-semibold text-navy-800">{x.label}</span>
                    <span className="block text-navy-500">{exists ? `“${x.name}” exists — make it again` : x.hint}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {doc === 'invoice' && list && list.length > 0 && (
          <div className="rounded-xl border border-violet-200 bg-violet-50/50 p-3">
            <p className="font-semibold text-navy-800">Which template prints</p>
            <p className="text-xs text-navy-500 mb-2">Chosen for each booking from its final figures — the Print invoice and Receipt buttons, and the invoice sent to the customer.</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {INVOICE_CASES.map((c) => {
                const now = templateIdFor(uses, c.key, list);
                return (
                  <label key={c.key} className="text-xs text-navy-600">
                    <span className="font-semibold text-navy-800">{c.label}</span> <span className="block text-navy-400 leading-snug">{c.hint}</span>
                    <select className="input !py-1.5 mt-1 text-sm" value={now.byName ? '' : now.id ?? ''} disabled={busy === 'uses'} onChange={(e) => void pickUse(c.key, e.target.value)}>
                      <option value="">{now.byName ? `${list.find((d) => d.id === now.id)?.name} (matched by its name)` : 'The invoice in use (on screen, saved)'}</option>
                      {list.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                    </select>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        <div>
          <p className="font-semibold text-navy-800 mb-1">Saved templates</p>
          {list === null ? <p className="text-navy-400">Loading…</p> : list.length === 0 ? <p className="text-navy-400">None yet. Save the design above to start.</p> : (
            <ul className="divide-y divide-navy-50 rounded-xl border border-navy-100">
              {[...list].sort((a, b) => (b.savedAt ?? '').localeCompare(a.savedAt ?? '')).map((d) => (
                <li key={d.id} className="p-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3 min-w-0">
                    {d.template.pages[0] && <img src={d.template.pages[0].src} alt="" className="w-10 h-14 object-cover rounded border border-navy-100 flex-shrink-0" />}
                    <div className="min-w-0">
                      <p className="font-semibold text-navy-800 truncate">{d.name}{tpl.name === d.name && <span className="ml-1.5 text-[10px] font-bold uppercase text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">on screen</span>}
                        {doc === 'invoice' && INVOICE_CASES.filter((c) => templateIdFor(uses, c.key, list ?? []).id === d.id).map((c) => <span key={c.key} className="ml-1.5 text-[10px] font-bold uppercase text-violet-700 bg-violet-50 px-1.5 py-0.5 rounded">prints when {c.label.toLowerCase()}</span>)}</p>
                      <p className="text-[11px] text-navy-400">{d.template.pages.length} page{d.template.pages.length === 1 ? '' : 's'} · {fieldCount(d.template)} booking field{fieldCount(d.template) === 1 ? '' : 's'} · {d.template.elements.length} items
                        {d.savedAt ? ` · saved ${new Date(d.savedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''}{d.savedBy ? ` by ${d.savedBy}` : ''}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button type="button" className="rounded-lg border border-navy-200 px-2.5 py-1.5 text-xs font-semibold text-navy-700 hover:bg-navy-50" onClick={() => void open1(d)}>Open</button>
                    {tpl.pages.length > 0 && <button type="button" className="rounded-lg border border-navy-200 px-2.5 py-1.5 text-xs font-semibold text-navy-700 hover:bg-navy-50" title={`Keep this ${noun}'s pages and put this template's fields on them`}
                      onClick={() => void copy(d)}><Copy size={12} className="inline -mt-0.5 mr-1" />Copy its fields here</button>}
                    <button type="button" title="Delete this template" disabled={busy === d.id} className="p-1.5 rounded-lg text-navy-400 hover:text-red-600 hover:bg-red-50" onClick={() => void del(d)}><Trash2 size={14} /></button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
        <p className="text-[11px] text-navy-400">A new {noun} PDF but the same fields: <b>Replace {noun}</b> (keeps the fields on the same pages), or upload it and use <b>Copy its fields here</b> from a saved template.</p>
      </div>
    </Modal>
  );
}
