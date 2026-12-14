import { useEffect, useRef, useState } from 'react';
import { Loader2, PenLine, Star, Trash2, Upload } from 'lucide-react';
import { toast } from '../../store/useToast';
import { askConfirm } from '../../lib/dialog';
import { cleanSignature, useSignatures } from '../../lib/signatures';
import type { AppUser } from '../../types/auth';

/*
 * A team member's signature on their profile (Permissions → Team): a photo of it is uploaded, cleaned (white paper
 * made see-through, cropped close) and kept for the "Authorized by" place on receipts, invoices and the agreement.
 */
export default function SignatureField({ u, canDefault }: { u: Pick<AppUser, 'id' | 'name'>; canDefault?: boolean }) {
  const { list, defaultId, loaded, refresh, save, remove, setDefault } = useSignatures();
  useEffect(() => { if (!loaded) void refresh(); }, [loaded, refresh]);
  const sig = list.find((x) => x.userId === u.id);
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const isDefault = !!sig && defaultId === u.id;

  const upload = async (f?: File) => {
    if (!f) return;
    setBusy(true);
    try {
      const image = await cleanSignature(f);
      await save(u.id, u.name, image);
      toast.success('Signature saved', `${u.name}'s signature can now go on documents.`);
    } catch (e) { toast.error('Not saved', (e as Error).message); }
    setBusy(false);
    if (file.current) file.current.value = '';
  };

  return (
    <div className="rounded-xl border border-navy-100 p-3">
      <p className="flex items-center gap-1.5 text-xs font-semibold text-navy-700"><PenLine size={13} /> Signature
        <span className="font-normal text-navy-400">— for "Authorized by Ceylon Rent A Cars" on receipts, invoices and the agreement</span></p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <div className="w-48 h-16 rounded-lg border border-dashed border-navy-200 bg-[repeating-conic-gradient(#f4f5f8_0%_25%,#fff_0%_50%)] bg-[length:12px_12px] grid place-items-center overflow-hidden">
          {sig ? <img src={sig.image} alt={`${u.name}'s signature`} className="max-w-full max-h-full object-contain" /> : <span className="text-[11px] text-navy-400">No signature yet</span>}
        </div>
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => void upload(e.target.files?.[0])} />
        <div className="flex flex-wrap gap-1.5">
          <button type="button" disabled={busy} onClick={() => file.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg bg-navy-50 px-2.5 py-1.5 text-xs font-semibold text-navy-700 hover:bg-navy-100 disabled:opacity-50">
            {busy ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />} {sig ? 'Change' : 'Upload a photo of the signature'}
          </button>
          {sig && canDefault && (
            <button type="button" disabled={busy || isDefault} onClick={async () => { try { await setDefault(u.id); toast.success('Usual signature set', `${u.name}'s signature is suggested first, and goes on documents sent automatically.`); } catch (e) { toast.error('Not saved', (e as Error).message); } }}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${isDefault ? 'bg-amber-50 text-amber-800' : 'bg-navy-50 text-navy-700 hover:bg-navy-100'}`}>
              <Star size={12} className={isDefault ? 'fill-amber-400 text-amber-500' : ''} /> {isDefault ? 'Usual signature for documents' : 'Make it the usual signature'}
            </button>
          )}
          {sig && (
            <button type="button" disabled={busy} title="Remove the signature"
                    onClick={async () => { if (await askConfirm(`Remove ${u.name}'s signature? Documents printed from now on can't use it.`)) { try { await remove(u.id); } catch (e) { toast.error('Not removed', (e as Error).message); } } }}
                    className="p-1.5 rounded-lg text-navy-400 hover:text-red-600 hover:bg-red-50"><Trash2 size={14} /></button>
          )}
        </div>
      </div>
      <p className="mt-1.5 text-[11px] text-navy-400">Sign on white paper in dark ink and take a clear photo — the paper is removed and it's cropped by itself.
        {sig?.updatedAt ? ` Saved ${new Date(sig.updatedAt).toLocaleDateString('en-GB')}${sig.updatedBy ? ` by ${sig.updatedBy}` : ''}.` : ''}</p>
    </div>
  );
}
