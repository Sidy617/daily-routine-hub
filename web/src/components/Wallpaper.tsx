import { useLayoutEffect } from 'react';
import { useOnReturn } from '@/lib/hooks';
import { minutesNow, skyAt } from '@/lib/sky';

const COLOURS = ['top', 'horizon', 'sun', 'glow'] as const;

function sceneFor(phase: ReturnType<typeof skyAt>['from']) {
  if (phase === 'night') return 'night';
  if (phase === 'dawn') return 'dawn';
  if (phase === 'sunset' || phase === 'dusk') return 'sunset';
  return 'day';
}

/** Puts this minute's sky on <html>: the two phases of the day it is between and how far, and where the
 *  sun or moon is. Each theme gives the phases their colours (--phase-<phase>-top and so on). */
export function paintSky(date = new Date()) {
  const s = skyAt(minutesNow(date));
  const root = document.documentElement;
  for (const c of COLOURS) {
    root.style.setProperty(`--sky-a-${c}`, `var(--phase-${s.from}-${c})`);
    root.style.setProperty(`--sky-b-${c}`, `var(--phase-${s.to}-${c})`);
  }
  root.style.setProperty('--sky-t', `${Math.round(s.t * 1000) / 10}%`);
  root.style.setProperty('--season-scene-a', `url('/scenes/${sceneFor(s.from)}.webp')`);
  root.style.setProperty('--season-scene-b', `url('/scenes/${sceneFor(s.to)}.webp')`);
  root.style.setProperty('--season-scene-a-opacity', String(1 - s.t));
  root.style.setProperty('--season-scene-b-opacity', String(s.t));
  root.style.setProperty('--sun-x', `${s.body.x}%`);
  root.style.setProperty('--sun-y', `${s.body.y}%`);
  root.dataset.sun = s.body.sun ? 'up' : 'down';
  root.dataset.daypart = s.part;
}

/** The sky behind the app. It follows the sun, a minute at a time, about as fast as the real one. */
export function Wallpaper() {
  useLayoutEffect(() => {
    paintSky();
    let timer = 0;
    const next = () => {
      timer = window.setTimeout(() => {
        paintSky();
        next();
      }, 60_000 - (Date.now() % 60_000) + 50);
    };
    next();
    return () => window.clearTimeout(timer);
  }, []);
  // A phone that slept for hours shows this hour's sky at once, not the one it fell asleep under.
  useOnReturn(() => paintSky());
  return (
    <div className="wallpaper" aria-hidden="true">
      <div className="season-scene season-scene-a" />
      <div className="season-scene season-scene-b" />
      <div className="season-scene-veil" />
      <div className="sky-sun" />
      <div className="sky-stars" />
    </div>
  );
}
