import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, ArrowRight, CheckCircle, Copy, Flag, LayoutList, MessageCircle, Phone, PhoneOff, Save, Send, StepForward } from 'lucide-react';
import Modal from '../ui/Modal';
import { toast } from '../../store/useToast';
import { showCopy } from '../../lib/dialog';
import { SITE_URL } from '../../lib/eagreement';
import { localPhone, updateApplication, type DetailsPatch } from '../../lib/partnerApplications';
import {
  CALL_METHODS, CALL_RESULTS, SECTIONS, VERDICTS, answered, emptyVerification, fill, flagged, unanswered,
  type Answer, type Question, type Verification, type Verdict,
} from '../../lib/partnerVerification';
import { docsInfoRequest, docsRequestText, missingDocs, whatsappLink } from '../../lib/partnerFirstCall';
import type { PartnerApplication } from '../../types';

/* Step 2 — the consultation with the owner (after the first call's OK):
   Start (or log a call nobody answered) → check the owner's details → the vehicle's details →
   the questions, one per screen, saved as you go → verdict and summary → Finish →
   a WhatsApp message to the owner asking for the NIC, documents and photos still missing. */

const chip = (on: boolean, tone: 'dark' | 'red' | 'green' = 'dark') =>
  `rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${on
    ? tone === 'red' ? 'bg-red-600 border-red-600 text-white' : tone === 'green' ? 'bg-emerald-600 border-emerald-600 text-white' : 'bg-navy-800 border-navy-800 text-white'
    : 'bg-white border-navy-200 text-navy-700 hover:border-navy-400'}`;

/* ── The details screens ───────────────────────────────────────────────── */
type DetailKey = keyof DetailsPatch;
interface Field { key: DetailKey; label: string; required?: boolean; kind?: 'number' | 'date'; options?: string[]; wide?: boolean }
const OWNER_FIELDS: Field[] = [
  { key: 'name', label: 'Full name (as on the NIC)', required: true, wide: true },
  { key: 'nic', label: 'NIC number', required: true },
  { key: 'email', label: 'Email' },
  { key: 'address', label: 'Address', required: true, wide: true },
  { key: 'city', label: 'City / town' },
];
const VEHICLE_FIELDS: Field[] = [
  { key: 'vehicle_number', label: 'Vehicle number', required: true },
  { key: 'brand', label: 'Make', required: true },
  { key: 'model', label: 'Model', required: true },
  { key: 'year', label: 'Year', kind: 'number' },
  { key: 'category', label: 'Type (car, van, SUV…)' },
  { key: 'color', label: 'Colour' },
  { key: 'seats', label: 'Seats', kind: 'number' },
  { key: 'transmission', label: 'Transmission', options: ['Automatic', 'Manual'] },
  { key: 'fuel_type', label: 'Fuel', options: ['Petrol', 'Diesel', 'Hybrid', 'Electric'] },
  { key: 'mileage', label: 'Mileage (km)', kind: 'number' },
  { key: 'available_from', label: 'Available from', kind: 'date' },
];
const fromApp = (a: PartnerApplication): Record<DetailKey, string> => ({
  name: a.name, nic: a.nic, email: a.email ?? '', address: a.address, city: a.city ?? '',
  vehicle_number: a.vehicleNumber, brand: a.brand, model: a.model, year: a.year ? String(a.year) : '', category: a.category ?? '',
  color: a.color ?? '', seats: a.seats ? String(a.seats) : '', transmission: a.transmission ?? '', fuel_type: a.fuelType ?? '',
  mileage: a.mileage ? String(a.mileage) : '', available_from: a.availableFrom ?? '',
});

/** Only what was changed, in the table's form */
function changed(fields: Field[], now: Record<DetailKey, string>, was: Record<DetailKey, string>): DetailsPatch {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = now[f.key].trim();
    if (v === was[f.key].trim()) continue;
    out[f.key] = f.kind === 'number' ? (v ? Number(v) : null)
      : f.key === 'vehicle_number' ? v.toUpperCase()
      : f.required ? v : v || null;
  }
  return out as DetailsPatch;
}

type Step = { kind: 'owner' } | { kind: 'vehicle' } | { kind: 'q'; q: Question; section: number };
const STEPS: Step[] = [
  { kind: 'owner' }, { kind: 'vehicle' },
  ...SECTIONS.flatMap((s, section) => s.questions.map((q) => ({ kind: 'q' as const, q, section }))),
];
const GROUPS = [
  { title: 'Details', first: 0 },
  ...SECTIONS.map((s, i) => ({ title: s.title, first: STEPS.findIndex((x) => x.kind === 'q' && x.section === i) })),
];
const ALL_REQUIRED = SECTIONS.flatMap((s) => s.questions).filter((q) => q.required);
const groupOf = (at: number) => { let g = 0; GROUPS.forEach((x, i) => { if (at >= x.first) g = i; }); return g; };

function QuestionRow({ q, app, value, onChange, onPick, compact }: { q: Question; app: PartnerApplication; value?: Answer; onChange: (v: Answer) => void; onPick: (v: Answer) => void; compact?: boolean }) {
  const v = value ?? { value: '' };
  const set = (val: string) => onChange({ ...v, value: val });
  const warn = !!(q.flag && v.value && q.flag(v.value));
  const opts = q.kind === 'yesno' ? ['Yes', 'No'] : q.options ?? [];
  return (
    <div className={`rounded-2xl border ${compact ? 'p-4 space-y-2' : 'p-5 space-y-3'} ${warn ? 'border-red-200 bg-red-50/50' : 'border-navy-100'}`}>
      <p className={`${compact ? 'text-sm' : 'text-lg'} font-semibold text-navy-800 leading-snug`}>{fill(q.q, app)}{q.required && <span className="text-brand-500"> *</span>}</p>
      {q.hint && <p className="text-sm text-navy-400 -mt-1">{fill(q.hint, app)}</p>}
      {(q.kind === 'yesno' || q.kind === 'choice') && (
        <div className="flex flex-wrap gap-2">
          {opts.map((o) => (
            <button key={o} type="button" onClick={() => onPick({ ...v, value: o })}
                    className={`${chip(v.value === o, v.value === o && q.flag?.(o) ? 'red' : v.value === o && q.kind === 'yesno' ? 'green' : 'dark')} ${compact ? '' : '!px-4 !py-2'}`}>{o}</button>
          ))}
        </div>
      )}
      {q.kind === 'text' && <textarea autoFocus={!compact} className="input min-h-[70px]" value={v.value} onChange={(e) => set(e.target.value)} />}
      {q.kind === 'date' && <input autoFocus={!compact} type="date" className="input max-w-[220px]" value={v.value} onChange={(e) => set(e.target.value)} />}
      {q.kind === 'number' && <input autoFocus={!compact} className="input max-w-[220px]" inputMode="numeric" placeholder="Rs" value={v.value} onChange={(e) => set(e.target.value.replace(/\D/g, ''))} />}
      {q.detailsWhen?.includes(v.value) && (
        <input autoFocus={!compact} className="input" placeholder={q.detailsLabel ?? 'Details'} value={v.details ?? ''} onChange={(e) => onChange({ ...v, details: e.target.value })} />
      )}
      {warn && <p className="text-xs font-semibold text-red-600 flex items-center gap-1"><Flag size={12} /> Warning sign — it will be listed in the summary</p>}
    </div>
  );
}

function DetailsForm({ fields, values, onChange }: { fields: Field[]; values: Record<DetailKey, string>; onChange: (k: DetailKey, v: string) => void }) {
  return (
    <div className="grid sm:grid-cols-2 gap-3">
      {fields.map((f) => (
        <label key={f.key} className={`text-xs text-navy-500 ${f.wide ? 'sm:col-span-2' : ''}`}>{f.label}{f.required && <span className="text-brand-500"> *</span>}
          {f.options
            ? <select className="input mt-1" value={values[f.key]} onChange={(e) => onChange(f.key, e.target.value)}>
                <option value="">—</option>{f.options.map((o) => <option key={o}>{o}</option>)}
                {values[f.key] && !f.options.includes(values[f.key]) && <option>{values[f.key]}</option>}
              </select>
            : <input className="input mt-1" type={f.kind === 'date' ? 'date' : 'text'} inputMode={f.kind === 'number' ? 'numeric' : undefined} value={values[f.key]}
                     onChange={(e) => onChange(f.key, f.kind === 'number' ? e.target.value.replace(/\D/g, '') : e.target.value)} />}
        </label>
      ))}
    </div>
  );
}

/**
 * page = shown on its own page (/partners/:id/consultation) instead of a window. Two views of the same answers:
 * one by one (a question per screen) or all on one page (every question at once, for a quick call or a review).
 */
export default function OwnerCall({ app, by, onChange, onClose, page }: {
  app: PartnerApplication; by: string; onChange: (a: PartnerApplication) => void; onClose: () => void; page?: boolean;
}) {
  const [all, setAll] = useState(!!page);
  const saved = app.verification ?? emptyVerification();
  const [v, setV] = useState<Verification>(saved);
  // -1 = start screen; 0..n-1 = steps; n = summary; n + 1 = ask for the documents
  const n = STEPS.length;
  // finished but a required answer is missing again (e.g. a new price to confirm): straight to that question
  const firstMissing = saved.finishedAt ? STEPS.findIndex((x) => x.kind === 'q' && x.q.required && !answered(saved, x.q)) : -1;
  const [at, setAt] = useState(firstMissing >= 0 ? firstMissing : saved.finishedAt ? (saved.docsRequest ? n : n + 1) : saved.startedAt ? Math.min(saved.step ?? 0, n) : -1);
  const [method, setMethod] = useState<string>(saved.method ?? 'Normal call');
  const [result, setResult] = useState<string>('Connected');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [verdict, setVerdict] = useState<Verdict | ''>(saved.verdict ?? '');
  const [summary, setSummary] = useState(saved.summary ?? '');
  const [details, setDetails] = useState(() => fromApp(app));
  const [current, setCurrent] = useState(app);       // the application as last saved (details change on the way)
  const [message, setMessage] = useState(() => docsRequestText(app, SITE_URL));
  const [setWaiting, setSetWaiting] = useState(true);

  const save = async (next: Verification, history?: string, extra: DetailsPatch = {}) => {
    setBusy(true);
    try {
      const a = await updateApplication(current, { verification: next, ...extra, ...(current.status === 'Pending' ? { status: 'Under review' as const } : {}) }, by, history);
      onChange(a); setCurrent(a); setV(next);
      return a;
    } catch (e) { toast.error('Not saved', (e as Error).message); return null; }
    finally { setBusy(false); }
  };

  const logAttempt = async () => {
    const attempt = { at: new Date().toISOString(), by, method, result, note: note.trim() || undefined };
    if (result !== 'Connected') {
      if (await save({ ...v, attempts: [...v.attempts, attempt] }, `Consultation call (${method}): ${result.toLowerCase()}${attempt.note ? ` — ${attempt.note}` : ''}`)) {
        setNote(''); toast.info('Call logged', 'Try again later — it is kept in the history.');
      }
      return;
    }
    const next = { ...v, attempts: [...v.attempts, attempt], startedAt: v.startedAt ?? attempt.at, startedBy: v.startedBy ?? by, method, step: v.step ?? 0 };
    if (await save(next, v.startedAt ? undefined : `Consultation started (${method})`)) setAt(next.step ?? 0);
  };

  /** Move to another step; going forward checks the step you are on first */
  const go = async (to: number, vv: Verification = v) => {
    setErr('');
    const step = at >= 0 && at < n ? STEPS[at] : undefined;
    let extra: DetailsPatch = {};
    if (step && step.kind !== 'q') {
      const fields = step.kind === 'owner' ? OWNER_FIELDS : VEHICLE_FIELDS;
      const empty = fields.filter((f) => f.required && !details[f.key].trim());
      if (to > at && empty.length) { setErr(`Fill in: ${empty.map((f) => f.label).join(', ')}`); return; }
      extra = changed(fields, details, fromApp(current));
    }
    if (to > at && step?.kind === 'q' && step.q.required && !answered(vv, step.q)) { setErr('Answer this question to go on (it is required).'); return; }
    const keys = Object.keys(extra);
    const history = keys.length ? `${step?.kind === 'owner' ? 'Owner' : 'Vehicle'} details corrected on the consultation (${keys.join(', ').replace(/_/g, ' ')})` : undefined;
    if (await save({ ...vv, step: Math.min(to, n) }, history, extra)) setAt(to);
  };

  const setAnswer = (id: string, a: Answer) => setV((x) => ({ ...x, answers: { ...x.answers, [id]: a } }));
  // picking Yes / No or an option moves on by itself, unless it asks for details
  const pick = (q: Question, a: Answer) => {
    const nv = { ...v, answers: { ...v.answers, [q.id]: a } };
    setV(nv);
    if (!q.detailsWhen?.includes(a.value)) setTimeout(() => go(at + 1, nv), 220);
  };

  const DETAIL_FIELDS = [...OWNER_FIELDS, ...VEHICLE_FIELDS];
  const detailsHistory = (extra: DetailsPatch) => {
    const keys = Object.keys(extra);
    return keys.length ? `Details corrected on the consultation (${keys.join(', ').replace(/_/g, ' ')})` : '';
  };
  // all on one page: save what is filled in so far, nothing checked yet
  const saveAll = async () => {
    setErr('');
    const extra = changed(DETAIL_FIELDS, details, fromApp(current));
    if (await save({ ...v, verdict: v.verdict, summary: v.summary }, detailsHistory(extra) || undefined, extra)) toast.success('Saved', 'Carry on any time — the answers are kept.');
  };

  const finish = async () => {
    const empty = DETAIL_FIELDS.filter((f) => f.required && !details[f.key].trim());
    if (empty.length) { setErr(`Fill in: ${empty.map((f) => f.label).join(', ')}`); return; }
    const extra = changed(DETAIL_FIELDS, details, fromApp(current));
    const left = unanswered(v);
    if (left.length) { setErr(`${left.length} required question(s) still unanswered — go back to them.`); return; }
    if (!verdict) { setErr('Choose the verdict.'); return; }
    const flags = flagged(v);
    const next: Verification = { ...v, verdict, summary: summary.trim() || undefined, finishedAt: v.finishedAt ?? new Date().toISOString(), finishedBy: v.finishedBy ?? by };
    const a = await save(next, `Consultation ${v.finishedAt ? 'updated' : 'finished'}: ${verdict}${flags.length ? ` — ${flags.length} warning sign(s)` : ''}${summary.trim() ? `. ${summary.trim()}` : ''}${detailsHistory(extra) ? `. ${detailsHistory(extra)}` : ''}`, extra);
    if (!a) return;
    toast.success('Consultation saved', verdict);
    if (verdict.startsWith('Not') || v.docsRequest) { onClose(); return; }
    setMessage(docsRequestText(a, SITE_URL));
    setAt(n + 1);
  };

  // ── Ask for the documents on WhatsApp ──
  const items = missingDocs(current);
  const sendWhatsApp = async () => {
    if (message.trim().length < 10) { setErr('Write the message.'); return; }
    window.open(whatsappLink(current.phone, message.trim()), '_blank', 'noopener');
    const next: Verification = { ...v, docsRequest: { at: new Date().toISOString(), by, items } };
    setBusy(true);
    try {
      const a = await updateApplication(current, {
        verification: next,
        ...(setWaiting && items.length ? { status: 'Needs info' as const, info_request: docsInfoRequest(current) } : {}),
      }, by, items.length ? `Asked the owner on WhatsApp for: ${items.join('; ')}` : 'Told the owner on WhatsApp that all documents are in');
      onChange(a); setCurrent(a); setV(next);
      toast.success('WhatsApp opened', 'Press Send in WhatsApp. Upload what the owner sends back on the application.');
      onClose();
    } catch (e) { toast.error('Not saved', (e as Error).message); }
    finally { setBusy(false); }
  };
  const copyMessage = async () => {
    try { await navigator.clipboard.writeText(message); toast.success('Message copied'); } catch { showCopy('Copy:', message); }
  };

  const flags = flagged(v);
  const pct = at < 0 ? 0 : Math.round((Math.min(at, n) / n) * 100);
  const step = at >= 0 && at < n ? STEPS[at] : undefined;
  const g = at >= 0 && at < n ? groupOf(at) : -1;

  const required = ALL_REQUIRED.length;
  const done = required - unanswered(v).length;
  const setDetail = (k: DetailKey, val: string) => setDetails((d) => ({ ...d, [k]: val }));

  const body = (
      <div className={`space-y-4 ${page && !all ? 'max-w-3xl mx-auto' : ''}`}>
        {/* who to call, always visible */}
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-navy-50/70 px-3 py-2 text-sm">
          <span className="text-navy-700"><b>{current.name}</b> · {current.brand} {current.model} ({current.vehicleNumber})</span>
          <a href={`tel:+${current.phone}`} className="btn-secondary !py-1 !px-2.5 text-xs flex items-center gap-1 ml-auto"><Phone size={13} /> Call {localPhone(current.phone)}</a>
          <a href={`https://wa.me/${current.phone}`} target="_blank" rel="noreferrer" className="btn-secondary !py-1 !px-2.5 text-xs flex items-center gap-1"><MessageCircle size={13} /> WhatsApp</a>
        </div>
        {/* the two views */}
        {at >= 0 && at <= n && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl bg-navy-50 p-1 text-xs font-semibold">
              <button type="button" onClick={() => setAll(false)} className={`rounded-lg px-3 py-1.5 flex items-center gap-1.5 ${!all ? 'bg-white text-navy-800 shadow-sm' : 'text-navy-500'}`}><StepForward size={13} /> One by one</button>
              {page
                ? <button type="button" onClick={() => setAll(true)} className={`rounded-lg px-3 py-1.5 flex items-center gap-1.5 ${all ? 'bg-white text-navy-800 shadow-sm' : 'text-navy-500'}`}><LayoutList size={13} /> All on one page</button>
                : <Link to={`/partners/${current.id}/consultation`} onClick={onClose} className="rounded-lg px-3 py-1.5 flex items-center gap-1.5 text-navy-500 hover:text-navy-800"><LayoutList size={13} /> All on one page</Link>}
            </div>
            {all && <span className="text-xs text-navy-400 ml-auto">{done} of {required} required answered</span>}
          </div>
        )}
        {current.firstCall?.response && at < n && (
          <p className="text-xs text-navy-500 -mt-2">First call ({current.firstCall.decidedBy}): “{current.firstCall.response}”</p>
        )}

        {!all && at >= 0 && at <= n && (
          <div>
            <div className="flex justify-between text-[11px] font-semibold text-navy-400 mb-1">
              <span>{at < n ? `Question ${at + 1} of ${n} — ${GROUPS[g].title}` : 'Summary'}</span><span>{pct}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-navy-100 overflow-hidden"><div className="h-full bg-brand-500 transition-all duration-500" style={{ width: `${pct}%` }} /></div>
            <div className="flex flex-wrap gap-1 mt-2">
              {GROUPS.map((s, i) => {
                const done = i === 0 ? (v.step ?? 0) > 1 : !unanswered(v, SECTIONS[i - 1]).length;
                return (
                  <button key={s.title} type="button" disabled={busy} onClick={() => go(s.first)}
                          className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${i === g ? 'bg-navy-800 text-white' : done ? 'bg-emerald-50 text-emerald-700' : 'bg-white text-navy-500 ring-1 ring-inset ring-navy-200'}`}>
                    {done && i !== g ? '✓ ' : ''}{s.title}</button>
                );
              })}
              <button type="button" disabled={busy} onClick={() => go(n)}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${at === n ? 'bg-navy-800 text-white' : 'bg-white text-navy-500 ring-1 ring-inset ring-navy-200'}`}>Summary</button>
            </div>
          </div>
        )}

        {at === -1 && (
          <div className="space-y-3">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              {current.firstCall?.decision === 'Interested'
                ? <>The owner said yes on the first call. Now take their details and go through every question, one at a time — note anything that doesn't feel right.</>
                : <>Before a stranger's car joins the fleet we talk to the owner. We become responsible for the car and for our customers' safety —
                  go through every question, and note anything that doesn't feel right.</>}
            </div>
            {v.attempts.length > 0 && (
              <ul className="text-xs text-navy-500 space-y-0.5">
                {v.attempts.map((t, i) => <li key={i}><PhoneOff size={11} className="inline mr-1" />{new Date(t.at).toLocaleString('en-GB')} · {t.method} · {t.result}{t.note ? ` — ${t.note}` : ''} · {t.by}</li>)}
              </ul>
            )}
            <div>
              <p className="label">How</p>
              <div className="flex flex-wrap gap-1.5">{CALL_METHODS.map((m) => <button key={m} type="button" className={chip(method === m)} onClick={() => setMethod(m)}>{m}</button>)}</div>
            </div>
            <div>
              <p className="label">Did the owner answer?</p>
              <div className="flex flex-wrap gap-1.5">{CALL_RESULTS.map((r) => <button key={r} type="button" className={chip(result === r, r === 'Connected' ? 'green' : 'dark')} onClick={() => setResult(r)}>{r}</button>)}</div>
            </div>
            {result !== 'Connected' && <input className="input" placeholder="Note (optional), e.g. asked to call after 6pm" value={note} onChange={(e) => setNote(e.target.value)} />}
            <button type="button" className="btn-primary flex items-center gap-1.5" disabled={busy} onClick={logAttempt}>
              {result === 'Connected' ? <><Phone size={15} /> Start the consultation</> : <><PhoneOff size={15} /> Log this call</>}
            </button>
          </div>
        )}

        {!all && step?.kind === 'owner' && (
          <div className="space-y-3">
            <p className="text-sm text-navy-500">Read out what the owner gave on the website and correct anything that is wrong or missing.</p>
            <DetailsForm fields={OWNER_FIELDS} values={details} onChange={(k, val) => setDetails((d) => ({ ...d, [k]: val }))} />
          </div>
        )}
        {!all && step?.kind === 'vehicle' && (
          <div className="space-y-3">
            <p className="text-sm text-navy-500">Now the vehicle — check every detail with the owner.</p>
            <DetailsForm fields={VEHICLE_FIELDS} values={details} onChange={(k, val) => setDetails((d) => ({ ...d, [k]: val }))} />
          </div>
        )}
        {!all && step?.kind === 'q' && (
          <div className="space-y-2.5">
            {(at === 0 || STEPS[at - 1].kind !== 'q' || (STEPS[at - 1] as { section: number }).section !== step.section) && (
              <p className="text-sm text-navy-500">{SECTIONS[step.section].intro}</p>
            )}
            <QuestionRow key={step.q.id} q={step.q} app={current} value={v.answers[step.q.id]}
                         onChange={(a) => setAnswer(step.q.id, a)} onPick={(a) => pick(step.q, a)} />
          </div>
        )}

        {all && at >= 0 && at <= n && (
          <div className="space-y-6">
            <div className="flex flex-wrap gap-1 sticky top-0 z-10 bg-white/95 backdrop-blur py-2 -my-2">
              {['Details', ...SECTIONS.map((x) => x.title)].map((t, i) => {
                const ok = i === 0 || !unanswered(v, SECTIONS[i - 1]).length;
                return <a key={t} href={`#oc-${i}`} onClick={(e) => { e.preventDefault(); document.getElementById(`oc-${i}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}
                          className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${ok && i > 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-white text-navy-500 ring-1 ring-inset ring-navy-200'}`}>{ok && i > 0 ? '✓ ' : ''}{t}</a>;
              })}
            </div>
            <section id="oc-0" className={`grid gap-x-8 gap-y-6 scroll-mt-14 ${page ? 'lg:grid-cols-2' : ''}`}>
              <div className="space-y-3"><h3 className="section-title">Owner</h3><DetailsForm fields={OWNER_FIELDS} values={details} onChange={setDetail} /></div>
              <div className="space-y-3"><h3 className="section-title">Vehicle</h3><DetailsForm fields={VEHICLE_FIELDS} values={details} onChange={setDetail} /></div>
            </section>
            {/* on the page, the sections flow into two columns on a wide screen */}
            <div className={page ? 'xl:columns-2 gap-8' : ''}>
            {SECTIONS.map((sec, i) => (
              <section key={sec.id} id={`oc-${i + 1}`} className="space-y-2.5 scroll-mt-14 break-inside-avoid mb-6">
                <h3 className="section-title">{i + 1}. {sec.title}</h3>
                <p className="text-sm text-navy-500 -mt-1">{sec.intro}</p>
                {sec.questions.map((q) => (
                  <QuestionRow key={q.id} compact q={q} app={current} value={v.answers[q.id]}
                               onChange={(a) => setAnswer(q.id, a)} onPick={(a) => setAnswer(q.id, a)} />
                ))}
              </section>
            ))}
            </div>
            <h3 className="section-title">Summary</h3>
          </div>
        )}

        {(at === n || (all && at >= 0)) && at <= n && (
          <div className="space-y-3">
            {flags.length > 0 ? (
              <div className="rounded-xl border border-red-200 bg-red-50 p-3">
                <p className="text-sm font-bold text-red-700 flex items-center gap-1.5 mb-1"><AlertTriangle size={15} /> Warning signs ({flags.length})</p>
                <ul className="text-sm text-red-800 space-y-0.5 list-disc pl-5">
                  {flags.map((q) => <li key={q.id}>{fill(q.q, current)} — <b>{v.answers[q.id].value}</b>{v.answers[q.id].details ? ` (${v.answers[q.id].details})` : ''}</li>)}
                </ul>
              </div>
            ) : unanswered(v).length === 0 && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800 flex items-center gap-1.5"><CheckCircle size={15} /> No warning signs in the answers.</div>
            )}
            {unanswered(v).length > 0 && <p className="text-sm text-amber-700">{unanswered(v).length} required question(s) not answered yet.</p>}
            <div>
              <p className="label">Verdict</p>
              <div className="flex flex-wrap gap-1.5">
                {VERDICTS.map((x) => <button key={x} type="button" className={chip(verdict === x, x.startsWith('Not') ? 'red' : x === VERDICTS[0] ? 'green' : 'dark')} onClick={() => setVerdict(x)}>{x}</button>)}
              </div>
            </div>
            <textarea className="input min-h-[80px]" value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Your overall impression — anything the person approving should know" />
            {v.finishedAt && !v.docsRequest && !v.verdict?.startsWith('Not') && (
              <button type="button" className="btn-secondary text-sm flex items-center gap-1.5" onClick={() => { setMessage(docsRequestText(current, SITE_URL)); setAt(n + 1); }}>
                <MessageCircle size={14} /> Ask for the documents on WhatsApp</button>
            )}
          </div>
        )}

        {at === n + 1 && (
          <div className="space-y-3">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900 flex gap-2">
              <CheckCircle size={16} className="flex-shrink-0 mt-0.5" />
              <span>Consultation saved. Last step: ask the owner for {items.length ? <>what is still missing (<b>{items.length}</b>)</> : 'nothing — everything is in'} on WhatsApp, to <b>{localPhone(current.phone)}</b>.</span>
            </div>
            {items.length > 0 && (
              <ul className="text-sm text-navy-700 grid sm:grid-cols-2 gap-1">
                {items.map((t) => <li key={t} className="flex gap-1.5"><span className="text-red-500">•</span>{t}</li>)}
              </ul>
            )}
            <label className="block text-xs text-navy-500">The message (you can change it)
              <textarea className="input mt-1 min-h-[220px] font-mono text-[13px] leading-relaxed" value={message} onChange={(e) => setMessage(e.target.value)} />
            </label>
            {items.length > 0 && (
              <label className="flex items-start gap-2 text-sm text-navy-700">
                <input type="checkbox" className="mt-1" checked={setWaiting} onChange={(e) => setSetWaiting(e.target.checked)} />
                <span>Move it to <b>Waiting for owner</b> — the owner can then also upload the files on the website, and it comes back here when they do.</span>
              </label>
            )}
            <div className="flex flex-wrap gap-2 justify-end">
              <button type="button" className="btn-secondary text-sm" onClick={onClose}>Later</button>
              <button type="button" className="btn-secondary text-sm flex items-center gap-1.5" onClick={copyMessage}><Copy size={14} /> Copy</button>
              <button type="button" className="btn-primary text-sm flex items-center gap-1.5 !bg-emerald-600 hover:!bg-emerald-700" disabled={busy} onClick={sendWhatsApp}>
                <Send size={14} /> Open in WhatsApp</button>
            </div>
            <p className="text-[11px] text-navy-400 text-right">WhatsApp opens with the message filled in — press Send there.</p>
          </div>
        )}

        {err && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2">{err}</p>}

        {all && at >= 0 && at <= n && (
          <div className="flex flex-wrap gap-2 pt-1">
            <button type="button" className="btn-secondary flex items-center gap-1.5" disabled={busy} onClick={saveAll}><Save size={14} /> {busy ? 'Saving…' : 'Save'}</button>
            <button type="button" className="btn-primary flex items-center gap-1 ml-auto" disabled={busy} onClick={finish}><CheckCircle size={14} /> {v.finishedAt ? 'Save changes' : 'Finish the consultation'}</button>
          </div>
        )}
        {!all && at >= 0 && at <= n && (
          <div className="flex gap-2 pt-1">
            {at > 0 && <button type="button" className="btn-secondary flex items-center gap-1" disabled={busy} onClick={() => go(at - 1)}><ArrowLeft size={14} /> Back</button>}
            {at < n
              ? <button type="button" className="btn-primary flex items-center gap-1 ml-auto" disabled={busy} onClick={() => go(at + 1)}>{busy ? 'Saving…' : <>{at + 1 < n ? 'Next' : 'Summary'} <ArrowRight size={14} /></>}</button>
              : <button type="button" className="btn-primary flex items-center gap-1 ml-auto" disabled={busy} onClick={finish}><CheckCircle size={14} /> {v.finishedAt ? 'Save changes' : 'Finish the consultation'}</button>}
          </div>
        )}
        {!all && at >= 0 && at < n && <p className="text-[11px] text-navy-400 text-right -mt-2">Saved at every step — if the call drops, open it again to carry on.</p>}
      </div>
  );

  if (page) return body;
  return (
    <Modal open onClose={onClose} title={`Consultation — ${current.name}`} width="max-w-3xl" maxHeight="max-h-[94vh]">
      {body}
    </Modal>
  );
}
