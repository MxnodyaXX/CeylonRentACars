/*
 * A booking's messages to the customer, as a checklist (the booking → Messages): each text the customer should get
 * at each stage, whether it went (from the SMS log — sent, delivered, failed or not sent and why), and whether the
 * document link went with it. A step with no text yet can be sent from there.
 *
 *   confirmation  the booking is saved                     → bookingConfirmation (+ the confirmation PDF)
 *   payment       each payment / money given back           → paymentReceived or paymentReceipt (+ the receipt)
 *   started       the pickup form starts the rental          → vehicleHandedOver
 *   received      the team recorded the return, bill to do   → returnReceived
 *   final         the bill is completed                      → rentalCompleted (+ the invoice)
 */
import type { Booking, PaymentEntry, Vehicle } from '../types';
import { ledgerOf } from './bookingRecord';
import { hasReceipt, paymentReceiptFor } from './paymentReceipts';
import { isBillPending } from './billing';

export interface SmsRow { category: string | null; status: string; message: string; created_at: string; error: string | null; recipient_role?: string | null }

export type StepKind = 'confirmation' | 'payment' | 'cheque' | 'started' | 'received' | 'final';
export interface MessageStep {
  id: string;
  kind: StepKind;
  label: string;
  /** when it is sent */
  when: string;
  /** the document that goes with it, if any */
  doc?: string;
  /** not due yet (e.g. the final bill before the return) */
  later?: boolean;
  /** the text in the SMS log (the latest; a sent one before a failed one) */
  row?: SmsRow;
  /** no log row, but the booking's history says it went */
  fromHistory?: string;
  /** a payment step: the payment's entry id; a cheque step: the cheque's id (booking.paymentReports) */
  entryId?: string;
}

/** History notes the app writes when these texts go (see useStore) */
export const HISTORY_MARK: Partial<Record<StepKind, string>> = {
  started: 'Customer texted that the rental has started',
  received: 'Vehicle received text sent to the customer',
  final: 'Rental completed text sent to the customer',
};

const OK = new Set(['sent', 'delivered', 'queued', 'pending']);
export const rowOk = (r?: SmsRow) => !!r && OK.has(r.status);
/** the text carried a link (the PDF) */
export const hasLink = (r?: SmsRow) => !!r && /https?:\/\//.test(r.message);

/** the best row of these: a sent one wins over a failed one; then the latest */
function pick(rows: SmsRow[]): SmsRow | undefined {
  const sorted = [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return sorted.find(rowOk) ?? sorted[0];
}
const ofCat = (rows: SmsRow[], ...cats: string[]) => rows.filter((r) => r.category && cats.includes(r.category));
const amountTexts = (n: number) => [`Rs ${n.toLocaleString()}`, `Rs ${n.toLocaleString('en-US')}`, `Rs ${Math.round(n).toLocaleString('en-LK')}`];

export function messageSteps(b: Booking, vehicle: Vehicle | undefined, allRows: SmsRow[]): MessageStep[] {
  const rows = allRows.filter((r) => !r.recipient_role || r.recipient_role === 'customer');
  const marks = (b.activity ?? []).filter((a) => a.type === 'Message');
  const marked = (k: StepKind) => { const m = HISTORY_MARK[k]; return m ? marks.find((a) => a.text.startsWith(m))?.at : undefined; };
  const steps: MessageStep[] = [];

  steps.push({ id: 'confirmation', kind: 'confirmation', label: 'Booking confirmation', when: 'When the booking is saved',
    doc: 'Booking confirmation PDF', row: pick(ofCat(rows, 'bookingConfirmation')) });

  // payments: each one matched to the first text after it that names its amount or receipt number
  const payRows = ofCat(rows, 'paymentReceived', 'paymentReceipt', 'chequeCleared').sort((a, c) => a.created_at.localeCompare(c.created_at));
  const used = new Set<SmsRow>();
  const pays = ledgerOf(b).filter((p) => hasReceipt(p) && p.kind !== 'Deposit received');
  pays.forEach((p: PaymentEntry) => {
    const r = paymentReceiptFor(b, vehicle, p.id);
    const after = new Date(p.at).getTime() - 10 * 60_000;
    const mine = payRows.filter((x) => !used.has(x) && new Date(x.created_at).getTime() >= after
      && ((r && x.message.includes(r.receiptNo)) || amountTexts(p.amount).some((t) => x.message.includes(t))));
    // taken at the pickup: the customer was told in the "rental started" text, with the handover receipt
    const row = pick(mine) ?? (p.atPickup ? pick(ofCat(rows, 'vehicleHandedOver')) : undefined);
    mine.forEach((x) => used.add(x));
    const back = p.kind === 'Refund' || p.kind === 'Deposit returned';
    steps.push({ id: `pay-${p.id}`, kind: 'payment', entryId: p.id,
      label: `${back ? (p.kind === 'Refund' ? 'Refund' : 'Deposit returned') : p.kind === 'Advance' ? 'Advance' : 'Payment'} Rs ${p.amount.toLocaleString()}`,
      when: `${new Date(p.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} · ${p.method}${back ? ' · not texted by itself' : ''}${p.atPickup && !mine.length ? ' · told in the rental started text' : ''}`,
      doc: r ? `Receipt ${r.receiptNo}` : undefined, row });
  });

  // cheques: "received — pending clearance", one text each
  const chequeRows = ofCat(rows, 'chequeReceived').sort((a, c) => a.created_at.localeCompare(c.created_at));
  const usedC = new Set<SmsRow>();
  (b.paymentReports ?? []).filter((r) => r.method === 'Cheque').forEach((c) => {
    const after = new Date(c.at).getTime() - 10 * 60_000;
    const mine = chequeRows.filter((x) => !usedC.has(x) && new Date(x.created_at).getTime() >= after && amountTexts(c.amount).some((t) => x.message.includes(t)));
    mine.forEach((x) => usedC.add(x));
    const state = c.status === 'reported' ? 'pending clearance' : c.status === 'recorded' ? 'cleared' : 'not cleared';
    steps.push({ id: `chq-${c.id}`, kind: 'cheque', entryId: c.id, label: `Cheque Rs ${c.amount.toLocaleString()} received`,
      when: `${new Date(c.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}${c.chequeNo ? ` · no. ${c.chequeNo}` : ''} · ${state}`, row: pick(mine) });
  });

  const pickedUp = !!b.checklists?.pickup || b.status === 'Ongoing' || b.status === 'Completed';
  steps.push({ id: 'started', kind: 'started', label: 'Rental started', when: 'When the pickup form starts the rental',
    later: !pickedUp, row: pick(ofCat(rows, 'vehicleHandedOver')), fromHistory: marked('started') });

  const ret = b.checklists?.return;
  if (ret?.billPending || ret?.billedAt) {
    steps.push({ id: 'received', kind: 'received', label: 'Vehicle received back', when: 'When the team records the return (the bill follows)',
      row: pick(ofCat(rows, 'returnReceived')), fromHistory: marked('received') });
  }
  const finalDue = b.status === 'Completed' && !isBillPending(b) && !ret?.recovery;
  if (!ret?.recovery) {
    steps.push({ id: 'final', kind: 'final', label: 'Final bill (rental completed)', when: 'When the bill is completed',
      doc: 'Invoice PDF', later: !finalDue, row: pick(ofCat(rows, 'rentalCompleted')), fromHistory: marked('final') });
  }
  return steps;
}

/** what a step's badge says */
export function stepState(s: MessageStep): 'delivered' | 'sent' | 'failed' | 'skipped' | 'missing' | 'later' {
  if (s.row?.status === 'delivered') return 'delivered';
  if (rowOk(s.row) || (!s.row && s.fromHistory)) return 'sent';
  if (s.row?.status === 'failed') return 'failed';
  if (s.row?.status === 'skipped') return 'skipped';
  return s.later ? 'later' : 'missing';
}
