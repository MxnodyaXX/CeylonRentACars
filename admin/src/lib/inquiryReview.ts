/* =====================================================================
   Inquiry review helpers (inquiry page): lead temperature, response time,
   things to double-check, customer history, alternatives, message templates.
   ===================================================================== */
import type { Booking, Inquiry, InquiryQuote, Vehicle } from '../types';
import { FollowUp, parseRequest } from './inquiryFollowups';
import { isOutOfUse } from './vehicleStatus';

export type Temperature = 'New' | 'Hot' | 'Warm' | 'Cold';

/** Hot / Warm / Cold from the logged outcomes (list is newest first) */
export function temperatureOf(list: FollowUp[], quote?: InquiryQuote): { level: Temperature; reason: string } {
  if (list.length === 0) return { level: 'New', reason: 'Not contacted yet' };
  const last = list[0];
  const ageDays = (Date.now() - new Date(last.createdAt).getTime()) / 864e5;
  const noAnswers = list.filter((f) => f.outcome === 'No answer').length;
  if (last.outcome === 'Not interested') return { level: 'Cold', reason: 'Customer not interested' };
  if (noAnswers >= 2 && last.outcome === 'No answer') return { level: 'Cold', reason: `${noAnswers} unanswered attempts` };
  if (ageDays > 7) return { level: 'Cold', reason: 'No contact for over a week' };
  if (['Confirmed — ready to book', 'Interested', 'Quote sent'].includes(last.outcome) || quote?.status === 'accepted') {
    return { level: 'Hot', reason: quote?.status === 'accepted' ? 'Quote accepted' : last.outcome };
  }
  return { level: 'Warm', reason: last.outcome };
}

const human = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  return `${Math.floor(h / 24)} days`;
};

/** How quickly the team first responded — or how long the lead has been waiting */
export function responseInfo(createdAt: string, list: FollowUp[]) {
  const created = new Date(createdAt).getTime();
  const first = list.length ? list[list.length - 1] : undefined;
  const ms = (first ? new Date(first.createdAt).getTime() : Date.now()) - created;
  return { contacted: !!first, time: human(ms), late: ms > 2 * 3600000 };
}

/** Pull "HH:mm" and the place out of a request line like "Panadura — https://… · 2026-10-07 00:00" */
export const timeIn = (line?: string) => {
  const m = line?.match(/(\d{2}):(\d{2})\s*$/);
  return m ? [Number(m[1]), Number(m[2])] as const : null;
};
export const placeIn = (line?: string) => (line ?? '').split(' · ')[0].replace(/\s*—\s*https?:\/\/\S+/, '').trim();
export const mapIn = (line?: string) => line?.match(/https?:\/\/\S+/)?.[0];

const VAGUE = /^(sri lanka|ceylon|(western|central|southern|northern|eastern|north western|north central|uva|sabaragamuwa) province|—|-)?$/i;

export interface Flag { level: 'warn' | 'info'; text: string }

/** Things to double-check with the customer before confirming */
export function flagsOf(inq: Inquiry): Flag[] {
  const { fields } = parseRequest(inq.notes);
  const out: Flag[] = [];
  ([['Pickup', fields.Pickup], ['Return', fields.Return]] as const).forEach(([label, line]) => {
    if (!line) return;
    const t = timeIn(line);
    if (t && (t[0] >= 23 || t[0] < 5)) {
      out.push({ level: 'warn', text: `${label} time is ${String(t[0]).padStart(2, '0')}:${String(t[1]).padStart(2, '0')} — late night. Confirm with the customer (12 AM means midnight).` });
    }
    const place = placeIn(line);
    if (VAGUE.test(place)) out.push({ level: 'warn', text: `${label} location "${place || '—'}" is too vague — ask for the exact address or hotel.` });
  });
  if (fields.Type === 'Airport pickup' && !/flight/i.test(fields.Message ?? '')) {
    out.push({ level: 'info', text: 'Airport pickup — ask for the flight number and landing time.' });
  }
  return out;
}

const lastDigits = (p?: string) => (p ?? '').replace(/\D/g, '').slice(-9);

/** Past bookings by the same phone number or email */
export function customerHistory(inq: Inquiry, bookings: Booking[]) {
  const phone = lastDigits(inq.customerPhone);
  const email = parseRequest(inq.notes).fields.Email?.toLowerCase();
  const mine = bookings
    .filter((b) => (phone.length >= 7 && lastDigits(b.customerPhone) === phone) || (!!email && b.customerEmail?.toLowerCase() === email))
    .sort((a, b) => b.startDate.localeCompare(a.startDate));
  const live = mine.filter((b) => b.status !== 'Cancelled');
  const completed = mine.filter((b) => b.status === 'Completed');
  return {
    bookings: mine,
    completed: completed.length,
    spent: completed.reduce((sum, b) => sum + (b.totalAmount || 0), 0),
    outstanding: live.reduce((sum, b) => sum + Math.max(0, (b.totalAmount || 0) - (b.paidAmount || 0)), 0),
    deductions: mine.filter((b) => (b.depositDeduction ?? 0) > 0),
  };
}

/** The requested vehicle, whether it's free, and similar vehicles free for the dates */
export function alternativesFor(
  inq: Inquiry, vehicles: Vehicle[],
  isAvailable: (id: string, start: string, end: string) => boolean,
) {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
  const requested = vehicles.find((v) => v.id === inq.vehicleId)
    ?? vehicles.find((v) => norm(inq.requestedVehicle).includes(norm(`${v.brand} ${v.model}`)));
  if (!inq.startDate || !inq.endDate) return { requested, requestedFree: null as boolean | null, list: [] as Vehicle[] };
  const requestedFree = requested ? isAvailable(requested.id, inq.startDate, inq.endDate) : null;
  const seats = requested?.seats ?? 0;
  const price = requested?.dailyRent ?? 0;
  const list = vehicles
    .filter((v) => v.id !== requested?.id && !isOutOfUse(v.status))
    .filter((v) => (v.seats ?? 0) >= seats && (!price || Math.abs(v.dailyRent - price) <= price * 0.5))
    .filter((v) => isAvailable(v.id, inq.startDate, inq.endDate))
    .sort((a, b) => Math.abs(a.dailyRent - price) - Math.abs(b.dailyRent - price))
    .slice(0, 4);
  return { requested, requestedFree, list };
}

/** Rental days between the requested dates (minimum 1) */
export const daysBetween = (start?: string, end?: string) =>
  start && end ? Math.max(1, Math.round((new Date(end + 'T00:00').getTime() - new Date(start + 'T00:00').getTime()) / 864e5)) : 1;

export const rs = (n: number) => `Rs ${Math.round(n).toLocaleString('en-LK')}`;

export const prettyDate = (d?: string) =>
  d ? new Date(d.length === 10 ? d + 'T00:00' : d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';

/** Public website link that opens a vehicle's details (photos, specs, reviews) */
const WEBSITE_URL = ((import.meta.env.VITE_WEBSITE_URL as string | undefined) ?? 'http://localhost:5173').replace(/\/$/, '');
export const vehicleLink = (id: string) => `${WEBSITE_URL}/vehicles?vehicle=${encodeURIComponent(id)}`;

/** Random secret for an inquiry's alternatives link — reuse inq.altToken when it already has one */
export const newAltToken = () => {
  const b = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_');
};

/** One personal page listing all suggested vehicles, with an apology and the customer's dates */
export function alternativesLink(inq: Inquiry, alternatives: Vehicle[], ref?: string) {
  const q = new URLSearchParams({
    ids: alternatives.map((v) => v.id).join(','),
    i: inq.id,                                             // links the customer's choice back to this inquiry
    ...(inq.altToken ? { t: inq.altToken } : {}),          // proves the choice comes from this link
    req: inq.requestedVehicle.replace(/\s*\(.*\)$/, ''),     // without the plate number
    n: inq.customerName.trim().split(' ')[0],
    ...(inq.startDate ? { from: inq.startDate } : {}),
    ...(inq.endDate ? { to: inq.endDate } : {}),
    ...(ref ? { ref } : {}),
  });
  return `${WEBSITE_URL}/alternatives?${q.toString()}`;
}

const SIGN = (staff: string) => ['', 'Kind regards,', staff, '*Ceylon Rent A Cars*', '📞 077 972 6761'];

/**
 * One-click WhatsApp / email templates (*bold* renders bold in WhatsApp), in the order staff use them:
 * Greeting → Quotation → Personal information → Booking confirmation. "Vehicle not available" offers alternatives.
 */
export function templates(inq: Inquiry, staff: string, alternatives: Vehicle[] = [], requested?: Vehicle) {
  const first = inq.customerName.trim().split(' ')[0];
  const req = parseRequest(inq.notes);
  const ref = req.reference;
  const c = inq.consultation;
  const start = (c?.pickupAt ?? inq.startDate ?? '').slice(0, 10), end = (c?.returnAt ?? inq.endDate ?? '').slice(0, 10);
  const dates = start && end ? `${prettyDate(start)} – ${prettyDate(end)}` : '';
  const days = start && end ? daysBetween(start, end) : 0;
  const vehicle = inq.requestedVehicle.replace(/\s*\(.*\)$/, '');
  const open = (line: string) => [`Dear ${first},`, '', line, ''];
  const at = (iso?: string) => (iso && iso.length >= 16 ? ` at ${iso.slice(11, 16)}` : '');
  const pickup = c?.pickupLocation ? `${c.pickupLocation}${at(c.pickupAt)}` : req.fields.Pickup ? placeIn(req.fields.Pickup) : '';
  const ret = c?.differentReturn && c.returnLocation ? `${c.returnLocation}${at(c.returnAt)}` : req.fields.Return ? placeIn(req.fields.Return) : pickup;

  // Price: the agreed terms, else the quote, else the car's daily rate
  const agreed = c?.agreement && (!inq.vehicleId || c.agreement.vehicleId === inq.vehicleId) ? c.agreement : undefined;
  const rate = inq.quote?.dailyRate ?? (requested ? requested.webPrice ?? requested.dailyRent : 0);
  const qDays = inq.quote?.days ?? days;
  const total = agreed?.total ?? inq.quote?.total ?? rate * qDays;
  const deposit = agreed?.depositAmount ?? inq.quote?.deposit ?? 0;
  const advance = agreed?.advanceAmount ?? 0;

  return [
    {
      id: 'greeting', label: 'Greeting',
      text: [...open(`Greetings from *Ceylon Rent A Cars*! 🙏 Thank you for your ${ref ? `booking request (*${ref}*)` : 'inquiry'}.`),
        `🚗 *Vehicle:* ${vehicle}`, ...(dates ? [`📅 *Dates:* ${dates}`] : []), '',
        `My name is ${staff} and I will be helping you with your booking. Is this a good time to talk, or when can I call you?`,
        ...SIGN(staff)].join('\n'),
    },
    {
      id: 'quotation', label: 'Quotation',
      text: [...open(`Here is the quotation for your trip${ref ? ` (*${ref}*)` : ''}:`),
        `🚗 *Vehicle:* ${vehicle}`,
        ...(dates ? [`📅 *Dates:* ${dates}${qDays ? ` (${qDays} ${qDays === 1 ? 'day' : 'days'})` : ''}`] : []),
        ...(pickup ? [`📍 *Pickup:* ${pickup}`] : []),
        '',
        ...(rate && qDays ? [`• Rental: ${rs(rate)} × ${qDays} ${qDays === 1 ? 'day' : 'days'} = ${rs(rate * qDays)}`] : []),
        ...(inq.quote?.extras ?? []).filter((e) => e.amount).map((e) => `• ${e.label}: ${rs(e.amount)}`),
        ...(inq.quote?.discount ? [`• Discount: −${rs(inq.quote.discount)}`] : []),
        ...(requested?.includedKmPerDay ? [`• ${requested.includedKmPerDay} km per day included${requested.extraKmRate ? `, extra km ${rs(requested.extraKmRate)}/km` : ''}`] : []),
        '',
        `💰 *Total: ${total ? rs(total) : 'Rs ________'}*`,
        `🔒 *Refundable deposit:* ${deposit ? rs(deposit) : 'Rs ________'}`,
        '',
        'Reply *YES* to go ahead and we will reserve the vehicle for you.',
        ...SIGN(staff)].join('\n'),
    },
    {
      id: 'details', label: 'Personal information',
      text: [...open('To prepare your rental agreement, please send us the following:'),
        '1️⃣ Your *full name* (as on your NIC / passport)',
        '2️⃣ *NIC number* or *passport number*',
        '3️⃣ A photo of your *driving licence* (front and back)',
        '4️⃣ *International Driving Permit* (if your licence is not Sri Lankan)',
        '5️⃣ Your *address* in Sri Lanka (home or hotel)',
        '6️⃣ An *emergency contact* name and number',
        ...(/airport/i.test(pickup) ? ['7️⃣ Your *flight number* and arrival time'] : []),
        '', 'Your details are only used for the rental agreement.', ...SIGN(staff)].join('\n'),
    },
    {
      id: 'booked', label: 'Booking confirmation',
      text: [...open(`Your booking is *confirmed*. ✅${ref ? ` Reference: *${ref}*` : ''}`),
        `🚗 *Vehicle:* ${vehicle}`,
        ...(dates ? [`📅 *Dates:* ${dates}`] : []),
        ...(pickup ? [`📍 *Pickup:* ${pickup}`] : []),
        ...(ret && ret !== pickup ? [`📍 *Return:* ${ret}`] : []),
        '',
        ...(total ? [`💰 *Total:* ${rs(total)}`] : []),
        ...(advance ? [`✔️ *Advance paid:* ${rs(advance)}`, `💵 *Balance:* ${rs(Math.max(0, total - advance))}${agreed?.balanceDue ? ` (${agreed.balanceDue.toLowerCase()})` : ''}`] : []),
        ...(deposit ? [`🔒 *Refundable deposit:* ${rs(deposit)}`] : []),
        '',
        'Please bring your driving licence and NIC / passport at pickup. We will call you the day before to confirm the time.',
        'Thank you for choosing us — have a safe trip! 🚗',
        ...SIGN(staff)].join('\n'),
    },
    {
      id: 'alternatives', label: 'Vehicle not available',
      text: [...open(`We're sorry — the *${vehicle}* is not available${dates ? ` for ${dates}` : ''}. We have picked similar vehicles that are free for your trip:`),
        ...(alternatives.length
          ? [
              ...alternatives.map((v) => `• *${v.brand} ${v.model}* (${v.year}) — from ${rs(v.webPrice ?? v.dailyRent)}/day`),
              '',
              '👉 *See them all with photos & book:*',
              alternativesLink(inq, alternatives, ref),
            ]
          : ['• Please tell us your preferred vehicle type and we will find the best match.']),
        '', 'Would any of these work for you?', ...SIGN(staff)].join('\n'),
    },
  ];
}

/** Quote → WhatsApp / email text */
export function quoteMessage(inq: Inquiry, q: InquiryQuote, staff: string) {
  const first = inq.customerName.trim().split(' ')[0];
  const ref = parseRequest(inq.notes).reference;
  const dates = inq.startDate && inq.endDate ? `${prettyDate(inq.startDate)} – ${prettyDate(inq.endDate)}` : '';
  return [
    `Dear ${first},`, '',
    `Here is your quote${ref ? ` for booking request *${ref}*` : ''}:`, '',
    `🚗 *Vehicle:* ${inq.requestedVehicle}`,
    ...(dates ? [`📅 *Dates:* ${dates} (${q.days} ${q.days === 1 ? 'day' : 'days'})`] : []),
    '',
    `• Rental: ${rs(q.dailyRate)} × ${q.days} days = ${rs(q.dailyRate * q.days)}`,
    ...q.extras.filter((e) => e.amount).map((e) => `• ${e.label}: ${rs(e.amount)}`),
    ...(q.discount ? [`• Discount: −${rs(q.discount)}`] : []),
    '',
    `💰 *Total: ${rs(q.total)}*`,
    `🔒 *Refundable deposit:* ${rs(q.deposit)}`,
    '',
    'Reply *YES* to confirm and we will send the payment details.',
    ...SIGN(staff),
  ].join('\n');
}

/** The qualification checklist: "can we actually serve this booking?" */
export const CHECKLIST = [
  { id: 'available', label: 'Vehicle available for the dates', hint: 'Double-checked against the bookings calendar' },
  { id: 'licence', label: 'Licence checked', hint: 'Self-drive: licence + International Driving Permit, or local permit arranged' },
  { id: 'fits', label: 'Passengers & luggage fit the vehicle', hint: 'Number of people, bags, child seats' },
  { id: 'locations', label: 'Pickup & return confirmed', hint: 'Exact address / hotel — flight number for airport pickups' },
  { id: 'price', label: 'Price & deposit agreed', hint: 'Quote sent and accepted by the customer' },
] as const;
