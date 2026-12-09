/*
 * Seasonal look. Christmas runs 1 December – 6 January by itself.
 *   VITE_SEASON=christmas  always on (e.g. to preview it)      VITE_SEASON=off  never
 *   ?season=christmas in the address bar previews it on any day; ?season=off turns it off for that visit
 */
const KEY = 'crc-season-preview';

function preview() {
  try {
    const q = new URLSearchParams(window.location.search).get('season');
    if (q) sessionStorage.setItem(KEY, q);
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function isChristmasSeason(d = new Date()) {
  const m = d.getMonth(), day = d.getDate();
  return m === 11 || (m === 0 && day <= 6);
}

export const SEASON = (() => {
  if (typeof window === 'undefined') return null;
  const forced = import.meta.env.VITE_SEASON || preview();
  if (forced === 'off') return null;
  if (forced === 'christmas') return 'christmas';
  return isChristmasSeason() ? 'christmas' : null;
})();

export const isChristmas = SEASON === 'christmas';
