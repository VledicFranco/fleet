// Listens to the browser for when this page is looked at (H-12), and tells the hub: every few seconds, and at once when the
// owner leaves it. Only that a hand was on it is heard, never which key.
import type { LookedPage } from '@fleet/protocol';
import { parseRoute } from '../kit/index.ts';
import { Look } from './look.ts';
import { Unsent } from './unsent.ts';

const EVERY_MS = 15_000;
/** What only a hand does: a page also scrolls by itself. */
const TOUCHES = ['pointerdown', 'pointermove', 'touchmove', 'wheel', 'keydown'] as const;

/** From now on, until the returned function is called. */
export function measure(): () => void {
  const unsent = new Unsent();
  // A new page of Fleet's is added to the hub's list too, or this does not compile.
  const page = (): LookedPage => parseRoute(location.hash).name;
  const look = new Look((l) => unsent.add(l), page(), !document.hidden);
  const tell = () => { look.settle(Date.now()); void unsent.send(); };
  const touched = () => look.touch(Date.now());
  const turned = () => look.turn(page(), Date.now());
  const shown = () => { look.show(!document.hidden, Date.now()); void unsent.send(); };
  const timer = setInterval(tell, EVERY_MS);
  for (const t of TOUCHES) window.addEventListener(t, touched, { capture: true, passive: true });
  window.addEventListener('hashchange', turned);
  window.addEventListener('pagehide', tell);
  document.addEventListener('visibilitychange', shown);
  return () => {
    clearInterval(timer);
    for (const t of TOUCHES) window.removeEventListener(t, touched, { capture: true });
    window.removeEventListener('hashchange', turned);
    window.removeEventListener('pagehide', tell);
    document.removeEventListener('visibilitychange', shown);
    tell();
  };
}
