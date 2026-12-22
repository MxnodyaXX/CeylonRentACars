import { useEffect, useRef, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { Siren,
  LayoutDashboard, Car, CalendarDays, MessageSquare,
  Percent, Users, Receipt, UserCheck, Bell, Settings, ShieldCheck, Truck, Contact, HandCoins, CreditCard, AlertTriangle, Globe,
  ChevronsLeft, ChevronDown, Landmark, BookOpen, MessageCircle, Smartphone, MessageSquareHeart, MessageSquareText, Handshake, FileSignature, BadgeCheck, Undo2, Bug, LucideIcon,
} from 'lucide-react';
import clsx from 'clsx';
import { useStore } from '../../store/useStore';
import { useWhatsAppUnread } from '../../lib/whatsappInbox';
import { useAuthStore } from '../../store/useAuthStore';
import { canOpen } from '../../lib/access';
import { isBillPending } from '../../lib/billing';
import { useAmountsOff, useOwnerAmounts } from '../../lib/ownerMoney';
import { useStaffAlerts } from '../../lib/push';
import { jobLabel } from '../../lib/staffRoles';

type Link = { to: string; icon: LucideIcon; label: string };

/* Desktop sidebar, grouped. Collapsed it shows icons only (group titles become dividers). */
const groups: { title: string; links: Link[] }[] = [
  { title: 'Operations', links: [
    { to: '/',              icon: LayoutDashboard, label: 'Dashboard'   },
    { to: '/vehicles',      icon: Car,             label: 'Vehicles'    },
    { to: '/bookings',      icon: CalendarDays,    label: 'Bookings'    },
    { to: '/inquiries',     icon: MessageSquare,   label: 'Inquiries'   },
    { to: '/messages',      icon: MessageCircle,   label: 'Messages'    },
    { to: '/sms-log',       icon: MessageSquareText, label: 'SMS log'   },
    { to: '/sms-templates', icon: MessageSquareText, label: 'SMS templates' },
    { to: '/agreements',    icon: FileSignature,   label: 'e-Agreements' },
    { to: '/handovers',     icon: Truck,           label: 'Handovers'   },
    { to: '/breakdowns',    icon: Siren,           label: 'Breakdowns'  },
    { to: '/notifications', icon: Bell,            label: 'Alerts'      },
    { to: '/incomplete',    icon: AlertTriangle,   label: 'Incomplete'  },
  ] },
  { title: 'Finance', links: [
    { to: '/payment-checks', icon: BadgeCheck,     label: 'Payment checks' },
    { to: '/accounts',      icon: BookOpen,        label: 'Company accounts' },
    { to: '/settlements',   icon: Landmark,        label: 'Owner payouts' },
    { to: '/commissions',   icon: Percent,         label: 'Commissions' },
    { to: '/referrals',     icon: HandCoins,       label: 'Referrals'   },
    { to: '/expenses',      icon: Receipt,         label: 'Expenses'    },
    { to: '/credit',        icon: CreditCard,      label: 'Credit'      },
  ] },
  { title: 'People', links: [
    { to: '/owners',        icon: Users,           label: 'Owners'      },
    { to: '/partners',      icon: Handshake,       label: 'Partner applications' },
    { to: '/drivers',       icon: UserCheck,       label: 'Drivers'     },
    { to: '/customers',     icon: Contact,         label: 'Customers'   },
  ] },
  { title: 'Admin', links: [
    { to: '/website',       icon: Globe,           label: 'Website'     },
    { to: '/whatsapp-setup', icon: Smartphone,     label: 'WhatsApp setup' },
    { to: '/feedback',      icon: MessageSquareHeart, label: 'Feedback' },
    { to: '/permissions',   icon: ShieldCheck,     label: 'Permissions' },
    { to: '/changes',       icon: Undo2,           label: 'Undo changes' },
    { to: '/errors',        icon: Bug,             label: 'App errors' },
  ] },
];


const WIDTH_COLLAPSED = 72;
const WIDTH_EXPANDED  = 256;
const STORAGE_KEY     = 'crac-sidebar-expanded';
/** the same pages, for the search bar (GlobalSearch) */
export const navGroups = groups;

const GROUPS_KEY      = 'crac-sidebar-groups';

function readOpenGroups(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(GROUPS_KEY) ?? 'null');
    if (Array.isArray(v)) return v;
  } catch { /* storage unavailable or corrupt */ }
  return ['Operations']; // first visit: day-to-day pages open, the rest folded
}

function isActive(to: string, pathname: string) {
  return to === '/' ? pathname === '/' : pathname.startsWith(to);
}

function readExpanded() {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v !== null) return v === '1';
  } catch { /* storage unavailable — fall through */ }
  return window.innerWidth >= 1280; // first visit: open on roomy screens
}

export default function Sidebar() {
  const location    = useLocation();
  const isAdmin     = useAuthStore((s) => s.isAdmin);
  const currentUser = useAuthStore((s) => s.currentUser);
  const unread      = useStore((s) =>
    s.notifications.filter((n) =>
      !n.read && (isAdmin() || (!n.ownerId && currentUser?.role !== 'owner') || (!!n.ownerId && n.ownerId === currentUser?.ownerId)),
    ).length,
  );
  const myAlerts    = useStaffAlerts((s) => s.list.filter((a) => !a.read).length);
  const draftCount  = useStore((s) => s.drafts.length);
  const waUnread    = useWhatsAppUnread();
  // returns waiting for the final bill — counted for the people who complete bills (lib/billing.ts)
  const billsPage   = canOpen('/payment-checks') ? '/payment-checks' : '/handovers';
  const billCount   = useStore((s) => (currentUser?.role !== 'staff' || useAuthStore.getState().can('canTakePayments') ? s.bookings.filter(isBillPending).length : 0));

  const [expanded, setExpanded] = useState(readExpanded);
  const [openGroups, setOpenGroups] = useState<string[]>(readOpenGroups);

  const toggleGroup = (title: string) =>
    setOpenGroups((prev) => (prev.includes(title) ? prev.filter((t) => t !== title) : [...prev, title]));

  useEffect(() => {
    try { localStorage.setItem(GROUPS_KEY, JSON.stringify(openGroups)); } catch { /* ignore */ }
  }, [openGroups]);

  // The section holding the current page always opens, so the active link is never hidden
  useEffect(() => {
    const g = groups.find((grp) => grp.links.some((l) => isActive(l.to, location.pathname)));
    if (g) setOpenGroups((prev) => (prev.includes(g.title) ? prev : [...prev, g.title]));
  }, [location.pathname]);
  // Tooltip for the collapsed rail (fixed-positioned so the scrolling nav can't clip it)
  const [tip, setTip] = useState<{ label: string; top: number } | null>(null);

  // Publish the width so <main> can make room for it
  useEffect(() => {
    document.documentElement.style.setProperty('--sidebar-w', `${expanded ? WIDTH_EXPANDED : WIDTH_COLLAPSED}px`);
    try { localStorage.setItem(STORAGE_KEY, expanded ? '1' : '0'); } catch { /* ignore */ }
    if (expanded) setTip(null);
  }, [expanded]);

  // Ctrl/Cmd + B toggles the sidebar
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setExpanded((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // one list of who may open what (src/lib/access.ts) — the routes use it too
  useOwnerAmounts((s) => s.show);   // re-draw the menu when the owner portal switch changes
  const payoutsOnly = useAmountsOff();
  const canSee = (to: string) => canOpen(to);

  const visibleGroups = groups
    .map((g) => ({ ...g, links: g.links.filter((l) => canSee(l.to) && !(payoutsOnly && l.to === '/')).map((l) => (payoutsOnly && l.to === '/commissions' ? { ...l, label: 'My payouts' } : l)) }))
    .filter((g) => g.links.length > 0);

  // Mobile: every page the user can open, in one sideways-scrolling bar
  const mobileLinks = [...visibleGroups.flatMap((g) => g.links), { to: '/settings', icon: Settings, label: 'Settings' }];
  const mobileRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // centre the current page in the bar (scrollLeft only, so the page itself never jumps)
    const bar = mobileRef.current, item = bar?.querySelector<HTMLElement>('[data-active]');
    if (bar && item) bar.scrollTo({ left: item.offsetLeft - (bar.clientWidth - item.offsetWidth) / 2, behavior: 'smooth' });
  }, [location.pathname]);

  const showTip = (label: string) => (e: React.SyntheticEvent<HTMLElement>) => {
    if (expanded) return;
    const r = e.currentTarget.getBoundingClientRect();
    setTip({ label, top: r.top + r.height / 2 });
  };
  const hideTip = () => setTip(null);

  const renderItem = ({ to, icon: Icon, label }: Link) => {
    const active = isActive(to, location.pathname);
    const count  = to === '/notifications' ? unread + myAlerts : to === '/incomplete' ? draftCount : to === '/messages' ? waUnread : to === billsPage ? billCount : 0;
    const countColor = to === '/incomplete' ? 'bg-amber-500' : to === '/messages' ? 'bg-emerald-600' : to === billsPage ? 'bg-violet-600' : 'bg-brand-500';
    return (
      <NavLink
        key={to}
        to={to}
        aria-label={label}
        className={clsx('side-item', active && 'active')}
        onMouseEnter={showTip(label)}
        onMouseLeave={hideTip}
        onFocus={showTip(label)}
        onBlur={hideTip}
      >
        <span className="side-item__icon">
          <Icon size={20} />
          {count > 0 && !expanded && (
            <span className={clsx('absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full text-white text-[9px] font-bold flex items-center justify-center ring-2 ring-white', countColor)}>
              {count > 9 ? '9+' : count}
            </span>
          )}
        </span>
        <span className="side-item__label">{label}</span>
        {count > 0 && expanded && (
          <span className={clsx('ml-auto mr-2 min-w-[20px] h-5 px-1.5 rounded-full text-white text-[10px] font-bold flex items-center justify-center', countColor)}>
            {count > 99 ? '99+' : count}
          </span>
        )}
      </NavLink>
    );
  };

  return (
    <>
      {/* ── Desktop left sidebar ── */}
      <aside
        className={clsx('sidebar hidden md:flex', expanded && 'is-expanded')}
        style={{ width: expanded ? WIDTH_EXPANDED : WIDTH_COLLAPSED }}
      >
        {/* Brand */}
        <NavLink to="/" className="sidebar__brand" aria-label="Ceylon Rent A Cars — Dashboard">
          <img src="/brand/emblem-light.png" alt="" className="w-[46px] h-auto flex-shrink-0 select-none" draggable={false} />
          <span className="side-fade min-w-0 leading-none">
            <span className="block text-[17px] font-extrabold tracking-tight text-navy-800">Ceylon</span>
            <span className="block text-[9.5px] font-bold uppercase tracking-[0.2em] text-brand-500 mt-1">Rent A Cars · Admin</span>
          </span>
        </NavLink>

        {/* Collapse / expand handle on the sidebar edge */}
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="sidebar__toggle"
          aria-label={expanded ? 'Collapse sidebar' : 'Expand sidebar'}
          aria-expanded={expanded}
          title={`${expanded ? 'Collapse' : 'Expand'} sidebar (Ctrl+B)`}
        >
          <ChevronsLeft size={14} className={clsx('transition-transform duration-300', !expanded && 'rotate-180')} />
        </button>

        <nav className="sidebar__nav no-scrollbar" onScroll={hideTip}>
          {visibleGroups.map((g, i) => {
            // The icon rail always shows every link; sections only fold when expanded
            const open = !expanded || openGroups.includes(g.title);
            const id = `side-group-${g.title.toLowerCase()}`;
            // A folded section still signals what's inside: unread counts or the current page
            const hasAlert = g.links.some((l) => (l.to === '/notifications' && unread + myAlerts > 0) || (l.to === '/incomplete' && draftCount > 0));
            const hasActive = g.links.some((l) => isActive(l.to, location.pathname));
            return (
              <div key={g.title} className="flex flex-col">
                <button
                  type="button"
                  className="sidebar__group"
                  onClick={() => toggleGroup(g.title)}
                  disabled={!expanded}
                  tabIndex={expanded ? 0 : -1}
                  aria-expanded={open}
                  aria-controls={id}
                  aria-hidden={!expanded}
                >
                  <span className="side-fade flex items-center gap-2 w-full">
                    {g.title}
                    {!open && (hasAlert || hasActive) && (
                      <span className={clsx('w-1.5 h-1.5 rounded-full', hasAlert ? 'bg-brand-500' : 'bg-navy-700')} />
                    )}
                    <ChevronDown size={14} className={clsx('ml-auto transition-transform duration-300', !open && '-rotate-90')} />
                  </span>
                  {i > 0 && <span className="sidebar__divider" />}
                </button>
                <div id={id} className={clsx('acc-grid sidebar__acc', open && 'open')}>
                  <div>
                    <div className="flex flex-col gap-1 pt-1">{g.links.map(renderItem)}</div>
                  </div>
                </div>
              </div>
            );
          })}
        </nav>

        <div className="sidebar__foot">
          {renderItem({ to: '/settings', icon: Settings, label: 'Settings' })}
          {currentUser && (
            <div className="sidebar__user">
              <span className="w-8 h-8 rounded-lg bg-navy-700 text-white text-[11px] font-bold flex items-center justify-center flex-shrink-0">
                {currentUser.name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase()}
              </span>
              <span className="side-fade min-w-0">
                <span className="block text-xs font-semibold text-navy-800 truncate">{currentUser.name}</span>
                <span className="block text-[10px] text-navy-400">{currentUser.role === 'admin' ? 'Administrator' : currentUser.role === 'staff' ? jobLabel(currentUser.job) : 'Owner'}</span>
              </span>
            </div>
          )}
        </div>
      </aside>

      {/* Collapsed-rail tooltip */}
      {tip && !expanded && (
        <div
          className="hidden md:block fixed z-50 pointer-events-none -translate-y-1/2 anim-fade-in"
          style={{ left: WIDTH_COLLAPSED + 6, top: tip.top }}
        >
          <span className="block bg-navy-700 text-white text-xs font-semibold px-2.5 py-1.5 rounded-lg shadow-lg whitespace-nowrap">
            {tip.label}
          </span>
        </div>
      )}

      {/* ── Mobile floating bar: every page, scrolls sideways ── */}
      <nav className="flex md:hidden fixed bottom-4 inset-x-3 z-50 justify-center">
        <div
          ref={mobileRef}
          className="mobile-nav no-scrollbar relative flex items-center gap-0.5 rounded-[22px] px-1.5 py-1.5 max-w-full overflow-x-auto overscroll-x-contain snap-x"
          style={{
            background: '#0B0B0D',
            boxShadow: '0 8px 32px rgba(0,0,0,0.40), 0 2px 8px rgba(0,0,0,0.25)',
          }}
        >
          {mobileLinks.map(({ to, icon: Icon, label }) => {
            const active = isActive(to, location.pathname);
            const count  = to === '/notifications' ? unread + myAlerts : to === '/incomplete' ? draftCount : to === '/messages' ? waUnread : to === billsPage ? billCount : 0;
            return (
              <NavLink key={to} to={to} aria-label={label} data-active={active || undefined}
                       className={clsx(
                         'snap-center flex-shrink-0 w-[60px] h-[52px] flex flex-col items-center justify-center gap-1 rounded-2xl transition-all relative',
                         active ? 'bg-brand-500 shadow-brand' : 'active:bg-white/[0.08]',
                       )}>
                <Icon size={19} className={active ? 'text-white' : 'text-white/50'} />
                <span className={clsx('text-[9px] font-semibold leading-none truncate max-w-[54px]', active ? 'text-white' : 'text-white/45')}>
                  {label.replace('Partner applications', 'Partners').replace('WhatsApp setup', 'WhatsApp')}
                </span>
                {count > 0 && (
                  <span className="absolute top-1 right-2 min-w-[14px] h-3.5 px-1 rounded-full bg-red-500 text-white text-[8px] font-bold flex items-center justify-center">
                    {count > 9 ? '9+' : count}
                  </span>
                )}
              </NavLink>
            );
          })}
        </div>
      </nav>
    </>
  );
}
