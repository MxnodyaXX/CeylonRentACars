import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BadgeCheck, CalendarCheck, Eye, FileCheck2, FileSignature, FileText, HandCoins, ReceiptText, Undo2, Wallet, type LucideIcon } from 'lucide-react';
import { useAuthStore } from '../../store/useAuthStore';
import { loadDesignLibrary, loadInvoiceUses, templateIdFor, type InvoiceCase, type InvoiceUses, type SavedDesign } from '../../lib/agreementTemplate';
import { previewReceipt, type ReceiptKind } from '../../lib/paymentReceipts';
import { toast } from '../../store/useToast';

/*
 * Settings → Documents: every document the customer gets, in one place — what it is, when it's used, and where
 * to design it. The invoices open straight on the template for that situation (Invoice design ?case=…).
 */

type Icon = LucideIcon;

const INVOICE_DOCS: { kase: InvoiceCase; title: string; when: string; icon: Icon; color: string }[] = [
  { kase: 'confirmation', title: 'Booking confirmation', when: 'A booking not started yet — the advance received and the balance due at pickup', icon: CalendarCheck, color: 'bg-emerald-600' },
  { kase: 'customerOwes', title: 'Invoice — customer pays', when: 'The final bill when the customer still has to pay (or it is settled exactly)', icon: ReceiptText, color: 'bg-red-600' },
  { kase: 'depositBack', title: 'Invoice — deposit to return', when: 'The final bill when part or all of the security deposit goes back to the customer', icon: Undo2, color: 'bg-violet-600' },
  { kase: 'overpaidBack', title: 'Invoice — overpayment to return', when: 'The final bill when the customer paid more than the bill and gets the rest back', icon: HandCoins, color: 'bg-violet-600' },
];

const RECEIPTS: { kind: ReceiptKind; title: string; when: string; icon: Icon }[] = [
  { kind: 'advance', title: 'Advance payment receipt', when: 'A payment before the pickup', icon: Wallet },
  { kind: 'handover', title: 'Payment at handover receipt', when: 'The rent and the security deposit paid at the pickup', icon: BadgeCheck },
  { kind: 'final', title: 'Final payment receipt', when: 'A payment at the return, or money given back (refund, deposit returned)', icon: FileCheck2 },
];

const card = 'flex items-start gap-4 p-4 bg-white rounded-2xl shadow-card border border-gray-100 hover:border-navy-200 hover:shadow-md text-left transition-all';

function Tile({ icon: I, color, title, text, foot }: { icon: Icon; color: string; title: string; text: string; foot?: React.ReactNode }) {
  return (
    <>
      <div className={`w-11 h-11 rounded-xl ${color} flex items-center justify-center flex-shrink-0`}><I size={20} className="text-white" /></div>
      <div className="min-w-0">
        <p className="font-semibold text-navy-800 text-sm">{title}</p>
        <p className="text-xs text-navy-400 mt-1 leading-relaxed">{text}</p>
        {foot && <div className="mt-1.5 text-[11px] [overflow-wrap:anywhere]">{foot}</div>}
      </div>
    </>
  );
}

export default function DocumentsSection() {
  const can = useAuthStore((s) => s.can);
  const invoices = can('canDesignInvoice');
  const [lib, setLib] = useState<SavedDesign[] | null>(null);
  const [uses, setUses] = useState<InvoiceUses>({});
  useEffect(() => {
    if (!invoices) return;
    loadDesignLibrary('invoice').then(setLib).catch(() => setLib([]));
    loadInvoiceUses().then(setUses).catch(() => setUses({}));
  }, [invoices]);

  /** which saved template prints for that situation — or that it falls back to the invoice in use */
  const usedBy = (kase: InvoiceCase) => {
    if (!lib) return <span className="text-navy-300">…</span>;
    const id = templateIdFor(uses, kase, lib).id;
    const d = id ? lib.find((x) => x.id === id) : undefined;
    if (d) return <span className="text-emerald-700 font-medium">Design: {d.name}</span>;
    return kase === 'confirmation'
      ? <span className="text-amber-700 font-medium">Not made yet — open to make it from your invoice</span>
      : <span className="text-navy-500">Prints with the invoice in use</span>;
  };

  const show = can('canAgreementDesign') || can('canAgreementWording') || can('canAgreementDocs') || invoices;
  if (!show) return null;

  return (
    <section id="set-documents" className="mb-10">
      <p className="text-xs font-semibold text-navy-400 uppercase tracking-wider mb-1">Documents</p>
      <p className="text-xs text-navy-400 mb-3">Everything the customer receives — open one to change how it looks.</p>

      {(can('canAgreementDesign') || can('canAgreementWording') || can('canAgreementDocs')) && <>
        <p className="text-[11px] font-semibold text-navy-500 mb-2">Agreements</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-5">
          {can('canAgreementDesign') && (
            <Link to="/agreement-design" className={card}>
              <Tile icon={FileSignature} color="bg-red-600" title="Rental agreement (printed)"
                    text="Your agreement PDF with the booking's fields placed on it — Print agreement fills it in for each booking." />
            </Link>
          )}
          {can('canAgreementDocs') && (
            <Link to="/agreement-documents" className={card}>
              <Tile icon={FileText} color="bg-blue-600" title="Agreement documents (Word)"
                    text="The vehicle owner, driver and renter agreements — edit them like a Word document, print them, or download them for Word." />
            </Link>
          )}
          {can('canAgreementWording') && (
            <Link to="/agreements" className={card}>
              <Tile icon={FileSignature} color="bg-navy-800" title="Booking e-Agreement (online)"
                    text="The policy values, the approved wording (CRC-AGR-003), exceptions and the go-live switch for the online agreement." />
            </Link>
          )}
        </div>
      </>}

      {invoices && <>
        <p className="text-[11px] font-semibold text-navy-500 mb-2">Booking confirmation &amp; invoices <span className="font-normal text-navy-400">— the right one prints by itself for each booking</span></p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-5">
          {INVOICE_DOCS.map((d) => (
            <Link key={d.kase} to={`/invoice-design?case=${d.kase}`} className={card}>
              <Tile icon={d.icon} color={d.color} title={d.title} text={d.when} foot={usedBy(d.kase)} />
            </Link>
          ))}
        </div>

        <p className="text-[11px] font-semibold text-navy-500 mb-2">Payment receipts <span className="font-normal text-navy-400">— filled in for every payment, and linked in the payment text</span></p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {RECEIPTS.map((r) => (
            <button key={r.kind} type="button" className={card}
                    onClick={() => { if (!previewReceipt(r.kind)) toast.error('Preview not opened', 'Allow pop-ups for this site and try again.'); }}>
              <Tile icon={r.icon} color="bg-amber-600" title={r.title} text={r.when}
                    foot={<span className="inline-flex items-center gap-1 text-navy-600 font-medium"><Eye size={11} /> See a sample · your picture, with the values written in</span>} />
            </button>
          ))}
        </div>
      </>}
    </section>
  );
}

