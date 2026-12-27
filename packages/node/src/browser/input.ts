// The owner's hand in a tab (W-2, pure but for the tab it moves): a place given as a share of the page becomes a place
// in CSS pixels, a button's number its name. Obeyed only while the owner holds the browser (browsers.ts decides that).
// A key the browser has no name for (Playwright knows a US keyboard: no ñ, á or €) is typed as the character it is.
import { sameKey, type ViewInput } from '@fleet/protocol';
import type { MouseButton, Tab } from './port.ts';

const BUTTONS: MouseButton[] = ['left', 'middle', 'right'];
const share = (n: number): number => Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0));

/** One key going down or coming up. `down`: the keys that are down in this tab by the owner's hand, kept here. */
async function key(tab: Tab, ev: Extract<ViewInput, { k: 'key' }>, down: Set<string>): Promise<void> {
  if (!ev.down) {
    // Under the name it went down with (`sameKey`: a letter that changed its case meanwhile is one key).
    // None so (typed as a character, or pressed before the hold): there is nothing to let go of.
    for (const k of sameKey(down, ev.key)) { down.delete(k); await tab.key(false, k); }
    return;
  }
  try { await tab.key(true, ev.key); } catch (e) {
    if ([...ev.key].length !== 1) throw e;
    return tab.insert(ev.key);
  }
  down.add(ev.key);
}

/** Lets go of every key the owner's hand left down in `tab`: a hold that ends leaves none pressed for the session. */
export async function letGo(tab: Tab, down: Set<string>): Promise<void> {
  for (const k of [...down]) { down.delete(k); await tab.key(false, k).catch(() => undefined); }
}

/** `known`: the page's size as its last picture said it; without one the tab is asked. `down`: see `key`. */
export async function obey(tab: Tab, ev: ViewInput, known: { width: number; height: number } | null, down: Set<string>): Promise<void> {
  if (ev.k === 'key') return key(tab, ev, down);
  if (ev.k === 'text') return tab.insert(ev.text);
  if (ev.k === 'go') return tab.go(ev.to);
  const size = known ?? await tab.size();
  const x = Math.round(share(ev.x) * size.width), y = Math.round(share(ev.y) * size.height);
  if (ev.k === 'wheel') { await tab.mouse('move', x, y, 'left'); return tab.wheel(ev.dx, ev.dy); }
  return tab.mouse(ev.k, x, y, BUTTONS[ev.button ?? 0]);
}
