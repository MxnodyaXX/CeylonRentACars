import { supabase, supabaseEnabled } from './supabase';
import { smsPaused } from './appSettings';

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
 *  any failure so callers can fire-and-forget without breaking the main flow. */
export async function sendSms(to: string, message: string, opts: SmsOptions = {}): Promise<boolean> {
  if (!supabaseEnabled) {
    console.warn('[sms] skipped — Supabase not configured');
    return false;
  }
  // Paused in Settings → SMS sending (the send-sms function enforces this too)
  if (await smsPaused()) {
    console.warn('[sms] skipped — SMS sending is paused in Settings:', opts.category ?? '');
    return false;
  }
  if (opts.optIn === false) {
    console.warn('[sms] skipped — recipient opted out:', to);
    return false;
  }
  if (opts.transactional === false && inQuietHours()) {
    console.warn('[sms] skipped — quiet hours (non-transactional):', to);
    return false;
  }
  const phone = normalizeLkPhone(to);
  if (!phone) {
    console.warn('[sms] skipped — invalid phone:', to);
    return false;
  }
  try {
    const { data, error } = await supabase.functions.invoke('send-sms', {
      body: { to: phone, message, category: opts.category, role: opts.role, relatedId: opts.relatedId },
    });
    if (error) { console.error('[sms] invoke error:', error); return false; }
    const ok = !!(data as { ok?: boolean })?.ok;
    if (!ok) console.error('[sms] gateway rejected:', data);
    return ok;
  } catch (e) {
    console.error('[sms] failed:', e);
    return false;
  }
}

/** The texts themselves — editable on Settings → SMS templates (lib/smsTemplates.ts) */
export { smsTemplates, BRAND } from './smsTemplates';
