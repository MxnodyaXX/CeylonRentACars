import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, Car, CalendarDays, ChevronDown, FilePlus2, FileSignature, FileText, Landmark, MessageSquare, PencilLine, Receipt,
  RotateCcw, Trash2, Truck, Undo2, User, Users, Wallet, XCircle, type LucideIcon,
} from 'lucide-react';
import { groupStory, moneyIn, storyOf, type ChangeGroup, type StoryKind, type StoryLine } from '../../lib/changeStory';
import { DiffTable, diffOf, tableLabel, type ChangeRow } from '../../pages/ChangeLog';

/* One action on Undo changes: who, what they did (in words), to which record, when — and the undo. */

const KIND: Record<StoryKind, { icon: LucideIcon; tone: string }> = {
  payment:   { icon: Wallet,         tone: 'bg-emerald-50 text-emerald-700' },
  handover:  { icon: Truck,          tone: 'bg-sky-50 text-sky-700' },
  charge:    { icon: Receipt,        tone: 'bg-amber-50 text-amber-700' },
  status:    { icon: ArrowRight,     tone: 'bg-violet-50 text-violet-700' },
  agreement: { icon: FileSignature,  tone: 'bg-indigo-50 text-indigo-700' },
  message:   { icon: MessageSquare,  tone: 'bg-sky-50 text-sky-700' },
  document:  { icon: FileText,       tone: 'bg-navy-50 text-navy-600' },
  cancel:    { icon: XCircle,        tone: 'bg-red-50 text-red-600' },
  note:      { icon: PencilLine,     tone: 'bg-navy-50 text-navy-600' },
  field:     { icon: PencilLine,     tone: 'bg-navy-50 text-navy-600' },
  list:      { icon: PencilLine,     tone: 'bg-navy-50 text-navy-600' },
  object:    { icon: PencilLine,     tone: 'bg-navy-50 text-navy-600' },
  added:     { icon: FilePlus2,      tone: 'bg-emerald-50 text-emerald-700' },
  deleted:   { icon: Trash2,         tone: 'bg-red-50 text-red-600' },
};

const RECORD_ICON: Record<string, LucideIcon> = {
  bookings: CalendarDays, vehicles: Car, customers: User, owners: Users, commissions: Landmark, expenses: Receipt, company_expenses: Receipt,
  owner_settlements: Landmark, inquiries: MessageSquare,
};

const STATUS_TONE: Record<string, string> = {
  Confirmed: 'bg-sky-100 text-sky-800', Ongoing: 'bg-violet-100 text-violet-800', Completed: 'bg-emerald-100 text-emerald-800',
  Cancelled: 'bg-red-100 text-red-700', Recovered: 'bg-red-100 text-red-700', Available: 'bg-emerald-100 text-emerald-800',
  Reserved: 'bg-sky-100 text-sky-800', Maintenance: 'bg-amber-100 text-amber-800', Pending: 'bg-amber-100 text-amber-800',
  Paid: 'bg-emerald-100 text-emerald-800', Converted: 'bg-emerald-100 text-emerald-800', Lost: 'bg-red-100 text-red-700',
};
const Chip = ({ v }: { v?: string }) => <span className={`inline-block rounded-md px-1.5 py-px text-[11px] font-semibold ${STATUS_TONE[v ?? ''] ?? 'bg-navy-100 text-navy-700'}`}>{v || '—'}</span>;

const ROLE: Record<string, string> = { admin: 'Admin', staff: 'Team', owner: 'Owner', system: 'Automatic', user: 'User' };
const PALETTE = ['bg-rose-500', 'bg-sky-600', 'bg-emerald-600', 'bg-violet-600', 'bg-amber-600', 'bg-teal-600', 'bg-indigo-600', 'bg-pink-600'];
const colorOf = (name: string) => PALETTE[Math.abs([...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 15)) % PALETTE.length];   // 15: the team's names all get different colours
export const initialsOf = (name: string) => name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || '?';

export function Avatar({ name, size = 'w-9 h-9 text-xs' }: { name: string; size?: string }) {
  return <span className={`${size} rounded-full ${colorOf(name)} text-white font-bold flex items-center justify-center flex-shrink-0 ring-4 ring-white`}>{initialsOf(name)}</span>;
}

const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true });
export function agoText(iso: string, now = Date.now()) {
  const m = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

/** the action as a short phrase: "completed the rental", "recorded a payment on"… */
export function actionPhrase(g: ChangeGroup, story: StoryLine[]): string {
  const r = g.first;
  if (r.undo_of) return 'undid a change on';
  if (g.rows.some((x) => x.op === 'DELETE')) return 'deleted';
  if (g.rows.some((x) => x.op === 'INSERT')) return r.table_name === 'bookings' ? 'took a new booking' : 'added';
  const has = (k: StoryKind) => story.some((l) => l.kind === k);
  const to = (s: string) => story.some((l) => l.kind === 'status' && l.after === s);
  if (r.table_name === 'bookings') {
    if (has('cancel') || to('Cancelled')) return 'cancelled';
    if (to('Completed') || story.some((l) => l.kind === 'handover' && /returned|recovered/i.test(l.text))) return 'completed the rental';
    if (to('Ongoing') || story.some((l) => l.kind === 'handover' && /handed over/i.test(l.text))) return 'started the rental';
    if (story.length && story.every((l) => l.kind === 'payment')) return 'recorded a payment on';
    if (story.length && story.every((l) => l.kind === 'charge')) return 'added a charge to';
    if (has('agreement')) return 'worked on the agreement of';
  }
  return 'changed';
}

function Line({ l }: { l: StoryLine }) {
  const k = KIND[l.kind], Icon = k.icon;
  const money = l.kind === 'payment' || l.kind === 'charge' ? moneyIn(l.text) : undefined;
  return (
    <li className="flex items-start gap-2 text-[13px] leading-snug">
      <span className={`mt-px w-5 h-5 rounded-md flex items-center justify-center flex-shrink-0 ${k.tone}`}><Icon size={12} /></span>
      <span className="min-w-0 break-words text-navy-700">
        {l.kind === 'status' ? (
          <>{l.field} <Chip v={l.before} /> <ArrowRight size={11} className="inline -mt-px text-navy-400" /> <Chip v={l.after} /></>
        ) : l.kind === 'field' && l.before !== undefined ? (
          <><span className="text-navy-500">{l.field}:</span> <span className="text-navy-400 line-through decoration-red-300">{l.before}</span> <ArrowRight size={11} className="inline -mt-px text-navy-400" /> <b className="text-navy-900 font-semibold">{l.after}</b></>
        ) : money ? (
          <>{l.text.split(money)[0]}<b className={l.kind === 'payment' ? 'text-emerald-700' : 'text-amber-700'}>{money}</b>{l.text.split(money).slice(1).join(money)}</>
        ) : l.text}
      </span>
    </li>
  );
}

export default function ActionCard({ g, recordName, recordTo, onUndo, onUndoOne }: {
  g: ChangeGroup;
  recordName: (r: ChangeRow) => string;
  /** where the record opens (a booking's page…), if it can be opened */
  recordTo: (r: ChangeRow) => string | undefined;
  onUndo: () => void;
  onUndoOne: (r: ChangeRow) => void;
}) {
  const [open, setOpen] = useState(false);
  const [fieldsOf, setFieldsOf] = useState<number | null>(null);
  const r = g.first, many = g.rows.length > 1;
  const story = groupStory(g);
  const live = g.rows.filter((x) => !x.undone_at);
  const allUndone = live.length === 0;
  const who = r.by_name ?? 'Someone';
  const RecIcon = RECORD_ICON[r.table_name] ?? FileText;
  const to = recordTo(r);
  // History lines (charges, payments, handovers…) always show; only the field-by-field lines are cut at 6
  const fieldLine = (l: StoryLine) => l.kind === 'field' || l.kind === 'list' || l.kind === 'object';
  let fields = 0;
  const shown = story.filter((l) => !fieldLine(l) || ++fields <= 6);

  return (
    <article className={`relative rounded-2xl border bg-white shadow-card transition ${allUndone ? 'border-amber-200 opacity-75' : 'border-navy-100 hover:shadow-card-hover'}`}>
      <div className="p-4">
        {/* who · what · when */}
        <div className="flex items-start justify-between gap-3">
          <p className="text-sm text-navy-600 min-w-0">
            <b className="text-navy-900">{who}</b>
            {r.by_role && ROLE[r.by_role] && <span className="ml-1.5 align-middle rounded-full bg-navy-50 px-1.5 py-px text-[10px] font-semibold text-navy-500">{ROLE[r.by_role]}</span>}
            <span className="ml-1.5">{actionPhrase(g, story)}</span>
          </p>
          <p className="text-right flex-shrink-0 leading-tight">
            <span className="block text-sm font-semibold text-navy-800 tabular-nums">{time(g.last.at)}</span>
            <span className="block text-[11px] text-navy-400">{agoText(g.first.at)}</span>
          </p>
        </div>

        {/* the record */}
        <div className="mt-2 inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded-xl bg-navy-50/70 px-2.5 py-1.5 text-sm">
          <RecIcon size={14} className="text-navy-500 flex-shrink-0" />
          <span className="text-[11px] font-semibold uppercase tracking-wide text-navy-400 flex-shrink-0">{tableLabel(r.table_name)}</span>
          <span className="min-w-0 break-words font-medium text-navy-800">{recordName(r)}</span>
          {to && r.op !== 'DELETE' && <Link to={to} className="flex-shrink-0 text-xs font-semibold text-brand-600 hover:underline">Open</Link>}
        </div>

        {/* what happened */}
        <ul className="mt-3 space-y-1.5">
          {shown.map((l, i) => <Line key={i} l={l} />)}
          {story.length > shown.length && <li className="text-xs text-navy-400 pl-7">… and {story.length - shown.length} more — see each change below</li>}
          {story.length === 0 && <li className="text-xs text-navy-400">No visible change.</li>}
        </ul>

        {allUndone && (
          <p className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-800">
            <RotateCcw size={12} /> Undone{r.undone_by ? ` by ${r.undone_by}` : ''}{r.undone_at ? ` · ${agoText(r.undone_at)}` : ''}
          </p>
        )}
        {!allUndone && live.length < g.rows.length && (
          <p className="mt-3 text-xs font-semibold text-amber-700">{g.rows.length - live.length} of {g.rows.length} changes undone</p>
        )}

        {/* actions */}
        <div className="mt-3 pt-3 border-t border-navy-50 flex items-center justify-between gap-2">
          <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-navy-500 hover:text-navy-800">
            <ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
            {many ? `${g.rows.length} changes saved together` : 'What changed, field by field'}
          </button>
          {!allUndone && (
            <button type="button" onClick={onUndo}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-navy-100 bg-white px-2.5 py-1.5 text-xs font-semibold text-navy-700 hover:border-red-200 hover:bg-red-50 hover:text-red-700">
              <Undo2 size={13} /> {many && live.length > 1 ? `Undo all ${live.length}` : 'Undo'}
            </button>
          )}
        </div>
      </div>

      {/* each change, oldest first */}
      {open && (
        <ol className="border-t border-navy-100 bg-navy-50/30 rounded-b-2xl divide-y divide-navy-100/70">
          {[...g.rows].reverse().map((x, i) => (
            <li key={x.id} className={`px-4 py-2.5 ${x.undone_at ? 'opacity-60' : ''}`}>
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 w-5 h-5 rounded-full bg-white border border-navy-200 text-[10px] font-bold text-navy-500 flex items-center justify-center flex-shrink-0">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] text-navy-400 tabular-nums">{new Date(x.at).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true })}{x.undone_at ? ` · undone by ${x.undone_by}` : ''}</p>
                  <ul className="mt-1 space-y-1">{storyOf(x).map((l, j) => <Line key={j} l={l} />)}</ul>
                  <button type="button" onClick={() => setFieldsOf(fieldsOf === x.id ? null : x.id)} className="mt-1 text-[11px] text-navy-400 hover:text-navy-700 underline">
                    {fieldsOf === x.id ? 'Hide the fields' : 'Show the fields'}
                  </button>
                  {fieldsOf === x.id && <div className="mt-2"><DiffTable op={x.op} diff={diffOf(x)} /></div>}
                </div>
                {!x.undone_at && many && (
                  <button type="button" onClick={() => onUndoOne(x)}
                          className="inline-flex items-center gap-1 rounded-lg border border-navy-100 bg-white px-2 py-1 text-[11px] font-semibold text-navy-600 hover:text-red-700 flex-shrink-0"><Undo2 size={12} /> Undo</button>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </article>
  );
}
