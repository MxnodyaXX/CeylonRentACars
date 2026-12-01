import { supabase, supabaseEnabled } from './supabase';
import { smsPaused } from './appSettings';
import { toast } from '../store/useToast';

/** Phone that receives internal admin/staff alerts (set VITE_ADMIN_PHONE in .env). */
export const ADMIN_PHONE = (import.meta.env.VITE_ADMIN_PHONE as string | undefined) ?? '';

/** Normalize a Sri Lankan phone number to the 94XXXXXXXXX form the gateway expects.
 *  Returns null if it can't be made into a valid 11-digit 94 number. */
export function normalizeLkPhone(raw: string): string | null {
  const d = (raw ?? '').replace(/\D/g, '');
  if (!d) return null;
  if (d.startsWith('94') && d.length === 11) return d;          // 947XXXXXXXX
  if (d.startsWith('0') && d.length === 10) return '94' + d.slice(1); // 07XXXXXXXX
  if (d.length === 9 && d.startsWith('7')) return '94' + d;     // 7XXXXXXXX
  return null;
}

export type SmsRole = 'customer' | 'owner' | 'referrer' | 'driver' | 'admin';

export interface SmsOptions {
  category?: string;       // template key, for logging (e.g. 'bookingConfirmation')
  role?: SmsRole;          // recipient type, for logging
  relatedId?: string;      // booking/owner id, for logging
  optIn?: boolean;         // recipient's SMS consent — if explicitly false, skip
  transactional?: boolean; // true = always send (confirmations, OTP); false = respect quiet hours
}

// Quiet hours: don't send non-transactional (marketing/reminder) texts late night / early morning.
const QUIET_START = 21; // 9 PM
const QUIET_END   = 8;  // 8 AM
function inQuietHours(d = new Date()): boolean {
  const h = d.getHours();
  return h >= QUIET_START || h < QUIET_END;
}

/** Send one SMS via the `send-sms` Edge Function. Resolves false (never throws) on
 *  any failure so callers can fire-and-forget without breaking the main flow.
 *  A text that is NOT sent (paused, customer opted out, no valid number, quiet hours) is still written
 *  to the SMS log with the reason, and staff are told when a customer's text didn't go out. */
export async function sendSms(to: string, message: string, opts: SmsOptions = {}): Promise<boolean> {
  if (!supabaseEnabled) {
    console.warn('[sms] skipped — Supabase not configured');
    return false;
  }
  const phone = normalizeLkPhone(to);
  // why the app itself won't send it (the send-sms function also stops texts while paused, and logs that)
  const skip = opts.optIn === false ? 'customer chose not to get SMS (Customers → SMS off)'
    : !phone ? `no valid mobile number (${(to ?? '').trim() || 'empty'})`
    : opts.transactional === false && inQuietHours() ? 'quiet hours (9 PM – 8 AM) — not a time-critical text'
    : '';
  const paused = !skip && await smsPaused();
  const tell = (why: string) => {
    if (opts.role === 'customer') toast.warning('SMS not sent to the customer', `${why}${opts.category ? ` · ${opts.category}` : ''}`);
  };
  try {
    const { data, error } = await supabase.functions.invoke('send-sms', {
      body: { to: phone ?? ((to ?? '').replace(/[^\d+]/g, '').slice(0, 20) || '-'), message, category: opts.category, role: opts.role, relatedId: opts.relatedId, ...(skip ? { skip } : {}) },
    });
    if (error) { console.error('[sms] invoke error:', error); tell('the SMS service could not be reached'); return false; }
    const res = (data ?? {}) as { ok?: boolean; skipped?: boolean; reason?: string };
    if (skip) { tell(skip); return false; }
    if (res.skipped) { tell(res.reason === 'sms_paused' || paused ? 'SMS sending is paused in Settings' : res.reason === 'opted_out' ? 'the customer replied STOP' : String(res.reason ?? 'skipped')); return false; }
    if (!res.ok) { console.error('[sms] gateway rejected:', data); tell('the SMS gateway refused it — see the SMS log'); }
    return !!res.ok;
  } catch (e) {
    console.error('[sms] failed:', e);
    tell('the SMS service could not be reached');
    return false;
  }
}

/** The texts themselves — editable on Settings → SMS templates (lib/smsTemplates.ts) */
export { smsTemplates, BRAND } from './smsTemplates';
