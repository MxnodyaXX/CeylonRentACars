/* =====================================================================
   Rental agreement designer: the company's own agreement (uploaded as a PDF,
   one background image per page) with booking fields placed on top.
   Printing fills every {{field}} from the booking and prints the pages.
   The template lives in app_settings ('agreement_template'); page images in
   the public vehicle-images bucket under templates/agreement/ (admin-only writes).
   The same designer makes the invoice (DocKind 'invoice'): its own design ('invoice_template'),
   templates ('invoice_templates') and images (templates/invoice/), plus two tables —
   the rental days and the other charges & deductions.
   ===================================================================== */
import type { Booking, Owner, PaymentEntry, Vehicle } from '../types';
import { bookingNo, depositDue, depositHeld, dueAtPickup, finalBillCharges, ledgerOf, priceBreakdown } from './bookingRecord';
import { durationLabel } from './rentalPeriod';
import { fullDayRate } from './partDay';
import { isPerKm } from './perKm';
import { earlierKm } from './exchange';
import { tripKmProvider } from './tripKm';
import { supabase, supabaseEnabled } from './supabase';
import { DEFAULT_POLICIES, rentalAgreementHtml } from './printAgreement';
import { askSignatory, signatureValues, type StaffSignature } from './signatures';

export type TplKind = 'text' | 'box' | 'line' | 'check' | 'signature' | 'image' | 'breakdown' | 'rentalTable' | 'chargesTable' | 'summaryTable';

/** Which document the designer is making */
export type DocKind = 'agreement' | 'invoice';
const DOCS: Record<DocKind, { key: string; local: string; lib: string; libLocal: string; folder: string }> = {
  agreement: { key: 'agreement_template', local: 'emrac-agreement-template', lib: 'agreement_templates', libLocal: 'emrac-agreement-templates', folder: 'templates/agreement' },
  invoice:   { key: 'invoice_template',   local: 'emrac-invoice-template',   lib: 'invoice_templates',   libLocal: 'emrac-invoice-templates',   folder: 'templates/invoice' },
};

/** The column headings each invoice table starts with (changeable in the designer) */
export const TABLE_COLS: Record<'rentalTable' | 'chargesTable', string[]> = {
  rentalTable: ['Description', 'Quantity', 'Rate (Per Day)', 'Amount (LKR)'],
  chargesTable: ['No.', 'Descriptions', 'Type', 'Amount (LKR)'],
};

/** The payment summary's lines, in order — each one's wording, fill and on/off can be changed in the designer */
export type SummaryKey = 'total' | 'advance' | 'paid' | 'payable' | 'overpaid' | 'deposit' | 'depositDue' | 'handoverDue' | 'final' | 'refund';
export const SUMMARY_ROWS: { key: SummaryKey; label: string; fill: string; bold: boolean; hint: string }[] = [
  { key: 'total', label: 'Total Charges', fill: '#d9d9d9', bold: true, hint: 'the rent + other charges − discounts' },
  { key: 'advance', label: 'Less: Advance Payment', fill: '', bold: false, hint: 'the advance already received (only when there is one)' },
  { key: 'paid', label: 'Less: Payments Received', fill: '', bold: false, hint: 'everything else the customer paid (e.g. at the handover) — not the advance, not deposit money, and before anything is given back' },
  { key: 'payable', label: 'Amount Payable (Excl. Deposit)', fill: '#f6dcdf', bold: true, hint: 'what is still to pay before the deposit (when they paid too much, the line below shows instead)' },
  { key: 'overpaid', label: 'Overpayment Held', fill: '#f6dcdf', bold: true, hint: 'they paid more than the bill — the extra we hold (shows instead of Amount payable)' },
  { key: 'deposit', label: 'Security Deposit (Refundable)', fill: '', bold: false, hint: 'the cash deposit, or the item held (only when there is one)' },
  { key: 'depositDue', label: 'Security Deposit Due', fill: '', bold: false, hint: 'the security deposit not received yet — to collect at the handover (only then)' },
  { key: 'handoverDue', label: 'Total Due At Handover', fill: '#d03b3b', bold: true, hint: 'the rental still due + the deposit due — what the customer pays at the handover (only when a deposit is due; instead of the line below)' },
  { key: 'final', label: 'Payable After Security Deposit', fill: '#d03b3b', bold: true, hint: 'what is still to pay less the deposit (only when the customer still owes)' },
  { key: 'refund', label: 'Amount Receivable (To Customer)', fill: '#2f855a', bold: true, hint: 'what the customer gets back: the overpayment + the deposit (only then; instead of the line above)' },
];

export interface TplElement {
  id: string;
  page: number;                 // page index
  kind: TplKind;
  x: number; y: number; w: number; h: number;   // millimetres from the page's top-left corner
  text?: string;                // text: may hold {{field}} tokens
  size?: number;                // font size in pt
  bold?: boolean;
  italic?: boolean;
  color?: string;
  align?: 'left' | 'center' | 'right';
  fit?: boolean;                // shrink the text until it fits the box
  fill?: string;                // box: background colour (white = cover the dotted line)
  border?: string;              // box: border colour ('' = none)
  field?: string;               // check: tick when this field's value equals `equals`; signature: 'pickup' | 'return' | 'company' (Authorized by — chosen at print)
  equals?: string;
  src?: string;                 // image
  showDetail?: boolean;         // breakdown: the small "how it was worked out" line under each item (default on)
  showTotal?: boolean;          // breakdown: the total line at the bottom (default on)
  cols?: string[];              // invoice tables: the column headings
  showHead?: boolean;           // invoice tables: the heading row (default on)
  headFill?: string;            // invoice tables: heading row background ('' = none)
  headColor?: string;           // invoice tables: heading text colour
  showDeposit?: boolean;        // charges table: the security deposit line (default on)
  showPayments?: boolean;       // charges table: the advance / payments already received, as deductions (default on)
  rowLabels?: Partial<Record<SummaryKey, string>>;   // payment summary: each line's wording
  rowFills?: Partial<Record<SummaryKey, string>>;    // payment summary: each line's fill ('' = none)
  hideRows?: SummaryKey[];      // payment summary: lines left off
  zone?: 'header' | 'footer';   // in the header / footer: printed on every page (then `page` doesn't matter)
  radius?: number;              // box / image: rounded corners (mm)
  ellipse?: boolean;            // box: a circle / oval
  borderW?: number;             // box: border thickness (mm, default 0.3)
  font?: string;                // CSS font-family (one of FONTS); missing = Arial
  lineHeight?: number;          // line spacing (1.2 = normal)
  letterSpacing?: number;       // extra space between letters, in pt
}


/** Montserrat isn't on most computers — it comes from Google Fonts (the app and the print window load it) */
export const MONTSERRAT_CSS = 'https://fonts.googleapis.com/css2?family=Montserrat:ital,wght@0,400;0,500;0,600;0,700;0,800;1,400;1,700&display=swap';

/** Fonts every Windows / Mac browser has, and Montserrat (loaded from Google Fonts) */
export const FONTS: { label: string; css: string }[] = [
  { label: 'Arial', css: 'Arial, Helvetica, sans-serif' },
  { label: 'Montserrat', css: "Montserrat, 'Segoe UI', Arial, sans-serif" },
  { label: 'Calibri', css: "Calibri, Carlito, 'Segoe UI', sans-serif" },
  { label: 'Segoe UI', css: "'Segoe UI', Roboto, sans-serif" },
  { label: 'Verdana', css: 'Verdana, Geneva, sans-serif' },
  { label: 'Tahoma', css: 'Tahoma, Geneva, sans-serif' },
  { label: 'Times New Roman', css: "'Times New Roman', Times, serif" },
  { label: 'Georgia', css: 'Georgia, serif' },
  { label: 'Cambria', css: 'Cambria, Georgia, serif' },
  { label: 'Courier New', css: "'Courier New', Courier, monospace" },
];
export const DEFAULT_FONT = FONTS[0].css;

export interface TplPage { src: string; w: number; h: number }   // background image + page size in mm

/** (older saves) a header / footer picture — now an image in the header / footer */
interface TplBand { src: string; h: number; x?: number; y?: number; w?: number }

/** The invoice tables grow with the booking — what's below moves down, and a long table carries on over the page */
export const GROWS = (k: TplKind) => k === 'rentalTable' || k === 'chargesTable' || k === 'summaryTable';

/** Rounded corners / a circle, as CSS */
export const shapeRadius = (el: TplElement) => (el.ellipse ? 'border-radius:50%;' : el.radius ? `border-radius:${el.radius}mm;` : '');

/** The header (or footer): what's in it, and where it starts and ends on the page (mm) */
export function zoneBox(t: Pick<AgreementTemplate, 'elements'>, zone: 'header' | 'footer') {
  const els = t.elements.filter((e) => e.zone === zone);
  if (!els.length) return null;
  return { top: Math.min(...els.map((e) => e.y)), bottom: Math.max(...els.map((e) => e.y + Math.max(e.h, 0.2))) };
}

/** Where the body may go on a page: under the header, above the footer (mm) — a long table carries on between them */
export function flowArea(t: Pick<AgreementTemplate, 'elements'>, page: { w: number; h: number }) {
  const hd = zoneBox(t, 'header'), ft = zoneBox(t, 'footer');
  return { top: hd ? hd.bottom + 5 : 12, bottom: ft ? ft.top - 5 : page.h - 12 };
}

export interface AgreementTemplate {
  pages: TplPage[];
  /** each page's things, and the header's / footer's (zone — on every page) */
  elements: TplElement[];
  /** the company's standard terms (cleaning fee, cancellation…) — may hold {{field}} tokens */
  terms?: Record<string, string>;
  /** the saved template this design was opened from (Templates) */
  name?: string;
  updatedAt?: string;
  updatedBy?: string;
}

/** A design kept under a name (Agreement design → Templates), to open again or copy its fields from */
export interface SavedDesign { id: string; name: string; template: AgreementTemplate; savedAt: string; savedBy?: string }

export const A4 = { w: 210, h: 297 };
export const emptyTemplate = (): AgreementTemplate => ({ pages: [], elements: [] });

/* ---------- Fields ---------- */

export interface TplField { key: string; label: string; group: string; sample: string }

/**
 * The company's standard terms: typed once in the designer (Company terms), printed on every agreement.
 * The default text may use {{fields}} from the booking.
 */
export const TERM_FIELDS: TplField[] = [
  { key: 'insuranceCoverage', label: 'Insurance coverage', group: 'Company terms', sample: 'Comprehensive' },
  { key: 'materialExclusions', label: 'Material exclusions disclosed', group: 'Company terms', sample: 'None' },
  { key: 'agreedFuel', label: 'Agreed fuel type / grade', group: 'Company terms', sample: '{{fuelType}}' },
  { key: 'specificConditions', label: 'Applicable specific conditions', group: 'Company terms', sample: 'None' },
  { key: 'balanceDueWhen', label: 'Balance due date / time', group: 'Company terms', sample: 'At pickup — {{pickupDateTime}}' },
  { key: 'lateGrace', label: 'Late-return grace period', group: 'Company terms', sample: '2 hours' },
  { key: 'lateCharge', label: 'Late-return charge', group: 'Company terms', sample: 'One extra day ({{rate}})' },
  { key: 'cleaningFee', label: 'Cleaning fee conditions / cap', group: 'Company terms', sample: 'Only if returned unusually dirty — up to Rs 3,000' },
  { key: 'fuelShortfall', label: 'Fuel-shortfall adjustment / service fee', group: 'Company terms', sample: 'Fuel used at the pump price + Rs 500 service fee' },
  { key: 'driverDelivery', label: 'Additional driver / delivery charges', group: 'Company terms', sample: 'As agreed — none for this booking' },
  { key: 'depositRefund', label: 'Deposit refund deadline / channel', group: 'Company terms', sample: 'At return, or within 7 days — cash or bank transfer' },
  { key: 'cancellationSchedule', label: 'Approved cancellation schedule & version', group: 'Company terms', sample: 'Advance refundable up to 48 hours before pickup · v1' },
];

const BREAKDOWN_SAMPLE = JSON.stringify({
  rows: [
    { label: '4 days × Rs 8,500', detail: "the car's standard daily rate", amount: 34000, group: 'rent' },
    { label: 'Child seat', detail: '4 days × Rs 500', amount: 2000, group: 'charge' },
    { label: 'Discount', amount: -2000, group: 'deduction' },
  ],
  total: 34000,
});

const RENTAL_TABLE_SAMPLE = JSON.stringify({ rows: [{ desc: 'Car Rental Charges', qty: '12 Days', rate: 7500, amount: 90000 }] });
const CHARGES_TABLE_SAMPLE = JSON.stringify({ rows: [
  { desc: 'Extra km (60 km × Rs 65)', type: 'Charge', amount: 3900 },
  { desc: 'Driver fee (up & down)', type: 'Charge', amount: 3000 },
  { desc: 'Security Deposit (Refundable)', type: 'Deposit', amount: 50000 },
  { desc: 'Advance Payment (Already Received)', type: 'Deduction', amount: -10000 },
] });
const SUMMARY_TABLE_SAMPLE = JSON.stringify({ rows: [
  // the designer shows every line so each can be styled; a real invoice gets Payable or Overpayment, and Payable after or Receivable
  { key: 'total', amount: 96900 }, { key: 'advance', amount: -10000 }, { key: 'paid', amount: -50000 }, { key: 'payable', amount: 36900 },
  { key: 'overpaid', amount: 0 }, { key: 'deposit', amount: 50000 }, { key: 'final', amount: 0 }, { key: 'refund', amount: 13100 },
] });

/** Fields only the invoice offers (Invoice design) */
export const INVOICE_GROUP = 'Invoice';

/** The company's own bank account, for the customer to pay into: typed once (Invoice design → Company bank details),
 *  the same on every document. (The owner's bank on the Word agreements is bankName… — another thing.) */
export const BANK_GROUP = 'Company bank details';
export const BANK_FIELDS: TplField[] = [
  { key: 'companyBankName', label: 'Bank name', group: BANK_GROUP, sample: 'Sample Bank' },
  { key: 'companyAccountName', label: 'Account name', group: BANK_GROUP, sample: 'Sample Account Name' },
  { key: 'companyAccountNo', label: 'Account number', group: BANK_GROUP, sample: '0000 0000 0000' },
  { key: 'companyBankBranch', label: 'Branch', group: BANK_GROUP, sample: 'Sample Branch' },
];

export const FIELDS: TplField[] = [
  // Invoice — money with two decimals (90,000.00), like a printed invoice
  { key: 'invoiceNo', label: 'Invoice no.', group: INVOICE_GROUP, sample: 'INV-2026-K3F9' },
  { key: 'invoiceDate', label: 'Invoice date (today)', group: INVOICE_GROUP, sample: '13 Jan 2026' },
  { key: 'dueDate', label: 'Due date', group: INVOICE_GROUP, sample: '13 Jan 2026' },
  { key: 'rentalPeriod', label: 'Rental period (from – to)', group: INVOICE_GROUP, sample: '16 Dec 2026 – 28 Dec 2026' },
  { key: 'rentalDays', label: 'Duration (12 Days)', group: INVOICE_GROUP, sample: '12 Days' },
  { key: 'rentalAmount', label: 'Rental amount', group: INVOICE_GROUP, sample: '90,000.00' },
  { key: 'otherCharges', label: 'Other charges (total)', group: INVOICE_GROUP, sample: '6,900.00' },
  { key: 'otherChargesList', label: 'Other charges (names)', group: INVOICE_GROUP, sample: 'Extra km, Driver fee' },
  { key: 'discounts', label: 'Discounts & reductions (total)', group: INVOICE_GROUP, sample: '0.00' },
  { key: 'totalCharges', label: 'Total charges', group: INVOICE_GROUP, sample: '96,900.00' },
  { key: 'advancePaid', label: 'Advance received', group: INVOICE_GROUP, sample: '10,000.00' },
  { key: 'paidTotal', label: 'Paid so far (all payments)', group: INVOICE_GROUP, sample: '10,000.00' },
  { key: 'paidAtHandover', label: 'Paid (not the advance or deposit)', group: INVOICE_GROUP, sample: '50,000.00' },
  { key: 'amountPayable', label: 'Amount payable (excl. deposit)', group: INVOICE_GROUP, sample: '86,900.00' },
  { key: 'overpayment', label: 'Overpayment held (paid more than the bill)', group: INVOICE_GROUP, sample: '0.00' },
  // the line before the deposit, turning around by itself: still to pay — or, when they paid more than the bill, the overpayment going back
  // booking confirmation / advance receipt (a booking not started yet)
  { key: 'bookingDate', label: 'Booking date (when it was made)', group: INVOICE_GROUP, sample: '20 Nov 2026' },
  { key: 'confirmTotal', label: 'Confirmation — total rental charges', group: INVOICE_GROUP, sample: '90,000.00' },
  { key: 'confirmReceived', label: 'Confirmation — received so far (advance + payments)', group: INVOICE_GROUP, sample: '10,000.00' },
  { key: 'confirmBalance', label: 'Confirmation — balance due at pickup (rental still due + any deposit not received yet)', group: INVOICE_GROUP, sample: '80,000.00' },
  { key: 'depositDue', label: 'Security deposit due (not received yet)', group: INVOICE_GROUP, sample: '50,000.00' },
  { key: 'totalDueAtHandover', label: 'Total due at handover (rental due + deposit due)', group: INVOICE_GROUP, sample: '130,000.00' },
  { key: 'depositStatus', label: 'Confirmation — security deposit (received / to pay at pickup)', group: INVOICE_GROUP, sample: 'To be paid at pickup' },
  { key: 'balanceLabel', label: 'Before the deposit — wording (Amount payable / Overpayment to be returned)', group: INVOICE_GROUP, sample: 'Amount Payable (Excl. Deposit)' },
  { key: 'balanceAmount', label: 'Before the deposit — amount (to pay, or the overpayment to give back)', group: INVOICE_GROUP, sample: '86,900.00' },
  { key: 'depositAmount', label: 'Security deposit', group: INVOICE_GROUP, sample: '50,000.00' },
  { key: 'payableAfterDeposit', label: 'Payable after security deposit', group: INVOICE_GROUP, sample: '36,900.00' },
  { key: 'amountReceivable', label: 'Amount receivable (overpayment + deposit we give back)', group: INVOICE_GROUP, sample: '0.00' },
  // one line that turns around by itself: what's still to pay after the deposit — or, when the deposit is more than that, the rest of
  // the deposit (and any overpayment) going back to the customer
  { key: 'afterDepositLabel', label: 'After the deposit — wording (Payable / Deposit balance receivable)', group: INVOICE_GROUP, sample: 'Payable After Security Deposit' },
  { key: 'afterDepositAmount', label: 'After the deposit — amount (to pay, or to give back)', group: INVOICE_GROUP, sample: '36,900.00' },
  ...BANK_FIELDS,
  // Agreement
  { key: 'agreementNo', label: 'Agreement no. (booking no.)', group: 'Agreement', sample: 'CRC-2026-K3F9' },
  { key: 'bookingRef', label: 'Booking ref', group: 'Agreement', sample: 'CRC-2026-K3F9' },
  { key: 'today', label: "Today's date", group: 'Agreement', sample: '17 Nov 2026' },
  { key: 'staff', label: 'Printed by (staff)', group: 'Agreement', sample: 'Manodya' },
  { key: 'signedBy', label: 'Authorized by (name of whoever signs for the company)', group: 'Agreement', sample: 'Dinithi' },
  { key: 'agreementDate', label: 'Agreement date (the handover, else today)', group: 'Agreement', sample: '20 Dec 2026' },
  { key: 'agreementDay', label: 'Agreement date — day (20th)', group: 'Agreement', sample: '20th' },
  { key: 'agreementMonth', label: 'Agreement date — month', group: 'Agreement', sample: 'December' },
  { key: 'agreementYear', label: 'Agreement date — last two digits of the year', group: 'Agreement', sample: '26' },
  // Customer
  { key: 'customerName', label: 'Full name', group: 'Customer', sample: 'Janaka Ranga Thilakarathne' },
  { key: 'nic', label: 'NIC / Passport no.', group: 'Customer', sample: '199012345678' },
  { key: 'licence', label: 'Licence no. / expiry', group: 'Customer', sample: 'B1234567 / 12 Mar 2030' },
  { key: 'licenceNo', label: 'Licence no.', group: 'Customer', sample: 'B1234567' },
  { key: 'licenceExpiry', label: 'Licence expiry', group: 'Customer', sample: '12 Mar 2030' },
  { key: 'address', label: 'Permanent address', group: 'Customer', sample: 'No 12, Galle Road, Panadura' },
  { key: 'mobile', label: 'Mobile', group: 'Customer', sample: '077 123 4567' },
  { key: 'email', label: 'Email', group: 'Customer', sample: 'janaka@example.com' },
  { key: 'mobileEmail', label: 'Mobile / email', group: 'Customer', sample: '077 123 4567 / janaka@example.com' },
  { key: 'emergency', label: 'Emergency contact / mobile', group: 'Customer', sample: 'Nimali / 071 765 4321' },
  { key: 'nationality', label: 'Nationality', group: 'Customer', sample: 'Sri Lankan' },
  // Vehicle
  { key: 'vehicleNo', label: 'Registration no.', group: 'Vehicle', sample: 'CBU-1352' },
  { key: 'makeModelYear', label: 'Make / model / year', group: 'Vehicle', sample: 'Toyota Raize / 2022' },
  { key: 'makeModel', label: 'Make & model', group: 'Vehicle', sample: 'Toyota Raize' },
  { key: 'year', label: 'Year', group: 'Vehicle', sample: '2022' },
  { key: 'colourFuel', label: 'Colour / fuel type', group: 'Vehicle', sample: 'White / Petrol' },
  { key: 'colour', label: 'Colour', group: 'Vehicle', sample: 'White' },
  { key: 'fuelType', label: 'Fuel type', group: 'Vehicle', sample: 'Petrol' },
  { key: 'transmission', label: 'Transmission', group: 'Vehicle', sample: 'Auto' },
  { key: 'owner', label: 'Vehicle owner', group: 'Vehicle', sample: 'Brian Perera' },
  { key: 'insurance', label: 'Insurance provider / policy', group: 'Vehicle', sample: 'Ceylinco / VP-2231' },
  { key: 'insuranceExcess', label: 'Insurance excess', group: 'Vehicle', sample: 'Rs 25,000' },
  { key: 'insuranceCoverageExcess', label: 'Insurance coverage / excess', group: 'Vehicle', sample: 'Comprehensive / Rs 25,000' },
  // Rental period
  { key: 'pickupDate', label: 'Pickup date', group: 'Rental', sample: '20 Dec 2026' },
  { key: 'pickupTime', label: 'Pickup time', group: 'Rental', sample: '09:00' },
  { key: 'pickupDateTime', label: 'Pickup date / time', group: 'Rental', sample: '20 Dec 2026 / 09:00' },
  { key: 'returnDate', label: 'Return date', group: 'Rental', sample: '24 Dec 2026' },
  { key: 'returnTime', label: 'Return time', group: 'Rental', sample: '09:00' },
  { key: 'returnDateTime', label: 'Return date / time', group: 'Rental', sample: '24 Dec 2026 / 09:00' },
  { key: 'pickupLocation', label: 'Pickup location', group: 'Rental', sample: 'Panadura office' },
  { key: 'returnLocation', label: 'Return location', group: 'Rental', sample: 'Panadura office' },
  { key: 'rentalPackage', label: 'Rental package (Daily / Monthly / Hourly)', group: 'Rental', sample: 'Daily' },
  { key: 'packageBox', label: 'Package tick (Daily / Weekly / Monthly / Other)', group: 'Rental', sample: 'Daily' },
  { key: 'tripType', label: 'Trip type (Self drive / With driver)', group: 'Rental', sample: 'Self drive' },
  { key: 'duration', label: 'Duration', group: 'Rental', sample: '4 days' },
  { key: 'rate', label: 'Rate', group: 'Rental', sample: 'Rs 8,500 a day' },
  { key: 'rateAmount', label: 'Rate without “Rs” (8,500 a day)', group: 'Rental', sample: '8,500 a day' },
  { key: 'termType', label: 'Short Term / Long Term (monthly, or 30 days and more)', group: 'Rental', sample: 'Short Term' },
  { key: 'dailyRate', label: 'Daily rate (Rs …)', group: 'Rental', sample: 'Rs 8,500' },
  { key: 'includedKm', label: 'Included km', group: 'Rental', sample: '400' },
  { key: 'extraKmRate', label: 'Extra km rate (number)', group: 'Rental', sample: '50' },
  { key: 'allowedArea', label: 'Driving territory / limits', group: 'Rental', sample: DEFAULT_POLICIES.allowedArea },
  { key: 'fuelPolicy', label: 'Fuel policy', group: 'Rental', sample: DEFAULT_POLICIES.fuelPolicy },
  { key: 'lateReturnPolicy', label: 'Late return policy', group: 'Rental', sample: DEFAULT_POLICIES.lateReturnPolicy },
  { key: 'driverName', label: 'Assigned driver', group: 'Rental', sample: '' },
  // Payment
  { key: 'total', label: 'Total rental charge (number)', group: 'Payment', sample: '34,000' },
  { key: 'chargeBreakdown', label: 'How the total was worked out (text lines)', group: 'Payment', sample: "4 days × Rs 8,500 (the car's standard daily rate) — Rs 34,000\nChild seat (4 days × Rs 500) — Rs 2,000\nDiscount — − Rs 2,000\nTotal — Rs 34,000" },
  { key: 'paid', label: 'Paid so far (number)', group: 'Payment', sample: '10,000' },
  { key: 'advance', label: 'Advance (number)', group: 'Payment', sample: '10,000' },
  { key: 'advanceReceipt', label: 'Advance receipt / reference', group: 'Payment', sample: 'Receipt 1043 · 12 Nov 2026 · Bank transfer' },
  { key: 'balance', label: 'Balance due (number)', group: 'Payment', sample: '24,000' },
  { key: 'deposit', label: 'Security deposit (number)', group: 'Payment', sample: '25,000' },
  { key: 'depositAgreed', label: 'Security deposit agreed (number — received or still due)', group: 'Payment', sample: '50,000' },
  { key: 'depositText', label: 'Security deposit (as text)', group: 'Payment', sample: 'Rs 25,000 cash' },
  { key: 'depositReceipt', label: 'Deposit receipt / reference', group: 'Payment', sample: 'Receipt 1051 · 20 Dec 2026 · Cash' },
  { key: 'paymentMethod', label: 'Payment method', group: 'Payment', sample: 'Cash' },
  // Handover / return
  { key: 'pickupAt', label: 'Handover date / time', group: 'Handover', sample: '20 Dec 2026, 09:12' },
  { key: 'pickupOdometer', label: 'Odometer at handover', group: 'Handover', sample: '45,210' },
  { key: 'pickupFuel', label: 'Fuel at handover', group: 'Handover', sample: '3/4' },
  { key: 'pickupDamage', label: 'Damage noted at handover', group: 'Handover', sample: 'Small scratch, rear bumper' },
  { key: 'pickupItems', label: 'Items handed over', group: 'Handover', sample: 'Spare tyre, Jack & wheel spanner' },
  { key: 'returnAt', label: 'Return date / time (actual)', group: 'Handover', sample: '' },
  { key: 'returnOdometer', label: 'Odometer at return', group: 'Handover', sample: '' },
  { key: 'returnFuel', label: 'Fuel at return', group: 'Handover', sample: '' },
  { key: 'returnDamage', label: 'Damage noted at return', group: 'Handover', sample: '' },
  { key: 'returnedOn', label: 'Date the car came back', group: 'Handover', sample: '' },
  { key: 'kmDriven', label: 'Total km driven', group: 'Handover', sample: '' },
  { key: 'returnCondition', label: 'Condition at return (Good — returned with no damage noted)', group: 'Handover', sample: '' },
  ...TERM_FIELDS,
];

export const fieldLabel = (key: string) => FIELDS.find((f) => f.key === key)?.label ?? key;
export const SAMPLE_VALUES: Record<string, string> = {
  ...Object.fromEntries(FIELDS.map((f) => [f.key, f.sample])), breakdown: BREAKDOWN_SAMPLE, rentalTable: RENTAL_TABLE_SAMPLE, chargesTable: CHARGES_TABLE_SAMPLE,
  summaryTable: SUMMARY_TABLE_SAMPLE,
};

/** Adds the company terms to a booking's values (their {{fields}} filled from the booking) */
export function applyTerms(values: Record<string, string>, terms?: Record<string, string>): Record<string, string> {
  const out = { ...values };
  for (const f of TERM_FIELDS) out[f.key] = fillText(terms?.[f.key] ?? f.sample, values);
  out.insuranceCoverageExcess = join(out.insuranceCoverage, values.insuranceExcess);
  return out;
}

/** "Receipt 1043 · 12 Nov 2026 · Bank transfer" for each ledger entry of a kind */
const receiptText = (b: Booking, kind: PaymentEntry['kind']) =>
  (b.payments ?? []).filter((x) => x.kind === kind)
    .map((x) => [x.receiptNo ? `Receipt ${x.receiptNo}` : '', dNice(x.at), x.method, (b.payments ?? []).filter((y) => y.kind === kind).length > 1 ? `Rs ${num(x.amount)}` : ''].filter(Boolean).join(' · '))
    .join('; ');

const dNice = (d?: string) => (d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const dtNice = (iso?: string) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const num = (n?: number) => (n || n === 0 ? Math.round(n).toLocaleString('en-LK') : '');
const join = (...xs: (string | undefined)[]) => xs.filter((x) => x && x.trim()).join(' / ');
/** 90,000.00 — money on the invoice */
const m2 = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The km charges on the bill ("Extra km: N km × Rs R …") */
const kmCharges = (b: Booking) => (b.charges ?? []).filter((c) => c.status === 'Charged' && /^extra km/i.test(c.note ?? ''));

/** The bill's lines; for a car charged per km (lib/perKm) the km charge IS the rent — it goes in the rental table
 *  and the rental amount, not with the other charges (the totals are the same either way) */
function billBreakdown(b: Booking, vehicle?: Vehicle) {
  const p = priceBreakdown(b, vehicle);
  if (!isPerKm(vehicle)) return p;
  return { ...p, lines: p.lines.filter((l) => !(l.group === 'rent' && !l.amount))
    .map((l) => (l.group === 'charge' && l.label === 'Extra km' ? { ...l, label: 'Km driven', group: 'rent' as const } : l)) };
}

export interface RentalRow { desc: string; qty: string; rate: number; unit?: string; amount: number }
export interface ChargeRow { desc: string; type: string; amount?: number; part: 'bill' | 'deposit' | 'paid' }

/** The rental days table: the days (or months / hours) × the rate — a part day or part month on its own line.
 *  An empty description = the table's own wording (e.g. "Car Rental Charges"). */
export function rentalRows(b: Booking, vehicle?: Vehicle): RentalRow[] {
  // a car charged per km (electric): the km driven × the rate per km is the rent — known at the return
  if (isPerKm(vehicle)) {
    const km = kmCharges(b);
    const n = km.reduce((t, c) => t + (Number(/^extra km:\s*([\d,]+)\s*km/i.exec(c.note ?? '')?.[1]?.replace(/,/g, '')) || 0), 0);
    const amount = km.reduce((t, c) => t + c.amount, 0);
    return [{ desc: 'Car Rental Charges (per km driven)', qty: amount ? `${n.toLocaleString('en-LK')} km` : 'At the return', rate: vehicle!.extraKmRate ?? 0, unit: 'km', amount }];
  }
  const type = b.rentalType ?? 'Daily';
  const total = b.totalAmount || 0;
  if (type !== 'Daily' && b.unitRate && b.rentalUnits) {
    const [one, many, unit] = type === 'Monthly' ? ['Month', 'Months', 'month'] : ['Hour', 'Hours', 'hour'];
    const full = b.rentalUnits * b.unitRate;
    if (total > full + 0.5) {   // recovered part-way through a month: the full months, then the days used
      return [{ desc: '', qty: count(b.rentalUnits, one, many), rate: b.unitRate, unit, amount: full },
        { desc: type === 'Monthly' ? 'Part month' : 'Part hour', qty: '1', rate: total - full, amount: total - full }];
    }
    return [{ desc: '', qty: count(b.rentalUnits, one, many), rate: Math.abs(full - total) < 1 ? b.unitRate : total / b.rentalUnits, unit, amount: total }];
  }
  const days = b.totalDays || 1;
  if ((b.partDayAmount ?? 0) > 0 && b.priceMode !== 'total' && days > 1) {
    const rate = fullDayRate(b), full = days - 1;
    return [{ desc: '', qty: count(full, 'Day', 'Days'), rate, amount: rate * full },
      { desc: 'Part day', qty: '1 Day', rate: total - rate * full, amount: total - rate * full }];
  }
  return [{ desc: '', qty: count(days, 'Day', 'Days'), rate: total / days, amount: total }];
}

/** The charges & deductions table: each extra charge and reduction on the bill, the security deposit,
 *  then the money already received (taken off what's still to pay) */
/*
 * The invoice is the bill sent to the customer at the end of the rental — they pay the amount it shows. So it counts the
 * money received BEFORE the car came back (the advance, payments during the rental). The final payment it asks for —
 * taken at or after the return — and deposit money used to pay the bill are not taken off: the deposit has its own line.
 * Before the car is back, everything received so far counts.
 */
const BILL_MARGIN_MS = 3 * 3600_000;   // a payment taken just before the return time typed in is still the final payment
const billCutoff = (b: Booking) => {
  const at = b.checklists?.return?.at ?? b.returnAt;
  return at ? new Date(at).getTime() - BILL_MARGIN_MS : Infinity;
};
/** payments received before the bill (not the advance, not deposit money) — what the invoice takes off besides the advance */
export function paidBeforeBill(b: Booking): number {
  const cut = billCutoff(b);
  return ledgerOf(b).filter((x) => x.kind === 'Payment' && x.method !== 'Security deposit' && new Date(x.at || b.createdAt).getTime() < cut)
    .reduce((s, x) => s + x.amount, 0);
}

/** The deposit still to collect, for the bill: only until the car is handed over. After that the bill is settled with the
 *  deposit actually received — an agreed part never handed over is not something the customer pays on it. */
export const depositDueAtHandover = (b: Booking) => (b.status === 'Confirmed' ? depositDue(b) : 0);

export function chargeRows(b: Booking, vehicle?: Vehicle): ChargeRow[] {
  const p = billBreakdown(b, vehicle);
  const rows: ChargeRow[] = p.lines.filter((l) => l.group !== 'rent').map((l) => ({
    desc: l.detail ? `${l.label} (${l.detail.split(' · ')[0]})` : l.label, type: l.amount < 0 ? 'Deduction' : 'Charge', amount: l.amount, part: 'bill' as const,
  }));
  if (b.depositType === 'cash' && (b.depositAmount ?? 0) > 0) rows.push({ desc: 'Security Deposit (Refundable)', type: 'Deposit', amount: b.depositAmount, part: 'deposit' });
  else if (b.depositType && !depositDue(b)) rows.push({ desc: `Security Deposit — ${b.depositAssetDescription || b.depositType}`, type: 'Deposit', part: 'deposit' });
  // agreed but not received yet: paid at the handover
  const due = depositDueAtHandover(b);
  if (due > 0) rows.push({ desc: 'Security Deposit Due (Refundable, at handover)', type: 'Deposit', amount: due, part: 'deposit' });
  const adv = Math.min(p.paid, ledgerOf(b).filter((x) => x.kind === 'Advance').reduce((s, x) => s + x.amount, 0));
  if (adv > 0) rows.push({ desc: 'Advance Payment (Already Received)', type: 'Deduction', amount: -adv, part: 'paid' });
  // received during the rental (before the bill) — the final payment and the deposit used for the bill are what the bill asks for
  const before = paidBeforeBill(b);
  if (before > 0) rows.push({ desc: 'Payments Received', type: 'Deduction', amount: -before, part: 'paid' });
  return rows;
}

/** Deposit money used to pay the bill (recorded as payments "by Security deposit") */
const depositUsedForBill = (b: Booking) => ledgerOf(b).filter((x) => x.kind === 'Payment' && x.method === 'Security deposit').reduce((s, x) => s + x.amount, 0);

export interface SummaryRow { key: SummaryKey; amount?: number; text?: string }

/** The money at the end of the rental, as the bill sent to the customer shows it: what was received before the car came
 *  back (paidBeforeBill) and the whole deposit set against the bill — so "Payable after security deposit" is what they pay,
 *  and "Amount receivable" what they get back. Payments, refunds and deposit returns at the return are not taken off. */
export function settlement(b: Booking, vehicle?: Vehicle) {
  const p = billBreakdown(b, vehicle);
  const adv = Math.min(p.paid, ledgerOf(b).filter((x) => x.kind === 'Advance').reduce((s, x) => s + x.amount, 0));
  const fromDep = depositUsedForBill(b);
  const paid = paidBeforeBill(b);                                      // received during the rental — not the advance, not the final payment
  const kept = Math.max(0, (b.depositDeduction ?? 0) - fromDep);      // deposit kept for something else (damage…) — never given back
  const deposit = b.depositType === 'cash' ? Math.max(0, (b.depositAmount ?? 0) - kept) : 0;
  const balance = p.bill - adv - paid;                                 // > 0 still to pay before the deposit; < 0 paid too much
  const net = balance - deposit;                                       // > 0 still to pay after the deposit; < 0 we give it back
  return { bill: p.bill, adv, paid, payable: Math.max(0, balance), overpaid: Math.max(0, -balance), deposit, net };
}


/** The payment summary: total charges, less the advance and what was paid, what's still to pay (or paid too much),
 *  the deposit, then what's still to pay after it — or what the customer gets back */
export function summaryRows(b: Booking, vehicle?: Vehicle): SummaryRow[] {
  const s = settlement(b, vehicle);
  const rows: SummaryRow[] = [{ key: 'total', amount: s.bill }];
  if (s.adv > 0) rows.push({ key: 'advance', amount: -s.adv });
  if (s.paid > 0) rows.push({ key: 'paid', amount: -s.paid });
  rows.push(s.overpaid > 0 ? { key: 'overpaid', amount: s.overpaid } : { key: 'payable', amount: s.payable });
  if (s.deposit > 0) rows.push({ key: 'deposit', amount: s.deposit });
  else if (b.depositType && b.depositType !== 'cash') rows.push({ key: 'deposit', text: b.depositAssetDescription || b.depositType });
  // the deposit not received yet: it is paid at the handover together with the rental still due
  const due = depositDueAtHandover(b);
  if (due > 0) { rows.push({ key: 'depositDue', amount: due }, { key: 'handoverDue', amount: Math.max(0, s.payable - finalBillCharges(b)) + due }); return rows; }
  rows.push(s.net >= 0 ? { key: 'final', amount: s.net } : { key: 'refund', amount: -s.net });
  return rows;
}

/** The invoice's own fields (money with two decimals) and its two tables */
function invoiceValues(b: Booking, vehicle: Vehicle | undefined): Record<string, string> {
  const p = billBreakdown(b, vehicle);
  const sum = (f: (l: (typeof p.lines)[number]) => boolean) => p.lines.filter(f).reduce((s, l) => s + l.amount, 0);
  const charges = p.lines.filter((l) => l.group !== 'rent' && l.amount > 0);
  const charged = chargeRows(b, vehicle);
  // no advance prints 0.00, not -0.00
  const adv = Math.max(0, -(charged.find((r) => r.desc.startsWith('Advance'))?.amount ?? 0));
  const s = settlement(b, vehicle);
  const today = dNice(new Date().toISOString());
  const type = b.rentalType ?? 'Daily';
  return {
    invoiceNo: bookingNo(b).replace(/^CRC-/, 'INV-'),
    invoiceDate: today,
    dueDate: today,
    rentalPeriod: `${dNice(b.startDate)} – ${dNice(b.endDate)}`,
    rentalDays: type === 'Daily' ? count(b.totalDays || 1, 'Day', 'Days') : durationLabel(b),
    rentalAmount: m2(sum((l) => l.group === 'rent')),
    otherCharges: m2(charges.reduce((s, l) => s + l.amount, 0)),
    otherChargesList: charges.map((l) => l.label).join(', '),
    discounts: m2(-sum((l) => l.group !== 'rent' && l.amount < 0)),
    totalCharges: m2(p.bill),
    advancePaid: m2(adv),
    paidTotal: m2(adv + s.paid),   // received before the bill (the advance + payments during the rental)
    paidAtHandover: m2(s.paid),
    amountPayable: m2(s.payable),
    overpayment: m2(s.overpaid),
    bookingDate: dNice(b.createdAt),
    confirmTotal: m2(p.bill),
    confirmReceived: m2(p.paid),
    confirmBalance: m2(dueAtPickup(b, vehicle)),   // everything to collect at pickup: the bill still due (not what goes on the final bill) + the deposit not received yet
    depositDue: m2(depositDue(b)),
    totalDueAtHandover: m2(dueAtPickup(b, vehicle)),
    depositStatus: depositDue(b) > 0 ? ((b.depositAmount ?? 0) > 0 ? `LKR ${m2(b.depositAmount ?? 0)} received · LKR ${m2(depositDue(b))} due at pickup` : `LKR ${m2(depositDue(b))} — due at pickup`)
      : b.depositType === 'cash' && (b.depositAmount ?? 0) > 0 ? `LKR ${m2(b.depositAmount ?? 0)} — received`
      : b.depositType && b.depositType !== 'cash' ? `${b.depositAssetDescription || b.depositType} — held` : 'To be paid at pickup',
    balanceLabel: s.overpaid > 0 ? 'Overpayment To Be Returned' : 'Amount Payable (Excl. Deposit)',
    balanceAmount: m2(s.overpaid > 0 ? s.overpaid : s.payable),
    depositAmount: b.depositType === 'cash' ? m2(s.deposit) : '',
    payableAfterDeposit: m2(Math.max(0, s.net)),
    amountReceivable: m2(Math.max(0, -s.net)),   // the overpayment + the deposit, when that is more than what is owed
    afterDepositLabel: s.net >= 0 ? 'Payable After Security Deposit' : 'Deposit Balance Receivable',
    afterDepositAmount: m2(Math.abs(s.net)),
    // the charges on the bill go with it: printed in this table when the design has no charges table of its own
    rentalTable: JSON.stringify({ rows: rentalRows(b, vehicle), ...(isPerKm(vehicle) ? { perKm: true } : {}), charges: p.lines.filter((l) => l.group !== 'rent' && l.amount !== 0)
      .map((l) => ({ desc: l.detail ? `${l.label} (${l.detail.split(' · ')[0]})` : l.label, amount: l.amount })) }),
    chargesTable: JSON.stringify({ rows: charged }),
    summaryTable: JSON.stringify({ rows: summaryRows(b, vehicle) }),
  };
}

/** Every field's value for one booking */
export function agreementValues(b: Booking, vehicle: Vehicle | undefined, extra: { owner?: Owner; driverName?: string; staff: string }): Record<string, string> {
  const ci = b.customerInfo ?? {};
  const a = { ...DEFAULT_POLICIES, ...(b.agreement ?? {}) };
  const p = billBreakdown(b, vehicle);
  const pick = b.checklists?.pickup, ret = b.checklists?.return;
  const type = b.rentalType ?? 'Daily';
  const rate = type !== 'Daily' && b.unitRate ? `Rs ${num(b.unitRate)} a ${type === 'Monthly' ? 'month' : 'hour'}`
    : b.totalDays ? `Rs ${num(b.totalAmount / b.totalDays)} a day` : '';
  const byKm = isPerKm(vehicle);
  const deposit = b.depositType === 'cash' ? (depositHeld(b) || b.depositAmount || 0) : 0;
  const advance = b.advanceAmount || (b.payments ?? []).filter((x) => x.kind === 'Advance').reduce((s, x) => s + x.amount, 0);
  const perDay = type !== 'Daily' || !b.totalDays ? 0 : (b.partDayAmount ?? 0) > 0 ? fullDayRate(b) : b.totalAmount / b.totalDays;
  const rows = p.lines.map((l) => ({ label: l.label, detail: l.detail, amount: l.amount, group: l.group }));
  const money = (n: number) => `${n < 0 ? '− ' : ''}Rs ${num(Math.abs(n))}`;
  // signed at the handover: a reprint later keeps that date
  const signed = new Date(pick?.at || Date.now()), dd = signed.getDate();
  const nth = dd % 10 === 1 && dd !== 11 ? 'st' : dd % 10 === 2 && dd !== 12 ? 'nd' : dd % 10 === 3 && dd !== 13 ? 'rd' : 'th';
  const longDay = (x: Date) => x.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  // every car of the trip (exchanges, replacements), like the invoice
  const trip = ret ? tripKmProvider.of?.(b) : undefined;
  const driven = !ret ? undefined : trip ? trip.total : pick?.odometer != null && ret.odometer != null ? ret.odometer - pick.odometer + earlierKm(b) : undefined;
  return {
    agreementDate: longDay(signed),
    agreementDay: `${dd}${nth}`,
    agreementMonth: signed.toLocaleDateString('en-GB', { month: 'long' }),
    agreementYear: String(signed.getFullYear()).slice(-2),
    rateAmount: rate.replace(/^Rs /, ''),
    termType: type === 'Monthly' || b.totalDays >= 30 ? 'Long Term' : 'Short Term',
    depositAgreed: !b.depositType || b.depositType === 'cash' ? ((b.depositAmount ?? 0) + depositDue(b) > 0 ? num((b.depositAmount ?? 0) + depositDue(b)) : '') : '',
    returnedOn: ret?.at ? longDay(new Date(ret.at)) : '',
    kmDriven: num(driven ?? undefined),
    // which damage is minor or major is for whoever checks the car — only "Good" is known
    returnCondition: !ret ? '' : !ret.damage?.trim() && !Object.values(ret.items ?? {}).some((x) => x === false) ? 'Good' : 'To be checked',
    agreementNo: bookingNo(b),
    bookingRef: bookingNo(b),
    today: dNice(new Date().toISOString()),
    staff: extra.staff,
    customerName: b.customerName,
    nic: b.customerNIC || ci.passportNumber || '',
    licence: join(ci.licenceNumber, dNice(ci.licenceExpiry)),
    licenceNo: ci.licenceNumber ?? '',
    licenceExpiry: dNice(ci.licenceExpiry),
    address: ci.address ?? '',
    mobile: b.customerPhone,
    email: b.customerEmail ?? '',
    mobileEmail: join(b.customerPhone, b.customerEmail),
    emergency: join(ci.emergencyName, ci.emergencyPhone),
    nationality: ci.nationality ?? '',
    vehicleNo: vehicle?.vehicleNumber ?? '',
    makeModelYear: vehicle ? join(`${vehicle.brand} ${vehicle.model}`, vehicle.year ? String(vehicle.year) : '') : '',
    makeModel: vehicle ? `${vehicle.brand} ${vehicle.model}` : '',
    year: vehicle?.year ? String(vehicle.year) : '',
    colourFuel: join(vehicle?.color, vehicle?.fuelType),
    colour: vehicle?.color ?? '',
    fuelType: vehicle?.fuelType ?? '',
    transmission: vehicle?.transmission ?? '',
    owner: extra.owner?.name ?? '',
    insurance: join(vehicle?.insurance?.provider, vehicle?.insurance?.policyNumber),
    insuranceExcess: a.insuranceExcess ? `Rs ${num(a.insuranceExcess)}` : '',
    pickupDate: dNice(b.startDate),
    pickupTime: b.startTime ?? '',
    pickupDateTime: join(dNice(b.startDate), b.startTime),
    returnDate: dNice(b.endDate),
    returnTime: b.endTime ?? '',
    returnDateTime: join(dNice(b.endDate), b.endTime),
    pickupLocation: b.pickupLocation ?? '',
    returnLocation: b.dropLocation || b.pickupLocation || '',
    rentalPackage: type,
    packageBox: type === 'Hourly' ? 'Other' : type,
    tripType: b.driverId || extra.driverName ? 'With driver' : 'Self drive',
    duration: durationLabel(b),
    rate: byKm ? `Rs ${num(vehicle!.extraKmRate ?? 0)} per km driven` : rate,
    dailyRate: perDay ? `Rs ${num(perDay)}` : '',
    includedKm: byKm ? 'no free km (charged per km)' : num((vehicle?.includedKmPerDay ?? 100) * (b.totalDays || 1)),
    extraKmRate: num(vehicle?.extraKmRate ?? 50),
    allowedArea: a.allowedArea ?? '',
    fuelPolicy: a.fuelPolicy ?? '',
    lateReturnPolicy: a.lateReturnPolicy ?? '',
    driverName: extra.driverName ?? '',
    total: num(p.bill),
    breakdown: JSON.stringify({ rows, total: p.bill }),
    chargeBreakdown: [...rows.map((r) => `${r.label}${r.detail ? ` (${r.detail})` : ''} — ${money(r.amount)}`), `Total — ${money(p.bill)}`].join('\n'),
    paid: num(p.paid),
    advance: advance ? num(advance) : '',
    // from the payment log; older bookings without entries: the method on the booking
    advanceReceipt: receiptText(b, 'Advance') || (advance ? b.paymentMethod ?? '' : ''),
    depositReceipt: receiptText(b, 'Deposit received') || (deposit ? b.paymentMethod ?? '' : ''),
    balance: num(p.due),
    deposit: deposit ? num(deposit) : '',
    depositText: b.depositType === 'cash' ? `Rs ${num(deposit)} cash` : b.depositType ? (b.depositAssetDescription ?? '') : '',
    paymentMethod: b.paymentMethod ?? '',
    pickupAt: dtNice(pick?.at || b.pickupAt),
    pickupOdometer: num(pick?.odometer),
    pickupFuel: pick?.fuel ?? '',
    pickupDamage: pick?.damage ?? '',
    pickupItems: pick ? Object.entries(pick.items ?? {}).filter(([, v]) => v).map(([k]) => k).join(', ') : '',
    returnAt: dtNice(ret?.at || b.returnAt),
    returnOdometer: num(ret?.odometer),
    returnFuel: ret?.fuel ?? '',
    returnDamage: ret?.damage ?? '',
    'sig:pickup': pick?.signature ?? '',
    'sig:return': ret?.signature ?? '',
    ...invoiceValues(b, vehicle),
  };
}

/** Replaces {{field}} tokens with values */
export const fillText = (text: string, values: Record<string, string>) =>
  text.replace(/\{\{\s*([\w:]+)\s*\}\}/g, (_, k: string) => values[k] ?? '');

/** Whether a tick element is ticked */
export const isTicked = (el: TplElement, values: Record<string, string>) =>
  !!el.field && (values[el.field] ?? '').trim().toLowerCase() === (el.equals ?? '').trim().toLowerCase();

/* ---------- Load / save ---------- */

const cache: Partial<Record<DocKind, Promise<AgreementTemplate | null> | null>> = {};

const band = (b: unknown): b is TplBand => !!b && typeof (b as TplBand).src === 'string' && !!(b as TplBand).src && (b as TplBand).h > 0;

/** The booking confirmation's payment lines (the ready-made design): the security deposit comes before
 *  "Balance Due At Pickup", which is the total to collect at pickup (deposit included). A design saved with the
 *  balance line first gets the two lines swapped — each line is its band and the texts on it. */
export function depositBeforeBalance(elements: TplElement[]): TplElement[] {
  const label = (t: string) => elements.find((e) => e.kind === 'text' && (e.text ?? '').trim().toLowerCase() === t);
  const bal = label('balance due at pickup'), dep = label('security deposit');
  if (!bal || !dep || bal.page !== dep.page || bal.zone || dep.zone) return elements;
  const d = dep.y - bal.y;
  if (d <= 0 || d > 15) return elements;                     // already in order, or not two lines one under the other
  const rowOf = (lab: TplElement) => {
    const top = lab.y - 2, bottom = lab.y + Math.max(lab.h, 5) + 1;
    return new Set(elements.filter((e) => e.page === lab.page && !e.zone && e.y >= top && e.y + e.h <= bottom + 1 && e.x + e.w > lab.x - 6).map((e) => e.id));
  };
  const balRow = rowOf(bal), depRow = rowOf(dep);
  if ([...balRow].some((id) => depRow.has(id))) return elements;
  return elements.map((e) => (balRow.has(e.id) ? { ...e, y: e.y + d } : depRow.has(e.id) ? { ...e, y: e.y - d } : e));
}

function clean(raw: unknown): AgreementTemplate | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as AgreementTemplate & { header?: TplBand; footer?: TplBand };
  if (!Array.isArray(r.pages) || !Array.isArray(r.elements)) return null;
  // an older save's header / footer picture becomes a picture in the header / footer
  const page = r.pages[0] ?? A4;
  const old = (['header', 'footer'] as const).filter((z) => band(r[z])).map((z): TplElement => {
    const b = r[z]!;
    return { id: `${z}-picture`, page: 0, kind: 'image', zone: z, src: b.src, x: b.x ?? 0, y: b.y ?? (z === 'header' ? 0 : page.h - b.h), w: b.w ?? page.w, h: b.h };
  });
  return {
    pages: r.pages.filter((p) => p && typeof p.src === 'string'), elements: depositBeforeBalance([...old, ...r.elements.filter((e) => e && e.id)]),
    terms: r.terms && typeof r.terms === 'object' ? r.terms : undefined, updatedAt: r.updatedAt, updatedBy: r.updatedBy,
    ...(typeof r.name === 'string' && r.name ? { name: r.name } : {}),
  };
}

export function loadAgreementTemplate(fresh = false, doc: DocKind = 'agreement'): Promise<AgreementTemplate | null> {
  const hit = cache[doc];
  if (hit && !fresh) return hit;
  const { key, local } = DOCS[doc];
  const p = (async () => {
    if (!supabaseEnabled) {
      try { return clean(JSON.parse(localStorage.getItem(local) || 'null')); } catch { return null; }
    }
    const { data, error } = await supabase.from('app_settings').select('value').eq('key', key).maybeSingle();
    if (error) { cache[doc] = null; throw error; }
    return clean(data?.value);
  })();
  cache[doc] = p;
  return p;
}

export async function saveAgreementTemplate(t: AgreementTemplate, doc: DocKind = 'agreement'): Promise<void> {
  const { key, local } = DOCS[doc];
  const value = { ...t, updatedAt: new Date().toISOString() };
  if (!supabaseEnabled) {
    localStorage.setItem(local, JSON.stringify(value));   // throws when the browser's storage is full
  } else {
    const { error } = await supabase.from('app_settings').upsert({ key, value, updated_at: value.updatedAt }, { onConflict: 'key' });
    if (error) throw error;
  }
  cache[doc] = Promise.resolve(value);
}

/* ---------- Saved templates (the library) ----------
 * Kept apart from the design in use ('agreement_template'), which is what Print agreement fills in.
 * Page images are shared by URL, so saving a template doesn't copy the pictures. */
export async function loadDesignLibrary(doc: DocKind = 'agreement'): Promise<SavedDesign[]> {
  let raw: unknown;
  if (!supabaseEnabled) {
    try { raw = JSON.parse(localStorage.getItem(DOCS[doc].libLocal) || 'null'); } catch { raw = null; }
  } else {
    const { data, error } = await supabase.from('app_settings').select('value').eq('key', DOCS[doc].lib).maybeSingle();
    if (error) throw error;
    raw = data?.value;
  }
  const items = (raw as { items?: unknown[] } | null)?.items;
  if (!Array.isArray(items)) return [];
  return items.flatMap((x) => {
    const d = x as SavedDesign;
    const template = clean(d?.template);
    return d?.id && d.name && template ? [{ id: d.id, name: d.name, template, savedAt: d.savedAt, savedBy: d.savedBy }] : [];
  });
}

type LibraryValue = { items?: unknown[]; uses?: InvoiceUses; bank?: Record<string, string> };
async function readLibraryValue(doc: DocKind): Promise<LibraryValue | null> {
  if (!supabaseEnabled) { try { return JSON.parse(localStorage.getItem(DOCS[doc].libLocal) || 'null'); } catch { return null; } }
  const { data, error } = await supabase.from('app_settings').select('value').eq('key', DOCS[doc].lib).maybeSingle();
  if (error) throw error;
  return (data?.value as LibraryValue | null) ?? null;
}

async function writeDesignLibrary(items: SavedDesign[], doc: DocKind, uses?: InvoiceUses, bank?: Record<string, string>): Promise<void> {
  // which template prints when, and the bank details, stay as they were unless they're being changed
  // (can't read them → nothing is saved, rather than losing them)
  const now = await readLibraryValue(doc);
  const keep = uses ?? now?.uses, keepBank = bank ?? now?.bank;
  const value = { items, ...(keep ? { uses: keep } : {}), ...(keepBank ? { bank: keepBank } : {}) }, at = new Date().toISOString();
  if (!supabaseEnabled) { localStorage.setItem(DOCS[doc].libLocal, JSON.stringify(value)); return; }
  const { error } = await supabase.from('app_settings').upsert({ key: DOCS[doc].lib, value, updated_at: at }, { onConflict: 'key' });
  if (error) throw error;
}

/** Keeps the design under a name — the same name again replaces that template. Read fresh first, so
 *  someone else's template saved meanwhile isn't lost. */
export async function saveDesignAs(name: string, t: AgreementTemplate, by?: string, doc: DocKind = 'agreement'): Promise<SavedDesign[]> {
  const list = await loadDesignLibrary(doc);
  const nm = name.trim();
  const old = list.find((d) => d.name.toLowerCase() === nm.toLowerCase());
  const { updatedAt: _a, updatedBy: _b, ...template } = t;
  const item: SavedDesign = { id: old?.id ?? `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: nm,
    template: { ...template, name: nm }, savedAt: new Date().toISOString(), savedBy: by };
  const next = old ? list.map((d) => (d.id === old.id ? item : d)) : [...list, item];
  await writeDesignLibrary(next, doc);
  return next;
}

/*
 * Which invoice prints for which booking (Invoice design → Templates → Which template prints), from the bill's own figures:
 *   confirmation  a booking not started yet (Confirmed)                                  → e.g. "BookingConfirmation"
 *   customerOwes  still to pay after the deposit, or settled exactly                    → e.g. "CustomerDueInvoice"
 *   depositBack   the deposit pays what is owed and the rest of it goes back (or all of it) → e.g. "IfAnyDepositAmount…Returned"
 *   overpaidBack  they paid more than the bill: the overpayment goes back, with the deposit → e.g. "IfAnyAmountOfThePaymentAtHandover…"
 * Not chosen → a saved template whose name says so (customer…due / deposit / handover, overpaid) → else the invoice in use.
 * (companyOwes: the earlier single "we owe the customer" choice — still used for both of the last two when they aren't chosen)
 */
export type InvoiceCase = 'confirmation' | 'customerOwes' | 'depositBack' | 'overpaidBack';
export interface InvoiceUses { confirmation?: string; customerOwes?: string; depositBack?: string; overpaidBack?: string; companyOwes?: string }
export const INVOICE_CASES: { key: InvoiceCase; label: string; hint: string; name: RegExp }[] = [
  { key: 'confirmation', label: 'Booking confirmed, not started', hint: 'the booking confirmation / advance receipt — at booking, and before the pickup', name: /confirm/i },
  { key: 'customerOwes', label: 'The customer owes us', hint: 'still to pay after the deposit — or settled exactly', name: /customer\s*_?due|customer.*owe/i },
  { key: 'depositBack', label: 'Part of the deposit goes back', hint: 'the deposit pays what is owed, the rest is returned (or all of it, when nothing is owed)', name: /deposit/i },
  { key: 'overpaidBack', label: 'They paid too much', hint: 'more than the bill was paid (e.g. at the handover): the extra goes back, with the deposit', name: /handover|overpa/i },
];
export function invoiceCaseOf(b: Booking, vehicle?: Vehicle): InvoiceCase {
  // not started yet: what the customer gets is the booking confirmation, not a bill
  if (b.status === 'Confirmed') return 'confirmation';
  const s = settlement(b, vehicle);
  if (s.overpaid > 0) return 'overpaidBack';
  return s.net < 0 ? 'depositBack' : 'customerOwes';
}
/** the saved template for a case: the one chosen, else the earlier "we owe the customer" choice, else one whose name says so */
export function templateIdFor(uses: InvoiceUses, kase: InvoiceCase, lib: Pick<SavedDesign, 'id' | 'name'>[]): { id?: string; byName?: boolean } {
  const chosen = uses[kase] ?? (kase === 'depositBack' || kase === 'overpaidBack' ? uses.companyOwes : undefined);
  if (chosen && lib.some((d) => d.id === chosen)) return { id: chosen };
  const named = lib.find((d) => INVOICE_CASES.find((c) => c.key === kase)!.name.test(d.name));
  return named ? { id: named.id, byName: true } : {};
}

export async function loadInvoiceUses(): Promise<InvoiceUses> {
  return (await readLibraryValue('invoice').catch(() => null))?.uses ?? {};
}
export async function saveInvoiceUses(uses: InvoiceUses): Promise<void> {
  await writeDesignLibrary(await loadDesignLibrary('invoice'), 'invoice', uses);
}
/** The company's bank details as field values — kept with the saved invoice templates, so whoever may design the invoice may set them */
export async function loadCompanyBank(): Promise<Record<string, string>> {
  const b = (await readLibraryValue('invoice'))?.bank ?? {};
  return Object.fromEntries(BANK_FIELDS.map((f) => [f.key, String(b[f.key] ?? '')]));
}
export async function saveCompanyBank(bank: Record<string, string>): Promise<void> {
  const b = Object.fromEntries(BANK_FIELDS.map((f) => [f.key, (bank[f.key] ?? '').trim()]));
  await writeDesignLibrary(await loadDesignLibrary('invoice'), 'invoice', undefined, b);
}
/** a design that prints the company's bank details */
export const usesCompanyBank = (t: Pick<AgreementTemplate, 'elements'> | null | undefined) =>
  !!t?.elements.some((e) => BANK_FIELDS.some((f) => (e.text ?? '').includes(f.key)));

/** The bank details for printing a design that shows them — says so when they're missing, instead of printing empty lines unnoticed */
export async function companyBankFor(t: Pick<AgreementTemplate, 'elements'> | null | undefined): Promise<Record<string, string>> {
  if (!usesCompanyBank(t)) return {};
  const warn = (why: string) => void import('../store/useToast').then(({ toast }) => toast.warning('Bank details are empty on this document', why));
  try {
    const b = await loadCompanyBank();
    const missing = BANK_FIELDS.filter((f) => !b[f.key] && t!.elements.some((e) => (e.text ?? '').includes(f.key)));
    if (missing.length) warn(`Not entered yet: ${missing.map((f) => f.label.toLowerCase()).join(', ')}. Add them in Settings → Invoice design → Bank details.`);
    return b;
  } catch (e) { warn(`They could not be loaded (${(e as Error)?.message || 'no connection'}). Print it again.`); return {}; }
}

/** The invoice design for this booking: the saved template for its case, else the invoice in use */
export async function invoiceTemplateFor(b: Booking, vehicle?: Vehicle): Promise<AgreementTemplate | null> {
  const lib = await loadDesignLibrary('invoice').catch(() => [] as SavedDesign[]);
  const { id } = templateIdFor(await loadInvoiceUses(), invoiceCaseOf(b, vehicle), lib);
  const d = id ? lib.find((x) => x.id === id) : undefined;
  if (d) return d.template;
  return loadAgreementTemplate(false, 'invoice').catch(() => null);
}

export async function deleteSavedDesign(id: string, doc: DocKind = 'agreement'): Promise<SavedDesign[]> {
  const next = (await loadDesignLibrary(doc)).filter((d) => d.id !== id);
  await writeDesignLibrary(next, doc);
  return next;
}

/** Saves one page image; returns its URL (a data URL when there's no Supabase) */
export async function uploadTemplateImage(blob: Blob, name: string, doc: DocKind = 'agreement'): Promise<string> {
  if (!supabaseEnabled) {
    return await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(blob); });
  }
  const path = `${DOCS[doc].folder}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${name}`;
  const { error } = await supabase.storage.from('vehicle-images').upload(path, blob, { cacheControl: '31536000', contentType: blob.type || 'image/jpeg' });
  if (error) throw error;
  return supabase.storage.from('vehicle-images').getPublicUrl(path).data.publicUrl;
}

/** Each page of a PDF as a JPEG + its size in mm (pdf.js is loaded only here) */
export async function pdfToPages(file: File, onProgress?: (done: number, total: number) => void): Promise<{ blob: Blob; w: number; h: number }[]> {
  const pdfjs = await import('pdfjs-dist');
  const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const out: { blob: Blob; w: number; h: number }[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const base = page.getViewport({ scale: 1 });                 // 1 unit = 1/72 inch
    const scale = 2.4;                                           // ≈ 170 dpi — sharp on paper, light enough to load
    const vp = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not draw the page'))), 'image/jpeg', supabaseEnabled ? 0.86 : 0.6));
    out.push({ blob, w: +(base.width * 25.4 / 72).toFixed(2), h: +(base.height * 25.4 / 72).toFixed(2) });
    onProgress?.(i, doc.numPages);
  }
  return out;
}

/** An uploaded picture as a page (A4 unless its shape says landscape) */
export async function imageToPage(file: File): Promise<{ blob: Blob; w: number; h: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const land = img.naturalWidth > img.naturalHeight;
    const w = land ? A4.h : A4.w;
    return { blob: file, w, h: +(w * img.naturalHeight / img.naturalWidth).toFixed(2) };
  } finally { URL.revokeObjectURL(url); }
}

/* ---------- Printing ---------- */

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/** The charge breakdown as a small table: each item (+ how it was worked out) with its amount, then the total */
export function breakdownHtml(el: TplElement, raw?: string): string {
  let d: { rows: { label: string; detail?: string; amount: number; group?: string }[]; total: number };
  try { d = JSON.parse(raw || ''); } catch { return ''; }
  if (!d?.rows?.length) return '';
  const c = /^#[0-9a-f]{6}$/i.test(el.color ?? '') ? el.color! : '#111111';
  const grey = '#6b7280', rule = '#d1d5db';
  const lkr = (s: string) => s.replace(/\bRs\.?\s?/g, 'LKR ');
  const amt = (n: number) => (n < 0 ? `(${num(Math.abs(n))})` : num(n));
  const showDetail = el.showDetail !== false;
  // each line: a title, then how it was worked out underneath
  const items = d.rows.map((r) => {
    const rent = r.group === 'rent' || (!r.group && r === d.rows[0]);
    const title = rent ? (r.label === 'Part month' ? 'Vehicle rental — part month' : 'Vehicle rental') : r.label;
    const how = [rent && r.label !== 'Part month' ? r.label : '', showDetail ? r.detail ?? '' : ''].filter(Boolean).join(' · ');
    return { title, how: lkr(how), amount: r.amount };
  });
  const cell = 'padding:0.32em 0;vertical-align:top';
  const row = (it: { title: string; how: string; amount: number }) =>
    `<tr><td style="${cell};padding-right:1em;border-bottom:0.15mm solid ${rule}"><div style="font-weight:600">${esc(it.title)}</div>${it.how ? `<div style="font-size:0.82em;color:${grey};margin-top:0.1em">${esc(it.how)}</div>` : ''}</td>`
    + `<td style="${cell};text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;border-bottom:0.15mm solid ${rule}${it.amount < 0 ? `;color:${grey}` : ''}">${amt(it.amount)}</td></tr>`;
  // a subtotal before any discount / deduction, so the reductions read clearly
  const firstMinus = items.findIndex((it) => it.amount < 0);
  const plus = items.filter((it) => it.amount >= 0).reduce((s, it) => s + it.amount, 0);
  const sub = firstMinus > 0
    ? `<tr><td style="${cell};text-align:right;padding-right:1em;color:${grey};font-size:0.9em">Subtotal</td><td style="${cell};text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums">${num(plus)}</td></tr>` : '';
  const body = firstMinus > 0 ? items.slice(0, firstMinus).map(row).join('') + sub + items.slice(firstMinus).map(row).join('') : items.map(row).join('');
  const head = `<tr><th style="text-align:left;font-size:0.72em;letter-spacing:0.08em;text-transform:uppercase;color:${grey};font-weight:600;padding:0 0 0.3em;border-bottom:0.3mm solid ${c}">Description</th>`
    + `<th style="text-align:right;font-size:0.72em;letter-spacing:0.08em;text-transform:uppercase;color:${grey};font-weight:600;padding:0 0 0.3em;border-bottom:0.3mm solid ${c};white-space:nowrap">Amount (LKR)</th></tr>`;
  const tot = el.showTotal !== false
    ? `<tr><td style="padding:0.4em 0.5em;background:${c}12;border-top:0.4mm solid ${c};font-weight:700;letter-spacing:0.02em">Total rental charge</td>`
      + `<td style="padding:0.4em 0.5em;background:${c}12;border-top:0.4mm solid ${c};text-align:right;white-space:nowrap;font-weight:700;font-size:1.08em;font-variant-numeric:tabular-nums">LKR ${num(d.total)}</td></tr>` : '';
  return `<table style="width:100%;border-collapse:collapse;color:${c};font-family:${el.font || DEFAULT_FONT};line-height:${el.lineHeight || 1.2};letter-spacing:${el.letterSpacing || 0}pt">${head}${body}${tot}</table>`;
}

const hexOr = (s: string | undefined, d: string) => (/^#[0-9a-f]{6}$/i.test(s ?? '') ? s! : d);

/** The table defaults: the rental table with a dark heading and lines (like a printed invoice), the charges table plain */
export const TABLE_DEFAULTS: Record<'rentalTable' | 'chargesTable', Partial<TplElement>> = {
  rentalTable: { headFill: '#333333', headColor: '#ffffff', border: '#d4d4d8', text: 'Car Rental Charges' },
  chargesTable: { headFill: '', headColor: '#111111', border: '' },
};

/** An invoice table — the rental days, or the other charges & deductions — from the booking's rows */
export function invoiceTableHtml(el: TplElement, raw?: string): string {
  const kind = el.kind === 'chargesTable' ? 'chargesTable' : 'rentalTable';
  let rows: unknown, extra: { desc: string; amount: number }[] = [], perKm = false;
  try {
    const j = JSON.parse(raw || '');
    rows = j.rows;
    perKm = !!j.perKm;
    if (j.showCharges && Array.isArray(j.charges)) extra = j.charges;
  } catch { return ''; }
  if (!Array.isArray(rows)) return '';
  const def = TABLE_DEFAULTS[kind];
  const c = hexOr(el.color, '#111111');
  const line = el.border === undefined ? def.border! : el.border ? hexOr(el.border, '#d4d4d8') : '';
  const hf = el.headFill === undefined ? def.headFill! : el.headFill ? hexOr(el.headFill, '#333333') : '';
  const hc = hexOr(el.headColor, hf ? '#ffffff' : c);
  const cols = TABLE_COLS[kind].map((d, i) => el.cols?.[i] ?? d).map((t, i) => (perKm && i === 2 ? t.replace(/per\s*day/i, 'Per Km') : t));
  const align = kind === 'rentalTable' ? ['left', 'center', 'right', 'right'] : ['center', 'left', 'center', 'right'];
  const widths = kind === 'rentalTable' ? ['40%', '18%', '21%', '21%'] : ['9%', '51%', '18%', '22%'];
  const pad = 'padding:0.45em 0.6em';
  const head = el.showHead === false ? '' : `<thead><tr>${cols.map((t, i) =>
    `<th style="${pad};text-align:${align[i]};width:${widths[i]};font-weight:700;color:${hc};${hf ? `background:${hf};` : ''}${line || hf ? `border-bottom:0.3mm solid ${hf || line}` : ''}">${esc(t)}</th>`).join('')}</tr></thead>`;
  const td = (t: string, i: number) =>
    `<td style="${pad};text-align:${align[i]};vertical-align:top;font-variant-numeric:tabular-nums;${i === 3 || i === 2 ? 'white-space:nowrap;' : ''}${line ? `border-bottom:0.2mm solid ${line}` : ''}">${t}</td>`;
  const amt = (n?: number) => (n == null ? '' : n < 0 ? `(${m2(-n)})` : m2(n));
  let body: string;
  if (kind === 'rentalTable') {
    body = (rows as RentalRow[]).map((r) =>
      `<tr>${[esc(r.desc || el.text || def.text!), esc(r.qty), `${m2(r.rate)}${r.unit ? ` / ${r.unit}` : ''}`, m2(r.amount)].map(td).join('')}</tr>`).join('')
      // the other charges on the bill (delivery, extra km…) and discounts, when the design has no charges table
      + extra.map((r) => `<tr>${[esc(r.desc), '', '', amt(r.amount)].map(td).join('')}</tr>`).join('');
  } else {
    const list = (rows as ChargeRow[]).filter((r) => (r.part !== 'deposit' || el.showDeposit !== false) && (r.part !== 'paid' || el.showPayments !== false));
    body = list.length
      ? list.map((r, i) => `<tr>${[String(i + 1), esc(r.desc), esc(r.type), amt(r.amount)].map(td).join('')}</tr>`).join('')
      : `<tr><td colspan="4" style="${pad};color:#6b7280">No other charges</td></tr>`;
  }
  return `<table style="width:100%;border-collapse:collapse;table-layout:fixed;color:${c};font-family:${el.font || DEFAULT_FONT};line-height:${el.lineHeight || 1.2};letter-spacing:${el.letterSpacing || 0}pt">${head}<tbody>${body}</tbody></table>`;
}

/** White text on a dark fill, the element's colour on a light one */
const textOn = (fill: string, c: string) => {
  const n = parseInt(fill.slice(1), 16);
  return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 < 150 ? '#ffffff' : c;
};

/** The payment summary: one line per amount, the important ones on a coloured band (like a printed invoice).
 *  el.text = what goes before each amount ("Rs. " by default). */
/** summary lines that always print when they have an amount: the sum is wrong without them */
export const MUST_SHOW: SummaryKey[] = ['advance', 'paid'];

export function summaryTableHtml(el: TplElement, raw?: string): string {
  let rows: unknown;
  try { rows = JSON.parse(raw || '').rows; } catch { return ''; }
  if (!Array.isArray(rows)) return '';
  const c = hexOr(el.color, '#111111');
  const cur = el.text ?? 'Rs. ';
  const hidden = new Set(el.hideRows ?? []);
  // the money taken off the total always prints when there is some — without it the summary wouldn't add up
  // (e.g. Total 164,000 − Advance 30,000 = "Payable 50,000" with the 84,000 paid at the return hidden)
  MUST_SHOW.forEach((k) => { if ((rows as SummaryRow[]).some((r) => r.key === k && (r.amount ?? 0) !== 0)) hidden.delete(k); });
  const money = (n: number) => (n < 0 ? `(${cur}${m2(-n)})` : `${cur}${m2(n)}`);
  const body = (rows as SummaryRow[]).filter((r) => SUMMARY_ROWS.some((d) => d.key === r.key) && !hidden.has(r.key)).map((r) => {
    const def = SUMMARY_ROWS.find((d) => d.key === r.key)!;
    const set = el.rowFills?.[r.key];
    const f = set === undefined ? def.fill : set ? hexOr(set, def.fill || '#d9d9d9') : '';
    const tc = f ? textOn(f, c) : c;
    const cell = (first: boolean) => `padding:0.35em 0.8em;${f ? `background:${f};` : ''}color:${tc};font-weight:${def.bold ? 700 : 400};`
      + (f ? (first ? 'border-radius:1mm 0 0 1mm;' : 'border-radius:0 1mm 1mm 0;') : '');
    const value = r.amount != null ? money(r.amount) : esc(r.text ?? '');
    return `<tr><td style="${cell(true)}">${esc(el.rowLabels?.[r.key] || def.label)}</td>`
      + `<td style="${cell(false)}text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums">${value}</td></tr>`;
  }).join('');
  return `<table style="width:100%;border-collapse:separate;border-spacing:0 0.3em;color:${c};font-family:${el.font || DEFAULT_FONT};line-height:${el.lineHeight || 1.2};letter-spacing:${el.letterSpacing || 0}pt"><tbody>${body}</tbody></table>`;
}

function elementHtml(el: TplElement, values: Record<string, string>): string {
  const box = `left:${el.x}mm;top:${el.y}mm;width:${el.w}mm;height:${el.h}mm;`;
  switch (el.kind) {
    case 'box':
      return `<div class="el" style="${box}background:${el.fill || 'transparent'};${el.border ? `border:${el.borderW ?? 0.3}mm solid ${el.border};` : ''}${shapeRadius(el)}"></div>`;
    case 'line':
      return `<div class="el" style="${box}background:${el.color || '#111'}"></div>`;
    case 'image':
      return el.src ? `<img class="el" src="${esc(el.src)}" style="${box}object-fit:contain;${shapeRadius(el)}" alt="">` : '';
    case 'signature': {
      const s = values[`sig:${el.field || 'pickup'}`];
      return s ? `<img class="el" src="${esc(s)}" style="${box}object-fit:contain;object-position:left center" alt="">` : '';
    }
    case 'breakdown': {
      const inner = breakdownHtml(el, values.breakdown);
      return inner ? `<div class="el fit" style="${box}font-size:${el.size || 9}pt;line-height:1.2"><div>${inner}</div></div>` : '';
    }
    case 'rentalTable':
    case 'chargesTable': {
      // grows with its rows (the print moves what's below down, and carries a long table over the page)
      const inner = invoiceTableHtml(el, values[el.kind]);
      return inner ? `<div class="el" data-grow="1" style="${box}font-size:${el.size || 10}pt;line-height:1.2"><div>${inner}</div></div>` : '';
    }
    case 'summaryTable': {
      const inner = summaryTableHtml(el, values.summaryTable);
      // a fully paid rental's reprint: the "Paid in full" stamp over the summary's labels (values.paidStamp = the picture)
      const stamp = values.paidStamp
        ? `<img class="paid-stamp" src="${esc(values.paidStamp)}" alt="Paid in full — system reprint" style="position:absolute;left:32%;top:50%;width:46mm;transform:translate(-50%,-50%) rotate(-12deg);opacity:.9;z-index:5;pointer-events:none">`
        : '';
      return inner ? `<div class="el" data-grow="1" data-keep="1" style="${box}font-size:${el.size || 10}pt;line-height:1.2${stamp ? ';overflow:visible' : ''}"><div>${inner}</div>${stamp}</div>` : '';
    }
    case 'check':
      return isTicked(el, values) ?`<div class="el t" style="${box}font-size:${el.size || 12}pt;color:${el.color || '#111'};text-align:center;line-height:${el.h}mm;font-weight:700">✓</div>` : '';
    default: {
      const t = fillText(el.text ?? '', values);
      if (!t.trim()) return '';
      const jc = el.align === 'center' ? 'center' : el.align === 'right' ? 'flex-end' : 'flex-start';
      return `<div class="el t${el.fit !== false ? ' fit' : ''}" style="${box}font-size:${el.size || 10}pt;color:${el.color || '#111'};text-align:${el.align || 'left'};justify-content:${jc};font-weight:${el.bold ? 700 : 400};${el.italic ? 'font-style:italic;' : ''}font-family:${el.font || DEFAULT_FONT};line-height:${el.lineHeight || 1.2};letter-spacing:${el.letterSpacing || 0}pt"><span>${esc(t)}</span></div>`;
    }
  }
}

/**
 * Prints a booking's agreement: the designed agreement when one is set up, otherwise the built-in one.
 * When the design has the company's "Authorized by" signature, whoever prints is asked whose signature goes on it
 * (that click also lets the window open without the browser blocking it).
 */
export async function printBookingAgreement(b: Booking, vehicle: Vehicle | undefined, extra: { owner?: Owner; driverName?: string; staff: string }) {
  const t = await loadAgreementTemplate().catch(() => null);
  let sig: StaffSignature | null = null;
  if (needsCompanySignature(t)) {
    const who = await askSignatory('this rental agreement');
    if (who === undefined) return false;
    sig = who;
  }
  const w = window.open('', '_blank', 'width=900,height=1100');
  if (!w) {
    void import('../store/useToast').then(({ toast }) => toast.error('Agreement not opened', 'Allow pop-ups for this site and try again.'));
    return false;
  }
  const bank = await companyBankFor(t);
  const html = t && t.pages.length
    ? agreementHtml(t, { ...applyTerms(agreementValues(b, vehicle, extra), t.terms), ...bank, ...signatureValues(sig) }, `Rental agreement ${bookingNo(b)}`)
    : rentalAgreementHtml(b, vehicle, extra.staff);
  w.document.open(); w.document.write(html); w.document.close();
  return true;
}

/** a design with a place for the company's signature (or the name of whoever signs for it) */
export const needsCompanySignature = (t: Pick<AgreementTemplate, 'pages' | 'elements'> | null | undefined) =>
  !!t?.pages.length && t.elements.some((e) => (e.kind === 'signature' && e.field === 'company') || (e.text ?? '').includes('{{signedBy}}'));

/** The whole filled agreement as a printable HTML document */
/**
 * Lays out a page whose tables grow with the booking, in the print window (where the real sizes are known):
 *  1. each table takes the height its rows need (at least its box);
 *  2. everything placed below a table moves down by as much as the table grew;
 *  3. when that is only a little too long, the gaps close up and the content shrinks slightly to stay on one page;
 *  4. otherwise whatever no longer fits above the footer goes to a new page (with the header and footer) —
 *     a table is split between its rows, its heading row repeated on the new page.
 * Things placed in the footer area itself stay where they are. Nothing overlaps.
 */
const FLOW_SCRIPT = `
(function(){
  var probe=document.createElement('div');probe.style.cssText='position:absolute;visibility:hidden;width:1px;height:100mm';
  document.body.appendChild(probe);var MM=probe.getBoundingClientRect().height/100;probe.remove();
  if(!MM)return;
  var kids=function(n,sel){return [].slice.call(n.children).filter(function(c){return c.matches(sel);});};
  [].slice.call(document.querySelectorAll('section.page[data-flow]')).forEach(function(first){
    var TOP=+first.getAttribute('data-top'),BOT=+first.getAttribute('data-bottom'),last=first;
    var els=kids(first,'.el:not(.hf)').map(function(n){
      var y=+n.getAttribute('data-y'),h=+n.getAttribute('data-h'),H=h;
      if(n.getAttribute('data-grow')){n.style.height='auto';n.style.minHeight=h+'mm';H=Math.max(h,n.offsetHeight/MM);}
      return {n:n,y:y,h:h,H:H,vy:y,pin:y>=BOT-0.5};
    });
    els.forEach(function(t){var g=t.H-t.h;if(t.pin||g<=0.05)return;var edge=t.y+t.h-0.5;
      els.forEach(function(e){if(e!==t&&!e.pin&&e.y>=edge)e.vy+=g;});});
    var flow=els.filter(function(e){return !e.pin;}).sort(function(a,b){return a.vy-b.vy||a.n.offsetLeft-b.n.offsetLeft;});
    /* a little too long for the page: close up the gaps between the blocks, then shrink slightly (to 88% at most),
       so a line or two doesn't start a second page. More than that: new pages, as below. */
    function fitOne(){
      if(!flow.length)return false;
      var top=flow[0].vy,end=Math.max.apply(null,flow.map(function(e){return e.vy+e.H;})),need=end-BOT;
      if(need<=0.1)return false;
      var MIN=1.5,gaps=[],slack=0,reach=-1e9;
      flow.forEach(function(e,i){var g=i?e.vy-reach-MIN:0;if(g>0){gaps.push({from:e.vy,g:g});slack+=g;}reach=Math.max(reach,e.vy+e.H);});
      var k=slack>0?Math.min(1,need/slack):0,s=Math.min(1,(BOT-top)/(end-slack*k-top));
      if(!(s>=0.88))return false;
      var cx=parseFloat(first.style.width)/2;
      flow.forEach(function(e){
        var y=e.vy;gaps.forEach(function(q){if(e.vy>=q.from)y-=q.g*k;});
        e.n.style.top=(top+(y-top)*s)+'mm';
        if(s<1){e.n.style.left=(cx+(parseFloat(e.n.style.left)-cx)*s)+'mm';e.n.style.transformOrigin='0 0';e.n.style.transform='scale('+s+')';}
      });
      return true;
    }
    if(fitOne())return;
    function newPage(){var s=document.createElement('section');s.className='page';s.style.cssText=first.style.cssText;
      kids(first,'.hf').forEach(function(h){s.appendChild(h.cloneNode(true));});
      last.parentNode.insertBefore(s,last.nextSibling);last=s;return s;}
    function put(n,sec,y){if(n.parentNode!==sec)sec.appendChild(n);n.style.top=y+'mm';}
    function rowsOf(n){return [].slice.call(n.querySelectorAll('tbody > tr'));}
    var breaks=[{from:-1e9,sec:first,offset:0}];
    function at(v){for(var i=breaks.length-1;i>0;i--)if(v>=breaks[i].from-0.01)return breaks[i];return breaks[0];}
    /* a table from y: the rows that fit stay, the rest carry on at the top of a new page (again if needed) */
    function split(n,sec,y,force){
      for(;;){
        var rows=rowsOf(n),top=n.getBoundingClientRect().top,avail=(BOT-y)*MM,k=0;
        for(var i=0;i<rows.length;i++){if(rows[i].getBoundingClientRect().bottom-top<=avail+1)k=i+1;else break;}
        if(k===rows.length)return {sec:sec,end:y+n.offsetHeight/MM};
        if(k&&n.getAttribute('data-keep'))k=0;  /* the payment summary moves whole */
        if(k===0){if(!force)return null;k=1;}
        var c=n.cloneNode(true),cr=rowsOf(c);
        for(i=0;i<k;i++)cr[i].remove();
        for(i=k;i<rows.length;i++)rows[i].remove();
        n.style.minHeight='0';c.style.minHeight='0';
        sec=newPage();put(c,sec,TOP);n=c;y=TOP;force=true;
      }
    }
    flow.forEach(function(e){
      var b=at(e.vy),sec=b.sec,y=e.vy+b.offset,top=sec===first?-1e9:TOP;
      put(e.n,sec,y);e.placed=true;
      if(y+e.H<=BOT+0.1)return;
      var g=e.n.getAttribute('data-grow');
      if(g){var r=split(e.n,sec,y,y<=top+0.5);
        if(r){if(r.sec!==sec)breaks.push({from:e.vy+e.H,sec:r.sec,offset:r.end-(e.vy+e.H)});return;}}
      if(y<=top+0.5)return;
      var ns=newPage();breaks.push({from:e.vy,sec:ns,offset:TOP-e.vy});
      flow.forEach(function(o){if(o!==e&&o.placed&&o.n.parentNode===sec&&o.vy>=e.vy-0.5)put(o.n,ns,o.vy+TOP-e.vy);});
      put(e.n,ns,TOP);
      if(g&&TOP+e.H>BOT+0.1){var r2=split(e.n,ns,TOP,true);if(r2.sec!==ns)breaks.push({from:e.vy+e.H,sec:r2.sec,offset:r2.end-(e.vy+e.H)});}
    });
  });
})();`;

export function agreementHtml(t: AgreementTemplate, values0: Record<string, string>, title: string): string {
  // no charges table in this design: the rent table lists the charges too (else the table wouldn't add up to the total)
  const values = t.elements.some((e) => e.kind === 'chargesTable') || !values0.rentalTable ? values0 : (() => {
    try { return { ...values0, rentalTable: JSON.stringify({ ...JSON.parse(values0.rentalTable), showCharges: true }) }; } catch { return values0; }
  })();
  // the header and footer: on every page (also the pages a long table adds) — class "hf"
  const bands = t.elements.filter((e) => e.zone).map((e) => elementHtml(e, values).replace('class="el', 'class="hf el')).join('');
  const pages = t.pages.map((p, i) => {
    const els = t.elements.filter((e) => e.page === i && !e.zone);
    const area = flowArea(t, p);
    // a page with a growing table lays itself out when printed (see the script below)
    const flow = els.some((e) => GROWS(e.kind)) ? ` data-flow="1" data-top="${area.top}" data-bottom="${area.bottom}"` : '';
    const inner = els.map((e) => elementHtml(e, values).replace('class="el', `data-y="${e.y}" data-h="${e.h}" class="el`)).join('');
    return `<section class="page"${flow} style="width:${p.w}mm;height:${p.h}mm">
${p.src ? `<img class="bg" src="${esc(p.src)}" alt="">` : ''}${bands}${inner}</section>`;
  }).join('');
  const first = t.pages[0] ?? A4;
  const montserrat = t.elements.some((e) => /Montserrat/.test(e.font ?? ""));
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>${montserrat ? `<link rel="stylesheet" href="${MONTSERRAT_CSS}">` : ""}
<style>
  @page{size:${first.w}mm ${first.h}mm;margin:0}
  *{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  html,body{margin:0;padding:0;background:#e5e7eb}
  body{font-family:Arial,Helvetica,sans-serif}
  .page{position:relative;overflow:hidden;background:#fff;margin:8mm auto;box-shadow:0 2px 12px rgba(0,0,0,.15);page-break-after:always;break-after:page}
  .page:last-child{page-break-after:auto;break-after:auto}
  .bg{position:absolute;inset:0;width:100%;height:100%}
  .hf{position:absolute;object-fit:contain}
  .el{position:absolute;overflow:hidden}
  .t{white-space:pre-wrap;word-break:break-word;line-height:1.2;display:flex;align-items:center}
  @media print{html,body{background:#fff}.page{margin:0;box-shadow:none}}
</style></head><body>${pages}
<script>
  function layOut(){${FLOW_SCRIPT}
    // shrink any text that doesn't fit its box
    document.querySelectorAll('.fit').forEach(function(el){
      var s=parseFloat(el.style.fontSize),w=el.firstChild;
      while(s>5&&(w.scrollWidth>el.clientWidth+1||w.offsetHeight>el.clientHeight+1)){s-=0.5;el.style.fontSize=s+'pt';}
    });
  }
  // a downloaded font (Montserrat) first — the sizes are measured with it (gives up after 4 s and uses the fallback)
  var fonts=${montserrat ? `document.fonts?Promise.race([Promise.all(['400','700','italic 400','italic 700'].map(function(w){return document.fonts.load(w+' 12pt Montserrat');})),new Promise(function(r){setTimeout(r,4000);})]):Promise.resolve()` : 'Promise.resolve()'};
  fonts.catch(function(){}).then(function(){
    layOut();
    var imgs=[].slice.call(document.images);
    return Promise.all(imgs.map(function(i){return i.complete?0:new Promise(function(r){i.onload=i.onerror=r;});}));
  }).then(function(){setTimeout(function(){window.print();},250);});
</script></body></html>`;
}
