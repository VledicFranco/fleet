// Which tab the owner's hold is in (W-2, ADR-040 §5), pure but for the keys it lets go of: the tab they took, whatever
// another tab does meanwhile; when it closes, the tab that opened it; else none, until they press the pointer in one.
import { letGo } from './input.ts';
import type { Tab } from './port.ts';

/** The owner's hold of one browser: the tab they work in (null: none is theirs yet), and the keys their hand has down there. */
export interface Hold { timer: NodeJS.Timeout | null; waiters: Set<() => void>; tab: Tab | null; down: Set<string> }

/** What of a browser the hold is judged by: its tabs (the one opened or moved last at the end), which tab's page opened each, and the owner's hand as a chain. */
export interface Held { tabs: Tab[]; openers: Map<Tab, Tab>; hand: Promise<void>; hold: Hold | null }

/**
 * The tab in front: the one opened or moved last. While the owner holds the browser it is the tab they took, whatever
 * another tab does meanwhile (one that loads again by itself would otherwise get their keys). If that one closed, the
 * tab that opened it, if it is open; else none is theirs: the newest is shown, which any tab can make itself, so their
 * hand does nothing in it until they press the pointer there (browsers.ts, `input`).
 */
export function frontOf(live: Held): Tab | undefined {
  const h = live.hold;
  if (!h) return live.tabs.at(-1);
  if (h.tab && !live.tabs.includes(h.tab)) {
    const from = live.openers.get(h.tab);
    pin(live, h, from && live.tabs.includes(from) ? from : null);
  }
  return h.tab ?? live.tabs.at(-1);
}

/** The owner's hold moves to `tab`: the keys their hand had down in the tab before come up there. */
export function pin(live: Held, h: Hold, tab: Tab | null): void {
  const was = h.tab, down = h.down;
  if (was === tab) return;
  h.tab = tab; h.down = new Set();
  // After whatever of their hand is still at work there: a key that is going down now comes up too.
  if (was) live.hand = live.hand.then(() => letGo(was, down)).catch(() => undefined);
}
