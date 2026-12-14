import { create } from 'zustand';
import { supabase, supabaseEnabled } from './supabase';
import { askChoice } from './dialog';
import { useAuthStore } from '../store/useAuthStore';

/*
 * Signatures of the team, for the company's "Authorized by — Ceylon Rent A Cars" place on the documents
 * (receipts, booking confirmation, invoices, the agreement). Each person's signature is added on their profile
 * (Permissions → Team); an admin picks whose signature goes on documents made by themselves (texts with a receipt
 * link) — the default. When a document is printed, whoever prints it is asked who authorizes it.
 * security/40_staff_signatures.sql: the team can read them, each person changes their own, an admin any.
 */

export interface StaffSignature { userId: string; name: string; image: string; updatedAt?: string; updatedBy?: string }

const DEMO_KEY = 'crac-demo-signatures';
const DEMO_DEFAULT = 'crac-demo-signatory';
const demoRead = (): StaffSignature[] => { try { return JSON.parse(localStorage.getItem(DEMO_KEY) ?? '[]'); } catch { return []; } };
const demoWrite = (l: StaffSignature[]) => { try { localStorage.setItem(DEMO_KEY, JSON.stringify(l)); } catch { /* private mode */ } };
const check = (r: { error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); };

interface SigState {
  list: StaffSignature[];
  /** whose signature goes on documents nobody is asked about (sent automatically) */
  defaultId: string;
  loaded: boolean;
  refresh: () => Promise<void>;
  save: (userId: string, name: string, image: string) => Promise<void>;
  remove: (userId: string) => Promise<void>;
  setDefault: (userId: string) => Promise<void>;
}

export const useSignatures = create<SigState>()((set, get) => ({
  list: [], defaultId: '', loaded: false,

  refresh: async () => {
    if (!supabaseEnabled) { set({ list: demoRead(), defaultId: localStorage.getItem(DEMO_DEFAULT) ?? '', loaded: true }); return; }
    const [r, d] = await Promise.all([
      supabase.from('staff_signatures').select('*').order('name'),
      supabase.from('app_settings').select('value').eq('key', 'document_signatory').maybeSingle(),
    ]);
    // before 40_staff_signatures.sql is run the table doesn't exist — none
    set({
      list: r.error ? [] : (r.data ?? []).map((x: Record<string, unknown>) => ({ userId: x.user_id as string, name: x.name as string, image: x.image as string,
        updatedAt: (x.updated_at as string) ?? undefined, updatedBy: (x.updated_by as string) ?? undefined })),
      defaultId: ((d.data?.value ?? {}) as { userId?: string }).userId ?? '', loaded: true,
    });
  },

  save: async (userId, name, image) => {
    if (!/^data:image\/(png|jpeg|webp);base64,/.test(image)) throw new Error('That is not a picture.');
    if (image.length > 400_000) throw new Error('The picture is too big — use a smaller one (a photo of the signature cropped close is enough).');
    const by = useAuthStore.getState().currentUser?.name ?? '';
    if (!supabaseEnabled) {
      demoWrite([{ userId, name, image, updatedAt: new Date().toISOString(), updatedBy: by }, ...demoRead().filter((x) => x.userId !== userId)]);
      return get().refresh();
    }
    check(await supabase.from('staff_signatures').upsert({ user_id: userId, name, image }, { onConflict: 'user_id' }));
    return get().refresh();
  },

  remove: async (userId) => {
    if (!supabaseEnabled) { demoWrite(demoRead().filter((x) => x.userId !== userId)); return get().refresh(); }
    check(await supabase.from('staff_signatures').delete().eq('user_id', userId));
    return get().refresh();
  },

  setDefault: async (userId) => {
    if (!supabaseEnabled) { localStorage.setItem(DEMO_DEFAULT, userId); return get().refresh(); }
    check(await supabase.from('app_settings').upsert({ key: 'document_signatory', value: { userId }, updated_at: new Date().toISOString() }, { onConflict: 'key' }));
    return get().refresh();
  },
}));

const ready = async () => { if (!useSignatures.getState().loaded) await useSignatures.getState().refresh().catch(() => undefined); return useSignatures.getState(); };

/** the signature for documents made without asking (sent automatically): the default, else none */
export async function defaultSignature(): Promise<StaffSignature | null> {
  const s = await ready();
  return s.list.find((x) => x.userId === s.defaultId) ?? null;
}

/**
 * Who authorizes this document? Asked when it's printed. undefined = cancelled (don't print);
 * null = print without a signature. No signatures added yet: nothing is asked (null).
 */
export async function askSignatory(what = 'this document'): Promise<StaffSignature | null | undefined> {
  const s = await ready();
  if (!s.list.length) return null;
  const me = useAuthStore.getState().currentUser?.id;
  // the default first, then whoever is printing, then the rest
  const order = [...s.list].sort((a, b) => Number(b.userId === s.defaultId) - Number(a.userId === s.defaultId) || Number(b.userId === me) - Number(a.userId === me) || a.name.localeCompare(b.name));
  const v = await askChoice(`Whose signature goes on ${what} for Ceylon Rent A Cars?`, {
    title: 'Authorized by',
    preferred: (s.list.find((x) => x.userId === s.defaultId) ?? order[0]).userId,
    options: [
      ...order.map((x) => ({ value: x.userId, label: x.name, sub: x.userId === s.defaultId ? 'Usual signature for documents' : x.userId === me ? 'You' : undefined, image: x.image })),
      { value: '-', label: 'No signature', sub: 'Leave the place blank, to sign by hand', image: '' },
    ],
  });
  if (v === null) return undefined;
  return v === '-' ? null : s.list.find((x) => x.userId === v) ?? null;
}

/** the document fields for the company's signature: the picture and the name */
export const signatureValues = (sig: StaffSignature | null | undefined): Record<string, string> =>
  ({ 'sig:company': sig?.image ?? '', signedBy: sig?.name ?? '' });

/**
 * A photo or scan of a signature, made ready for documents: the paper's white made see-through, cropped close
 * around the ink, at most 600 px wide — a small PNG.
 */
export async function cleanSignature(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, 1200 / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * scale)), h = Math.max(1, Math.round(img.height * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h), px = d.data;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const light = (px[i] + px[i + 1] + px[i + 2]) / 3;
      if (px[i + 3] < 20 || light > 200) { px[i + 3] = 0; continue; }       // paper → see-through
      if (light > 150) px[i + 3] = Math.round(px[i + 3] * (200 - light) / 50);  // soft edges
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (x1 < 0) throw new Error('No signature found in the picture — use a clear photo of dark ink on white paper.');
    g.putImageData(d, 0, 0);
    const pad = 6, cw = x1 - x0 + 1 + pad * 2, ch = y1 - y0 + 1 + pad * 2;
    const out = document.createElement('canvas');
    const k = Math.min(1, 600 / cw);
    out.width = Math.round(cw * k); out.height = Math.round(ch * k);
    out.getContext('2d')!.drawImage(c, x0 - pad, y0 - pad, cw, ch, 0, 0, out.width, out.height);
    return out.toDataURL('image/png');
  } finally { URL.revokeObjectURL(url); }
}
