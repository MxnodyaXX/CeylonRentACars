import { useEffect, useRef, useState } from 'react';
import { isChristmas } from '../lib/season';

/*
 * The Christmas look (lib/season.js decides when): falling snow with an on/off switch,
 * fairy lights under the header, a Santa hat on the logo and a greeting bar.
 */

const SNOW_KEY = 'crc-snow';
const BAR_KEY = 'crc-xmas-bar';
const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const read = (k, fallback) => { try { return localStorage.getItem(k) ?? fallback; } catch { return fallback; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

/** Snow on a canvas over the page — clicks go straight through; paused while the tab is hidden */
function SnowCanvas() {
  const ref = useRef(null);
  useEffect(() => {
    const c = ref.current;
    const g = c.getContext('2d');
    let w = 0, h = 0, raf = 0, flakes = [], last = performance.now();
    const make = (top) => {
      const r = Math.random() ** 2 * 2.6 + 0.8;                    // mostly small, a few big ones
      return { x: Math.random() * w, y: top ? -10 : Math.random() * h, r, vy: 18 + r * 14 + Math.random() * 10,
        sway: Math.random() * Math.PI * 2, swaySpeed: 0.4 + Math.random() * 0.8, drift: 10 + Math.random() * 18, o: 0.35 + Math.random() * 0.55 };
    };
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth; h = window.innerHeight;
      c.width = w * dpr; c.height = h * dpr; c.style.width = `${w}px`; c.style.height = `${h}px`;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const want = Math.round(Math.min(110, Math.max(35, w / 16)));   // fewer on phones
      while (flakes.length < want) flakes.push(make(false));
      flakes.length = want;
    };
    const frame = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      g.clearRect(0, 0, w, h);
      g.fillStyle = '#fff';
      for (const f of flakes) {
        f.sway += f.swaySpeed * dt;
        f.y += f.vy * dt;
        f.x += Math.sin(f.sway) * f.drift * dt;
        if (f.y > h + 10) Object.assign(f, make(true));
        if (f.x < -10) f.x = w + 10; else if (f.x > w + 10) f.x = -10;
        g.globalAlpha = f.o;
        g.beginPath(); g.arc(f.x, f.y, f.r, 0, Math.PI * 2); g.fill();
      }
      raf = requestAnimationFrame(frame);
    };
    const onVis = () => { cancelAnimationFrame(raf); if (!document.hidden) { last = performance.now(); raf = requestAnimationFrame(frame); } };
    resize();
    raf = requestAnimationFrame(frame);
    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', onVis);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', resize); document.removeEventListener('visibilitychange', onVis); };
  }, []);
  return <canvas ref={ref} className="xmas-snow" aria-hidden="true" />;
}

/** The snow and its switch (bottom-left). Off by default for people who asked their device for less motion. */
export function ChristmasSnow() {
  const [on, setOn] = useState(() => read(SNOW_KEY, reducedMotion() ? 'off' : 'on') === 'on');
  if (!isChristmas) return null;
  const flip = () => { const next = !on; setOn(next); write(SNOW_KEY, next ? 'on' : 'off'); };
  return (
    <>
      {on && <SnowCanvas />}
      <button type="button" className={`xmas-toggle${on ? ' is-on' : ''}`} onClick={flip} aria-pressed={on} title={on ? 'Stop the snow' : 'Let it snow'}>
        <span aria-hidden="true">❄</span>{on ? 'Snow on' : 'Snow off'}
      </button>
    </>
  );
}

/** A string of twinkling lights hanging along the bottom of the header */
export function FairyLights() {
  if (!isChristmas) return null;
  return (
    <div className="xmas-lights" aria-hidden="true">
      {Array.from({ length: 40 }, (_, i) => <i key={i} style={{ '--i': i }} />)}
    </div>
  );
}

/** A small Santa hat, perched on the logo emblem */
export function SantaHat() {
  if (!isChristmas) return null;
  return (
    <svg className="xmas-hat" viewBox="0 0 64 52" aria-hidden="true">
      <path d="M8 40 C14 18 28 6 44 8 C52 9 58 16 60 26 C55 22 50 21 46 24 C42 28 40 34 40 40 Z" fill="#e11d2a" />
      <path d="M44 8 C52 9 58 16 60 26 C56 23 52 22 48 23 Z" fill="#b3121d" opacity=".7" />
      <rect x="4" y="38" width="42" height="11" rx="5.5" fill="#fff" />
      <circle cx="59" cy="29" r="5.5" fill="#fff" />
    </svg>
  );
}

/** "Season's greetings" bar at the very top — closed for good once dismissed (per season) */
export function ChristmasBar() {
  const season = `xmas-${new Date().getMonth() === 0 ? new Date().getFullYear() - 1 : new Date().getFullYear()}`;
  const [shown, setShown] = useState(() => read(BAR_KEY, '') !== season);
  if (!isChristmas || !shown) return null;
  return (
    <div className="xmas-bar" role="region" aria-label="Season's greetings">
      <p>
        <span aria-hidden="true">🎄</span>
        <b>Season’s greetings<span className="xmas-bar__more"> from Ceylon Rent A Cars</span>!</b>
        <span className="xmas-bar__more"> Holiday dates fill up fast — <a href="/vehicles">book your ride early</a>.</span>
      </p>
      <button type="button" aria-label="Close" onClick={() => { setShown(false); write(BAR_KEY, season); }}>×</button>
    </div>
  );
}
