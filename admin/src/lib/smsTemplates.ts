import { supabase, supabaseEnabled } from './supabase';

/*
 * The SMS texts the system sends, as editable wording (Settings → SMS templates).
 *
 *   {name}          is filled in when the text is sent (the list of what each text can use is below it)
 *   [ at {place}]   a part in square brackets is left out when a {value} inside it is empty
 *
 * The wording people change is saved in app_settings 'sms_templates' as { texts: { key: wording } };
 * anything not changed uses the wording here. The daily reminders (Edge Function send-reminders)
 * read the same row, so a change applies to them too.
 *
 * Keep texts to plain letters (no — ’ … or emoji) and under 160 characters: that is 1 unit each.
 * One fancy character makes the whole text Unicode (70 characters a unit).
 */

export const BRAND = 'Ceylon Rent a Cars - CRAC';
const TEAM = 'CRAC';
export const rs = (n: number) => `Rs ${Number(n || 0).toLocaleString()}`;

export type SmsGroup = 'Customer' | 'Vehicle owner' | 'Referrer' | 'Driver' | 'Team';
export interface SmsVar { key: string; label: string; sample: string }
export interface SmsTemplateInfo {
  key: string; group: SmsGroup; label: string;
  /** when the system sends it */
  when: string;
  /** false = written but nothing sends it yet */
  used: boolean;
  vars: SmsVar[];
  /** a {value} the text can't do without (a code, a link) */
  required?: string[];
  text: string;
}

const WHAT_VAR = { key: 'what', label: 'What was paid', sample: 'advance payment' };
const METHOD_VAR = { key: 'method', label: 'How it was paid', sample: 'in cash' };
const CHEQUE_VAR = { key: 'cheque', label: 'Cheque no. and bank', sample: 'no. 004512, Commercial Bank' };
/** "in cash", "by bank transfer", "by card", "online", "by cheque" — for "We have received your payment {method}" */
export function methodPhrase(method?: string): string {
  const m = (method ?? '').trim();
  if (!m) return '';
  if (/cash/i.test(m)) return 'in cash';
  if (/online/i.test(m)) return 'online';
  if (/bank|transfer/i.test(m)) return 'by bank transfer';
  if (/card/i.test(m)) return 'by card';
  if (/cheque|check/i.test(m)) return 'by cheque';
  return `by ${m.toLowerCase()}`;
}
/** money that has to show up in the bank before it counts as received: a bank transfer or an online payment */
export const isTransferMethod = (method?: string) => /bank|transfer|online/i.test(method ?? '');
/** "bank transfer" / "online payment" — for "We have noted your {method} of Rs …" */
const transferWord = (method?: string) => (/online/i.test(method ?? '') ? 'online payment' : 'bank transfer');
/** "advance payment" / "payment" */
export const whatPaid = (kind?: string) => (kind === 'Advance' ? 'advance payment' : 'payment');
const RECEIPT_VAR = { key: 'receipt', label: 'Receipt link', sample: 'https://crac.lk/r/CRC-ADV-K3F9-1.pdf' };
const V = {
  name:     { key: 'name',     label: 'Customer name',  sample: 'K.K.K Kumari' },
  owner:    { key: 'owner',    label: 'Owner name',     sample: 'Kamal Perera' },
  referrer: { key: 'referrer', label: 'Referrer name',  sample: 'Nimal Silva' },
  driver:   { key: 'driver',   label: 'Driver name',    sample: 'Sunil' },
  customer: { key: 'customer', label: 'Customer name',  sample: 'K.K.K Kumari' },
  vehicle:  { key: 'vehicle',  label: 'Vehicle',        sample: 'Toyota Raize (CBW-0242)' },
  start:    { key: 'start',    label: 'Start date',     sample: '2026-12-01' },
  end:      { key: 'end',      label: 'End date',       sample: '2026-12-05' },
  date:     { key: 'date',     label: 'Date',           sample: '2026-12-05' },
  total:    { key: 'total',    label: 'Total',          sample: 'Rs 45,000' },
  amount:   { key: 'amount',   label: 'Amount',         sample: 'Rs 14,000' },
  balance:  { key: 'balance',  label: 'Balance due',    sample: 'Rs 31,000' },
  code:     { key: 'code',     label: 'One-time code',  sample: '482913' },
  phone:    { key: 'phone',    label: 'Phone',          sample: '077 123 4567' },
} satisfies Record<string, SmsVar>;

/** the sign-off at the end of every text to a customer, owner, referrer or driver */
const SIGN = BRAND;

export const SMS_TEMPLATES: SmsTemplateInfo[] = [
  // ── Customer ──────────────────────────────────────────────────────────────
  { key: 'bookingConfirmation', group: 'Customer', label: 'Booking confirmed', used: true,
    when: 'A booking is saved (and when its receipt is printed)', vars: [V.name, V.vehicle, V.start, V.end, V.total, { key: 'receipt', label: 'Booking confirmation link', sample: 'https://crac.lk/r/CRC-2026-BK10.pdf' }],
    text: `Dear {name},\nYour booking is confirmed.\n\nVehicle: {vehicle}\nFrom: {start}\nTo: {end}\nTotal: {total}[\n\nView your booking confirmation:\n{receipt}]\n\nThank you for choosing us.\n${SIGN}` },
  { key: 'paymentReceived', group: 'Customer', label: 'Payment received (balance left)', used: true,
    when: 'A payment is recorded and part of the bill is still due', vars: [V.name, WHAT_VAR, METHOD_VAR, V.amount, V.balance, RECEIPT_VAR],
    text: `Dear {name},\nWe have received your {what} {method}.\n\nPaid: {amount}\nBalance due: {balance}[\n\nReceipt: {receipt}]\n\nThank you,\n${SIGN}` },
  { key: 'paymentReceipt', group: 'Customer', label: 'Payment receipt (sent from the payment log)', used: true,
    when: 'Send on a payment in the booking → Payments → Payment log', vars: [V.name, { key: 'number', label: 'Receipt number', sample: 'CRC-ADV-K3F9-1' }, WHAT_VAR, V.amount, METHOD_VAR, RECEIPT_VAR],
    required: ['receipt'],
    text: `Dear {name},\nHere is your receipt {number} for your {what} of {amount} {method}:\n{receipt}\n\nThank you,\n${SIGN}` },
  { key: 'chequeReceived', group: 'Customer', label: 'Cheque received (pending clearance)', used: true,
    when: 'A cheque is recorded — it counts as paid only once it clears', vars: [V.name, WHAT_VAR, V.amount, CHEQUE_VAR],
    text: `Dear {name},\nWe have received your cheque[ {cheque}] for {amount} ({what}).\nYour payment is currently pending verification and cheque clearance. We will confirm once it has cleared.\n\nThank you,\n${SIGN}` },
  { key: 'chequeCleared', group: 'Customer', label: 'Cheque cleared (payment confirmed)', used: true,
    when: 'Finance marks a cheque as cleared — it is now in the payment log', vars: [V.name, V.amount, CHEQUE_VAR, V.balance, RECEIPT_VAR],
    text: `Dear {name},\nYour cheque[ {cheque}] for {amount} has cleared. Your payment is confirmed.[\nBalance due: {balance}][\n\nReceipt: {receipt}]\n\nThank you,\n${SIGN}` },
  { key: 'chequeBounced', group: 'Customer', label: 'Cheque not cleared', used: true,
    when: 'Finance marks a cheque as not cleared (returned by the bank) and chooses to tell the customer', vars: [V.name, V.amount, CHEQUE_VAR],
    text: `Dear {name},\nYour cheque[ {cheque}] for {amount} could not be cleared by the bank, so the payment is still due.\nPlease contact us to arrange the payment.\n${SIGN}` },
  { key: 'paymentReceivedFull', group: 'Customer', label: 'Payment received (fully paid)', used: true,
    when: 'A payment is recorded and the bill is now fully paid', vars: [V.name, WHAT_VAR, V.amount, METHOD_VAR, RECEIPT_VAR],
    text: `Dear {name},\nWe have received your {what} of {amount} {method}.\nYour rental is now fully paid.[\n\nReceipt: {receipt}]\n\nThank you,\n${SIGN}` },
  { key: 'pickupReminder', group: 'Customer', label: 'Pickup reminder', used: true,
    when: 'Every morning, for trips starting tomorrow', vars: [V.name, V.vehicle, V.start, { key: 'place', label: 'Pickup place', sample: 'Colombo' }],
    text: `Dear {name},\nYour vehicle is ready for pickup.\n\nVehicle: {vehicle}\nDate: {start}[\nPlace: {place}]\n\nWe look forward to serving you.\n${SIGN}` },
  { key: 'returnReceived', group: 'Customer', label: 'Vehicle received back', used: true,
    when: 'When the team records the return and Finance still has to complete the bill',
    vars: [V.name, V.vehicle, V.date],
    text: `Dear {name},\nWe have received your vehicle back. Your rental is now complete.\n\nVehicle: {vehicle}\nReturned: {date}\n\nYour final bill will be sent to you within a few minutes.\n${SIGN}` },
  { key: 'rentalCompleted', group: 'Customer', label: 'Final bill (rental completed)', used: true,
    when: 'When the final bill is completed (at the return, or by Finance after the team recorded it)',
    vars: [V.name, V.vehicle, V.total, { key: 'paid', label: 'Paid', sample: 'Rs 45,000' }, V.balance,
      { key: 'invoice', label: 'Invoice link', sample: 'https://crac.lk/i/INV-2026-0BK1.pdf' }, { key: 'link', label: 'Feedback link', sample: 'ceylonrentacars.lk/feedback' }],
    text: `Dear {name},\nHere is your final bill. Thank you for choosing us.\n\nVehicle: {vehicle}\nFinal bill: {total}\nPaid: {paid}[\nBalance due: {balance}][\n\nInvoice: {invoice}][\n\nTell us how it went: {link}]\n\n${SIGN}` },
  { key: 'returnReminder', group: 'Customer', label: 'Return reminder', used: true,
    when: 'Every morning, for trips ending tomorrow', vars: [V.name, V.vehicle, V.end],
    text: `Dear {name},\nA friendly reminder to return your vehicle on time.\n\nVehicle: {vehicle}\nReturn date: {end}\n\nThank you,\n${SIGN}` },
  { key: 'overdueReturn', group: 'Customer', label: 'Overdue return', used: true,
    when: 'Every morning, while a car is past its return date', vars: [V.name, V.vehicle, V.end],
    text: `Dear {name},\nYour vehicle is overdue. Late charges may apply.\n\nVehicle: {vehicle}\nWas due: {end}\n\nPlease return it or contact us today.\n${SIGN}` },
  { key: 'creditReminder', group: 'Customer', label: 'Credit reminder', used: true,
    when: 'Credit page → SMS reminder', vars: [V.name, V.amount, { key: 'bookings', label: 'Number of bookings', sample: '2 bookings' }],
    text: `Dear {name},\nA gentle reminder about your outstanding balance.\n\nAmount: {amount}\nFor: {bookings}\n\nKindly settle it at your earliest convenience.\n${SIGN}` },
  { key: 'bookingModified', group: 'Customer', label: 'Booking changed', used: false, when: '—', vars: [V.name, V.vehicle, V.start, V.end],
    text: `Dear {name},\nYour booking has been updated.\n\nVehicle: {vehicle}\nFrom: {start}\nTo: {end}\n\nPlease contact us if this is unexpected.\n${SIGN}` },
  { key: 'bookingCancelled', group: 'Customer', label: 'Booking cancelled', used: false, when: '—', vars: [V.name, V.vehicle],
    text: `Dear {name},\nYour booking for {vehicle} has been cancelled.\n\nPlease contact us if you have any questions.\n${SIGN}` },
  { key: 'paymentReminder', group: 'Customer', label: 'Payment reminder', used: false, when: '—', vars: [V.name, V.balance],
    text: `Dear {name},\nA reminder that a balance remains on your rental.\n\nBalance due: {balance}\n\nKindly settle it at your earliest convenience.\n${SIGN}` },
  { key: 'vehicleHandedOver', group: 'Customer', label: 'Rental started (vehicle handed over)', used: true,
    when: 'When the rental is started (the pickup form is saved)', vars: [V.name, V.vehicle, { key: 'date', label: 'Return date and time', sample: '25 Dec 2026, 10:00 am' }],
    text: `Dear {name},\nYour rental has started. Vehicle {vehicle} has been handed over to you.[\n\nReturn: {date}]\n\nPlease drive safely and call us anytime for help.\n${SIGN}` },
  { key: 'rentalStartedPaid', group: 'Customer', label: 'Rental started, with the payment at the pickup', used: true,
    when: 'When the rental is started and money was taken at the handover (one text instead of two)',
    vars: [V.name, V.vehicle, { key: 'started', label: 'Started on', sample: '3 Dec 2026' }, V.amount, METHOD_VAR,
      { key: 'deposit', label: 'Of it, the security deposit', sample: 'Rs 50,000' }, V.balance, { key: 'date', label: 'Return date and time', sample: '25 Dec 2026, 10:00 am' }, RECEIPT_VAR],
    text: `Dear {name},\nYour rental has started on {started}. Vehicle {vehicle} has been handed over to you.\n\nWe have received your payment of {amount} {method}[, of which {deposit} is the security deposit].[\nBalance due: {balance}][\nReturn: {date}][\n\nReceipt: {receipt}]\n\nPlease drive safely and call us anytime for help.\n${SIGN}` },
  { key: 'customerDetailsRequest', group: 'Customer', label: 'Details needed for the agreement', used: true,
    when: 'The booking → To complete → "Ask the customer" by SMS',
    vars: [V.name, { key: 'booking', label: 'Booking number', sample: 'CRC-2026-BK10' }, { key: 'items', label: 'What is needed', sample: 'your address; your licence number' },
      { key: 'photos', label: 'Photos needed', sample: 'NIC/passport and licence' }],
    text: `Dear {name},\nFor your booking {booking} we need a few details.[\nPlease reply with: {items}.][\nPlease WhatsApp photos of your {photos} to 071 733 3313.]\n\nThank you,\n${SIGN}` },
  { key: 'eagreementLink', group: 'Customer', label: 'e-Agreement link', used: true,
    when: 'e-Agreements → Send by SMS (sent by the server; the link is never kept in the SMS log)',
    vars: [{ key: 'first', label: 'First name', sample: 'Kumari' }, { key: 'reference', label: 'Agreement reference', sample: 'EAG-2026-0042' },
      { key: 'link', label: 'Agreement link', sample: 'https://ceylonrentacars.lk/booking-agreement/...' }, { key: 'until', label: 'Open until', sample: '10 Dec, 18:00' }],
    required: ['link'],
    text: `Ceylon Rent A Cars: Hi {first}, please review your booking agreement {reference}: {link} - open it until {until}. You will confirm with a one-time SMS code. Never share the code with anyone.` },
  { key: 'eagreementReminder', group: 'Customer', label: 'e-Agreement reminder', used: true, when: 'Before the agreement deadline, while the customer has not decided (server)',
    vars: [{ key: 'reference', label: 'Agreement reference', sample: 'EAG-2026-0042' }, { key: 'until', label: 'Deadline', sample: '10 Dec, 18:00' }, { key: 'site', label: 'Website', sample: 'ceylonrentacars.lk' }],
    text: `Ceylon Rent A Cars: your booking agreement {reference} is waiting for your decision until {until}. Open the link we sent, or "My bookings" on {site}. We never ask for the SMS code by phone.` },
  { key: 'eagreementAdvanceReminder', group: 'Customer', label: 'e-Agreement advance reminder', used: true, when: 'Before the advance deadline of a signed agreement (server)',
    vars: [{ key: 'reference', label: 'Agreement reference', sample: 'EAG-2026-0042' }, { key: 'until', label: 'Deadline', sample: '10 Dec, 18:00' }],
    text: `Ceylon Rent A Cars: the advance for booking agreement {reference} is due by {until}. Payment details are on your agreement page. Your booking is confirmed only after we verify the payment.` },
  { key: 'portalOtp', group: 'Customer', label: 'Customer portal sign-in code', used: true, when: 'A customer signs in to "My bookings" on the website (server; the code is never logged)',
    vars: [V.code], required: ['code'],
    text: `{code} is your Ceylon Rent A Cars sign-in code. It expires in 10 minutes. Never share it with anyone.` },
  { key: 'rentalStartedTransfer', group: 'Customer', label: 'Rental started, bank transfer at the pickup not received yet', used: true,
    when: 'When the rental is started and the customer paid by bank transfer / online at the handover — the receipt follows once Finance verifies it',
    vars: [V.name, V.vehicle, { key: 'started', label: 'Started on', sample: '3 Dec 2026' }, V.amount, { key: 'method', label: 'How it was paid', sample: 'bank transfer' },
      { key: 'deposit', label: 'Of it, the security deposit', sample: 'Rs 50,000' }, { key: 'date', label: 'Return date and time', sample: '25 Dec 2026, 10:00 am' }],
    text: `Dear {name},\nYour rental has started on {started}. Vehicle {vehicle} has been handed over to you.\n\nWe have noted your {method} of {amount}[, of which {deposit} is the security deposit]. We will confirm once it is received.[\nReturn: {date}]\n\nPlease drive safely and call us anytime for help.\n${SIGN}` },
  { key: 'transferConfirmed', group: 'Customer', label: 'Bank transfer received (confirmed)', used: true,
    when: 'Finance verifies a bank transfer / online payment noted at the handover — with the receipt',
    vars: [V.name, V.amount, { key: 'method', label: 'How it was paid', sample: 'bank transfer' }, V.balance, RECEIPT_VAR],
    text: `Dear {name},\nYour {method} of {amount} has been received. Your payment is confirmed.[\nBalance due: {balance}][\n\nReceipt: {receipt}]\n\nThank you,\n${SIGN}` },
  { key: 'extraCharge', group: 'Customer', label: 'Extra charge', used: false, when: '—', vars: [V.name, V.amount, { key: 'reason', label: 'Reason', sample: 'extra km' }],
    text: `Dear {name},\nAn additional charge applies to your rental.\n\nFor: {reason}\nAmount: {amount}\n\nKindly settle it at your convenience.\n${SIGN}` },
  { key: 'depositRefund', group: 'Customer', label: 'Deposit refund', used: false, when: '—', vars: [V.name, V.amount],
    text: `Dear {name},\nYour security deposit refund has been processed.\n\nAmount: {amount}\n\nThank you for renting with us.\n${SIGN}` },
  { key: 'pickupOtp', group: 'Customer', label: 'Pickup code', used: false, when: '—', vars: [V.code], required: ['code'],
    text: `Your pickup code: {code}\n\nShare it only with our staff to confirm your vehicle pickup.\n${SIGN}` },
  { key: 'thankYouFeedback', group: 'Customer', label: 'Thank you / feedback', used: false, when: '—', vars: [V.name, { key: 'link', label: 'Feedback link', sample: 'crac.lk/feedback' }],
    text: `Dear {name},\nThank you for choosing us. We hope you enjoyed your rental.[\n\nTell us how it went: {link}]\n\n${SIGN}` },

  // ── Vehicle owner ─────────────────────────────────────────────────────────
  { key: 'partnerNeedsInfo', group: 'Vehicle owner', label: 'Listing application: more details needed', used: true, when: 'Partner applications → Ask for more',
    vars: [{ key: 'vehicle', label: 'Vehicle number', sample: 'CBW-0242' }, { key: 'ref', label: 'Application number', sample: 'PA-1042' }, { key: 'ask', label: 'What is needed', sample: 'the revenue licence' }],
    text: `Ceylon Rent A Cars: about your vehicle {vehicle} ({ref}) we need: {ask}. Please reply at ceylonrentacars.com/list-your-vehicle` },
  { key: 'partnerRejected', group: 'Vehicle owner', label: 'Listing application: not accepted', used: true, when: 'Partner applications → Reject',
    vars: [{ key: 'vehicle', label: 'Vehicle number', sample: 'CBW-0242' }, { key: 'ref', label: 'Application number', sample: 'PA-1042' }],
    text: `Ceylon Rent A Cars: thank you for applying to list {vehicle} ({ref}). We can not accept it at this time. Details: ceylonrentacars.com/list-your-vehicle` },
  { key: 'partnerApproved', group: 'Vehicle owner', label: 'Listing application: approved', used: true, when: 'Partner applications → Approve (with the new owner login, when one is made)',
    vars: [{ key: 'vehicle', label: 'Vehicle number', sample: 'CBW-0242' }, { key: 'site', label: 'Owner sign-in page', sample: 'https://admin.ceylonrentacars.lk' },
      { key: 'username', label: 'Username', sample: 'kamal.perera' }, { key: 'password', label: 'Temporary password', sample: 'x7Pq2mRt' }],
    text: `Ceylon Rent A Cars: your vehicle {vehicle} is approved - welcome aboard![ Owner account: {site} Username: {username} Temporary password: {password} (change it when you sign in).]` },
  { key: 'ownerVehicleBooked', group: 'Vehicle owner', label: 'Car booked', used: true,
    when: 'A booking is saved on their car (no amount for a fixed-amount car)', vars: [V.owner, V.vehicle, V.start, V.end, V.amount],
    text: `Dear {owner},\nGood news - your vehicle has been booked.\n\nVehicle: {vehicle}\nPeriod: {start} to {end}[\nAmount: {amount}]\n\n${SIGN}` },
  { key: 'ownerPayout', group: 'Vehicle owner', label: 'Payout sent', used: true,
    when: 'Settlements → a payout is marked as sent', vars: [V.owner, { key: 'period', label: 'Period', sample: 'November 2026' }, V.amount, { key: 'method', label: 'How it was paid', sample: 'Bank, ref 12345' }],
    text: `Dear {owner},\nYour {period} payout has been sent.\n\nAmount: {amount}\nPaid by: {method}\n\nPlease tap "Confirm received" in your login.\n${SIGN}` },
  { key: 'ownerCreditApproval', group: 'Vehicle owner', label: 'Credit approval code', used: true, required: ['code'],
    when: 'New booking → the customer pays later and the owner must approve', vars: [V.amount, V.customer, V.code],
    text: `${TEAM}: Credit approval\n\nA credit of {amount} for {customer} is being recorded against your vehicle.\n\nApproval code: {code}` },
  { key: 'ownerExpenseLogged', group: 'Vehicle owner', label: 'Expense logged', used: true,
    when: 'An expense is added on their car', vars: [V.owner, V.vehicle, { key: 'category', label: 'Expense type', sample: 'Service' }, V.amount],
    text: `Dear {owner},\nAn expense was logged on your vehicle.\n\nVehicle: {vehicle}\nExpense: {category}\nAmount: {amount}\n\nDetails are in your owner portal.\n${SIGN}` },
  { key: 'ownerInsuranceMissing', group: 'Vehicle owner', label: 'Insurance missing', used: true,
    when: 'Weekly, while a car has no insurance details', vars: [V.owner, V.vehicle, { key: 'reg', label: 'Registration no.', sample: 'CBW-0242' }],
    text: `Dear {owner},\nInsurance details are missing for your vehicle.\n\nVehicle: {vehicle} ({reg})\n\nPlease send them to keep the vehicle active.\n${SIGN}` },
  { key: 'referralPayout', group: 'Vehicle owner', label: 'Referral payout due', used: true,
    when: 'Referrals page → remind the owner', vars: [V.owner, V.amount],
    text: `Dear {owner},\nYou have a referral payout to settle with the referrers.\n\nAmount: {amount}\n\nKindly arrange the settlement.\n${SIGN}` },
  { key: 'ownerHandedOver', group: 'Vehicle owner', label: 'Car handed over', used: false, when: '—', vars: [V.owner, V.vehicle],
    text: `Dear {owner},\nYour vehicle {vehicle} has been handed over to the customer.\n\n${SIGN}` },
  { key: 'ownerReturned', group: 'Vehicle owner', label: 'Car returned', used: false, when: '—', vars: [V.owner, V.vehicle],
    text: `Dear {owner},\nYour vehicle {vehicle} has been returned and is back in the fleet.\n\n${SIGN}` },
  { key: 'ownerPayoutSettled', group: 'Vehicle owner', label: 'Payout settled', used: false, when: '—', vars: [V.owner, V.amount],
    text: `Dear {owner},\nYour payout has been settled.\n\nAmount: {amount}\n\nThank you for partnering with us.\n${SIGN}` },
  { key: 'ownerStatement', group: 'Vehicle owner', label: 'Monthly statement', used: false, when: '—',
    vars: [V.owner, { key: 'month', label: 'Month', sample: 'November' }, { key: 'earnings', label: 'Earnings', sample: 'Rs 120,000' }, { key: 'pending', label: 'Pending payout', sample: 'Rs 40,000' }],
    text: `Dear {owner},\nYour {month} statement:\n\nEarnings: {earnings}\nPending payout: {pending}\n\nFull details are in your owner portal.\n${SIGN}` },
  { key: 'ownerInsuranceExpiry', group: 'Vehicle owner', label: 'Insurance expiry', used: false, when: '—', vars: [V.owner, V.vehicle, V.date],
    text: `Dear {owner},\nThe insurance for your vehicle is expiring.\n\nVehicle: {vehicle}\nExpires: {date}\n\nPlease renew it to keep the vehicle active.\n${SIGN}` },

  // ── Referrer ──────────────────────────────────────────────────────────────
  { key: 'referralConverted', group: 'Referrer', label: 'Referral earned', used: true,
    when: 'A booking they referred is saved', vars: [V.referrer, V.amount],
    text: `Dear {referrer},\nA customer you referred has booked with us.\n\nYour referral fee: {amount}\n\nThank you for the business!\n${SIGN}` },
  { key: 'referralReceived', group: 'Referrer', label: 'Referral paid', used: true,
    when: 'Their referral fee is marked as paid', vars: [V.referrer, V.amount],
    text: `Dear {referrer},\nYour referral payout has been settled.\n\nAmount: {amount}\n\nThank you for referring customers to us.\n${SIGN}` },
  { key: 'referralSummary', group: 'Referrer', label: 'Referral summary', used: false, when: '—',
    vars: [V.referrer, { key: 'month', label: 'Month', sample: 'November' }, V.total, { key: 'bookings', label: 'Number of bookings', sample: '3 bookings' }],
    text: `Dear {referrer},\nYour {month} referral summary:\n\nEarned: {total}\nFrom: {bookings}\n\nThank you!\n${SIGN}` },

  // ── Driver ────────────────────────────────────────────────────────────────
  { key: 'driverAssigned', group: 'Driver', label: 'Driver assigned', used: false, when: '—', vars: [V.driver, V.vehicle, V.customer, V.start],
    text: `Dear {driver},\nYou have a new assignment.\n\nVehicle: {vehicle}\nCustomer: {customer}\nStarts: {start}\n\nPlease check your schedule.\n${SIGN}` },
  { key: 'driverSchedule', group: 'Driver', label: 'Driver schedule', used: false, when: '—', vars: [V.driver, V.vehicle, V.start, V.end],
    text: `Dear {driver},\nTrip reminder:\n\nVehicle: {vehicle}\nFrom: {start}\nTo: {end}\n\nPlease be on time.\n${SIGN}` },
  { key: 'driverLicenseExpiry', group: 'Driver', label: 'Licence expiry', used: false, when: '—', vars: [V.driver, V.date],
    text: `Dear {driver},\nYour driving licence expires on {date}.\n\nPlease renew it to keep accepting trips.\n${SIGN}` },

  // ── Team (internal alerts to the company number) ──────────────────────────
  { key: 'adminNewBooking', group: 'Team', label: 'New booking', used: true, when: 'A booking is saved', vars: [V.customer, V.vehicle, V.start, V.end, V.total],
    text: `${TEAM}: New booking\n\nCustomer: {customer}\nVehicle: {vehicle}\nPeriod: {start} to {end}\nTotal: {total}` },
  { key: 'adminNewInquiry', group: 'Team', label: 'New inquiry', used: true, when: 'An inquiry is added', vars: [V.customer, V.phone, V.vehicle],
    text: `${TEAM}: New inquiry\n\nCustomer: {customer}\nPhone: {phone}[\nVehicle: {vehicle}]\n\nPlease follow up.` },
  { key: 'adminOverdueReturn', group: 'Team', label: 'Overdue return', used: true, when: 'Every morning, while a car is past its return date', vars: [V.customer, V.vehicle, V.end],
    text: `${TEAM} ALERT: Overdue return\n\nVehicle: {vehicle}\nCustomer: {customer}\nWas due: {end}\n\nAction required.` },
  { key: 'adminDailySummary', group: 'Team', label: 'Daily summary', used: true, when: 'Every morning',
    vars: [V.date, { key: 'pickups', label: 'Pickups today', sample: '3' }, { key: 'returns', label: 'Returns due today', sample: '2' }, { key: 'booked', label: 'Booked today', sample: 'Rs 90,000' }],
    text: `${TEAM} daily summary - {date}\n\nPickups: {pickups}\nReturns due: {returns}\nBooked today: {booked}` },
  { key: 'profileOtp', group: 'Team', label: 'Profile phone code', used: true, required: ['code'], when: 'Settings → verifying your own phone number', vars: [V.code],
    text: `${TEAM} verification code: {code}` },
  { key: 'adminPaymentOverdue', group: 'Team', label: 'Payment overdue', used: false, when: '—', vars: [V.customer, V.balance, { key: 'days', label: 'Days', sample: '7' }],
    text: `${TEAM} ALERT: Payment overdue\n\nCustomer: {customer}\nBalance: {balance}\nOverdue: {days} days\n\nPlease follow up.` },
  { key: 'adminInsuranceDue', group: 'Team', label: 'Insurance due', used: false, when: '—', vars: [V.vehicle, V.date],
    text: `${TEAM}: Insurance due\n\nVehicle: {vehicle}\nExpires: {date}\n\nPlease arrange renewal.` },
  { key: 'adminDamageReported', group: 'Team', label: 'Damage reported', used: false, when: '—', vars: [V.vehicle, { key: 'detail', label: 'What happened', sample: 'Scratch on the rear door' }],
    text: `${TEAM} ALERT: Damage reported\n\nVehicle: {vehicle}\nDetails: {detail}\n\nReview required.` },
  { key: 'adminReferralUnsettled', group: 'Team', label: 'Referral unsettled', used: false, when: '—', vars: [V.owner, V.amount],
    text: `${TEAM}: Referral fees unsettled\n\nOwner: {owner}\nAmount: {amount}\n\nPlease follow up.` },
];

export const SMS_TEMPLATE = Object.fromEntries(SMS_TEMPLATES.map((t) => [t.key, t])) as Record<string, SmsTemplateInfo>;

// ── The changed wording (app_settings 'sms_templates') ──────────────────────
export interface SmsTemplatesSetting { texts: Record<string, string>; updated_by?: string; updated_at?: string }
let custom: Record<string, string> = {};

/** Read the changed wording; call after sign-in (App.tsx) and after saving. Never throws. */
export async function loadSmsTemplates(): Promise<SmsTemplatesSetting> {
  if (!supabaseEnabled) return { texts: custom };
  try {
    const { data, error } = await supabase.from('app_settings').select('value, updated_at').eq('key', 'sms_templates').maybeSingle();
    if (error) throw error;
    const v = (data?.value ?? {}) as Partial<SmsTemplatesSetting>;
    custom = v.texts ?? {};
    return { texts: custom, updated_by: v.updated_by, updated_at: data?.updated_at as string | undefined };
  } catch {
    return { texts: custom };
  }
}

/** Save the changed wording (only texts that differ from the built-in one are kept) */
export async function saveSmsTemplates(texts: Record<string, string>, by: string): Promise<SmsTemplatesSetting> {
  const changed = Object.fromEntries(Object.entries(texts).filter(([k, t]) => SMS_TEMPLATE[k] && t.trim() && t.trim() !== SMS_TEMPLATE[k].text));
  if (supabaseEnabled) {
    const { error } = await supabase.from('app_settings')
      .upsert({ key: 'sms_templates', value: { texts: changed, updated_by: by }, updated_at: new Date().toISOString() }, { onConflict: 'key' });
    if (error) throw error;
    return loadSmsTemplates();
  }
  custom = changed;
  return { texts: custom, updated_by: by, updated_at: new Date().toISOString() };
}

/** For tests and the offline demo */
export const setSmsTemplateTexts = (texts: Record<string, string>) => { custom = { ...texts }; };

/** The wording in use for one text */
export const templateText = (key: string) => custom[key]?.trim() || SMS_TEMPLATE[key]?.text || '';

/** Fill {values} in; a [part] is dropped when a {value} inside it is empty. Unknown {values} stay as written. */
export function fillTemplate(text: string, vals: Record<string, string | number | null | undefined>): string {
  const val = (k: string) => (vals[k] == null ? '' : String(vals[k]));
  const put = (s: string) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vals ? val(k) : m));
  return text
    .replace(/\[([^[\]]*\{\w+\}[^[\]]*)\]/g, (_m, inner: string) => ([...inner.matchAll(/\{(\w+)\}/g)].some(([, k]) => !val(k).trim()) ? '' : put(inner)))
    .replace(/\{(\w+)\}/g, (m, k: string) => (k in vals ? val(k) : m))
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/** The text one template makes with these values */
export const smsText = (key: string, vals: Record<string, string | number | null | undefined>) => fillTemplate(templateText(key), vals);

/** Example values, for the preview */
export const sampleValues = (t: SmsTemplateInfo) => Object.fromEntries(t.vars.map((v) => [v.key, v.sample]));

// ── SMS units: what one text costs ──────────────────────────────────────────
const GSM = new Set('@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà');
const GSM_EXT = new Set('^{}\\[~]|€');
/** characters, units, and whether the text went Unicode (70 a unit) */
export function smsUnits(text: string): { chars: number; units: number; unicode: boolean; bad: string[] } {
  const chars = [...text];
  const bad = [...new Set(chars.filter((c) => !GSM.has(c) && !GSM_EXT.has(c)))];
  if (bad.length) {
    const n = chars.length;
    return { chars: n, units: n <= 70 ? 1 : Math.ceil(n / 67), unicode: true, bad };
  }
  const n = chars.reduce((s, c) => s + (GSM_EXT.has(c) ? 2 : 1), 0);
  return { chars: n, units: n <= 160 ? 1 : Math.ceil(n / 153), unicode: false, bad };
}

// ── The texts, as the rest of the app calls them ────────────────────────────
export const smsTemplates = {
  /** with the booking confirmation link when there is one (a text saved before the link was part of it gets it added at the end) */
  bookingConfirmation: (name: string, vehicle: string, start: string, end: string, total: number, receipt?: string) => {
    const t = smsText('bookingConfirmation', { name, vehicle, start, end, total: rs(total), receipt: receipt ?? '' });
    return receipt && !t.includes(receipt) ? `${t}\n\nView your booking confirmation:\n${receipt}` : t;
  },
  /** what the customer is asked for (items) and the photos to WhatsApp (empty = none) */
  customerDetailsRequest: (name: string, booking: string, items: string, photos: string) =>
    smsText('customerDetailsRequest', { name, booking, items, photos }),
  partnerNeedsInfo: (vehicle: string, ref: string, ask: string) => smsText('partnerNeedsInfo', { vehicle, ref, ask }),
  partnerRejected: (vehicle: string, ref: string) => smsText('partnerRejected', { vehicle, ref }),
  partnerApproved: (vehicle: string, login?: { site: string; username: string; password: string }) =>
    smsText('partnerApproved', { vehicle, site: login?.site ?? '', username: login?.username ?? '', password: login?.password ?? '' }),
  bookingModified: (name: string, vehicle: string, start: string, end: string) =>
    smsText('bookingModified', { name, vehicle, start, end }),
  bookingCancelled: (name: string, vehicle: string) => smsText('bookingCancelled', { name, vehicle }),
  /** with the filled receipt's link when there is one (a text saved before the link existed gets it added at the end) */
  paymentReceived: (name: string, amount: number, balance: number, receipt?: string, how: { kind?: string; method?: string } = {}) => {
    const v = { name, amount: rs(amount), what: whatPaid(how.kind), method: methodPhrase(how.method), receipt: receipt ?? '' };
    const t = (balance > 0 ? smsText('paymentReceived', { ...v, balance: rs(balance) }) : smsText('paymentReceivedFull', v)).replace(/ +\./g, '.');   // no method known: "your payment."
    return receipt && !t.includes(receipt) ? `${t}\n\nReceipt: ${receipt}` : t;
  },
  paymentReminder: (name: string, balance: number) => smsText('paymentReminder', { name, balance: rs(balance) }),
  pickupReminder: (name: string, vehicle: string, start: string, location?: string) => smsText('pickupReminder', { name, vehicle, start, place: location }),
  vehicleHandedOver: (name: string, vehicle: string, date?: string) => smsText('vehicleHandedOver', { name, vehicle, date: date ?? '' }),
  /** the rental started; the customer says they paid by bank transfer / online — not received yet */
  rentalStartedTransfer: (name: string, vehicle: string, started: string, p: { amount: number; method?: string; deposit: number }, date?: string) =>
    smsText('rentalStartedTransfer', { name, vehicle, started, amount: rs(p.amount), method: transferWord(p.method), deposit: p.deposit > 0 ? rs(p.deposit) : '', date: date ?? '' }),
  /** Finance verified the transfer: confirmed, with the receipt */
  transferConfirmed: (name: string, amount: number, method: string | undefined, balance: number, receipt?: string) =>
    smsText('transferConfirmed', { name, amount: rs(amount), method: transferWord(method), balance: balance > 0 ? rs(balance) : '', receipt: receipt ?? '' }),
  /** the rental started and money was handed over: total (deposit included), the deposit part, what's still due (0 = left out) */
  rentalStartedPaid: (name: string, vehicle: string, started: string, p: { amount: number; method?: string; deposit: number; balance: number }, date?: string, receipt?: string) =>
    smsText('rentalStartedPaid', { name, vehicle, started, amount: rs(p.amount), method: methodPhrase(p.method), deposit: p.deposit > 0 ? rs(p.deposit) : '',
      balance: p.balance > 0 ? rs(p.balance) : '', date: date ?? '', receipt: receipt ?? '' }).replace(/ +\./g, '.').replace(/ +,/g, ','),
  /** balance 0 = paid in full (the Balance due line is left out) */
  /** "we've received the vehicle — the final bill follows" (the team recorded the return; Finance completes the bill) */
  returnReceived: (name: string, vehicle: string, date: string) => smsText('returnReceived', { name, vehicle, date }),
  paymentReceipt: (name: string, number: string, receipt: string, how: { kind?: string; method?: string; amount?: number } = {}) =>
    smsText('paymentReceipt', { name, number, receipt, what: whatPaid(how.kind), amount: how.amount != null ? rs(how.amount) : '', method: methodPhrase(how.method) }).replace(/ of  /g, ' ').replace(/ +:/g, ':'),
  chequeReceived: (name: string, amount: number, kind: string, cheque?: string) =>
    smsText('chequeReceived', { name, amount: rs(amount), what: whatPaid(kind), cheque: cheque ?? '' }),
  chequeCleared: (name: string, amount: number, balance: number, cheque?: string, receipt?: string) =>
    smsText('chequeCleared', { name, amount: rs(amount), cheque: cheque ?? '', balance: balance > 0 ? rs(balance) : '', receipt: receipt ?? '' }),
  chequeBounced: (name: string, amount: number, cheque?: string) => smsText('chequeBounced', { name, amount: rs(amount), cheque: cheque ?? '' }),
  /** the final bill; balance 0 = paid in full (that line is left out). With the invoice link, the feedback link is left
   *  out (one link keeps the text short) */
  rentalCompleted: (name: string, vehicle: string, total: number, paid: number, balance: number, invoice?: string, link = 'ceylonrentacars.lk/feedback') =>
    smsText('rentalCompleted', { name, vehicle, total: rs(total), paid: rs(paid), balance: balance > 0 ? rs(balance) : '', invoice: invoice ?? '', link: invoice ? '' : link }),
  returnReminder: (name: string, vehicle: string, end: string) => smsText('returnReminder', { name, vehicle, end }),
  overdueReturn: (name: string, vehicle: string, end: string) => smsText('overdueReturn', { name, vehicle, end }),
  extraCharge: (name: string, reason: string, amount: number) => smsText('extraCharge', { name, reason, amount: rs(amount) }),
  depositRefund: (name: string, amount: number) => smsText('depositRefund', { name, amount: rs(amount) }),
  pickupOtp: (code: string) => smsText('pickupOtp', { code }),
  thankYouFeedback: (name: string, link?: string) => smsText('thankYouFeedback', { name, link }),

  /** amount null = a fixed-amount car: the owner is not told what the rental earned */
  ownerVehicleBooked: (owner: string, vehicle: string, start: string, end: string, amount: number | null) =>
    smsText('ownerVehicleBooked', { owner, vehicle, start, end, amount: amount == null ? '' : rs(amount) }),
  ownerHandover: (owner: string, vehicle: string, action: 'handed over' | 'returned') =>
    smsText(action === 'returned' ? 'ownerReturned' : 'ownerHandedOver', { owner, vehicle }),
  ownerPayoutSettled: (owner: string, amount: number) => smsText('ownerPayoutSettled', { owner, amount: rs(amount) }),
  ownerPayout: (owner: string, period: string, amount: number, method: string) => smsText('ownerPayout', { owner, period, amount: rs(amount), method }),
  ownerCreditApproval: (customer: string, amount: number, code: string) => smsText('ownerCreditApproval', { customer, amount: rs(amount), code }),
  ownerStatement: (owner: string, month: string, earnings: number, pending: number) =>
    smsText('ownerStatement', { owner, month, earnings: rs(earnings), pending: rs(pending) }),
  referralPayout: (owner: string, amount: number) => smsText('referralPayout', { owner, amount: rs(amount) }),
  ownerInsuranceExpiry: (owner: string, vehicle: string, date: string) => smsText('ownerInsuranceExpiry', { owner, vehicle, date }),
  ownerInsuranceMissing: (owner: string, vehicle: string, reg: string) => smsText('ownerInsuranceMissing', { owner, vehicle, reg }),
  ownerExpenseLogged: (owner: string, vehicle: string, category: string, amount: number) =>
    smsText('ownerExpenseLogged', { owner, vehicle, category, amount: rs(amount) }),

  referralConverted: (referrer: string, fee: number) => smsText('referralConverted', { referrer, amount: rs(fee) }),
  referralReceived: (referrer: string, amount: number) => smsText('referralReceived', { referrer, amount: rs(amount) }),
  referralSummary: (referrer: string, month: string, total: number, count: number) =>
    smsText('referralSummary', { referrer, month, total: rs(total), bookings: `${count} booking${count !== 1 ? 's' : ''}` }),

  driverAssigned: (driver: string, vehicle: string, customer: string, start: string) => smsText('driverAssigned', { driver, vehicle, customer, start }),
  driverSchedule: (driver: string, vehicle: string, start: string, end: string) => smsText('driverSchedule', { driver, vehicle, start, end }),
  driverLicenseExpiry: (driver: string, date: string) => smsText('driverLicenseExpiry', { driver, date }),

  creditReminder: (name: string, amount: number, count: number) =>
    smsText('creditReminder', { name, amount: rs(amount), bookings: `${count} booking${count !== 1 ? 's' : ''}` }),

  adminNewBooking: (customer: string, vehicle: string, start: string, end: string, total: number) =>
    smsText('adminNewBooking', { customer, vehicle, start, end, total: rs(total) }),
  adminNewInquiry: (customer: string, phone: string, vehicle?: string) => smsText('adminNewInquiry', { customer, phone, vehicle }),
  adminOverdueReturn: (customer: string, vehicle: string, end: string) => smsText('adminOverdueReturn', { customer, vehicle, end }),
  adminPaymentOverdue: (customer: string, balance: number, days: number) => smsText('adminPaymentOverdue', { customer, balance: rs(balance), days }),
  adminInsuranceDue: (vehicle: string, date: string) => smsText('adminInsuranceDue', { vehicle, date }),
  adminDamageReported: (vehicle: string, detail: string) => smsText('adminDamageReported', { vehicle, detail }),
  adminDailySummary: (date: string, pickups: number, returns: number, revenue: number) =>
    smsText('adminDailySummary', { date, pickups, returns, booked: rs(revenue) }),
  adminReferralUnsettled: (owner: string, amount: number) => smsText('adminReferralUnsettled', { owner, amount: rs(amount) }),
  profileOtp: (code: string) => smsText('profileOtp', { code }),
};
