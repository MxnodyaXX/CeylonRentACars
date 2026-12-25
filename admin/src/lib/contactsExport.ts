import { normalizeLkPhone } from './sms';
import type { Booking, Customer } from '../types';

/* Customers' phone numbers as a contacts file for the SMS gateway (Text.lk "Contacts import"):
   two columns, Phone (94XXXXXXXXX) and FirstName. Customers on the Customers page come first; people
   who only appear on bookings are added from those. Each number once. */

export interface ContactOptions {
  /** also people who booked but were never saved on the Customers page */
  fromBookings: boolean;
  /** only customers who agreed to SMS (a customer switched off on the Customers page is left out) */
  optedInOnly: boolean;
  /** leave out customers marked "do not rent" */
  skipDoNotRent: boolean;
}

export interface ContactRow { phone: string; firstName: string }
export interface ContactList { rows: ContactRow[]; badNumbers: string[]; leftOut: number }

const title = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();

/** "D ANURA WETTASINGHE" → "Anura", "W.A. Kamal Perera" → "Kamal", "Nimal" → "Nimal" (initials are skipped) */
export function firstNameOf(name: string): string {
  const words = (name ?? '').replace(/[.]/g, '. ').split(/\s+/).map((w) => w.replace(/[^\p{L}'-]/gu, '')).filter(Boolean);
  const real = words.find((w) => w.length > 2) ?? words.find((w) => w.length > 1) ?? words[0] ?? '';
  return title(real);
}

export function contactList(customers: Customer[], bookings: Booking[], o: ContactOptions): ContactList {
  const seen = new Set<string>();
  const rows: ContactRow[] = [];
  const badNumbers: string[] = [];
  let leftOut = 0;
  // a number switched off (or "do not rent") on the Customers page stays out even if it is on a booking
  const blocked = new Set<string>();
  for (const c of customers) {
    const p = normalizeLkPhone(c.phone);
    if (p && ((o.optedInOnly && c.smsOptIn === false) || (o.skipDoNotRent && c.doNotRent))) blocked.add(p);
  }
  const add = (phone: string, name: string) => {
    const p = normalizeLkPhone(phone);
    if (!p) { if (phone?.trim()) badNumbers.push(`${name || 'No name'}: ${phone}`); return; }
    if (seen.has(p)) return;
    seen.add(p);
    if (blocked.has(p)) { leftOut++; return; }
    rows.push({ phone: p, firstName: firstNameOf(name) });
  };
  customers.forEach((c) => add(c.phone, c.name));
  if (o.fromBookings) {
    [...bookings].filter((b) => !b.personal).sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))
      .forEach((b) => add(b.customerPhone, b.customerName));
  }
  return { rows, badNumbers, leftOut };
}

/** The CSV file: "Phone,FirstName" and one line per number */
export function contactsCsv(rows: ContactRow[]): string {
  const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return ['Phone,FirstName', ...rows.map((r) => `${r.phone},${cell(r.firstName)}`)].join('\r\n') + '\r\n';
}
