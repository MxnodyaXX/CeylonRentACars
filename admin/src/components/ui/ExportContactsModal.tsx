import { useMemo, useState } from 'react';
import { Download, AlertTriangle } from 'lucide-react';
import Modal from './Modal';
import { useStore } from '../../store/useStore';
import { contactList, contactsCsv, type ContactOptions } from '../../lib/contactsExport';

/* Download every customer's phone number in the Text.lk contacts format (Phone, FirstName). */
export default function ExportContactsModal({ onClose }: { onClose: () => void }) {
  const { customers, bookings } = useStore();
  const [o, setO] = useState<ContactOptions>({ fromBookings: true, optedInOnly: true, skipDoNotRent: true });
  const list = useMemo(() => contactList(customers, bookings, o), [customers, bookings, o]);
  const [showBad, setShowBad] = useState(false);

  const download = () => {
    const url = URL.createObjectURL(new Blob([contactsCsv(list.rows)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = `Text.lk-Contacts-${new Date().toLocaleDateString('en-CA')}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onClose();
  };

  const Box = ({ k, label, hint }: { k: keyof ContactOptions; label: string; hint: string }) => (
    <label className="flex items-start gap-2.5 cursor-pointer">
      <input type="checkbox" className="mt-1" checked={o[k]} onChange={() => setO({ ...o, [k]: !o[k] })} />
      <span><span className="text-sm font-medium text-navy-800">{label}</span><span className="block text-xs text-navy-400">{hint}</span></span>
    </label>
  );

  return (
    <Modal open onClose={onClose} title="Export phone numbers" width="max-w-lg">
      <div className="space-y-4">
        <p className="text-sm text-navy-600">A CSV file with two columns, <b>Phone</b> (94XXXXXXXXX) and <b>FirstName</b>, ready for Text.lk → Contacts → Import. Each number is in it once.</p>
        <div className="space-y-3 rounded-xl border border-navy-100 p-3">
          <Box k="fromBookings" label="Also people who only booked" hint="Customers on bookings who were never saved on the Customers page" />
          <Box k="optedInOnly" label="Only customers who agreed to SMS" hint="Leaves out customers whose SMS is switched off on the Customers page" />
          <Box k="skipDoNotRent" label="Leave out “do not rent” customers" hint="Customers flagged on the Customers page" />
        </div>

        <div className="rounded-xl bg-navy-50/70 px-3 py-2.5 text-sm">
          <p><b className="text-navy-900">{list.rows.length.toLocaleString()}</b> phone numbers{list.leftOut ? <span className="text-navy-500"> · {list.leftOut} left out by the choices above</span> : null}</p>
          {list.rows.length > 0 && <p className="text-xs text-navy-500 mt-1">e.g. {list.rows.slice(0, 3).map((r) => `${r.phone} ${r.firstName}`).join(' · ')}</p>}
          {list.badNumbers.length > 0 && (
            <div className="mt-2 text-xs text-amber-800">
              <button type="button" onClick={() => setShowBad(!showBad)} className="inline-flex items-center gap-1 font-semibold hover:underline">
                <AlertTriangle size={12} /> {list.badNumbers.length} number{list.badNumbers.length === 1 ? '' : 's'} not a Sri Lankan mobile/landline — left out {showBad ? '▴' : '▾'}
              </button>
              {showBad && <ul className="mt-1 max-h-32 overflow-auto list-disc pl-5">{list.badNumbers.map((b, i) => <li key={i}>{b}</li>)}</ul>}
            </div>
          )}
        </div>

        <p className="text-xs text-navy-400">Customer phone numbers are private — keep the file only for sending our own SMS, and delete it from Downloads afterwards.</p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
          <button type="button" onClick={download} disabled={!list.rows.length} className="btn-primary inline-flex items-center gap-2 disabled:opacity-50"><Download size={15} /> Download CSV</button>
        </div>
      </div>
    </Modal>
  );
}
