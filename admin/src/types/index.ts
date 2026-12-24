export type VehicleStatus = 'Available' | 'Reserved' | 'Ongoing' | 'Maintenance' | 'Service' | 'Not available';

export interface Customer {
  id: string;
  name: string;
  phone: string;
  email?: string;
  nic?: string;
  address?: string;
  notes?: string;
  smsOptIn?: boolean;   // SMS consent (defaults to true when undefined)
  doNotRent?: boolean;  // flagged — warn staff before renting to them again
  doNotRentReason?: string;
  createdAt: string;
}

export interface Insurance {
  provider: string;
  policyNumber: string;
  expiryDate: string;
  premium: number;
}

export interface Vehicle {
  id: string;
  vehicleNumber: string;
  brand: string;
  model: string;
  year: number;
  ownerId: string;
  dailyRent: number;
  extraKmRate?: number;      // Rs per km beyond included km
  includedKmPerDay?: number; // free km per rental day (default 100)
  status: VehicleStatus;
  insurance: Insurance;
  revenue: number;
  rentCount: number;
  imageUrl?: string;
  imageUrls?: string[];      // legacy local-only list; superseded by the three image kinds below
  // imageUrl (above) = ADMIN image: transparent cut-out shown on the admin cards
  heroImageUrl?: string;     // HERO image shown on the website (vehicle cards + homepage banner) — one of heroImages
  heroImages?: string[];     // up to 3 hero images; heroImageUrl says which one is shown
  photoUrls?: string[];      // VEHICLE photos: real photos customers browse in the details
  color?: string;
  seats?: number;
  fuelType?: string;
  transmission?: string;
  mileage?: number;
  fuelEfficiency?: number | null;   // km per litre
  tankCapacity?: number | null;     // litres
  hillSuitable?: boolean | null;    // OK for steep hill-country roads (Kandy, Nuwara Eliya, Ella…); null = not set
  createdAt: string;
  // Ceylon Rent A Cars website listing (managed on the Website page)
  webFeatured?: boolean;
  webOrder?: number;
  webCategory?: string;
  webBadge?: string;
  webLocation?: string;
  webPrice?: number;
  webWedding?: boolean;             // shown on the website's Wedding Cars page
  weddingOnly?: boolean;            // a wedding car only: not rented out, kept off the website's rental pages
  webHidden?: boolean;              // kept off every website page (asked when the car is taken out of use) — vehicles.web_hidden, security/41
  wedding?: WeddingDetails | null;  // its wedding hire terms (wedding cars)
  weddingStage?: import('../lib/weddingStage').WeddingStage | null;   // its place on that page's podium (null = automatic)
  ownerTerms?: OwnerTerms | null;   // a fixed amount to the owner instead of a share of each rental (vehicles.owner_terms)
  /** the commission agreed with the owner for a share of each rental (vehicles.owner_share, security/29); null = the company default */
  ownerShare?: OwnerShare | null;
}

/** How the company takes its commission on a car's rentals, as agreed with its owner */
export interface OwnerShare { type: 'percent' | 'percent_min' | 'per_day' | 'fixed'; value: number; min?: number }

/**
 * The car is with the company for a fixed amount: the owner is paid that amount whether the car is rented or not,
 * and the company keeps every rental in full (no commission split). Bookings starting inside the term follow this.
 *   monthly  Rs amount for each month from start to end (part months by days)
 *   term     Rs amount once, for the whole term, paid in the month it ends
 */
export interface OwnerTerms {
  type: 'fixed';
  schedule: 'monthly' | 'term';
  amount: number;
  start: string;        // YYYY-MM-DD
  end?: string | null;  // YYYY-MM-DD (needed for 'term'; open-ended monthly if empty)
  note?: string;
}

/** A wedding car's hire terms (vehicles.wedding_details). The price shows on the website only when showPrice is on. */
export interface WeddingDetails {
  decoration?: 'included' | 'extra' | 'none';   // decoration in the price / for an extra charge / not offered
  packagePrice?: number | null;                 // Rs for the package
  hours?: number | null;                        // hours in the package
  extraHour?: number | null;                    // Rs for each hour over
  showPrice?: boolean;                          // show "From Rs …" on the Wedding Cars page
  highlights?: string;                          // e.g. "White ribbons · flower bouquet · red carpet"
  cutout?: string | null;                       // the decorated car, cut out: the Wedding Cars page shows it (else the admin image)
  photos?: string[];                            // decorated-car photos, in order
}

/** Customer review of a vehicle, recorded in the admin and shown on the website when published */
export interface VehicleReview {
  id: string;
  vehicleId: string;
  bookingId?: string;
  customerName: string;
  rating: number;            // 1–5
  comment?: string;
  published: boolean;
  createdAt: string;
}

export interface Owner {
  id: string;
  name: string;
  phone: string;
  email: string;
  address?: string;
  bankName?: string;
  branchName?: string;
  accountNumber?: string;
  accountHolderName?: string;
  nic?: string;         // captured during login-profile setup
  username?: string;    // the owner's login username
  commissionRate: number;
  totalEarnings: number;
  pendingPayout: number;
  smsOptIn?: boolean;   // SMS consent (defaults to true when undefined)
  createdAt: string;
}

/** A vehicle owner's application from the website ("List your vehicle") — table partner_applications */
export type PartnerAppStatus = 'Pending' | 'Under review' | 'Needs info' | 'Approved' | 'Rejected' | 'Withdrawn';
export type PartnerDocKind = 'cr' | 'revenueLicence' | 'insurance' | 'nicFront' | 'nicBack';
export type InspectionMethod = 'Physical' | 'Video call' | 'Photos & documents' | 'Other';
export interface PartnerInspection {
  method: InspectionMethod;
  date?: string;
  status: 'Planned' | 'Done';
  result?: 'Passed' | 'Failed' | 'Needs work';
  notes?: string;
  by?: string;
}
export interface PartnerApplication {
  id: string;                 // PA-XXXXXX
  applicantType: 'individual' | 'company';
  status: PartnerAppStatus;
  phone: string;              // verified, 94XXXXXXXXX
  name: string;
  email?: string;
  nic: string;
  address: string;
  city?: string;
  vehicleNumber: string;
  brand: string;
  model: string;
  year?: number;
  category?: string;
  color?: string;
  seats?: number;
  transmission?: string;
  fuelType?: string;
  mileage?: number;
  askingDaily?: number;
  askingMonthly?: number;
  priceNotes?: string;
  availableFrom?: string;
  notes?: string;
  photos: string[];           // paths in the private partner-files bucket
  documents: Partial<Record<PartnerDocKind, string>>;
  agreement: { version: string; text: string; name: string; signature: string; acceptedAt: string };
  infoRequest?: string;
  applicantReply?: string;
  reviewNotes?: string;
  inspection?: PartnerInspection;
  /** the owner check call — questions and answers (lib/partnerVerification.ts) */
  verification?: import('../lib/partnerVerification').Verification;
  /** the marketing first call — how the owner responded, and the OK (lib/partnerFirstCall.ts) */
  firstCall?: import('../lib/partnerFirstCall').FirstCall;
  agreedDaily?: number;
  agreedMonthly?: number;
  commissionRate?: number;
  decisionReason?: string;
  ownerId?: string;
  vehicleId?: string;
  decidedBy?: string;
  decidedAt?: string;
  history: { at: string; by: string; text: string }[];
  createdAt: string;
  updatedAt: string;
}

export interface BookingQuotation {
  startLocation: string;
  endLocation: string;
  stops: string[];
  isRoundTrip: boolean;
  totalKm: number;          // manually entered estimated km
}

export interface VehicleHandover {
  id: string;
  bookingId: string;
  vehicleId: string;
  type: 'delivery' | 'return';
  location: string;
  dateTime: string;
  mileage: number;
  fuelLevel: string;
  notes?: string;
  extraKm?: number;
  extraKmCharge?: number;
  finalAmount?: number;
  createdAt: string;
}

export interface Booking {
  id: string;
  vehicleId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  customerNIC?: string;
  startDate: string;
  endDate: string;
  startTime?: string;        // 'HH:mm' scheduled pickup time (for same-day turnaround availability)
  endTime?: string;          // 'HH:mm' scheduled return time
  waiveExtraDay?: boolean;   // owner-approved: don't bill a partial day past a whole 24h multiple
  rentalType?: 'Hourly' | 'Daily' | 'Monthly'; // how the rental is charged (missing = Daily)
  rentalUnits?: number;      // hours (Hourly) or calendar months (Monthly)
  unitRate?: number;         // price per hour / per month
  totalDays: number;
  totalAmount: number;
  estimatedAmount?: number;  // from quotation calculator
  paidAmount: number;
  status: 'Confirmed' | 'Ongoing' | 'Completed' | 'Cancelled';
  referral?: string;         // WHO brought the customer: owner name / third-party name / 'Direct'
  channel?: string;          // HOW they reached us: Walk-in, WhatsApp, Facebook… (lib/channels.ts)
  /** The company's share of the rental (lib/companyShare.ts) — missing on bookings made before it existed (= 0) */
  companyShareType?: 'percent' | 'percent_min' | 'per_day' | 'fixed';
  companyShareValue?: number;  // the % or the rupees
  companyShareMin?: number;    // percent_min: the minimum per day
  /** Extra km split per km (set at the return): the company keeps companyKmRate for each of companyKmKm km out of the
   *  extra-km charge companyKmCharge; the rest of that charge is the owner's. The rent part keeps its own method. */
  companyKmRate?: number;
  companyKmKm?: number;
  companyKmCharge?: number;
  /** A part day (daily rentals): one of the totalDays — e.g. picked up in the evening — charged this agreed amount
   *  instead of a full day's rate (lib/partDay.ts) */
  partDayAmount?: number;
  /** How the rent was set when booking (daily rentals): the car's standard rate, an agreed rate per day, or an agreed total */
  priceMode?: 'standard' | 'perDay' | 'total';
  /** The car's standard daily rate at the time of booking */
  standardRate?: number;
  referralFeeType?: 'fixed' | 'percent'; // how the referral fee is entered
  referralFeeValue?: number; // raw input: rupees (fixed) or percent (percent)
  referralFee?: number;      // resolved rupee amount paid to the referrer
  referralPaid?: boolean;    // has the referral fee been paid out to the referrer
  referralPaidAt?: string;   // ISO timestamp when the referral fee was settled
  notes?: string;
  createdAt: string;
  pickupLocation?: string;
  dropLocation?: string;
  driverId?: string;
  quotation?: BookingQuotation;
  depositType?: 'cash' | 'vehicle' | 'other';
  depositAssetDescription?: string;        // vehicle: "Model | Color | VehicleNo"; other: free text
  depositAmount?: number;
  depositReturned?: number;
  depositDeduction?: number;
  depositNotes?: string;

  // ── Return / payment details ──────────────────────────────────────────────
  pickupAt?: string;          // ISO datetime the vehicle was handed over
  returnAt?: string;          // ISO datetime the vehicle was returned
  advanceAmount?: number;     // advance paid up-front (separate from paidAmount)
  discount?: number;          // discount given off the bill
  extraCharges?: number;      // extra charges added to the bill (e.g. extra km, damage)
  paymentMethod?: string;     // Cash / Card / Bank Transfer / Online
  // ── Credit (due transferred to the customer's account) ────────────────────
  creditAmount?: number;      // outstanding balance recorded as customer credit
  creditSettled?: boolean;    // true once the credit has been collected
  creditResponsibility?: 'self' | 'owner' | 'company'; // who is liable for the credit
  badDebt?: number;           // amount written off as unrecoverable
  insertedByAdmin?: boolean;  // true when admin entered this booking on behalf of an owner

  // ── Full booking record (stored as JSON columns — see supabase/fix-missing-columns.sql) ──
  payments?: PaymentEntry[];        // every payment / refund / deposit movement, oldest first
  customerInfo?: CustomerInfo;      // licence, nationality, emergency contact
  documents?: BookingDocument[];    // licence / ID photos, signed agreement, receipts
  checklists?: { pickup?: HandoverChecklist; return?: HandoverChecklist; replacements?: ManualReplacement[] };
  charges?: ExtraCharge[];          // fines, tolls, damage — added during or after the rental
  exchanges?: VehicleExchange[];    // mid-trip vehicle exchanges, oldest first; vehicleId is the car the customer has now
  payoutAdjustments?: PayoutAdjustment[];  // deductions from a car owner's payout (e.g. their share of a breakdown repair)
  agreement?: RentalAgreement;
  activity?: ActivityEntry[];       // what happened to this booking, oldest first
  internalNotes?: string;           // staff only — never shown to the customer
  /** A personal booking (not company business): kept on record and blocks the car, but left out of the
   *  company accounts, revenue, commissions, owner payouts and credit (security/28_personal_bookings.sql) */
  personal?: boolean;
  /** the owner who entered this booking themselves (their own customer — they see the full details) (security/30) */
  enteredByOwner?: string;
  /** who took the booking — the login that created it, stamped by the database (security/38) */
  createdBy?: string;
  /** "the customer says they paid": reported by the team, recorded (or turned down) by Finance (security/38) */
  paymentReports?: PaymentReport[];
}

/**
 * A payment the customer says they made, reported by someone who doesn't record money (e.g. Bookings &
 * Customer Care). It waits on Payment checks until Finance records it as a payment or marks it not received.
 */
export interface PaymentReport {
  id: string;
  at: string;               // ISO, when it was reported
  by: string;
  kind: 'Advance' | 'Payment';
  amount: number;
  method: string;           // Cash / Bank transfer / Card / Online
  reference?: string;       // bank reference, slip no.…
  note?: string;
  status: 'reported' | 'recorded' | 'rejected';
  handledBy?: string;
  handledAt?: string;
  handledNote?: string;
  /** the payment it became in the payment log */
  paymentId?: string;
  /** a cheque (method 'Cheque'): pending verification and clearance until Finance marks it cleared (→ the payment log)
   *  or not cleared (status 'rejected') */
  chequeNo?: string;
  bank?: string;
  chequeDate?: string;  // yyyy-MM-dd, the date written on the cheque
}

export type PaymentKind = 'Payment' | 'Advance' | 'Refund' | 'Deposit received' | 'Deposit returned';
export interface PaymentEntry {
  id: string;
  at: string;             // ISO
  kind: PaymentKind;
  amount: number;         // always positive; the kind says which way it moves
  method: string;         // Cash / Bank transfer / Card / Online
  receiptNo?: string;
  note?: string;
  by: string;
  /** the company account the money went into / came out of (Company accounts); missing = by the method's usual account */
  accountId?: string;
  /** taken at the pickup (the handover form) — told to the customer in the "rental started" text */
  atPickup?: boolean;
  /** money taken by the team (e.g. at the handover): counted as paid, but Finance still has to confirm it reached the company */
  toVerify?: boolean;
  verifiedBy?: string;
  verifiedAt?: string;
}

/** The company's cash box / bank accounts (security/18_company_accounts.sql) */
export interface CompanyAccount {
  id: string; name: string; kind: 'cash' | 'bank' | 'card' | 'online';
  bankName?: string; accountNo?: string; openingBalance: number; openingDate: string; active: boolean;
}
/** A company running cost not tied to a car (rent, electricity, salaries, ads…) */
export interface CompanyExpense {
  id: string; date: string; category: string; amount: number; description: string;
  accountId?: string; receiptPath?: string; private: boolean;
  status: 'pending' | 'approved' | 'rejected' | 'paid';
  requestedBy?: string; approvedBy?: string; approvedAt?: string; reviewNote?: string; paidOn?: string; paidBy?: string; createdAt?: string;
}
export interface AccountTransfer { id: string; date: string; fromAccount: string; toAccount: string; amount: number; note?: string; byName?: string }
export interface MonthClose { period: string; closedBy?: string; closedAt?: string; summary: Record<string, number>; note?: string }

export interface CustomerInfo {
  nationality?: string;
  licenceNumber?: string;
  licenceExpiry?: string;     // yyyy-MM-dd
  licenceType?: 'Sri Lankan' | 'Foreign';
  idp?: boolean;              // International Driving Permit (foreign licence)
  passportNumber?: string;
  address?: string;
  emergencyName?: string;
  emergencyPhone?: string;
}

export type DocumentKind = 'Driving licence' | 'NIC / Passport' | 'Signed agreement' | 'Proof of address' | 'Payment proof' | 'Damage photo' | 'Other';
export interface BookingDocument {
  id: string;
  kind: DocumentKind;
  name: string;
  path: string;           // storage path in the private "booking-files" bucket (or a data URL offline)
  uploadedAt: string;
  by: string;
}

/** Which counter a km reading was read from: the main odometer, or a trip meter the driver can reset */
export type KmMeter = 'odo' | 'A' | 'B' | 'C';

/**
 * A breakdown replacement typed in with a past (manual) booking — kept on the booking
 * (checklists.replacements), so the km of every car count like a live breakdown swap.
 */
export interface ManualReplacement {
  id: string;
  source: 'fleet' | 'partner';
  replacementVehicleId?: string;
  /** another company's car */
  partnerName?: string; partnerVehicle?: string; partnerReg?: string;
  outAt: string;
  backAt: string;
  /** the booked car came back to the customer, or the customer kept the replacement to the end */
  outcome: 'swapped_back' | 'customer_kept';
  originalOdometer?: number; replacementOdometerOut?: number; replacementOdometerIn?: number; originalOdometerBack?: number;
  meters?: Partial<Record<'originalOdometer' | 'replacementOdometerOut' | 'replacementOdometerIn' | 'originalOdometerBack', KmMeter>>;
  reason?: string;
  /** what the replacement's owner gets for it (a payout line) */
  payout?: number;
  payoutId?: string;
}

export interface HandoverChecklist {
  at: string;             // ISO — the actual handover time
  by: string;
  /** absent = not recorded (allowed only for a recovery, where staff can't always read it) */
  odometer?: number;
  /** the reading is from a trip meter (Trip A/B/C), not the main odometer — absent = odometer */
  meter?: KmMeter;
  fuel: string;           // 'Full' | '3/4' | '1/2' | '1/4' | 'Empty'
  items: Record<string, boolean>;   // spare tyre, jack, documents…
  damage?: string;        // scratches / dents noted
  photos?: string[];      // storage paths
  signature?: string;     // customer's signature (data URL)
  notes?: string;
  /** Set when the company took the vehicle back (non-payment, fraud…) — the booking shows as "Recovered" */
  recovery?: VehicleRecovery;
  /** the return was recorded by someone who doesn't handle money (Fleet): the rental is complete, Finance completes the
   *  bill (lib/billing.ts) — then billedAt / billedBy are set */
  billPending?: boolean;
  billedAt?: string;
  billedBy?: string;
  /** pickup: why no money was taken at the handover (asked when the bill isn't paid in full) */
  noPaymentReason?: string;
}

export type RecoveryReason = 'Non-payment' | 'Fraud / false details' | 'Agreement broken' | 'Misuse / unsafe use' | 'Not returned on time' | 'Other';
export interface VehicleRecovery {
  reason: RecoveryReason;
  details: string;
  policeRef?: string;          // police complaint / entry number, if one was made
  customerFlagged?: boolean;   // added to the do-not-rent list at recovery
}

export type ChargeKind = 'Traffic fine' | 'Toll' | 'Parking' | 'Damage' | 'Fuel' | 'Late return' | 'Cleaning' | 'Other'
  /** a company driver took the car to the customer or brought it back (airport, hotel…) — passed on to the driver, not the owner */
  | 'Driver'
  /** money off the bill (negative amount) — e.g. the customer paid for new tyres for the car */
  | 'Deduction';
/**
 * A deduction from (or, if negative, an addition to) what one car's owner earns on a booking —
 * e.g. the owner's share of a breakdown repair, or days a partner vehicle covered. Kept on the
 * booking so every recalculation of the payout keeps it; reversed, never deleted.
 */
export interface PayoutAdjustment {
  id: string;
  vehicleId: string;          // whose part of the booking it applies to
  amount: number;             // + deducted from the payout, − added
  reason: string;
  source?: string;            // e.g. breakdown incident ref
  by: string;
  at: string;
  reversedAt?: string;
  reversedBy?: string;
}

/** What staff enter on the Exchange vehicle screen */
export interface ExchangeInput {
  at: string;                 // ISO
  by: string;
  toVehicleId: string;
  fromDays: number;           // days with the old car (suggested, can be corrected)
  reason: string;
  details?: string;
  returned: { odometer: number; fuel: string; damage?: string };
  delivered: { odometer: number; fuel: string };
  location?: string;
  damage?: { description: string; payer: DamagePayer; amount?: number };
  compensation?: { amount: number; paidBy: 'Customer' | 'Company' };
  oldCarTo: 'Maintenance' | 'Available';
}

/** Damage found when a car is exchanged mid-trip */
export type DamagePayer = 'Customer' | 'Insurance' | 'Company' | 'Owner' | 'Undecided';

/**
 * One mid-trip exchange: the customer gives back `fromVehicleId` and continues in `toVehicleId`.
 * The old car's part of the trip is fixed here (days, share of the price, owner payout); the
 * current car's part is the rest of the booking (lib/exchange.ts → legsOf).
 */
export interface VehicleExchange {
  id: string;
  at: string;                 // ISO — when the cars were exchanged
  by: string;
  fromVehicleId: string;      // car taken back
  toVehicleId: string;        // replacement
  fromDays: number;           // days the old car was with the customer (this part of the trip)
  fromRevenue: number;        // share of the booking price for those days
  fromPayout: number;         // what the old car's owner earns for them (referral fee already taken off)
  toRate: number;             // replacement's daily rent at the time — its owner earns this per day
  commissionId: string;       // the commission row for the old car's part
  reason: string;
  details?: string;
  pickup?: HandoverChecklist; // the old car's original pickup checklist (the booking's pickup is now the replacement's)
  returned: { odometer: number; fuel: string; damage?: string; photos?: string[] };
  delivered: { odometer: number; fuel: string };
  kmDriven?: number;          // old car: returned − pickup odometer
  damage?: { description: string; payer: DamagePayer; amount?: number };
  compensation?: { amount: number; paidBy: 'Customer' | 'Company' };   // old car owner's lost days
  /** planned before the trip: the customer starts with fromVehicleId (the booked car is busy / not ready)
   *  and changes to the booked car at `at`. The readings are filled in when the change is done. */
  planned?: boolean;
  /** planned start: the stand-in's daily rate (what its owner earns per day) */
  rate?: number;
}

export interface ExtraCharge {
  id: string;
  kind: ChargeKind;
  amount: number;
  date: string;           // yyyy-MM-dd
  note?: string;
  status: 'Charged' | 'Waived';
  by: string;
  at: string;
  /** a Deduction the car owner carries (their car's tyres / parts): the payout adjustment on this booking,
   *  and the "owes back" line for what this booking's payout couldn't cover */
  ownerAdjustmentId?: string;
  ownerOwedId?: string;
  /** a 'Driver' charge: who drove, which trip, what the driver gets (may differ from the charge), and when they were paid */
  driverId?: string;
  driverName?: string;
  driverTrip?: 'delivery' | 'collection';
  driverPay?: number;
  driverPaidOn?: string;      // yyyy-MM-dd
  driverPaidMethod?: string;
  driverPaidBy?: string;
  /** when the customer pays it: paid when it was added (a payment was recorded with it) / at the handover (the default) /
   *  on the final bill, at the return — then it is not part of what is collected at the handover */
  collect?: 'paid' | 'handover' | 'final';
}

export interface RentalAgreement {
  printedAt?: string;
  signedAt?: string;
  signedBy?: string;      // staff member who collected it
  insuranceExcess?: number;
  allowedArea?: string;   // e.g. "Sri Lanka only — no off-road"
  fuelPolicy?: string;    // e.g. "Full to full"
  lateReturnPolicy?: string;
  /** the cash security deposit agreed for this rental — what is not received yet (depositAmount) is still to collect, at the handover */
  depositRequired?: number;
}

export interface ActivityEntry {
  at: string;
  by: string;
  type: 'Created' | 'Edited' | 'Status' | 'Payment' | 'Handover' | 'Extended' | 'Swapped' | 'Charge' | 'Document' | 'Message' | 'Agreement' | 'Cancelled' | 'Deposit' | 'Note';
  text: string;
}

export interface Inquiry {
  id: string;
  customerName: string;
  customerPhone: string;
  requestedVehicle: string;
  preferredBrand?: string;
  startDate: string;
  endDate: string;
  referral: string;
  status: 'Pending' | 'Converted' | 'Lost';
  lostReason?: string;
  notes?: string;
  createdAt: string;
  vehicleId?: string;                       // set for website booking requests
  checklist?: Record<string, boolean>;      // qualification checklist (inquiry page)
  quote?: InquiryQuote;                     // price quote sent to the customer
  alternativeOf?: string;                   // this inquiry is the customer's alternative choice for that inquiry
  alternativeChosen?: string;               // the customer moved from this inquiry to that one
  alternativesOffered?: string[];           // vehicle ids offered to the customer as alternatives
  altToken?: string;                        // secret in the alternatives link — the website needs it to change this inquiry
  vehicleHistory?: VehicleChange[];         // earlier vehicles of this inquiry (oldest first); requestedVehicle is the current one
  consultation?: Consultation;              // what staff confirmed with the customer — the original fields above are never overwritten
  stage?: InquiryStage;                     // pipeline stage (status stays Pending / Converted / Lost)
}

export type InquiryStage =
  | 'NEW' | 'CONTACTING' | 'CONSULTATION' | 'OPTIONS_SENT' | 'QUOTATION_SENT' | 'CUSTOMER_DECISION' | 'CONFIRMED' | 'BOOKED'
  | 'FOLLOW_UP_REQUIRED' | 'LOST' | 'CANCELLED' | 'NO_RESPONSE';

/** Every time the customer picks (or changes to) a vehicle — so changes of mind stay on record */
export interface VehicleChoice {
  vehicleId: string;
  vehicle: string;
  at: string;
  by: string;
  source: 'Staff' | 'Website';
  note?: string;
}

/** What the customer finally agreed to — the basis of the booking */
export interface BookingAgreement {
  vehicleId: string;
  vehicle: string;
  pickupAt?: string;
  returnAt?: string;
  pickupLocation?: string;
  returnLocation?: string;
  mode?: string;
  distanceKm?: number;
  dailyRate: number;
  days: number;
  extraKmCost: number;
  extras: number;            // driver, child seat, airport fee… (from the quote)
  discount: number;
  total: number;
  advanceAmount: number;     // paid now to secure the booking
  paymentMethod: string;     // Cash / Card / Bank transfer / Online
  balanceDue: string;        // Before pickup / At pickup / At return
  depositAmount: number;     // refundable security deposit
  depositType: 'cash' | 'vehicle' | 'other';
  confirmedVia: string;      // Call / WhatsApp / Email / In person
  confirmedAt: string;
  confirmedBy: string;
  notes?: string;
  supersededAt?: string;     // set when the customer later changed their mind
  supersededReason?: string;
}

/** One attempt to reach the customer from "Start inquiry" */
export interface ContactAttempt {
  at: string;
  by: string;
  method: string;            // WhatsApp call / Normal call / WhatsApp chat / Other
  status: string;            // Connected / No answer / Busy / Call back requested / Wrong number
  note?: string;
}

/**
 * Inquiry Consultation — the customer's CONFIRMED requirement, the company's proposal
 * and the outcome. Kept beside (never instead of) what the customer originally submitted.
 */
export interface Consultation {
  startedAt: string;
  startedBy: string;
  completedAt?: string;
  attempts: ContactAttempt[];
  // 1 + 3. Confirmed requirement & pickup / return
  pickupLocation?: string;
  pickupAt?: string;           // yyyy-MM-ddTHH:mm
  returnLocation?: string;
  returnAt?: string;
  differentReturn?: boolean;
  airportDelivery?: boolean;
  requirement?: string;        // e.g. "Vehicle for 7 passengers + luggage"
  // 2. Travel purpose (changes what a "good" vehicle is), passengers & travel
  purpose?: string;            // one of PURPOSES in lib/consultation
  companyName?: string;        // business / company rentals
  invoiceRequired?: boolean;   // company needs a tax invoice
  adults?: number;
  children?: number;
  infants?: number;
  largeBags?: number;
  smallBags?: number;
  childSeats?: number;
  distanceKm?: number;         // customer's estimate of the total km for the whole rental (asked before the budget)
  areas?: string;
  usage?: 'City' | 'Long distance' | 'Mixed';
  highway?: boolean;
  hillCountry?: boolean;       // trip includes hill country; undefined = detect from the route
  // 4. Priorities
  priorities?: string[];
  // 8. Budget
  budgetPerDay?: number;
  budgetMaxPerDay?: number;
  budgetFlexible?: boolean;
  // 9. Driving
  mode?: 'Self drive' | 'With driver' | 'Airport pickup';
  nationality?: string;
  licence?: 'Sri Lankan' | 'Foreign' | 'None';
  idp?: boolean;
  driverAge?: number;
  // 10. Special requirements
  special?: string[];
  specialNotes?: string;
  // Guided conversation: what staff typed from the call, and question statuses set by hand
  capture?: string;
  questions?: Record<string, 'answered' | 'na' | 'later'>;
  // 11. Notes
  customerNotes?: string;
  internalNotes?: string;
  // 6. Proposal
  suggested?: string[];        // vehicle ids sent to the customer
  manualIds?: string[];        // vehicles staff added to the send list by hand
  excludedIds?: string[];      // system suggestions staff unticked
  selectedVehicleId?: string;  // what the customer chose (latest)
  choiceLog?: VehicleChoice[]; // every pick / change of mind, oldest first
  // 15. Decision & booking
  agreement?: BookingAgreement;           // current confirmed terms
  agreementHistory?: BookingAgreement[];  // earlier terms the customer later changed
  // 12–14. Outcome
  leadQuality?: 'Hot' | 'Warm' | 'Cold' | 'Follow-up required' | 'Not interested';
  nextAction?: string;
  nextFollowUpAt?: string;     // yyyy-MM-ddTHH:mm
  summary?: string;            // generated when the consultation is finished
}

/** A vehicle the inquiry had before it moved to another one */
export interface VehicleChange {
  vehicle: string;
  vehicleId?: string;
  replacedAt: string;
  reason?: string;
  quote?: InquiryQuote | null;
}

export interface InquiryQuote {
  dailyRate: number;
  days: number;
  discount: number;
  extras: { label: string; amount: number }[];   // driver, airport pickup, child seat…
  deposit: number;
  total: number;
  status: 'draft' | 'sent' | 'accepted';
  sentAt?: string;
  sentVia?: string;
}

export interface Commission {
  id: string;
  bookingId: string;
  vehicleId: string;
  ownerId: string;
  referral: string;
  totalIncome: number;
  commissionRate: number;
  commissionAmount: number;
  ownerPayout: number;
  coordinatorFee?: number;
  status: 'Pending' | 'Paid' | 'Credit';
  createdAt: string;
  /** Why this payout exists, shown to the owner (e.g. a breakdown replacement) — set by admins only */
  note?: string;
  /** The monthly owner settlement that paid this line (locked once set) */
  settlementId?: string;
}

/** One line of a monthly owner settlement — kept with the settlement exactly as it was approved */
/** Money paid to an owner before their monthly payout — part of it early, or one rental paid on its own
 *  (security/39_owner_payments.sql). It comes off the next statement it fits in, and is settled with it. */
export interface OwnerPayment {
  id: string;
  ownerId: string;
  amount: number;          // > 0
  paidOn: string;          // YYYY-MM-DD
  method: string;
  ref?: string;
  accountId?: string;
  /** paid for this rental (its share) — taken off the statement that has that rental */
  bookingId?: string;
  note?: string;
  by?: string;
  createdAt?: string;
  /** the monthly statement it was taken off (locked once set) */
  settlementId?: string;
}

export interface SettlementLine {
  /** advance: money already paid to the owner during the month (an OwnerPayment) — taken off */
  kind: 'rental' | 'deduction' | 'expense' | 'referral' | 'fixed' | 'advance';
  id: string;              // commission id (rental / deduction), expense id, booking id (referral fee), fixed:<vehicle>:<YYYY-MM | term>, or owner payment id
  bookingId?: string;
  label: string;           // what it is, e.g. "Toyota Aqua CAA-1111 · Nimal Perera"
  detail?: string;         // e.g. "1–5 Oct 2026 · Rs 40,000 rental − Rs 6,000 company"
  date: string;            // completed / expense date
  amount: number;          // signed: + paid to the owner, − taken off
  carriedOver?: boolean;   // completed before this month but not settled then
}

export type SettlementStatus = 'pending_approval' | 'returned' | 'approved' | 'paid' | 'confirmed';

/** A month's payout to one owner (supabase/security/17_owner_settlements.sql) */
export interface OwnerSettlement {
  id: string;
  ownerId: string;
  period: string;          // 'YYYY-MM'
  status: SettlementStatus;
  lines: SettlementLine[];
  rentals: number;
  deductions: number;      // ≤ 0
  expenses: number;        // ≥ 0 (taken off)
  referralFees: number;
  net: number;
  preparedBy?: string; preparedAt?: string;
  reviewNote?: string;
  approvedBy?: string; approvedAt?: string;
  paidBy?: string; paidAt?: string; payMethod?: string; payRef?: string; slipPath?: string; payAccountId?: string;
  ownerConfirmedAt?: string; ownerNote?: string;
  createdAt?: string;
}

export type ExpenseCategory = 'Service' | 'Repair' | 'Fine' | 'Damage' | 'Tire' | 'Insurance' | 'Fuel' | 'Other';

export interface Expense {
  id: string;
  vehicleId: string;
  category: ExpenseCategory;
  amount: number;
  description: string;
  date: string;
  receipt?: string;
  createdAt: string;
  /** Who paid it: 'company' → taken off the car owner's next monthly payout; 'company_cost' → the company paid and carries it
   *  (nothing taken off the owner); 'owner' → the owner's own cost */
  paidBy?: 'company' | 'company_cost' | 'owner';
  /** The monthly owner settlement it was taken off (locked once set) */
  settlementId?: string;
}

export interface Driver {
  id: string;
  name: string;
  phone: string;
  licenseNumber: string;
  licenseExpiry: string;
  status: 'Available' | 'On Duty' | 'Off';
  dailyRate: number;
  totalEarnings: number;
  currentBookingId?: string;
  joinedAt: string;
  address?: string;
  nic?: string;
}

export interface Notification {
  id: string;
  type: 'BookingReminder' | 'ReturnReminder' | 'Overdue' | 'ServiceReminder' | 'InsuranceExpiry' | 'ReferralPayout' | 'General';
  title: string;
  message: string;
  relatedId?: string;
  ownerId?: string;   // when set, the alert is addressed to this owner (else global/admin)
  read: boolean;
  createdAt: string;
}

export interface ProcessDraft {
  id: string;
  type: 'return' | 'booking' | 'payment';
  label: string;
  sublabel: string;
  bookingId?: string;
  vehicleId?: string;
  formData: unknown;
  createdAt: string;
  updatedAt: string;
}

export interface AppState {
  vehicles: Vehicle[];
  owners: Owner[];
  bookings: Booking[];
  inquiries: Inquiry[];
  commissions: Commission[];
  expenses: Expense[];
  drivers: Driver[];
  notifications: Notification[];
  handovers: VehicleHandover[];
  customers: Customer[];

  loaded: boolean;
  loadAll: () => Promise<void>;

  addHandover: (h: Omit<VehicleHandover, 'id' | 'createdAt'>) => void;

  addCustomer: (c: Omit<Customer, 'id' | 'createdAt'>) => void;
  updateCustomer: (id: string, updates: Partial<Customer>) => void;
  deleteCustomer: (id: string) => void;

  addVehicle: (v: Omit<Vehicle, 'id' | 'createdAt' | 'revenue' | 'rentCount'>) => string;
  updateVehicle: (id: string, updates: Partial<Vehicle>) => void;
  /** Status change from another workflow (breakdown swaps) — no toast; a breakdown hold keeps Maintenance */
  setVehicleStatus: (id: string, status: Vehicle['status']) => void;
  updateWebsiteListing: (id: string, updates: Partial<Vehicle>) => void;
  /** false (and nothing deleted) while the vehicle has a confirmed or ongoing booking */
  deleteVehicle: (id: string) => boolean;

  addOwner: (o: Omit<Owner, 'id' | 'createdAt' | 'totalEarnings' | 'pendingPayout'>) => void;
  updateOwner: (id: string, updates: Partial<Owner>) => void;

  /** opts.id: the booking id issued by the e-Agreement allocation (eag_allocate) — the database only accepts the booking with it.
   *  opts.onSaved runs once the database has the booking (straight away in demo mode). */
  addBooking: (b: Omit<Booking, 'id' | 'createdAt'>, opts?: { id?: string; onSaved?: (id: string) => void }) => string;
  updateBooking: (id: string, updates: Partial<Booking>) => void;
  /** `why` is recorded in the booking notes (who, reason, optional details) */
  cancelBooking: (id: string, why?: { reason: string; details?: string; by: string }) => void;
  /** Deletes a booking for good (admin) — used for bookings whose vehicle no longer exists */
  deleteBooking: (id: string) => void;
  /** Commission + owner's share worked out again on the final bill (after a charge is added or removed) */
  refreshPayout: (bookingId: string) => void;
  /** a booking whose owner payout line never got saved: create it from the booking (as a new booking would) */
  createPayoutLine: (bookingId: string) => string | null;
  /** replace a "recorded before the payment log" line with the real dated entries (same total) */
  itemiseLegacy: (bookingId: string, entries: PaymentEntry[], by: string, from?: { kind: PaymentKind; amount: number }) => string | null;
  /** change the amount of a payment-log entry recorded wrongly (the totals follow; the old amount and the reason are kept) */
  correctPayment: (bookingId: string, entryId: string, amount: number, reason: string, by: string, kind?: PaymentKind) => string | null;
  /** part of an advance / payment was really the security deposit: split it off as a "Deposit received" line (same date, method) */
  splitDeposit: (bookingId: string, entryId: string, deposit: number, by: string) => string | null;
  /** A payout line marked Paid by hand but never actually paid: back to Pending so the monthly payout includes it */
  reopenPayout: (id: string) => void;
  /** Merge referrer spellings into one name on every booking and payout line (admin) — returns how many were changed */
  renameReferral: (from: string[], to: string) => number;
  startBooking: (id: string) => void;
  completeBooking: (id: string) => void;
  markReferralPaid: (bookingId: string, paid: boolean) => void;

  addInquiry: (i: Omit<Inquiry, 'id' | 'createdAt'>) => void;
  updateInquiry: (id: string, updates: Partial<Inquiry>) => void;
  patchInquiry: (id: string, updates: Partial<Inquiry>) => void;

  addExpense: (e: Omit<Expense, 'id' | 'createdAt'>) => void;
  deleteExpense: (id: string) => void;
  /** Set who paid an older expense (only who-paid / description; settled ones are locked) */
  updateExpense: (id: string, u: Pick<Expense, 'paidBy'> | Pick<Expense, 'description'>) => void;

  addDriver: (d: Omit<Driver, 'id' | 'joinedAt' | 'totalEarnings'>) => void;
  updateDriver: (id: string, updates: Partial<Driver>) => void;

  markNotificationRead: (id: string) => void;
  markAllRead: () => void;
  addNotification: (n: Omit<Notification, 'id' | 'createdAt' | 'read'>) => void;

  isVehicleAvailable: (vehicleId: string, startDate: string, endDate: string, excludeBookingId?: string, startTime?: string, endTime?: string) => boolean;
  updateCommission: (id: string, updates: Partial<Commission>) => void;
  addManualBooking: (data: Omit<Booking, 'id' | 'createdAt'> & { customerAddress?: string; dailyRateUsed?: number; referralAlreadyPaid?: boolean; commissionAlreadyPaid?: boolean }) => string;
  recomputeStats: () => void;
  /** Admin correction of a booking; `changes` is a readable list kept as an audit line in the notes */
  /** Pay (part of) the bill from the cash deposit held — recorded as a payment and as deposit used */
  payFromDeposit: (bookingId: string, amount: number, by: string) => void;
  /** quiet: no toast (bulk changes report once themselves) */
  editBooking: (id: string, updates: Partial<Booking>, meta: { by: string; changes: string[]; reason?: string; type?: ActivityEntry['type']; quiet?: boolean }) => void;
  // ── Full booking record ──
  logBookingActivity: (id: string, entry: Omit<ActivityEntry, 'at'>, updates?: Partial<Booking>) => void;
  /** Returns the ledger entry id (pass id to record a known entry) */
  /** silent: no payment text (the handover's "rental started" text tells the customer instead) */
  recordPayment: (id: string, p: Omit<PaymentEntry, 'id' | 'at'> & { at?: string; id?: string; silent?: boolean }) => string | undefined;
  /** Finance: a payment the team took (e.g. at the handover) has reached the company */
  verifyPayment: (id: string, entryId: string, by: string) => string | null;
  settleDeposit: (id: string, s: { returned: number; deduction: number; method: string; notes?: string }, by: string) => void;
  /** Returns the charge id (pass id to create it with a known one) */
  addCharge: (id: string, c: Omit<ExtraCharge, 'id' | 'at' | 'status'> & { id?: string }) => string | undefined;
  waiveCharge: (id: string, chargeId: string, by: string) => void;
  /** a driver fee paid to the driver (or, with no method, marked unpaid again) */
  setDriverPaid: (id: string, chargeId: string, paid: { on: string; method: string } | null, by: string) => void;
  /** Finance has completed the bill of a return the team recorded: marked billed, and the customer gets the final bill */
  completeBill: (id: string, by: string) => void;
  /** "the customer says they paid" — for Finance to record (Payment checks) */
  reportPayment: (id: string, r: Pick<PaymentReport, 'kind' | 'amount' | 'method' | 'reference' | 'note'>, by: string) => void;
  /** Finance: record a reported payment in the payment log (into an account), or mark it not received */
  handlePaymentReport: (id: string, reportId: string, outcome: { record: { amount: number; method: string; receiptNo?: string; accountId?: string } } | { reject: string }, by: string) => string | null;
  /** a cheque received: kept apart (not paid) until it clears; the customer is told it is pending clearance */
  recordCheque: (id: string, c: { kind: 'Advance' | 'Payment'; amount: number; chequeNo?: string; bank?: string; chequeDate?: string; note?: string }, by: string) => void;
  /** Finance: the cheque cleared → into the payment log (receipt + text), or it didn't (the customer told if asked) */
  clearCheque: (id: string, reportId: string, by: string, accountId?: string) => string | null;
  bounceCheque: (id: string, reportId: string, reason: string, tell: boolean, by: string) => string | null;
  recordHandover: (id: string, kind: 'pickup' | 'return', list: HandoverChecklist, location?: string) => void;
  /** Add / reverse a payout adjustment (owner offset) — the commission and owner totals follow */
  adjustOwnerPayout: (bookingId: string, a: Omit<PayoutAdjustment, 'id' | 'at'> & { id?: string }) => string | null;
  reverseOwnerPayoutAdjustment: (bookingId: string, adjustmentId: string, by: string) => string | null;
  /** A breakdown replacement car's earnings on a booking: its own payout row for its owner (once per id) */
  addSwapPayout: (x: { id: string; bookingId: string; vehicleId: string; amount: number; note?: string }) => string | null;
  /** Change the amount of a pending breakdown payout line (sw-…); a paid one is left alone */
  updateSwapPayout: (id: string, amount: number, note?: string) => string | null;
  /** The car owner carries an amount (e.g. tyres the customer paid for): off this booking's payout as far as it goes,
   *  the rest as a pending "owes back" line netted off their next payout */
  chargeOwner: (bookingId: string, vehicleId: string, amount: number, reason: string, by: string) => { adjustmentId?: string; owedId?: string; fromPayout: number; owed: number; error?: string };
  /** Mid-trip vehicle exchange — returns an error message, or null when done */
  exchangeVehicle: (bookingId: string, x: ExchangeInput) => string | null;
  /** Confirmed booking: start with stand-in cars, each until its date, then the booked car.
   *  A step's vehicleId may be '' (decide the car later). */
  planStartCar: (bookingId: string, x: { steps: { vehicleId: string; until: string }[]; reason: string; by: string }) => string | null;
  /** choose the car for a planned part — one left to decide later, or another car instead of the one chosen */
  assignStartCar: (bookingId: string, exchangeId: string, vehicleId: string, by: string) => string | null;
  /** another car for the last part of a planned trip (the booked car); the price and the owner's daily share stay */
  changeBookedCar: (bookingId: string, vehicleId: string, by: string) => string | null;
  /** move a planned car change to another time (the owners' split follows) */
  moveStartCarDate: (bookingId: string, exchangeId: string, at: string, by: string) => string | null;
  cancelStartCar: (bookingId: string, by: string) => string | null;
  /** change the cars of several bookings together (lib/carPlan) — all are saved, or none; returns what stops it, or null */
  planCars: (plans: { bookingId: string; parts: { vehicleId: string; until?: string }[] }[], x: { by: string; reason: string }) => Promise<string | null>;
  /** the planned change to the booked car has happened */
  completeStartCar: (bookingId: string, x: { at: string; by: string; location?: string; returned: { odometer: number; fuel: string; damage?: string }; delivered: { odometer: number; fuel: string } }) => string | null;
  /** Correct the km / fuel of a car change already done (typed in late, or wrong). startKm: the first car's reading at
   *  pickup — only for the first change (a later car starts at the reading of the change before it). */
  correctExchangeKm: (bookingId: string, exchangeId: string, x: { by: string; reason: string; startKm?: number; returned: { odometer: number; fuel: string }; delivered: { odometer: number; fuel: string } }) => string | null;
  /** Collect what is still owed on a booking's credit (logged as a payment) and close it */
  settleCredit: (bookingId: string, by?: string, method?: string) => void;
  /** The balance was recorded as credit by mistake — remove the credit (logged in the history) */
  clearCredit: (bookingId: string, by: string, reason: string) => void;

  drafts: ProcessDraft[];
  saveDraft: (d: Omit<ProcessDraft, 'id' | 'createdAt' | 'updatedAt'>) => string;
  discardDraft: (id: string) => void;
}
