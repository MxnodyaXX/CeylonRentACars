import { useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useStore } from '../store/useStore';
import Header from '../components/layout/Header';
import StatusBadge from '../components/ui/StatusBadge';
import { stageInfo } from '../lib/consultation';
import Modal from '../components/ui/Modal';
import Select from '../components/ui/Select';
import DateInput from '../components/ui/DateInput';
import { Plus, MessageSquare, AlertTriangle, Phone, MessageCircle, CalendarClock, Clock, Car, Calendar, Check, Heart, X } from 'lucide-react';
import { FollowUp, loadFollowUps, stageOf, intlDigits, isWeddingRequest, parseRequest } from '../lib/inquiryFollowups';
import { temperatureOf, responseInfo } from '../lib/inquiryReview';
import { LOST_REASONS as REASONS } from './InquiryPage';
import { Inquiry } from '../types';

const REFERRAL_SOURCES = [
  { value: 'Direct',        label: 'Direct',        sub: 'Customer contacted us directly' },
  { value: 'Walk-in',       label: 'Walk-in',        sub: 'Came in without prior contact' },
  { value: 'Phone Call',    label: 'Phone Call',     sub: 'Inbound call' },
  { value: 'WhatsApp',      label: 'WhatsApp',       sub: 'Via WhatsApp message' },
  { value: 'Facebook',      label: 'Facebook',       sub: 'Facebook page or ads' },
  { value: 'Instagram',     label: 'Instagram',      sub: 'Instagram page or ads' },
  { value: 'TikTok',        label: 'TikTok',         sub: 'TikTok video or ads' },
  { value: 'Google',        label: 'Google',         sub: 'Google search or Maps' },
  { value: 'YouTube',       label: 'YouTube',        sub: 'YouTube channel or ads' },
  { value: 'Word of Mouth', label: 'Word of Mouth',  sub: 'Referred by a past customer' },
  { value: 'Website',       label: 'Website',        sub: 'Found us online' },
];

type IStatus = 'Pending' | 'Converted' | 'Lost';
type Tab = 'All' | IStatus | 'Follow-up due' | 'Wedding';
const TABS: Tab[] = ['All', 'Pending', 'Follow-up due', 'Wedding', 'Converted', 'Lost'];
const STAGE_STYLE = { New: 'bg-brand-500 text-white', Contacted: 'bg-navy-100 text-navy-600', 'Follow-up due': 'bg-amber-100 text-amber-800' };

const LOST_REASONS = REASONS;

const emptyForm = (): Omit<Inquiry, 'id' | 'createdAt'> => ({
  customerName: '',
  customerPhone: '',
  requestedVehicle: '',
  preferredBrand: '',
  startDate: '',
  endDate: '',
  referral: '',
  status: 'Pending',
  notes: '',
});

export default function Inquiries() {
  const navigate = useNavigate();
  const location = useLocation();
  const { inquiries, owners, vehicles, addInquiry, updateInquiry } = useStore();
  const [tab, setTab] = useState<Tab>('All');

  // Deep-link from dashboard analytics: /inquiries?status=Lost focuses that tab
  useEffect(() => {
    const status = new URLSearchParams(location.search).get('status');
    if (status && (TABS as string[]).includes(status)) {
      setTab(status as Tab);
    }
  }, [location.search]);
  const [modal, setModal] = useState<'add' | 'lost' | null>(null);
  const [selected, setSelected] = useState<Inquiry | null>(null);
  const [form, setForm] = useState(emptyForm());
  // the requested car: one of ours (saved with the inquiry, so its page can quote and check availability), or typed
  // when the customer doesn't want a particular car ("any van", "a 7-seater")
  const [carTyped, setCarTyped] = useState(false);
  const OTHER = '__typed';
  const carOptions = [
    { value: OTHER, label: 'Not a particular car — type what they want', sub: 'e.g. any van, a 7-seater', group: 'Other' },
    ...[...vehicles].sort((a, b) => Number(!!a.weddingOnly) - Number(!!b.weddingOnly) || `${a.brand} ${a.model}`.localeCompare(`${b.brand} ${b.model}`))
      .map((v) => ({ value: v.id, label: `${v.brand} ${v.model} · ${v.vehicleNumber}`,
        sub: [v.dailyRent ? `Rs ${v.dailyRent.toLocaleString()}/day` : '', v.status, v.seats ? `${v.seats} seats` : ''].filter(Boolean).join(' · '),
        group: v.weddingOnly ? 'Wedding cars' : 'Our cars' })),
  ];
  const pickCar = (id: string) => {
    if (id === OTHER) { setCarTyped(true); setForm((x) => ({ ...x, vehicleId: undefined, requestedVehicle: '' })); return; }
    const v = vehicles.find((x) => x.id === id);
    setCarTyped(false);
    setForm((x) => ({ ...x, vehicleId: v?.id, requestedVehicle: v ? `${v.brand} ${v.model} (${v.vehicleNumber})` : '' }));
  };

  // Lost reason state
  const [lostTarget, setLostTarget] = useState<Inquiry | null>(null);
  const [lostReason, setLostReason] = useState(LOST_REASONS[0]);
  const [lostCustom, setLostCustom] = useState('');

  // Contact log for every inquiry (table inquiry_followups); null = table not created yet
  const [followUps, setFollowUps] = useState<FollowUp[]>([]);
  const [logReady, setLogReady] = useState(true);
  const refreshLog = () => loadFollowUps().then((l) => { setLogReady(l !== null); setFollowUps(l ?? []); }).catch(() => {});
  useEffect(() => { refreshLog(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const stage = (i: Inquiry) => stageOf(i, followUps);
  const dueCount = inquiries.filter((i) => i.status === 'Pending' && stage(i).stage === 'Follow-up due').length;

  const filtered =
    tab === 'All' ? inquiries :
    tab === 'Follow-up due' ? inquiries.filter((i) => i.status === 'Pending' && stage(i).stage === 'Follow-up due') :
    tab === 'Wedding' ? inquiries.filter((i) => isWeddingRequest(i.notes)) :
    inquiries.filter((i) => i.status === tab);
  const sorted = [...filtered].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const set = (field: string, value: unknown) => setForm((f) => ({ ...f, [field]: value }));

  const handleSave = () => {
    if (!form.customerName || !form.requestedVehicle) return;
    addInquiry(form);
    setModal(null);
    setForm(emptyForm());
  };

  const openLostModal = (inq: Inquiry) => {
    setLostTarget(inq);
    setLostReason(LOST_REASONS[0]);
    setLostCustom('');
    setModal('lost');
  };

  const confirmLost = () => {
    if (!lostTarget) return;
    const reason = lostReason === 'Other' ? (lostCustom.trim() || 'Other') : lostReason;
    updateInquiry(lostTarget.id, { status: 'Lost', lostReason: reason });
    if (selected?.id === lostTarget.id) setSelected((s) => s ? { ...s, status: 'Lost', lostReason: reason } : s);
    setModal(null);
    setLostTarget(null);
  };

  const convertInquiry = (inq: Inquiry) => {
    setModal(null);
    navigate('/bookings', {
      state: {
        fromInquiry: {
          inquiryId:     inq.id,   // marked Converted only when the booking is saved
          source:        inq.referral,
          customerName:  inq.customerName,
          customerPhone: inq.customerPhone,
          startDate:     inq.startDate,
          endDate:       inq.endDate,
          // Carry the request + what the customer told us into the booking notes
          notes: (() => {
            const req = parseRequest(inq.notes);
            const last = followUps.find((x) => x.inquiryId === inq.id && x.response);
            return [
              inq.requestedVehicle && `Requested: ${inq.requestedVehicle}`,
              req.reference && `Website request ${req.reference}`,
              req.fields.Type && `Type: ${req.fields.Type}`,
              req.fields.Pickup && `Pickup: ${req.fields.Pickup}`,
              req.fields.Return && `Return: ${req.fields.Return}`,
              last?.response && `Customer: ${last.response}`,
            ].filter(Boolean).join('\n');
          })(),
        },
      },
    });
  };

  return (
    <div>
      <Header title="Inquiries" subtitle="Track every customer inquiry and lead" />

      <div className="flex items-center justify-between mb-5 gap-3">
        <div className="flex gap-2 overflow-x-auto no-scrollbar">
          {TABS.map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-colors flex-shrink-0 ${
                tab === t ? 'bg-navy-700 text-white' : 'bg-white text-navy-500 hover:bg-navy-50 shadow-card'
              }`}
            >
              {t}
              {t !== 'All' && <span className="ml-1.5 opacity-70">{t === 'Follow-up due' ? dueCount : t === 'Wedding' ? inquiries.filter((i) => isWeddingRequest(i.notes)).length : inquiries.filter((i) => i.status === t).length}</span>}
            </button>
          ))}
        </div>
        <button onClick={() => { setForm(emptyForm()); setCarTyped(false); setModal('add'); }} className="btn-primary flex items-center gap-2 flex-shrink-0">
          <Plus size={15} /> Add Inquiry
        </button>
      </div>

      {/* Why leads are lost */}
      {(tab === 'Lost' || tab === 'All') && (() => {
        const lost = inquiries.filter((i) => i.status === 'Lost' && !i.alternativeChosen);
        if (!lost.length) return null;
        const decided = inquiries.filter((i) => i.status !== 'Pending' && !i.alternativeChosen).length;
        const byReason = Object.entries(lost.reduce<Record<string, number>>((m, i) => { const k = i.lostReason || 'Not recorded'; m[k] = (m[k] ?? 0) + 1; return m; }, {}))
          .sort((x, y) => y[1] - x[1]);
        const byVehicle = Object.entries(lost.reduce<Record<string, number>>((m, i) => { const k = (i.requestedVehicle || '—').replace(/\s*\(.*\)$/, ''); m[k] = (m[k] ?? 0) + 1; return m; }, {}))
          .sort((x, y) => y[1] - x[1]).slice(0, 3);
        const max = byReason[0][1];
        return (
          <div className="card !p-4 md:!p-5 mb-5 grid md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-5">
            <div>
              <div className="flex items-baseline justify-between mb-3">
                <p className="text-sm font-bold text-navy-800">Why leads are lost</p>
                <p className="text-xs text-navy-400">{lost.length} lost · {decided ? Math.round((lost.length / decided) * 100) : 0}% of decided inquiries</p>
              </div>
              <ul className="space-y-2">
                {byReason.map(([reason, n]) => (
                  <li key={reason} className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 text-xs">
                    <span className="text-navy-600 truncate">{reason}</span>
                    <span className="h-2 rounded-full bg-navy-50 overflow-hidden"><span className="block h-full rounded-full bg-brand-500" style={{ width: `${(n / max) * 100}%` }} /></span>
                    <span className="font-bold text-navy-800 tabular-nums">{n}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <p className="text-sm font-bold text-navy-800 mb-3">Most-lost vehicles</p>
              <ul className="space-y-1.5 text-xs">
                {byVehicle.map(([v, n]) => <li key={v} className="flex justify-between gap-2"><span className="text-navy-600 truncate">{v}</span><b className="text-navy-800">{n}</b></li>)}
              </ul>
              <p className="text-[11px] text-navy-400 mt-3">Frequent "No vehicle available" or "Dates not available" means demand you could serve with more of these vehicles.</p>
            </div>
          </div>
        );
      })()}

      {/* Cards grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3">
        {sorted.map((inq) => (
          <div
            key={inq.id}
            className="card !p-4 hover:shadow-card-hover transition-shadow cursor-pointer"
            onClick={() => navigate(`/inquiries/${inq.id}`)}
          >
            <div className="flex items-start justify-between gap-2 mb-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-navy-50 flex items-center justify-center flex-shrink-0">
                  <MessageSquare size={16} className="text-navy-500" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-navy-800 truncate">{inq.customerName}</p>
                  <p className="text-xs text-navy-400">{inq.customerPhone}</p>
                </div>
              </div>
              <div className="flex flex-col items-end gap-1 flex-shrink-0">
                <StatusBadge status={inq.status} />
                {isWeddingRequest(inq.notes) && <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full bg-pink-50 text-pink-700 flex items-center gap-1"><Heart size={10} /> Wedding</span>}
                {inq.status === 'Pending' && (() => {
                  const st = stage(inq);
                  const mine = followUps.filter((x) => x.inquiryId === inq.id);
                  const t = temperatureOf(mine, inq.quote);
                  const r = responseInfo(inq.createdAt, mine);
                  return (
                    <>
                      {inq.stage && inq.stage !== 'NEW'
                        ? <span className={`text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full ${stageInfo(inq.stage).cls}`}>{stageInfo(inq.stage).label}{inq.consultation?.leadQuality ? ` · ${inq.consultation.leadQuality}` : t.level !== 'New' ? ` · ${t.level}` : ''}</span>
                        : <span className={`text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full ${STAGE_STYLE[st.stage]}`}>{st.stage}{t.level !== 'New' ? ` · ${t.level}` : ''}</span>}
                      {!r.contacted && r.late && <span className="text-[10px] font-bold text-red-600">⚠ {r.time} waiting</span>}
                    </>
                  );
                })()}
              </div>
            </div>

            <div className="text-xs text-navy-600 space-y-1 mb-2">
              <p className="flex items-center gap-1.5 min-w-0"><Car size={12} className="text-navy-400 flex-shrink-0" /><span className="font-medium text-navy-700 truncate">{inq.requestedVehicle}</span></p>
              <p className="flex items-center gap-1.5"><Calendar size={12} className="text-navy-400 flex-shrink-0" />{inq.startDate || '—'} → {inq.endDate || '—'}<span className="text-navy-400 truncate">· {inq.referral || '—'}</span></p>
            </div>

            {inq.alternativeChosen ? (
              <div className="flex items-center gap-1.5 text-xs text-blue-700 bg-blue-50 rounded-lg px-2.5 py-1.5 mb-2">
                ↪ Customer chose an alternative — continued in a new inquiry
              </div>
            ) : inq.status === 'Lost' && inq.lostReason && (
              <div className="flex items-center gap-1.5 text-xs text-red-600 bg-red-50 rounded-lg px-2.5 py-1.5 mb-2">
                <AlertTriangle size={11} />
                {inq.lostReason}
              </div>
            )}
            {(inq.vehicleHistory?.length ?? 0) > 0 && (
              <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-700 bg-blue-50 rounded-lg px-2.5 py-1.5 mb-2">
                ↻ Alternative chosen — vehicle choice {inq.vehicleHistory!.length + 1} (was {inq.vehicleHistory![inq.vehicleHistory!.length - 1].vehicle.replace(/\s*\(.*\)$/, '')})
              </div>
            )}
            {inq.alternativeOf && (
              <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 rounded-lg px-2.5 py-1.5 mb-2">
                ✓ Alternative chosen by customer
              </div>
            )}

            {(() => {
              const st = stage(inq);
              if (st.last) return (
                <div className="text-xs bg-navy-50/60 rounded-lg px-2.5 py-1.5 mb-2">
                  <p className="flex items-center gap-1.5 text-navy-500"><Clock size={11} /> Last: {st.last.channel} · <b className="text-navy-700">{st.last.outcome}</b></p>
                  {st.due && <p className={`flex items-center gap-1.5 mt-1 font-semibold ${st.stage === 'Follow-up due' ? 'text-amber-700' : 'text-navy-400'}`}><CalendarClock size={11} /> Follow up {st.due}</p>}
                </div>
              );
              const req = parseRequest(inq.notes);
              const preview = req.reference ? `Website request ${req.reference}${req.fields.Type ? ' · ' + req.fields.Type : ''}` : inq.notes;
              return preview ? <p className="text-xs text-navy-400 bg-navy-50/60 rounded-lg px-2.5 py-1.5 mb-2 truncate">{preview}</p> : null;
            })()}

            {/* Quick actions — one row */}
            {inq.status === 'Pending' && (
              <div className="flex gap-1.5" onClick={(e) => e.stopPropagation()}>
                {inq.customerPhone && (
                  <a href={`tel:+${intlDigits(inq.customerPhone)}`} className="flex-1 flex items-center justify-center gap-1.5 text-xs py-1.5 rounded-lg bg-navy-700 text-white hover:bg-navy-600 font-medium">
                    <Phone size={12} /> Call
                  </a>
                )}
                <button type="button" onClick={() => navigate(`/inquiries/${inq.id}`)}
                        className="flex-1 flex items-center justify-center gap-1.5 text-xs py-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 font-medium">
                  <MessageCircle size={12} /> Review
                </button>
                <button type="button" onClick={() => convertInquiry(inq)} title="Convert" aria-label="Convert"
                        className="px-2.5 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 transition-colors">
                  <Check size={14} />
                </button>
                <button type="button" onClick={() => openLostModal(inq)} title="Mark lost" aria-label="Mark lost"
                        className="px-2.5 rounded-lg bg-red-50 text-red-600 hover:bg-red-100 transition-colors">
                  <X size={14} />
                </button>
              </div>
            )}
          </div>
        ))}
        {sorted.length === 0 && (
          <div className="col-span-full text-center py-16 text-navy-400 text-sm">No inquiries found.</div>
        )}
      </div>

      {/* Add Modal */}
      <Modal open={modal === 'add'} onClose={() => setModal(null)} title="Add Inquiry">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <p className="label">Customer Name *</p>
            <input className="input" value={form.customerName} onChange={(e) => set('customerName', e.target.value)} />
          </div>
          <div>
            <p className="label">Phone</p>
            <input className="input" value={form.customerPhone} onChange={(e) => set('customerPhone', e.target.value)} />
          </div>
          <div>
            <p className="label">Requested Vehicle *</p>
            <Select value={carTyped ? OTHER : form.vehicleId ?? ''} onChange={pickCar} options={carOptions} searchable
                    placeholder="Choose the car…" searchPlaceholder="Car number, model…" />
            {carTyped && (
              <input className="input mt-2" autoFocus value={form.requestedVehicle} onChange={(e) => set('requestedVehicle', e.target.value)} placeholder="e.g. any van, a 7-seater, Axio or Prius" />
            )}
          </div>
          <div>
            <p className="label">Referral / Source</p>
            <Select
              value={form.referral}
              onChange={(val) => set('referral', val)}
              placeholder="How did they hear about us?"
              options={[
                ...REFERRAL_SOURCES,
                ...owners.map((o) => ({
                  value: o.name,
                  label: o.name,
                  sub: 'Owner referral',
                })),
              ]}
            />
          </div>
          <div>
            <p className="label">Start Date</p>
            <DateInput value={form.startDate} onChange={(v) => set('startDate', v)} />
          </div>
          <div>
            <p className="label">End Date</p>
            <DateInput value={form.endDate} onChange={(v) => set('endDate', v)} />
          </div>
          <div className="sm:col-span-2">
            <p className="label">Notes</p>
            <textarea className="input resize-none" rows={3} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
          </div>
        </div>
        <div className="flex justify-end gap-3 mt-6">
          <button onClick={() => setModal(null)} className="btn-secondary">Cancel</button>
          <button onClick={handleSave} className="btn-primary" disabled={!form.customerName || !form.requestedVehicle}>Save Inquiry</button>
        </div>
      </Modal>

      {/* Lost Reason Modal */}
      <Modal open={modal === 'lost'} onClose={() => setModal(null)} title="Mark as Lost">
        <div className="space-y-4">
          <p className="text-sm text-navy-600">
            Why was <span className="font-semibold text-navy-800">{lostTarget?.customerName}</span>'s inquiry lost?
          </p>

          <div>
            <p className="label">Reason *</p>
            <Select
              value={lostReason}
              onChange={(v) => { setLostReason(v); if (v !== 'Other') setLostCustom(''); }}
              options={LOST_REASONS.map((r) => ({ value: r, label: r }))}
            />
          </div>

          {lostReason === 'Other' && (
            <div>
              <p className="label">Custom Reason</p>
              <input
                className="input"
                value={lostCustom}
                onChange={(e) => setLostCustom(e.target.value)}
                placeholder="Describe why this inquiry was lost..."
                autoFocus
              />
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button onClick={() => setModal(null)} className="btn-secondary">Cancel</button>
            <button
              onClick={confirmLost}
              disabled={lostReason === 'Other' && !lostCustom.trim()}
              className="px-5 py-2 rounded-xl text-sm font-semibold bg-red-600 text-white hover:bg-red-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Confirm Lost
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
