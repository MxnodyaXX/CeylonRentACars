import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, Loader2, Lock, RotateCcw, Save, Search } from 'lucide-react';
import Header from '../components/layout/Header';
import { useAuthStore } from '../store/useAuthStore';
import { toast } from '../store/useToast';
import {
  SMS_TEMPLATES, fillTemplate, loadSmsTemplates, sampleValues, saveSmsTemplates, smsUnits,
  type SmsGroup, type SmsTemplateInfo,
} from '../lib/smsTemplates';

/*
 * Settings → SMS templates: every text the system sends, what it says, when it goes out and what it costs.
 * Viewing and changing are two parts of the "SMS templates" ability (Permissions → Team); admins have both.
 * The database lets only those allowed save the wording (security/36_sms_templates.sql).
 * The e-Agreement texts and the website sign-in code are written into their Edge Functions and aren't listed.
 */

const GROUPS: SmsGroup[] = ['Customer', 'Vehicle owner', 'Referrer', 'Driver', 'Team'];
const when = (iso?: string) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');

function Units({ text }: { text: string }) {
  const u = smsUnits(text);
  const cls = u.units > 1 || u.unicode ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800';
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${cls}`}
          title={u.unicode ? `Unicode because of: ${u.bad.join(' ')} — 70 characters a unit` : '160 characters a unit (153 each once split)'}>
      {u.units} unit{u.units === 1 ? '' : 's'} · {u.chars} chars{u.unicode ? ' · Unicode' : ''}
    </span>
  );
}

export default function SmsTemplates() {
  const can = useAuthStore((s) => s.can);
  const me = useAuthStore((s) => s.currentUser);
  const mayEdit = can('canSmsTemplatesEdit');

  const [saved, setSaved] = useState<Record<string, string>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [meta, setMeta] = useState<{ by?: string; at?: string }>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [group, setGroup] = useState<SmsGroup | 'all'>('all');
  const [showUnused, setShowUnused] = useState(false);

  useEffect(() => {
    loadSmsTemplates().then((s) => { setSaved(s.texts); setMeta({ by: s.updated_by, at: s.updated_at }); }).finally(() => setLoading(false));
  }, []);

  const textOf = (t: SmsTemplateInfo) => drafts[t.key] ?? saved[t.key] ?? t.text;
  const isChanged = (t: SmsTemplateInfo) => (saved[t.key] ?? t.text) !== t.text;
  const dirty = Object.keys(drafts).filter((k) => drafts[k] !== (saved[k] ?? SMS_TEMPLATES.find((t) => t.key === k)!.text));

  const term = q.trim().toLowerCase();
  const list = useMemo(() => SMS_TEMPLATES.filter((t) =>
    (group === 'all' || t.group === group)
    && (!term || `${t.label} ${t.when} ${saved[t.key] ?? t.text}`.toLowerCase().includes(term))), [group, term, saved]);
  const used = list.filter((t) => t.used);
  const unused = list.filter((t) => !t.used);

  const usedAll = SMS_TEMPLATES.filter((t) => t.used);
  const multi = usedAll.filter((t) => smsUnits(fillTemplate(saved[t.key] ?? t.text, sampleValues(t))).units > 1).length;

  /** problems that stop a save */
  const problems = (t: SmsTemplateInfo, text: string) => {
    const out: string[] = [];
    if (!text.trim()) out.push('The text is empty.');
    (t.required ?? []).forEach((k) => { if (!text.includes(`{${k}}`)) out.push(`It must keep {${k}} — without it the text is useless.`); });
    const known = new Set(t.vars.map((v) => v.key));
    [...text.matchAll(/\{(\w+)\}/g)].forEach(([, k]) => { if (!known.has(k)) out.push(`{${k}} isn't one of this text's values — it would be sent as written.`); });
    return [...new Set(out)];
  };

  const save = async () => {
    const bad = dirty.flatMap((k) => { const t = SMS_TEMPLATES.find((x) => x.key === k)!; return problems(t, drafts[k]).map((p) => `${t.label}: ${p}`); });
    if (bad.length) { toast.error('Not saved', bad[0]); return; }
    setBusy(true);
    try {
      const all = { ...saved, ...drafts };
      const s = await saveSmsTemplates(all, me?.name ?? me?.username ?? '');
      setSaved(s.texts); setDrafts({}); setMeta({ by: s.updated_by, at: s.updated_at });
      toast.success('SMS templates saved', 'New texts use the new wording from now on.');
    } catch (e) {
      toast.error('Not saved', (e as Error).message);
    } finally { setBusy(false); }
  };

  const card = (t: SmsTemplateInfo) => {
    const text = textOf(t);
    const preview = fillTemplate(text, sampleValues(t));
    const isOpen = open === t.key;
    const errs = drafts[t.key] !== undefined ? problems(t, text) : [];
    const insert = (key: string) => setDrafts((d) => ({ ...d, [t.key]: `${(d[t.key] ?? text).replace(/\s*$/, '')} {${key}}` }));
    return (
      <div key={t.key} className={`rounded-2xl border bg-white transition ${isOpen ? 'border-navy-300 shadow-card' : 'border-gray-100 hover:border-navy-200'}`}>
        <button type="button" onClick={() => setOpen(isOpen ? null : t.key)} aria-expanded={isOpen} className="w-full text-left p-3 sm:p-4 flex gap-3 items-start">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-semibold text-sm text-navy-800">{t.label}</span>
              <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-navy-50 text-navy-500">{t.group}</span>
              {isChanged(t) && <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-sky-50 text-sky-700">Changed</span>}
              {drafts[t.key] !== undefined && dirty.includes(t.key) && <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-amber-50 text-amber-700">Not saved</span>}
            </div>
            <p className="text-[11px] text-navy-400 mt-0.5">{t.used ? `Sent: ${t.when}` : 'Nothing sends this text yet'}</p>
            {!isOpen && <p className="text-xs text-navy-600 mt-1.5 truncate">{preview}</p>}
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <Units text={preview} />
            <ChevronDown size={15} className={`text-navy-300 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
          </div>
        </button>
        {isOpen && (
          <div className="px-3 sm:px-4 pb-4 grid gap-3 lg:grid-cols-2">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-navy-400 mb-1">Wording</p>
              <textarea className="input font-mono !text-xs leading-relaxed min-h-[120px]" value={text} readOnly={!mayEdit}
                        onChange={(e) => setDrafts((d) => ({ ...d, [t.key]: e.target.value }))} />
              <div className="mt-1.5 flex flex-wrap gap-1">
                {t.vars.map((v) => (
                  <button key={v.key} type="button" disabled={!mayEdit} onClick={() => insert(v.key)} title={mayEdit ? `Add {${v.key}} at the end` : v.label}
                          className="rounded-md border border-navy-100 bg-navy-50/60 px-1.5 py-0.5 text-[11px] text-navy-600 hover:border-navy-300 disabled:cursor-default">
                    <span className="font-mono">{`{${v.key}}`}</span> <span className="text-navy-400">{v.label}</span>
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-navy-400 mt-1.5">Put a part in [square brackets] to leave it out when a value in it is empty, e.g. <span className="font-mono">[ at {'{place}'}]</span>.</p>
              {errs.map((e) => <p key={e} className="text-xs text-red-600 mt-1 flex gap-1"><AlertTriangle size={13} className="mt-0.5 flex-shrink-0" />{e}</p>)}
              {mayEdit && (isChanged(t) || drafts[t.key] !== undefined) && (
                <button type="button" onClick={() => setDrafts((d) => ({ ...d, [t.key]: t.text }))}
                        className="mt-2 inline-flex items-center gap-1 text-xs text-navy-500 hover:text-navy-800 underline"><RotateCcw size={12} /> Back to the original wording</button>
              )}
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-navy-400">How it arrives (example)</p>
                <Units text={preview} />
              </div>
              <div className="rounded-2xl rounded-tl-sm bg-navy-50 px-3 py-2.5 text-sm text-navy-800 whitespace-pre-wrap break-words">{preview}</div>
              {smsUnits(preview).unicode && (
                <p className="text-xs text-amber-700 mt-1.5">These characters make it Unicode (70 a unit): <b className="font-mono">{smsUnits(preview).bad.join(' ')}</b>. The system swaps — ’ “ … · for plain ones when sending, but Sinhala, Tamil and emoji stay.</p>
              )}
              <p className="text-[11px] text-navy-400 mt-1.5">Names and cars are longer or shorter in real texts, so the count can move by a few characters.</p>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div>
      <Header title="SMS templates" subtitle="What each text says, when it goes out, and how many SMS units it takes" />

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
        {[
          ['Texts the system sends', usedAll.length, 'text-navy-800'],
          ['Over 1 unit', multi, multi ? 'text-amber-700' : 'text-emerald-700'],
          ['Changed wording', SMS_TEMPLATES.filter(isChanged).length, 'text-sky-700'],
          ['Written, not used yet', SMS_TEMPLATES.length - usedAll.length, 'text-navy-400'],
        ].map(([l, v, c]) => (
          <div key={l as string} className="p-3 rounded-2xl border border-gray-100 bg-white shadow-card">
            <p className="text-[11px] text-navy-400">{l}</p><p className={`text-lg font-bold ${c}`}>{v as number}</p>
          </div>
        ))}
      </div>

      {!mayEdit && (
        <p className="card !p-3 mb-4 text-xs text-navy-500 flex items-center gap-2"><Lock size={14} /> You can read the texts. Changing them needs the “Edit SMS templates” permission.</p>
      )}

      <div className="card !p-3 mb-4 flex flex-wrap items-center gap-2">
        <label className="relative flex-1 min-w-[200px]">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-navy-300" />
          <input className="input !pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the texts" />
        </label>
        <div className="flex flex-wrap gap-1">
          {(['all', ...GROUPS] as const).map((g) => (
            <button key={g} type="button" onClick={() => setGroup(g)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold border ${group === g ? 'bg-navy-800 text-white border-navy-800' : 'bg-white text-navy-600 border-navy-100 hover:border-navy-300'}`}>
              {g === 'all' ? 'All' : g}
            </button>
          ))}
        </div>
        {mayEdit && (
          <button type="button" onClick={save} disabled={busy || !dirty.length}
                  className="ml-auto inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold bg-navy-800 text-white disabled:opacity-40">
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Save{dirty.length ? ` ${dirty.length} change${dirty.length === 1 ? '' : 's'}` : ''}
          </button>
        )}
      </div>
      {meta.at && <p className="text-[11px] text-navy-400 -mt-2 mb-3">Last saved {when(meta.at)}{meta.by ? ` by ${meta.by}` : ''}</p>}

      {loading ? <p className="p-6 text-sm text-navy-400 flex items-center gap-2"><Loader2 size={15} className="animate-spin" /> Loading…</p> : (
        <>
          <div className="space-y-2">
            {used.map(card)}
            {!used.length && !unused.length && <p className="text-sm text-navy-400 py-6 text-center">No text matches.</p>}
          </div>
          {unused.length > 0 && (
            <div className="mt-5">
              <button type="button" onClick={() => setShowUnused((x) => !x)} className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-navy-400 hover:text-navy-700">
                <ChevronDown size={14} className={`transition-transform ${showUnused ? 'rotate-180' : ''}`} /> Written but not sent by the system yet · {unused.length}
              </button>
              {showUnused && <div className="space-y-2 mt-2">{unused.map(card)}</div>}
            </div>
          )}
          <p className="text-[11px] text-navy-400 mt-5">Not listed here: the e-Agreement texts and the website sign-in code — they are part of the e-Agreement and sign-in functions.</p>
        </>
      )}
    </div>
  );
}
