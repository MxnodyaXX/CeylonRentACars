import { supabase } from './supabase'
import { readOwnerShare, readOwnerTerms } from './ownerTerms'
import type {
  Vehicle, Owner, Booking, Inquiry, Commission,
  Expense, Driver, Notification, VehicleHandover, Customer, WeddingDetails,
} from '../types'
import { readStage } from './weddingStage'

// ─────────────────────────────────────────────────────────────────────────────
// Mappers: DB row (snake_case) ↔ TS types (camelCase)
// ─────────────────────────────────────────────────────────────────────────────

// PostgREST returns `numeric`/`decimal` columns as STRINGS (to preserve precision).
// Coerce them to real numbers, or every reduce/sum becomes string concatenation.
const num    = (v: unknown): number => Number(v ?? 0);
const numOpt = (v: unknown): number | undefined => (v == null ? undefined : Number(v));
// Foreign keys: an empty id (e.g. a vehicle with no owner) must be NULL, or the row breaks the reference
const fk = (v: string | undefined | null) => (v ? v : null);

function vFromDb(r: Record<string, unknown>): Vehicle {
  return {
    id: r.id as string, vehicleNumber: r.vehicle_number as string,
    brand: r.brand as string, model: r.model as string, year: num(r.year),
    ownerId: r.owner_id as string, dailyRent: num(r.daily_rent),
    extraKmRate: numOpt(r.extra_km_rate),
    includedKmPerDay: numOpt(r.included_km_per_day),
    status: r.status as Vehicle['status'],
    insurance: r.insurance as Vehicle['insurance'],
    revenue: num(r.revenue), rentCount: num(r.rent_count),
    imageUrl: (r.image_url as string) ?? undefined,
    imageUrls: Array.isArray(r.image_urls) ? (r.image_urls as string[]) : undefined,
    heroImageUrl: (r.hero_image_url as string) ?? undefined,
    heroImages: Array.isArray(r.hero_images) ? (r.hero_images as string[]) : undefined,
    photoUrls: Array.isArray(r.photo_urls) ? (r.photo_urls as string[]) : undefined,
    color: (r.color as string) ?? undefined, seats: numOpt(r.seats),
    fuelType: (r.fuel_type as string) ?? undefined,
    transmission: (r.transmission as string) ?? undefined,
    mileage: numOpt(r.mileage), createdAt: r.created_at as string,
    fuelEfficiency: numOpt(r.fuel_efficiency),
    tankCapacity: numOpt(r.tank_capacity),
    hillSuitable: typeof r.hill_suitable === 'boolean' ? r.hill_suitable : null,
    webFeatured: r.web_featured === true,
    webOrder: numOpt(r.web_order),
    webCategory: (r.web_category as string) ?? undefined,
    webBadge: (r.web_badge as string) ?? undefined,
    webLocation: (r.web_location as string) ?? undefined,
    webPrice: numOpt(r.web_price),
    webWedding: r.web_wedding === true,
    weddingOnly: r.wedding_only === true,
    webHidden: r.web_hidden === true,
    wedding: readWedding(r.wedding_details),
    ownerTerms: readOwnerTerms(r.owner_terms),
    ownerShare: readOwnerShare(r.owner_share),
    weddingStage: readStage(r.wedding_stage),
  }
}

/** vehicles.wedding_details → WeddingDetails (anything unexpected is dropped) */
export function readWedding(v: unknown): WeddingDetails | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null);
  const deco = o.decoration;
  return {
    decoration: deco === 'included' || deco === 'extra' || deco === 'none' ? deco : undefined,
    packagePrice: n(o.packagePrice), hours: n(o.hours), extraHour: n(o.extraHour),
    showPrice: o.showPrice === true,
    highlights: typeof o.highlights === 'string' ? o.highlights.slice(0, 160) : '',
    cutout: typeof o.cutout === 'string' && o.cutout ? o.cutout : null,
    photos: Array.isArray(o.photos) ? o.photos.filter((p): p is string => typeof p === 'string' && !!p) : [],
  };
}

function vToDb(v: Vehicle) {
  return {
    id: v.id, vehicle_number: v.vehicleNumber, brand: v.brand, model: v.model,
    year: v.year, owner_id: fk(v.ownerId), daily_rent: v.dailyRent,
    extra_km_rate: v.extraKmRate ?? null, included_km_per_day: v.includedKmPerDay ?? null,
    status: v.status, insurance: v.insurance, revenue: v.revenue, rent_count: v.rentCount,
    image_url: v.imageUrl ?? null, color: v.color ?? null, seats: v.seats ?? null,
    fuel_type: v.fuelType ?? null, transmission: v.transmission ?? null,
    mileage: v.mileage ?? null, created_at: v.createdAt,
    // only sent when filled, so inserts still work before website.sql adds the columns
    ...(v.fuelEfficiency != null && { fuel_efficiency: v.fuelEfficiency }),
    ...(v.tankCapacity != null && { tank_capacity: v.tankCapacity }),
    ...(v.hillSuitable != null && { hill_suitable: v.hillSuitable }),
    ...(v.webCategory && { web_category: v.webCategory }),
    // wedding cars: only sent when set, so plain rental cars still save before 20_wedding_vehicles.sql
    ...(v.webWedding && { web_wedding: true }),
    ...(v.weddingOnly && { wedding_only: true }),
    ...(v.webHidden && { web_hidden: true }),
    ...(v.wedding && { wedding_details: v.wedding }),
    ...(v.ownerTerms && { owner_terms: v.ownerTerms }),
    ...(v.ownerShare && { owner_share: v.ownerShare }),
  }
}

function oFromDb(r: Record<string, unknown>): Owner {
  return {
    id: r.id as string, name: r.name as string, phone: r.phone as string,
    email: r.email as string, address: (r.address as string) ?? undefined,
    bankName:          (r.bank_name           as string) ?? undefined,
    branchName:        (r.branch_name         as string) ?? undefined,
    accountNumber:     (r.account_number      as string) ?? undefined,
    accountHolderName: (r.account_holder_name as string) ?? undefined,
    nic: (r.nic as string) ?? undefined,
    username: (r.username as string) ?? undefined,
    commissionRate: num(r.commission_rate),
    totalEarnings: num(r.total_earnings), pendingPayout: num(r.pending_payout),
    smsOptIn: (r.sms_opt_in as boolean) ?? undefined,
    createdAt: r.created_at as string,
  }
}

function oToDb(o: Owner) {
  return {
    id: o.id, name: o.name, phone: o.phone, email: o.email,
    address: o.address ?? null,
    bank_name:           o.bankName          ?? null,
    branch_name:         o.branchName        ?? null,
    account_number:      o.accountNumber     ?? null,
    account_holder_name: o.accountHolderName ?? null,
    nic: o.nic ?? null, username: o.username ?? null,
    commission_rate: o.commissionRate, total_earnings: o.totalEarnings,
    pending_payout: o.pendingPayout, sms_opt_in: o.smsOptIn ?? true, created_at: o.createdAt,
  }
}

/**
 * Newer booking columns (JSON records + staff notes). They are saved in their own request so a
 * database that hasn't run fix-missing-columns.sql yet still saves the booking itself.
 */
const BOOKING_EXT: [keyof Booking, string][] = [
  ['payments', 'payments'], ['customerInfo', 'customer_info'], ['documents', 'documents'], ['checklists', 'checklists'],
  ['charges', 'charges'], ['agreement', 'agreement'], ['activity', 'activity'], ['internalNotes', 'internal_notes'],
  ['exchanges', 'exchanges'], ['payoutAdjustments', 'payout_adjustments'], ['channel', 'channel'],
  ['referralFeeType', 'referral_fee_type'], ['referralFeeValue', 'referral_fee_value'],
  ['companyShareType', 'company_share_type'], ['companyShareValue', 'company_share_value'], ['companyShareMin', 'company_share_min'],
  ['companyKmRate', 'company_km_rate'], ['companyKmKm', 'company_km_km'], ['companyKmCharge', 'company_km_charge'],
  ['priceMode', 'price_mode'], ['standardRate', 'standard_rate'], ['partDayAmount', 'part_day_amount'],
  ['personal', 'personal'], ['paymentReports', 'payment_reports'],
]
function bookingExtRow(u: Partial<Booking>) {
  const row: Record<string, unknown> = {}
  for (const [k, col] of BOOKING_EXT) if (u[k] !== undefined) row[col] = u[k] ?? null
  return row
}
/**
 * Writes to the same row go out one after another. Saving a return fires several quick updates
 * (each charge, payment, payout…) that set totals such as extra_charges outright; sent together they
 * could reach the database out of order and leave an older total behind.
 */
const rowQueues = new Map<string, Promise<unknown>>()
function inOrder<T>(key: string, run: () => PromiseLike<T>): Promise<T> {
  const next = (rowQueues.get(key) ?? Promise.resolve()).then(run, run)
  const done = () => { if (rowQueues.get(key) === next) rowQueues.delete(key) }
  rowQueues.set(key, next)
  next.then(done, done)
  return next
}

/** Run the core write, then the extended one; report the first error (core first) */
async function withExt(core: PromiseLike<{ error: unknown }>, id: string, ext: Record<string, unknown>) {
  const a = await core
  if (a.error || !Object.keys(ext).length) return a
  return await updateExt(id, ext)
}

/**
 * The newer booking columns are written together. A database that hasn't run fix-missing-columns.sql may lack
 * one of them — then only THAT column is left out (and named in a warning); the rest (checklists with the km
 * readings, charges, payments, history…) is still saved, and a manual booking's save chain carries on.
 */
async function updateExt(id: string, ext: Record<string, unknown>) {
  // an owner: through owner_update_booking() (31) — a row they can't read can't be updated directly
  if (await isOwnerLogin()) {
    const res = await supabase.rpc('owner_update_booking', { p_id: id, p_patch: ext })
    if (!res.error || !/owner_update_booking|could not find the function|schema cache/i.test(res.error.message)) return res
  }
  let rest = { ...ext }
  const missing: string[] = []
  for (let i = 0; i < 25; i++) {
    const r = await supabase.from('bookings').update(rest).eq('id', id)
    const m = r.error && /Could not find the '([a-z0-9_]+)' column/i.exec((r.error as { message?: string }).message ?? '')
    if (!m || !(m[1] in rest)) {
      if (missing.length) warnMissing(missing)
      return r
    }
    missing.push(m[1])
    const { [m[1]]: _drop, ...others } = rest
    rest = others
    if (!Object.keys(rest).length) { warnMissing(missing); return { ...r, error: null } }
  }
  return { error: null }
}
const warned = new Set<string>()
function warnMissing(cols: string[]) {
  const fresh = cols.filter((c) => !warned.has(c))
  if (!fresh.length) return
  fresh.forEach((c) => warned.add(c))
  console.warn('[db] bookings is missing columns:', fresh.join(', '))
  import('../store/useToast').then(({ toast }) => toast.error('Some booking details were not saved',
    `The database is missing: ${fresh.join(', ')}. Run admin/supabase/fix-missing-columns.sql in Supabase, then save again.`)).catch(() => undefined)
}

function bFromDb(r: Record<string, unknown>): Booking {
  return {
    id: r.id as string, vehicleId: r.vehicle_id as string,
    customerId: r.customer_id as string, customerName: r.customer_name as string,
    customerPhone: r.customer_phone as string,
    customerEmail: (r.customer_email as string) ?? undefined,
    customerNIC: (r.customer_nic as string) ?? undefined,
    startDate: r.start_date as string, endDate: r.end_date as string,
    startTime: (r.start_time as string) ?? undefined,
    endTime: (r.end_time as string) ?? undefined,
    waiveExtraDay: (r.waive_extra_day as boolean) ?? undefined,
    rentalType: (r.rental_type as Booking['rentalType']) ?? undefined,
    rentalUnits: numOpt(r.rental_units),
    unitRate: numOpt(r.unit_rate),
    totalDays: num(r.total_days), totalAmount: num(r.total_amount),
    estimatedAmount: numOpt(r.estimated_amount),
    paidAmount: num(r.paid_amount),
    status: r.status as Booking['status'],
    referral: (r.referral as string) ?? undefined,
    channel: (r.channel as string) ?? undefined,
    referralFeeType: (r.referral_fee_type as Booking['referralFeeType']) ?? undefined,
    referralFeeValue: numOpt(r.referral_fee_value),
    companyShareType: (r.company_share_type as Booking['companyShareType']) ?? undefined,
    companyShareValue: numOpt(r.company_share_value),
    companyShareMin: numOpt(r.company_share_min),
    companyKmRate: numOpt(r.company_km_rate),
    companyKmKm: numOpt(r.company_km_km),
    companyKmCharge: numOpt(r.company_km_charge),
    priceMode: (r.price_mode as Booking['priceMode']) ?? undefined,
    standardRate: numOpt(r.standard_rate),
    partDayAmount: numOpt(r.part_day_amount),
    referralFee: numOpt(r.referral_fee),
    referralPaid: (r.referral_paid as boolean) ?? undefined,
    referralPaidAt: (r.referral_paid_at as string) ?? undefined,
    notes: (r.notes as string) ?? undefined, createdAt: r.created_at as string,
    pickupLocation: (r.pickup_location as string) ?? undefined,
    dropLocation: (r.drop_location as string) ?? undefined,
    driverId: (r.driver_id as string) ?? undefined,
    quotation: (r.quotation as Booking['quotation']) ?? undefined,
    depositType: (r.deposit_type as Booking['depositType']) ?? undefined,
    depositAssetDescription: (r.deposit_asset_description as string) ?? undefined,
    depositAmount: numOpt(r.deposit_amount),
    depositReturned: numOpt(r.deposit_returned),
    depositDeduction: numOpt(r.deposit_deduction),
    depositNotes: (r.deposit_notes as string) ?? undefined,
    pickupAt: (r.pickup_at as string) ?? undefined,
    returnAt: (r.return_at as string) ?? undefined,
    advanceAmount: numOpt(r.advance_amount),
    discount: numOpt(r.discount),
    extraCharges: numOpt(r.extra_charges),
    paymentMethod: (r.payment_method as string) ?? undefined,
    creditAmount: numOpt(r.credit_amount),
    creditSettled: (r.credit_settled as boolean) ?? undefined,
    creditResponsibility: (r.credit_responsibility as Booking['creditResponsibility']) ?? undefined,
    badDebt: numOpt(r.bad_debt),
    payments: Array.isArray(r.payments) ? (r.payments as Booking['payments']) : undefined,
    customerInfo: (r.customer_info as Booking['customerInfo']) ?? undefined,
    documents: Array.isArray(r.documents) ? (r.documents as Booking['documents']) : undefined,
    checklists: (r.checklists as Booking['checklists']) ?? undefined,
    charges: Array.isArray(r.charges) ? (r.charges as Booking['charges']) : undefined,
    exchanges: Array.isArray(r.exchanges) ? (r.exchanges as Booking['exchanges']) : undefined,
    payoutAdjustments: Array.isArray(r.payout_adjustments) ? (r.payout_adjustments as Booking['payoutAdjustments']) : undefined,
    agreement: (r.agreement as Booking['agreement']) ?? undefined,
    activity: Array.isArray(r.activity) ? (r.activity as Booking['activity']) : undefined,
    internalNotes: (r.internal_notes as string) ?? undefined,
    personal: (r.personal as boolean) || undefined,
    enteredByOwner: (r.entered_by_owner as string) ?? undefined,
    createdBy: (r.created_by as string) ?? undefined,
    paymentReports: Array.isArray(r.payment_reports) ? (r.payment_reports as Booking['paymentReports']) : undefined,
  }
}

function bToDb(b: Booking) {
  // Required columns that every row must have.
  const row: Record<string, unknown> = {
    id: b.id, vehicle_id: fk(b.vehicleId), customer_id: b.customerId,
    customer_name: b.customerName, customer_phone: b.customerPhone,
    start_date: b.startDate, end_date: b.endDate, total_days: b.totalDays,
    total_amount: b.totalAmount, paid_amount: b.paidAmount,
    status: b.status, created_at: b.createdAt,
  };
  // Optional columns: only included when they carry a real value so that rows
  // inserted into an older schema (missing these columns) don't throw an error.
  // Supabase uses the column's DEFAULT when the key is absent.
  if (b.startTime          != null) row.start_time          = b.startTime;
  if (b.endTime            != null) row.end_time            = b.endTime;
  if (b.waiveExtraDay)              row.waive_extra_day     = b.waiveExtraDay;  // skip when false (DB default)
  // Hourly / monthly only — a daily booking leaves these out (missing = Daily)
  if (b.rentalType && b.rentalType !== 'Daily') {
    row.rental_type  = b.rentalType;
    row.rental_units = b.rentalUnits ?? null;
    row.unit_rate    = b.unitRate ?? null;
  }
  if (b.customerEmail      != null) row.customer_email      = b.customerEmail;
  if (b.customerNIC        != null) row.customer_nic        = b.customerNIC;
  if (b.estimatedAmount    != null) row.estimated_amount    = b.estimatedAmount;
  if (b.referral           != null) row.referral            = b.referral;
  if (b.referralFee        != null) row.referral_fee        = b.referralFee;
  if (b.referralPaid)               row.referral_paid       = b.referralPaid;   // skip when false (DB default)
  if (b.referralPaidAt     != null) row.referral_paid_at    = b.referralPaidAt;
  if (b.notes              != null) row.notes               = b.notes;
  if (b.pickupLocation     != null) row.pickup_location     = b.pickupLocation;
  if (b.dropLocation       != null) row.drop_location       = b.dropLocation;
  if (b.driverId           != null && b.driverId !== '') row.driver_id = b.driverId;
  if (b.quotation          != null) row.quotation           = b.quotation;
  if (b.depositType             != null) row.deposit_type              = b.depositType;
  if (b.depositAssetDescription != null) row.deposit_asset_description = b.depositAssetDescription;
  if (b.depositAmount           != null) row.deposit_amount             = b.depositAmount;
  if (b.depositReturned         != null) row.deposit_returned           = b.depositReturned;
  if (b.depositDeduction        != null) row.deposit_deduction          = b.depositDeduction;
  if (b.depositNotes            != null) row.deposit_notes              = b.depositNotes;
  if (b.pickupAt           != null) row.pickup_at           = b.pickupAt;
  if (b.returnAt           != null) row.return_at           = b.returnAt;
  if (b.advanceAmount      != null) row.advance_amount      = b.advanceAmount;
  if (b.discount           != null) row.discount            = b.discount;
  if (b.extraCharges       != null) row.extra_charges       = b.extraCharges;
  if (b.paymentMethod      != null) row.payment_method      = b.paymentMethod;
  if (b.creditAmount       != null) row.credit_amount       = b.creditAmount;
  if (b.creditSettled)              row.credit_settled      = b.creditSettled;
  if (b.creditResponsibility != null) row.credit_responsibility = b.creditResponsibility;
  if (b.badDebt)                    row.bad_debt            = b.badDebt;
  // an owner's own entry (30) — set in the first save: afterwards nobody but an admin can change it
  if (b.enteredByOwner)             row.entered_by_owner    = b.enteredByOwner;
  return row;
}

function iFromDb(r: Record<string, unknown>): Inquiry {
  return {
    id: r.id as string, customerName: r.customer_name as string,
    customerPhone: r.customer_phone as string,
    requestedVehicle: r.requested_vehicle as string,
    preferredBrand: (r.preferred_brand as string) ?? undefined,
    startDate: r.start_date as string, endDate: r.end_date as string,
    referral: r.referral as string, status: r.status as Inquiry['status'],
    lostReason: (r.lost_reason as string) ?? undefined,
    notes: (r.notes as string) ?? undefined, createdAt: r.created_at as string,
    vehicleId: (r.vehicle_id as string) ?? undefined,
    checklist: (r.checklist as Record<string, boolean>) ?? undefined,
    quote: (r.quote as Inquiry['quote']) ?? undefined,
    alternativeOf: (r.alternative_of as string) ?? undefined,
    alternativeChosen: (r.alternative_chosen as string) ?? undefined,
    alternativesOffered: Array.isArray(r.alternatives_offered) ? (r.alternatives_offered as string[]) : undefined,
    altToken: (r.alt_token as string) ?? undefined,
    vehicleHistory: Array.isArray(r.vehicle_history) ? (r.vehicle_history as Inquiry['vehicleHistory']) : undefined,
    consultation: (r.consultation as Inquiry['consultation']) ?? undefined,
    stage: (r.stage as Inquiry['stage']) ?? undefined,
  }
}

function iToDb(i: Inquiry) {
  return {
    id: i.id, customer_name: i.customerName, customer_phone: i.customerPhone,
    requested_vehicle: i.requestedVehicle, preferred_brand: i.preferredBrand ?? null,
    start_date: i.startDate, end_date: i.endDate, referral: i.referral,
    status: i.status, lost_reason: i.lostReason ?? null, notes: i.notes ?? null,
    created_at: i.createdAt,
    ...(i.vehicleId && { vehicle_id: i.vehicleId }),
    ...(i.checklist && { checklist: i.checklist }),
    ...(i.quote && { quote: i.quote }),
    ...(i.stage && { stage: i.stage }),
    ...(i.consultation && { consultation: i.consultation }),
    ...(i.alternativesOffered && { alternatives_offered: i.alternativesOffered }),
    ...(i.altToken && { alt_token: i.altToken }),
  }
}

function cFromDb(r: Record<string, unknown>): Commission {
  return {
    id: r.id as string, bookingId: r.booking_id as string,
    vehicleId: r.vehicle_id as string, ownerId: r.owner_id as string,
    referral: r.referral as string, totalIncome: num(r.total_income),
    commissionRate: num(r.commission_rate),
    commissionAmount: num(r.commission_amount),
    ownerPayout: num(r.owner_payout),
    coordinatorFee: numOpt(r.coordinator_fee),
    status: r.status as Commission['status'], createdAt: r.created_at as string,
    ...(r.note ? { note: r.note as string } : {}),
    ...(r.settlement_id ? { settlementId: r.settlement_id as string } : {}),
  }
}

function cToDb(c: Commission) {
  return {
    id: c.id, booking_id: c.bookingId, vehicle_id: fk(c.vehicleId), owner_id: fk(c.ownerId),
    referral: c.referral, total_income: c.totalIncome, commission_rate: c.commissionRate,
    commission_amount: c.commissionAmount, owner_payout: c.ownerPayout,
    coordinator_fee: c.coordinatorFee ?? null, status: c.status, created_at: c.createdAt,
    // only sent when set, so saving works before 09_payout_notes.sql adds the column
    ...(c.note ? { note: c.note } : {}),
  }
}

function eFromDb(r: Record<string, unknown>): Expense {
  return {
    id: r.id as string, vehicleId: r.vehicle_id as string,
    category: r.category as Expense['category'], amount: num(r.amount),
    description: r.description as string, date: r.date as string,
    receipt: (r.receipt as string) ?? undefined, createdAt: r.created_at as string,
    ...(r.paid_by ? { paidBy: r.paid_by as Expense['paidBy'] } : {}),
    ...(r.settlement_id ? { settlementId: r.settlement_id as string } : {}),
  }
}

function eToDb(e: Expense) {
  return {
    id: e.id, vehicle_id: fk(e.vehicleId), category: e.category, amount: e.amount,
    description: e.description, date: e.date, receipt: e.receipt ?? null,
    created_at: e.createdAt,
    // only sent when set, so saving works before 17_owner_settlements.sql adds the column
    ...(e.paidBy ? { paid_by: e.paidBy } : {}),
  }
}

function dFromDb(r: Record<string, unknown>): Driver {
  return {
    id: r.id as string, name: r.name as string, phone: r.phone as string,
    licenseNumber: r.license_number as string, licenseExpiry: r.license_expiry as string,
    status: r.status as Driver['status'], dailyRate: num(r.daily_rate),
    totalEarnings: num(r.total_earnings),
    currentBookingId: (r.current_booking_id as string) ?? undefined,
    joinedAt: r.joined_at as string, address: (r.address as string) ?? undefined,
    nic: (r.nic as string) ?? undefined,
  }
}

function dToDb(d: Driver) {
  return {
    id: d.id, name: d.name, phone: d.phone, license_number: d.licenseNumber,
    license_expiry: d.licenseExpiry, status: d.status, daily_rate: d.dailyRate,
    total_earnings: d.totalEarnings, current_booking_id: d.currentBookingId ?? null,
    joined_at: d.joinedAt, address: d.address ?? null, nic: d.nic ?? null,
  }
}

function nFromDb(r: Record<string, unknown>): Notification {
  return {
    id: r.id as string, type: r.type as Notification['type'],
    title: r.title as string, message: r.message as string,
    relatedId: (r.related_id as string) ?? undefined,
    ownerId: (r.owner_id as string) ?? undefined,
    read: r.read as boolean, createdAt: r.created_at as string,
  }
}

function nToDb(n: Notification) {
  return {
    id: n.id, type: n.type, title: n.title, message: n.message,
    related_id: n.relatedId ?? null, owner_id: n.ownerId ?? null,
    read: n.read, created_at: n.createdAt,
  }
}

function custFromDb(r: Record<string, unknown>): Customer {
  return {
    id: r.id as string, name: r.name as string, phone: r.phone as string,
    email: (r.email as string) ?? undefined, nic: (r.nic as string) ?? undefined,
    address: (r.address as string) ?? undefined, notes: (r.notes as string) ?? undefined,
    smsOptIn: (r.sms_opt_in as boolean) ?? undefined, createdAt: r.created_at as string,
    doNotRent: (r.do_not_rent as boolean) ?? undefined,
    doNotRentReason: (r.do_not_rent_reason as string) ?? undefined,
  }
}

function custToDb(c: Customer) {
  return {
    id: c.id, name: c.name, phone: c.phone, email: c.email ?? null,
    nic: c.nic ?? null, address: c.address ?? null, notes: c.notes ?? null,
    sms_opt_in: c.smsOptIn ?? true, created_at: c.createdAt,
    ...(c.doNotRent && { do_not_rent: true, do_not_rent_reason: c.doNotRentReason ?? null }),
  }
}

function hFromDb(r: Record<string, unknown>): VehicleHandover {
  return {
    id: r.id as string, bookingId: r.booking_id as string,
    vehicleId: r.vehicle_id as string, type: r.type as VehicleHandover['type'],
    location: r.location as string, dateTime: r.date_time as string,
    mileage: num(r.mileage), fuelLevel: r.fuel_level as string,
    notes: (r.notes as string) ?? undefined, extraKm: numOpt(r.extra_km),
    extraKmCharge: numOpt(r.extra_km_charge),
    finalAmount: numOpt(r.final_amount), createdAt: r.created_at as string,
  }
}

function hToDb(h: VehicleHandover) {
  return {
    id: h.id, booking_id: fk(h.bookingId), vehicle_id: fk(h.vehicleId), type: h.type,
    location: h.location, date_time: h.dateTime, mileage: h.mileage,
    fuel_level: h.fuelLevel, notes: h.notes ?? null, extra_km: h.extraKm ?? null,
    extra_km_charge: h.extraKmCharge ?? null, final_amount: h.finalAmount ?? null,
    created_at: h.createdAt,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Generic fetch helper
// ─────────────────────────────────────────────────────────────────────────────

async function fetchTable<T>(
  table: string,
  mapper: (r: Record<string, unknown>) => T,
  ascending = true,
  orderColumn = 'created_at',   // drivers has no created_at — uses joined_at
): Promise<T[]> {
  const { data, error } = await supabase
    .from(table)
    .select('*')
    .order(orderColumn, { ascending })
  if (error) throw error
  return (data ?? []).map(mapper)
}

// ─────────────────────────────────────────────────────────────────────────────
// DB API
// ─────────────────────────────────────────────────────────────────────────────

/*
 * Owner logins (security/31_owner_privacy.sql): the bookings table gives an owner only the full rows of their own
 * customers; every other booking on their car comes from owner_bookings() — the customer as first name + initials,
 * no contact details, and no amounts on a fixed-amount car. Their changes go through owner_update_booking().
 */
async function isOwnerLogin(): Promise<boolean> {
  const { data } = await supabase.auth.getSession()
  return (data.session?.user?.app_metadata as { role?: string } | undefined)?.role === 'owner'
}
async function ownerBookings(): Promise<Booking[]> {
  if (!(await isOwnerLogin())) return []
  const { data, error } = await supabase.rpc('owner_bookings')
  if (error) return []   // 31 not run yet: the bookings table still gives them everything
  return ((data ?? []) as Record<string, unknown>[]).map(bFromDb)
}
/* Settings → "Show rental amounts to owners" switched OFF (security/32): an owner's payout lines come from
   owner_commissions() — what they're paid and the status, without the rental total or company commission */
async function ownerCommissions(): Promise<Commission[]> {
  if (!(await isOwnerLogin())) return []
  const { data, error } = await supabase.rpc('owner_commissions')
  if (error) return []   // 32 not run yet: the commissions table still gives them their lines
  return ((data ?? []) as Record<string, unknown>[]).map(cFromDb)
}

export async function dbFetchAll() {
  const [vehicles, owners, bookings, inquiries, commissions, expenses, drivers, notifications, handovers, customers] =
    await Promise.all([
      fetchTable<Vehicle>('vehicles', vFromDb),
      fetchTable<Owner>('owners', oFromDb),
      fetchTable<Booking>('bookings', bFromDb),
      fetchTable<Inquiry>('inquiries', iFromDb),
      fetchTable<Commission>('commissions', cFromDb),
      fetchTable<Expense>('expenses', eFromDb),
      fetchTable<Driver>('drivers', dFromDb, true, 'joined_at'),
      fetchTable<Notification>('notifications', nFromDb, false),
      fetchTable<VehicleHandover>('handovers', hFromDb),
      fetchTable<Customer>('customers', custFromDb),
    ])
  // an owner's other bookings, masked (none for anyone else)
  const [masked, payoutLines] = await Promise.all([ownerBookings(), ownerCommissions()])
  if (payoutLines.length) {
    const have = new Set(commissions.map((c) => c.id))
    commissions.push(...payoutLines.filter((c) => !have.has(c.id)))
  }
  if (masked.length) {
    const have = new Set(bookings.map((b) => b.id))
    bookings.push(...masked.filter((b) => !have.has(b.id)))
  }
  return { vehicles, owners, bookings, inquiries, commissions, expenses, drivers, notifications, handovers, customers }
}

export const db = {
  // ── Vehicles ──────────────────────────────────────────────────────────────
  insertVehicle: (v: Vehicle) => supabase.from('vehicles').insert(vToDb(v)),
  updateVehicle: (id: string, u: Partial<Vehicle>) => {
    const row: Record<string, unknown> = {}
    if (u.vehicleNumber !== undefined) row.vehicle_number = u.vehicleNumber
    if (u.brand !== undefined) row.brand = u.brand
    if (u.model !== undefined) row.model = u.model
    if (u.year !== undefined) row.year = u.year
    if (u.ownerId !== undefined) row.owner_id = fk(u.ownerId)
    if (u.dailyRent !== undefined) row.daily_rent = u.dailyRent
    if (u.extraKmRate !== undefined) row.extra_km_rate = u.extraKmRate
    if (u.includedKmPerDay !== undefined) row.included_km_per_day = u.includedKmPerDay
    if (u.hillSuitable !== undefined) row.hill_suitable = u.hillSuitable
    if (u.status !== undefined) row.status = u.status
    if (u.insurance !== undefined) row.insurance = u.insurance
    if (u.revenue !== undefined) row.revenue = u.revenue
    if (u.rentCount !== undefined) row.rent_count = u.rentCount
    if ('imageUrl' in u) row.image_url = u.imageUrl ?? null
    if ('heroImageUrl' in u) row.hero_image_url = u.heroImageUrl ?? null
    if (u.heroImages !== undefined) row.hero_images = u.heroImages
    if (u.photoUrls !== undefined) row.photo_urls = u.photoUrls
    if (u.color !== undefined) row.color = u.color
    if (u.seats !== undefined) row.seats = u.seats
    if (u.fuelType !== undefined) row.fuel_type = u.fuelType
    if (u.transmission !== undefined) row.transmission = u.transmission
    if (u.mileage !== undefined) row.mileage = u.mileage
    // undefined = untouched (skip); null = cleared
    if (u.fuelEfficiency !== undefined) row.fuel_efficiency = u.fuelEfficiency
    if (u.tankCapacity !== undefined) row.tank_capacity = u.tankCapacity
    if (u.webFeatured !== undefined) row.web_featured = u.webFeatured
    if ('webOrder' in u) row.web_order = u.webOrder ?? null
    if ('webCategory' in u) row.web_category = u.webCategory || null
    if ('webBadge' in u) row.web_badge = u.webBadge || null
    if ('webLocation' in u) row.web_location = u.webLocation || null
    if ('webPrice' in u) row.web_price = u.webPrice ?? null
    if (u.webWedding !== undefined) row.web_wedding = u.webWedding
    if (u.weddingOnly !== undefined) row.wedding_only = u.weddingOnly
    if (u.webHidden !== undefined) row.web_hidden = u.webHidden
    if ('ownerTerms' in u) row.owner_terms = u.ownerTerms ?? null
    if ('ownerShare' in u) row.owner_share = u.ownerShare ?? null
    if ('wedding' in u) row.wedding_details = u.wedding ?? null
    if ('weddingStage' in u) row.wedding_stage = u.weddingStage ?? null
    return inOrder(`vehicles:${id}`, () => supabase.from('vehicles').update(row).eq('id', id))
  },
  deleteVehicle: (id: string) => supabase.from('vehicles').delete().eq('id', id),
  deleteBooking: (id: string) => supabase.from('bookings').delete().eq('id', id),

  // ── Owners ────────────────────────────────────────────────────────────────
  insertOwner: (o: Owner) => supabase.from('owners').insert(oToDb(o)),
  updateOwner: (id: string, u: Partial<Owner>) => {
    const row: Record<string, unknown> = {}
    if (u.name !== undefined) row.name = u.name
    if (u.phone !== undefined) row.phone = u.phone
    if (u.email !== undefined) row.email = u.email
    if (u.address            !== undefined) row.address             = u.address
    if (u.bankName           !== undefined) row.bank_name           = u.bankName
    if (u.branchName         !== undefined) row.branch_name         = u.branchName
    if (u.accountNumber      !== undefined) row.account_number      = u.accountNumber
    if (u.accountHolderName  !== undefined) row.account_holder_name = u.accountHolderName
    if (u.nic !== undefined) row.nic = u.nic
    if (u.username !== undefined) row.username = u.username
    if (u.commissionRate !== undefined) row.commission_rate = u.commissionRate
    if (u.totalEarnings !== undefined) row.total_earnings = u.totalEarnings
    if (u.pendingPayout !== undefined) row.pending_payout = u.pendingPayout
    if (u.smsOptIn !== undefined) row.sms_opt_in = u.smsOptIn
    return inOrder(`owners:${id}`, () => supabase.from('owners').update(row).eq('id', id))
  },

  // ── Bookings ──────────────────────────────────────────────────────────────
  insertBooking: (b: Booking) => {
    const ext = Object.fromEntries(Object.entries(bookingExtRow(b)).filter(([, v]) =>
      v != null && v !== '' && !(Array.isArray(v) && !v.length) && !(typeof v === 'object' && !Array.isArray(v) && !Object.keys(v as object).length)))
    return withExt(supabase.from('bookings').insert(bToDb(b)), b.id, ext)
  },
  updateBooking: (id: string, u: Partial<Booking>) => {
    const row: Record<string, unknown> = {}
    if (u.status !== undefined) row.status = u.status
    if (u.paidAmount !== undefined) row.paid_amount = u.paidAmount
    if (u.totalAmount !== undefined) row.total_amount = u.totalAmount
    if (u.estimatedAmount !== undefined) row.estimated_amount = u.estimatedAmount
    if (u.notes !== undefined) row.notes = u.notes
    if (u.driverId !== undefined) row.driver_id = u.driverId
    if (u.pickupLocation !== undefined) row.pickup_location = u.pickupLocation
    if (u.dropLocation !== undefined) row.drop_location = u.dropLocation
    if (u.quotation !== undefined) row.quotation = u.quotation
    if (u.depositType             !== undefined) row.deposit_type              = u.depositType
    if (u.depositAssetDescription !== undefined) row.deposit_asset_description = u.depositAssetDescription
    if (u.depositAmount           !== undefined) row.deposit_amount             = u.depositAmount
    if (u.depositReturned         !== undefined) row.deposit_returned           = u.depositReturned
    if (u.depositDeduction        !== undefined) row.deposit_deduction          = u.depositDeduction
    if (u.depositNotes            !== undefined) row.deposit_notes              = u.depositNotes
    if (u.referralPaid !== undefined) row.referral_paid = u.referralPaid
    if (u.referralPaidAt !== undefined) row.referral_paid_at = u.referralPaidAt
    if (u.startTime !== undefined) row.start_time = u.startTime
    if (u.endTime !== undefined) row.end_time = u.endTime
    if (u.pickupAt !== undefined) row.pickup_at = u.pickupAt
    if (u.returnAt !== undefined) row.return_at = u.returnAt
    if (u.advanceAmount !== undefined) row.advance_amount = u.advanceAmount
    if (u.discount !== undefined) row.discount = u.discount
    if (u.extraCharges !== undefined) row.extra_charges = u.extraCharges
    if (u.paymentMethod !== undefined) row.payment_method = u.paymentMethod
    if (u.creditAmount !== undefined) row.credit_amount = u.creditAmount
    if (u.creditSettled !== undefined) row.credit_settled = u.creditSettled
    if (u.creditResponsibility !== undefined) row.credit_responsibility = u.creditResponsibility
    if (u.badDebt !== undefined) row.bad_debt = u.badDebt
    if (u.waiveExtraDay !== undefined) row.waive_extra_day = u.waiveExtraDay
    if (u.rentalType !== undefined) row.rental_type = u.rentalType
    if (u.rentalUnits !== undefined) row.rental_units = u.rentalUnits ?? null
    if (u.unitRate !== undefined) row.unit_rate = u.unitRate ?? null
    if (u.vehicleId !== undefined) row.vehicle_id = fk(u.vehicleId)
    if (u.customerId !== undefined) row.customer_id = u.customerId
    if (u.customerName !== undefined) row.customer_name = u.customerName
    if (u.customerPhone !== undefined) row.customer_phone = u.customerPhone
    if (u.customerEmail !== undefined) row.customer_email = u.customerEmail
    if (u.customerNIC !== undefined) row.customer_nic = u.customerNIC
    if (u.startDate !== undefined) row.start_date = u.startDate
    if (u.endDate !== undefined) row.end_date = u.endDate
    if (u.totalDays !== undefined) row.total_days = u.totalDays
    if (u.referral !== undefined) row.referral = u.referral
    if (u.referralFee !== undefined) row.referral_fee = u.referralFee
    const ext = bookingExtRow(u)
    return inOrder(`bookings:${id}`, async () => {
      // an owner: through owner_update_booking() — it keeps what they can't see (31); before 31 is run, as before
      if (await isOwnerLogin()) {
        const res = await supabase.rpc('owner_update_booking', { p_id: id, p_patch: { ...row, ...ext } })
        if (!res.error || !/owner_update_booking|could not find the function|schema cache/i.test(res.error.message)) return res
      }
      return Object.keys(row).length
        ? withExt(supabase.from('bookings').update(row).eq('id', id), id, ext)
        : updateExt(id, ext)
    })
  },

  // ── Inquiries ─────────────────────────────────────────────────────────────
  insertInquiry: (i: Inquiry) => supabase.from('inquiries').insert(iToDb(i)),
  updateInquiry: (id: string, u: Partial<Inquiry>) => {
    const row: Record<string, unknown> = {}
    if (u.status !== undefined) row.status = u.status
    if (u.notes !== undefined) row.notes = u.notes
    if (u.lostReason !== undefined) row.lost_reason = u.lostReason
    if (u.customerName !== undefined) row.customer_name = u.customerName
    if (u.customerPhone !== undefined) row.customer_phone = u.customerPhone
    if (u.requestedVehicle !== undefined) row.requested_vehicle = u.requestedVehicle
    if (u.startDate !== undefined) row.start_date = u.startDate
    if (u.endDate !== undefined) row.end_date = u.endDate
    if (u.vehicleId !== undefined) row.vehicle_id = u.vehicleId
    if (u.checklist !== undefined) row.checklist = u.checklist
    if (u.quote !== undefined) row.quote = u.quote
    if (u.alternativesOffered !== undefined) row.alternatives_offered = u.alternativesOffered
    if (u.altToken !== undefined) row.alt_token = u.altToken
    if (u.consultation !== undefined) row.consultation = u.consultation
    if (u.stage !== undefined) row.stage = u.stage
    if (u.preferredBrand !== undefined) row.preferred_brand = u.preferredBrand
    if (u.referral !== undefined) row.referral = u.referral
    if (u.vehicleHistory !== undefined) row.vehicle_history = u.vehicleHistory
    if (u.alternativeChosen !== undefined) row.alternative_chosen = u.alternativeChosen
    return supabase.from('inquiries').update(row).eq('id', id)
  },

  // ── Commissions ───────────────────────────────────────────────────────────
  insertCommission: (c: Commission) => supabase.from('commissions').insert(cToDb(c)),
  updateCommission: (id: string, u: Partial<Commission>) => {
    const row: Record<string, unknown> = {}
    if (u.status !== undefined) row.status = u.status
    if (u.note !== undefined) row.note = u.note
    if (u.coordinatorFee !== undefined) row.coordinator_fee = u.coordinatorFee
    if (u.totalIncome !== undefined) row.total_income = u.totalIncome
    if (u.commissionRate !== undefined) row.commission_rate = u.commissionRate
    if (u.commissionAmount !== undefined) row.commission_amount = u.commissionAmount
    if (u.ownerPayout !== undefined) row.owner_payout = u.ownerPayout
    if (u.ownerId !== undefined) row.owner_id = fk(u.ownerId)
    if (u.referral !== undefined) row.referral = u.referral
    return inOrder(`commissions:${id}`, () => supabase.from('commissions').update(row).eq('id', id))
  },

  // ── Expenses ──────────────────────────────────────────────────────────────
  insertExpense: (e: Expense) => supabase.from('expenses').insert(eToDb(e)),
  deleteExpense: (id: string) => supabase.from('expenses').delete().eq('id', id),
  updateExpense: (id: string, u: Partial<Expense>) => supabase.from('expenses').update({
    ...(u.paidBy !== undefined ? { paid_by: u.paidBy } : {}),
    ...(u.description !== undefined ? { description: u.description } : {}),
  }).eq('id', id),

  // ── Drivers ───────────────────────────────────────────────────────────────
  insertDriver: (d: Driver) => supabase.from('drivers').insert(dToDb(d)),
  updateDriver: (id: string, u: Partial<Driver>) => {
    const row: Record<string, unknown> = {}
    if (u.name !== undefined) row.name = u.name
    if (u.phone !== undefined) row.phone = u.phone
    if (u.status !== undefined) row.status = u.status
    if (u.licenseNumber !== undefined) row.license_number = u.licenseNumber
    if (u.licenseExpiry !== undefined) row.license_expiry = u.licenseExpiry
    if (u.dailyRate !== undefined) row.daily_rate = u.dailyRate
    if (u.totalEarnings !== undefined) row.total_earnings = u.totalEarnings
    if (u.currentBookingId !== undefined) row.current_booking_id = u.currentBookingId ?? null
    if (u.address !== undefined) row.address = u.address
    if (u.nic !== undefined) row.nic = u.nic
    return supabase.from('drivers').update(row).eq('id', id)
  },

  // ── Notifications ─────────────────────────────────────────────────────────
  insertNotification: (n: Notification) => supabase.from('notifications').insert(nToDb(n)),
  updateNotification: (id: string, u: Partial<Notification>) => {
    const row: Record<string, unknown> = {}
    if (u.read !== undefined) row.read = u.read
    return supabase.from('notifications').update(row).eq('id', id)
  },

  // ── Handovers ─────────────────────────────────────────────────────────────
  insertHandover: (h: VehicleHandover) => supabase.from('handovers').insert(hToDb(h)),
  updateHandover: (id: string, u: { mileage?: number; fuelLevel?: string }) => {
    const row: Record<string, unknown> = {}
    if (u.mileage !== undefined) row.mileage = u.mileage
    if (u.fuelLevel !== undefined) row.fuel_level = u.fuelLevel
    return supabase.from('handovers').update(row).eq('id', id)
  },

  // ── Customers ─────────────────────────────────────────────────────────────
  insertCustomer: (c: Customer) => supabase.from('customers').insert(custToDb(c)),
  updateCustomer: (id: string, u: Partial<Customer>) => {
    const row: Record<string, unknown> = {}
    if (u.name !== undefined) row.name = u.name
    if (u.phone !== undefined) row.phone = u.phone
    if (u.email !== undefined) row.email = u.email
    if (u.nic !== undefined) row.nic = u.nic
    if (u.address !== undefined) row.address = u.address
    if (u.notes !== undefined) row.notes = u.notes
    if (u.smsOptIn !== undefined) row.sms_opt_in = u.smsOptIn
    if (u.doNotRent !== undefined) row.do_not_rent = u.doNotRent
    if (u.doNotRentReason !== undefined) row.do_not_rent_reason = u.doNotRentReason ?? null
    return supabase.from('customers').update(row).eq('id', id)
  },
  deleteCustomer: (id: string) => supabase.from('customers').delete().eq('id', id),

}
