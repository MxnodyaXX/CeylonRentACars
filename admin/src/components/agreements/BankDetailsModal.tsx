import { useEffect, useState } from 'react';
import Modal from '../ui/Modal';
import { BANK_FIELDS } from '../../lib/agreementTemplate';
import { useCompanyFinance } from '../../lib/companyFinance';

/** The account customers pay into: typed once, printed on every document that has the bank fields */
export default function BankDetailsModal({ open, onClose, bank, error, onSave }: {
  open: boolean; onClose: () => void; bank: Record<string, string> | null; error: string;
  /** place = also put the fields on the design on screen */
  onSave: (v: Record<string, string>, place: boolean) => Promise<boolean>;
}) {
  const { accounts, loaded, refresh } = useCompanyFinance();
  const [v, setV] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setV(bank ?? {}); if (!loaded) void refresh().catch(() => undefined); } }, [open, bank]); // eslint-disable-line react-hooks/exhaustive-deps
  const ours = accounts.filter((a) => a.active && a.kind === 'bank' && a.accountNo);
  const ready = !!(v.companyBankName ?? '').trim() && !!(v.companyAccountNo ?? '').trim();
  const go = async (place: boolean) => { setBusy(true); try { if (await onSave(v, place)) onClose(); } finally { setBusy(false); } };
  return (
    <Modal open={open} onClose={onClose} title="Company bank details" width="max-w-md">
      {error ? <p className="text-sm text-red-600">Couldn't load the bank details ({error}). Reload the page and try again.</p> : (
        <div className="space-y-3">
          <p className="text-sm text-navy-500">The account customers pay into. Type it once — every document with the bank fields prints it.</p>
          {ours.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-navy-500">From Company accounts:
              {ours.map((a) => (
                <button key={a.id} type="button" className="rounded-lg border border-navy-200 bg-white px-2 py-1 font-semibold text-navy-800 hover:border-navy-400"
                  onClick={() => setV((x) => ({ ...x, companyBankName: a.bankName || a.name, companyAccountNo: a.accountNo ?? '' }))}>{a.name}</button>
              ))}
            </div>
          )}
          {BANK_FIELDS.map((f) => (
            <label key={f.key} className="block text-xs text-navy-500">{f.label}{f.key === 'companyBankBranch' ? ' (optional)' : ''}
              <input className="input mt-0.5" disabled={!bank} value={v[f.key] ?? ''} onChange={(e) => setV((x) => ({ ...x, [f.key]: e.target.value }))} />
            </label>
          ))}
          {!ready && <p className="text-xs text-amber-700">Enter the bank name and the account number.</p>}
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button type="button" className="btn-secondary" disabled={!ready || busy || !bank} onClick={() => void go(false)}>Save only</button>
            <button type="button" className="btn-primary" disabled={!ready || busy || !bank} onClick={() => void go(true)}>{busy ? 'Saving…' : 'Save and put on this design'}</button>
          </div>
        </div>
      )}
    </Modal>
  );
}
