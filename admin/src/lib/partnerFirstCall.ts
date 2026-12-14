/* =====================================================================
   How a vehicle owner's application moves through the team:
     1. First call — the marketing manager calls the owner, explains how we work and notes how
        they responded. "Interested" is the OK that hands it to the consultation.
     2. Consultation — a team member goes through the questions with the owner one by one
        (OwnerCall.tsx, lib/partnerVerification.ts) and checks their details.
     3. Documents — a WhatsApp message to the owner asks for the NIC, documents and photos still missing.
     4. Review — inspection, then an admin approves or declines.
   Saved on partner_applications.first_call (security/42_partner_first_call.sql).
   ===================================================================== */
import type { PartnerApplication, PartnerDocKind } from '../types';

export const FIRST_CALL_RESULTS = ['Interested', 'Thinking — call back', 'Not interested', 'No answer'] as const;
export type FirstCallResult = typeof FIRST_CALL_RESULTS[number];

export interface FirstCallEntry { at: string; by: string; result: FirstCallResult; note?: string; callBackOn?: string }
export interface FirstCall {
  calls: FirstCallEntry[];
  /** the points that were explained to the owner (TALKING_POINTS ids) */
  explained: string[];
  /** set by "Interested" (go ahead) or "Not interested" (closes the application) */
  decision?: 'Interested' | 'Not interested';
  /** how the owner responded, in the caller's words */
  response?: string;
  decidedAt?: string;
  decidedBy?: string;
  /** who takes the consultation */
  handTo?: string;
  /** the price the first call talked the owner into (the owner's asking price is only where it starts) */
  agreedDaily?: number;
  agreedMonthly?: number;
  /** how the price was agreed, e.g. "asked 10,000 — agreed 8,000 for long rentals" */
  priceNote?: string;
  /** every time the agreed price was set or changed */
  priceHistory?: { at: string; by: string; daily: number; monthly: number; note?: string }[];
}

const rsText = (n: number) => `Rs ${Math.round(n).toLocaleString('en-LK')}`;
/** "Rs 8,000 a day and Rs 200,000 a month" — the price agreed on the first call */
export function agreedPriceText(a: PartnerApplication): string {
  const f = a.firstCall;
  if (!f?.agreedDaily && !f?.agreedMonthly) return '';
  return [f.agreedDaily && `${rsText(f.agreedDaily)} a day`, f.agreedMonthly && `${rsText(f.agreedMonthly)} a month`].filter(Boolean).join(' and ');
}
export const emptyFirstCall = (): FirstCall => ({ calls: [], explained: [] });

/** What the first call explains about working with us */
export const TALKING_POINTS: { id: string; title: string; text: string }[] = [
  { id: 'how', title: 'How it works', text: 'We rent the car to checked customers (self-drive or with our driver) and handle the bookings, payments, deliveries and returns.' },
  { id: 'checks', title: 'Customer checks', text: 'Every customer\'s NIC / passport and driving licence is checked, and the car\'s condition is recorded with photos at every pickup and return.' },
  { id: 'money', title: 'Payments', text: 'The owner gets the agreed rental price minus our commission after each completed rental, and has their own login to see bookings and payouts.' },
  { id: 'price', title: 'The price', text: 'Agree a daily and a monthly price that customers will pay — explain what similar cars rent for and that a fair price keeps the car booked.' },
  { id: 'insurance', title: 'Insurance & damage', text: 'The car needs insurance that covers rental use. Damage during a rental is claimed from the customer and the insurance — we help with the claim.' },
  { id: 'steps', title: 'Next steps', text: 'Our team calls back to take the details, asks for the NIC, documents and photos on WhatsApp, inspects the car, and then we sign the agreement.' },
];

/** Did the owner confirm the first call's price on the consultation? '' when nothing to confirm (no agreed price yet) */
export function priceConfirm(a: PartnerApplication): '' | 'yes' | 'no' | 'ask' {
  if (!a.firstCall?.agreedDaily || !a.verification?.startedAt) return '';
  const v = a.verification.answers.priceAgreed?.value;
  return v === 'Yes' ? 'yes' : v === 'No' ? 'no' : 'ask';
}

/** The legacy flow had no first call: a consultation already started counts as the OK */
export const firstCallOk = (a: PartnerApplication) => a.firstCall?.decision === 'Interested' || !!a.verification?.startedAt;

export type PartnerStage = 'call' | 'consult' | 'info' | 'review' | 'approved' | 'closed';

/** Where an application is in the flow (the tabs on the Partner applications page) */
export function stageOf(a: PartnerApplication): PartnerStage {
  if (a.status === 'Approved') return 'approved';
  if (a.status === 'Rejected' || a.status === 'Withdrawn') return 'closed';
  if (a.status === 'Needs info') return 'info';
  if (!firstCallOk(a)) return 'call';
  // the price: the owner said no on the consultation → back to the first call; a new price → the owner confirms it again
  const price = priceConfirm(a);
  if (price === 'no') return 'call';
  if (price === 'ask' && a.verification?.finishedAt) return 'consult';
  // the consultation, and asking for the documents straight after it
  if (!a.verification?.finishedAt) return 'consult';
  if (!a.verification.docsRequest && missingDocs(a).length) return 'consult';
  return 'review';
}

export const DOC_ASK: Record<PartnerDocKind, string> = {
  nicFront: 'NIC — front side', nicBack: 'NIC — back side', cr: 'Vehicle registration book (CR) — the owner\'s page',
  revenueLicence: 'Revenue licence', insurance: 'Insurance certificate',
};
const DOC_ORDER: PartnerDocKind[] = ['nicFront', 'nicBack', 'cr', 'revenueLicence', 'insurance'];
export const PHOTOS_NEEDED = 6;

/** Documents and photos still to come from the owner */
export function missingDocs(a: PartnerApplication): string[] {
  const out = DOC_ORDER.filter((k) => !a.documents[k]).map((k) => DOC_ASK[k]);
  if (a.photos.length < PHOTOS_NEEDED) {
    out.push(a.photos.length
      ? `${PHOTOS_NEEDED - a.photos.length} more vehicle photos (front, back, both sides, inside and the dashboard with the mileage)`
      : 'Vehicle photos — front, back, both sides, inside and the dashboard with the mileage');
  }
  return out;
}

/** The WhatsApp message that asks the owner for what is missing */
export function docsRequestText(a: PartnerApplication, site: string): string {
  const first = a.name.trim().split(/\s+/)[0] || a.name;
  const items = missingDocs(a);
  return [
    `Hi ${first}, thank you for talking with us about listing your ${a.brand} ${a.model} (${a.vehicleNumber}) with Ceylon Rent A Cars.`,
    '',
    items.length ? 'To complete your registration, please send us clear photos of:' : 'Thank you — we have all your documents. We will contact you about the inspection.',
    ...items.map((t) => `• ${t}`),
    ...(items.length ? ['', `You can reply here on WhatsApp, or upload them at ${site.replace(/\/$/, '')}/list-your-vehicle (sign in with this number).`] : []),
    '',
    `Reference: ${a.id}`,
    'Ceylon Rent A Cars',
  ].join('\n');
}

/** What the website asks the owner for (status "Needs info"), short */
export const docsInfoRequest = (a: PartnerApplication) => `Please send: ${missingDocs(a).join('; ')}.`;

/** wa.me link: the number as 94XXXXXXXXX, the text filled in */
export const whatsappLink = (phone: string, text: string) => `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
