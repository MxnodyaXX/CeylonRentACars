import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { HIDDEN_CONTACT, useCustomerPrivacy } from '../lib/ownerPrivacy';
import { isPerKm, rateText } from '../lib/perKm';
import { FIXED_LABEL, HIDDEN_AMOUNT, useOwnerMoney } from '../lib/ownerMoney';
import { useLocation, useNavigate } from 'react-router-dom';
import { useBreakdownStore } from '../store/useBreakdownStore';
import { toast } from '../store/useToast';
import type { BdSwap } from '../lib/breakdowns';
import { useStore, unavailableReason } from '../store/useStore';
import { useAuthStore } from '../store/useAuthStore';
import Header from '../components/layout/Header';
import Modal from '../components/ui/Modal';
import Select from '../components/ui/Select';
import TripCalculatorModal from '../components/ui/TripCalculatorModal';
import { Calendar, dateFnsLocalizer, SlotInfo } from 'react-big-calendar';
import { format, parse, startOfWeek, getDay } from 'date-fns';
import { enUS } from 'date-fns/locale/en-US';
import 'react-big-calendar/lib/css/react-big-calendar.css';
import DatePicker from 'react-datepicker';
import 'react-datepicker/dist/react-datepicker.css';
import {
  Plus, CalendarDays, List, AlertTriangle, CheckCircle,
  XCircle, Calculator,
  ChevronDown, Search as SearchIcon, ClipboardEdit,
  LayoutGrid, Rows3, Car, SlidersHorizontal, Layers, X, ArrowDownUp, ArrowDown, ArrowUp,
} from 'lucide-react';
import { SORT_OPTIONS, sortBookings, type SortKey } from '../lib/bookingSort';
import { sendBookingReceipt } from '../lib/printReceipt';
import { gateOn, usePolicy, type Allocation } from '../lib/eagreement';
import AvailabilityModal from '../components/ui/AvailabilityModal';
import AdminBookingModal from '../components/ui/AdminBookingModal';
import EditBookingModal from '../components/ui/EditBookingModal';
import CancelBookingModal from '../components/ui/CancelBookingModal';
import DoNotRentWarning from '../components/ui/DoNotRentWarning';
import { CustomerIdFields, MissingDetailsPanel } from '../components/ui/NewBookingDetails';
import BookingDetailsModal from '../components/ui/BookingDetailsModal';
import HandoverModal from '../components/ui/HandoverModal';
import { BookingCard, BookingRow, MissingChip } from '../components/ui/BookingCard';
import { beforeBooks, useBooksFrom } from '../lib/companyFinance';
import { bookingBill, bookingDue, bookingOverpaid } from '../lib/credit';
import VehicleImage from '../components/ui/VehicleImage';
import { vehicleBodyColor } from '../components/ui/CarSVG';
import RentalPeriodFields, { PeriodValue } from '../components/ui/RentalPeriodFields';
import RentalPriceField, { PriceMode, priceFor } from '../components/ui/RentalPriceField';
import { durationLabel, unitLabel, RentalType } from '../lib/rentalPeriod';
import LocationInput from '../components/ui/LocationInput';
import { blocksAvailability, bookingStartMs, bookingEndMs, rangesOverlap, rentalDays } from '../lib/availability';
import TimePicker from '../components/ui/TimePicker';
import ChannelSelect from '../components/ui/ChannelSelect';
import CompanyShareField from '../components/ui/CompanyShareField';
import { canonicalNames, channelName, isChannel, nameKey, referrerOf } from '../lib/channels';
import { Booking, CustomerInfo } from '../types';
import {
  parseISO, addDays,
  endOfWeek, startOfMonth, endOfMonth,
  startOfQuarter, endOfQuarter, startOfYear, endOfYear,
} from 'date-fns';
import { askConfirm } from '../lib/dialog';
import NewBookingPayments, { newBookingPayments } from '../components/ui/NewBookingPayments';
import { blankRow, type DraftRow } from '../lib/paymentDraft';

type DatePreset = 'all' | 'week' | 'month' | 'quarter' | 'year' | 'custom';
const DATE_PRESETS: { key: DatePreset; label: string }[] = [
  { key: 'all',     label: 'All Time'     },
  { key: 'week',    label: 'This Week'    },
  { key: 'month',   label: 'This Month'   },
  { key: 'quarter', label: 'This Quarter' },
  { key: 'year',    label: 'This Year'    },
  { key: 'custom',  label: 'Custom'       },
];

/* ── Calendar setup ─────────────────────────────────────────── */
const localizer = dateFnsLocalizer({ format, parse, startOfWeek, getDay, locales: { 'en-US': enUS } });

type BookingStatus = 'Confirmed' | 'Ongoing' | 'Completed' | 'Cancelled';
const STATUS_TABS: (BookingStatus | 'All')[] = ['All', 'Confirmed', 'Ongoing', 'Completed', 'Cancelled'];

const STATUS_COLORS: Record<string, string> = {
  Confirmed: '#111114',
  Ongoing:   '#10B981',
  Completed: '#6B7280',
  Cancelled: '#EF4444',
};

const LOST_REASONS = [
  'No vehicle available',
  'Dates not available',
  'Budget mismatch',
  'Customer cancelled',
  'Found elsewhere',
  'Other',
];

// Marketing channels the customer can come through — these do NOT earn a referral fee.
// Only owner referrals or a named third party are paid a fee.

/** 'HH:mm' (24h) → '8:00 AM' for display; '' when unset/invalid. */
const fmt12 = (t?: string) => {
  if (!t || !/^\d{1,2}:\d{2}$/.test(t)) return '';
  const [hh, mm] = t.split(':').map(Number);
  const period = hh >= 12 ? 'PM' : 'AM';
  const h = hh % 12 || 12;
  return `${h}:${String(mm).padStart(2, '0')} ${period}`;
};

const isTimeStr = (t?: string) => !!t && /^\d{1,2}:\d{2}$/.test(t);

/** First day the vehicle is free again for a NEW hire: the return day itself
 *  when a return time is recorded (it comes back that day, e.g. 7am), otherwise
 *  the day after (it's out for the whole return day). */
const freeFromDay = (b: Booking) =>
  isTimeStr(b.endTime) ? b.endDate : addDays(parseISO(b.endDate), 1).toISOString().slice(0, 10);

/** Is a calendar day blocked by this booking? The vehicle is taken from the
 *  pickup day up to — but not including — the day it's free again. So a
 *  23 → 24 (with a return time) booking blocks the 23rd but leaves the 24th
 *  open for the next hire; the exact return/pickup times are then validated
 *  separately so a same-day handover only goes through if the hours fit. */
const dayBlocked = (b: Booking, d: string) => d >= b.startDate && d < freeFromDay(b);

const emptyForm = () => ({
  vehicleId: '',
  customerId: 'c_' + Math.random().toString(36).slice(2, 6),
  customerName: '',
  customerPhone: '',
  customerEmail: '',
  customerNIC: '',
  startDate: '',
  endDate: '',
  startTime: '',
  endTime: '',
  waiveExtraDay: false,
  rentalType: 'Daily' as RentalType,
  rentalUnits: undefined as number | undefined,
  unitRate: undefined as number | undefined,
  totalDays: 0,
  totalAmount: 0,
  estimatedAmount: 0,
  paidAmount: 0,
  status: 'Confirmed' as BookingStatus,
  referral: 'Direct',
  channel: '',
  companyShareType: undefined as Booking['companyShareType'],
  companyShareValue: undefined as number | undefined,
  companyShareMin: undefined as number | undefined,
  referralFeeType: 'fixed' as 'fixed' | 'percent',
  referralFeeValue: 0,
  notes: '',
  pickupLocation: '',
  dropLocation: '',
  driverId: '',
  customerInfo: {} as CustomerInfo,
  depositType: undefined as 'cash' | 'vehicle' | 'other' | undefined,
  depositVehicleModel: '',
  depositVehicleColor: '',
  depositVehicleNumber: '',
  depositAssetDescription: '',
  depositAmount: 0,
  depositReturned: 0,
  depositDeduction: 0,
  depositNotes: '',
  quotation: {
    startLocation: '',
    endLocation: '',
    stops: [] as string[],
    isRoundTrip: true,
    totalKm: 0,
  },
});

type GroupBy = 'none' | 'vehicle' | 'month' | 'year';
const GROUP_OPTIONS: { key: GroupBy; label: string }[] = [
  { key: 'none', label: 'None' }, { key: 'vehicle', label: 'Vehicle' }, { key: 'month', label: 'Month' }, { key: 'year', label: 'Year' },
];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export default function Bookings() {
  const { vehicles, bookings, drivers, owners, customers, addBooking, isVehicleAvailable, deleteBooking } = useStore();
  // A booking whose vehicle was deleted can't be started or completed — the admin can delete it instead
  const removeOrphan = async (b: Booking) => {
    if (await askConfirm(`Delete ${b.customerName}'s booking for good? Its vehicle no longer exists. This can't be undone.`)) deleteBooking(b.id);
  };
  const { currentUser, isAdmin, can } = useAuthStore();
  // team members: only what their abilities cover (owners and admins as before)
  const staffLogin = currentUser?.role === 'staff';
  // an owner doesn't see what their fixed-amount cars' rentals earn
  const om = useOwnerMoney();
  // an owner sees the company's customers as first name + initials, no phone (lib/ownerPrivacy)
  const cp = useCustomerPrivacy();
  const booksFrom = useBooksFrom();
  const mayPickup = !staffLogin || can('canHandoverPickup');
  const mayReturn = !staffLogin || can('canHandoverReturn');
  const mayCancel = !staffLogin || can('canBookCancel');
  const location = useLocation();

  const [tab,               setTab]               = useState<BookingStatus | 'All'>('All');
  const [refundOnly, setRefundOnly] = useState(false);   // only bookings where the customer paid more than the bill
  const [datePreset,        setDatePreset]        = useState<DatePreset>('all');
  // Extra filters + grouping (vehicle / month / year accordions)
  const [vehicleFilter, setVehicleFilter] = useState('');
  const [yearFilter,    setYearFilter]    = useState('');   // 'yyyy'
  const [monthFilter,   setMonthFilter]   = useState('');   // '01'…'12'
  const [priceMin,      setPriceMin]      = useState('');
  const [priceMax,      setPriceMax]      = useState('');
  const [groupBy, setGroupBy] = useState<GroupBy>(() => {
    try { return (localStorage.getItem('emrac-booking-group') as GroupBy) || 'none'; } catch { return 'none'; }
  });
  useEffect(() => { try { localStorage.setItem('emrac-booking-group', groupBy); } catch { /* private mode */ } }, [groupBy]);
  // Groups whose open/closed state differs from the default (only the first group starts open)
  const [toggledGroups, setToggledGroups] = useState<Set<string>>(new Set());
  useEffect(() => { setToggledGroups(new Set()); }, [groupBy]);
  // the order of the cards (and of the bookings inside each group) — kept between visits
  const [sortKey, setSortKey] = useState<SortKey>(() => { try { const v = localStorage.getItem('emrac-booking-sort') as SortKey; return SORT_OPTIONS.some((o) => o.key === v) ? v : 'booked'; } catch { return 'booked'; } });
  const [sortAsc, setSortAsc] = useState(() => { try { return localStorage.getItem('emrac-booking-sort-dir') === 'asc'; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem('emrac-booking-sort', sortKey); localStorage.setItem('emrac-booking-sort-dir', sortAsc ? 'asc' : 'desc'); } catch { /* private mode */ } }, [sortKey, sortAsc]);
  const [customFrom,        setCustomFrom]        = useState<Date | null>(null);
  const [customTo,          setCustomTo]          = useState<Date | null>(null);
  const [viewMode,          setViewMode]          = useState<'cards' | 'calendar'>('cards');
  const [cardLayout,        setCardLayout]        = useState<'grid' | 'rows'>(
    () => (localStorage.getItem('emrac-booking-layout') as 'grid' | 'rows') || 'grid',
  );
  useEffect(() => { localStorage.setItem('emrac-booking-layout', cardLayout); }, [cardLayout]);
  const [modal,             setModal]             = useState<'add' | 'view' | 'calculator' | null>(null);
  const [adminBookingOpen,  setAdminBookingOpen]  = useState(false);
  const [completedOpen,     setCompletedOpen]     = useState(true);
  const [availabilityOpen,  setAvailabilityOpen]  = useState(false);
  const [selected,     setSelected]     = useState<Booking | null>(null);
  const [editing,      setEditing]      = useState<Booking | null>(null);
  const [cancelling,   setCancelling]   = useState<Booking | null>(null);   // asks for a reason first
  const [handover,     setHandover]     = useState<{ booking: Booking; kind: 'pickup' | 'return' } | null>(null);
  const [form,         setForm]         = useState(emptyForm());
  const [availability, setAvailability] = useState<boolean | null>(null);
  const [error,        setError]        = useState('');
  /** New booking → Money taken: the advance / payments / deposit already received */
  const [payRows,      setPayRows]      = useState<DraftRow[]>([]);
  const [startWarn,       setStartWarn]       = useState('');
  const [endWarn,         setEndWarn]         = useState('');
  const [customerMode,    setCustomerMode]    = useState<'new' | 'existing'>('new');
  const [selectedCustomer, setSelectedCustomer] = useState('');
  const [referralCustom,   setReferralCustom]   = useState(false);
  // people who referred before but aren't owners (one spelling each), so they're picked, not retyped
  const thirdParties = useMemo(() => {
    const names = bookings.map((b) => referrerOf(b.referral)).filter((n): n is string => !!n);
    const fix = canonicalNames(names, owners);
    const ownerKeys = new Set(owners.map((o) => nameKey(o.name)));
    return [...new Set(names.map(fix))].filter((n) => !ownerKeys.has(nameKey(n))).sort();
  }, [bookings, owners]);
  // Daily price: standard (days × daily rent) or an agreed custom rate per day / total
  const STANDARD_PRICE = { mode: 'standard' as PriceMode, customRate: 0, customTotal: 0 };
  const [price, setPrice] = useState(STANDARD_PRICE);

  // Auto-open booking form when navigated from an inquiry conversion
  const fromInquiryId = useRef<string | undefined>(undefined);
  // the booking id issued by the e-Agreement (eag_allocate) — the database only accepts this booking with it
  const allocation = useRef<Allocation | undefined>(undefined);
  const policy = usePolicy();
  useEffect(() => { if (modal !== 'add') { fromInquiryId.current = undefined; allocation.current = undefined; } }, [modal]);
  useEffect(() => {
    const inq = (location.state as { fromInquiry?: {
      customerName: string; customerPhone: string; startDate: string; endDate: string; notes: string; vehicleId?: string;
      startTime?: string; endTime?: string; pickupLocation?: string; dropLocation?: string; customerEmail?: string; totalAmount?: number;
      // from the agreed booking terms (inquiry consultation)
      paidAmount?: number; depositAmount?: number; depositType?: 'cash' | 'vehicle' | 'other'; totalKm?: number;
      source?: string;   // the inquiry's referral: a channel or a person
      inquiryId?: string;  // set to Converted when this booking is saved
      allocation?: Allocation;
    } } | null)?.fromInquiry;
    if (!inq) return;
    fromInquiryId.current = inq.inquiryId;
    allocation.current = inq.allocation;
    const f = emptyForm();
    f.customerName  = inq.customerName  ?? '';
    f.customerPhone = inq.customerPhone ?? '';
    f.startDate     = inq.startDate     ?? '';
    f.endDate       = inq.endDate       ?? '';
    f.notes         = inq.notes         ?? '';
    if (inq.vehicleId)      f.vehicleId      = inq.vehicleId;
    if (inq.startTime)      f.startTime      = inq.startTime;
    if (inq.endTime)        f.endTime        = inq.endTime;
    if (inq.pickupLocation) f.pickupLocation = inq.pickupLocation;
    if (inq.dropLocation)   f.dropLocation   = inq.dropLocation;
    if (inq.customerEmail)  f.customerEmail  = inq.customerEmail;
    if (inq.totalAmount)    f.totalAmount    = inq.totalAmount;
    if (f.startDate && f.endDate && f.startDate <= f.endDate) f.totalDays = rentalDays(f.startDate, f.endDate, f.startTime, f.endTime, f.waiveExtraDay);
    setPrice(inq.totalAmount ? { mode: 'total', customRate: 0, customTotal: inq.totalAmount } : STANDARD_PRICE);
    // money the inquiry says was paid: an advance line, to check the date / method / reference before saving
    setPayRows(inq.paidAmount ? [{ ...blankRow(), kind: 'Advance', amount: inq.paidAmount }] : []);
    if (inq.depositAmount)  { f.depositAmount = inq.depositAmount; f.depositType = inq.depositType ?? 'cash'; }
    if (inq.totalKm)        f.quotation = { ...f.quotation, totalKm: inq.totalKm };
    // the inquiry's source: a channel (Website, WhatsApp…) or the person who referred them
    if (inq.source && isChannel(inq.source)) f.channel = channelName(inq.source)!;
    else if (referrerOf(inq.source)) f.referral = inq.source!.trim();
    setForm(f);
    setModal('add');
    setAvailability(null);
    setError('');
    // Clear navigation state so refreshing doesn't re-open the modal
    window.history.replaceState({}, '');
  }, [location.state]);

  // Deep-link from dashboard analytics: /bookings?status=Ongoing focuses that tab
  useEffect(() => {
    const status = new URLSearchParams(location.search).get('status');
    if (status && ['All', 'Confirmed', 'Ongoing', 'Completed', 'Cancelled'].includes(status)) {
      setTab(status as BookingStatus | 'All');
    }
    // /bookings?open=<id> opens that booking's details (e.g. from a breakdown incident)
    const open = new URLSearchParams(location.search).get('open');
    const b = open ? bookings.find((x) => x.id === open) : undefined;
    if (b) { setSelected(b); setModal('view'); }
  }, [location.search]); // eslint-disable-line react-hooks/exhaustive-deps

  // Owner sees only their vehicle bookings
  const myVehicleIds = currentUser?.role === 'owner'
    ? vehicles.filter((v) => v.ownerId === currentUser.ownerId).map((v) => v.id)
    : null;

  const navigate = useNavigate();
  const breakdownSwaps = useBreakdownStore((s) => s.swaps);
  const breakdownsReady = useBreakdownStore((s) => s.ready);
  useEffect(() => { if (!breakdownsReady) useBreakdownStore.getState().load(); }, [breakdownsReady]);

  const visibleBookings = myVehicleIds
    ? bookings.filter((b) => myVehicleIds.includes(b.vehicleId))
    : bookings;

  // Date window (filters on the booking's start date). Strings are yyyy-MM-dd so
  // lexicographic comparison is also chronological.
  const dateWindow = useMemo(() => {
    const now = new Date();
    const fmt = (d: Date) => format(d, 'yyyy-MM-dd');
    switch (datePreset) {
      case 'week':    return { from: fmt(startOfWeek(now, { weekStartsOn: 1 })), to: fmt(endOfWeek(now, { weekStartsOn: 1 })) };
      case 'month':   return { from: fmt(startOfMonth(now)),   to: fmt(endOfMonth(now))   };
      case 'quarter': return { from: fmt(startOfQuarter(now)), to: fmt(endOfQuarter(now)) };
      case 'year':    return { from: fmt(startOfYear(now)),    to: fmt(endOfYear(now))    };
      case 'custom':  return { from: customFrom ? fmt(customFrom) : null, to: customTo ? fmt(customTo) : null };
      default:        return null;
    }
  }, [datePreset, customFrom, customTo]);

  const inDateWindow = (b: Booking) => {
    if (!dateWindow) return true;
    if (dateWindow.from && b.startDate < dateWindow.from) return false;
    if (dateWindow.to   && b.startDate > dateWindow.to)   return false;
    return true;
  };
  const filtersActive = !!(vehicleFilter || yearFilter || monthFilter || priceMin || priceMax);
  const clearFilters = () => { setVehicleFilter(''); setYearFilter(''); setMonthFilter(''); setPriceMin(''); setPriceMax(''); };
  const matchesFilters = (b: Booking) => {
    if (vehicleFilter && b.vehicleId !== vehicleFilter) return false;
    if (yearFilter && !b.startDate?.startsWith(yearFilter)) return false;
    if (monthFilter && b.startDate?.slice(5, 7) !== monthFilter) return false;
    // a price filter never matches a booking whose amount the owner can't see (it would give the amount away)
    if ((priceMin || priceMax) && om.hides(b)) return false;
    const price = bookingBill(b);
    if (priceMin && price < Number(priceMin)) return false;
    if (priceMax && price > Number(priceMax)) return false;
    return true;
  };
  const dateScopedBookings = visibleBookings.filter(inDateWindow).filter(matchesFilters);
  const bookingYears = [...new Set(visibleBookings.map((b) => b.startDate?.slice(0, 4)).filter(Boolean))].sort().reverse();
  const toRefund = dateScopedBookings.filter((b) => !om.hides(b) && bookingOverpaid(b) > 0);
  const filtered = dateScopedBookings.filter((b) => (tab === 'All' || b.status === tab) && (!refundOnly || toRefund.includes(b)));
  const sorted   = sortBookings(filtered, sortKey, sortAsc, {
    vehicle: (b) => { const v = vehicles.find((x) => x.id === b.vehicleId); return v ? `${v.brand} ${v.model} ${v.vehicleNumber}` : ''; },
    // an owner never sorts by an amount they can't see (the order would give it away): those go last
    amount: (b) => (om.hides(b) ? undefined : bookingBill(b)), due: (b) => (om.hides(b) ? undefined : bookingDue(b)),
    customer: (b) => cp.name(b),
  });

  // Vehicles available to book — owner sees only their own
  const bookableVehicles = myVehicleIds
    ? vehicles.filter((v) => myVehicleIds.includes(v.id))
    : vehicles;

  // Only an owner referral or a named third party earns a fee — not Direct or a marketing source.
  const isPersonReferral = !!referrerOf(form.referral);

  // A vehicle's own owner can't be the referrer for their vehicle — they'd be
  // paying a referral fee to themselves. When that happens the booking is blocked
  // until the referral is changed to Direct.
  const bookedVehicleOwner = owners.find((o) => o.id === vehicles.find((v) => v.id === form.vehicleId)?.ownerId);
  const selfReferral = isPersonReferral && !!bookedVehicleOwner &&
    form.referral.trim().toLowerCase() === bookedVehicleOwner.name.trim().toLowerCase();

  const set = (field: string, value: unknown) => {
    if (field === 'vehicleId') setPrice(STANDARD_PRICE);
    setForm((f) => {
      const updated = { ...f, [field]: value };
      // Dates, times and the vehicle all affect both the billed duration and
      // availability — recompute on any of them. Times change the cost because
      // billing is by actual hours held (24h = 1 day), not inclusive calendar days.
      const affects = field === 'startDate' || field === 'endDate' || field === 'vehicleId'
        || field === 'startTime' || field === 'endTime' || field === 'waiveExtraDay';
      if (affects) {
        const { startDate: s, endDate: e, vehicleId: vid } = updated;
        // Hourly / monthly prices come from their own rate — only daily is days × the daily rent
        if (s && e && s <= e && updated.rentalType === 'Daily') {
          const days    = rentalDays(s, e, updated.startTime, updated.endTime, updated.waiveExtraDay);
          const vehicle = vehicles.find((v) => v.id === vid);
          updated.totalDays   = days;
          updated.totalAmount = days * (vehicle?.dailyRent ?? 0);
          recalcEstimate(updated);
        }
        if (s && e && vid) setAvailability(isVehicleAvailable(vid, s, e, undefined, updated.startTime, updated.endTime));
      }
      return updated;
    });
  };

  const setQ = (field: string, value: unknown) =>
    setForm((f) => {
      const q = { ...f.quotation, [field]: value };
      const updated = { ...f, quotation: q };
      recalcEstimate(updated);
      return updated;
    });

  const recalcEstimate = (f: ReturnType<typeof emptyForm>) => {
    const vehicle = vehicles.find((v) => v.id === f.vehicleId);
    if (!vehicle || !f.totalDays || !f.quotation.totalKm) return;
    const includedKm = (vehicle.includedKmPerDay ?? 100) * f.totalDays;
    const extraKm    = Math.max(0, f.quotation.totalKm - includedKm);
    const extraCost  = extraKm * (vehicle.extraKmRate ?? 50);
    f.estimatedAmount = f.totalAmount + extraCost;
  };

  const standardRate = vehicles.find((v) => v.id === form.vehicleId)?.dailyRent ?? 0;
  const dailyTotal = priceFor(price.mode, form.totalDays, standardRate, price.customRate, price.customTotal);
  useEffect(() => {
    if (form.rentalType !== 'Daily' || form.totalAmount === dailyTotal) return;
    setForm((f) => { const updated = { ...f, totalAmount: dailyTotal }; recalcEstimate(updated); return updated; });
  }, [dailyTotal, form.rentalType, form.totalAmount]); // eslint-disable-line react-hooks/exhaustive-deps

  // Hourly / monthly / type change from RentalPeriodFields — merge it and re-check availability
  const applyPeriod = (patch: Partial<PeriodValue>) => setForm((f) => {
    const updated = { ...f, ...patch } as typeof f;
    if (updated.rentalType !== 'Daily') recalcEstimate(updated);
    const { startDate: s, endDate: e, vehicleId: vid } = updated;
    if (s && e && vid && s <= e) setAvailability(isVehicleAvailable(vid, s, e, undefined, updated.startTime, updated.endTime));
    return updated;
  });

  // Returns true if this date is NOT blocked by an existing booking for the selected vehicle
  const isDateAvailable = (date: Date): boolean => {
    if (!form.vehicleId) return true;
    const dateStr = format(date, 'yyyy-MM-dd');
    return !bookings.some(
      (b) => b.vehicleId === form.vehicleId &&
             blocksAvailability(b) &&
             dayBlocked(b, dateStr)
    );
  };

  const handleStartDate = (date: Date | null) => {
    if (!date) return;
    const dateStr = format(date, 'yyyy-MM-dd');
    if (!isDateAvailable(date)) {
      setStartWarn('This date is not available — vehicle is already booked on this day.');
    } else {
      setStartWarn('');
    }
    set('startDate', dateStr);
    setEndWarn('');
  };

  const handleEndDate = (date: Date | null) => {
    if (!date) return;
    const dateStr = format(date, 'yyyy-MM-dd');
    if (!isDateAvailable(date)) {
      setEndWarn('This date is not available — vehicle is already booked on this day.');
    } else {
      setEndWarn('');
    }
    set('endDate', dateStr);
  };

  const openAdd = (startDate = '') => {
    const f = emptyForm();
    setPrice(STANDARD_PRICE);
    if (startDate) { f.startDate = startDate; f.endDate = startDate; }
    setForm(f);
    setPayRows([]);
    setModal('add');
    setAvailability(null);
    setError('');
    setStartWarn('');
    setEndWarn('');
    setCustomerMode('new');
    setSelectedCustomer('');
    setReferralCustom(false);
  };

  const handleCreate = () => {
    setError('');
    if (!form.vehicleId || !form.customerName || !form.startDate || !form.endDate) {
      setError('Please fill in all required fields.');
      return;
    }
    if (form.rentalType !== 'Daily' && !((form.rentalUnits ?? 0) > 0 && (form.unitRate ?? 0) > 0)) {
      setError(`Enter the number of ${form.rentalType === 'Hourly' ? 'hours' : 'months'} and the rate.`);
      return;
    }
    if (form.rentalType === 'Daily' && price.mode !== 'standard' && !(dailyTotal > 0)) {
      setError('Enter the custom rental amount, or switch back to the standard price.');
      return;
    }
    if (!isVehicleAvailable(form.vehicleId, form.startDate, form.endDate, undefined, form.startTime, form.endTime)) {
      setError('Vehicle is not available for the selected dates and times.');
      return;
    }
    if (selfReferral) {
      setError(`${bookedVehicleOwner!.name} owns this vehicle and can't be its own referrer. Change the referral to Direct to continue.`);
      return;
    }
    if (!form.channel) {
      setError('Choose how the customer found us (walk-in, WhatsApp, Facebook…).');
      return;
    }
    // the booking e-Agreement: after go-live a booking needs its allocation, and must be exactly what the customer accepted
    const ticket = allocation.current;
    if (ticket) {
      const same = form.vehicleId === ticket.vehicle_id && form.startDate === ticket.start_date && form.endDate === ticket.end_date
        && (form.startTime || '00:00') === ticket.start_time && (form.endTime || '23:59') === ticket.end_time
        && Math.round(form.totalAmount) === Math.round(ticket.total);
      if (!same) {
        setError(`This booking must match the accepted e-Agreement: the same car, ${ticket.start_date} ${ticket.start_time} → ${ticket.end_date} ${ticket.end_time}, total Rs ${Math.round(ticket.total).toLocaleString('en-LK')}. For other terms, send a revised quotation first.`);
        return;
      }
    } else if (policy && gateOn(policy)) {
      setError('New bookings now go through the booking e-Agreement: open the inquiry and use its e-Agreement panel (or ask for a gate exemption on the e-Agreements page).');
      return;
    }
    // the money already taken: each line into the payment log, and the booking's totals from them
    const taken = newBookingPayments(payRows, useAuthStore.getState().currentUser?.name ?? 'Staff');
    if (taken.error) { setError(taken.error); return; }
    if (taken.depositIn > 0 && form.depositType && form.depositType !== 'cash') {
      setError('The deposit is a vehicle / an item — remove the cash security deposit line, or set the deposit to Cash.');
      return;
    }
    const { depositVehicleModel, depositVehicleColor, depositVehicleNumber, ...formData } = form;
    const bookingData = {
      ...formData,
      payments: taken.payments, paidAmount: taken.paidAmount, advanceAmount: taken.advanceAmount,
      ...(taken.paymentMethod ? { paymentMethod: taken.paymentMethod } : {}),
      // a cash deposit counts as held only when a line says it was received; otherwise it's taken at the handover
      ...(taken.depositIn > 0 ? { depositType: 'cash' as const, depositAmount: taken.depositIn } : form.depositType === 'cash' ? { depositAmount: 0 } : {}),
    };
    // Record an agreed price next to the standard one, so the difference is explained later
    const standardTotal = form.totalDays * standardRate;
    const priceNote = form.rentalType === 'Daily' && price.mode !== 'standard' && dailyTotal !== standardTotal
      ? [{ at: new Date().toISOString(), by: useAuthStore.getState().currentUser?.name ?? 'Staff', type: 'Note' as const,
           text: `Custom price Rs ${dailyTotal.toLocaleString('en-LK')} (${price.mode === 'perDay' ? `Rs ${price.customRate.toLocaleString('en-LK')} / day` : 'agreed total'}) — standard was Rs ${standardTotal.toLocaleString('en-LK')} (${form.totalDays} days × Rs ${standardRate.toLocaleString('en-LK')})` }]
      : [];
    const inquiryId = fromInquiryId.current;
    const receiptVehicle = vehicles.find((v) => v.id === form.vehicleId);
    const receiptDriver  = drivers.find((d) => d.id === form.driverId) ?? undefined;
    addBooking({
      ...bookingData,
      ...(priceNote.length ? { activity: priceNote } : {}),
      // how the rent was set, for the bill: standard daily rate, an agreed rate per day, or an agreed total
      ...(form.rentalType === 'Daily' ? { priceMode: price.mode, standardRate } : {}),
      depositAssetDescription: form.depositType === 'vehicle'
        ? [depositVehicleModel, depositVehicleColor, depositVehicleNumber].filter(Boolean).join(' | ')
        : form.depositAssetDescription,
    }, {
      id: ticket?.booking_id,
      // only once the database has the booking: the inquiry is converted and the receipt goes out
      onSaved: (bookingId) => {
        if (inquiryId) useStore.getState().updateInquiry(inquiryId, { status: 'Converted', stage: 'BOOKED' });
        const newBooking = useStore.getState().bookings.find((b) => b.id === bookingId);
        if (newBooking) sendBookingReceipt(newBooking, receiptVehicle, receiptDriver).catch(console.error);
      },
    });
    fromInquiryId.current = undefined;
    allocation.current = undefined;
    setModal(null);
    setForm(emptyForm());
    setPayRows([]);
    setAvailability(null);
  };

  // Vehicle availability status — computed safely outside the render tree
  const vehicleStatus = useMemo(() => {
    if (!form.vehicleId) return null;
    try {
      const today = new Date().toISOString().slice(0, 10);
      const vBookings = bookings
        .filter((b) => b.vehicleId === form.vehicleId && blocksAvailability(b))
        .sort((a, b) => (a.startDate ?? '').localeCompare(b.startDate ?? ''));

      const currentHire   = vBookings.find((b) => b.startDate && b.endDate && b.startDate <= today && b.endDate >= today);
      const upcomingHires = vBookings.filter((b) => b.startDate && b.startDate > today);

      // Chain-walk to find first truly free date
      let nextFree = today;
      let iterations = 0;
      let changed = true;
      while (changed && iterations++ < 200) {
        changed = false;
        for (const b of vBookings) {
          if (b.startDate && b.endDate && b.startDate <= nextFree && nextFree < freeFromDay(b)) {
            nextFree = freeFromDay(b);
            changed = true;
            break;
          }
        }
      }

      return { currentHire, upcomingHires, nextFree };
    } catch {
      return null;
    }
  }, [form.vehicleId, bookings]);

  // Calendar events: bookings, plus days a car was out as a breakdown replacement (those are not
  // bookings of that car — they live in breakdown_vehicle_swaps)
  const swapCar = (w: BdSwap) => vehicles.find((v) => v.id === w.replacementVehicleId);
  const calEvents: { id: string; title: string; start: Date; end: Date; resource: Booking | BdSwap }[] = [
    ...visibleBookings
      .filter((b) => b.status !== 'Cancelled')
      .map((b) => ({
        id:    b.id,
        title: `${vehicles.find((v) => v.id === b.vehicleId)?.brand ?? ''} — ${cp.name(b)}`,
        start: new Date(b.startDate),
        end:   new Date(b.endDate),
        resource: b,
      })),
    ...breakdownSwaps
      .filter((w) => w.source === 'fleet' && (!myVehicleIds || myVehicleIds.includes(w.replacementVehicleId ?? '')))
      .map((w) => {
        const car = swapCar(w);
        const until = w.backAt ?? bookings.find((b) => b.id === w.bookingId)?.endDate ?? new Date().toISOString();
        return {
          id: `swap-${w.id}`,
          title: `${car?.vehicleNumber ?? 'Car'} — breakdown replacement${w.status === 'active' ? ' (out now)' : ''}`,
          start: new Date(w.outAt),
          end: new Date(until),
          resource: w,
        };
      }),
  ];
  const isSwap = (r: Booking | BdSwap): r is BdSwap => 'outAt' in r;

  const eventStyleGetter = (ev: typeof calEvents[0]) => ({
    style: {
      backgroundColor: isSwap(ev.resource) ? '#6D28D9' : STATUS_COLORS[ev.resource.status] ?? '#111114',
      borderRadius: 6,
      border: 'none',
      fontSize: 11,
      padding: '2px 6px',
    },
  });

  const onSelectSlot = useCallback((slot: SlotInfo) => {
    if (!can('canBookCreate') && !isAdmin()) return;
    const d = format(slot.start, 'yyyy-MM-dd');
    openAdd(d);
  }, [can, isAdmin]);

  return (
    <div>
      <Header title="Bookings" subtitle="Manage all vehicle reservations" />

      {/* Tabs + view toggle + Add */}
      <div className="flex flex-col min-[1500px]:flex-row min-[1500px]:items-center justify-between mb-5 gap-3">
        <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-4 px-4 py-1 -my-1 md:mx-0 md:px-0">
          {STATUS_TABS.map((s) => (
            <button
              key={s}
              onClick={() => setTab(s)}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-colors flex-shrink-0 ${
                tab === s ? 'bg-navy-700 text-white' : 'bg-white text-navy-500 hover:bg-navy-50 shadow-card'
              }`}
            >
              {s}
              {s !== 'All' && (
                <span className="ml-1.5 opacity-70">{dateScopedBookings.filter((b) => b.status === s).length}</span>
              )}
            </button>
          ))}
          {(toRefund.length > 0 || refundOnly) && (
            <button type="button" onClick={() => setRefundOnly((x) => !x)} aria-pressed={refundOnly}
                    title="Customers who paid more than the bill — give it back and record it as a Refund in the booking's Payments"
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors flex-shrink-0 ${refundOnly ? 'bg-violet-700 text-white' : 'bg-violet-50 text-violet-800 hover:bg-violet-100'}`}>
              To refund <span className="ml-1 opacity-80">{toRefund.length} · Rs {toRefund.reduce((s, b) => s + bookingOverpaid(b), 0).toLocaleString()}</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar -mx-4 px-4 py-1 -my-1 [&>*]:flex-shrink-0 md:mx-0 md:px-0 md:flex-wrap md:overflow-visible [&>button]:whitespace-nowrap">
          {/* View toggle */}
          <div className="flex bg-navy-50 rounded-xl p-0.5 gap-0.5">
            <button
              onClick={() => setViewMode('cards')}
              className={`w-8 h-8 rounded-[10px] flex items-center justify-center transition-all ${
                viewMode === 'cards' ? 'bg-white shadow-sm text-navy-700' : 'text-navy-400'
              }`}
              title="Card view"
            >
              <List size={15} />
            </button>
            <button
              onClick={() => setViewMode('calendar')}
              className={`w-8 h-8 rounded-[10px] flex items-center justify-center transition-all ${
                viewMode === 'calendar' ? 'bg-white shadow-sm text-navy-700' : 'text-navy-400'
              }`}
              title="Calendar view"
            >
              <CalendarDays size={15} />
            </button>
          </div>

          {/* Layout toggle: compact grid (columns) vs full-width rows */}
          {viewMode === 'cards' && (
            <div className="flex bg-navy-50 rounded-xl p-0.5 gap-0.5">
              <button
                onClick={() => setCardLayout('grid')}
                className={`w-8 h-8 rounded-[10px] flex items-center justify-center transition-all ${
                  cardLayout === 'grid' ? 'bg-white shadow-sm text-navy-700' : 'text-navy-400'
                }`}
                title="Grid view (columns)"
              >
                <LayoutGrid size={15} />
              </button>
              <button
                onClick={() => setCardLayout('rows')}
                className={`w-8 h-8 rounded-[10px] flex items-center justify-center transition-all ${
                  cardLayout === 'rows' ? 'bg-white shadow-sm text-navy-700' : 'text-navy-400'
                }`}
                title="Row view (full width)"
              >
                <Rows3 size={15} />
              </button>
            </div>
          )}

          <button
            onClick={() => setAvailabilityOpen(true)}
            className="btn-secondary flex items-center gap-2"
          >
            <SearchIcon size={15} /> Check Availability
          </button>
          {(isAdmin() || can('canBookCreate')) && (
            <button
              onClick={() => openAdd()}
              className="btn-primary flex items-center gap-2"
            >
              <Plus size={15} /> New Booking
            </button>
          )}
          {isAdmin() && (
            <button
              onClick={() => setAdminBookingOpen(true)}
              className="btn-secondary flex items-center gap-2 border-amber-300 text-amber-700 hover:bg-amber-50"
              title="Enter a booking on behalf of an owner"
            >
              <ClipboardEdit size={15} /> Owner Entry
            </button>
          )}
        </div>
      </div>

      {/* ── Date period filter ── */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar -mx-4 px-4 py-1 -my-1 [&>*]:flex-shrink-0 md:mx-0 md:px-0 md:flex-wrap md:overflow-visible mb-5">
        <span className="text-xs text-navy-400 font-medium flex items-center gap-1 flex-shrink-0">
          <CalendarDays size={13} /> Period:
        </span>
        {DATE_PRESETS.map(({ key, label }) => (
          <button
            key={key}
            onClick={() => setDatePreset(key)}
            className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors flex-shrink-0 whitespace-nowrap ${
              datePreset === key ? 'bg-navy-700 text-white' : 'bg-white text-navy-500 hover:bg-navy-50 shadow-card'
            }`}
          >
            {label}
          </button>
        ))}

        {datePreset === 'custom' && (
          <div className="flex items-center gap-2 flex-shrink-0">
            <DatePicker
              selected={customFrom}
              onChange={setCustomFrom}
              selectsStart
              startDate={customFrom}
              endDate={customTo}
              dateFormat="yyyy-MM-dd"
              placeholderText="From"
              className="input !py-1.5 !w-36 text-xs"
              calendarClassName="emrac-datepicker"
                portalId="emrac-datepicker-portal"
              showMonthDropdown
              showYearDropdown
              dropdownMode="select"
              isClearable
            />
            <span className="text-navy-300 text-xs">→</span>
            <DatePicker
              selected={customTo}
              onChange={setCustomTo}
              selectsEnd
              startDate={customFrom}
              endDate={customTo}
              minDate={customFrom ?? undefined}
              dateFormat="yyyy-MM-dd"
              placeholderText="To"
              className="input !py-1.5 !w-36 text-xs"
              calendarClassName="emrac-datepicker"
                portalId="emrac-datepicker-portal"
              showMonthDropdown
              showYearDropdown
              dropdownMode="select"
              isClearable
            />
          </div>
        )}

        {datePreset !== 'all' && (
          <span className="text-xs text-navy-400 flex-shrink-0 ml-auto whitespace-nowrap">
            {filtered.length} {filtered.length === 1 ? 'booking' : 'bookings'}
            {dateWindow?.from && dateWindow?.to && (
              <span className="text-navy-300"> · {dateWindow.from} → {dateWindow.to}</span>
            )}
          </span>
        )}
      </div>

      {/* ── Filters + group by ── */}
      <div className="flex flex-col gap-2 mb-5 md:flex-row md:flex-wrap md:items-center">
        <div className="flex items-center gap-2 md:contents">
        <span className="text-xs text-navy-400 font-medium flex items-center gap-1 flex-shrink-0">
          <SlidersHorizontal size={13} /> Filter:
        </span>
        <div className="flex-1 min-w-0 md:flex-none md:w-60">
          <Select searchable searchPlaceholder="Search model or number…" value={vehicleFilter} onChange={setVehicleFilter} placeholder="All vehicles" nullable className="[&>button]:!py-1.5 [&>button]:text-xs"
            options={bookableVehicles
              .map((v) => ({ v, n: visibleBookings.filter((b) => b.vehicleId === v.id).length }))
              .filter((x) => x.n > 0)
              .sort((a, b) => `${a.v.brand} ${a.v.model}`.localeCompare(`${b.v.brand} ${b.v.model}`))
              .map(({ v, n }) => ({ value: v.id, label: `${v.brand} ${v.model}`, sub: `${v.vehicleNumber} · ${n} booking${n === 1 ? '' : 's'}` }))} />
        </div>
        </div>
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar -mx-4 px-4 py-1 -my-1 [&>*]:flex-shrink-0 md:contents">
        <select className="input !py-1.5 !w-auto text-xs" value={yearFilter} onChange={(e) => setYearFilter(e.target.value)} aria-label="Year">
          <option value="">All years</option>
          {bookingYears.map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        <select className="input !py-1.5 !w-auto text-xs" value={monthFilter} onChange={(e) => setMonthFilter(e.target.value)} aria-label="Month">
          <option value="">All months</option>
          {MONTHS.map((m, i) => <option key={m} value={String(i + 1).padStart(2, '0')}>{m}</option>)}
        </select>
        <div className="flex items-center gap-1">
          <input className="input !py-1.5 !w-28 text-xs" inputMode="numeric" placeholder="Min Rs" value={priceMin}
                 onChange={(e) => setPriceMin(e.target.value.replace(/[^\d]/g, ''))} aria-label="Minimum price" />
          <span className="text-navy-300 text-xs">–</span>
          <input className="input !py-1.5 !w-28 text-xs" inputMode="numeric" placeholder="Max Rs" value={priceMax}
                 onChange={(e) => setPriceMax(e.target.value.replace(/[^\d]/g, ''))} aria-label="Maximum price" />
        </div>
        {filtersActive && (
          <button onClick={clearFilters} className="flex items-center gap-1 text-xs font-medium text-red-500 hover:text-red-700 px-2 py-1">
            <X size={12} /> Clear
          </button>
        )}

        <div className="flex items-center gap-1.5 md:ml-auto">
          <span className="text-xs text-navy-400 font-medium flex items-center gap-1 whitespace-nowrap"><ArrowDownUp size={13} /> Sort:</span>
          <select className="input !py-1.5 !w-auto text-xs" value={sortKey} onChange={(e) => { const k = e.target.value as SortKey; setSortKey(k); setSortAsc(SORT_OPTIONS.find((o) => o.key === k)?.asc ?? false); }} aria-label="Sort bookings by">
            {SORT_OPTIONS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
          </select>
          <button type="button" onClick={() => setSortAsc((x) => !x)} title={sortAsc ? SORT_OPTIONS.find((o) => o.key === sortKey)?.ascText : SORT_OPTIONS.find((o) => o.key === sortKey)?.descText}
                  className="inline-flex items-center gap-1 rounded-lg border border-navy-100 bg-white px-2 py-1.5 text-xs font-medium text-navy-600 hover:border-navy-200 whitespace-nowrap">
            {sortAsc ? <ArrowUp size={12} /> : <ArrowDown size={12} />}{sortAsc ? SORT_OPTIONS.find((o) => o.key === sortKey)?.ascText : SORT_OPTIONS.find((o) => o.key === sortKey)?.descText}
          </button>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-navy-400 font-medium flex items-center gap-1 whitespace-nowrap"><Layers size={13} /> Group by:</span>
          <div className="flex bg-navy-50 rounded-xl p-0.5 gap-0.5">
            {GROUP_OPTIONS.map(({ key, label }) => (
              <button key={key} onClick={() => setGroupBy(key)}
                      className={`px-2.5 py-1 rounded-[10px] text-xs font-medium transition-all ${groupBy === key ? 'bg-white shadow-sm text-navy-800' : 'text-navy-400 hover:text-navy-700'}`}>
                {label}
              </button>
            ))}
          </div>
        </div>
        </div>
      </div>

      {/* ── Calendar View ── */}
      {viewMode === 'calendar' && (
        <div className="card" style={{ height: 620 }}>
          <style>{`
            /* ── Toolbar ──────────────────────────────── */
            .rbc-toolbar { margin-bottom: 16px; flex-wrap: wrap; gap: 8px; }
            .rbc-toolbar-label { font-size: 15px; font-weight: 700; color: #111114; }
            .rbc-btn-group { display: flex; gap: 4px; }
            .rbc-btn-group button {
              font-size: 12px; border-radius: 8px !important; border: 1px solid #F4F4F5 !important;
              color: #111114; padding: 5px 13px; background: #fff; font-weight: 500;
              transition: background 0.15s, color 0.15s;
            }
            .rbc-btn-group button:hover { background: #F4F4F5; }
            .rbc-btn-group button.rbc-active {
              background: #111114 !important; color: #fff !important;
              border-color: #111114 !important;
              box-shadow: 0 2px 8px rgba(17,17,20,0.25);
            }
            /* ── Month grid ───────────────────────────── */
            .rbc-month-view { border: 1px solid #F4F4F5; border-radius: 12px; overflow: hidden; }
            .rbc-month-row { border-color: #F4F4F5; }
            .rbc-day-bg + .rbc-day-bg { border-color: #F4F4F5; }
            .rbc-header {
              font-size: 11px; font-weight: 600; color: #71717A; letter-spacing: 0.04em;
              padding: 8px 0; background: #FAFAFA; border-bottom: 1px solid #F4F4F5 !important;
              text-transform: uppercase;
            }
            .rbc-header + .rbc-header { border-color: #F4F4F5; }
            .rbc-off-range-bg { background: #FAFAFA; }
            .rbc-today { background: rgba(75,123,229,0.04) !important; }
            .rbc-date-cell { padding: 5px 8px; }
            .rbc-date-cell > a { font-size: 12px; color: #111114; font-weight: 500; }
            .rbc-date-cell.rbc-off-range > a { color: #C4C4CC; }
            .rbc-date-cell.rbc-now > a { color: #E11D2A; font-weight: 700; }
            /* ── Events ───────────────────────────────── */
            .rbc-event {
              cursor: pointer; font-size: 11px; font-weight: 500;
              border: none !important; padding: 2px 7px !important;
            }
            .rbc-event:focus { outline: none; }
            .rbc-event-label { font-size: 10px; opacity: 0.85; }
            .rbc-show-more { font-size: 11px; color: #E11D2A; font-weight: 600; padding: 1px 6px; }
            /* ── Week / Day ───────────────────────────── */
            .rbc-time-view { border: 1px solid #F4F4F5; border-radius: 12px; overflow: hidden; }
            .rbc-time-header { border-color: #F4F4F5; background: #FAFAFA; }
            .rbc-time-header-content { border-color: #F4F4F5; }
            .rbc-timeslot-group { border-color: #F4F4F5; }
            .rbc-time-slot { font-size: 10px; color: #A1A1AA; }
            .rbc-current-time-indicator { background: #E11D2A; height: 2px; }
            .rbc-slot-selection { background: rgba(75,123,229,0.12) !important; }
            /* ── Agenda ───────────────────────────────── */
            .rbc-agenda-view table { border: none; }
            .rbc-agenda-date-cell, .rbc-agenda-time-cell { font-size: 12px; color: #71717A; }
            .rbc-agenda-event-cell { font-size: 12px; }
          `}</style>
          <Calendar
            localizer={localizer}
            events={calEvents}
            startAccessor="start"
            endAccessor="end"
            style={{ height: '100%' }}
            eventPropGetter={eventStyleGetter}
            onSelectEvent={(ev) => {
              const r = (ev as typeof calEvents[0]).resource;
              if (!isSwap(r)) { setSelected(r); setModal('view'); return; }
              if (isAdmin() || (staffLogin && can('canManageBreakdowns'))) { navigate(`/breakdowns/${r.incidentId}`); return; }
              const car = swapCar(r);
              const days = r.days ? `${r.days} day${r.days === 1 ? '' : 's'}` : 'still out';
              toast.info(`${car?.vehicleNumber ?? 'Your car'} — breakdown replacement`,
                `Given to a customer whose car broke down: ${new Date(r.outAt).toLocaleDateString('en-GB')} to ${r.backAt ? new Date(r.backAt).toLocaleDateString('en-GB') : 'now'} (${days}). Your payout for it is under Commissions.`);
            }}
            onSelectSlot={onSelectSlot}
            selectable
            popup
          />
        </div>
      )}

      {/* ── Cards View ── */}
      {viewMode === 'cards' && (() => {
        const activeList    = sorted.filter((b) => b.status !== 'Completed');
        const completedList = sorted.filter((b) => b.status === 'Completed');

        const cardProps = (b: Booking) => {
          const vehicle = vehicles.find((v) => v.id === b.vehicleId);
          return {
            booking: b,
            vehicle,
            owner: owners.find((o) => o.id === vehicle?.ownerId),
            onOpen: () => { setSelected(b); setModal('view'); },
            onStart: mayPickup ? () => setHandover({ booking: b, kind: 'pickup' }) : undefined,
            onComplete: mayReturn ? () => setHandover({ booking: b, kind: 'return' }) : undefined,
            onCancel: mayCancel ? () => setCancelling(b) : undefined,
            onRemove: isAdmin() ? () => removeOrphan(b) : undefined,
          };
        };
        const renderGridCard = (b: Booking) => <BookingCard key={b.id} {...cardProps(b)} />;
        const renderRowCard  = (b: Booking) => <BookingRow key={b.id} {...cardProps(b)} />;

        const renderCompactCard = (b: Booking) => {
          const vehicle = vehicles.find((v) => v.id === b.vehicleId);
          const due = bookingDue(b);
          const short = (d: string) => { const t = parseISO(d); return isNaN(t.getTime()) ? d : format(t, 'd MMM'); };
          return (
            <div
              key={b.id}
              className={`${beforeBooks(b.createdAt, booksFrom) ? 'bg-navy-100/70 grayscale-[60%] opacity-70 hover:opacity-100' : 'bg-white'} rounded-xl border border-navy-100 px-3 py-2.5 hover:border-navy-200 hover:shadow-card-hover transition-all cursor-pointer`}
              onClick={() => { setSelected(b); setModal('view'); }}
            >
              <div className="flex items-start justify-between gap-1">
                <p className="text-xs font-bold text-navy-800 truncate">{cp.name(b)}</p>
                <MissingChip b={b} compact />
              </div>
              <p className="text-[10px] text-navy-400 truncate">{vehicle?.brand} {vehicle?.model} · {vehicle?.vehicleNumber}</p>
              <p className="text-[10px] text-navy-500 truncate mt-1">{short(b.startDate)} → {short(b.endDate)} · {durationLabel(b)}</p>
              {om.hides(b) ? <p className="mt-1.5 text-[10px] font-semibold text-violet-700" title={om.why(b)}>{om.label(b)}</p> : (
              <div className="flex items-center justify-between mt-1.5">
                <span className="text-xs font-bold text-navy-800">Rs {bookingBill(b).toLocaleString()}</span>
                {due > 0
                  ? <span className="text-[10px] font-semibold text-red-500">Rs {due.toLocaleString()} due</span>
                  : bookingOverpaid(b) > 0 ? <span className="text-[10px] font-semibold text-violet-700">Rs {bookingOverpaid(b).toLocaleString()} to refund</span>
                  : <span className="text-[10px] font-semibold text-emerald-600">Paid</span>}
              </div>)}
            </div>
          );
        };

        const isGrid       = cardLayout === 'grid';
        const renderCard   = isGrid ? renderGridCard : renderRowCard;
        const listClass    = isGrid ? 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 min-[1900px]:grid-cols-4 gap-3' : 'space-y-3';

        if (sorted.length === 0) {
          return (
            <div className="text-center py-16 text-navy-400 text-sm">
              {filtersActive ? <>No bookings match these filters. <button onClick={clearFilters} className="text-red-500 font-semibold hover:underline">Clear filters</button></> : 'No bookings found.'}
            </div>
          );
        }

        /* Grouped by vehicle / month / year — each group is an accordion with its own totals */
        if (groupBy !== 'none') {
          const keyOf = (b: Booking) => groupBy === 'vehicle' ? b.vehicleId : groupBy === 'month' ? b.startDate.slice(0, 7) : b.startDate.slice(0, 4);
          const map = new Map<string, Booking[]>();
          sorted.forEach((b) => { const k = keyOf(b); map.set(k, [...(map.get(k) ?? []), b]); });
          const groups = [...map.entries()].map(([key, list]) => ({
            key,
            list: sortKey === 'booked' && !sortAsc ? [...list].sort((a, b) => b.startDate.localeCompare(a.startDate)) : list,
            vehicle: groupBy === 'vehicle' ? vehicles.find((v) => v.id === key) : undefined,
          }));
          if (groupBy === 'vehicle') groups.sort((a, b) => b.list.length - a.list.length || `${a.vehicle?.brand} ${a.vehicle?.model}`.localeCompare(`${b.vehicle?.brand} ${b.vehicle?.model}`));
          else groups.sort((a, b) => b.key.localeCompare(a.key));
          const first = groups[0]?.key;
          const isOpen = (k: string) => (k === first) !== toggledGroups.has(k);
          const toggle = (k: string) => setToggledGroups((st) => { const n = new Set(st); if (n.has(k)) n.delete(k); else n.add(k); return n; });
          const label = (g: typeof groups[0]) =>
            groupBy === 'vehicle' ? (g.vehicle ? `${g.vehicle.brand} ${g.vehicle.model}` : 'Vehicle removed')
              : groupBy === 'month' ? format(parseISO(`${g.key}-01`), 'MMMM yyyy')
              : g.key;

          return (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-xs text-navy-400 px-1">
                <span>{groups.length} {groupBy === 'vehicle' ? 'vehicles' : groupBy === 'month' ? 'months' : 'years'} · {sorted.length} bookings</span>
                <span className="flex gap-3">
                  <button className="font-medium hover:text-navy-700" onClick={() => setToggledGroups(new Set(groups.map((g) => g.key).filter((k) => k !== first)))}>Expand all</button>
                  <button className="font-medium hover:text-navy-700" onClick={() => setToggledGroups(new Set(first ? [first] : []))}>Collapse all</button>
                </span>
              </div>
              {groups.map((g) => {
                const open = isOpen(g.key);
                const live = g.list.filter((b) => b.status !== 'Cancelled' && !om.hides(b));
                const allFixed = g.list.length > 0 && g.list.every((b) => om.hides(b));
                const total = live.reduce((sum, b) => sum + bookingBill(b), 0);
                const due = live.reduce((sum, b) => sum + bookingDue(b), 0);
                const ongoing = g.list.filter((b) => b.status === 'Ongoing').length;
                const upcoming = g.list.filter((b) => b.status === 'Confirmed').length;
                return (
                  <section key={g.key} className="bg-white rounded-2xl border border-navy-100 overflow-hidden">
                    <button onClick={() => toggle(g.key)} aria-expanded={open}
                            className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-navy-50/50 transition-colors">
                      {groupBy === 'vehicle' ? (
                        <div className="w-11 h-8 rounded-lg overflow-hidden bg-navy-50 flex-shrink-0 flex items-center justify-center">
                          {g.vehicle ? (
                            <VehicleImage brand={g.vehicle.brand} model={g.vehicle.model} color={g.vehicle.color} imageUrl={g.vehicle.imageUrl}
                                          bodyColor={vehicleBodyColor(g.vehicle.color)} className="w-full h-full" />
                          ) : <Car size={16} className="text-navy-300" />}
                        </div>
                      ) : (
                        <span className="w-9 h-9 rounded-xl bg-navy-50 text-navy-500 flex items-center justify-center flex-shrink-0"><CalendarDays size={16} /></span>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-navy-800 truncate">
                          {label(g)}
                          {g.vehicle && <span className="ml-1.5 font-mono text-[10px] font-medium text-navy-400">{g.vehicle.vehicleNumber}</span>}
                        </p>
                        <p className="text-[11px] text-navy-400">
                          {g.list.length} booking{g.list.length === 1 ? '' : 's'}
                          {ongoing > 0 && <span className="text-emerald-600 font-semibold"> · {ongoing} on rent</span>}
                          {upcoming > 0 && <span className="text-sky-600 font-semibold"> · {upcoming} upcoming</span>}
                        </p>
                      </div>
                      <div className="text-right flex-shrink-0">
                        {allFixed ? <p className="text-[11px] font-semibold text-violet-700">{om.amountsOff ? HIDDEN_AMOUNT : FIXED_LABEL}</p> : <>
                        <p className="text-sm font-bold text-navy-900">Rs {total.toLocaleString()}</p>
                        <p className={`text-[11px] font-semibold ${due > 0 ? 'text-red-500' : 'text-emerald-600'}`}>{due > 0 ? `Rs ${due.toLocaleString()} due` : 'All paid'}</p>
                        </>}
                      </div>
                      <ChevronDown size={16} className={`text-navy-400 transition-transform duration-200 flex-shrink-0 ${open ? 'rotate-180' : ''}`} />
                    </button>
                    {open && (
                      <div className="px-3 pb-3 pt-3 border-t border-navy-50 bg-navy-50/30">
                        <div className={listClass}>{g.list.map(renderCard)}</div>
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          );
        }

        return (
          <>
            {/* Active bookings */}
            {activeList.length > 0 && (
              <div className={listClass}>
                {activeList.map(renderCard)}
              </div>
            )}

            {/* Completed bookings — full cards when:
                  (a) viewing the Completed tab, or
                  (b) no active bookings in the current view (e.g. all-Completed filter, or
                      a past-date window where every result is Completed).
                In case (b) the accordion would be the only thing on screen and users
                wouldn't realise there's content behind it. */}
            {(tab === 'Completed' || activeList.length === 0) && completedList.length > 0 && (
              <div className={listClass}>
                {completedList.map(renderCard)}
              </div>
            )}

            {/* Completed bookings accordion (compact tiles) — only shown when active bookings
                are also visible, so completed ones don't drown out the active feed */}
            {tab !== 'Completed' && activeList.length > 0 && completedList.length > 0 && (
              <div className="mt-4">
                <button
                  onClick={() => setCompletedOpen((v) => !v)}
                  className="w-full flex items-center gap-3 px-4 py-3 bg-white rounded-xl border border-navy-100 hover:bg-navy-50/60 transition-colors shadow-card"
                >
                  <div className="w-2.5 h-2.5 rounded-full bg-gray-400 flex-shrink-0" />
                  <span className="text-sm font-semibold text-navy-700 flex-1 text-left">
                    Completed Bookings
                  </span>
                  <span className="text-xs text-navy-400 bg-navy-50 px-2.5 py-0.5 rounded-full">
                    {completedList.length}
                  </span>
                  <ChevronDown
                    size={16}
                    className={`text-navy-400 transition-transform duration-300 flex-shrink-0 ${completedOpen ? 'rotate-180' : ''}`}
                  />
                </button>

                {completedOpen && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 min-[1900px]:grid-cols-6 gap-2.5 mt-3">
                    {completedList.map(renderCompactCard)}
                  </div>
                )}
              </div>
            )}
          </>
        );
      })()}

      {/* ── Add Booking Modal ── */}
      <Modal open={modal === 'add'} onClose={() => setModal(null)} title="New Booking" width="max-w-2xl">
        {error && (
          <div className="flex items-center gap-2 bg-red-50 text-red-700 text-sm px-4 py-3 rounded-xl mb-4">
            <AlertTriangle size={15} /> {error}
          </div>
        )}

        <div className="space-y-5">
          {/* Customer mode toggle — an owner doesn't pick from the company's customer list */}
          {!cp.owner && <div className="flex gap-2 p-1 bg-navy-50 rounded-xl">
            <button
              type="button"
              onClick={() => { setCustomerMode('new'); setSelectedCustomer(''); setForm((f) => ({ ...f, customerName: '', customerPhone: '', customerEmail: '', customerNIC: '' })); }}
              className={`flex-1 py-2 rounded-[10px] text-xs font-semibold transition-all ${
                customerMode === 'new'
                  ? 'bg-navy-700 text-white shadow-sm'
                  : 'text-navy-500 hover:text-navy-700'
              }`}
            >
              New Customer
            </button>
            <button
              type="button"
              onClick={() => { setCustomerMode('existing'); setSelectedCustomer(''); }}
              className={`flex-1 py-2 rounded-[10px] text-xs font-semibold transition-all ${
                customerMode === 'existing'
                  ? 'bg-navy-700 text-white shadow-sm'
                  : 'text-navy-500 hover:text-navy-700'
              }`}
            >
              Existing Customer
            </button>
          </div>}

          {/* Vehicle select */}
          <div>
            <p className="label">Select Vehicle *</p>
            <Select searchable searchPlaceholder="Search model or number…"
              value={form.vehicleId}
              onChange={(val) => { set('vehicleId', val); setStartWarn(''); setEndWarn(''); }}
              placeholder="Choose a vehicle"
              options={bookableVehicles.map((v) => ({
                value: v.id,
                label: `${v.brand} ${v.model} · ${v.vehicleNumber}`,
                sub: `${rateText(v)} · ${v.status}`,
              }))}
            />
          </div>

          {/* Vehicle status — shows immediately after vehicle is selected */}
          {vehicleStatus && (
            !vehicleStatus.currentHire && vehicleStatus.upcomingHires.length === 0 ? (
              <div className="flex items-center gap-2.5 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5">
                <CheckCircle size={14} className="text-emerald-500 flex-shrink-0" />
                <p className="text-sm font-medium text-emerald-700">Vehicle is available — select your dates below</p>
              </div>
            ) : (
              <div className="border border-red-200 rounded-xl overflow-hidden text-xs">
                {vehicleStatus.currentHire && (
                  <div className="bg-red-50 px-4 py-3">
                    <p className="font-bold text-red-700 uppercase tracking-wide text-[10px] mb-2">Currently in Hire</p>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                      <div>
                        <p className="text-red-400 mb-0.5">Customer</p>
                        <p className="font-semibold text-red-800">{cp.name(vehicleStatus.currentHire)}</p>
                      </div>
                      <div>
                        <p className="text-red-400 mb-0.5">Phone</p>
                        <p className="font-semibold text-red-800">{cp.hides(vehicleStatus.currentHire) ? HIDDEN_CONTACT : vehicleStatus.currentHire.customerPhone || '—'}</p>
                      </div>
                      <div>
                        <p className="text-red-400 mb-0.5">Hire Period</p>
                        <p className="font-semibold text-red-800">{vehicleStatus.currentHire.startDate} → {vehicleStatus.currentHire.endDate}</p>
                      </div>
                      <div>
                        <p className="text-red-400 mb-0.5">Next Free</p>
                        <p className="font-bold text-emerald-700">{vehicleStatus.nextFree}</p>
                      </div>
                    </div>
                  </div>
                )}
                {vehicleStatus.upcomingHires.length > 0 && (
                  <div className={`px-4 py-3 ${vehicleStatus.currentHire ? 'border-t border-amber-200 bg-amber-50/70' : 'bg-amber-50/70'}`}>
                    <p className="font-bold text-amber-700 uppercase tracking-wide text-[10px] mb-2">Upcoming Bookings</p>
                    <div className="space-y-1">
                      {vehicleStatus.upcomingHires.map((b) => (
                        <div key={b.id} className="flex justify-between">
                          <span className="text-amber-800 font-medium">{cp.name(b)}</span>
                          <span className="text-amber-700">{b.startDate} → {b.endDate}</span>
                        </div>
                      ))}
                    </div>
                    {!vehicleStatus.currentHire && (
                      <p className="text-emerald-700 font-semibold mt-2">Next free: {vehicleStatus.nextFree}</p>
                    )}
                  </div>
                )}
              </div>
            )
          )}

          {isPerKm(vehicles.find((v) => v.id === form.vehicleId)) && (
            <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
              <b>Charged per km</b> — {rateText(vehicles.find((v) => v.id === form.vehicleId)!)} for every km driven, no daily rent. The booking stays at Rs 0 until the return;
              take an advance now. At the return the km driven make the bill.
            </p>
          )}
          <RentalPeriodFields
            value={form}
            onChange={applyPeriod}
            dailyRate={vehicles.find((v) => v.id === form.vehicleId)?.dailyRent ?? 0}
            minDate={format(new Date(), 'yyyy-MM-dd')}
            daily={<>
          {/* Date pickers — blocked dates are greyed out in the calendar */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <p className="label">Start Date *</p>
              <DatePicker
                selected={form.startDate ? parseISO(form.startDate) : null}
                onChange={handleStartDate}
                minDate={new Date()}
                filterDate={isDateAvailable}
                dateFormat="yyyy-MM-dd"
                placeholderText="Select start date"
                className={`input w-full ${startWarn ? 'border-red-400 focus:border-red-500' : ''}`}
                calendarClassName="emrac-datepicker"
                portalId="emrac-datepicker-portal"
                showMonthDropdown
                showYearDropdown
                dropdownMode="select"
              />
              {startWarn && (
                <p className="flex items-center gap-1.5 text-xs text-red-600 mt-1.5">
                  <XCircle size={12} /> {startWarn}
                </p>
              )}
            </div>
            <div>
              <p className="label">End Date *</p>
              <DatePicker
                selected={form.endDate ? parseISO(form.endDate) : null}
                onChange={handleEndDate}
                minDate={form.startDate ? parseISO(form.startDate) : new Date()}
                filterDate={isDateAvailable}
                dateFormat="yyyy-MM-dd"
                placeholderText="Select end date"
                className={`input w-full ${endWarn ? 'border-red-400 focus:border-red-500' : ''}`}
                calendarClassName="emrac-datepicker"
                portalId="emrac-datepicker-portal"
                showMonthDropdown
                showYearDropdown
                dropdownMode="select"
              />
              {endWarn && (
                <p className="flex items-center gap-1.5 text-xs text-red-600 mt-1.5">
                  <XCircle size={12} /> {endWarn}
                </p>
              )}
            </div>
          </div>

          {/* Pickup / return times — recorded per booking so a vehicle returned
              in the morning can be re-hired later the same day */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <p className="label">Pickup Time</p>
              <TimePicker value={form.startTime} onChange={(v) => set('startTime', v)} placeholder="Pickup time" />
            </div>
            <div>
              <p className="label">Return Time</p>
              <TimePicker value={form.endTime} onChange={(v) => set('endTime', v)} placeholder="Return time" />
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm text-navy-700 cursor-pointer">
            <input type="checkbox" className="rounded" checked={form.waiveExtraDay} onChange={(e) => set('waiveExtraDay', e.target.checked)} />
            Don't charge extra days (owner approved) — a partial day past a full 24h period won't be billed as another day
          </label>
          </>}
          />

          {form.rentalType === 'Daily' && form.vehicleId && form.totalDays > 0 && (
            <RentalPriceField
              days={form.totalDays}
              standardRate={standardRate}
              mode={price.mode}
              customRate={price.customRate}
              customTotal={price.customTotal}
              onChange={(p) => setPrice((x) => ({ ...x, ...p }))}
            />
          )}

          {/* Full date-range conflict banner — shown after both dates are picked */}
          {form.vehicleId && form.startDate && form.endDate && availability !== null && (
            availability ? (
              <div className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm px-4 py-3 rounded-xl">
                <CheckCircle size={15} className="flex-shrink-0" />
                <span>
                  Available · <span className="font-semibold">{form.rentalType !== 'Daily' && form.rentalUnits ? unitLabel(form.rentalType, form.rentalUnits) : `${form.totalDays} day${form.totalDays !== 1 ? 's' : ''}`}</span>
                  {' · '}Base cost: <span className="font-semibold">Rs {form.totalAmount.toLocaleString()}</span>
                </span>
              </div>
            ) : (() => {
              const candS = bookingStartMs({ startDate: form.startDate, startTime: form.startTime });
              const candE = bookingEndMs({ endDate: form.endDate, endTime: form.endTime });
              const conflict = bookings.find(
                (b) => b.vehicleId === form.vehicleId && blocksAvailability(b)
                  && rangesOverlap(candS, candE, bookingStartMs(b), bookingEndMs(b))
              );
              // the rule that actually hit — a car in maintenance, out as a breakdown replacement, or on another booking's exchange leg
              const why = conflict ? null : unavailableReason(form.vehicleId, form.startDate, form.endDate, form.startTime, form.endTime);
              const at = (ms: number) => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
              const allVB = bookings
                .filter((b) => b.vehicleId === form.vehicleId && blocksAvailability(b))
                .sort((a, b) => (a.startDate ?? '').localeCompare(b.startDate ?? ''));
              let nextFree: string | null = null;
              try {
                if (conflict?.endDate) {
                  nextFree = freeFromDay(conflict);
                  let changed = true;
                  let iter = 0;
                  while (changed && iter++ < 200) {
                    changed = false;
                    for (const b of allVB) {
                      if (b.startDate && b.endDate && b.startDate <= nextFree! && nextFree! < freeFromDay(b)) {
                        nextFree = freeFromDay(b);
                        changed = true;
                        break;
                      }
                    }
                  }
                }
              } catch { /* leave nextFree null */ }
              return (
                <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3">
                  <div className="flex items-center gap-2 mb-2">
                    <XCircle size={14} className="text-red-500 flex-shrink-0" />
                    <span className="text-sm font-bold text-red-700">Selected dates not available</span>
                  </div>
                  {conflict && (
                    <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs pl-1">
                      <span className="text-red-400">Booked by</span><span className="font-semibold text-red-800">{cp.name(conflict)}</span>
                      <span className="text-red-400">Booked period</span><span className="font-semibold text-red-800">{conflict.startDate}{conflict.startTime ? ` ${fmt12(conflict.startTime)}` : ''} → {conflict.endDate}{conflict.endTime ? ` ${fmt12(conflict.endTime)}` : ''}</span>
                      {nextFree && <><span className="text-red-400">Next free date</span><span className="font-bold text-emerald-700">{nextFree}</span></>}
                    </div>
                  )}
                  {why?.kind === 'maintenance' && (
                    <p className="text-xs text-red-800 pl-1">This car is marked <b>{why.status === 'Maintenance' ? 'In maintenance' : why.status === 'Service' ? 'In for service' : 'Not available'}</b> on the Vehicles page, so it can't be booked for any dates. Set it back to Available there when it's back on the road.</p>
                  )}
                  {why?.kind === 'breakdown' && (
                    <div className="text-xs pl-1 space-y-1.5">
                      <p className="text-red-800">This car is recorded as <b>still out as a breakdown replacement</b> ({why.ref}) for {cp.name(why.booking)}'s hire, which runs to {at(why.untilMs)}.</p>
                      <p className="text-red-700">If the car has already come back, open breakdown {why.ref} and record its return (swap back or "Trip ended"). The dates will then free up.</p>
                    </div>
                  )}
                  {why?.kind === 'booking' && (
                    <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs pl-1">
                      <span className="text-red-400">Booked by</span><span className="font-semibold text-red-800">{cp.name(why.booking)}{why.viaExchange ? ' (vehicle exchange)' : ''}</span>
                      <span className="text-red-400">Holds this car</span><span className="font-semibold text-red-800">{at(why.fromMs)} → {at(why.untilMs)}</span>
                    </div>
                  )}
                </div>
              );
            })()
          )}

          {/* Customer info */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">

            {/* ── Existing customer picker ── */}
            {customerMode === 'existing' ? (
              <div className="sm:col-span-2">
                <p className="label">Select Customer *</p>
                <Select
                  value={selectedCustomer}
                  onChange={(id) => {
                    const c = customers.find((x) => x.id === id);
                    if (!c) return;
                    setSelectedCustomer(id);
                    setForm((f) => ({
                      ...f,
                      customerName:  c.name,
                      customerPhone: c.phone,
                      customerEmail: c.email  ?? '',
                      customerNIC:   c.nic    ?? '',
                    }));
                  }}
                  placeholder="Search and select a customer…"
                  options={customers.map((c) => ({
                    value: c.id,
                    label: c.name,
                    sub:   c.phone + (c.nic ? ` · ${c.nic}` : ''),
                  }))}
                />
                {selectedCustomer && (() => {
                  const c = customers.find((x) => x.id === selectedCustomer);
                  if (!c) return null;
                  return (
                    <div className="mt-2 bg-navy-50/70 border border-navy-100 rounded-xl px-4 py-3 grid grid-cols-2 gap-x-6 gap-y-1.5 text-xs">
                      <div>
                        <p className="text-navy-400">Phone</p>
                        <p className="font-semibold text-navy-800">{c.phone}</p>
                      </div>
                      {c.email && (
                        <div>
                          <p className="text-navy-400">Email</p>
                          <p className="font-semibold text-navy-800">{c.email}</p>
                        </div>
                      )}
                      {c.nic && (
                        <div>
                          <p className="text-navy-400">NIC</p>
                          <p className="font-semibold text-navy-800">{c.nic}</p>
                        </div>
                      )}
                      {c.address && (
                        <div>
                          <p className="text-navy-400">Address</p>
                          <p className="font-semibold text-navy-800">{c.address}</p>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            ) : (
              /* ── New customer fields ── */
              <>
                <div>
                  <p className="label">Customer Name *</p>
                  <input className="input" value={form.customerName} onChange={(e) => set('customerName', e.target.value)} placeholder="Full name" />
                </div>
                <div>
                  <p className="label">Phone</p>
                  <input className="input" value={form.customerPhone} onChange={(e) => set('customerPhone', e.target.value)} placeholder="07X XXXXXXX" />
                </div>
                <div>
                  <p className="label">Email <span className="text-navy-400 font-normal">(for receipt)</span></p>
                  <input className="input" type="email" value={form.customerEmail} onChange={(e) => set('customerEmail', e.target.value)} placeholder="customer@email.com" />
                </div>
                <div>
                  <p className="label">NIC</p>
                  <input className="input" value={form.customerNIC} onChange={(e) => set('customerNIC', e.target.value)} placeholder="NIC number" />
                </div>
              </>
            )}
            <div className="col-span-full"><DoNotRentWarning phone={form.customerPhone} /></div>
            <div className="col-span-full"><CustomerIdFields value={form.customerInfo} selfDrive={!form.driverId} onChange={(ci) => setForm((f) => ({ ...f, customerInfo: ci }))} /></div>

            <ChannelSelect className="sm:col-span-2" required value={form.channel} onChange={(v) => set('channel', v)} />

            {/* Referral — pick a registered owner, or enter a third party */}
            <div className="sm:col-span-2">
              <p className="label">Referred by <span className="text-navy-400 font-normal">(a person who sent this hire — Direct if nobody)</span></p>
              {referralCustom ? (
                <div className="flex gap-2">
                  <input
                    className="input flex-1"
                    value={form.referral === 'Direct' ? '' : form.referral}
                    onChange={(e) => set('referral', e.target.value || 'Direct')}
                    placeholder="Third-party name (e.g. a friend not in the system)"
                    autoFocus
                  />
                  <button
                    type="button"
                    onClick={() => { setReferralCustom(false); set('referral', 'Direct'); }}
                    className="btn-secondary flex-shrink-0 text-xs"
                  >
                    Pick from list
                  </button>
                </div>
              ) : (
                <Select
                  value={form.referral}
                  onChange={(val) => {
                    if (val === '__custom__') { setReferralCustom(true); setForm((f) => ({ ...f, referral: '', referralFeeValue: 0 })); return; }
                    // Marketing sources & Direct never carry a fee — clear any entered fee.
                    const isSource = isChannel(val);
                    setForm((f) => ({
                      ...f,
                      referral: val || 'Direct',
                      ...((val === 'Direct' || val === '' || isSource) ? { referralFeeValue: 0 } : {}),
                    }));
                  }}
                  placeholder="Direct"
                  options={[
                    { value: 'Direct', label: 'Direct' },
                    ...owners.map((o) => ({ value: o.name, label: o.name, sub: 'Owner referral · earns a fee' })),
                    ...thirdParties.map((n) => ({ value: n, label: n, sub: 'Referred before · earns a fee' })),
                    { value: '__custom__', label: 'Someone new…', sub: 'Type a name · earns a fee' },
                  ]}
                />
              )}
            </div>

            {/* Self-referral block — the vehicle owner can't refer their own vehicle */}
            {selfReferral && (
              <div className="sm:col-span-2 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
                <div className="flex items-start gap-2">
                  <XCircle size={15} className="text-red-500 flex-shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <p className="text-sm font-bold text-red-700">{bookedVehicleOwner?.name} owns this vehicle</p>
                    <p className="text-xs text-red-600 mt-0.5">
                      A vehicle owner can't be the referrer for their own vehicle — they'd be paying a fee to themselves.
                      Change the referral to Direct to continue.
                    </p>
                    <button
                      type="button"
                      onClick={() => { setReferralCustom(false); setForm((f) => ({ ...f, referral: 'Direct', referralFeeValue: 0 })); }}
                      className="mt-2 text-xs font-semibold text-white bg-red-500 hover:bg-red-600 rounded-lg px-3 py-1.5 transition-colors"
                    >
                      Set referral to Direct
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* the company's commission (no referral fees — all commission is the company's) */}
            <CompanyShareField className="sm:col-span-2" value={form} total={form.totalAmount} days={form.totalDays} rentalType={form.rentalType}
              agreed={vehicles.find((v) => v.id === form.vehicleId)?.ownerShare ?? null}
                               onChange={(v) => setForm((f) => ({ ...f, ...v }))} />

            <div>
              <p className="label">Pickup Location</p>
              <LocationInput value={form.pickupLocation} onChange={(v) => set('pickupLocation', v)} placeholder="Pickup location…" />
            </div>
            <div>
              <p className="label">Drop Location</p>
              <LocationInput value={form.dropLocation} onChange={(v) => set('dropLocation', v)} placeholder="Drop location…" />
            </div>
            <div className="sm:col-span-2">
              <p className="label">Assign Driver</p>
              <Select
                value={form.driverId}
                onChange={(val) => set('driverId', val)}
                placeholder="No driver"
                options={drivers
                  .filter((d) => d.status === 'Available')
                  .map((d) => ({ value: d.id, label: d.name, sub: `Rs ${d.dailyRate.toLocaleString()} / day` }))}
              />
            </div>

            {/* Security Deposit */}
            <div className="sm:col-span-2">
              <p className="label flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-amber-400 inline-block flex-shrink-0" />
                Security Deposit
              </p>
              <div className="flex items-center gap-2 flex-wrap">
                  <Select
                    className="w-36 flex-shrink-0"
                    value={form.depositType ?? ''}
                    nullable
                    placeholder="None"
                    options={[
                      { value: 'cash',    label: 'Cash' },
                      { value: 'vehicle', label: 'Vehicle' },
                      { value: 'other',   label: 'Other' },
                    ]}
                    onChange={(val) => {
                      const v = val as 'cash' | 'vehicle' | 'other' | '';
                      set('depositType', v || undefined);
                      if (v !== 'cash')    set('depositAmount', 0);
                      if (v !== 'vehicle') { set('depositVehicleModel', ''); set('depositVehicleColor', ''); set('depositVehicleNumber', ''); }
                      if (v !== 'other')   set('depositAssetDescription', '');
                    }}
                  />
                {form.depositType === 'cash' && (payRows.some((r) => r.kind === 'Deposit received')
                  ? <span className="text-xs text-amber-800">Rs {payRows.filter((r) => r.kind === 'Deposit received').reduce((s, r) => s + (r.amount || 0), 0).toLocaleString('en-US')} — from the deposit line under Money taken</span>
                  : <>
                      <span className="text-xs text-navy-500">Already received?</span>
                      <button type="button" onClick={() => setPayRows((x) => [...x, { ...blankRow(), kind: 'Deposit received', amount: form.depositAmount || 0 }])}
                              className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100">+ Add it under Money taken</button>
                      <span className="text-[11px] text-navy-400">Otherwise it is taken at the handover.</span>
                    </>)}
                {form.depositType === 'vehicle' && (
                  <>
                    <input className="input flex-1" type="text" value={form.depositVehicleModel}  onChange={(e) => set('depositVehicleModel', e.target.value)}  placeholder="Model (e.g. Honda CB150R)" />
                    <input className="input w-28"   type="text" value={form.depositVehicleColor}  onChange={(e) => set('depositVehicleColor', e.target.value)}  placeholder="Color" />
                    <input className="input w-32"   type="text" value={form.depositVehicleNumber} onChange={(e) => set('depositVehicleNumber', e.target.value)} placeholder="Vehicle No." />
                  </>
                )}
                {form.depositType === 'other' && (
                  <input className="input flex-1" type="text" value={form.depositAssetDescription} onChange={(e) => set('depositAssetDescription', e.target.value)} placeholder="Describe the item held as deposit" />
                )}
              </div>
            </div>

            {/* Money already taken: advance, payment, deposit — each into the payment log */}
            <div className="sm:col-span-2">
              <NewBookingPayments rows={payRows} onChange={setPayRows} bill={form.totalAmount}
                                  depositOther={form.depositType === 'vehicle' || form.depositType === 'other'} />
            </div>

            <div className="sm:col-span-2">
              <p className="label">Notes</p>
              <textarea className="input resize-none" rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Additional notes..." />
            </div>
          </div>
        </div>

        <div className="mt-5"><MissingDetailsPanel draft={form} /></div>
        <div className="flex justify-end gap-3 mt-4">
          <button onClick={() => setModal(null)} className="btn-secondary">Cancel</button>
          <button
            onClick={() => setModal('calculator')}
            className="btn-secondary flex items-center gap-2 border-blue-200 text-blue-700 hover:bg-blue-50"
          >
            <Calculator size={14} /> Calculate Total Bill
          </button>
          <button
            onClick={handleCreate}
            disabled={selfReferral}
            className="btn-primary disabled:opacity-50 disabled:cursor-not-allowed"
            title={selfReferral ? "The vehicle owner can't refer their own vehicle — set the referral to Direct." : undefined}
          >
            Confirm Booking
          </button>
        </div>
      </Modal>

      {/* ── Availability Check Modal ── */}
      <AvailabilityModal open={availabilityOpen} onClose={() => setAvailabilityOpen(false)} />

      {/* ── Admin — enter booking on behalf of owner ── */}
      <AdminBookingModal open={adminBookingOpen} onClose={() => setAdminBookingOpen(false)} />

      {/* ── Trip Bill Calculator Modal ── */}
      <TripCalculatorModal
        open={modal === 'calculator'}
        onBack={() => setModal('add')}
        onConfirm={() => { handleCreate(); }}
        form={form}
        vehicle={vehicles.find((v) => v.id === form.vehicleId)}
        updateQuotation={(updates) =>
          setForm((f) => {
            const q = { ...f.quotation, ...updates };
            const updated = { ...f, quotation: q };
            recalcEstimate(updated);
            return updated;
          })
        }
      />

      {/* ── Booking details (tabs: overview, payments, handover, documents, history) ── */}
      {modal === 'view' && selected && (
        <BookingDetailsModal
          bookingId={selected.id}
          onClose={() => setModal(null)}
          onEdit={(b) => setEditing(b)}
          onCancel={(b) => setCancelling(b)}
        />
      )}

      {handover && (
        <HandoverModal booking={handover.booking} kind={handover.kind} onClose={() => setHandover(null)} />
      )}

      {cancelling && (
        <CancelBookingModal booking={cancelling} onClose={() => setCancelling(null)} />
      )}

      {editing && (
        <EditBookingModal booking={editing} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}
