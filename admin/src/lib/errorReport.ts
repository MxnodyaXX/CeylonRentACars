import { supabase, supabaseEnabled } from './supabase';

/*
 * The app reports its own problems to the database (security/37_app_errors.sql → app_errors), so the admin
 * sees them on Admin → App errors instead of hearing about them days later:
 *   crash     a page stopped working (the crash screen was shown)
 *   error     an uncaught error or a failed promise in the browser
 *   database  a change that was not saved to the database
 * Only signed-in users can report; the database stamps who it was. The same problem is sent once
 * a minute at most, and a session sends at most 30 reports — a loop can't flood the table.
 */

export type ErrorKind = 'crash' | 'error' | 'database';

/** the build's commit (set by Vercel) — tells which version of the app had the problem */
export const APP_VERSION: string = (import.meta.env.VITE_APP_VERSION as string | undefined) || 'dev';

const sent = new Map<string, number>();
let count = 0;
const MAX_PER_SESSION = 30;

// noise from browser extensions, lost connections and old tabs after a new version — not the app's own bugs
const IGNORE = [
  /ResizeObserver loop/i,
  /^Script error\.?$/i,
  /chrome-extension:|moz-extension:/i,
  /Failed to fetch dynamically imported module|Importing a module script failed/i,
  /Load failed$|NetworkError when attempting to fetch|Failed to fetch$/i,
];

export function shouldReport(message: string, now = Date.now()): boolean {
  if (!message.trim() || IGNORE.some((r) => r.test(message))) return false;
  if (count >= MAX_PER_SESSION) return false;
  const last = sent.get(message);
  if (last !== undefined && now - last < 60_000) return false;
  sent.set(message, now);
  count++;
  return true;
}
/** tests only */
export const resetReportLimits = () => { sent.clear(); count = 0; };

export function reportError(err: unknown, kind: ErrorKind = 'error', extra?: string): void {
  try {
    const e = err as { message?: string; stack?: string } | null;
    const message = (e?.message ?? String(err ?? 'Unknown error')).slice(0, 1000);
    if (!shouldReport(message)) return;
    if (!supabaseEnabled || import.meta.env.MODE === 'test') return;
    const row = {
      kind, message,
      stack: [e?.stack, extra].filter(Boolean).join('\n\n').slice(0, 6000) || null,
      page: `${location.pathname}${location.search}`.slice(0, 300),
      app_version: APP_VERSION,
      user_agent: navigator.userAgent.slice(0, 300),
    };
    // never let reporting itself cause another error
    void Promise.resolve(supabase.from('app_errors').insert(row)).catch(() => {});
  } catch { /* ignore */ }
}

/** catch what no screen caught: uncaught errors and failed promises */
export function installErrorHandlers(): void {
  window.addEventListener('error', (ev) => reportError(ev.error ?? ev.message, 'error'));
  window.addEventListener('unhandledrejection', (ev) => reportError(ev.reason, 'error'));
}
