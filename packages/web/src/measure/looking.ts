// Tells the hub how long this page is looked at (docs/spec.md «The measure»): while it is visible and the owner gave a
// sign of being there, a report every BEAT_MS and one more as it is hidden or closed. It says seconds, never which page.
import { sendLooked } from '../data/index.ts';
import { Looked } from './looked.ts';

const BEAT_MS = 30_000;
const SIGNS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchmove'] as const;

/** Starts counting; the returned function stops it, reporting what is left. */
export function startLooking(): () => void {
  const looked = new Looked();
  const report = () => {
    const due = looked.due(Date.now());
    if (due) void sendLooked(due.seconds).then((ok) => { if (ok) looked.sent(due.upTo); });
  };
  const onView = () => {
    if (document.visibilityState === 'visible') looked.show(Date.now());
    else { report(); looked.hide(Date.now()); }
  };
  // A browser also moves the pointer when the page shifts under a still hand: that is no sign of anyone.
  const onSign = (e: Event) => { if (!(e instanceof PointerEvent && e.type === 'pointermove' && !e.movementX && !e.movementY)) looked.touch(Date.now()); };
  const onGone = () => { report(); looked.hide(Date.now()); };

  onView();
  const timer = setInterval(report, BEAT_MS);
  document.addEventListener('visibilitychange', onView);
  window.addEventListener('pagehide', onGone);
  window.addEventListener('pageshow', onView);
  for (const s of SIGNS) window.addEventListener(s, onSign, { capture: true, passive: true });
  return () => {
    onGone();
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onView);
    window.removeEventListener('pagehide', onGone);
    window.removeEventListener('pageshow', onView);
    for (const s of SIGNS) window.removeEventListener(s, onSign, { capture: true });
  };
}
