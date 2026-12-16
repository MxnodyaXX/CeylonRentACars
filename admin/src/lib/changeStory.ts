import type { ChangeRow } from '../pages/ChangeLog';
import { diffOf, fieldLabel, showValue } from '../pages/ChangeLog';

/*
 * Undo changes, in plain words (pages/ChangeLog.tsx).
 *   storyOf:      what one change did, line by line — the booking's own History lines when it wrote one
 *                 ("Vehicle returned — 48,250 km, fuel Full", "Rs 5,000 payment by Cash"), else each field
 *                 before → after. Each line has a kind, so the page can give it an icon and colour.
 *   groupChanges: one person's changes to the same record within seconds of each other are ONE action
 *                 (completing a rental saves the return, each charge, the payment and the payout separately).
 */

export type StoryKind = 'payment' | 'handover' | 'charge' | 'status' | 'agreement' | 'message' | 'document'
  | 'cancel' | 'note' | 'field' | 'list' | 'object' | 'added' | 'deleted';
export interface StoryLine { kind: StoryKind; text: string; field?: string; before?: string; after?: string }

/** totals the system works out from other entries — said already by the History line, so left out there */
const DERIVED = new Set(['paid_amount', 'extra_charges', 'advance_amount', 'deposit_amount', 'deposit_returned', 'deposit_deduction',
  'total_earnings', 'pending_payout', 'revenue', 'rent_count', 'notes', 'updated_at']);
/** lists whose entries are said in the History instead */
const LISTS_IN_HISTORY = new Set(['payments', 'charges']);

const HISTORY_KIND: Record<string, StoryKind> = {
  Payment: 'payment', Deposit: 'payment', Handover: 'handover', Charge: 'charge', Status: 'status', Agreement: 'agreement',
  Message: 'message', Document: 'document', Cancelled: 'cancel', Created: 'added',
};

type HistoryEntry = { type?: string; text?: string };
const historyOf = (v: unknown): HistoryEntry[] => (Array.isArray(v) ? v.filter((e) => e && typeof e === 'object') as HistoryEntry[] : []);

/** the History lines this change added (a booking's activity) */
function addedHistory(r: Pick<ChangeRow, 'old_values' | 'new_values'>): StoryLine[] {
  const before = new Set(historyOf(r.old_values?.activity).map((e) => JSON.stringify(e)));
  return historyOf(r.new_values?.activity).filter((e) => !before.has(JSON.stringify(e)) && e.text)
    .map((e) => ({ kind: HISTORY_KIND[e.type ?? ''] ?? 'note', text: String(e.text) }));
}

export function storyOf(r: Pick<ChangeRow, 'op' | 'old_values' | 'new_values' | 'table_name'>): StoryLine[] {
  if (r.op === 'INSERT') {
    const n = r.new_values ?? {};
    const bits = [n.start_date && n.end_date ? `${n.start_date} → ${n.end_date}` : '', typeof n.total_amount === 'number' ? `Rs ${n.total_amount.toLocaleString('en-US')}` : ''].filter(Boolean);
    return [{ kind: 'added', text: bits.length ? `Added · ${bits.join(' · ')}` : 'Added' }];
  }
  if (r.op === 'DELETE') return [{ kind: 'deleted', text: 'Deleted' }];
  const history = addedHistory(r);
  const lines: StoryLine[] = [...history];
  for (const x of diffOf(r)) {
    if (x.key === 'activity' || x.key === 'notes') continue;   // notes = the audit text of an edit; the History line says it
    if (history.length && (DERIVED.has(x.key) || LISTS_IN_HISTORY.has(x.key))) continue;
    if (x.added || x.removed) {
      x.added?.forEach((t) => lines.push({ kind: 'list', field: x.field, text: `${x.field}: added ${t}` }));
      x.removed?.forEach((t) => lines.push({ kind: 'list', field: x.field, text: `${x.field}: removed ${t}` }));
      continue;
    }
    const nv = (r.new_values ?? {})[x.key], ov = (r.old_values ?? {})[x.key];
    if ((nv && typeof nv === 'object') || (ov && typeof ov === 'object')) { lines.push({ kind: 'object', field: x.field, text: `${x.field} updated` }); continue; }
    lines.push({ kind: x.key === 'status' ? 'status' : 'field', field: x.field, before: x.before, after: x.after, text: `${x.field}: ${x.before} → ${x.after}` });
  }
  // the same line twice (e.g. a History line and the same status) is said once
  const seen = new Set<string>();
  return lines.filter((l) => (seen.has(l.text) ? false : (seen.add(l.text), true)));
}

const cap = (lines: string[], max: number) => (lines.length > max ? [...lines.slice(0, max), `… and ${lines.length - max} more`] : lines);

/** the same, as plain text lines */
export function describeChange(r: Pick<ChangeRow, 'op' | 'old_values' | 'new_values' | 'table_name'>, max = 6): string[] {
  const out = storyOf(r).map((l) => l.text);
  return out.length ? cap(out, max) : ['No visible change'];
}

export interface ChangeGroup { key: string; rows: ChangeRow[]; first: ChangeRow; last: ChangeRow }

// one click saves its parts seconds apart; a change made a minute later (e.g. waiving a charge after the pickup) is its own action
const GAP_MS = 45_000;

/** rows newest first → actions newest first; each action = one person, one record, saves ≤ 45 seconds apart */
export function groupChanges(rows: ChangeRow[]): ChangeGroup[] {
  const out: ChangeGroup[] = [];
  for (const r of rows) {
    const g = out[out.length - 1];
    const same = g && !r.undo_of && !g.first.undo_of
      && g.first.by_name === r.by_name && g.first.table_name === r.table_name && g.first.row_key === r.row_key
      && Math.abs(new Date(g.last.at).getTime() - new Date(r.at).getTime()) <= GAP_MS;
    if (same) { g.rows.push(r); g.last = r; }
    else out.push({ key: `g${r.id}`, rows: [r], first: r, last: r });
  }
  return out;
}

/** the whole action as one story, oldest first; a status changed twice reads as first → last */
export function groupStory(g: ChangeGroup): StoryLine[] {
  const all = [...g.rows].reverse().flatMap((r) => storyOf(r));
  const out: StoryLine[] = [];
  for (const l of all) {
    const prev = l.field && (l.kind === 'status' || l.kind === 'field') ? out.find((x) => x.field === l.field && (x.kind === 'status' || x.kind === 'field')) : undefined;
    if (prev) { prev.after = l.after; prev.text = `${prev.field}: ${prev.before} → ${prev.after}`; continue; }
    if (!out.some((x) => x.text === l.text)) out.push({ ...l });
  }
  return out.filter((l) => !(l.before !== undefined && l.before === l.after));
}

/** as plain text lines */
export function describeGroup(g: ChangeGroup, max = 8): string[] {
  return cap(groupStory(g).map((l) => l.text), max);
}

/** money in a line, for showing it bold: "Rs 5,000" */
export const moneyIn = (text: string) => text.match(/Rs\s?[\d,]+(\.\d+)?/)?.[0];

export { fieldLabel, showValue };
