import type { Booking, Customer, Driver, Inquiry, Owner, Vehicle } from '../types';
import { bookingNo } from './bookingRecord';

/*
 * The search bar at the top of every page (components/layout/GlobalSearch.tsx).
 * It finds:
 *   • settings: wherever they live (Settings, Permissions, Company accounts, Website…), opened at that spot
 *   • pages:    every page in the sidebar
 *   • records:  bookings, vehicles, customers, owners, drivers, inquiries — by name, phone, number, NIC
 * Only what the signed-in user may open is shown (the same rule as the sidebar: lib/access.ts).
 *
 * A setting's `to` may carry  ?tab=…  (the page opens on that tab) and  #id  (the page scrolls to that
 * element and highlights it: App.tsx → useScrollToHash).
 */

export interface SettingEntry {
  title: string;
  /** where it is, in words: "Settings → Messaging & security" */
  where: string;
  to: string;
  /** other words people may type for it */
  keywords: string;
  adminOnly?: boolean;
}

export const SETTINGS: SettingEntry[] = [
  // Settings page
  { title: 'SMS sending on / off', where: 'Settings → Messaging & security', to: '/settings#set-sms', adminOnly: true,
    keywords: 'sms text messages send stop pause turn off enable disable text.lk gateway' },
  { title: 'Show bookings and rental amounts to owners', where: 'Settings → Messaging & security', to: '/settings#set-owner-amounts', adminOnly: true,
    keywords: 'owner portal privacy hide amounts money rent payout visible owners see' },
  { title: 'Move old logins', where: 'Settings → Messaging & security', to: '/settings#set-legacy-logins', adminOnly: true,
    keywords: 'legacy logins owners passwords migrate secure temporary password' },
  { title: 'My password', where: 'Settings', to: '/settings#set-password',
    keywords: 'change password reset login security my account' },
  { title: 'Owner logins (user profiles)', where: 'Settings → Owner user profiles', to: '/settings#set-owner-logins', adminOnly: true,
    keywords: 'create login owner account username profile portal access' },
  { title: 'Records before a date (older records)', where: 'Settings → Data management', to: '/settings#set-older-records', adminOnly: true,
    keywords: 'old bookings history start date cut off hide older records since' },
  { title: 'Add a past (manual) booking', where: 'Settings → Data management', to: '/settings#set-data',
    keywords: 'manual booking old past record previous history add' },
  { title: 'Recalculate statistics', where: 'Settings → Data management', to: '/settings#set-data',
    keywords: 'recompute totals earnings statistics fix numbers' },
  // design / wording
  { title: 'Agreement design', where: 'Settings → Documents', to: '/agreement-design',
    keywords: 'rental agreement printed layout logo design form template' },
  { title: 'Agreement documents (owners, drivers, renters)', where: 'Settings → Documents', to: '/agreement-documents',
    keywords: 'word docx agreement owner driver renter customer contract edit wording print' },
  { title: 'Invoice design', where: 'Settings → Documents', to: '/invoice-design',
    keywords: 'invoice receipt bill printed layout logo design template' },
  { title: 'Documents (agreements, invoices, receipts)', where: 'Settings → Documents', to: '/settings#set-documents',
    keywords: 'documents design templates agreement invoice receipt confirmation print pdf' },
  { title: 'Booking confirmation design', where: 'Settings → Documents', to: '/invoice-design?case=confirmation',
    keywords: 'booking confirmation advance receipt design template' },
  { title: 'Payment receipts (advance, handover, final)', where: 'Settings → Documents', to: '/settings#set-documents',
    keywords: 'payment receipt advance handover final deposit sample preview' },
  { title: 'SMS templates (wording of the texts)', where: 'SMS templates', to: '/sms-templates',
    keywords: 'sms text message wording template brand reminder confirmation edit' },
  { title: 'e-Agreement wording', where: 'e-Agreements', to: '/agreements',
    keywords: 'e-agreement booking agreement terms wording online sign policy' },
  // permissions
  { title: 'Team logins and job roles', where: 'Permissions → Team', to: '/permissions?tab=team', adminOnly: true,
    keywords: 'staff employee user login role job permissions access ops finance fleet abilities toggle reset password' },
  { title: 'Owner permissions', where: 'Permissions → Vehicle owners', to: '/permissions?tab=owners', adminOnly: true,
    keywords: 'owner permissions access what owners can see do portal' },
  // company accounts
  { title: 'Bank and cash accounts', where: 'Company accounts → Accounts', to: '/accounts?tab=accounts#set-accounts',
    keywords: 'bank account cash box opening balance add account' },
  { title: 'Usual account for each payment method', where: 'Company accounts → Accounts → Settings', to: '/accounts?tab=accounts#set-finance',
    keywords: 'payment method default account cash bank card online' },
  { title: 'Expense approval limit', where: 'Company accounts → Accounts → Settings', to: '/accounts?tab=accounts#set-finance',
    keywords: 'approval limit approve expenses brian amount over' },
  { title: 'Move money between accounts', where: 'Company accounts → Accounts', to: '/accounts?tab=accounts#set-transfer',
    keywords: 'transfer bank cash deposit withdraw move money' },
  { title: 'Month close', where: 'Company accounts → Month close', to: '/accounts?tab=months',
    keywords: 'close month lock accountant reopen period' },
  // website, messaging
  { title: 'Vehicles on the website', where: 'Website', to: '/website', adminOnly: true,
    keywords: 'website landing page homepage vehicles shown order public site' },
  { title: 'Wedding cars on the website', where: 'Website', to: '/website', adminOnly: true,
    keywords: 'wedding cars website decoration' },
  { title: 'WhatsApp setup', where: 'WhatsApp setup', to: '/whatsapp-setup', adminOnly: true,
    keywords: 'whatsapp connect number business api' },
  { title: 'WhatsApp templates', where: 'WhatsApp templates', to: '/whatsapp-templates', adminOnly: true,
    keywords: 'whatsapp message templates approved' },
  // per vehicle
  { title: 'Extra km rate and km included per day', where: 'Vehicles → a vehicle → Edit', to: '/vehicles',
    keywords: 'extra km mileage rate included km per day limit kilometre' },
  { title: "How the owner is paid (commission per car)", where: 'Vehicles → a vehicle → Edit', to: '/vehicles',
    keywords: 'commission owner share percent fixed amount per day terms payout car' },
  // admin tools
  { title: 'App errors', where: 'Admin → App errors', to: '/errors', adminOnly: true,
    keywords: 'errors crash bugs problems not saved' },
  { title: 'Undo changes', where: 'Admin → Undo changes', to: '/changes', adminOnly: true,
    keywords: 'undo change log history revert audit who changed' },
  { title: 'Driver pay owed', where: 'Drivers', to: '/drivers',
    keywords: 'driver pay fee delivery airport owed paid' },
];

export interface PageEntry { to: string; label: string; group: string }

export type ResultKind = 'setting' | 'page' | 'booking' | 'vehicle' | 'customer' | 'owner' | 'driver' | 'inquiry';
export interface SearchResult { kind: ResultKind; title: string; sub: string; to: string; score: number }

export interface SearchData {
  pages: PageEntry[];
  bookings: Booking[]; vehicles: Vehicle[]; customers: Customer[]; owners: Owner[]; drivers: Driver[]; inquiries: Inquiry[];
  /** may this user open the page? (lib/access.ts canOpen) */
  canOpen: (path: string) => boolean;
  isAdmin: boolean;
}

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
const digits = (s?: string) => (s ?? '').replace(/\D/g, '');
/** the page a link opens, for the access check: '/accounts?tab=x#y' → '/accounts' */
const pathOf = (to: string) => to.replace(/[?#].*$/, '') || '/';

/**
 * How well `q` matches: every word must be found somewhere; a match at the start of the title counts most.
 * 0 = no match.
 */
export function matchScore(q: string, title: string, rest = ''): number {
  const words = norm(q).split(/\s+/).filter(Boolean);
  if (!words.length) return 0;
  const t = norm(title), all = `${t} ${norm(rest)}`;
  if (!words.every((w) => all.includes(w))) return 0;
  let s = 1;
  const full = norm(q).trim();
  if (t === full) s += 100;
  else if (t.startsWith(full)) s += 50;
  else if (t.includes(full)) s += 30;
  words.forEach((w) => { if (t.includes(w)) s += 5; if (new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(t)) s += 3; });
  return s;
}

/** a phone number typed in any form (071 234 5678, +94712345678) matches the same number */
function phoneMatch(q: string, phone?: string) {
  const d = digits(q);
  if (d.length < 6) return false;   // fewer digits match too many numbers (a car number, a year…)
  const p = digits(phone);
  return !!p && (p.includes(d) || p.slice(-9).includes(d.replace(/^94/, '').replace(/^0/, '')));
}

const PER_GROUP = 5;

export function searchAll(q: string, d: SearchData): SearchResult[] {
  const query = q.trim();
  if (query.length < 2) return [];
  const out: SearchResult[] = [];
  const add = (r: SearchResult) => { if (r.score > 0) out.push(r); };
  const top = (list: SearchResult[]) => list.sort((a, b) => b.score - a.score).slice(0, PER_GROUP);

  // settings and pages (a page already listed as a setting isn't listed twice)
  const shown = new Set<string>();
  top(SETTINGS.filter((s) => (!s.adminOnly || d.isAdmin) && d.canOpen(pathOf(s.to)))
    .map((s) => ({ kind: 'setting' as const, title: s.title, sub: s.where, to: s.to, score: matchScore(query, s.title, `${s.where} ${s.keywords} settings setting`) })))
    .forEach((r) => { add(r); if (r.score > 0) shown.add(r.to); });
  top(d.pages.filter((p) => d.canOpen(p.to) && !shown.has(p.to))
    .map((p) => ({ kind: 'page' as const, title: p.label, sub: p.group, to: p.to, score: matchScore(query, p.label, p.group) })))
    .forEach(add);

  // records
  if (d.canOpen('/bookings')) {
    const car = (id: string) => d.vehicles.find((v) => v.id === id);
    top(d.bookings.map((b) => {
      const v = car(b.vehicleId);
      const no = bookingNo(b);
      const s = Math.max(matchScore(query, b.customerName, `${no} ${b.customerNIC ?? ''} ${v?.vehicleNumber ?? ''} ${v?.brand ?? ''} ${v?.model ?? ''} ${b.status}`),
        phoneMatch(query, b.customerPhone) ? 40 : 0, norm(no).includes(norm(query)) ? 60 : 0);
      return { kind: 'booking' as const, title: `${b.customerName} · ${no}`, sub: `${v ? `${v.vehicleNumber} · ` : ''}${b.startDate} → ${b.endDate} · ${b.status}`, to: `/bookings/${b.id}`,
        // newer bookings first when equally good
        score: s ? s + (b.startDate > new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10) ? 2 : 0) : 0 };
    })).forEach(add);
  }
  if (d.canOpen('/vehicles')) {
    top(d.vehicles.map((v) => ({ kind: 'vehicle' as const, title: `${v.brand} ${v.model} · ${v.vehicleNumber}`, sub: v.status, to: `/vehicles?open=${encodeURIComponent(v.id)}`,
      score: Math.max(matchScore(query, `${v.brand} ${v.model} ${v.vehicleNumber}`, ''), digits(query).length >= 3 && digits(v.vehicleNumber).includes(digits(query)) ? 20 : 0) }))).forEach(add);
  }
  if (d.canOpen('/customers')) {
    top(d.customers.map((c) => ({ kind: 'customer' as const, title: c.name, sub: [c.phone, c.nic].filter(Boolean).join(' · '), to: `/customers?q=${encodeURIComponent(c.phone || c.name)}`,
      score: Math.max(matchScore(query, c.name, `${c.nic ?? ''} ${c.email ?? ''}`), phoneMatch(query, c.phone) ? 40 : 0) }))).forEach(add);
  }
  if (d.canOpen('/owners')) {
    top(d.owners.map((o) => ({ kind: 'owner' as const, title: o.name, sub: o.phone, to: `/owners?open=${encodeURIComponent(o.id)}`,
      score: Math.max(matchScore(query, o.name, `${o.nic ?? ''} ${o.email ?? ''}`), phoneMatch(query, o.phone) ? 40 : 0) }))).forEach(add);
  }
  if (d.canOpen('/drivers')) {
    top(d.drivers.map((x) => ({ kind: 'driver' as const, title: x.name, sub: x.phone, to: `/drivers#rec-${x.id}`,
      score: Math.max(matchScore(query, x.name, `${x.licenseNumber ?? ''} ${x.nic ?? ''}`), phoneMatch(query, x.phone) ? 40 : 0) }))).forEach(add);
  }
  if (d.canOpen('/inquiries')) {
    top(d.inquiries.map((i) => ({ kind: 'inquiry' as const, title: i.customerName, sub: `Inquiry · ${i.status}`, to: `/inquiries/${i.id}`,
      score: Math.max(matchScore(query, i.customerName, ''), phoneMatch(query, i.customerPhone) ? 40 : 0) }))).forEach(add);
  }
  return out;
}

/** the groups in the order shown: the group with the best match first (a car number → Vehicles first) */
export function groupOrder(results: SearchResult[]): ResultKind[] {
  const best = (k: ResultKind) => Math.max(0, ...results.filter((r) => r.kind === k).map((r) => r.score));
  return KIND_ORDER.filter((k) => best(k) > 0).sort((a, b) => best(b) - best(a) || KIND_ORDER.indexOf(a) - KIND_ORDER.indexOf(b));
}

export const KIND_ORDER: ResultKind[] = ['setting', 'page', 'booking', 'vehicle', 'customer', 'owner', 'driver', 'inquiry'];
export const KIND_LABEL: Record<ResultKind, string> = {
  setting: 'Settings', page: 'Pages', booking: 'Bookings', vehicle: 'Vehicles', customer: 'Customers', owner: 'Owners', driver: 'Drivers', inquiry: 'Inquiries',
};
