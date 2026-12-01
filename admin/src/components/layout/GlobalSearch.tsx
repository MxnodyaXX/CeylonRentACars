import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarDays, Car, Contact, FileText, MessageSquare, Search, Settings2, UserCheck, Users, X, type LucideIcon } from 'lucide-react';
import { useStore } from '../../store/useStore';
import { useAuthStore } from '../../store/useAuthStore';
import { canOpen } from '../../lib/access';
import { KIND_LABEL, groupOrder, searchAll, type ResultKind, type SearchResult } from '../../lib/searchIndex';
import { navGroups } from './Sidebar';

const ICON: Record<ResultKind, LucideIcon> = {
  setting: Settings2, page: FileText, booking: CalendarDays, vehicle: Car, customer: Contact, owner: Users, driver: UserCheck, inquiry: MessageSquare,
};

/**
 * The search bar in the page header: settings, pages and records (lib/searchIndex.ts).
 * Ctrl+K or "/" jumps to it from anywhere; ↑ ↓ choose, Enter opens, Esc closes.
 */
export default function GlobalSearch() {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);

  const { bookings, vehicles, customers, owners, drivers, inquiries } = useStore();
  const isAdmin = useAuthStore((s) => s.isAdmin());
  useAuthStore((s) => s.currentUser);   // re-check what may be opened when the login changes

  const pages = useMemo(() => navGroups.flatMap((g) => g.links.map((l) => ({ to: l.to, label: l.label, group: g.title })))
    .concat([{ to: '/settings', label: 'Settings', group: 'Admin' }]), []);

  const results = useMemo(() => searchAll(q, { pages, bookings, vehicles, customers, owners, drivers, inquiries, canOpen, isAdmin }),
    [q, pages, bookings, vehicles, customers, owners, drivers, inquiries, isAdmin]);
  // shown in groups, in this order; ↑ ↓ follow the same order
  const groups = useMemo(() => groupOrder(results), [results]);
  const ordered = useMemo(() => groups.flatMap((k) => results.filter((r) => r.kind === k).sort((a, b) => b.score - a.score)), [groups, results]);

  useEffect(() => { setActive(0); }, [q]);

  // Ctrl+K / "/" from anywhere
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing)) {
        e.preventDefault();
        input.current?.focus(); input.current?.select(); setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // close when clicking elsewhere
  useEffect(() => {
    const onDown = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  const go = (r: SearchResult) => {
    setOpen(false); setQ('');
    input.current?.blur();
    navigate(r.to);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(ordered.length - 1, a + 1)); setOpen(true); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter' && ordered[active]) { e.preventDefault(); go(ordered[active]); }
    else if (e.key === 'Escape') { setOpen(false); input.current?.blur(); }
  };

  // keep the chosen one in view
  useEffect(() => { document.getElementById(`gs-${active}`)?.scrollIntoView({ block: 'nearest' }); }, [active]);

  const show = open && q.trim().length >= 2;
  let i = -1;

  return (
    <div ref={box} className="relative">
      <div className="flex items-center gap-2 bg-white rounded-xl px-3 py-2 shadow-card border border-navy-100/70 w-52 lg:w-72 focus-within:border-navy-700 transition-colors">
        <Search size={15} className="text-navy-300 flex-shrink-0" />
        <input
          ref={input}
          type="text"
          value={q}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          placeholder="Search settings, bookings, cars…"
          aria-label="Search settings, pages and records"
          role="combobox"
          aria-expanded={show}
          aria-controls="global-search-results"
          aria-activedescendant={show && ordered.length ? `gs-${active}` : undefined}
          className="bg-transparent text-sm text-navy-700 placeholder-navy-300 outline-none w-full min-w-0"
        />
        {q ? <button type="button" onClick={() => { setQ(''); input.current?.focus(); }} className="text-navy-300 hover:text-navy-600" aria-label="Clear search"><X size={14} /></button>
          : <kbd className="hidden lg:inline whitespace-nowrap text-[10px] text-navy-300 border border-navy-100 rounded px-1 py-px">Ctrl K</kbd>}
      </div>

      {show && (
        <div id="global-search-results" role="listbox"
             className="absolute right-0 top-full mt-2 z-50 w-[min(28rem,calc(100vw-2rem))] max-h-[70vh] overflow-y-auto rounded-2xl border border-navy-100 bg-white shadow-xl p-1.5">
          {ordered.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-navy-400">Nothing found for “{q.trim()}”</p>
          ) : groups.map((k) => (
            <div key={k} className="py-1">
              <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-navy-400">{KIND_LABEL[k]}</p>
              {ordered.filter((r) => r.kind === k).map((r) => {
                i++;
                const idx = i, Icon = ICON[r.kind], on = idx === active;
                return (
                  <button key={`${r.kind}-${r.to}-${r.title}`} id={`gs-${idx}`} type="button" role="option" aria-selected={on}
                          onMouseEnter={() => setActive(idx)} onClick={() => go(r)}
                          className={`w-full flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-left ${on ? 'bg-navy-50' : ''}`}>
                    <span className={`w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 ${r.kind === 'setting' ? 'bg-brand-50 text-brand-600' : 'bg-navy-50 text-navy-500'}`}><Icon size={14} /></span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-navy-800 truncate">{r.title}</span>
                      <span className="block text-xs text-navy-400 truncate">{r.sub}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
          <p className="px-2.5 pt-1.5 pb-1 border-t border-navy-50 text-[10px] text-navy-300">↑ ↓ to choose · Enter to open · Esc to close</p>
        </div>
      )}
    </div>
  );
}
