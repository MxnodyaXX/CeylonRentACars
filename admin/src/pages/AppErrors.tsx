import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bug, CheckCircle2, ChevronDown, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import Header from '../components/layout/Header';
import { supabase, supabaseEnabled } from '../lib/supabase';
import { toast } from '../store/useToast';
import { askConfirm } from '../lib/dialog';
import { APP_VERSION } from '../lib/errorReport';

/*
 * Admin → App errors: what went wrong for anyone using the admin — pages that crashed, browser errors, and
 * changes that were not saved to the database (lib/errorReport.ts → security/37_app_errors.sql).
 * The same problem is shown once, with how often it happened, for whom, and on which pages.
 */

interface ErrorRow {
  id: number; at: string; kind: 'crash' | 'error' | 'database'; message: string; stack: string | null; page: string | null;
  app_version: string | null; user_agent: string | null; user_name: string | null; user_role: string | null;
}
interface Group { message: string; kind: ErrorRow['kind']; rows: ErrorRow[]; last: string; first: string; users: string[]; pages: string[]; versions: string[] }

const KIND: Record<ErrorRow['kind'], { label: string; tone: string; hint: string }> = {
  crash:    { label: 'Page crashed', tone: 'bg-red-50 text-red-700',     hint: 'the crash screen was shown' },
  database: { label: 'Not saved',    tone: 'bg-amber-50 text-amber-800', hint: 'a change did not reach the database' },
  error:    { label: 'Error',        tone: 'bg-navy-100 text-navy-700',  hint: 'an error in the browser' },
};
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const device = (ua: string | null) => !ua ? '' : /iPhone|iPad/.test(ua) ? 'iPhone / iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : 'Other';

export default function AppErrors() {
  const [rows, setRows] = useState<ErrorRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!supabaseEnabled) { setLoading(false); return; }
    setLoading(true);
    const r = await supabase.from('app_errors').select('*').order('at', { ascending: false }).limit(1000);
    setLoading(false);
    if (r.error) { setProblem(/does not exist|schema cache/i.test(r.error.message) ? 'Run admin/supabase/security/37_app_errors.sql in Supabase to turn this on.' : r.error.message); return; }
    setProblem(''); setRows((r.data ?? []) as ErrorRow[]);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const groups = useMemo(() => {
    const m = new Map<string, Group>();
    rows.forEach((x) => {
      const g = m.get(x.message) ?? { message: x.message, kind: x.kind, rows: [], last: x.at, first: x.at, users: [], pages: [], versions: [] };
      g.rows.push(x);
      if (x.at > g.last) g.last = x.at;
      if (x.at < g.first) g.first = x.at;
      if (x.kind === 'crash') g.kind = 'crash';
      const u = x.user_name ? `${x.user_name}${x.user_role ? ` (${x.user_role})` : ''}` : '';
      if (u && !g.users.includes(u)) g.users.push(u);
      if (x.page && !g.pages.includes(x.page)) g.pages.push(x.page);
      if (x.app_version && !g.versions.includes(x.app_version)) g.versions.push(x.app_version);
      m.set(x.message, g);
    });
    return [...m.values()].sort((a, b) => b.last.localeCompare(a.last));
  }, [rows]);

  const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString();
  const thisWeek = rows.filter((r) => r.at >= weekAgo);

  const clear = async (g?: Group) => {
    const ok = await askConfirm(
      g ? `${g.rows.length} report${g.rows.length === 1 ? '' : 's'} of it are removed. If it happens again it comes back here.` : `All ${rows.length} reports are removed.`,
      { title: g ? 'Mark this problem as fixed?' : 'Clear every error?', confirmLabel: g ? 'Mark fixed' : 'Clear all' });
    if (!ok) return;
    const q = supabase.from('app_errors').delete();
    const r = g ? await q.eq('message', g.message) : await q.gt('id', 0);
    if (r.error) toast.error('Not cleared', r.error.message);
    else { toast.success(g ? 'Marked fixed' : 'Cleared'); void load(); }
  };

  return (
    <div>
      <Header title="App errors" subtitle="Pages that crashed and changes that were not saved — for anyone using the admin" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
        {[
          ['Problems', groups.length],
          ['Reports this week', thisWeek.length],
          ['Pages crashed this week', thisWeek.filter((r) => r.kind === 'crash').length],
          ['Not saved this week', thisWeek.filter((r) => r.kind === 'database').length],
        ].map(([l, v]) => (
          <div key={l} className="card"><p className="text-xs text-navy-400">{l}</p><p className="text-2xl font-bold text-navy-900 tabular-nums">{v}</p></div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <p className="text-xs text-navy-400">This version: {APP_VERSION} · newest first · the same problem is listed once</p>
        <div className="flex gap-2">
          <button type="button" onClick={() => void load()} className="btn-secondary !py-1.5 text-sm inline-flex items-center gap-1.5"><RefreshCw size={14} /> Refresh</button>
          {rows.length > 0 && <button type="button" onClick={() => void clear()} className="btn-secondary !py-1.5 text-sm inline-flex items-center gap-1.5 text-red-600"><Trash2 size={14} /> Clear all</button>}
        </div>
      </div>

      {!supabaseEnabled ? <p className="card text-sm text-navy-500">Errors are saved only when the admin is connected to the database.</p>
        : loading ? <p className="card text-sm text-navy-500 flex items-center gap-2"><Loader2 size={15} className="animate-spin" /> Loading…</p>
        : problem ? <p className="card text-sm text-amber-800 bg-amber-50">{problem}</p>
        : groups.length === 0 ? (
          <div className="card text-center py-12">
            <CheckCircle2 size={28} className="mx-auto text-emerald-500 mb-2" />
            <p className="font-semibold text-navy-800">No errors</p>
            <p className="text-sm text-navy-400">When a page crashes or a change isn't saved, it shows up here.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {groups.map((g) => {
              const k = KIND[g.kind], isOpen = open === g.message, latest = g.rows[0];
              return (
                <div key={g.message} className="card !p-0 overflow-hidden">
                  <button type="button" onClick={() => setOpen(isOpen ? null : g.message)} aria-expanded={isOpen}
                          className="w-full text-left px-4 py-3 flex items-start gap-3 hover:bg-navy-50/50">
                    <ChevronDown size={16} className={`mt-1 flex-shrink-0 text-navy-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-navy-900 break-words">{g.message}</p>
                      <p className="text-xs text-navy-400 mt-0.5">
                        <span className={`mr-1.5 rounded px-1.5 py-px font-semibold ${k.tone}`}>{k.label}</span>
                        last {when(g.last)}{g.users.length ? ` · ${g.users.slice(0, 3).join(', ')}${g.users.length > 3 ? ` +${g.users.length - 3}` : ''}` : ''}
                      </p>
                    </div>
                    <span className="flex-shrink-0 rounded-full bg-navy-100 px-2 py-0.5 text-xs font-bold text-navy-700 tabular-nums">{g.rows.length}×</span>
                  </button>
                  {isOpen && (
                    <div className="px-4 pb-4 pl-11 space-y-2 text-sm">
                      <p className="text-xs text-navy-500">{k.hint} · first {when(g.first)} · version{g.versions.length > 1 ? 's' : ''} {g.versions.join(', ') || '—'}</p>
                      <p className="text-xs text-navy-600"><b>Pages:</b> {g.pages.slice(0, 6).join(' · ') || '—'}</p>
                      <p className="text-xs text-navy-600"><b>Last seen on:</b> {device(latest.user_agent) || '—'}</p>
                      {latest.stack && <pre className="max-h-64 overflow-auto rounded-lg bg-navy-50 p-2 text-[11px] text-navy-700 whitespace-pre-wrap">{latest.stack}</pre>}
                      <button type="button" onClick={() => void clear(g)} className="btn-secondary !py-1 text-xs inline-flex items-center gap-1"><CheckCircle2 size={13} /> Mark fixed</button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      <p className="mt-4 text-[11px] text-navy-400 flex items-center gap-1"><Bug size={12} /> Reported automatically by the admin app. Browser-extension and lost-connection noise is left out.</p>
    </div>
  );
}
