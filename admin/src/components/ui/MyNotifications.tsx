import { useEffect, useState } from 'react';
import { BellRing, ChevronDown, Smartphone } from 'lucide-react';
import { ALERT_KINDS, byDefault, wants, type AlertGroup, type AlertPrefs } from '../../../supabase/functions/_shared/staffAlerts';
import { loadPrefs, myDevices, pushState, savePrefs, sendTest, turnOff, turnOn, type PushState } from '../../lib/push';
import { useAuthStore } from '../../store/useAuthStore';
import { supabaseEnabled } from '../../lib/supabase';
import { toast } from '../../store/useToast';

const GROUPS: AlertGroup[] = ['Booking changes', 'Every day', 'Pickups & returns', 'Money', 'Cars', 'Admin'];

const STATE_TEXT: Record<PushState, string> = {
  on: 'On for this device — you get your notifications here even when the admin is closed.',
  off: 'Off on this device.',
  blocked: 'Blocked by the browser. Click the lock icon beside the address → Notifications → Allow, then turn it on here.',
  unsupported: 'This browser cannot show notifications. Use Chrome, Edge or Firefox (on Android: Chrome).',
  'needs-home-screen': 'On an iPhone: tap Share → "Add to Home Screen", open the admin from that new icon, then turn notifications on there.',
};

/** Phone / browser notifications: this device on or off, a test, and which kinds I get */
export default function MyNotifications() {
  const me = useAuthStore((s) => s.currentUser);
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [prefs, setPrefs] = useState<AlertPrefs>({});
  const [devices, setDevices] = useState<{ id: string; device: string; created_at: string; last_ok_at?: string }[]>([]);
  const [open, setOpen] = useState(false);
  const member = { id: me?.id ?? '', role: me?.role ?? 'staff', job: me?.job, prefs };

  useEffect(() => {
    void pushState().then(setState);
    void loadPrefs().then(setPrefs);
    void myDevices().then(setDevices);
  }, []);

  if (!me || (me.role !== 'admin' && me.role !== 'staff')) return null;

  const on = async () => {
    setBusy(true);
    const err = await turnOn().finally(() => setBusy(false));
    setState(await pushState());
    void myDevices().then(setDevices);
    if (err) toast.error('Notifications not turned on', err);
    else toast.success('Notifications on', 'Press "Send a test" to check.');
  };
  const off = async () => {
    setBusy(true);
    await turnOff().finally(() => setBusy(false));
    setState(await pushState());
    void myDevices().then(setDevices);
  };
  const test = async () => {
    setBusy(true);
    const err = await sendTest().finally(() => setBusy(false));
    if (err) toast.error('Test not sent', err);
    else toast.success('Test sent', 'It should appear on your devices in a few seconds.');
  };
  const flip = async (key: string) => {
    const now = wants(member, key);
    const def = byDefault(member, key);
    const next: AlertPrefs = {
      on: (prefs.on ?? []).filter((k) => k !== key).concat(!now && !def ? [key] : []),
      off: (prefs.off ?? []).filter((k) => k !== key).concat(now && def ? [key] : []),
    };
    setPrefs(next);
    const err = await savePrefs(next);
    if (err) { toast.error('Not saved', err); setPrefs(prefs); }
  };

  const kinds = ALERT_KINDS.filter((k) => k.group !== 'Admin' || me.role === 'admin');
  const count = kinds.filter((k) => wants(member, k.key)).length;

  return (
    <div className="card mb-5 space-y-3">
      <div className="flex flex-wrap items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-brand-50 text-brand-600 flex items-center justify-center flex-shrink-0"><BellRing size={18} /></div>
        <div className="flex-1 min-w-[14rem]">
          <p className="font-semibold text-navy-800">Notifications on my phone and computer</p>
          <p className="text-sm text-navy-500">{!supabaseEnabled ? 'Only with the live system (not the offline demo).' : state ? STATE_TEXT[state] : 'Checking…'}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {state === 'on' ? <>
            <button type="button" disabled={busy} onClick={test} className="btn-secondary !py-1.5 text-sm disabled:opacity-50">Send a test</button>
            <button type="button" disabled={busy} onClick={off} className="btn-secondary !py-1.5 text-sm disabled:opacity-50">Turn off here</button>
          </> : (state === 'off' || state === 'blocked') && supabaseEnabled && (
            <button type="button" disabled={busy} onClick={on} className="btn-primary !py-1.5 text-sm disabled:opacity-50">{busy ? 'Turning on…' : 'Turn on for this device'}</button>
          )}
        </div>
      </div>

      {devices.length > 0 && (
        <div className="text-xs text-navy-500 flex flex-wrap gap-x-4 gap-y-1">
          <Smartphone size={13} className="mt-px" />
          {devices.map((d) => <span key={d.id}>{d.device || 'Device'}{d.last_ok_at ? ` · last sent ${new Date(d.last_ok_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : ''}</span>)}
        </div>
      )}

      <button type="button" onClick={() => setOpen(!open)} className="flex items-center gap-1 text-sm font-semibold text-navy-700">
        <ChevronDown size={15} className={open ? 'rotate-180 transition' : 'transition'} /> What I get ({count} of {kinds.length})
      </button>
      {open && (
        <div className="space-y-4">
          <p className="text-xs text-navy-500">Ticked ones come to your devices and to this bell. You never get a notification for something you did yourself.</p>
          {GROUPS.map((g) => {
            const list = kinds.filter((k) => k.group === g);
            if (!list.length) return null;
            return (
              <div key={g}>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-navy-400 mb-1.5">{g}</p>
                <div className="grid sm:grid-cols-2 gap-x-4 gap-y-1.5">
                  {list.map((k) => (
                    <label key={k.key} className="flex items-start gap-2 text-sm cursor-pointer">
                      <input type="checkbox" className="mt-0.5" checked={wants(member, k.key)} onChange={() => void flip(k.key)} disabled={!supabaseEnabled} />
                      <span><span className="text-navy-800">{k.label}</span><span className="block text-[11px] text-navy-400 leading-tight">{k.hint}</span></span>
                    </label>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
