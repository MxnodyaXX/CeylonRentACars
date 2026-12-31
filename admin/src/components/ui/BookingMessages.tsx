import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCheck, Check, Clock, Eye, FileText, Link2, Loader2, MessageSquare, RefreshCw, Send as SendIcon, XCircle } from 'lucide-react';
import Modal from './Modal';
import type { Booking } from '../../types';
import { supabase, supabaseEnabled } from '../../lib/supabase';
import { hasLink, messageSteps, stepState, type MessageStep, type SmsRow } from '../../lib/messageChecklist';
import { useStore, textFinalBillNow, textRentalStartedNow, textReturnReceivedNow, rentalStartedText, returnReceivedText, finalBillText } from '../../store/useStore';
import { useAuthStore } from '../../store/useAuthStore';
import { toast } from '../../store/useToast';
import { sendSms, smsTemplates } from '../../lib/sms';
import SendCustomSmsModal, { useMaySendCustomSms } from './SendCustomSmsModal';
import { smsUnits } from '../../lib/smsTemplates';
import { bookingConfirmationText } from '../../lib/printReceipt';
import { printInvoice } from '../../lib/printInvoice';
import { paymentReceiptFor, paymentReceiptLink, printPaymentReceipt } from '../../lib/paymentReceipts';

/*
 * The booking → Messages: every text the customer should get, stage by stage, whether it went (the SMS log),
 * whether its document link went with it — and Send for one that didn't.
 */

const BADGE: Record<ReturnType<typeof stepState>, { text: string; cls: string; Icon: typeof Check }> = {
  delivered: { text: 'Delivered', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', Icon: CheckCheck },
  sent:      { text: 'Sent', cls: 'bg-sky-50 text-sky-700 border-sky-200', Icon: Check },
  failed:    { text: 'Failed', cls: 'bg-red-50 text-red-700 border-red-200', Icon: XCircle },
  skipped:   { text: 'Not sent', cls: 'bg-amber-50 text-amber-800 border-amber-200', Icon: AlertTriangle },
  missing:   { text: 'Not sent yet', cls: 'bg-red-50 text-red-700 border-red-200', Icon: AlertTriangle },
  later:     { text: 'Later', cls: 'bg-navy-50 text-navy-400 border-navy-100', Icon: Clock },
};
/** where the PDF link goes in the preview — a real one is made when it is sent (they are ~400 characters) */
const LINK = '⟦LINK⟧';
const LINK_LEN = 400;

/** the exact text a step sends (the link shown as a placeholder) */
function previewText(s: MessageStep, b: Booking, v: ReturnType<typeof useStore.getState>['vehicles'][number] | undefined): string {
  if (s.kind === 'confirmation') return bookingConfirmationText(b, v, LINK);
  if (s.kind === 'started') return rentalStartedText(b);
  if (s.kind === 'received') return returnReceivedText(b);
  if (s.kind === 'final') return finalBillText(b, LINK);
  if (s.kind === 'cheque') { const c = (b.paymentReports ?? []).find((x) => x.id === s.entryId); return c ? chequeText(b, c) : ''; }
  const r = s.entryId ? paymentReceiptFor(b, v, s.entryId) : null;
  const p = (b.payments ?? []).find((x) => x.id === s.entryId);
  return smsTemplates.paymentReceipt(b.customerName, r?.receiptNo ?? '', LINK, { kind: p?.kind, method: p?.method, amount: p?.amount });
}

/** the "cheque received — pending clearance" text */
function chequeText(b: Booking, c: NonNullable<Booking['paymentReports']>[number]) {
  return smsTemplates.chequeReceived(b.customerName, c.amount, c.kind, [c.chequeNo && `no. ${c.chequeNo}`, c.bank].filter(Boolean).join(', ') || undefined);
}

const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });

export default function BookingMessages({ b, by, canPay }: { b: Booking; by: string; canPay: boolean }) {
  const vehicles = useStore((s) => s.vehicles);
  const drivers = useStore((s) => s.drivers);
  const logBookingActivity = useStore((s) => s.logBookingActivity);
  const v = vehicles.find((x) => x.id === b.vehicleId);
  const canSeeLog = useAuthStore((s) => s.currentUser?.role !== 'staff' || s.can('canViewInquiries'));
  const [rows, setRows] = useState<SmsRow[] | null>(null);
  const [busy, setBusy] = useState('');
  const [preview, setPreview] = useState<MessageStep | null>(null);
  const mayWrite = useMaySendCustomSms();
  const [writing, setWriting] = useState(false);

  const load = useCallback(async () => {
    if (!supabaseEnabled || !canSeeLog) { setRows([]); return; }
    const { data, error } = await supabase.from('sms_log').select('category,status,message,created_at,error,recipient_role')
      .eq('related_id', b.id).order('created_at', { ascending: true });
    if (error) { toast.error('Could not read the SMS log', error.message); setRows([]); return; }
    setRows((data ?? []) as SmsRow[]);
  }, [b.id, canSeeLog]);
  useEffect(() => { void load(); }, [load]);

  const steps = messageSteps(b, v, rows ?? []);

  /** the document that goes with it, opened to look at */
  const viewDoc = async (s: MessageStep) => {
    // as it is sent: with the usual "Authorized by" signature
    const ok = s.kind === 'payment' && s.entryId ? await printPaymentReceipt(b, v, s.entryId, { usual: true }) : printInvoice(b, v, { usual: true });
    if (!ok) toast.error('Not opened', 'Allow pop-ups for this site and try again.');
  };
  const send = async (s: MessageStep) => {
    setPreview(null);
    setBusy(s.id);
    try {
      let ok = false;
      if (s.kind === 'confirmation') {
        const { sendBookingReceipt } = await import('../../lib/printReceipt');
        ok = await sendBookingReceipt(b, v, drivers.find((d) => d.id === b.driverId));
      } else if (s.kind === 'started') {
        textRentalStartedNow(b.id, by); ok = true;
      } else if (s.kind === 'received') {
        ok = await textReturnReceivedNow(b.id);
      } else if (s.kind === 'final') {
        ok = await textFinalBillNow(b.id);
      } else if (s.kind === 'cheque') {
        const c = (b.paymentReports ?? []).find((x) => x.id === s.entryId);
        if (c) ok = await sendSms(b.customerPhone, chequeText(b, c), { category: 'chequeReceived', role: 'customer', relatedId: b.id, transactional: true });
      } else if (s.kind === 'payment' && s.entryId) {
        const r = paymentReceiptFor(b, v, s.entryId);
        const link = r ? await paymentReceiptLink(b, v, s.entryId) : null;
        if (!r || !link) { toast.error('Receipt not sent', 'It could not be made or stored — try again.'); return; }
        ok = await sendSms(b.customerPhone, smsTemplates.paymentReceipt(b.customerName, r.receiptNo, link, (({ kind, method, amount }) => ({ kind, method, amount }))((b.payments ?? []).find((x) => x.id === s.entryId) ?? { kind: undefined, method: undefined, amount: undefined })),
          { category: 'paymentReceipt', role: 'customer', relatedId: b.id, transactional: true });
        if (ok) logBookingActivity(b.id, { by: 'System', type: 'Message', text: `Receipt ${r.receiptNo} sent to the customer` });
      }
      if (ok) toast.success('Sent', `${s.label} — ${b.customerName}.`);
    } finally {
      setBusy('');
      setTimeout(() => void load(), 2500);   // the log row is written by the send-sms function
    }
  };

  const mayFor = (s: MessageStep) => (s.kind === 'payment' || s.kind === 'final' ? canPay : true);
  const open = steps.filter((s) => ['missing', 'failed', 'skipped'].includes(stepState(s))).length;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="font-semibold text-navy-800 flex items-center gap-1.5"><MessageSquare size={15} /> Messages to the customer</p>
          <p className="text-xs text-navy-400">{rows === null ? 'Reading the SMS log…' : open ? `${open} not sent — send ${open === 1 ? 'it' : 'them'} from here` : 'Everything due so far has gone.'}</p>
        </div>
        <div className="flex gap-2">
          {mayWrite && <button type="button" onClick={() => setWriting(true)} className="btn-primary !py-1.5 text-sm inline-flex items-center gap-1.5"><SendIcon size={13} /> Write a message</button>}
          <button type="button" onClick={() => { setRows(null); void load(); }} className="btn-secondary !py-1.5 text-sm inline-flex items-center gap-1.5"><RefreshCw size={13} /> Refresh</button>
        </div>
      {writing && <SendCustomSmsModal booking={b} onClose={() => { setWriting(false); setTimeout(() => void load(), 2500); }} />}
      </div>
      {!supabaseEnabled && <p className="text-xs rounded-lg bg-amber-50 text-amber-800 px-3 py-2">Texts are sent only on the live system — this is the test copy.</p>}
      {supabaseEnabled && !canSeeLog && <p className="text-xs rounded-lg bg-amber-50 text-amber-800 px-3 py-2">Your login can't read the SMS log, so this list goes by the booking's history only.</p>}

      <div className="divide-y divide-navy-50 rounded-2xl border border-navy-100 bg-white">
        {steps.map((s) => {
          const st = stepState(s);
          const { text, cls, Icon } = BADGE[st];
          const sentAt = s.row?.created_at ?? s.fromHistory;
          const canSend = mayFor(s) && st !== 'later';
          return (
            <div key={s.id} className="flex flex-wrap items-start gap-3 px-3 py-2.5">
              <span className={`mt-0.5 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${cls}`}><Icon size={11} /> {text}</span>
              <div className="min-w-0 flex-1">
                <p className={`text-sm font-semibold ${st === 'later' ? 'text-navy-400' : 'text-navy-800'}`}>{s.label}</p>
                <p className="text-[11px] text-navy-400">
                  {sentAt ? `${when(sentAt)}${s.fromHistory && !s.row ? ' (from the history)' : ''}` : s.when}
                  {s.row?.status === 'skipped' || s.row?.status === 'failed' ? ` · ${s.row.error || 'see the SMS log'}` : ''}
                </p>
                {s.doc && (
                  <p className={`mt-0.5 inline-flex items-center gap-1 text-[11px] ${hasLink(s.row) ? 'text-emerald-700' : 'text-navy-400'}`}>
                    <FileText size={11} /> {s.doc}{s.row ? (hasLink(s.row) ? ' — link sent' : ' — no link in the text') : ''}
                  </p>
                )}
              </div>
              {canSend && (
                <button type="button" disabled={!!busy} onClick={() => setPreview(s)}
                        className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50 ${st === 'sent' || st === 'delivered' ? 'bg-navy-50 text-navy-600 hover:bg-navy-100' : 'bg-emerald-600 text-white hover:bg-emerald-700'}`}>
                  {busy === s.id ? <Loader2 size={12} className="animate-spin" /> : <SendIcon size={12} />} {st === 'sent' || st === 'delivered' ? 'Send again' : 'Send'}
                </button>
              )}
            </div>
          );
        })}
      </div>
      {preview && (() => {
        const text = previewText(preview, b, v);
        const parts = text.split(LINK);
        const units = smsUnits(text.split(LINK).join('x'.repeat(LINK_LEN))).units;
        return (
          <Modal open onClose={() => setPreview(null)} title={`Preview — ${preview.label}`} width="max-w-md">
            <p className="text-xs text-navy-500 mb-2">To <span className="font-semibold text-navy-800">{b.customerName}</span> · {b.customerPhone}</p>
            <div className="rounded-2xl rounded-tl-sm bg-navy-50 border border-navy-100 px-3 py-2.5 text-sm text-navy-800 whitespace-pre-wrap break-words">
              {parts.map((t, i) => (
                <span key={i}>{t}{i < parts.length - 1 && (
                  <span className="inline-flex items-center gap-1 rounded bg-emerald-100 text-emerald-800 px-1.5 text-xs font-semibold"><Link2 size={11} /> link: {preview.doc ?? 'PDF'}</span>
                )}</span>
              ))}
            </div>
            <p className="mt-2 text-[11px] text-navy-400">
              {units} SMS unit{units === 1 ? '' : 's'}{parts.length > 1 ? ' — the link is made when it is sent (about 400 characters)' : ''}.
            </p>
            {preview.doc && (preview.kind === 'payment' || preview.kind === 'final' || preview.kind === 'confirmation') && (
              <button type="button" onClick={() => viewDoc(preview)} className="mt-3 btn-secondary !py-1.5 text-sm inline-flex items-center gap-1.5">
                <Eye size={14} /> See it: {preview.doc}
              </button>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setPreview(null)} className="btn-secondary !py-1.5 text-sm">Cancel</button>
              <button type="button" disabled={!supabaseEnabled} title={supabaseEnabled ? undefined : 'Texts are sent only on the live system'} onClick={() => void send(preview)} className="disabled:opacity-50 inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-emerald-700">
                <SendIcon size={14} /> Send
              </button>
            </div>
          </Modal>
        );
      })()}
      {canSeeLog && supabaseEnabled && <p className="text-[11px] text-navy-400">Every text for this booking, word for word: <Link to={`/sms-log?q=${encodeURIComponent(b.id)}`} className="underline">SMS log</Link></p>}
    </div>
  );
}
