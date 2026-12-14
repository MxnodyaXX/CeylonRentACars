import { useEffect, useMemo, useState } from 'react';
import { Download, Printer, Search } from 'lucide-react';
import Modal from '../ui/Modal';
import { useStore } from '../../store/useStore';
import { useAuthStore } from '../../store/useAuthStore';
import { toast } from '../../store/useToast';
import { bookingNo } from '../../lib/bookingRecord';
import { loadApplications } from '../../lib/partnerApplications';
import { DOC_CSS, downloadWord, printAgreementDoc, safeHtml, type AgreementDoc, type AgreementKind } from '../../lib/agreementDocs';
import { driverValues, fieldsIn, fillHtml, ownerValues, renterValues } from '../../lib/agreementFields';
import type { PartnerApplication } from '../../types';

/* "Fill in": pick the vehicle (owner agreement), the driver, or the booking (renter agreement) — every field
   in the document gets that record's value; anything missing or wrong can be typed in; then print or download. */

const dNice = (d?: string) => (d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const REP_KEY = 'crc-agreement-rep';   // who signs for the company — remembered on this computer
/** only who signs for the company is kept between agreements — anything else typed belongs to one agreement */
const remembered = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(REP_KEY) ?? '{}'); } catch { return {}; } };
const PICK: Record<AgreementKind, string> = { owner: 'Which vehicle?', driver: 'Which driver?', renter: 'Which booking?' };

export default function FillAgreement({ open, onClose, doc, kind }: { open: boolean; onClose: () => void; doc: AgreementDoc | null; kind: AgreementKind }) {
  const { vehicles, owners, drivers, bookings } = useStore();
  const staff = useAuthStore((s) => s.currentUser?.name ?? '');
  const [q, setQ] = useState('');
  const [id, setId] = useState('');
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [apps, setApps] = useState<PartnerApplication[]>([]);

  useEffect(() => {
    if (!open) return;
    setQ(''); setId('');
    setTyped(remembered());
    if (kind === 'owner') loadApplications().then(setApps).catch(() => setApps([]));
  }, [open, kind]);

  // the records to choose from
  const options = useMemo(() => {
    const ownerName = (oid: string) => owners.find((o) => o.id === oid)?.name ?? '';
    const list = kind === 'owner'
      ? [...vehicles].sort((a, b) => a.vehicleNumber.localeCompare(b.vehicleNumber)).map((v) => ({ id: v.id, title: v.vehicleNumber, sub: `${v.brand} ${v.model} · ${ownerName(v.ownerId) || 'no owner'}` }))
      : kind === 'driver'
        ? [...drivers].sort((a, b) => a.name.localeCompare(b.name)).map((d) => ({ id: d.id, title: d.name, sub: [d.phone, d.licenseNumber].filter(Boolean).join(' · ') }))
        : [...bookings].sort((a, b) => b.startDate.localeCompare(a.startDate)).map((b) => ({
            id: b.id, title: `${bookingNo(b)} · ${b.customerName}`,
            sub: `${vehicles.find((v) => v.id === b.vehicleId)?.vehicleNumber ?? ''} · ${dNice(b.startDate)} – ${dNice(b.endDate)} · ${b.status}`,
          }));
    const s = q.trim().toLowerCase();
    return (s ? list.filter((o) => `${o.title} ${o.sub}`.toLowerCase().includes(s)) : list).slice(0, 60);
  }, [kind, vehicles, owners, drivers, bookings, q]);

  // the chosen record's values
  const base = useMemo((): Record<string, string> | null => {
    if (!id) return null;
    if (kind === 'owner') {
      const v = vehicles.find((x) => x.id === id);
      if (!v) return null;
      const app = apps.filter((a) => a.vehicleId === v.id && a.status === 'Approved').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      return ownerValues(v, owners.find((o) => o.id === v.ownerId), staff, app);
    }
    if (kind === 'driver') { const d = drivers.find((x) => x.id === id); return d ? driverValues(d, staff) : null; }
    const b = bookings.find((x) => x.id === id);
    if (!b) return null;
    const v = vehicles.find((x) => x.id === b.vehicleId);
    return renterValues(b, v, staff, { owner: owners.find((o) => o.id === v?.ownerId), driverName: drivers.find((d) => d.id === b.driverId)?.name });
  }, [id, kind, vehicles, owners, drivers, bookings, apps, staff]);

  const fields = useMemo(() => (doc ? fieldsIn(doc.html, kind) : []), [doc, kind]);
  const values = useMemo(() => {
    const out: Record<string, string> = { ...(base ?? {}) };
    for (const [k, v] of Object.entries(typed)) if (v !== undefined) out[k] = v;
    return out;
  }, [base, typed]);
  const missing = fields.filter((f) => !(values[f.key] ?? '').trim()).length;
  const filled = useMemo(() => (doc && base ? fillHtml(safeHtml(doc.html), values) : ''), [doc, base, values]);
  const chosen = options.find((o) => o.id === id) ?? null;

  const type = (k: string, v: string) => {
    setTyped((t) => {
      const n = { ...t, [k]: v };
      if (k === 'companyRep' || k === 'companyRepRole') localStorage.setItem(REP_KEY, JSON.stringify({ companyRep: n.companyRep, companyRepRole: n.companyRepRole }));
      return n;
    });
  };
  const ready = (): AgreementDoc | null => (doc && base ? { ...doc, html: filled, title: `${doc.title} — ${chosen?.title ?? ''}` } : null);
  const print = () => { const d = ready(); if (d && !printAgreementDoc(d)) toast.error('Allow pop-ups to print'); };
  const word = () => { const d = ready(); if (d) downloadWord(d, `${chosen?.title ?? ''}`); };

  if (!doc) return null;
  const groups = [...new Set(fields.map((f) => f.group))];

  return (
    <Modal open={open} onClose={onClose} title="Fill in the agreement" width="max-w-7xl" maxHeight="max-h-[96vh]" closeOnOutside={!id}>
      <style>{DOC_CSS}{'.crc-doc .blank { color: #9aa3b5; }'}</style>
      {!fields.length && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 mb-3 text-sm text-amber-900">
          This agreement has no fields yet. In the editor, select a blank (the dots) and click <b>Insert field</b> — then it fills in here.
        </div>
      )}
      <div className="grid lg:grid-cols-[360px_1fr] gap-4 min-h-[60vh]">
        {/* left: choose the record, then check the values */}
        <div className="space-y-3 min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wider text-navy-400">1 · {PICK[kind]}</p>
          {chosen ? (
            <div className="rounded-xl border border-navy-100 bg-navy-50/60 px-3 py-2 flex items-start gap-2">
              <div className="min-w-0 flex-1"><p className="font-semibold text-sm text-navy-800 truncate">{chosen.title}</p><p className="text-xs text-navy-500 truncate">{chosen.sub}</p></div>
              <button type="button" className="text-xs font-semibold text-brand-600 hover:underline" onClick={() => setId('')}>Change</button>
            </div>
          ) : (
            <>
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-navy-400" />
                <input className="input !pl-8" autoFocus placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
              </div>
              <ul className="max-h-[55vh] overflow-y-auto space-y-1">
                {options.map((o) => (
                  <li key={o.id}>
                    <button type="button" onClick={() => { setId(o.id); setTyped(remembered()); }} className="w-full text-left rounded-lg px-3 py-2 hover:bg-navy-50">
                      <p className="text-sm font-semibold text-navy-800 truncate">{o.title}</p>
                      <p className="text-xs text-navy-500 truncate">{o.sub}</p>
                    </button>
                  </li>
                ))}
                {!options.length && <li className="text-sm text-navy-400 px-3 py-2">Nothing found.</li>}
              </ul>
            </>
          )}

          {base && fields.length > 0 && (
            <>
              <p className="text-xs font-semibold uppercase tracking-wider text-navy-400 pt-1">
                2 · Check the details {missing > 0 && <span className="normal-case tracking-normal text-amber-700">— {missing} empty (printed as a line to write on)</span>}
              </p>
              <div className="space-y-3 max-h-[52vh] overflow-y-auto pr-1">
                {groups.map((g) => (
                  <div key={g} className="space-y-1.5">
                    <p className="text-[11px] font-semibold text-navy-500">{g}</p>
                    {fields.filter((f) => f.group === g).map((f) => {
                      const v = values[f.key] ?? '';
                      return (
                        <label key={f.key} className="block">
                          <span className="text-[11px] text-navy-500">{f.label}</span>
                          <input className={`input !py-1.5 text-sm ${v.trim() ? '' : '!border-amber-300 !bg-amber-50/60'}`} value={v} onChange={(e) => type(f.key, e.target.value)} />
                        </label>
                      );
                    })}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button type="button" className="btn-primary flex items-center justify-center gap-1.5" onClick={print}><Printer size={15} /> Print / PDF</button>
                <button type="button" className="btn-secondary flex items-center justify-center gap-1.5" onClick={word}><Download size={15} /> Word</button>
              </div>
            </>
          )}
        </div>

        {/* right: the agreement as it will print */}
        <div className="rounded-2xl bg-navy-100/60 p-3 overflow-y-auto max-h-[80vh] min-w-0">
          {base ? (
            <div className="mx-auto bg-white shadow rounded-xl max-w-[800px]">
              {doc.header && <img src={doc.header} alt="" className="w-full px-3 pt-3" />}
              <div className="crc-doc px-8 py-5" dangerouslySetInnerHTML={{ __html: filled }} />
              {doc.footer && <img src={doc.footer} alt="" className="w-full px-3 pb-3" />}
            </div>
          ) : <p className="text-sm text-navy-400 text-center py-20">Choose on the left — the agreement fills in here.</p>}
        </div>
      </div>
    </Modal>
  );
}
