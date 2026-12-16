/* =====================================================================
   Fields in the agreement documents (Settings → Agreement documents).

   In the editor a field is a small chip — e.g. [Owner full name] — put where the blank is.
   "Fill in" picks the record (a vehicle and its owner / a driver / a booking): every chip is replaced
   by that record's value, the rest can be typed in, and the ready agreement is printed or downloaded.

   Fields the system doesn't keep (chassis no., engine no., …) are "fill-in" fields: key ask:<name>,
   typed in when filling. In the saved HTML a field is <span data-field="key" data-label="label">label</span>.
   ===================================================================== */
import type { Booking, Driver, Owner, PartnerApplication, Vehicle } from '../types';
import type { AgreementKind } from './agreementDocs';
import { BANK_GROUP, FIELDS as BOOKING_FIELDS, INVOICE_GROUP, agreementValues } from './agreementTemplate';

export interface DocField { key: string; label: string; group: string }

const COMMON: DocField[] = [
  { key: 'agreementNo', label: 'Agreement reference no.', group: 'Agreement' },
  { key: 'agreementDate', label: 'Agreement date (today)', group: 'Agreement' },
  { key: 'startDate', label: 'Commencement date', group: 'Agreement' },
  { key: 'companyRep', label: 'Signing for the company (name)', group: 'Agreement' },
  { key: 'companyRepRole', label: 'Signing for the company (designation)', group: 'Agreement' },
];

const OWNER: DocField[] = [
  { key: 'ownerName', label: 'Owner full name', group: 'Owner' },
  { key: 'ownerNic', label: 'Owner NIC / passport no.', group: 'Owner' },
  { key: 'ownerAddress', label: 'Owner permanent address', group: 'Owner' },
  { key: 'ownerPhone', label: 'Owner contact number', group: 'Owner' },
  { key: 'ownerEmail', label: 'Owner email', group: 'Owner' },
  { key: 'bankHolder', label: 'Bank — account holder', group: 'Owner bank' },
  { key: 'bankName', label: 'Bank — bank name', group: 'Owner bank' },
  { key: 'bankAccount', label: 'Bank — account number', group: 'Owner bank' },
  { key: 'bankBranch', label: 'Bank — branch', group: 'Owner bank' },
  { key: 'vehicleNo', label: 'Vehicle reg. number', group: 'Vehicle' },
  { key: 'make', label: 'Vehicle make', group: 'Vehicle' },
  { key: 'model', label: 'Vehicle model', group: 'Vehicle' },
  { key: 'year', label: 'Year of manufacture (YOM)', group: 'Vehicle' },
  { key: 'colour', label: 'Colour', group: 'Vehicle' },
  { key: 'fuelType', label: 'Fuel type', group: 'Vehicle' },
  { key: 'transmission', label: 'Transmission type', group: 'Vehicle' },
  { key: 'seats', label: 'Seats', group: 'Vehicle' },
  { key: 'mileage', label: 'Mileage (km)', group: 'Vehicle' },
  { key: 'insuranceCompany', label: 'Insurance company', group: 'Vehicle' },
  { key: 'insurancePolicy', label: 'Insurance policy number', group: 'Vehicle' },
  { key: 'insuranceExpiry', label: 'Insurance expiry date', group: 'Vehicle' },
  { key: 'dailyRate', label: 'Owner daily rate (LKR)', group: 'Money' },
  { key: 'monthlyRate', label: 'Owner monthly rate (LKR)', group: 'Money' },
  { key: 'commission', label: 'Company commission', group: 'Money' },
];

const DRIVER: DocField[] = [
  { key: 'driverName', label: 'Driver full name', group: 'Driver' },
  { key: 'driverNic', label: 'Driver NIC / passport no.', group: 'Driver' },
  { key: 'driverAddress', label: 'Driver permanent address', group: 'Driver' },
  { key: 'driverPhone', label: 'Driver contact number', group: 'Driver' },
  { key: 'licenceNo', label: 'Driving licence number', group: 'Driver' },
  { key: 'licenceExpiry', label: 'Driving licence expiry', group: 'Driver' },
  { key: 'licenceNoExpiry', label: 'Driving licence number / expiry', group: 'Driver' },
  { key: 'driverDailyRate', label: 'Driver daily rate (LKR)', group: 'Driver' },
  { key: 'joinedDate', label: 'Joined date', group: 'Driver' },
];

/** a renter agreement can use every booking field the e-agreement uses (not the invoice-only ones) */
const RENTER: DocField[] = BOOKING_FIELDS.filter((f) => f.group !== INVOICE_GROUP && f.group !== BANK_GROUP && f.key !== 'chargeBreakdown').map((f) => ({ key: f.key, label: f.label, group: f.group }));

export const fieldsFor = (kind: AgreementKind): DocField[] =>
  [...COMMON, ...(kind === 'owner' ? OWNER : kind === 'driver' ? DRIVER : RENTER.filter((f) => !COMMON.some((c) => c.key === f.key)))];

/** a fill-in field (the system doesn't keep it): typed in each time */
export const askKey = (label: string) => `ask:${label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)}`;
export const isAsk = (key: string) => key.startsWith('ask:');

/* ── Values ─────────────────────────────────────────────────────────── */
const dNice = (d?: string) => (d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const num = (n?: number | null) => (n || n === 0 ? Math.round(n).toLocaleString('en-LK') : '');
/** today's date here (not UTC: before 5.30 am in Sri Lanka UTC is still yesterday) */
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const year = () => new Date().getFullYear();

function common(ref: string, staff: string): Record<string, string> {
  return { agreementNo: ref, agreementDate: dNice(today()), startDate: dNice(today()), companyRep: staff, companyRepRole: '' };
}

/** The company's share of each rental, as words */
export function commissionText(v: Vehicle, o?: Owner): string {
  if (v.ownerTerms?.type === 'fixed') return `Fixed amount LKR ${num(v.ownerTerms.amount)} ${v.ownerTerms.schedule === 'monthly' ? 'a month' : 'for the term'} to the owner`;
  const s = v.ownerShare;
  if (s) {
    if (s.type === 'percent') return `${s.value}%`;
    if (s.type === 'percent_min') return `${s.value}% (at least LKR ${num(s.min)})`;
    if (s.type === 'per_day') return `LKR ${num(s.value)} per rental day`;
    if (s.type === 'fixed') return `LKR ${num(s.value)} per rental`;
  }
  return o?.commissionRate ? `${o.commissionRate}%` : '';
}

export function ownerValues(v: Vehicle, o: Owner | undefined, staff: string, app?: PartnerApplication): Record<string, string> {
  const monthly = v.ownerTerms?.type === 'fixed' && v.ownerTerms.schedule === 'monthly' ? v.ownerTerms.amount : app?.agreedMonthly ?? app?.firstCall?.agreedMonthly;
  return {
    ...common(`CRC/OA/${v.vehicleNumber.replace(/\s+/g, '')}/${year()}`, staff),
    ownerName: o?.name ?? app?.name ?? '',
    ownerNic: o?.nic ?? app?.nic ?? '',
    ownerAddress: o?.address ?? app?.address ?? '',
    ownerPhone: o?.phone ?? '',
    ownerEmail: o?.email ?? app?.email ?? '',
    bankHolder: o?.accountHolderName ?? '',
    bankName: o?.bankName ?? '',
    bankAccount: o?.accountNumber ?? '',
    bankBranch: o?.branchName ?? '',
    vehicleNo: v.vehicleNumber,
    make: v.brand,
    model: v.model,
    year: v.year ? String(v.year) : '',
    colour: v.color ?? '',
    fuelType: v.fuelType ?? '',
    transmission: v.transmission ?? '',
    seats: v.seats ? String(v.seats) : '',
    mileage: num(v.mileage),
    insuranceCompany: v.insurance?.provider ?? '',
    insurancePolicy: v.insurance?.policyNumber ?? '',
    insuranceExpiry: dNice(v.insurance?.expiryDate),
    dailyRate: num(app?.agreedDaily ?? app?.firstCall?.agreedDaily ?? v.dailyRent),
    monthlyRate: num(monthly),
    commission: commissionText(v, o),
  };
}

export function driverValues(d: Driver, staff: string): Record<string, string> {
  return {
    ...common(`CRC/DA/${d.id.slice(-6).toUpperCase()}/${year()}`, staff),
    driverName: d.name,
    driverNic: d.nic ?? '',
    driverAddress: d.address ?? '',
    driverPhone: d.phone,
    licenceNo: d.licenseNumber ?? '',
    licenceExpiry: dNice(d.licenseExpiry),
    licenceNoExpiry: [d.licenseNumber, dNice(d.licenseExpiry)].filter(Boolean).join(' / '),
    driverDailyRate: num(d.dailyRate),
    joinedDate: dNice(d.joinedAt),
  };
}

export function renterValues(b: Booking, v: Vehicle | undefined, staff: string, extra: { owner?: Owner; driverName?: string }): Record<string, string> {
  const all = agreementValues(b, v, { ...extra, staff });
  return { ...all, ...common(all.agreementNo, staff), startDate: dNice(b.startDate) };
}

/* ── The document ───────────────────────────────────────────────────── */
/** Every field the document uses, in the order they appear (each once) */
export function fieldsIn(html: string, kind: AgreementKind): DocField[] {
  const known = new Map(fieldsFor(kind).map((f) => [f.key, f]));
  const out = new Map<string, DocField>();
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll<HTMLElement>('span[data-field]').forEach((el) => {
    const key = el.dataset.field!;
    if (!out.has(key)) out.set(key, known.get(key) ?? { key, label: el.dataset.label || el.textContent || key, group: isAsk(key) ? 'Fill in by hand' : 'Other' });
  });
  return [...out.values()];
}

export const BLANK = '..................................';

/** how wide a dotted line of n dots is (a dot in Arial is about .28em) */
export const lineWidth = (dots: number) => `${(dots * 0.28).toFixed(1)}em`;

/** The document with every field replaced by its value (an empty one stays a dotted line to write on) */
export function fillHtml(html: string, values: Record<string, string>): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  doc.querySelectorAll<HTMLElement>('span[data-field]').forEach((el) => {
    const v = (values[el.dataset.field!] ?? '').trim();
    const onLine = el.dataset.line === '1', dots = Number(el.dataset.width) || 0;
    const span = doc.createElement('span');
    // bold / italic / colour are around the field, so the value keeps them
    if (!v) { span.className = 'blank'; span.textContent = onLine && dots ? '.'.repeat(dots) : BLANK; }
    else {
      if (onLine) { span.className = 'on-line'; if (dots) span.style.minWidth = lineWidth(dots); }   // written on the dotted line
      v.split('\n').forEach((line, i) => { if (i) span.appendChild(doc.createElement('br')); span.appendChild(doc.createTextNode(line)); });
    }
    el.replaceWith(span);
  });
  return doc.body.innerHTML;
}
