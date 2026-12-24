import { channelOf, referrerOf } from '../../lib/channels';
import { isBillPending, waitingText } from '../../lib/billing';
import { useOwnerMoney } from '../../lib/ownerMoney';
import { HIDDEN_CONTACT, maskName, useCustomerPrivacy } from '../../lib/ownerPrivacy';
import { referralFeeWorking } from '../../lib/referral';
import { useCompanyFinance } from '../../lib/companyFinance';
import { companyShareOf, shareBaseOf, shareBaseParts, shareWorking } from '../../lib/companyShare';
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  AlertTriangle, ArrowLeft, ArrowLeftRight, ArrowRight, CalendarClock, CalendarPlus, Camera, CheckCircle, ClipboardList, Copy, CreditCard, ExternalLink, FileSignature,
  Clock, FileText, History, Loader2, Receipt, MessageCircle, MessageSquare, Pencil, Phone, PlayCircle, Plus, Printer, ShieldAlert, ShieldCheck, Star, Trash2, Upload, Wallet, XCircle,
  UserRound,
  Send as SendIcon, Gauge } from 'lucide-react';
import { Link } from 'react-router-dom';
import Modal from './Modal';
import VehicleImage from './VehicleImage';
import { vehicleBodyColor } from './CarSVG';
import HandoverModal from './HandoverModal';
import BookingMessages from './BookingMessages';
import ExtendRentalModal from './ExtendRentalModal';
import SwapVehicleModal from './SwapVehicleModal';
import ExchangeVehicleModal from './ExchangeVehicleModal';
import StartCarChangeModal, { StartCarPlan } from './StartCarChangeModal';
import CorrectExchangeKmModal from './CorrectExchangeKmModal';
import PlanCarsModal from './PlanCarsModal';
import BookingBreakdownsTab from '../breakdowns/BookingBreakdownsTab';
import { legsOf, mainCommission, pendingStartCar } from '../../lib/exchange';
import { chargedExtraKm } from '../../lib/tripKm';
import { tripKmFor, useBreakdownStore } from '../../store/useBreakdownStore';
import { SwapReadingsFix } from '../breakdowns/SwapPanel';
import UsagePhases from '../breakdowns/UsagePhases';
import { bookingTiming, StatusPill } from './BookingCard';
import { useStore, textFinalBillNow, breakdownHooks } from '../../store/useStore';
import { carOffNote } from '../../lib/carOff';
import { useAuthStore } from '../../store/useAuthStore';
import { toast } from '../../store/useToast';
import { printInvoice } from '../../lib/printInvoice';
import { TRIP_LABEL } from '../../lib/driverFees';
import {
  CHECK_ITEMS, customerDetailsMessage, customerDetailsToAsk, missingInfo, parseChanges, bookingNo, deleteBookingFile, depositDue, depositHeld, finalBillCharges, fileUrl, historyOf, ledgerOf, legacyAdvance, plainNotes, priceBreakdown, chargeLine, type PriceLine, rs, uploadBookingFile, newId, shownStatus,
} from '../../lib/bookingRecord';
import { durationLabel, UNIT, RentalType } from '../../lib/rentalPeriod';
import { SHOP_PAID_METHOD, bookingBill, bookingCredit, bookingDue, bookingOverpaid, creditParts } from '../../lib/credit';
import { buildBookingWhatsAppMsg, openWhatsApp } from '../../lib/whatsapp';
import { printBookingConfirmation } from '../../lib/printReceipt';
import { sendSms, smsTemplates } from '../../lib/sms';
import { supabaseEnabled } from '../../lib/supabase';
import { hasReceipt, paymentReceiptFor, paymentReceiptLink, printPaymentReceipt } from '../../lib/paymentReceipts';
import { DEFAULT_POLICIES } from '../../lib/printAgreement';
import { printBookingAgreement } from '../../lib/agreementTemplate';
import { feedbackMessage, linkFor } from '../../pages/Feedback';
import type {
  ActivityEntry, Booking, BookingDocument, ChargeKind, CustomerInfo, ExtraCharge, DocumentKind, HandoverChecklist, PaymentEntry, PaymentKind, PaymentReport, RentalAgreement,
} from '../../types';
import { askConfirm, askText } from '../../lib/dialog';

type Tab = 'overview' | 'payments' | 'vehicle' | 'documents' | 'messages' | 'breakdowns' | 'history';
const TABS: { id: Tab; label: string; icon: typeof FileText }[] = [
  { id: 'overview', label: 'Overview', icon: ClipboardList },
  { id: 'payments', label: 'Payments', icon: Wallet },
  { id: 'vehicle', label: 'Vehicle & handover', icon: ShieldCheck },
  { id: 'documents', label: 'Documents', icon: FileText },
  { id: 'messages', label: 'Messages', icon: MessageSquare },
  { id: 'breakdowns', label: 'Breakdowns', icon: AlertTriangle },
  { id: 'history', label: 'History', icon: History },
];
const PAYMENT_KINDS: PaymentKind[] = ['Payment', 'Advance', 'Refund', 'Deposit received', 'Deposit returned'];
const METHODS = ['Cash', 'Bank transfer', 'Card', 'Online', 'Cheque'];
const CHARGE_KINDS: ChargeKind[] = ['Driver', 'Traffic fine', 'Toll', 'Parking', 'Damage', 'Fuel', 'Late return', 'Cleaning', 'Other'];
/** how a charge type reads in the list ('Driver': a company driver took the car to the customer or brought it back — airport, hotel…) */
const chargeKindLabel = (k: ChargeKind) => (k === 'Driver' ? 'Delivery / collection (airport, hotel…)' : k);
const DOC_KINDS: DocumentKind[] = ['Driving licence', 'NIC / Passport', 'Signed agreement', 'Proof of address', 'Payment proof', 'Damage photo', 'Other'];

const fmtDate = (d?: string) => (d ? new Date(d.length === 10 ? `${d}T00:00:00` : d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const fmtDateTime = (d?: string) => (d ? new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');
const fmtTime = (t?: string) => {
  if (!t || !/^\d{1,2}:\d{2}$/.test(t)) return '';
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};
const today = () => new Date().toISOString().slice(0, 10);

/* ---------- small pieces ---------- */

function Card({ title, icon: Icon, action, children, className = '' }: { title: string; icon?: typeof FileText; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-navy-100 bg-white p-4 ${className}`}>
      <div className="flex items-center justify-between gap-2 mb-3">
        <h3 className="text-xs font-bold uppercase tracking-wider text-navy-500 flex items-center gap-1.5">{Icon && <Icon size={13} />}{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}
function KV({ k, v, warn }: { k: string; v?: ReactNode; warn?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1 text-sm">
      <span className="text-navy-400 flex-shrink-0">{k}</span>
      <span className={`text-right font-medium min-w-0 break-words ${warn ? 'text-red-600' : 'text-navy-800'}`}>{v || v === 0 ? v : '—'}</span>
    </div>
  );
}
const smallBtn = 'inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors';

/** A stored photo (private bucket) — loads a short-lived link */
function StoredImage({ path, className = '' }: { path: string; className?: string }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => { let on = true; fileUrl(path).then((u) => on && setUrl(u)).catch(() => undefined); return () => { on = false; }; }, [path]);
  return url
    ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="" className={`object-cover rounded-lg bg-navy-50 ${className}`} /></a>
    : <div className={`rounded-lg bg-navy-50 flex items-center justify-center ${className}`}><Loader2 size={14} className="animate-spin text-navy-300" /></div>;
}

/** What the signed-in login may do on a booking. Admins: everything. Owners: as before (their own
 *  cars). Team members: only what their abilities cover (Permissions page → Team). */
function useMay() {
  const { currentUser, isAdmin, can } = useAuthStore();
  const staff = currentUser?.role === 'staff';
  const team = (a: Parameters<typeof can>[0]) => !staff || can(a);
  return {
    // parts of an ability can be switched off one by one (Permissions → Team)
    change: team('canBookEdit'),
    // plans touch other customers' bookings: the office only, not a car owner
    plan: isAdmin() || (staff && can('canBookEdit')),
    cancel: team('canBookCancel'),
    edit: isAdmin() || (staff && can('canBookEdit')),
    pay: team('canTakePayments'),
    parts: { record: team('canPayRecord'), refund: team('canPayRefund'), deposit: team('canPayDeposit'), charges: team('canPayCharges') },
    money: isAdmin() || (staff && can('canPayCharges')),
    pickup: team('canHandoverPickup'),
    giveBack: team('canHandoverReturn'),
    breakdowns: isAdmin() || (staff && can('canManageBreakdowns')),
  };
}

/* =====================================================================
   Booking details
   ===================================================================== */

export default function BookingDetailsModal({ bookingId, onClose, onEdit, onCancel, page = false, startTab }: {
  bookingId: string;
  onClose: () => void;
  onEdit: (b: Booking) => void;
  onCancel: (b: Booking) => void;
  /** shown as a full page (its own tab) instead of a pop-up */
  page?: boolean;
  /** the tab it opens on (e.g. 'payments' from Owner payouts) */
  startTab?: Tab;
}) {
  const store = useStore();
  const { bookings, vehicles, owners, drivers, customers, commissions, handovers } = store;
  const { currentUser, isAdmin } = useAuthStore();
  const may = useMay();
  const om = useOwnerMoney();
  const cp = useCustomerPrivacy();
  const by = currentUser?.name ?? 'Staff';
  const b = bookings.find((x) => x.id === bookingId);
  const [tab, setTab] = useState<Tab>(() => {
    const first = startTab ?? (page ? 'payments' : 'overview');
    // an owner's fixed-amount car has no Payments tab
    return first === 'payments' && om.hides(b) ? (page ? 'vehicle' : 'overview') : first;
  });
  const [dialog, setDialog] = useState<null | 'pickup' | 'return' | 'recover' | 'bill' | 'extend' | 'swap' | 'exchange' | 'startcar' | 'plancars'>(null);

  if (!b) return null;
  const vehicle = vehicles.find((v) => v.id === b.vehicleId);
  const owner = owners.find((o) => o.id === vehicle?.ownerId);
  const driver = drivers.find((d) => d.id === b.driverId);
  const customer = customers.find((c) => c.phone === b.customerPhone);
  const others = bookings.filter((x) => x.id !== b.id && x.customerPhone === b.customerPhone);
  const othersDue = others.filter((x) => x.status !== 'Cancelled').reduce((s, x) => s + bookingDue(x), 0);
  const price = priceBreakdown(b, vehicle);
  const no = bookingNo(b);

  const sendWhatsApp = (text: string, what: string) => {
    openWhatsApp(b.customerPhone, text);
    store.logBookingActivity(b.id, { by, type: 'Message', text: `WhatsApp: ${what}` });
  };
  // personal booking (not company business): kept on record, left out of every company money figure — admin only
  const setPersonal = async (on: boolean) => {
    const lines = commissions.filter((c) => c.bookingId === b.id);
    if (on && lines.some((c) => c.status === 'Paid' || c.settlementId)) {
      toast.error('Already in an owner payout', "This booking's owner share is already in a prepared or paid payout. Take it out of that payout first (Owner payouts → reopen).");
      return;
    }
    if (!await askConfirm(on
      ? `Mark ${no} as a personal booking?\n\nIt stays on record and keeps the car booked, but it's left out of the company accounts, revenue, commissions, owner payouts and credit.`
      : `Make ${no} a company booking again? Its money goes back into the accounts, revenue and owner payouts.`)) return;
    store.logBookingActivity(b.id, { by, type: 'Edited', text: on ? 'Marked as a personal booking — left out of company money' : 'Made a company booking again' }, { personal: on });
    toast.success(on ? 'Marked personal' : 'Company booking again', on ? 'Kept on record, left out of the company money.' : 'Counted in the company money again.');
  };
  const copyNo = () => navigator.clipboard?.writeText(no).then(() => toast.success('Copied', no)).catch(() => undefined);

  const openInTab = (
    <a href={`/bookings/${b.id}`} target="_blank" rel="noreferrer" title="Open in a new tab"
       className="w-8 h-8 rounded-lg flex items-center justify-center text-navy-400 hover:bg-navy-50 hover:text-navy-700 transition-colors">
      <ExternalLink size={15} />
    </a>
  );

  /* ── pieces shared by the pop-up and the full page ── */
  const contact = cp.hides(b) ? <p className="text-xs text-navy-400">{HIDDEN_CONTACT}</p> : (
    <div className="flex gap-1.5">
      <a href={`tel:${b.customerPhone}`} className={`${smallBtn} bg-navy-50 text-navy-700 hover:bg-navy-100`}><Phone size={12} /> {b.customerPhone}</a>
      <button type="button" onClick={() => sendWhatsApp(buildBookingWhatsAppMsg(b, vehicle), 'booking details')} className={`${smallBtn} bg-emerald-500 text-white hover:bg-emerald-600`}><MessageCircle size={12} /> WhatsApp</button>
    </div>
  );
  const badges = (
    <>
      <button type="button" onClick={copyNo} className="font-mono text-sm font-bold text-navy-800 hover:text-navy-600 inline-flex items-center gap-1" title="Copy booking number">
        {no} <Copy size={12} className="text-navy-300" />
      </button>
      <StatusPill status={shownStatus(b)} />
      {b.rentalType && b.rentalType !== 'Daily' && <span className="rounded-full bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-700">{b.rentalType}</span>}
      {b.insertedByAdmin && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">Owner entry</span>}
      {b.personal && <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-semibold text-violet-800" title="Not company business — left out of the accounts, revenue and owner payouts">Personal</span>}
    </>
  );
  const created = `Created ${fmtDateTime(b.createdAt)} · ${referrerOf(b.referral) ?? 'Direct'}${channelOf(b) ? ` · via ${channelOf(b)}` : ''}`;

  const miss = missingInfo(b);
  const critical = miss.some((i) => i.critical);
  const alerts = (
    <>
      {b.personal && (
        <div className="rounded-xl border border-violet-200 bg-violet-50 px-3 py-2 text-sm text-violet-900 flex flex-wrap items-center gap-2">
          <span className="flex-1 min-w-[12rem]"><b>Personal booking</b> — kept on record and the car stays booked, but it's not counted in the company accounts, revenue, commissions, owner payouts or credit.</span>
          {isAdmin() && <button type="button" onClick={() => setPersonal(false)} className={`${smallBtn} bg-white text-violet-800 border border-violet-200 hover:bg-violet-100`}>Make it a company booking</button>}
        </div>
      )}
      {customer?.doNotRent && (
        <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 flex gap-2">
          <AlertTriangle size={16} className="flex-shrink-0 mt-0.5" />
          <span><b>Do not rent:</b> this customer is flagged{customer.doNotRentReason ? ` — ${customer.doNotRentReason}` : ''}.</span>
        </p>
      )}
      {/* the team recorded the return; the final bill is Finance's (lib/billing.ts) */}
      {isBillPending(b) && (
        <div className="rounded-xl border border-violet-200 bg-violet-50 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-violet-900">
            <b>Bill to complete</b> — the car came back {b.checklists?.return?.at ? new Date(b.checklists.return.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) : ''}
            {b.checklists?.return?.by ? `, recorded by ${b.checklists.return.by}` : ''} ({waitingText(b.checklists?.return?.at)} ago). {may.pay ? 'Add the final charges and payment, then the customer gets the final bill.' : 'Finance completes the final bill.'}
          </p>
          {may.pay && <button type="button" onClick={() => setDialog('bill')} className="rounded-lg bg-violet-700 hover:bg-violet-800 px-3 py-1.5 text-xs font-semibold text-white">Complete the bill</button>}
        </div>
      )}
      {miss.length > 0 && (
        <div className={`rounded-xl border px-3 ${page ? 'py-2 flex flex-wrap items-center gap-1.5' : 'py-2.5'} ${critical ? 'border-red-200 bg-red-50/70' : 'border-amber-200 bg-amber-50/70'}`}>
          <p className={`text-xs font-bold flex items-center gap-1.5 ${page ? 'mr-1' : 'mb-1.5'} ${critical ? 'text-red-700' : 'text-amber-800'}`}>
            <AlertTriangle size={13} /> To complete ({miss.length}){critical && b.status === 'Confirmed' ? ' — needed before handing over the vehicle' : ''}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {miss.map((i) => (
              <button key={i.label} type="button" onClick={() => (i.tab === 'edit' ? (may.edit ? onEdit(b) : setTab('overview')) : (page && i.tab === 'overview') ? undefined : setTab(i.tab))}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${i.critical ? 'bg-white text-red-700 ring-1 ring-inset ring-red-200 hover:bg-red-100' : 'bg-white text-amber-800 ring-1 ring-inset ring-amber-200 hover:bg-amber-100'}`}>
                {i.label} →
              </button>
            ))}
          </div>
        </div>
      )}
      {others.length > 0 && (
        <p className="text-xs text-navy-500 bg-navy-50/70 rounded-xl px-3 py-2">
          Returning customer · {others.length} other booking{others.length === 1 ? '' : 's'} · Rs {others.filter((x) => x.status !== 'Cancelled').reduce((s, x) => s + bookingBill(x), 0).toLocaleString()} billed
          {othersDue > 0 && <span className="text-red-600 font-semibold"> · Rs {othersDue.toLocaleString()} still due on other bookings</span>}
        </p>
      )}
    </>
  );

  // on the full page the overview stays on screen, so it isn't a tab there
  const noMoney = om.hides(b);
  const noPeople = cp.hides(b);
  const tabs = (page ? TABS.filter((x) => x.id !== 'overview') : TABS)
    .filter((x) => !(noMoney && x.id === 'payments') && !(noPeople && (x.id === 'documents' || x.id === 'messages' || x.id === 'history')));
  const tabBar = (
    <div className={`flex gap-1 overflow-x-auto no-scrollbar border-b border-navy-100 ${page ? 'px-2' : '-mx-1 px-1'}`}>
      {tabs.map(({ id, label, icon: I }) => (
        <button key={id} type="button" onClick={() => setTab(id)}
                className={`flex items-center gap-1.5 px-3 py-2 text-sm font-semibold border-b-2 -mb-px whitespace-nowrap transition-colors ${tab === id ? 'border-navy-800 text-navy-900' : 'border-transparent text-navy-400 hover:text-navy-700'}`}>
          <I size={14} /> {label}
        </button>
      ))}
    </div>
  );
  const overview = <Overview b={b} vehicleName={vehicle ? `${vehicle.brand} ${vehicle.model}` : '—'} by={by} price={price} extra={{ vehicle, owner, driver }} narrow={page} />;
  const off = carOffNote(b, vehicles, !!breakdownHooks.activeSwapNote?.(b.id));
  const tabContent = (
    <>
      {off && (
        <div className="mb-3 rounded-xl border-2 border-red-400 bg-red-50 px-3 py-2.5 text-sm text-red-800 flex flex-wrap items-center gap-2">
          <AlertTriangle size={16} className="flex-shrink-0" />
          <span className="flex-1 min-w-[12rem]"><b>Car not available.</b> {off.text}</span>
          {may.change && b.status === 'Confirmed' && !pendingStartCar(b) && <button type="button" onClick={() => setDialog('swap')} className="btn-primary !py-1 text-xs">Swap vehicle</button>}
          {may.change && b.status === 'Ongoing' && !pendingStartCar(b) && <button type="button" onClick={() => setDialog('exchange')} className="btn-primary !py-1 text-xs">Exchange vehicle</button>}
        </div>
      )}
      {tab === 'overview' && overview}
      {tab === 'payments' && !noMoney && <Payments b={b} by={by} canPay={may.pay} parts={may.parts} price={price} commissionPayout={b.exchanges?.length ? legsOf(b).reduce((sum, l) => sum + l.payout, 0) : mainCommission(commissions, b)?.ownerPayout} includedKm={(vehicle?.includedKmPerDay ?? 100) * (b.totalDays || 1)} extraKmRate={vehicle?.extraKmRate ?? 50} />}
      {tab === 'vehicle' && <VehicleTab b={b} vehicle={vehicle} legacy={handovers.filter((h) => h.bookingId === b.id)} onPickup={() => setDialog('pickup')} onReturn={() => setDialog('return')} canPickup={may.pickup} canReturn={may.giveBack} />}
      {tab === 'documents' && !noPeople && <Documents b={b} by={by} canDelete={isAdmin()} onPrintAgreement={() => {
        printBookingAgreement(b, vehicle, { owner, driverName: driver?.name, staff: by });
        store.logBookingActivity(b.id, { by, type: 'Agreement', text: 'Rental agreement printed' }, { agreement: { ...(b.agreement ?? {}), printedAt: new Date().toISOString() } });
      }} />}
      {tab === 'messages' && !noPeople && <BookingMessages b={b} by={by} canPay={may.pay} />}
      {tab === 'breakdowns' && <BookingBreakdownsTab b={b} canReport={may.breakdowns && (b.status === 'Ongoing' || b.status === 'Confirmed')} />}
      {tab === 'history' && !noPeople && <HistoryTab b={b} by={by} legacy={handovers.filter((h) => h.bookingId === b.id)} />}
    </>
  );

  /* ── Actions (change with the status) ── */
  const actionButtons = (
    <>
      <button type="button" onClick={() => printBookingConfirmation(b, vehicle, driver)} className={`${smallBtn} bg-navy-50 text-navy-700 hover:bg-navy-100`}><Printer size={13} /> Receipt</button>
      <button type="button" onClick={() => { setTab('documents'); }} className={`${smallBtn} bg-navy-50 text-navy-700 hover:bg-navy-100`}><FileSignature size={13} /> Agreement</button>
      {may.pay && !noMoney && <button type="button" onClick={() => setTab('payments')} className={`${smallBtn} bg-navy-50 text-navy-700 hover:bg-navy-100`}><CreditCard size={13} /> Record payment</button>}
      {isAdmin() && !b.personal && <button type="button" onClick={() => setPersonal(true)} title="Not company business — keep the record, leave it out of the company money" className={`${smallBtn} bg-violet-50 text-violet-800 hover:bg-violet-100`}><UserRound size={13} /> Personal</button>}
      {may.edit && <button type="button" onClick={() => onEdit(b)} className={`${smallBtn} bg-amber-100 text-amber-800 hover:bg-amber-200`}><Pencil size={13} /> Edit</button>}
      <span className="flex-1" />
      {/* the vehicle was deleted: nothing can be started, swapped or completed — the admin can delete the booking */}
      {!vehicle && isAdmin() && (
        <button type="button" onClick={async () => {
          if (!await askConfirm(`Delete ${b.customerName}'s booking for good? Its vehicle no longer exists. This can't be undone.`)) return;
          onClose();
          store.deleteBooking(b.id);
        }} className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 hover:bg-red-700 px-4 py-2 text-sm font-semibold text-white"><Trash2 size={15} /> Delete booking</button>
      )}
      {vehicle && may.change && b.status === 'Confirmed' && (
        <button type="button" onClick={() => setDialog('swap')} className={`${smallBtn} bg-navy-50 text-navy-700 hover:bg-navy-100`}><ArrowLeftRight size={13} /> Swap vehicle</button>
      )}
      {vehicle && may.plan && (b.status === 'Confirmed' || b.status === 'Ongoing') && (
        <button type="button" onClick={() => setDialog('plancars')} title="Change this booking's cars by date, together with other bookings" className={`${smallBtn} bg-sky-50 text-sky-800 hover:bg-sky-100 border border-sky-200`}><CalendarClock size={13} /> Plan cars</button>
      )}
      {vehicle && may.change && (b.status === 'Ongoing' || b.status === 'Completed') && pendingStartCar(b) && (
        <button type="button" onClick={() => setDialog('startcar')} title={b.status === 'Completed' ? 'The car change was never recorded — enter its date and both cars\' km' : undefined}
                className={`${smallBtn} bg-sky-50 text-sky-800 hover:bg-sky-100 border border-sky-200`}><ArrowLeftRight size={13} /> {b.status === 'Completed' ? 'Record the car change' : 'Change car'}</button>
      )}
      {vehicle && may.change && b.status === 'Ongoing' && !pendingStartCar(b) && (
        <button type="button" onClick={() => setDialog('exchange')} className={`${smallBtn} bg-amber-50 text-amber-800 hover:bg-amber-100 border border-amber-200`}><ArrowLeftRight size={13} /> Exchange vehicle</button>
      )}
      {vehicle && may.change && b.status === 'Ongoing' && (
        <button type="button" onClick={() => setDialog('extend')} className={`${smallBtn} bg-navy-50 text-navy-700 hover:bg-navy-100`}><CalendarPlus size={13} /> Extend</button>
      )}
      {vehicle && b.status === 'Confirmed' && (
        <>
          {may.cancel && <button type="button" onClick={() => onCancel(b)} className={`${smallBtn} text-red-600 hover:bg-red-50 border border-red-200`}><XCircle size={13} /> Cancel</button>}
          {may.pickup && <button type="button" onClick={() => setDialog('pickup')} className="inline-flex items-center gap-1.5 rounded-xl bg-navy-800 hover:bg-navy-700 px-4 py-2 text-sm font-semibold text-white"><PlayCircle size={15} /> Start rental</button>}
        </>
      )}
      {vehicle && b.status === 'Ongoing' && (
        <>{isAdmin() && <button type="button" onClick={() => setDialog('recover')} title="The company takes the vehicle back (non-payment, fraud…)" className={`${smallBtn} text-red-700 hover:bg-red-50 border border-red-200`}><ShieldAlert size={13} /> Recover vehicle</button>}
        {may.giveBack && <button type="button" onClick={() => setDialog('return')} className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-sm font-semibold text-white"><CheckCircle size={15} /> Complete rental</button>}</>
      )}
      {shownStatus(b) === 'Completed' && !cp.hides(b) && (
        <button type="button" onClick={() => sendWhatsApp(feedbackMessage(b.customerName.trim().split(' ')[0], vehicle ? `${vehicle.brand} ${vehicle.model}` : 'your vehicle', b.startDate, b.endDate, linkFor(b.vehicleId, b.customerName)), 'review request')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-navy-800 hover:bg-navy-700 px-4 py-2 text-sm font-semibold text-white"><Star size={15} /> Ask for a review</button>
      )}
    </>
  );

  const body = page ? (
    /* ── Full page (own browser tab): one screen like an ERP record — summary pinned left, work tabs right, actions at the bottom ── */
    <div className="flex flex-col gap-3 lg:h-[calc(100vh-3rem)]">
      <div className="rounded-2xl border border-navy-100 bg-white px-4 py-2.5 flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="button" onClick={onClose} title="All bookings" className="w-8 h-8 -ml-1 rounded-lg flex items-center justify-center text-navy-500 hover:bg-navy-50 hover:text-navy-800"><ArrowLeft size={16} /></button>
        <div className="flex flex-wrap items-center gap-2 min-w-0">{badges}</div>
        <p className="text-lg font-bold text-navy-900 truncate">{cp.name(b)}</p>
        <p className="text-xs text-navy-400 hidden xl:block">{created}</p>
        <span className="flex-1" />
        {contact}
      </div>
      {alerts}
      <div className="flex-1 min-h-0 grid grid-cols-1 gap-3 lg:grid-cols-[360px_minmax(0,1fr)] min-[1700px]:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="min-h-0 lg:overflow-y-auto lg:pr-1">{overview}</div>
        <section className="min-h-0 flex flex-col rounded-2xl border border-navy-100 bg-white">
          {tabBar}
          <div className="flex-1 min-h-0 lg:overflow-y-auto p-3">{tabContent}</div>
        </section>
      </div>
      <div className="rounded-2xl border border-navy-100 bg-white px-4 py-2.5 flex flex-wrap items-center gap-2">{actionButtons}</div>
    </div>
  ) : (
    <Modal open onClose={onClose} title="Booking details" width={tab === 'payments' ? 'max-w-[min(96vw,100rem)]' : 'max-w-6xl'} headerActions={openInTab}>
      <div className="space-y-4 -mt-1">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">{badges}</div>
            <p className="text-xl font-bold text-navy-900 mt-1">{cp.name(b)}</p>
            <p className="text-xs text-navy-400">{created}</p>
          </div>
          {contact}
        </div>
        {alerts}
        {tabBar}
        <div className="min-h-[320px]">{tabContent}</div>
        <div className="sticky bottom-0 -mx-6 -mb-6 px-6 py-3 bg-white/95 backdrop-blur border-t border-navy-100 flex flex-wrap items-center gap-2">{actionButtons}</div>
      </div>
    </Modal>
  );

  return (
    <>
      {body}

      {(dialog === 'pickup' || dialog === 'return' || dialog === 'recover' || dialog === 'bill') && <HandoverModal booking={b} kind={dialog} onClose={() => setDialog(null)} />}
      {dialog === 'extend' && <ExtendRentalModal booking={b} onClose={() => setDialog(null)} />}
      {dialog === 'swap' && <SwapVehicleModal booking={b} onClose={() => setDialog(null)} />}
      {dialog === 'exchange' && <ExchangeVehicleModal booking={b} onClose={() => setDialog(null)} />}
      {dialog === 'plancars' && <PlanCarsModal booking={b} onClose={() => setDialog(null)} />}
      {dialog === 'startcar' && <StartCarChangeModal booking={b} onClose={() => setDialog(null)} />}
    </>
  );
}

/* =====================================================================
   Overview
   ===================================================================== */

/** Who carries a credit if the customer never pays */
const RISK = { self: "the vehicle owner's risk", owner: "the referring owner's risk", company: "the company's risk" } as const;

const GROUP_TITLE ={ rent: '', charge: 'Charges', deduction: 'Deductions & discount' } as const;

/** The price lines in three groups — rent, charges, deductions — each line with its detail underneath */
function PriceLines({ lines }: { lines: PriceLine[] }) {
  return (
    <div className="divide-y divide-navy-100">
      {(['rent', 'charge', 'deduction'] as const).map((g) => {
        const list = lines.filter((l) => l.group === g);
        if (!list.length) return null;
        return (
          <div key={g} className="py-2 first:pt-0">
            {GROUP_TITLE[g] && <p className="text-[11px] font-semibold uppercase tracking-wide text-navy-400 mb-1">{GROUP_TITLE[g]}</p>}
            <div className="space-y-1.5">
              {list.map((l, i) => (
                <div key={i} className="flex items-start justify-between gap-4 text-sm">
                  <div className="min-w-0">
                    <p className="text-navy-700">{l.label}</p>
                    {l.detail && <p className="text-xs text-navy-400 leading-snug">{l.detail}</p>}
                  </div>
                  <span className={`font-medium tabular-nums whitespace-nowrap ${l.tone === 'minus' ? 'text-emerald-700' : 'text-navy-800'}`}>
                    {l.amount < 0 ? '− ' : ''}{rs(Math.abs(l.amount))}
                  </span>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Overview({ b, by, price, extra, narrow }: {
  b: Booking; vehicleName: string; by: string; price: ReturnType<typeof priceBreakdown>;
  extra: { vehicle?: import('../../types').Vehicle; owner?: import('../../types').Owner; driver?: import('../../types').Driver };
  /** full page: one column, two only on very wide screens */
  narrow?: boolean;
}) {
  const { logBookingActivity, editBooking, clearCredit, vehicles: allVehicles } = useStore();
  const may = useMay();
  // an owner's fixed-amount car: no rental amounts (they're paid the fixed amount whatever it earns)
  const om = useOwnerMoney();
  const hideMoney = om.hides(b);
  // an owner: the company's customer as first name + initials, no contact details or documents
  const hidePeople = useCustomerPrivacy().hides(b);
  const { vehicle, owner, driver } = extra;
  const moneyIn = ledgerOf(b).filter((p) => p.kind === 'Payment' || p.kind === 'Advance' || p.kind === 'Refund');
  const credit = bookingCredit(b);
  // an open credit — shown so staff can check it really was agreed (older bookings had every unpaid balance saved as credit)
  // (not a deposit kept as credit at the pickup — that one is meant)
  const staleCredit = !b.creditSettled && (b.creditAmount ?? 0) > 0 && b.status !== 'Cancelled' && creditParts(b).deposit === 0 && !(b.status === 'Completed' && depositDue(b) > 0);
  const [creditWhy, setCreditWhy] = useState('');
  // an amount on the bill that no listed charge explains and no one typed in Edit booking
  const handTyped = /Extra charges:/.test(`${b.notes ?? ''}\n${(b.activity ?? []).map((a) => a.text).join('\n')}`);
  const unlistedLeftover = price.unlisted !== 0 && (b.charges ?? []).length > 0 && !handTyped;
  const fixUnlisted = () => {
    const to = (b.extraCharges ?? 0) - price.unlisted;
    editBooking(b.id, { extraCharges: to }, {
      by, changes: [`Bill ${rs(price.bill)} → ${rs(price.bill - price.unlisted)}: ${price.unlisted > 0 ? 'removed' : 'restored'} ${rs(Math.abs(price.unlisted))} that matched no listed charge`],
      reason: 'Bill matched to its listed charges',
    });
  };
  const t = bookingTiming(b);
  const type = (b.rentalType ?? 'Daily') as RentalType;
  const ci = b.customerInfo ?? {};
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<CustomerInfo & { nic: string; email: string }>({ ...ci, nic: b.customerNIC ?? '', email: b.customerEmail ?? '' });
  const [internal, setInternal] = useState(b.internalNotes ?? '');
  const licenceExpired = ci.licenceExpiry && ci.licenceExpiry < b.endDate;

  const saveCustomer = () => {
    const { nic, email, ...info } = form;
    const clean = Object.fromEntries(Object.entries(info).filter(([, v]) => v !== '' && v !== undefined)) as CustomerInfo;
    logBookingActivity(b.id, { by, type: 'Edited', text: 'Customer details updated' }, { customerInfo: clean, customerNIC: nic.trim() || undefined, customerEmail: email.trim() || undefined });
    setEditing(false);
    toast.success('Customer details saved', '');
  };
  const f = (k: keyof typeof form) => ({ value: (form[k] as string) ?? '', onChange: (e: React.ChangeEvent<HTMLInputElement>) => setForm((x) => ({ ...x, [k]: e.target.value })) });

  // ask the customer for whatever is still missing
  const toAsk = b.status === 'Cancelled' || b.status === 'Completed' ? [] : customerDetailsToAsk(b);
  const [smsSending, setSmsSending] = useState(false);
  const askByWhatsApp = () => {
    openWhatsApp(b.customerPhone, customerDetailsMessage(b, toAsk, 'whatsapp'));
    logBookingActivity(b.id, { by, type: 'Message', text: `WhatsApp: asked the customer for ${toAsk.join(', ')}` });
  };
  const askBySms = async () => {
    setSmsSending(true);
    const ok = await sendSms(b.customerPhone, customerDetailsMessage(b, toAsk, 'sms'), { category: 'customerDetailsRequest', role: 'customer', relatedId: b.id, transactional: true });
    setSmsSending(false);
    if (!ok) return toast.error('SMS not sent', 'Check the phone number, or whether SMS sending is paused in Settings.');
    logBookingActivity(b.id, { by, type: 'Message', text: `SMS: asked the customer for ${toAsk.join(', ')}` });
    toast.success('SMS sent', `Asked ${b.customerName} for their details`);
  };

  return (
    <div className={`grid gap-3 ${narrow ? 'grid-cols-1 md:grid-cols-2 lg:grid-cols-1 min-[1700px]:grid-cols-2' : 'md:grid-cols-2'}`}>
      <Card title="Rental" icon={ClipboardList}>
        <div className="flex items-center gap-3 mb-2">
          <div className="w-16 h-11 rounded-lg overflow-hidden bg-navy-50 flex-shrink-0">
            <VehicleImage brand={vehicle?.brand ?? ''} model={vehicle?.model ?? ''} color={vehicle?.color} imageUrl={vehicle?.imageUrl} bodyColor={vehicleBodyColor(vehicle?.color)} className="w-full h-full" />
          </div>
          <div className="min-w-0">
            <p className="font-bold text-navy-900 truncate">{vehicle ? `${vehicle.brand} ${vehicle.model}` : 'Vehicle removed'}</p>
            <span className="font-mono text-[11px] text-navy-500 bg-navy-50 rounded px-1.5 py-0.5">{vehicle?.vehicleNumber ?? '—'}</span>
          </div>
        </div>
        <KV k="Owner" v={owner ? `${owner.name} · ${owner.phone}` : undefined} />
        <KV k="Driver" v={driver ? `${driver.name} · ${driver.phone}` : 'Self drive'} />
        <KV k="Pickup" v={<>{fmtDate(b.startDate)} {fmtTime(b.startTime)}<br /><span className="text-navy-400 font-normal">{b.pickupLocation || 'Location not set'}</span></>} />
        <KV k="Return" v={<>{fmtDate(b.endDate)} {fmtTime(b.endTime)}<br /><span className="text-navy-400 font-normal">{b.dropLocation || b.pickupLocation || 'Location not set'}</span></>} />
        <KV k="Length" v={`${durationLabel(b)}${type !== 'Daily' && b.unitRate && !hideMoney ? ` × ${rs(b.unitRate)} ${UNIT[type].rate}` : ''}`} />
        {(b.checklists?.pickup || b.checklists?.return) && (() => {
          // after a mid-trip exchange the booking's pickup is the replacement's — the trip began with the first car
          const out = b.exchanges?.[0]?.pickup ?? b.checklists?.pickup;
          return <KV k="Actual" v={`${out ? `out ${fmtDateTime(out.at)}` : ''}${b.checklists?.return ? ` · back ${fmtDateTime(b.checklists.return.at)}` : ''}`} />;
        })()}
        {pendingStartCar(b) && <div className="my-2 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900"><StartCarPlan booking={b} /></div>}
        {!!b.exchanges?.filter((e) => !e.planned).length && (
          <KV k="Exchanged" v={<span className="text-amber-700">{b.exchanges.filter((e) => !e.planned).map((e) => {
            const v = allVehicles.find((x) => x.id === e.fromVehicleId);
            return `from ${v ? `${v.brand} ${v.model} (${v.vehicleNumber})` : 'previous car'} on ${fmtDateTime(e.at)}`;
          }).join('; ')}</span>} />
        )}
        <p className={`text-xs font-semibold mt-2 ${t.tone === 'warn' ? 'text-red-600' : t.tone === 'live' ? 'text-emerald-700' : t.tone === 'soon' ? 'text-sky-700' : 'text-navy-400'}`}>{t.text}</p>
      </Card>

      {hideMoney ? (
        <Card title="Price" icon={Wallet}>
          <p className="text-sm text-violet-800"><b>{om.label(b)}.</b> {om.why(b)}.</p>
        </Card>
      ) : (
      <Card title="Price" icon={Wallet}>
        <PriceLines lines={price.lines} />
        {unlistedLeftover && (
          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900 space-y-2">
            <p className="flex gap-1.5"><AlertTriangle size={14} className="flex-shrink-0 mt-px" />
              <span><b>{rs(Math.abs(price.unlisted))}</b> on this bill doesn't match any listed charge. No one added it by hand, so it is most likely left over
                from saving the return (a sync problem, now fixed). Taking it off makes the bill {rs(price.bill - price.unlisted)}.</span></p>
            {may.money && <button type="button" onClick={fixUnlisted} className={`${smallBtn} bg-amber-600 text-white hover:bg-amber-700`}>Match the bill to its charges</button>}
          </div>
        )}
        {staleCredit && (
          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900 space-y-2">
            <p className="flex gap-1.5"><AlertTriangle size={14} className="flex-shrink-0 mt-px" />
              <span>When the booking was made, the unpaid <b>{rs(b.creditAmount ?? 0)}</b> was recorded as <b>credit</b>.
                {credit < (b.creditAmount ?? 0) && <> Only {rs(price.due)} is owed now, so the credit counts as {rs(credit)}.</>}
                {' '}If it was just the balance to pay at return, not an agreement to pay after the rental, remove the credit — the balance due stays exactly as it is.</span></p>
            {may.money && (
              <div className="flex flex-wrap items-center gap-2">
                <input className="input !py-1 !text-xs flex-1 min-w-[12rem]" value={creditWhy} onChange={(e) => setCreditWhy(e.target.value)} placeholder="Why (e.g. it was the balance paid at return)" />
                <button type="button" disabled={!creditWhy.trim()} onClick={() => { clearCredit(b.id, by, creditWhy.trim()); setCreditWhy(''); }}
                  className={`${smallBtn} bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-40`}>Not a credit — remove it</button>
              </div>
            )}
          </div>
        )}
        <div className="mt-3 rounded-xl bg-navy-50/70 px-3 py-2.5 space-y-1.5 text-sm">
          <p className="flex justify-between gap-3 font-bold text-navy-900"><span>Bill</span><span className="tabular-nums">{rs(price.bill)}</span></p>
          <p className="flex justify-between gap-3"><span className="text-navy-500">Paid (incl. advance)</span><span className="font-medium tabular-nums text-emerald-700">− {rs(price.paid)}</span></p>
          {/* every payment behind the total, so the figure can be checked */}
          {moneyIn.length > 0 && (
            <ul className="pl-3 border-l-2 border-navy-100 space-y-0.5">
              {moneyIn.map((p) => (
                <li key={p.id} className="flex justify-between gap-3 text-xs text-navy-500">
                  <span className="min-w-0">{p.id.startsWith('legacy') ? 'Before the payment log' : fmtDate(p.at)} · {p.kind}{p.method && p.method !== '—' ? ` · ${p.method}` : ''}{p.note && !p.id.startsWith('legacy') ? ` · ${p.note}` : ''}</span>
                  <span className="tabular-nums whitespace-nowrap">{p.kind === 'Refund' ? '+ ' : ''}{rs(p.amount)}</span>
                </li>
              ))}
            </ul>
          )}
          <p className={`flex justify-between gap-3 font-bold border-t border-navy-100 pt-1.5 ${price.due > 0 ? 'text-red-600' : 'text-emerald-700'}`}><span>Balance due</span><span className="tabular-nums">{price.due > 0 ? rs(price.due) : 'Paid in full'}</span></p>
          {/* credit is part of the balance due (the customer may pay it after the rental), never on top of it */}
          {creditParts(b).rent > 0 && (
            <p className="flex justify-between gap-3 text-xs"><span className="text-amber-700">of which on credit — pays after the rental ({RISK[b.creditResponsibility ?? 'self']})</span>
              <span className="font-medium tabular-nums whitespace-nowrap text-amber-700">{rs(creditParts(b).rent)}</span></p>
          )}
          {b.creditSettled && (b.creditAmount ?? 0) > 0 && <p className="text-xs text-emerald-700">Credit of {rs(b.creditAmount ?? 0)} settled</p>}
          {b.depositType && (
            <p className="flex justify-between gap-3"><span className="text-navy-500">Deposit ({b.depositType})</span>
              <span className="font-medium text-navy-800 text-right">{b.depositType === 'cash' ? [depositHeld(b) > 0 || !depositDue(b) || b.status === 'Completed' ? `${rs(depositHeld(b))} held` : '', creditParts(b).deposit > 0 ? `${rs(creditParts(b).deposit)} on credit` : '', b.status !== 'Completed' && depositDue(b) - creditParts(b).deposit > 0 ? `${rs(depositDue(b) - creditParts(b).deposit)} ${b.status === 'Confirmed' ? 'due at handover' : 'still owed'}` : ''].filter(Boolean).join(' · ') : b.depositAssetDescription}</span></p>
          )}
        </div>
      </Card>
      )}

      {hidePeople ? (
        <Card title="Customer" icon={FileText}>
          <p className="text-sm font-semibold text-navy-800">{maskName(b.customerName)}</p>
          <p className="text-xs text-navy-400 mt-1">The customer's contact details and documents are kept by Ceylon Rent A Cars. {HIDDEN_CONTACT}.</p>
        </Card>
      ) : (
      <Card title="Customer" icon={FileText} action={!editing && <button type="button" onClick={() => setEditing(true)} className={`${smallBtn} bg-navy-50 text-navy-700 hover:bg-navy-100`}><Pencil size={11} /> Edit</button>}>
        {editing ? (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <input className="input !py-1.5 text-sm" placeholder="NIC" {...f('nic')} />
              <input className="input !py-1.5 text-sm" placeholder="Email" {...f('email')} />
              <input className="input !py-1.5 text-sm" placeholder="Passport no." {...f('passportNumber')} />
              <input className="input !py-1.5 text-sm" placeholder="Nationality" {...f('nationality')} />
              <input className="input !py-1.5 text-sm" placeholder="Licence number" {...f('licenceNumber')} />
              <label className="text-[11px] text-navy-400">Licence expiry<input type="date" className="input !py-1.5 text-sm mt-0.5" {...f('licenceExpiry')} /></label>
              <select className="input !py-1.5 text-sm" value={form.licenceType ?? ''} onChange={(e) => setForm((x) => ({ ...x, licenceType: (e.target.value || undefined) as CustomerInfo['licenceType'] }))}>
                <option value="">Licence type…</option><option>Sri Lankan</option><option>Foreign</option>
              </select>
              {form.licenceType === 'Foreign' && (
                <label className="flex items-center gap-2 text-sm text-navy-700"><input type="checkbox" checked={!!form.idp} onChange={(e) => setForm((x) => ({ ...x, idp: e.target.checked }))} /> Has IDP</label>
              )}
            </div>
            <input className="input !py-1.5 text-sm" placeholder="Address" {...f('address')} />
            <div className="grid grid-cols-2 gap-2">
              <input className="input !py-1.5 text-sm" placeholder="Emergency contact name" {...f('emergencyName')} />
              <input className="input !py-1.5 text-sm" placeholder="Emergency phone" {...f('emergencyPhone')} />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditing(false)} className={`${smallBtn} bg-navy-50 text-navy-600`}>Cancel</button>
              <button type="button" onClick={saveCustomer} className={`${smallBtn} bg-navy-800 text-white`}>Save</button>
            </div>
          </div>
        ) : (
          <>
            <KV k="NIC" v={b.customerNIC} />
            <KV k="Passport" v={ci.passportNumber} />
            <KV k="Email" v={b.customerEmail} />
            <KV k="Nationality" v={ci.nationality} />
            <KV k="Licence" v={[ci.licenceNumber, ci.licenceType].filter(Boolean).join(' · ') || undefined} />
            <KV k="Licence expiry" v={ci.licenceExpiry ? `${fmtDate(ci.licenceExpiry)}${licenceExpired ? ' — expires before the return!' : ''}` : undefined} warn={!!licenceExpired} />
            {ci.licenceType === 'Foreign' && <KV k="IDP" v={ci.idp ? 'Yes' : 'Not provided'} warn={!ci.idp} />}
            <KV k="Address" v={ci.address} />
            <KV k="Emergency" v={[ci.emergencyName, ci.emergencyPhone].filter(Boolean).join(' · ') || undefined} />
            {!ci.licenceNumber && !b.driverId && <p className="text-[11px] text-amber-700 mt-1">Self drive — add the driving licence before handing over the vehicle.</p>}
            {toAsk.length > 0 && (
              <div className="mt-3 rounded-xl bg-navy-50 p-2.5">
                <p className="text-[11px] font-semibold text-navy-600">Ask {b.customerName.split(' ')[0]} to send</p>
                <p className="text-[11px] text-navy-500 mt-0.5">{toAsk.join(' · ')}</p>
                <div className="flex flex-wrap gap-2 mt-2">
                  <button type="button" onClick={askByWhatsApp} className={`${smallBtn} bg-emerald-600 text-white hover:bg-emerald-700`}><MessageCircle size={11} /> WhatsApp</button>
                  <button type="button" onClick={askBySms} disabled={smsSending} className={`${smallBtn} bg-white text-navy-700 border border-navy-200 hover:bg-navy-100 disabled:opacity-60`}>
                    {smsSending ? <Loader2 size={11} className="animate-spin" /> : <MessageSquare size={11} />} SMS
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </Card>
      )}

      <Card title="Notes" icon={FileText}>
        <p className="text-[11px] font-semibold text-navy-400 mb-1">Booking notes</p>
        <p className="text-sm text-navy-700 whitespace-pre-wrap">{plainNotes(b.notes) || <span className="text-navy-300">No notes</span>}</p>
        <p className="text-[11px] font-semibold text-navy-400 mt-3 mb-1">Internal notes (staff only)</p>
        <textarea className="input min-h-[70px] text-sm" value={internal} onChange={(e) => setInternal(e.target.value)} placeholder="Only staff can see this" />
        {internal !== (b.internalNotes ?? '') && (
          <div className="flex justify-end mt-1.5">
            <button type="button" className={`${smallBtn} bg-navy-800 text-white`} onClick={() => {
              logBookingActivity(b.id, { by, type: 'Note', text: 'Internal notes updated' }, { internalNotes: internal.trim() || undefined });
              toast.success('Internal notes saved', '');
            }}>Save notes</button>
          </div>
        )}
      </Card>
    </div>
  );
}

/* =====================================================================
   Payments
   ===================================================================== */

/** Change the amount of a payment that was recorded wrongly — the reason and the old amount are kept on the entry and in History */
function CorrectPayment({ b, row, by, onDone }: { b: Booking; row: PaymentEntry; by: string; onDone: () => void }) {
  const [amount, setAmount] = useState(String(row.amount));
  const [kind, setKind] = useState<PaymentKind>(row.kind);
  const [why, setWhy] = useState('');
  const canRetype = (['Advance', 'Payment', 'Deposit received'] as PaymentKind[]).includes(row.kind);
  const save = () => {
    const e = useStore.getState().correctPayment(b.id, row.id, Math.round(Number(amount) || 0), why, by, kind);
    if (e) toast.error('Not saved', e); else onDone();
  };
  return (
    <div className="rounded-xl border border-navy-200 bg-navy-50/60 p-3 flex flex-wrap items-end gap-2 text-sm">
      <p className="basis-full text-xs text-navy-600">Correct this <b>{row.kind.toLowerCase()}</b> of {rs(row.amount)} — e.g. the customer really paid less after a discount, or it was really the deposit, not an advance.</p>
      {canRetype && (
        <label className="text-[11px] text-navy-500">Type
          <select className="input !py-1 mt-0.5 !w-40 text-sm" value={kind} onChange={(e) => setKind(e.target.value as PaymentKind)}>
            {(['Advance', 'Payment', 'Deposit received'] as PaymentKind[]).map((k) => <option key={k}>{k}</option>)}
          </select>
        </label>
      )}
      <label className="text-[11px] text-navy-500">Right amount (Rs)<input className="input !py-1 mt-0.5 !w-32" type="number" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      <label className="text-[11px] text-navy-500 flex-1 min-w-[12rem]">Why *<input className="input !py-1 mt-0.5" value={why} placeholder="e.g. Rs 40 discount — customer paid Rs 46,000" onChange={(e) => setWhy(e.target.value)} /></label>
      <button type="button" className="btn-secondary !py-1 text-xs" onClick={onDone}>Cancel</button>
      <button type="button" className="btn-primary !py-1 text-xs disabled:opacity-40" disabled={!why.trim() || (Number(amount) === row.amount && kind === row.kind)} onClick={save}>Save correction</button>
    </div>
  );
}

/** Money the team took (e.g. at the handover): counted as paid, but Finance confirms it reached the company — not the person who took it */
function VerifyBadge({ b, p, by, canPay }: { b: Booking; p: PaymentEntry; by: string; canPay: boolean }) {
  const admin = useAuthStore((s) => s.isAdmin());
  if (p.verifiedAt) return <span className="ml-2 inline-flex items-center gap-0.5 text-[11px] font-semibold text-emerald-700" title={`Verified by ${p.verifiedBy} on ${fmtDate(p.verifiedAt)}`}><ShieldCheck size={11} /> Verified · {p.verifiedBy}</span>;
  const may = canPay && (admin || p.by !== by);
  return (
    <span className="ml-2 inline-flex items-center gap-1.5">
      <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800" title={`Taken by ${p.by} — not yet confirmed by Finance`}>Not verified</span>
      {may ? <button type="button" className="text-[11px] font-semibold text-emerald-700 underline hover:text-emerald-900"
        onClick={async () => { if (await askConfirm(`Has the Rs ${p.amount.toLocaleString()} ${p.kind.toLowerCase()} (${p.method}) taken by ${p.by} reached the company?`)) { const e = useStore.getState().verifyPayment(b.id, p.id, by); if (e) toast.error('Not verified', e); } }}>Verify received</button>
        : canPay && p.by === by ? <span className="text-[10px] text-navy-400">another person verifies it</span> : null}
    </span>
  );
}

/** Part of an advance / payment was really the security deposit (e.g. Rs 180,000 = Rs 150,000 rent + Rs 30,000 deposit) */
function DepositSplit({ b, row, by, onDone }: { b: Booking; row: PaymentEntry; by: string; onDone: () => void }) {
  const [amount, setAmount] = useState('');
  const d = Math.round(Number(amount) || 0);
  const ok = d > 0 && d <= row.amount;
  const save = () => {
    const e = useStore.getState().splitDeposit(b.id, row.id, d, by);
    if (e) toast.error('Not saved', e); else onDone();
  };
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 flex flex-wrap items-end gap-2 text-sm">
      <p className="basis-full text-xs text-navy-600">How much of this <b>{row.kind.toLowerCase()}</b> of {rs(row.amount)} ({row.method}) was the <b>security deposit</b>? It becomes a separate "Deposit received" line with the same date and method, and the {row.kind.toLowerCase()} keeps the rest.</p>
      <label className="text-[11px] text-navy-500">Deposit (Rs)<input autoFocus className="input !py-1 mt-0.5 !w-36" type="number" min="1" max={row.amount} value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      {ok && <p className="text-xs text-navy-600 pb-1.5">{row.kind} {rs(row.amount - d)} + deposit {rs(d)}</p>}
      {amount && !ok && <p className="text-xs text-red-600 pb-1.5">At most {rs(row.amount)}</p>}
      <span className="flex-1" />
      <button type="button" className="btn-secondary !py-1 text-xs" onClick={onDone}>Cancel</button>
      <button type="button" className="btn-primary !py-1 text-xs disabled:opacity-40" disabled={!ok} onClick={save}>Mark as deposit</button>
    </div>
  );
}

/** Split a "recorded before the payment log" line into what really happened (e.g. Rs 10,000 advance + Rs 160,000 at the pickup) */
function LegacySplit({ b, row, by, onDone }: { b: Booking; row: PaymentEntry; by: string; onDone: () => void }) {
  const deposit = row.kind === 'Deposit received';
  const day0 = b.startDate;
  const [lines, setLines] = useState<{ kind: PaymentKind; date: string; amount: string; method: string; receiptNo: string }[]>(
    deposit ? [{ kind: 'Deposit received', date: day0, amount: String(row.amount), method: 'Cash', receiptNo: '' }]
      : (() => { // start from what was typed on the booking: its Advance, and the rest as a payment
          const adv = Math.min(legacyAdvance(b), row.amount);
          return [{ kind: 'Advance' as PaymentKind, date: (b.createdAt ?? day0).slice(0, 10), amount: adv ? String(adv) : '', method: 'Cash', receiptNo: '' },
            ...(row.amount - adv > 0 ? [{ kind: 'Payment' as PaymentKind, date: day0, amount: String(row.amount - adv), method: 'Cash', receiptNo: '' }] : [])];
        })());
  const total = lines.reduce((s, l) => s + (Math.round(Number(l.amount) || 0)), 0);
  const left = row.amount - total;
  const set = (i: number, k: string, v: string) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const save = () => {
    const entries = lines.filter((l) => Number(l.amount) > 0).map((l) => ({ id: newId(), at: new Date(`${l.date}T12:00:00`).toISOString(), kind: l.kind, amount: Math.round(Number(l.amount)), method: l.method, by,
      ...(l.receiptNo.trim() ? { receiptNo: l.receiptNo.trim() } : {}), note: 'Itemised later' }));
    const e = useStore.getState().itemiseLegacy(b.id, entries, by, { kind: row.kind, amount: row.amount });
    if (e) toast.error('Not saved', e); else onDone();
  };
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 space-y-2 text-sm">
      <p className="text-xs text-amber-900">What made up this <b>{rs(row.amount)}</b>? Enter each payment with its real date and type — they must add up to the same amount. Change the type if it was really an advance, a payment or the deposit.</p>
      {lines.map((l, i) => (
        <div key={i} className="grid grid-cols-2 sm:grid-cols-[9rem_9rem_8rem_8rem_1fr_auto] gap-2 items-center">
          <select className="input !py-1 text-sm" value={l.kind} onChange={(e) => set(i, 'kind', e.target.value)}>
            {['Advance', 'Payment', 'Deposit received'].map((k) => <option key={k}>{k}</option>)}
          </select>
          <input className="input !py-1 text-sm" type="date" value={l.date} onChange={(e) => set(i, 'date', e.target.value)} />
          <input className="input !py-1 text-sm" type="number" min="0" placeholder="Rs" value={l.amount} onChange={(e) => set(i, 'amount', e.target.value)} />
          <select className="input !py-1 text-sm" value={l.method} onChange={(e) => set(i, 'method', e.target.value)}>{METHODS.map((m) => <option key={m}>{m}</option>)}</select>
          <input className="input !py-1 text-sm" placeholder="Receipt / ref." value={l.receiptNo} onChange={(e) => set(i, 'receiptNo', e.target.value)} />
          <button type="button" className="text-xs text-navy-400 hover:text-red-600" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} disabled={lines.length === 1}>Remove</button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="text-xs font-semibold text-navy-700 underline" onClick={() => setLines((ls) => [...ls, { kind: deposit ? 'Deposit received' : 'Payment', date: day0, amount: '', method: 'Cash', receiptNo: '' }])}>+ Add a line</button>
        <span className={`text-xs font-semibold ${left === 0 ? 'text-emerald-700' : 'text-red-600'}`}>{left === 0 ? 'Adds up ✓' : left > 0 ? `${rs(left)} still to place` : `${rs(-left)} too much`}</span>
        <span className="flex-1" />
        <button type="button" className="btn-secondary !py-1 text-xs" onClick={onDone}>Cancel</button>
        <button type="button" className="btn-primary !py-1 text-xs disabled:opacity-40" disabled={left !== 0} onClick={save}>Save the entries</button>
      </div>
    </div>
  );
}

/** a payment's filled receipt (advance / handover / final): open it to print or save, or text its link to the customer */
function ReceiptButtons({ b, entryId, canSend }: { b: Booking; entryId: string; canSend: boolean }) {
  const vehicles = useStore((s) => s.vehicles);
  const logBookingActivity = useStore((s) => s.logBookingActivity);
  const [sending, setSending] = useState(false);
  const v = vehicles.find((x) => x.id === b.vehicleId);
  const r = paymentReceiptFor(b, v, entryId);
  const entry = (b.payments ?? []).find((x) => x.id === entryId);
  if (!r) return null;
  const send = async () => {
    if (!(await askConfirm(`Text receipt ${r.receiptNo} to ${b.customerName} (${b.customerPhone})?`, { title: 'Send the receipt', confirmLabel: 'Send' }))) return;
    setSending(true);
    try {
      const link = await paymentReceiptLink(b, v, entryId);
      if (!link) { toast.error('Receipt not sent', 'It could not be made or stored — try again, or print it and send the PDF.'); return; }
      const ok = await sendSms(b.customerPhone, smsTemplates.paymentReceipt(b.customerName, r.receiptNo, link, { kind: entry?.kind, method: entry?.method, amount: entry?.amount }),
        { category: 'paymentReceipt', role: 'customer', relatedId: b.id, transactional: true });
      if (ok) {
        logBookingActivity(b.id, { by: 'System', type: 'Message', text: `Receipt ${r.receiptNo} sent to the customer` });
        toast.success('Receipt sent', `${r.receiptNo} — see the SMS log.`);
      }
    } finally { setSending(false); }
  };
  return (
    <span className="ml-2 inline-flex items-center gap-2 whitespace-nowrap">
      <button type="button" title={`${r.receiptNo} — open to print or save as PDF`}
              onClick={() => { void printPaymentReceipt(b, v, entryId).then((ok) => { if (ok === false) toast.error('Receipt not opened', 'Allow pop-ups for this site and try again.'); }); }}
              className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-navy-600 hover:text-navy-900 underline"><Receipt size={11} /> Receipt</button>
      {canSend && supabaseEnabled && (
        <button type="button" disabled={sending} onClick={() => void send()} title="Text the receipt link to the customer"
                className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-emerald-700 hover:text-emerald-900 underline disabled:opacity-50">
          <SendIcon size={11} /> {sending ? 'Sending…' : 'Send'}</button>
      )}
    </span>
  );
}

function Payments({ b, by, canPay, parts, price, commissionPayout, includedKm, extraKmRate }: {
  b: Booking; by: string; canPay: boolean; parts: { record: boolean; refund: boolean; deposit: boolean; charges: boolean }; price: ReturnType<typeof priceBreakdown>; commissionPayout?: number; includedKm: number; extraKmRate: number;
}) {
  const { recordPayment, settleDeposit, addCharge, waiveCharge, vehicles, payFromDeposit, recordCheque, clearCheque, bounceCheque, handlePaymentReport, editBooking, correctPayment, drivers } = useStore();
  const [cheque, setCheque] = useState({ bank: '', date: '' });
  const [texting, setTexting] = useState(false);
  const ledger = ledgerOf(b);
  const held = depositHeld(b);
  const depDue = b.status === 'Completed' ? 0 : depositDue(b);   // agreed, not received yet — nothing to collect once the car is back
  /** How much deposit is still to collect at the handover (the agreed deposit = what was received + this) */
  const setDepositToCollect = async () => {
    const v = await askText('How much security deposit is still to collect at the handover? (Rs — 0 for none)', { defaultValue: String(depDue || ''), placeholder: 'e.g. 50000', confirmLabel: 'Save' });
    if (v === null) return;
    const amt = Math.round(Number(v.replace(/[^\d.]/g, '')) || 0);
    if (amt === depDue) return;
    editBooking(b.id, { depositType: b.depositType ?? 'cash', agreement: { ...(b.agreement ?? {}), depositRequired: (b.depositAmount ?? 0) + amt } },
      { by, type: 'Deposit', changes: [`Security deposit to collect at the handover: ${rs(depDue)} → ${rs(amt)}`] });
  };
  /** The deposit was recorded as taken, but the customer hasn't paid it yet: it becomes "due at the handover" */
  const depositNotReceived = async () => {
    const amt = b.depositAmount ?? 0;
    if (!(await askConfirm(`Mark the ${rs(amt)} security deposit as NOT received yet? It is taken off the payments and shows as due at the handover (on the invoice too) until it is recorded with "Deposit received".`, { confirmLabel: 'Not received yet' }))) return;
    const required = amt + depDue;
    for (const p of (b.payments ?? []).filter((x) => x.kind === 'Deposit received' && x.amount > 0)) {
      const err = correctPayment(b.id, p.id, 0, 'not received yet — to collect at the handover', by);
      if (err) { toast.error('Not changed', err); return; }
    }
    const fresh = useStore.getState().bookings.find((x) => x.id === b.id) ?? b;
    editBooking(b.id, { depositAmount: 0, depositType: 'cash', agreement: { ...(fresh.agreement ?? {}), depositRequired: required } },
      { by, type: 'Deposit', changes: [`Security deposit ${rs(amt)} not received yet — ${rs(required)} to collect at the handover`] });
  };
  const overpaid = bookingOverpaid(b);   // paid over the bill and not given back yet
  // the payment types this login may record (Permissions → Team → Payments & deposits)
  const kinds = PAYMENT_KINDS.filter((k) => (k === 'Payment' || k === 'Advance') ? parts.record : k === 'Refund' ? parts.refund : parts.deposit);
  const [pay, setPay] = useState({ kind: (kinds[0] ?? 'Payment') as PaymentKind, amount: price.due || 0, method: 'Cash', receiptNo: '', note: '', accountId: '' });
  const finAccounts = useCompanyFinance((s) => s.accounts);
  const methodAccounts = useCompanyFinance((s) => s.settings.methodAccounts);
  const finLoaded = useCompanyFinance((s) => s.loaded);
  useEffect(() => { if (!finLoaded && canPay) useCompanyFinance.getState().refresh(); }, [finLoaded, canPay]);
  // which company account each line's money is in now (the one chosen, else the method's usual account — as Company accounts counts it)
  const showAcc = canPay && finAccounts.length > 0;
  const accountCell = (p: PaymentEntry) => {
    if (p.method === 'Security deposit') return <span className="text-navy-400">from the deposit</span>;
    if (p.method === SHOP_PAID_METHOD) return <span className="text-navy-400">—</span>;
    const id = p.accountId || methodAccounts[p.method];
    const a = id ? finAccounts.find((x) => x.id === id) : undefined;
    return a ? <span className="text-navy-700 font-medium" title={p.accountId ? 'Chosen when recorded' : `The usual account for ${p.method}`}>{a.name}</span>
      : <span className="text-amber-700" title="Not in any company account — set the usual account for this method in Company accounts">not assigned</span>;
  };
  const [dep, setDep] = useState({ returned: held, deduction: 0, method: 'Cash', notes: '' });
  const [charge, setCharge] = useState({ kind: 'Traffic fine' as ChargeKind, amount: 0, date: today(), note: '', driverId: '', trip: 'delivery' as 'delivery' | 'collection',
    collect: 'handover' as NonNullable<ExtraCharge['collect']>, method: 'Cash' });
  const laterCharges = finalBillCharges(b);
  const atPickup = Math.max(0, price.due - laterCharges) + depDue;   // everything to collect at the handover
  // whole-trip km (breakdown replacements included); km entered later can top up what was already billed
  useBreakdownStore((s) => s.swaps);
  const trip = b.checklists?.return ? tripKmFor(b) : undefined;
  const extraKm = trip?.total != null ? Math.max(0, trip.total - includedKm) : 0;
  const billedKm = chargedExtraKm(b);
  const kmToBill = Math.max(0, extraKm - billedKm);

  const sign = (k: PaymentKind) => (k === 'Refund' || k === 'Deposit returned' ? -1 : 1);
  // a "recorded before the payment log" line being split into the real dated entries
  const [splitting, setSplitting] = useState<string | null>(null);
  // the bill in parts: rent, extra charges (extra km, fines…), then what came off (deductions, discount)
  const rentLines = price.lines.filter((l) => l.group === 'rent');
  const extraLines = price.lines.filter((l) => l.group === 'charge');
  const offLines = price.lines.filter((l) => l.group === 'deduction' || l.amount < 0);
  const rentTotal = rentLines.reduce((s, l) => s + l.amount, 0);
  const extrasTotal = extraLines.reduce((s, l) => s + l.amount, 0);
  const grossCharges = rentTotal + extrasTotal;
  const offTotal = -offLines.reduce((s, l) => s + l.amount, 0);
  // money in from the customer (deposits are kept apart from the bill)
  // deposit money that paid the bill (recorded as payments 'by Security deposit')
  const depUsed = ledger.filter((p) => p.kind === 'Payment' && p.method === 'Security deposit').reduce((t, p) => t + p.amount, 0);
  const moneyLines = ledger.filter((p) => p.kind === 'Payment' || p.kind === 'Advance' || p.kind === 'Refund');
  const isCheque = pay.method === 'Cheque' && (pay.kind === 'Payment' || pay.kind === 'Advance');
  // cheques (and payments reported by the team) waiting to be checked — not in the payment log, not counted as paid
  const pending = (b.paymentReports ?? []).filter((r) => r.status === 'reported');
  const handled = (b.paymentReports ?? []).filter((r) => r.method === 'Cheque' && r.status === 'rejected');
  const clear = (r: PaymentReport) => {
    const err = r.method === 'Cheque' ? clearCheque(b.id, r.id, by, methodAccounts.Cheque || undefined)
      : handlePaymentReport(b.id, r.id, { record: { amount: r.amount, method: r.method, receiptNo: r.reference } }, by);
    if (err) toast.error('Not recorded', err);
  };
  const bounce = async (r: PaymentReport) => {
    const cheque = r.method === 'Cheque';
    const why = await askText(cheque ? 'Why did the cheque not clear?' : 'Why is it not recorded?', { title: cheque ? 'Cheque not cleared' : 'Not received', placeholder: cheque ? 'e.g. Returned — insufficient funds' : 'e.g. Not in the bank', confirmLabel: 'Continue' });
    if (why === null) return;
    const tell = cheque && await askConfirm(`Text ${b.customerName} that the cheque did not clear and the payment is still due?`, { title: 'Tell the customer?', confirmLabel: 'Yes, text them', cancelLabel: 'No' });
    const err = cheque ? bounceCheque(b.id, r.id, why || 'Cheque not cleared by the bank', !!tell, by) : handlePaymentReport(b.id, r.id, { reject: why || 'Not received' }, by);
    if (err) toast.error('Not saved', err);
  };

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <button type="button" onClick={() => { if (!printInvoice(b, vehicles.find((v) => v.id === b.vehicleId))) toast.error('Invoice not opened', 'Allow pop-ups for this site and try again.'); }}
                className="btn-secondary !py-1.5 text-sm inline-flex items-center gap-1.5"><Printer size={14} /> Print invoice</button>
        {canPay && b.status === 'Completed' && !isBillPending(b) && !b.checklists?.return?.recovery && (
          <button type="button" disabled={texting} onClick={async () => {
            if (!(await askConfirm(`Text the final bill (${rs(price.bill)}${price.due > 0 ? `, balance ${rs(price.due)}` : ', paid in full'}) with the invoice link to ${b.customerName} (${b.customerPhone})?`, { title: 'Text the final bill', confirmLabel: 'Send' }))) return;
            setTexting(true);
            const ok = await textFinalBillNow(b.id).finally(() => setTexting(false));
            if (ok) toast.success('Final bill sent', `${b.customerName} — see the SMS log.`);
          }} className="btn-secondary !py-1.5 text-sm inline-flex items-center gap-1.5 disabled:opacity-50"><SendIcon size={14} /> {texting ? 'Sending…' : 'Text the final bill'}</button>
        )}
      </div>
      {/* the whole picture: everything charged, what came off, the final bill, what's paid, and the deposit (kept apart from the bill) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {([
          ['Rent + extra charges', rs(grossCharges), 'bg-navy-50 text-navy-800', `rent ${rs(rentTotal)}${extrasTotal ? ` + extras ${rs(extrasTotal)}` : ''}`],
          ['Deductions & discount', offTotal ? `− ${rs(offTotal)}` : 'None', 'bg-emerald-50/60 text-emerald-800', offTotal ? `${offLines.length} item${offLines.length === 1 ? '' : 's'}` : ''],
          ['Final bill', rs(price.bill), 'bg-navy-800 text-white', 'what the customer pays'],
          ['Paid', rs(price.paid), 'bg-emerald-50 text-emerald-800', `${moneyLines.length} payment${moneyLines.length === 1 ? '' : 's'}`],
          ['Balance due', price.due > 0 ? rs(price.due) : overpaid > 0 ? `${rs(overpaid)} to refund` : 'Paid in full', price.due > 0 ? 'bg-red-50 text-red-700' : overpaid > 0 ? 'bg-violet-50 text-violet-800' : 'bg-emerald-50 text-emerald-800', overpaid > 0 ? 'paid more than the bill — give it back, then record a Refund below' : ''],
          ['Deposit', b.depositType === 'cash' ? (held > 0 ? `${rs(held)} held` : (b.depositAmount ?? 0) > 0 ? 'Settled' : '—') : b.depositType ? 'Held item' : 'None', 'bg-amber-50 text-amber-800',
            b.depositType === 'cash' && (b.depositAmount ?? 0) > 0 ? `${rs(b.depositAmount ?? 0)} taken · not part of the bill` : b.depositType ? (b.depositAssetDescription ?? b.depositType) : ''],
        ] as const).map(([k, v, cls, sub]) => (
          <div key={k} className={`rounded-xl px-3 py-2 ${cls}`}>
            <p className="text-[11px] opacity-70">{k}</p><p className="font-bold">{v}</p>
            {sub && <p className="text-[10px] opacity-60 leading-tight mt-0.5 truncate">{sub}</p>}
          </div>
        ))}
      </div>

      {(pending.length > 0 || handled.length > 0) && (
        <Card title="Pending verification" icon={Clock}>
          <div className="space-y-2">
            {pending.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/60 px-3 py-2">
                <span className="rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-[11px] font-semibold">{r.method === 'Cheque' ? 'Cheque · pending clearance' : 'Reported · to check'}</span>
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-semibold text-navy-800">{rs(r.amount)} <span className="font-normal text-navy-500">{r.kind.toLowerCase()}</span></p>
                  <p className="text-[11px] text-navy-500">{[r.chequeNo && `Cheque no. ${r.chequeNo}`, r.bank, r.chequeDate && `dated ${fmtDate(r.chequeDate)}`, r.method !== 'Cheque' && r.method, r.method !== 'Cheque' && r.reference, `received ${fmtDate(r.at)} by ${r.by}`, r.note].filter(Boolean).join(' · ')}</p>
                </div>
                {parts.record && <>
                  <button type="button" onClick={() => clear(r)} className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700">{r.method === 'Cheque' ? 'Cleared' : 'Record it'}</button>
                  <button type="button" onClick={() => void bounce(r)} className="rounded-lg bg-white border border-red-200 px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50">{r.method === 'Cheque' ? 'Not cleared' : 'Not received'}</button>
                </>}
              </div>
            ))}
            {handled.map((r) => (
              <p key={r.id} className="text-[11px] text-navy-400">Cheque {r.chequeNo ? `no. ${r.chequeNo} ` : ''}for {rs(r.amount)} not cleared — {r.handledNote} ({r.handledBy}{r.handledAt ? `, ${fmtDate(r.handledAt)}` : ''})</p>
            ))}
            {pending.length > 0 && <p className="text-[11px] text-navy-400">Not counted as paid until cleared — the balance above does not include {pending.length === 1 ? 'it' : 'them'} ({rs(pending.reduce((t, r) => t + r.amount, 0))}).</p>}
          </div>
        </Card>
      )}

      <Card title="Payment log" icon={CreditCard}>
        {ledger.length === 0 ? <p className="text-sm text-navy-400">No payments yet.</p> : (
          <div className="overflow-x-auto -mx-1">
            <table className="w-full text-sm">
              <thead><tr className="text-[11px] text-navy-400 text-left"><th className="px-1 py-1 font-medium">Date</th><th className="px-1 font-medium">Type</th><th className="px-1 font-medium">Method</th><th className="px-1 font-medium">Receipt / note</th>{showAcc && <th className="px-1 font-medium">Account</th>}<th className="px-1 font-medium">By</th><th className="px-1 font-medium text-right">Amount</th></tr></thead>
              <tbody>
                {ledger.map((p) => (
                  <Fragment key={p.id}>
                  <tr className={`border-t border-navy-50 ${p.id.startsWith('legacy') ? 'bg-amber-50/50' : ''}`}>
                    <td className="px-1 py-1.5 whitespace-nowrap text-navy-600">{p.id.startsWith('legacy') ? <span className="text-amber-700">date not recorded</span> : fmtDate(p.at)}</td>
                    <td className="px-1 text-navy-800 font-medium whitespace-nowrap">{p.kind}</td>
                    <td className="px-1 text-navy-600">{p.method}</td>
                    <td className="px-1 text-navy-500 text-xs">{[p.receiptNo, p.note].filter(Boolean).join(' · ') || '—'}
                      {parts.record && p.id.startsWith('legacy') && splitting !== p.id && (
                        <button type="button" onClick={() => setSplitting(p.id)} className="ml-2 text-xs font-semibold text-amber-800 underline">Split into the real entries</button>)}
                      {parts.record && !p.id.startsWith('legacy') && p.method !== 'Security deposit' && p.method !== SHOP_PAID_METHOD && splitting !== p.id && (
                        <button type="button" onClick={() => setSplitting(p.id)} className="ml-2 text-[11px] text-navy-400 hover:text-navy-800 underline">Correct</button>)}
                      {parts.record && !p.id.startsWith('legacy') && (p.kind === 'Advance' || p.kind === 'Payment') && p.method !== 'Security deposit' && p.method !== SHOP_PAID_METHOD
                        && (!b.depositType || b.depositType === 'cash') && splitting !== `dep:${p.id}` && (
                        <button type="button" onClick={() => setSplitting(`dep:${p.id}`)} className="ml-2 text-[11px] text-amber-700 hover:text-amber-900 underline">Mark part as deposit</button>)}
                      {hasReceipt(p) && <ReceiptButtons b={b} entryId={p.id} canSend={canPay} />}
                      {p.toVerify && <VerifyBadge b={b} p={p} by={by} canPay={canPay} />}</td>
                    {showAcc && <td className="px-1 text-xs whitespace-nowrap">{accountCell(p)}</td>}
                    <td className="px-1 text-navy-500 text-xs">{p.by}</td>
                    <td className={`px-1 text-right font-semibold whitespace-nowrap ${sign(p.kind) < 0 ? 'text-red-600' : 'text-emerald-700'}`}>{sign(p.kind) < 0 ? '−' : '+'}{rs(p.amount)}</td>
                  </tr>
                  {splitting === p.id && <tr><td colSpan={showAcc ? 7 : 6} className="px-1 pb-2">{p.id.startsWith('legacy')
                    ? <LegacySplit b={b} row={p} by={by} onDone={() => setSplitting(null)} />
                    : <CorrectPayment b={b} row={p} by={by} onDone={() => setSplitting(null)} />}</td></tr>}
                  {splitting === `dep:${p.id}` && <tr><td colSpan={showAcc ? 7 : 6} className="px-1 pb-2"><DepositSplit b={b} row={p} by={by} onDone={() => setSplitting(null)} /></td></tr>}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!kinds.length && <p className="mt-3 pt-3 border-t border-navy-100 text-xs text-navy-400">Payments are recorded by Finance.</p>}
        {kinds.length > 0 && <div className={`mt-3 pt-3 border-t border-navy-100 grid grid-cols-2 gap-2 items-end ${finAccounts.length ? "sm:grid-cols-7" : "sm:grid-cols-6"}`}>
          <label className="text-[11px] text-navy-400 col-span-2 sm:col-span-1">Type
            <select className="input !py-1.5 text-sm mt-0.5" value={pay.kind} onChange={(e) => setPay((x) => ({ ...x, kind: e.target.value as PaymentKind, amount: e.target.value === 'Payment' ? price.due : e.target.value === 'Deposit returned' ? held : 0 }))}>
              {kinds.map((k) => <option key={k}>{k}</option>)}
            </select>
          </label>
          <label className="text-[11px] text-navy-400">Amount (Rs)<input className="input !py-1.5 text-sm mt-0.5" type="number" min="0" value={pay.amount || ''} onChange={(e) => setPay((x) => ({ ...x, amount: Math.max(0, Number(e.target.value) || 0) }))} /></label>
          <label className="text-[11px] text-navy-400">Method
            <select className="input !py-1.5 text-sm mt-0.5" value={pay.method} onChange={(e) => setPay((x) => ({ ...x, method: e.target.value }))}>{METHODS.map((m) => <option key={m}>{m}</option>)}</select>
          </label>
          <label className="text-[11px] text-navy-400">{isCheque ? 'Cheque no.' : 'Receipt no.'}<input className="input !py-1.5 text-sm mt-0.5" value={pay.receiptNo} onChange={(e) => setPay((x) => ({ ...x, receiptNo: e.target.value }))} /></label>
          {isCheque && <>
            <label className="text-[11px] text-navy-400">Bank<input className="input !py-1.5 text-sm mt-0.5" placeholder="e.g. Commercial Bank" value={cheque.bank} onChange={(e) => setCheque((x) => ({ ...x, bank: e.target.value }))} /></label>
            <label className="text-[11px] text-navy-400">Cheque date<input type="date" className="input !py-1.5 text-sm mt-0.5" value={cheque.date} onChange={(e) => setCheque((x) => ({ ...x, date: e.target.value }))} /></label>
          </>}
          {finAccounts.length > 0 && !isCheque && (
            <label className="text-[11px] text-navy-400">Into account
              <select className="input !py-1.5 text-sm mt-0.5" value={pay.accountId || methodAccounts[pay.method] || ''} onChange={(e) => setPay((x) => ({ ...x, accountId: e.target.value }))}>
                <option value="">Not set</option>{finAccounts.filter((a) => a.active).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
          )}
          <label className="text-[11px] text-navy-400">Note<input className="input !py-1.5 text-sm mt-0.5" value={pay.note} onChange={(e) => setPay((x) => ({ ...x, note: e.target.value }))} /></label>
          <button type="button" disabled={pay.amount <= 0} className="btn-primary !py-2 text-sm inline-flex items-center justify-center gap-1 disabled:opacity-40"
                  onClick={() => {
                    if (isCheque) {
                      recordCheque(b.id, { kind: pay.kind as 'Advance' | 'Payment', amount: pay.amount, chequeNo: pay.receiptNo, bank: cheque.bank, chequeDate: cheque.date, note: pay.note }, by);
                      setCheque({ bank: '', date: '' });
                    } else recordPayment(b.id, { kind: pay.kind, amount: pay.amount, method: pay.method, receiptNo: pay.receiptNo.trim() || undefined, note: pay.note.trim() || undefined, by, accountId: pay.accountId || methodAccounts[pay.method] || undefined });
                    setPay((x) => ({ ...x, amount: 0, receiptNo: '', note: '' }));
                  }}>
            <Plus size={14} /> {isCheque ? 'Record cheque' : 'Record'}
          </button>
          {isCheque && <p className="col-span-full text-[11px] text-amber-700">A cheque is kept as <b>pending verification</b> — not counted as paid until it is marked cleared below. The customer is told it is pending clearance.</p>}
        </div>}
      </Card>

      {/* left: the deposit and the charges · right: how the bill is worked out */}
      <div className="grid gap-3 lg:grid-cols-2 items-start">
        <div className="space-y-3 min-w-0">
          <Card title="Security deposit" icon={ShieldCheck}>
            {depDue > 0 && (
              <div className="mb-3 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-900">
                <p>{b.status === 'Ongoing' ? <><b>{rs(depDue)} deposit still due</b> — {rs((b.depositAmount ?? 0) + depDue)} agreed, {rs(b.depositAmount ?? 0)} received. The car is out, so collect it now</> : <><b>{rs(depDue)} deposit due</b> — to collect at the handover</>}{atPickup > depDue ? <> with the bill due {rs(atPickup - depDue)}: <b>{rs(atPickup)} in all</b></> : ''}{laterCharges > 0 ? <> ({rs(laterCharges)} of charges go on the final bill)</> : ''}.</p>
                <p className="text-red-800/80 mt-0.5">When it is paid, record it above as "Deposit received".</p>
              </div>
            )}
            {parts.deposit && b.status !== 'Completed' && b.status !== 'Cancelled' && (!b.depositType || b.depositType === 'cash') && (
              <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] font-semibold">
                <button type="button" className="text-brand-600 hover:underline" onClick={setDepositToCollect}>{depDue > 0 ? 'Change the deposit due' : 'Set a deposit to collect at the handover'}</button>
                {held > 0 && !(b.depositReturned ?? 0) && !(b.depositDeduction ?? 0) && (
                  <button type="button" className="text-navy-500 hover:text-red-600" onClick={depositNotReceived}>Deposit not received yet?</button>
                )}
              </div>
            )}
            {!b.depositType ? <p className="text-sm text-navy-400">No deposit recorded.{parts.deposit && <> Use the payment form with "Deposit received" to add one.</>}</p> : (
              <>
                <KV k="Type" v={b.depositType === 'cash' ? 'Cash' : b.depositType === 'vehicle' ? 'Vehicle' : 'Other'} />
                {b.depositType === 'cash' ? (
                  <>
                    <KV k="Collected" v={rs(b.depositAmount ?? 0)} />
                    {depDue > 0 && <KV k={b.status === 'Ongoing' ? 'Still due' : 'Due at handover'} v={rs(depDue)} warn />}
                    <KV k="Returned" v={rs(b.depositReturned ?? 0)} />
                    {depUsed > 0 && <KV k="Used for the bill" v={rs(depUsed)} />}
                  <KV k="Kept (deducted)" v={rs((b.depositDeduction ?? 0) - depUsed)} />
                    <KV k="Still held" v={rs(held)} warn={held > 0 && b.status === 'Completed'} />
                  </>
                ) : <KV k="Held item" v={b.depositAssetDescription} />}
                {b.depositNotes && <p className="text-xs text-navy-500 mt-1">{b.depositNotes}</p>}
                {/* the deposit can pay what's still owed — the rest is then returned below */}
              {parts.deposit && b.depositType === 'cash' && held > 0 && price.due > 0 && (
                <div className="mt-3 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900 space-y-1.5">
                  <p>The customer still owes <b>{rs(price.due)}</b>. The deposit can pay <b>{rs(Math.min(held, price.due))}</b> of it{price.due > held ? ` — they pay the other ${rs(price.due - held)}` : held > price.due ? ` — ${rs(held - price.due)} of the deposit is left to return` : ''}.</p>
                  <button type="button" className={`${smallBtn} bg-amber-600 text-white hover:bg-amber-700`}
                          onClick={async () => { if (await askConfirm(`Pay ${rs(Math.min(held, price.due))} of the bill from the ${b.customerName}'s deposit?`)) payFromDeposit(b.id, Math.min(held, price.due), by); }}>
                    Use {rs(Math.min(held, price.due))} of the deposit for the bill
                  </button>
                </div>
              )}
              {parts.deposit && b.depositType === 'cash' && held > 0 && (
                  <div className="mt-3 pt-3 border-t border-navy-100 space-y-2">
                    <p className="text-[11px] font-semibold text-navy-500">Settle the deposit</p>
                    <div className="grid grid-cols-3 gap-2">
                      <label className="text-[11px] text-navy-400">Return<input className="input !py-1.5 text-sm mt-0.5" type="number" value={dep.returned || ''} onChange={(e) => { const r = Math.min(held, Math.max(0, Number(e.target.value) || 0)); setDep((x) => ({ ...x, returned: r, deduction: held - r })); }} /></label>
                      <label className="text-[11px] text-navy-400">Keep<input className="input !py-1.5 text-sm mt-0.5" type="number" value={dep.deduction || ''} onChange={(e) => { const d = Math.min(held, Math.max(0, Number(e.target.value) || 0)); setDep((x) => ({ ...x, deduction: d, returned: held - d })); }} /></label>
                      <label className="text-[11px] text-navy-400">Method<select className="input !py-1.5 text-sm mt-0.5" value={dep.method} onChange={(e) => setDep((x) => ({ ...x, method: e.target.value }))}>{METHODS.map((m) => <option key={m}>{m}</option>)}</select></label>
                    </div>
                    <input className="input !py-1.5 text-sm" value={dep.notes} onChange={(e) => setDep((x) => ({ ...x, notes: e.target.value }))} placeholder={dep.deduction ? 'Why is part kept? (required)' : 'Note (optional)'} />
                    <button type="button" disabled={dep.deduction > 0 && !dep.notes.trim()} className={`${smallBtn} bg-navy-800 text-white disabled:opacity-40`}
                            onClick={() => settleDeposit(b.id, { returned: dep.returned, deduction: dep.deduction, method: dep.method, notes: dep.notes.trim() || undefined }, by)}>
                      Settle deposit
                    </button>
                  </div>
                )}
              </>
            )}
          </Card>
  
          <Card title="Fines, damage & other charges" icon={AlertTriangle}>
            {(b.charges ?? []).length === 0 ? <p className="text-sm text-navy-400 mb-2">No extra charges.</p> : (
              <ul className="space-y-1 mb-2">
                {(b.charges ?? []).map((c) => { const l = chargeLine(c); return (
                  <li key={c.id} className={`flex items-start justify-between gap-3 text-sm ${c.status === 'Waived' ? 'text-navy-300 line-through' : 'text-navy-700'}`}>
                    <span className="min-w-0">
                      {c.amount < 0 && <span className="mr-1.5 rounded bg-emerald-50 px-1 py-px text-[10px] font-semibold uppercase tracking-wide text-emerald-700 no-underline">Deduction</span>}
                      {l.label}
                      <span className="block text-xs text-navy-400 leading-snug">{[l.detail, fmtDate(c.date)].filter(Boolean).join(' · ')}</span>
                      {c.status === 'Charged' && c.amount > 0 && (
                        c.collect === 'paid'
                          ? <span className="inline-block mt-0.5 rounded bg-emerald-50 px-1.5 py-px text-[10px] font-semibold text-emerald-700">Paid</span>
                          : parts.charges && b.status !== 'Completed'
                            ? <select className="mt-0.5 rounded border border-navy-100 bg-white px-1 py-px text-[11px] text-navy-600" value={c.collect ?? 'handover'} title="When the customer pays it"
                                      onChange={(e) => { const v = e.target.value as 'handover' | 'final'; editBooking(b.id, { charges: (b.charges ?? []).map((x) => (x.id === c.id ? { ...x, collect: v } : x)) },
                                        { by, type: 'Charge', changes: [`${l.label} ${rs(c.amount)}: ${v === 'final' ? 'on the final bill (at the return)' : 'collect at the handover'}`], quiet: true }); }}>
                                <option value="handover">Collect at the handover</option><option value="final">On the final bill (at the return)</option>
                              </select>
                            : <span className="inline-block mt-0.5 rounded bg-navy-50 px-1.5 py-px text-[10px] font-semibold text-navy-600">{c.collect === 'final' ? 'Final bill' : 'At the handover'}</span>
                      )}
                      {c.kind === 'Driver' && c.status === 'Charged' && (
                        <span className={`block text-xs leading-snug ${c.driverPaidOn ? 'text-emerald-700' : 'text-amber-700'}`}>
                          {c.driverName ?? 'Driver'} gets {rs(Math.round(c.driverPay ?? c.amount))} · {c.driverPaidOn ? `paid ${fmtDate(c.driverPaidOn)} (${c.driverPaidMethod ?? 'cash'})` : 'not paid yet (Drivers page)'}
                        </span>
                      )}
                    </span>
                    <span className="flex items-center gap-2 flex-shrink-0">
                      <b className={c.amount < 0 ? 'text-emerald-700' : ''}>{c.amount < 0 ? `− ${rs(-c.amount)}` : rs(c.amount)}</b>
                      {parts.charges && c.status === 'Charged' && <button type="button" onClick={() => waiveCharge(b.id, c.id, by)} className="text-[11px] text-navy-400 hover:text-red-600">{c.amount < 0 ? 'Remove' : 'Waive'}</button>}
                    </span>
                  </li>
                ); })}
              </ul>
            )}
            {kmToBill > 0 && !parts.charges && (
              <p className="mb-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-1.5 text-xs text-amber-900">
                The return shows <b>{kmToBill.toLocaleString()} extra km</b> not on the bill yet — Finance adds the charge.
              </p>
            )}
            {kmToBill > 0 && parts.charges && (
              <button type="button" onClick={() => addCharge(b.id, { kind: 'Other', amount: kmToBill * extraKmRate, date: today(),
                        note: `Extra km: ${kmToBill.toLocaleString()} km × Rs ${extraKmRate}${billedKm ? ` (${trip!.total!.toLocaleString()} km over the trip, ${billedKm.toLocaleString()} extra km billed before)` : ''}`, by })}
                      className="w-full mb-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-1.5 text-xs text-amber-900 text-left">
                {billedKm
                  ? <>The trip was <b>{trip!.total!.toLocaleString()} km</b> in all cars — <b>{kmToBill.toLocaleString()} more extra km</b> than billed. Add {rs(kmToBill * extraKmRate)} to the bill</>
                  : <>Handover shows <b>{extraKm.toLocaleString()} extra km</b> — add {rs(extraKm * extraKmRate)} to the bill</>}
              </button>
            )}
            {trip && !trip.complete && trip.missing.some((m) => m.swapId) && (
              <p className="mb-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-1.5 text-xs text-amber-900">
                Odometer readings of a breakdown replacement are missing, so the km of that car aren't on the bill yet — enter them on the Vehicle tab.
              </p>
            )}
            {parts.charges && <><div className="grid grid-cols-2 gap-2">
              <select className="input !py-1.5 text-sm" value={charge.kind} onChange={(e) => setCharge((x) => ({ ...x, kind: e.target.value as ChargeKind }))}>{CHARGE_KINDS.map((k) => <option key={k} value={k}>{chargeKindLabel(k)}</option>)}</select>
              <input className="input !py-1.5 text-sm" type="number" min="0" placeholder="Amount (Rs)" value={charge.amount || ''} onChange={(e) => setCharge((x) => ({ ...x, amount: Math.max(0, Number(e.target.value) || 0) }))} />
              <input className="input !py-1.5 text-sm" type="date" value={charge.date} onChange={(e) => setCharge((x) => ({ ...x, date: e.target.value }))} />
              <input className="input !py-1.5 text-sm" placeholder={charge.kind === 'Driver' ? 'Where, e.g. Katunayake airport' : 'Details, e.g. Speeding fine Kandy'} value={charge.note} onChange={(e) => setCharge((x) => ({ ...x, note: e.target.value }))} />
              <select className="input !py-1.5 text-sm" value={charge.collect} title="When the customer pays it" onChange={(e) => setCharge((x) => ({ ...x, collect: e.target.value as NonNullable<ExtraCharge['collect']> }))}>
                <option value="handover">Collect at the handover</option>
                <option value="paid">Paid now</option>
                <option value="final">Add to the final bill (at the return)</option>
              </select>
              {charge.collect === 'paid'
                ? <select className="input !py-1.5 text-sm" value={charge.method} title="How it was paid" onChange={(e) => setCharge((x) => ({ ...x, method: e.target.value }))}>{METHODS.map((m) => <option key={m}>{m}</option>)}</select>
                : <span />}
              {charge.kind === 'Driver' && <>
                <select className="input !py-1.5 text-sm" value={charge.trip} onChange={(e) => setCharge((x) => ({ ...x, trip: e.target.value as 'delivery' | 'collection' }))}>
                  <option value="delivery">Taking the car to the customer</option><option value="collection">Bringing the car back</option>
                </select>
                <select className="input !py-1.5 text-sm" value={charge.driverId} onChange={(e) => setCharge((x) => ({ ...x, driverId: e.target.value }))}>
                  <option value="">Driver — not decided yet</option>{drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
                <p className="col-span-2 text-[11px] text-navy-400">On the customer's bill now (so it is collected at the handover). With a driver chosen, it is also that driver's pay on the Drivers page.</p>
              </>}
            </div>
            <button type="button" disabled={charge.amount <= 0} className={`${smallBtn} bg-navy-800 text-white mt-2 disabled:opacity-40`}
                    onClick={() => {
                      const d = charge.kind === 'Driver' ? drivers.find((x) => x.id === charge.driverId) : undefined;
                      const note = charge.kind === 'Driver'
                        ? `${d?.name ?? 'Driver'} — ${TRIP_LABEL[charge.trip].toLowerCase()}${charge.note.trim() ? ` (${charge.note.trim()})` : ''}`
                        : charge.note.trim() || undefined;
                      addCharge(b.id, { kind: charge.kind, amount: charge.amount, date: charge.date, note, by, collect: charge.collect,
                        ...(charge.kind === 'Driver' ? { driverTrip: charge.trip, driverPay: charge.amount, ...(d ? { driverId: d.id, driverName: d.name } : {}) } : {}) });
                      // paid now: the money goes in the payment log with it
                      if (charge.collect === 'paid') recordPayment(b.id, { kind: 'Payment', amount: charge.amount, method: charge.method, by,
                        note: `For: ${charge.kind === 'Driver' ? 'delivery / collection' : charge.kind.toLowerCase()}${note ? ` — ${note}` : ''}`, accountId: methodAccounts[charge.method] || undefined });
                      setCharge((x) => ({ ...x, amount: 0, note: '' }));
                    }}>
              <Plus size={12} /> Add to bill
            </button></>}
          </Card>
        </div>
        {/* right: the bill step by step (the same figures as the tiles above) */}
        <Card title="How the bill is worked out" icon={Receipt}>
          <div className="text-sm">
            {rentLines.map((l, i) => <Step key={`r${i}`} label={l.label} detail={l.detail} amount={l.amount} />)}
            {extraLines.map((l, i) => <Step key={`c${i}`} label={l.label} detail={l.detail} amount={l.amount} />)}
            <Step label="Rent + extra charges" amount={grossCharges} total />
            {offLines.map((l, i) => <Step key={`d${i}`} label={l.label} detail={l.detail} amount={l.amount} />)}
            <Step label="Final bill" amount={price.bill} total strong />
            {moneyLines.map((p) => (
              <Step key={p.id} label={`${p.kind === 'Refund' ? 'Refund given back' : p.kind === 'Advance' ? 'Advance paid' : 'Paid'} ${p.id.startsWith('legacy') ? '' : fmtDate(p.at)}`.trim()}
                    detail={[p.method !== '—' ? p.method : '', p.receiptNo, p.id.startsWith('legacy') ? 'recorded before the payment log' : p.note].filter(Boolean).join(' · ')}
                    amount={p.kind === 'Refund' ? p.amount : -p.amount} />
            ))}
            <Step label={overpaid > 0 ? 'Overpaid — to refund' : price.due > 0 ? 'Balance due' : 'Balance due — paid in full'} amount={overpaid > 0 ? overpaid : price.due} total strong tone={price.due > 0 ? 'due' : 'ok'} />
            {b.depositType === 'cash' && (b.depositAmount ?? 0) > 0 && (
              <div className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <b>Security deposit (separate from the bill):</b> {rs(b.depositAmount ?? 0)} taken
                {(b.depositReturned ?? 0) > 0 && <> · {rs(b.depositReturned ?? 0)} returned</>}
                {depUsed > 0 && <> · {rs(depUsed)} used for the bill</>}
                {(b.depositDeduction ?? 0) - depUsed > 0 && <> · {rs((b.depositDeduction ?? 0) - depUsed)} kept</>}
                {' '}· {held > 0 ? `${rs(held)} still held` : 'settled'}
              </div>
            )}
          {b.depositType && b.depositType !== 'cash' && (
            <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900"><b>Security deposit:</b> {b.depositAssetDescription ?? b.depositType} held (not money)</p>
          )}
          {b.companyShareType && !b.exchanges?.length && (() => {
            const parts = shareBaseParts(b), base = shareBaseOf(b), co = companyShareOf(b, base);
            const adj = (b.payoutAdjustments ?? []).filter((a) => !a.reversedAt).reduce((s, a) => s + a.amount, 0);
            return (
              <div className="mt-4 pt-3 border-t-2 border-navy-100">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-navy-400 mb-1">Company and owner · on the final bill</p>
                <Step label="Rent" amount={parts.rent} />
                {parts.charges > 0 && <Step label="Extra km & other charges" amount={parts.charges} />}
                {parts.discount > 0 && <Step label="Discount" amount={-parts.discount} />}
                <Step label="Income to share" amount={base} total />
                <Step label="Company commission" detail={shareWorking(b, base)} amount={-co} />
                <Step label="Owner's share" amount={base - co} total />
                {adj !== 0 && <Step label="Parts / costs taken from the owner" detail="the deductions charged to the owner" amount={-adj} />}
                {adj !== 0 && <Step label="Owner payout" amount={base - co - adj} total strong />}
              </div>
            );
          })()}
          </div>
        </Card>
      </div>

      <Card title="Commission & owner" icon={Wallet}>
        <div className="grid sm:grid-cols-2 gap-x-6">
          <KV k="Referred by" v={b.referral || 'Direct'} />
          <KV k="Company commission" v={b.companyShareType ? <>{rs(companyShareOf(b, shareBaseOf(b)))}
            <span className="block text-xs font-normal text-navy-400">{shareWorking(b, shareBaseOf(b))}</span></> : 'None (booked before commissions)'} />
          {(b.referralFee ?? 0) > 0 && <KV k="Referral fee (old booking)" v={<>{rs(b.referralFee ?? 0)} · {b.referralPaid ? 'paid' : 'not paid'}
            <span className="block text-xs font-normal text-navy-400">{referralFeeWorking(b)}</span></>} />}
          <KV k={b.exchanges?.length ? 'Owner payouts (all cars)' : 'Owner payout'} v={commissionPayout !== undefined ? <>{rs(commissionPayout)}
            {!b.exchanges?.length && commissionPayout < b.totalAmount && (() => {
              const base = b.companyShareType ? shareBaseOf(b) : b.totalAmount;
              const co = companyShareOf(b, base), fee = b.referralFee ?? 0, adj = (b.payoutAdjustments ?? []).filter((a) => !a.reversedAt).reduce((s, a) => s + a.amount, 0);
              return Math.abs(commissionPayout - (base - co - fee - adj)) < 1 && (co || fee || adj) ? (
                <span className="block text-xs font-normal text-navy-400">{rs(base)} {b.companyShareType ? 'final bill income' : 'rental'}{co ? ` − ${rs(co)} company` : ''}{fee ? ` − ${rs(fee)} referral fee` : ''}{adj ? ` − ${rs(adj)} owner's deductions` : ''}</span>
              ) : null;
            })()}</> : !b.exchanges?.length && b.status !== 'Cancelled' && canPay ? (
              <span className="block"><span className="block text-xs font-normal text-red-600">No owner payout line — it wasn't saved</span>
                <button type="button" className="btn-secondary !py-1 text-xs mt-1"
                        onClick={() => { const e = useStore.getState().createPayoutLine(b.id); if (e) toast.error('Not created', e); else toast.success('Payout line created', "The owner's share is now on this booking."); }}>
                  Create the payout line</button></span>
            ) : undefined} />
          <KV k="Payment method" v={b.paymentMethod} />
        </div>
      </Card>

    </div>
  );
}

/** One row of the bill working: a line, or a running total */
function Step({ label, detail, amount, total, strong, tone }: { label: string; detail?: string; amount: number; total?: boolean; strong?: boolean; tone?: 'due' | 'ok' }) {
  return (
    <div className={`flex items-start justify-between gap-4 py-1 ${total ? 'border-t border-navy-200 mt-1 pt-1.5' : ''}`}>
      <div className="min-w-0">
        <p className={`${total ? 'font-semibold text-navy-900' : 'text-navy-700'} ${strong ? 'text-base' : ''}`}>{label}</p>
        {detail && <p className="text-xs text-navy-400 leading-snug">{detail}</p>}
      </div>
      <span className={`tabular-nums whitespace-nowrap ${strong ? 'text-base font-bold' : total ? 'font-semibold' : 'font-medium'} ${
        tone === 'due' ? 'text-red-600' : tone === 'ok' ? 'text-emerald-700' : !total && amount < 0 ? 'text-emerald-700' : 'text-navy-800'}`}>
        {!total && amount < 0 ? '− ' : ''}{rs(Math.abs(amount))}
      </span>
    </div>
  );
}

/* =====================================================================
   Vehicle & handover
   ===================================================================== */

function ChecklistCard({ title, list, onRecord, recordLabel, canRecord }: { title: string; list?: HandoverChecklist; onRecord: () => void; recordLabel: string; canRecord: boolean }) {
  if (!list) {
    return (
      <Card title={title} icon={ClipboardList}>
        <p className="text-sm text-navy-400 mb-2">Not recorded yet.</p>
        {canRecord && <button type="button" onClick={onRecord} className={`${smallBtn} bg-navy-800 text-white`}>{recordLabel}</button>}
      </Card>
    );
  }
  const missing = CHECK_ITEMS.filter((i) => list.items && list.items[i] === false);
  return (
    <Card title={title} icon={ClipboardList}>
      <KV k="When" v={fmtDateTime(list.at)} />
      <KV k="By" v={list.by} />
      <KV k="Odometer" v={list.odometer == null ? 'Not recorded' : `${list.odometer.toLocaleString()} km`} />
      <KV k="Fuel" v={list.fuel} />
      <KV k="Checklist" v={missing.length ? `Not OK: ${missing.join(', ')}` : 'All OK'} warn={missing.length > 0} />
      {list.damage && <KV k="Damage" v={list.damage} warn />}
      {list.notes && <KV k="Notes" v={list.notes} />}
      {list.photos?.length ? (
        <div className="flex flex-wrap gap-1.5 mt-2">{list.photos.map((p) => <StoredImage key={p} path={p} className="w-16 h-12" />)}</div>
      ) : null}
      {list.signature && <div className="mt-2"><p className="text-[11px] text-navy-400">Customer signature</p><img src={list.signature} alt="Customer signature" className="h-14 bg-white" /></div>}
    </Card>
  );
}

function VehicleTab({ b, vehicle, legacy, onPickup, onReturn, canPickup, canReturn }: {
  b: Booking; vehicle?: import('../../types').Vehicle; legacy: import('../../types').VehicleHandover[]; onPickup: () => void; onReturn: () => void; canPickup: boolean; canReturn: boolean;
}) {
  const included = (vehicle?.includedKmPerDay ?? 100) * (b.totalDays || 1);
  const swaps = useBreakdownStore((s) => s.swaps);
  const trip = tripKmFor(b);
  const driven = b.checklists?.return ? trip.total : undefined;
  const gapSwaps = swaps.filter((w) => trip.missing.some((m) => m.swapId === w.id));
  const ins = vehicle?.insurance;
  const insExpiresSoon = ins?.expiryDate && ins.expiryDate < b.endDate;
  return (
    <div className="space-y-3">
      <div className="grid gap-3 md:grid-cols-2">
        <ChecklistCard title="Pickup (handover)" list={b.checklists?.pickup} onRecord={onPickup} recordLabel="Hand over & start" canRecord={canPickup && b.status === 'Confirmed'} />
        <ChecklistCard title="Return" list={b.checklists?.return} onRecord={onReturn} recordLabel="Receive & complete" canRecord={canReturn && b.status === 'Ongoing'} />
      </div>
      <div className={`grid gap-3 ${trip.legs.length > 1 ? "" : "md:grid-cols-2"}`}>
        <Card title="Mileage" icon={ShieldCheck}>
          <KV k="Included" v={`${included.toLocaleString()} km`} />
          {trip.legs.length > 1 && <div className="py-1"><UsagePhases trip={trip} bookingId={b.id} /></div>}
          <KV k={trip.legs.length > 1 ? 'Driven, all cars' : 'Driven'} v={driven !== undefined ? `${driven.toLocaleString()} km` : b.checklists?.return ? `${trip.known.toLocaleString()} km + missing readings` : 'After return'} warn={!!b.checklists?.return && driven === undefined} />
          <KV k="Extra km" v={driven !== undefined ? `${Math.max(0, driven - included).toLocaleString()} km × ${rs(vehicle?.extraKmRate ?? 50)}` : '—'} warn={driven !== undefined && driven > included} />
          {trip.garageKm > 0 && <KV k="At the garage (not charged)" v={`${trip.garageKm.toLocaleString()} km`} />}
          {b.quotation?.totalKm ? <KV k="Quoted distance" v={`${b.quotation.totalKm.toLocaleString()} km`} /> : null}
          {gapSwaps.map((w) => <div key={w.id} className="mt-2"><SwapReadingsFix w={w} /></div>)}
        </Card>
        <Card title="Insurance" icon={ShieldCheck}>
          <KV k="Provider" v={ins?.provider} />
          <KV k="Policy" v={ins?.policyNumber} />
          <KV k="Expires" v={ins?.expiryDate ? `${fmtDate(ins.expiryDate)}${insExpiresSoon ? ' — before the return!' : ''}` : undefined} warn={!!insExpiresSoon} />
          <KV k="Customer excess" v={b.agreement?.insuranceExcess ? rs(b.agreement.insuranceExcess) : 'Not set (Documents → Agreement)'} />
        </Card>
      </div>
      {!!b.exchanges?.length && <ExchangeHistory b={b} />}
      {legacy.length > 0 && !b.checklists?.pickup && !b.checklists?.return && (
        <Card title="Handover records" icon={History}>
          {legacy.map((h) => (
            <p key={h.id} className="text-sm text-navy-700 py-0.5">{h.type === 'delivery' ? 'Delivered' : 'Returned'} · {fmtDateTime(h.dateTime)} · {h.location} · {h.mileage.toLocaleString()} km · fuel {h.fuelLevel}{h.notes ? ` · ${h.notes}` : ''}</p>
          ))}
        </Card>
      )}
    </div>
  );
}

/** Every car this booking used, with each exchange's details and owner split */
function ExchangeHistory({ b }: { b: Booking }) {
  const { vehicles, owners } = useStore();
  const may = useMay();
  const [fixing, setFixing] = useState<string | null>(null);
  const car = (id: string) => { const v = vehicles.find((x) => x.id === id); return v ? `${v.brand} ${v.model} (${v.vehicleNumber})` : '—'; };
  const ownerOf = (id: string) => owners.find((o) => o.id === vehicles.find((v) => v.id === id)?.ownerId)?.name ?? '—';
  const legs = legsOf(b);
  return (
    <Card title="Vehicle exchanges" icon={ArrowLeftRight}>
      <div className="space-y-3">
        {b.exchanges!.map((e) => (
          <div key={e.id} className="rounded-lg border border-amber-200 bg-amber-50/50 p-3 text-sm space-y-1">
            <p className="font-semibold text-navy-800">{e.planned ? 'Planned for ' : ''}{fmtDateTime(e.at)} · {car(e.fromVehicleId)} → {car(e.toVehicleId)}</p>
            <p className="text-navy-600">{e.reason}{e.details ? ` — ${e.details}` : ''}</p>
            {e.planned ? <p className="text-xs text-sky-700">Starts with {car(e.fromVehicleId)}; the readings are taken when the customer changes to the booked car.</p> : <p className="text-xs text-navy-500">
              Returned {e.returned.odometer ? `${e.returned.odometer.toLocaleString()} km` : <b className="text-red-600">km not recorded</b>}{e.returned.odometer && e.kmDriven !== undefined ? ` (${e.kmDriven.toLocaleString()} km driven)` : ''} · fuel {e.returned.fuel || '—'}
              {' · '}replacement out at {e.delivered.odometer ? `${e.delivered.odometer.toLocaleString()} km` : <b className="text-red-600">km not recorded</b>} · fuel {e.delivered.fuel || '—'}
            </p>}
            {(e.returned.damage || e.damage) && (
              <p className="text-xs text-red-700">Damage: {e.returned.damage || e.damage?.description}{e.damage ? ` — paid by ${e.damage.payer === 'Undecided' ? 'not decided yet' : e.damage.payer.toLowerCase()}${e.damage.amount ? ` (${rs(e.damage.amount)})` : ''}` : ''}</p>
            )}
            {e.compensation && <p className="text-xs text-navy-500">Compensation to {ownerOf(e.fromVehicleId)}: {rs(e.compensation.amount)} (paid by {e.compensation.paidBy.toLowerCase()})</p>}
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] text-navy-400">by {e.by}</p>
              {!e.planned && may.change && b.status !== 'Cancelled' && (
                <button type="button" onClick={() => setFixing(e.id)} className="text-[11px] font-semibold text-amber-800 hover:underline inline-flex items-center gap-1">
                  <Gauge size={12} /> {!e.returned.odometer || !e.delivered.odometer ? 'Enter the km' : 'Correct the km'}
                </button>
              )}
            </div>
          </div>
        ))}
        {fixing && <CorrectExchangeKmModal booking={b} exchangeId={fixing} onClose={() => setFixing(null)} />}
        <div className="rounded-lg bg-navy-50/60 divide-y divide-navy-100 text-sm">
          {legs.map((l, i) => (
            <div key={i} className="flex justify-between gap-3 px-3 py-2">
              <span>{car(l.vehicleId)} · {ownerOf(l.vehicleId)} · {l.days} day{l.days === 1 ? '' : 's'}{i === (pendingStartCar(b) ? (b.status === 'Ongoing' ? 0 : -1) : legs.length - 1) ? ' (now)' : ''}</span>
              <b>{rs(l.payout)}</b>
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}

/* =====================================================================
   Documents & agreement
   ===================================================================== */

function Documents({ b, by, canDelete, onPrintAgreement }: { b: Booking; by: string; canDelete: boolean; onPrintAgreement: () => void }) {
  const { logBookingActivity } = useStore();
  const [kind, setKind] = useState<DocumentKind>('Driving licence');
  const [busy, setBusy] = useState(false);
  const a: RentalAgreement = useMemo(() => ({ ...DEFAULT_POLICIES, ...(b.agreement ?? {}) }), [b.agreement]);
  const [pol, setPol] = useState(a);
  const docs = b.documents ?? [];
  const changedPolicies = JSON.stringify(pol) !== JSON.stringify(a);

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try {
      const added: BookingDocument[] = [];
      for (const file of Array.from(files)) {
        const path = await uploadBookingFile(b.id, file);
        added.push({ id: newId(), kind, name: file.name, path, uploadedAt: new Date().toISOString(), by });
      }
      logBookingActivity(b.id, { by, type: 'Document', text: `${kind} uploaded (${added.map((d) => d.name).join(', ')})` },
        { documents: [...docs, ...added], ...(kind === 'Signed agreement' ? { agreement: { ...(b.agreement ?? {}), signedAt: new Date().toISOString(), signedBy: by } } : {}) });
      toast.success('Uploaded', `${added.length} file${added.length === 1 ? '' : 's'} saved to this booking.`);
    } catch (e) {
      toast.error('Upload failed', `${(e as Error).message}. If this keeps happening, run admin/supabase/fix-missing-columns.sql (it creates the private "booking-files" storage).`);
    } finally { setBusy(false); }
  };
  const open = async (d: BookingDocument) => {
    try { window.open(await fileUrl(d.path), '_blank'); } catch (e) { toast.error('Could not open the file', (e as Error).message); }
  };
  const remove = async (d: BookingDocument) => {
    if (!await askConfirm(`Delete "${d.name}"?`)) return;
    deleteBookingFile(d.path);
    logBookingActivity(b.id, { by, type: 'Document', text: `${d.kind} deleted (${d.name})` }, { documents: docs.filter((x) => x.id !== d.id) });
  };
  const has = (k: DocumentKind) => docs.some((d) => d.kind === k);
  const status = b.agreement?.signedAt ? `Signed ${fmtDate(b.agreement.signedAt)}` : b.agreement?.printedAt ? `Printed ${fmtDate(b.agreement.printedAt)} — not signed yet` : 'Not printed yet';

  return (
    <div className="space-y-3">
      <Card title="Documents" icon={FileText}>
        <div className="flex flex-wrap gap-1.5 mb-3">
          {(['Driving licence', 'NIC / Passport', 'Signed agreement'] as DocumentKind[]).map((k) => (
            <span key={k} className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${has(k) ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{has(k) ? '✓' : '•'} {k}</span>
          ))}
        </div>
        {docs.length === 0 ? <p className="text-sm text-navy-400 mb-3">Nothing uploaded yet.</p> : (
          <ul className="divide-y divide-navy-50 mb-3">
            {docs.map((d) => (
              <li key={d.id} className="flex items-center gap-3 py-2">
                {/\.(jpe?g|png|webp)$/i.test(d.path) || d.path.startsWith('data:image') ? <StoredImage path={d.path} className="w-12 h-9 flex-shrink-0" /> : <FileText size={18} className="text-navy-300 flex-shrink-0" />}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-navy-800 truncate">{d.kind} <span className="text-navy-400 font-normal">· {d.name}</span></p>
                  <p className="text-[11px] text-navy-400">{fmtDateTime(d.uploadedAt)} · {d.by}</p>
                </div>
                <button type="button" onClick={() => open(d)} className={`${smallBtn} bg-navy-50 text-navy-700`}><ExternalLink size={12} /> Open</button>
                {canDelete && <button type="button" onClick={() => remove(d)} className="p-1 text-navy-300 hover:text-red-600" aria-label="Delete"><Trash2 size={14} /></button>}
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <select className="input !py-1.5 !w-auto text-sm" value={kind} onChange={(e) => setKind(e.target.value as DocumentKind)}>{DOC_KINDS.map((k) => <option key={k}>{k}</option>)}</select>
          <label className={`${smallBtn} bg-navy-800 text-white cursor-pointer !py-2 ${busy ? 'opacity-50 pointer-events-none' : ''}`}>
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />} {busy ? 'Uploading…' : 'Upload'}
            <input type="file" accept="image/*,application/pdf" multiple className="hidden" onChange={(e) => { upload(e.target.files); e.target.value = ''; }} />
          </label>
          <label className={`${smallBtn} bg-navy-50 text-navy-700 cursor-pointer !py-2 ${busy ? 'opacity-50 pointer-events-none' : ''}`}>
            <Camera size={13} /> Take photo
            <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { upload(e.target.files); e.target.value = ''; }} />
          </label>
        </div>
        <p className="text-[11px] text-navy-400 mt-2">Stored privately — files open through a short-lived link, not a public URL.</p>
      </Card>

      <Card title="Rental agreement" icon={FileSignature} action={<span className={`text-[11px] font-semibold ${b.agreement?.signedAt ? 'text-emerald-700' : 'text-amber-700'}`}>{status}</span>}>
        <div className="grid sm:grid-cols-2 gap-2">
          <label className="text-[11px] text-navy-400 sm:col-span-2">Allowed use / area<input className="input !py-1.5 text-sm mt-0.5" value={pol.allowedArea ?? ''} onChange={(e) => setPol((x) => ({ ...x, allowedArea: e.target.value }))} /></label>
          <label className="text-[11px] text-navy-400 sm:col-span-2">Fuel policy<input className="input !py-1.5 text-sm mt-0.5" value={pol.fuelPolicy ?? ''} onChange={(e) => setPol((x) => ({ ...x, fuelPolicy: e.target.value }))} /></label>
          <label className="text-[11px] text-navy-400">Late return policy<input className="input !py-1.5 text-sm mt-0.5" value={pol.lateReturnPolicy ?? ''} onChange={(e) => setPol((x) => ({ ...x, lateReturnPolicy: e.target.value }))} /></label>
          <label className="text-[11px] text-navy-400">Insurance excess the customer pays (Rs)<input className="input !py-1.5 text-sm mt-0.5" type="number" min="0" value={pol.insuranceExcess ?? ''} onChange={(e) => setPol((x) => ({ ...x, insuranceExcess: Number(e.target.value) || undefined }))} /></label>
        </div>
        <div className="flex flex-wrap gap-2 mt-3">
          {changedPolicies && (
            <button type="button" className={`${smallBtn} bg-navy-800 text-white`} onClick={() => logBookingActivity(b.id, { by, type: 'Agreement', text: 'Agreement terms updated' }, { agreement: { ...(b.agreement ?? {}), ...pol } })}>Save terms</button>
          )}
          <button type="button" onClick={onPrintAgreement} className={`${smallBtn} bg-navy-50 text-navy-700`}><Printer size={12} /> Print agreement</button>
          {!b.agreement?.signedAt && (
            <button type="button" className={`${smallBtn} bg-emerald-50 text-emerald-700`}
                    onClick={() => logBookingActivity(b.id, { by, type: 'Agreement', text: 'Agreement signed by the customer' }, { agreement: { ...(b.agreement ?? {}), ...pol, signedAt: new Date().toISOString(), signedBy: by } })}>
              <CheckCircle size={12} /> Mark as signed
            </button>
          )}
        </div>
        <p className="text-[11px] text-navy-400 mt-2">Tip: upload a photo of the signed copy as "Signed agreement" above. Print agreement fills in the company's own agreement when it's set up in Agreement design.{useAuthStore.getState().isAdmin() && <> <Link to="/agreement-design" className="font-semibold text-navy-700 underline">Open Agreement design</Link></>}</p>
      </Card>
    </div>
  );
}

/** An edit shows as before → after rows; anything else as plain text */
function EntryText({ text }: { text: string }) {
  const parsed = parseChanges(text);
  if (!parsed) return <p className="text-sm text-navy-700 mt-0.5">{text}</p>;
  return (
    <div className="mt-1.5 max-w-xl">
      <div className="rounded-xl border border-navy-100 bg-white divide-y divide-navy-50 overflow-hidden">
        {parsed.changes.map((c) => (
          <div key={c.label} className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 px-3 py-2 text-sm">
            <span className="text-xs font-medium text-navy-400 pt-0.5">{c.label}</span>
            <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
              <span className="text-navy-400 line-through decoration-navy-300">{c.from}</span>
              <ArrowRight size={13} className="text-navy-300 flex-shrink-0" />
              <span className="font-semibold text-navy-900">{c.to}</span>
              {c.delta !== undefined && (
                <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${(c.delta > 0) !== /discount|deduct|refund|kept/i.test(c.label) ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-600'}`}>
                  {c.delta > 0 ? '+' : '−'}{rs(Math.abs(c.delta))}
                </span>
              )}
            </span>
          </div>
        ))}
      </div>
      {parsed.reason && <p className="text-xs text-navy-500 mt-1.5">Reason: {parsed.reason}</p>}
    </div>
  );
}

/* =====================================================================
   History
   ===================================================================== */

const TYPE_TONE: Record<ActivityEntry['type'], string> = {
  Created: 'bg-navy-100 text-navy-600', Edited: 'bg-amber-100 text-amber-800', Status: 'bg-sky-100 text-sky-700', Payment: 'bg-emerald-100 text-emerald-700',
  Handover: 'bg-indigo-100 text-indigo-700', Extended: 'bg-violet-100 text-violet-700', Swapped: 'bg-violet-100 text-violet-700', Charge: 'bg-red-100 text-red-700',
  Document: 'bg-navy-100 text-navy-600', Message: 'bg-emerald-50 text-emerald-700', Agreement: 'bg-teal-100 text-teal-700', Cancelled: 'bg-red-100 text-red-700',
  Deposit: 'bg-amber-100 text-amber-800', Note: 'bg-navy-100 text-navy-600',
};

function HistoryTab({ b, by, legacy }: { b: Booking; by: string; legacy: import('../../types').VehicleHandover[] }) {
  const { logBookingActivity } = useStore();
  const [note, setNote] = useState('');
  const entries = useMemo(() => {
    const list = historyOf(b);
    // handovers recorded on the Handovers page (before the checklist existed)
    legacy.forEach((h) => {
      if (!list.some((a) => a.type === 'Handover' && Math.abs(new Date(a.at).getTime() - new Date(h.dateTime).getTime()) < 60_000)) {
        list.push({ at: h.dateTime || h.createdAt, by: '—', type: 'Handover', text: `${h.type === 'delivery' ? 'Vehicle delivered' : 'Vehicle returned'} — ${h.mileage.toLocaleString()} km, fuel ${h.fuelLevel}` });
      }
    });
    return list.sort((x, y) => y.at.localeCompare(x.at));
  }, [b, legacy]);

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <input className="input flex-1" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note to the history, e.g. Customer called — will be 1 hour late"
               onKeyDown={(e) => { if (e.key === 'Enter' && note.trim()) { logBookingActivity(b.id, { by, type: 'Note', text: note.trim() }); setNote(''); } }} />
        <button type="button" disabled={!note.trim()} className="btn-primary !py-2 text-sm disabled:opacity-40" onClick={() => { logBookingActivity(b.id, { by, type: 'Note', text: note.trim() }); setNote(''); }}>Add</button>
      </div>
      <ol className="relative border-l border-navy-100 ml-2 space-y-3">
        {entries.map((e, i) => (
          <li key={`${e.at}-${i}`} className="ml-4">
            <span className="absolute -left-[5px] mt-1.5 w-2.5 h-2.5 rounded-full bg-navy-200 ring-2 ring-white" />
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${TYPE_TONE[e.type]}`}>{e.type}</span>
              <span className="text-[11px] text-navy-400">{fmtDateTime(e.at)} · {e.by}</span>
            </div>
            <EntryText text={e.text} />
          </li>
        ))}
      </ol>
      {!b.activity?.length && <p className="text-[11px] text-navy-400">Older bookings only have the events recorded before the history log existed.</p>}
    </div>
  );
}
