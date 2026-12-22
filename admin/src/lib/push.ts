/*
 * Employee notifications on this device (security/45_staff_alerts.sql, Edge Function staff-alerts).
 *
 *  - "Allow notifications": the browser gives a private address for this device (Web Push); it is saved for the
 *    person signed in. Chrome / Edge / Firefox on computers and Android; on an iPhone only once the admin is
 *    added to the Home Screen (Share → Add to Home Screen) and opened from there.
 *  - The messages themselves are worded and sent by the server — the browser shows them even when the admin is
 *    closed (public/sw.js).
 *  - The bell: this person's own alerts (staff_alerts addressed to them).
 */
import { create } from 'zustand';
import { supabase, supabaseEnabled } from './supabase';
import type { AlertPrefs } from '../../supabase/functions/_shared/staffAlerts';

export interface StaffAlert {
  id: number; at: string; kind: string; title: string; body: string; url?: string; bookingId?: string; read: boolean;
}

const callAlerts = async (body: Record<string, unknown>) => {
  const { data, error } = await supabase.functions.invoke('staff-alerts', { body });
  if (error) {
    // the function's own message, when it sent one
    const msg = await (error as { context?: Response }).context?.json?.().then((j: { error?: string }) => j?.error).catch(() => undefined);
    throw new Error(msg || error.message);
  }
  return data as Record<string, unknown>;
};

/* ---------- this device ---------- */

export type PushState = 'unsupported' | 'needs-home-screen' | 'blocked' | 'off' | 'on';

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
export const pushSupported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** the worker that shows the messages (also needed for a click to open the right page) */
export async function registerWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  try { return await navigator.serviceWorker.register('/sw.js'); } catch { return null; }
}

export async function pushState(): Promise<PushState> {
  if (!pushSupported()) return isIos() && !standalone() ? 'needs-home-screen' : 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

const keyBytes = (b64: string) => {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};
const deviceName = () => {
  const ua = navigator.userAgent;
  const os = /android/i.test(ua) ? 'Android' : isIos() ? 'iPhone / iPad' : /windows/i.test(ua) ? 'Windows' : /mac/i.test(ua) ? 'Mac' : /linux/i.test(ua) ? 'Linux' : 'Device';
  const br = /edg\//i.test(ua) ? 'Edge' : /chrome|crios/i.test(ua) ? 'Chrome' : /firefox|fxios/i.test(ua) ? 'Firefox' : /safari/i.test(ua) ? 'Safari' : 'Browser';
  return `${br} on ${os}`;
};

/** Ask the browser, and save this device for the person signed in. Returns an error message, or null. */
export async function turnOn(): Promise<string | null> {
  if (!supabaseEnabled) return 'Notifications work only with the live system (not the offline demo).';
  if (!pushSupported()) return isIos() ? 'On an iPhone: tap Share → "Add to Home Screen", open the admin from that icon, then turn this on.' : 'This browser cannot show notifications. Use Chrome, Edge or Firefox.';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return 'Notifications are blocked for this site. Allow them in the browser (the lock icon beside the address), then try again.';
  const reg = await registerWorker();
  if (!reg) return 'Could not start the notification service in this browser.';
  await navigator.serviceWorker.ready;
  let key: string;
  try { key = String((await callAlerts({ action: 'key' })).publicKey ?? ''); } catch (e) { return (e as Error).message; }
  if (!key) return 'Notifications are not set up on the server yet (VAPID keys) — ask the IT admin.';
  let sub = await reg.pushManager.getSubscription();
  // made with another key (the keys were changed): start again
  const old = sub?.options?.applicationServerKey;
  if (sub && old && btoa(String.fromCharCode(...new Uint8Array(old))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') !== key) { await sub.unsubscribe(); sub = null; }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
  const j = sub.toJSON();
  const { error } = await supabase.rpc('save_push_subscription', { p_endpoint: j.endpoint, p_p256dh: j.keys?.p256dh, p_auth: j.keys?.auth, p_device: deviceName() });
  return error ? `Not saved: ${error.message}` : null;
}

export async function turnOff(): Promise<void> {
  const reg = await navigator.serviceWorker?.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  if (supabaseEnabled) await supabase.rpc('remove_push_subscription', { p_endpoint: sub.endpoint });
  await sub.unsubscribe();
}

/** a test message to all my devices */
export async function sendTest(): Promise<string | null> {
  try {
    const r = await callAlerts({ action: 'test' });
    return r.ok ? null : String(r.error ?? 'Nothing was sent.');
  } catch (e) { return (e as Error).message; }
}

/** my devices, for the settings list */
export async function myDevices(): Promise<{ id: string; device: string; created_at: string; last_ok_at?: string }[]> {
  if (!supabaseEnabled) return [];
  const { data } = await supabase.from('push_subscriptions').select('id,device,created_at,last_ok_at').order('created_at', { ascending: false });
  return data ?? [];
}

/* ---------- my switches ---------- */

export async function loadPrefs(): Promise<AlertPrefs> {
  if (!supabaseEnabled) return {};
  const { data } = await supabase.from('staff_alert_prefs').select('on_kinds,off_kinds').maybeSingle();
  return { on: data?.on_kinds ?? [], off: data?.off_kinds ?? [] };
}
export async function savePrefs(p: AlertPrefs): Promise<string | null> {
  if (!supabaseEnabled) return 'Only with the live system.';
  const uid = (await supabase.auth.getUser()).data.user?.id;
  const { error } = await supabase.from('staff_alert_prefs').upsert({ user_id: uid, on_kinds: p.on ?? [], off_kinds: p.off ?? [], updated_at: new Date().toISOString() });
  return error ? error.message : null;
}

/* ---------- sending straight away after a save ---------- */

let kickTimer: ReturnType<typeof setTimeout> | undefined;
/** a change was saved: ask the server to send what it noted now (the every-minute run would send it anyway) */
export function kickAlerts() {
  if (!supabaseEnabled) return;
  clearTimeout(kickTimer);
  kickTimer = setTimeout(async () => {
    const role = (await supabase.auth.getSession()).data.session?.user.app_metadata?.role;
    if (role === 'admin' || role === 'staff') void callAlerts({ action: 'flush' }).catch(() => undefined);   // owners' saves are sent by the every-minute run
  }, 1500);
}

/* ---------- the bell ---------- */

interface AlertsStore {
  list: StaffAlert[]; loaded: boolean;
  refresh: () => Promise<void>;
  markRead: (ids?: number[]) => Promise<void>;
}
export const useStaffAlerts = create<AlertsStore>()((set, get) => ({
  list: [], loaded: false,
  refresh: async () => {
    if (!supabaseEnabled) return;
    const uid = (await supabase.auth.getUser()).data.user?.id;
    if (!uid) return;
    const { data, error } = await supabase.from('staff_alerts').select('id,at,kind,title,body,url,booking_id,read_by')
      .contains('recipients', [uid]).order('at', { ascending: false }).limit(100);
    if (error) { set({ loaded: true }); return; }   // 45 not run yet
    set({ loaded: true, list: (data ?? []).map((r) => ({ id: r.id, at: r.at, kind: r.kind, title: r.title, body: r.body ?? '', url: r.url ?? undefined, bookingId: r.booking_id ?? undefined, read: (r.read_by ?? []).includes(uid) })) });
  },
  markRead: async (ids) => {
    set({ list: get().list.map((a) => (!ids || ids.includes(a.id) ? { ...a, read: true } : a)) });
    if (supabaseEnabled) await supabase.rpc('read_staff_alerts', { p_ids: ids ?? null });
  },
}));

let polling = false;
/** keep the bell up to date: now, every minute, when the window comes back, and when a notification arrives */
export function startAlertPolling() {
  if (polling || !supabaseEnabled) return;
  polling = true;
  const r = () => { void useStaffAlerts.getState().refresh(); };
  r();
  setInterval(() => { if (document.visibilityState === 'visible') r(); }, 60_000);
  window.addEventListener('focus', r);
  navigator.serviceWorker?.addEventListener('message', (e) => { if ((e.data as { type?: string })?.type === 'staff-alert') r(); });
}
