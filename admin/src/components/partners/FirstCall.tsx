import { useState } from 'react';
import { CheckCircle, Copy, MessageCircle, Phone, PhoneCall, PhoneOff, XCircle } from 'lucide-react';
import Modal from '../ui/Modal';
import { toast } from '../../store/useToast';
import { useAuthStore } from '../../store/useAuthStore';
import { askConfirm, showCopy } from '../../lib/dialog';
import { localPhone, updateApplication } from '../../lib/partnerApplications';
import {
  FIRST_CALL_RESULTS, TALKING_POINTS, emptyFirstCall, type FirstCall as FirstCallData, type FirstCallResult,
} from '../../lib/partnerFirstCall';
import type { PartnerApplication } from '../../types';

/* Step 1 — the marketing manager's first call: the owner's number, what to explain, how the owner
   responded. "Interested" is the OK that hands the application to the consultation. */

const chip = (on: boolean, tone: 'dark' | 'red' | 'green' = 'dark') =>
  `rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${on
    ? tone === 'red' ? 'bg-red-600 border-red-600 text-white' : tone === 'green' ? 'bg-emerald-600 border-emerald-600 text-white' : 'bg-navy-800 border-navy-800 text-white'
    : 'bg-white border-navy-200 text-navy-700 hover:border-navy-400'}`;

const rs = (n?: number) => (n ? `Rs ${Math.round(n).toLocaleString('en-LK')}` : '');
const when = (d: string) => new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export default function FirstCall({ app, by, onChange, onClose }: {
  app: PartnerApplication; by: string; onChange: (a: PartnerApplication) => void; onClose: () => void;
}) {
  const saved = app.firstCall ?? emptyFirstCall();
  const team = useAuthStore((s) => s.users.filter((u) => u.role === 'staff' && !u.disabled).map((u) => u.name));
  const [explained, setExplained] = useState<string[]>(saved.explained);
  const [result, setResult] = useState<FirstCallResult | ''>('');
  const [note, setNote] = useState('');
  const [callBackOn, setCallBackOn] = useState('');
  const [handTo, setHandTo] = useState(saved.handTo ?? '');
  // the price Buddhi talks the owner into — the asking price is only where it starts
  const [daily, setDaily] = useState(saved.agreedDaily ? String(saved.agreedDaily) : '');
  const [monthly, setMonthly] = useState(saved.agreedMonthly ? String(saved.agreedMonthly) : '');
  const [priceNote, setPriceNote] = useState('');
  const [changingPrice, setChangingPrice] = useState(false);
  const mayFirst = useAuthStore((s) => s.isAdmin() || s.can('canPartnerFirstCall'));
  // the consultation came back with "the owner does not agree to the price"
  const priceNo = app.verification?.answers.priceAgreed?.value === 'No' ? app.verification.answers.priceAgreed : undefined;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const decided = saved.decision;
  const phone = localPhone(app.phone);

  const tick = (id: string) => setExplained((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
  const copy = async () => {
    try { await navigator.clipboard.writeText(phone); toast.success('Number copied'); } catch { showCopy('Copy:', phone); }
  };

  const save = async () => {
    setErr('');
    if (!result) { setErr('Choose how the owner responded.'); return; }
    const text = note.trim();
    if (result !== 'No answer' && text.length < 3) { setErr('Write how the owner responded — the next person reads this.'); return; }
    if (result === 'Interested' && explained.length < TALKING_POINTS.length) {
      setErr(`Explain every point before the OK (${TALKING_POINTS.length - explained.length} not ticked).`); return;
    }
    const d = Number(daily), m = Number(monthly);
    if (result === 'Interested' && (!(d > 0) || !(m > 0))) { setErr('Enter the daily and the monthly price you agreed with the owner.'); return; }
    if (result === 'Not interested' && !(await askConfirm(`Close ${app.id}? The owner said they are not interested — it moves to Declined (as withdrawn).`, { confirmLabel: 'Close it', danger: true }))) return;

    const at = new Date().toISOString();
    const next: FirstCallData = {
      ...saved, explained,
      calls: [...saved.calls, { at, by, result, note: text || undefined, callBackOn: result === 'Thinking — call back' ? callBackOn || undefined : undefined }],
    };
    let status: PartnerApplication['status'] | undefined = app.status === 'Pending' ? 'Under review' : undefined;
    if (result === 'Interested') {
      Object.assign(next, {
        decision: 'Interested', response: text, decidedAt: at, decidedBy: by, handTo: handTo.trim() || undefined,
        agreedDaily: d, agreedMonthly: m, priceNote: priceNote.trim() || undefined,
        priceHistory: [...(saved.priceHistory ?? []), { at, by, daily: d, monthly: m, note: priceNote.trim() || undefined }],
      });
    }
    if (result === 'Not interested') { Object.assign(next, { decision: 'Not interested', response: text, decidedAt: at, decidedBy: by }); status = 'Withdrawn'; }

    const history = `First call: ${result}${result === 'Thinking — call back' && callBackOn ? ` (call back ${callBackOn})` : ''}${text ? ` — ${text}` : ''}`
      + (result === 'Interested' ? `. Price agreed: ${rs(d)} a day, ${rs(m)} a month${priceNote.trim() ? ` (${priceNote.trim()})` : ''}. OK given — handed to ${handTo.trim() || 'the consultation'}` : '');
    setBusy(true);
    try {
      onChange(await updateApplication(app, { first_call: next, ...(status ? { status } : {}) }, by, history));
      toast.success(result === 'Interested' ? 'OK given' : result === 'Not interested' ? 'Application closed' : 'Call saved',
        result === 'Interested' ? `It is now on the Consultation tab${handTo.trim() ? ` for ${handTo.trim()}` : ''}.` : undefined);
      onClose();
    } catch (e) { toast.error('Not saved', (e as Error).message); }
    finally { setBusy(false); }
  };

  const savePrice = async () => {
    setErr('');
    const d = Number(daily), m = Number(monthly);
    if (!(d > 0) || !(m > 0)) { setErr('Enter the daily and the monthly price.'); return; }
    if (priceNote.trim().length < 3) { setErr('Say why it changed, e.g. "owner wanted more — agreed 8,500".'); return; }
    const at = new Date().toISOString();
    const next: FirstCallData = {
      ...saved, agreedDaily: d, agreedMonthly: m, priceNote: priceNote.trim(),
      priceHistory: [...(saved.priceHistory ?? []), { at, by, daily: d, monthly: m, note: priceNote.trim() }],
    };
    // the owner is asked again on the consultation
    const v = app.verification;
    const verification = v?.answers.priceAgreed ? { ...v, answers: Object.fromEntries(Object.entries(v.answers).filter(([k]) => k !== 'priceAgreed')) } : undefined;
    setBusy(true);
    try {
      onChange(await updateApplication(app, { first_call: next, ...(verification ? { verification } : {}) }, by,
        `Agreed price changed to ${rs(d)} a day, ${rs(m)} a month — ${priceNote.trim()}${verification ? '. The owner confirms it again on the consultation' : ''}`));
      toast.success('Price updated', verification ? 'The consultation asks the owner to confirm the new price.' : undefined);
      onClose();
    } catch (e) { toast.error('Not saved', (e as Error).message); }
    finally { setBusy(false); }
  };

  const priceFields = (
    <div className="rounded-xl border border-brand-200 bg-brand-50/40 p-3 space-y-2">
      <p className="text-sm font-semibold text-navy-800">The price you agreed with the owner</p>
      <p className="text-xs text-navy-500">They asked {[rs(app.askingDaily) && `${rs(app.askingDaily)} a day`, rs(app.askingMonthly) && `${rs(app.askingMonthly)} a month`].filter(Boolean).join(' and ') || '—'}. The consultation only asks them to confirm what you enter here.</p>
      <div className="grid sm:grid-cols-2 gap-2">
        <label className="text-xs text-navy-500 flex flex-col gap-1">Per day (Rs) *
          <input className="input" inputMode="numeric" value={daily} onChange={(e) => setDaily(e.target.value.replace(/\D/g, ''))} placeholder={app.askingDaily ? String(app.askingDaily) : ''} /></label>
        <label className="text-xs text-navy-500 flex flex-col gap-1">Per month (Rs) *
          <input className="input" inputMode="numeric" value={monthly} onChange={(e) => setMonthly(e.target.value.replace(/\D/g, ''))} placeholder={app.askingMonthly ? String(app.askingMonthly) : ''} /></label>
      </div>
      <input className="input" value={priceNote} onChange={(e) => setPriceNote(e.target.value)} placeholder={decided ? 'Why it changed' : 'How it was agreed (optional), e.g. asked 10,000 — agreed 8,000, monthly for long rentals'} />
    </div>
  );

  return (
    <Modal open onClose={onClose} title={`First call — ${app.name}`} width="max-w-3xl" maxHeight="max-h-[94vh]">
      <div className="space-y-4">
        {/* who to call — big, so it is the first thing seen */}
        <div className="rounded-2xl bg-navy-800 text-white p-4 flex flex-wrap items-center gap-3">
          <span className="w-11 h-11 rounded-xl bg-white/10 flex items-center justify-center"><PhoneCall size={20} /></span>
          <div className="min-w-0 flex-1">
            <p className="text-xs text-white/60">{app.name} · {app.brand} {app.model}{app.year ? ` ${app.year}` : ''} ({app.vehicleNumber}){app.city ? ` · ${app.city}` : ''}</p>
            <p className="text-2xl font-bold tracking-wide font-mono">{phone}</p>
            <p className="text-xs text-white/60">Asks {[rs(app.askingDaily) && `${rs(app.askingDaily)} a day`, rs(app.askingMonthly) && `${rs(app.askingMonthly)} a month`].filter(Boolean).join(' · ') || '—'}</p>
          </div>
          <div className="flex gap-1.5">
            <a href={`tel:+${app.phone}`} className="rounded-lg bg-white text-navy-800 px-3 py-2 text-sm font-semibold flex items-center gap-1.5"><Phone size={15} /> Call</a>
            <a href={`https://wa.me/${app.phone}`} target="_blank" rel="noreferrer" className="rounded-lg bg-white/10 px-3 py-2 text-sm flex items-center gap-1.5"><MessageCircle size={15} /> WhatsApp</a>
            <button type="button" onClick={copy} className="rounded-lg bg-white/10 px-2.5 py-2" aria-label="Copy number" title="Copy number"><Copy size={15} /></button>
          </div>
        </div>

        {decided && (
          <div className={`rounded-xl border p-3 text-sm ${decided === 'Interested' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-900'}`}>
            <p className="font-semibold flex items-center gap-1.5">{decided === 'Interested' ? <CheckCircle size={15} /> : <XCircle size={15} />}
              {decided === 'Interested' ? 'OK given' : 'Not interested'} · {saved.decidedBy} · {saved.decidedAt && when(saved.decidedAt)}{saved.handTo ? ` · handed to ${saved.handTo}` : ''}</p>
            {saved.response && <p className="mt-1">“{saved.response}”</p>}
            {saved.agreedDaily && <p className="mt-1">Agreed price: <b>{rs(saved.agreedDaily)} a day</b> · <b>{rs(saved.agreedMonthly)} a month</b>{saved.priceNote ? ` — ${saved.priceNote}` : ''}</p>}
          </div>
        )}
        {decided === 'Interested' && priceNo && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            <b>The owner did not agree to the price on the consultation.</b>{priceNo.details ? <> They said: “{priceNo.details}”</> : ''} — call them and agree it again.
          </div>
        )}
        {decided === 'Interested' && mayFirst && app.status !== 'Approved' && (
          changingPrice ? (
            <div className="space-y-2">
              {priceFields}
              {err && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2">{err}</p>}
              <div className="flex justify-end gap-2">
                <button type="button" className="btn-secondary text-sm" onClick={() => { setChangingPrice(false); setErr(''); }}>Cancel</button>
                <button type="button" className="btn-primary text-sm" disabled={busy} onClick={savePrice}>{busy ? 'Saving…' : 'Save the new price'}</button>
              </div>
            </div>
          ) : <button type="button" className={priceNo ? 'btn-primary text-sm' : 'btn-secondary text-sm'} onClick={() => setChangingPrice(true)}>{saved.agreedDaily ? 'Change the agreed price' : 'Add the agreed price'}</button>
        )}

        {saved.calls.length > 0 && (
          <div>
            <p className="label">Calls so far</p>
            <ul className="text-xs text-navy-600 space-y-1">
              {saved.calls.map((c, i) => (
                <li key={i} className="flex gap-1.5"><PhoneOff size={11} className="mt-0.5 flex-shrink-0 text-navy-300" />
                  <span>{when(c.at)} · {c.by} · <b>{c.result}</b>{c.callBackOn ? ` (call back ${c.callBackOn})` : ''}{c.note ? ` — ${c.note}` : ''}</span></li>
              ))}
            </ul>
          </div>
        )}

        {!decided && (
          <>
            <div>
              <p className="label">Explain how we work <span className="font-normal text-navy-400">— tick each point once it is explained</span></p>
              <div className="space-y-1.5">
                {TALKING_POINTS.map((t, i) => (
                  <label key={t.id} className={`flex gap-3 rounded-xl border p-3 cursor-pointer transition-colors ${explained.includes(t.id) ? 'border-emerald-200 bg-emerald-50/60' : 'border-navy-100 hover:bg-navy-50/50'}`}>
                    <input type="checkbox" className="mt-1" checked={explained.includes(t.id)} onChange={() => tick(t.id)} />
                    <span><b className="text-sm text-navy-800">{i + 1}. {t.title}</b><br /><span className="text-sm text-navy-600">{t.text}</span></span>
                  </label>
                ))}
              </div>
            </div>

            <div>
              <p className="label">How did the owner respond?</p>
              <div className="flex flex-wrap gap-1.5">
                {FIRST_CALL_RESULTS.map((r) => (
                  <button key={r} type="button" onClick={() => setResult(r)}
                          className={chip(result === r, r === 'Interested' ? 'green' : r === 'Not interested' ? 'red' : 'dark')}>{r}</button>
                ))}
              </div>
            </div>

            {result && (
              <textarea className="input min-h-[80px]" value={note} onChange={(e) => setNote(e.target.value)}
                        placeholder={result === 'Interested' ? 'e.g. Happy with 20% commission, wants self-drive only, car is free from next week'
                          : result === 'Not interested' ? 'Why? e.g. wants a fixed monthly payment, found another company'
                          : result === 'No answer' ? 'Note (optional), e.g. phone off' : 'e.g. Will talk to his wife and decide — call on Saturday morning'} />
            )}
            {result === 'Thinking — call back' && (
              <label className="text-xs text-navy-500 flex flex-col gap-1">Call back on<input type="date" className="input max-w-[220px]" value={callBackOn} onChange={(e) => setCallBackOn(e.target.value)} /></label>
            )}
            {result === 'Interested' && priceFields}
            {result === 'Interested' && (
              <label className="text-xs text-navy-500 flex flex-col gap-1">Hand over to (who does the consultation)
                <input className="input max-w-sm" list="pa-team" value={handTo} onChange={(e) => setHandTo(e.target.value)} placeholder="Name" />
                <datalist id="pa-team">{team.map((n) => <option key={n} value={n} />)}</datalist>
              </label>
            )}

            {err && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2">{err}</p>}

            <div className="flex justify-end">
              <button type="button" disabled={busy || !result} onClick={save}
                      className={`${result === 'Not interested' ? 'btn-danger' : 'btn-primary'} flex items-center gap-1.5 disabled:opacity-40`}>
                {busy ? 'Saving…' : result === 'Interested' ? <><CheckCircle size={15} /> OK — hand over to the consultation</>
                  : result === 'Not interested' ? <><XCircle size={15} /> Close — not interested</> : <><PhoneOff size={15} /> Save the call</>}
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
