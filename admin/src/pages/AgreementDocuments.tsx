import { useCallback, useEffect, useRef, useState } from 'react';
import { EditorContent, Node, mergeAttributes, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { TableKit } from '@tiptap/extension-table';
import Image from '@tiptap/extension-image';
import TextAlign from '@tiptap/extension-text-align';
import { Color, TextStyle } from '@tiptap/extension-text-style';
import {
  AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, Braces, FileSignature, Baseline, Columns3, Download, Eraser, FileUp, History, ImagePlus, Italic,
  List, ListOrdered, Minus, Printer, Redo2, Rows3, Save, Scissors, Strikethrough, Table2, Trash2, Underline, Undo2, Upload,
} from 'lucide-react';
import Header from '../components/layout/Header';
import { toast } from '../store/useToast';
import { useAuthStore } from '../store/useAuthStore';
import { askConfirm, askText } from '../lib/dialog';
import { supabaseEnabled } from '../lib/supabase';
import { askKey, fieldsFor, fieldsIn, lineWidth } from '../lib/agreementFields';
import FillAgreement from '../components/agreements/FillAgreement';
import {
  AGREEMENT_KINDS, DOC_CSS, downloadWord, importDocx, kindInfo, loadVersions, printAgreementDoc, saveVersion, uploadPicture,
  type AgreementDoc, type AgreementKind,
} from '../lib/agreementDocs';

/* Settings → Agreement documents: the owner, driver and renter agreements, edited like a Word document.
   Upload the .docx once; then edit, save (a new version each time), print / PDF, or download for Word. */

/** A page break the editor shows as a dashed line; it starts a new page when printed */
const PageBreak = Node.create({
  name: 'pageBreak',
  group: 'block',
  atom: true,
  parseHTML: () => [{ tag: 'hr.page-break' }],
  renderHTML: ({ HTMLAttributes }) => ['hr', mergeAttributes(HTMLAttributes, { class: 'page-break' })],
});

/** A field — filled from the owner / driver / booking when the agreement is filled in */
const Field = Node.create({
  name: 'field',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: () => ({
    key: { default: '', parseHTML: (el) => el.getAttribute('data-field') ?? '', renderHTML: (a) => ({ 'data-field': a.key }) },
    label: { default: '', parseHTML: (el) => el.getAttribute('data-label') || el.textContent || '', renderHTML: (a) => ({ 'data-label': a.label }) },
    // written on a dotted line (put where the dots were); width = how many dots it replaced
    line: { default: false, parseHTML: (el) => el.getAttribute('data-line') === '1', renderHTML: (a) => (a.line ? { 'data-line': '1' } : {}) },
    width: { default: 0, parseHTML: (el) => Number(el.getAttribute('data-width')) || 0, renderHTML: (a) => (a.width ? { 'data-width': String(a.width) } : {}) },
  }),
  parseHTML: () => [{ tag: 'span[data-field]' }],
  renderHTML: ({ node, HTMLAttributes }) => ['span', mergeAttributes(HTMLAttributes, {
    class: node.attrs.line ? 'doc-field on-line' : 'doc-field',
    ...(node.attrs.line && node.attrs.width ? { style: `min-width: ${lineWidth(node.attrs.width as number)}` } : {}),
  }), node.attrs.label as string],
});

const EDITOR_CSS = `
  ${DOC_CSS}
  .crc-doc.ProseMirror { outline: none; min-height: 60vh; }
  .crc-doc td, .crc-doc th { position: relative; min-width: 2em; }
  .crc-doc .selectedCell:after { content: ''; position: absolute; inset: 0; background: rgba(200,16,46,.12); pointer-events: none; }
  .crc-doc .column-resize-handle { position: absolute; right: -2px; top: 0; bottom: 0; width: 4px; background: #c8102e; pointer-events: none; }
  .crc-doc.resize-cursor { cursor: col-resize; }
  .crc-doc .tableWrapper { overflow-x: auto; }
  .crc-doc hr.page-break { border: 0; border-top: 2px dashed #c8102e; margin: 18pt 0; position: relative; overflow: visible; }
  .crc-doc hr.page-break:after { content: 'New page'; position: absolute; left: 50%; top: -9px; transform: translateX(-50%); background: #fff; color: #c8102e; font-size: 9px; padding: 0 6px; letter-spacing: .08em; text-transform: uppercase; }
  .crc-doc img.ProseMirror-selectednode { outline: 2px solid #c8102e; }
  /* a field: tinted so it stands out, but in the text's own colour / bold / italic — as it will print */
  .crc-doc span.doc-field { background: #e8eefc; box-shadow: inset 0 0 0 1px #b8c7f0; border-radius: 5px; padding: 0 5px; white-space: nowrap; }
  .crc-doc span.doc-field[data-field^='ask:'] { background: #fff4e0; box-shadow: inset 0 0 0 1px #f0d199; }
  .crc-doc span.doc-field.on-line { border-radius: 5px 5px 0 0; border-bottom: 1.5px dotted #555; }
  .crc-doc span.doc-field.ProseMirror-selectednode { outline: 2px solid #c8102e; }
`;

function Btn({ on, title, onClick, children, disabled }: { on?: boolean; title: string; onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button type="button" title={title} aria-label={title} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={onClick}
            className={`h-8 min-w-8 px-1.5 rounded-lg flex items-center justify-center text-navy-600 transition-colors disabled:opacity-30 ${on ? 'bg-navy-800 text-white' : 'hover:bg-navy-50'}`}>
      {children}
    </button>
  );
}
const Sep = () => <span className="w-px h-6 bg-navy-100 mx-1" />;

function Toolbar({ editor, kind }: { editor: Editor; kind: AgreementKind }) {
  const img = useRef<HTMLInputElement>(null);
  const c = () => editor.chain().focus();
  const block = editor.isActive('heading', { level: 1 }) ? 'h1' : editor.isActive('heading', { level: 2 }) ? 'h2' : editor.isActive('heading', { level: 3 }) ? 'h3' : 'p';
  const inTable = editor.isActive('table');
  const addImage = async (f?: File) => {
    if (!f) return;
    try {
      const src = await uploadPicture(kind, new Uint8Array(await f.arrayBuffer()), f.type || 'image/png');
      c().setImage({ src, alt: f.name }).run();
    } catch (e) { toast.error('Picture not added', (e as Error).message); }
  };
  return (
    <div className="flex flex-wrap items-center gap-0.5 p-1.5 border-b border-navy-100 bg-white sticky top-0 z-10 rounded-t-2xl">
      <Btn title="Undo" onClick={() => c().undo().run()} disabled={!editor.can().undo()}><Undo2 size={15} /></Btn>
      <Btn title="Redo" onClick={() => c().redo().run()} disabled={!editor.can().redo()}><Redo2 size={15} /></Btn>
      <Sep />
      <select className="h-8 rounded-lg border border-navy-100 px-2 text-sm text-navy-700 bg-white" value={block} onMouseDown={(e) => e.stopPropagation()}
              onChange={(e) => { const v = e.target.value; if (v === 'p') c().setParagraph().run(); else c().setHeading({ level: Number(v[1]) as 1 | 2 | 3 }).run(); }}>
        <option value="p">Normal text</option><option value="h1">Section heading</option><option value="h2">Heading 2</option><option value="h3">Heading 3</option>
      </select>
      <Sep />
      <Btn title="Bold" on={editor.isActive('bold')} onClick={() => c().toggleBold().run()}><Bold size={15} /></Btn>
      <Btn title="Italic" on={editor.isActive('italic')} onClick={() => c().toggleItalic().run()}><Italic size={15} /></Btn>
      <Btn title="Underline" on={editor.isActive('underline')} onClick={() => c().toggleUnderline().run()}><Underline size={15} /></Btn>
      <Btn title="Strikethrough" on={editor.isActive('strike')} onClick={() => c().toggleStrike().run()}><Strikethrough size={15} /></Btn>
      <ColourMenu editor={editor} />
      <Sep />
      <Btn title="Align left" on={editor.isActive({ textAlign: 'left' })} onClick={() => c().setTextAlign('left').run()}><AlignLeft size={15} /></Btn>
      <Btn title="Centre" on={editor.isActive({ textAlign: 'center' })} onClick={() => c().setTextAlign('center').run()}><AlignCenter size={15} /></Btn>
      <Btn title="Align right" on={editor.isActive({ textAlign: 'right' })} onClick={() => c().setTextAlign('right').run()}><AlignRight size={15} /></Btn>
      <Btn title="Justify" on={editor.isActive({ textAlign: 'justify' })} onClick={() => c().setTextAlign('justify').run()}><AlignJustify size={15} /></Btn>
      <Sep />
      <Btn title="Bullet list" on={editor.isActive('bulletList')} onClick={() => c().toggleBulletList().run()}><List size={15} /></Btn>
      <Btn title="Numbered list" on={editor.isActive('orderedList')} onClick={() => c().toggleOrderedList().run()}><ListOrdered size={15} /></Btn>
      <Sep />
      <Btn title="Insert a table" onClick={() => c().insertTable({ rows: 3, cols: 3, withHeaderRow: false }).run()}><Table2 size={15} /></Btn>
      {inTable && <>
        <Btn title="Add a row below" onClick={() => c().addRowAfter().run()}><Rows3 size={15} /></Btn>
        <Btn title="Add a column to the right" onClick={() => c().addColumnAfter().run()}><Columns3 size={15} /></Btn>
        <Btn title="Merge / split cells" onClick={() => c().mergeOrSplit().run()}><span className="text-[11px] font-bold">⊞</span></Btn>
        <Btn title="Delete this row" onClick={() => c().deleteRow().run()}><span className="text-[11px] font-bold">−R</span></Btn>
        <Btn title="Delete this column" onClick={() => c().deleteColumn().run()}><span className="text-[11px] font-bold">−C</span></Btn>
        <Btn title="Delete the table" onClick={() => c().deleteTable().run()}><Trash2 size={15} /></Btn>
      </>}
      <Sep />
      <FieldMenu editor={editor} kind={kind} />
      {editor.isActive('field') && (
        <Btn title="Write the value on a dotted line" on={!!editor.getAttributes('field').line}
             onClick={() => { const a = editor.getAttributes('field'); c().updateAttributes('field', { line: !a.line, width: a.width || 30 }).run(); }}>
          <span className="text-[11px] font-semibold px-0.5">On dots</span>
        </Btn>
      )}
      <Sep />
      <Btn title="Insert a picture" onClick={() => img.current?.click()}><ImagePlus size={15} /></Btn>
      <input ref={img} type="file" accept="image/*" className="hidden" onChange={(e) => { addImage(e.target.files?.[0]); e.target.value = ''; }} />
      <Btn title="Line" onClick={() => c().setHorizontalRule().run()}><Minus size={15} /></Btn>
      <Btn title="Start a new page here (when printed)" onClick={() => c().insertContent({ type: 'pageBreak' }).run()}><Scissors size={15} /></Btn>
      <Btn title="Clear formatting" onClick={() => c().unsetAllMarks().clearNodes().run()}><Eraser size={15} /></Btn>
    </div>
  );
}

const COLOURS = ['#111111', '#c8102e', '#1d4ed8', '#047857', '#b45309', '#6b21a8', '#6b7280'];

/** Text colour (works on fields too: select the field, pick a colour) */
function ColourMenu({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false);
  const now = (editor.getAttributes('textStyle').color as string | undefined) ?? '';
  const set = (col?: string) => { const ch = editor.chain().focus(); (col ? ch.setColor(col) : ch.unsetColor()).run(); setOpen(false); };
  return (
    <div className="relative">
      <Btn title="Text colour" on={open} onClick={() => setOpen((o) => !o)}>
        <span className="flex flex-col items-center leading-none"><Baseline size={14} /><span className="block w-4 h-[3px] rounded mt-0.5" style={{ background: now || '#111' }} /></span>
      </Btn>
      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
          <div className="absolute left-0 top-9 z-30 rounded-xl border border-navy-100 bg-white shadow-xl p-2 w-44" onMouseDown={(e) => { if ((e.target as HTMLElement).tagName !== 'INPUT') e.preventDefault(); }}>
            <div className="grid grid-cols-7 gap-1">
              {COLOURS.map((col) => (
                <button key={col} type="button" title={col} onClick={() => set(col)}
                        className={`w-5 h-5 rounded-full border ${now === col ? 'ring-2 ring-offset-1 ring-navy-400' : 'border-black/10'}`} style={{ background: col }} />
              ))}
            </div>
            <div className="flex items-center gap-2 mt-2">
              <input type="color" className="w-7 h-7 rounded cursor-pointer" value={now || '#111111'} onChange={(e) => set(e.target.value)} title="Any colour" />
              <button type="button" className="text-xs text-navy-500 hover:text-navy-800" onClick={() => set()}>Normal colour</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** Insert field: pick what goes in the blank (select the dots first and they are replaced) */
function FieldMenu({ editor, kind }: { editor: Editor; kind: AgreementKind }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [ask, setAsk] = useState('');
  const all = fieldsFor(kind);
  const s = q.trim().toLowerCase();
  const list = s ? all.filter((f) => `${f.label} ${f.group}`.toLowerCase().includes(s)) : all;
  const groups = [...new Set(list.map((f) => f.group))];
  const used = new Set(fieldsIn(editor.getHTML(), kind).map((f) => f.key));
  const put = (key: string, label: string) => {
    // put on dots (….. or ___)? it keeps a dotted line of the same length, and the value is written on it
    const { from, to, $from } = editor.state.selection;
    const picked = editor.state.doc.textBetween(from, to, ' ');
    const dots = /^[\s.…_]{3,}$/.test(picked) ? picked.replace(/\s/g, '').replace(/…/g, '...').length : 0;
    // and it takes the look of the text around it (bold, italic, colour)
    const marks = $from.marks().map((m) => m.toJSON());
    editor.chain().focus().insertContent([{ type: 'field', attrs: { key, label, line: dots > 0, width: Math.min(dots, 80) }, marks }]).run();
    setOpen(false); setQ(''); setAsk('');
  };
  return (
    <div className="relative">
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen((o) => !o)}
              className={`h-8 px-2 rounded-lg flex items-center gap-1 text-xs font-semibold transition-colors ${open ? 'bg-navy-800 text-white' : 'text-blue-700 bg-blue-50 hover:bg-blue-100'}`}
              title="Put a field in the blank — it fills in from the system">
        <Braces size={14} /> Insert field
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
          <div className="absolute left-0 top-9 z-30 w-80 rounded-xl border border-navy-100 bg-white shadow-xl p-2 space-y-2" onMouseDown={(e) => { if ((e.target as HTMLElement).tagName !== 'INPUT') e.preventDefault(); }}>
            <p className="text-[11px] text-navy-500 px-1">Select the dots in the agreement first — the field takes their place and the value is written on the dotted line. Bold / italic / colour: select the field and use the toolbar.</p>
            <input className="input !py-1.5 text-sm" autoFocus placeholder="Search fields…" value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="max-h-72 overflow-y-auto">
              {groups.map((g) => (
                <div key={g} className="mb-1">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-navy-400 px-1 pt-1">{g}</p>
                  {list.filter((f) => f.group === g).map((f) => (
                    <button key={f.key} type="button" onClick={() => put(f.key, f.label)}
                            className="w-full text-left text-sm px-2 py-1 rounded-md hover:bg-blue-50 text-navy-700 flex items-center gap-2">
                      <span className="flex-1 truncate">{f.label}</span>{used.has(f.key) && <span className="text-[10px] text-navy-400">used</span>}
                    </button>
                  ))}
                </div>
              ))}
              {!list.length && <p className="text-sm text-navy-400 px-2 py-1">No field like that.</p>}
            </div>
            <div className="border-t border-navy-100 pt-2">
              <p className="text-[11px] text-navy-500 px-1 mb-1">Not kept in the system (e.g. chassis no.)? Make a field that is typed in when filling:</p>
              <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (ask.trim()) put(askKey(ask), ask.trim()); }}>
                <input className="input !py-1.5 text-sm flex-1" placeholder="e.g. Chassis number" value={ask} onChange={(e) => setAsk(e.target.value)} />
                <button type="submit" className="btn-secondary !py-1.5 text-xs" disabled={!ask.trim()}>Add</button>
              </form>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** One of the page pictures (cover, letterhead, footer): see it, change it, take it off */
function PagePicture({ label, hint, src, kind, onChange, disabled }: { label: string; hint: string; src?: string; kind: AgreementKind; onChange: (v?: string) => void; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const pick = async (f?: File) => {
    if (!f) return;
    setBusy(true);
    try { onChange(await uploadPicture(kind, new Uint8Array(await f.arrayBuffer()), f.type || 'image/png')); }
    catch (e) { toast.error('Picture not uploaded', (e as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <div className="space-y-1">
      <p className="text-xs font-semibold text-navy-700">{label} <span className="font-normal text-navy-400">— {hint}</span></p>
      <div className="rounded-lg border border-navy-100 bg-navy-50/50 min-h-[44px] flex items-center justify-center overflow-hidden">
        {src ? <img src={src} alt="" className={label === 'Cover page' ? 'max-h-40' : 'w-full'} /> : <span className="text-[11px] text-navy-400 py-3">None</span>}
      </div>
      {!disabled && (
        <div className="flex gap-2 text-[11px] font-semibold">
          <button type="button" className="text-brand-600 hover:underline" disabled={busy} onClick={() => ref.current?.click()}>{busy ? 'Uploading…' : src ? 'Change' : 'Add'}</button>
          {src && <button type="button" className="text-navy-400 hover:text-red-600" onClick={() => onChange(undefined)}>Remove</button>}
          <input ref={ref} type="file" accept="image/*" className="hidden" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
        </div>
      )}
    </div>
  );
}

const when = (d: string) => new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export default function AgreementDocuments() {
  const by = useAuthStore((s) => s.currentUser?.name ?? 'Admin');
  const [kind, setKind] = useState<AgreementKind>('owner');
  const [versions, setVersions] = useState<AgreementDoc[] | null>(null);
  const [viewing, setViewing] = useState<AgreementDoc | null>(null);   // an older version opened read-only
  const [pics, setPics] = useState<{ cover?: string; header?: string; footer?: string }>({});
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [filling, setFilling] = useState<AgreementDoc | null>(null);   // the agreement being filled in (as on screen when opened)
  const file = useRef<HTMLInputElement>(null);
  const loading = useRef(false);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ link: { openOnClick: false } }),
      TableKit.configure({ table: { resizable: true } }),
      Image.configure({ inline: false }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      PageBreak,
      Field,
      TextStyle,
      Color,
    ],
    editorProps: { attributes: { class: 'crc-doc' } },
    shouldRerenderOnTransaction: true,
    onUpdate: () => { if (!loading.current) setDirty(true); },
  });

  const current = versions?.[0];
  const shown = viewing ?? current;

  const show = useCallback((d: AgreementDoc | undefined, editable: boolean) => {
    if (!editor) return;
    loading.current = true;
    editor.commands.setContent(d?.html ?? '', { emitUpdate: false });
    editor.setEditable(editable);
    loading.current = false;
    setPics({ cover: d?.cover, header: d?.header, footer: d?.footer });
    setDirty(false);
  }, [editor]);

  const load = useCallback(async (k: AgreementKind) => {
    setVersions(null); setViewing(null); setError('');
    try {
      const l = await loadVersions(k);
      setVersions(l);
      show(l[0], true);
    } catch (e) { setError((e as Error).message); setVersions([]); }
  }, [show]);

  useEffect(() => { if (editor) load(kind); }, [kind, editor, load]);

  // leaving with unsaved changes
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);
  const okToLeave = async () => !dirty || askConfirm('You have changes that are not saved. Leave them?', { confirmLabel: 'Leave without saving', danger: true });

  const switchKind = async (k: AgreementKind) => { if (k !== kind && await okToLeave()) setKind(k); };

  const upload = async (f?: File) => {
    if (!f || !editor) return;
    if (current && !(await askConfirm(`Replace the ${kindInfo(kind).label.toLowerCase()} agreement with “${f.name}”? The version in use now stays in the history.`, { confirmLabel: 'Replace' }))) return;
    setBusy('Reading the Word file…');
    try {
      const r = await importDocx(f, kind, setBusy);
      setViewing(null);
      loading.current = true;
      editor.commands.setContent(r.html, { emitUpdate: false });
      editor.setEditable(true);
      loading.current = false;
      setPics({ cover: r.cover, header: r.header, footer: r.footer });
      setDirty(true);
      // save straight away as a version, so the upload isn't lost
      const d = await saveVersion({ kind, title: kindInfo(kind).title, html: editor.getHTML(), ...pics, cover: r.cover, header: r.header, footer: r.footer, note: `Uploaded from ${f.name}`, sourceName: f.name }, by);
      setVersions((l) => [d, ...(l ?? [])]);
      setDirty(false);
      toast.success('Word file uploaded', r.warnings.length ? `Saved as version ${d.version}. Check the layout — some Word formatting can't be copied.` : `Saved as version ${d.version}. You can edit it now.`);
    } catch (e) { toast.error('Not uploaded', (e as Error).message); }
    finally { setBusy(''); }
  };

  const save = async () => {
    if (!editor) return;
    const note = await askText('What changed? (kept in the history)', { placeholder: 'e.g. Commission changed to 20%, clause 7 reworded', optional: true, confirmLabel: 'Save' });
    if (note === null) return;
    setBusy('Saving…');
    try {
      const d = await saveVersion({ kind, title: current?.title ?? kindInfo(kind).title, html: editor.getHTML(), ...pics, note: note.trim() || undefined, sourceName: current?.sourceName }, by);
      setVersions((l) => [d, ...(l ?? [])]);
      setDirty(false);
      toast.success(`Saved — version ${d.version}`, 'This is now the agreement in use.');
    } catch (e) { toast.error('Not saved', (e as Error).message); }
    finally { setBusy(''); }
  };

  const openVersion = async (d: AgreementDoc) => {
    if (!(await okToLeave())) return;
    if (d.id === current?.id) { setViewing(null); show(d, true); return; }
    setViewing(d); show(d, false);
  };
  const putBack = async () => {
    if (!viewing) return;
    setBusy('Saving…');
    try {
      const d = await saveVersion({ ...viewing, note: `Put back version ${viewing.version}` }, by);
      setVersions((l) => [d, ...(l ?? [])]);
      setViewing(null); show(d, true);
      toast.success(`Version ${viewing.version} is in use again`, `Saved as version ${d.version}.`);
    } catch (e) { toast.error('Not saved', (e as Error).message); }
    finally { setBusy(''); }
  };

  /** what is on screen now, for printing / Word (unsaved changes included) */
  const onScreen = (): AgreementDoc | null => shown && editor ? { ...shown, html: editor.getHTML(), ...pics } : null;
  const print = () => { const d = onScreen(); if (d && !printAgreementDoc(d)) toast.error('Allow pop-ups to print'); };
  const word = () => { const d = onScreen(); if (d) downloadWord(d); };

  const info = kindInfo(kind);
  const readOnly = !!viewing;

  return (
    <div>
      <style>{EDITOR_CSS}</style>
      <Header title="Agreement documents" subtitle="The owner, driver and renter agreements — edit them like a Word document, print them, or download them for Word" />
      {!supabaseEnabled && <div className="card !p-4 mb-4 border border-amber-200 bg-amber-50 text-sm text-amber-800">Agreement documents need Supabase to be connected.</div>}
      {error && <div className="card !p-4 mb-4 border border-amber-200 bg-amber-50 text-sm text-amber-800">{error}</div>}

      <div className="flex flex-wrap gap-2 mb-4">
        {AGREEMENT_KINDS.map((k) => (
          <button key={k.kind} type="button" onClick={() => switchKind(k.kind)}
                  className={`px-4 py-2 rounded-xl text-sm font-semibold transition-colors ${kind === k.kind ? 'bg-navy-700 text-white' : 'bg-white text-navy-500 border border-navy-100 hover:bg-navy-50'}`}>{k.label}</button>
        ))}
        <input ref={file} type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" className="hidden"
               onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
      </div>

      {versions === null ? <div className="card text-sm text-navy-400">Loading…</div>
        : !current && !busy ? (
          <button type="button" onClick={() => file.current?.click()} disabled={!supabaseEnabled || !!error}
                  className="card w-full !py-14 flex flex-col items-center gap-3 border-2 border-dashed !border-navy-200 hover:!border-brand-400 hover:bg-brand-50/30 transition-colors disabled:opacity-50">
            <span className="w-14 h-14 rounded-2xl bg-brand-50 text-brand-500 flex items-center justify-center"><FileUp size={26} /></span>
            <span className="text-lg font-semibold text-navy-800">Upload the {info.label.toLowerCase()} agreement</span>
            <span className="text-sm text-navy-500">Choose the Word file (.docx) — the agreement for {info.who}.</span>
            <span className="text-xs text-navy-400 max-w-md">The text, headings, lists and tables become editable. The cover page, the letterhead and the footer are kept as pictures and printed on every page.</span>
          </button>
        ) : (
          <div className="grid xl:grid-cols-[1fr_300px] gap-4 items-start">
            <div className="min-w-0">
              {readOnly && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 mb-3 text-sm text-amber-900 flex flex-wrap items-center gap-2">
                  <History size={15} /> You are looking at version {viewing!.version} ({when(viewing!.createdAt)}) — it can't be edited.
                  <button type="button" className="btn-secondary !py-1 text-xs ml-auto" onClick={() => openVersion(current!)}>Back to the one in use</button>
                  <button type="button" className="btn-primary !py-1 text-xs" disabled={!!busy} onClick={putBack}>Use this version again</button>
                </div>
              )}
              {/* the page, as it prints */}
              <div className="rounded-2xl bg-navy-100/60 p-3 sm:p-6 overflow-x-auto">
                <div className="mx-auto bg-white shadow-lg rounded-2xl w-full max-w-[850px]">
                  {editor && !readOnly && <Toolbar editor={editor} kind={kind} />}
                  {pics.header && <img src={pics.header} alt="Letterhead" className="w-full px-4 pt-4 opacity-90 select-none" draggable={false} />}
                  <div className="px-8 sm:px-14 py-6">
                    {busy && !current ? <p className="text-sm text-navy-400">{busy}</p> : <EditorContent editor={editor} />}
                  </div>
                  {pics.footer && <img src={pics.footer} alt="Footer" className="w-full px-4 pb-4 opacity-90 select-none" draggable={false} />}
                </div>
              </div>
            </div>

            <aside className="space-y-4 xl:sticky xl:top-4">
              <div className="card !p-4 space-y-2">
                <p className="font-semibold text-navy-800 text-sm">{shown?.title ?? info.title}</p>
                <p className="text-xs text-navy-500">{shown ? <>Version {shown.version} · {when(shown.createdAt)}{shown.createdBy ? ` · ${shown.createdBy}` : ''}</> : busy}</p>
                {dirty && <p className="text-xs font-semibold text-amber-700">Changes not saved yet</p>}
                {!readOnly && (
                  <button type="button" className="btn-primary w-full flex items-center justify-center gap-1.5" disabled={!dirty || !!busy} onClick={save}>
                    <Save size={15} /> {busy || (dirty ? 'Save as a new version' : 'Saved')}
                  </button>
                )}
                <button type="button" className="w-full rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold py-2 flex items-center justify-center gap-1.5" onClick={() => setFilling(onScreen())}>
                  <FileSignature size={15} /> Fill in for {kind === 'owner' ? 'a vehicle' : kind === 'driver' ? 'a driver' : 'a booking'}
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" className="btn-secondary text-sm flex items-center justify-center gap-1.5" onClick={print} title="The blank agreement — fields print as lines to write on"><Printer size={14} /> Print / PDF</button>
                  <button type="button" className="btn-secondary text-sm flex items-center justify-center gap-1.5" onClick={word}><Download size={14} /> Word</button>
                </div>
                {!readOnly && (
                  <button type="button" className="text-xs font-semibold text-navy-500 hover:text-navy-800 flex items-center gap-1.5" disabled={!!busy} onClick={() => file.current?.click()}>
                    <Upload size={13} /> Replace with another Word file
                  </button>
                )}
              </div>

              <div className="card !p-4 space-y-3">
                <p className="font-semibold text-navy-800 text-sm">Page pictures</p>
                <PagePicture label="Cover page" hint="the first page" src={pics.cover} kind={kind} disabled={readOnly} onChange={(v) => { setPics((p) => ({ ...p, cover: v })); setDirty(true); }} />
                <PagePicture label="Letterhead" hint="top of every page" src={pics.header} kind={kind} disabled={readOnly} onChange={(v) => { setPics((p) => ({ ...p, header: v })); setDirty(true); }} />
                <PagePicture label="Footer" hint="bottom of every page" src={pics.footer} kind={kind} disabled={readOnly} onChange={(v) => { setPics((p) => ({ ...p, footer: v })); setDirty(true); }} />
              </div>

              <div className="card !p-4">
                <p className="font-semibold text-navy-800 text-sm mb-2 flex items-center gap-1.5"><History size={14} /> Versions</p>
                <ul className="space-y-1 max-h-72 overflow-y-auto">
                  {(versions ?? []).map((d, i) => (
                    <li key={d.id}>
                      <button type="button" onClick={() => openVersion(d)}
                              className={`w-full text-left rounded-lg px-2 py-1.5 text-xs transition-colors ${shown?.id === d.id ? 'bg-navy-800 text-white' : 'hover:bg-navy-50 text-navy-600'}`}>
                        <b>v{d.version}</b>{i === 0 && ' · in use'} · {when(d.createdAt)}{d.createdBy ? ` · ${d.createdBy}` : ''}
                        {d.note && <span className={`block ${shown?.id === d.id ? 'text-white/70' : 'text-navy-400'}`}>{d.note}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </aside>
          </div>
        )}
      <FillAgreement open={!!filling} onClose={() => setFilling(null)} doc={filling} kind={kind} />
    </div>
  );
}
