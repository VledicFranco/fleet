// What the owner goes on typing for a site once its browser went, or their hold of it ended by itself, is nobody's: the rest of a password belongs in no terminal and no prompt line, and its
// letters are none of the page's keys (Y leads to the line to Lysica, N to a form with a prompt in it, Enter goes in where the focus is). So from then on no key does anything here, whatever
// has the focus and whatever closes meanwhile, until the owner presses or taps something themselves, or the key that leaves a picture. The first one that comes says so, and so does any that comes
// once that is no longer said.
import { useLayoutEffect, useRef } from 'react';
import { ui } from '../data/index.ts';
import { STILL_MS, takesLetters } from '../kit/index.ts';
import { LEAVE } from './input.ts';

/** Where the keys are the browser's: its picture and what stands around it, and what leads to it. */
const ITS = '.bv, .view-browser, .bv-chip';
/** Asked as the page is drawn: what has them may be gone by the time any effect runs. */
export const hasTheKeys = (): boolean => !!document.activeElement?.closest(ITS);
/** The keys are in its page: at the picture, or in the line that types into it. */
export const typesInto = (): boolean => !!document.activeElement?.closest('.bv-stage, .bv-type');

/**
 * For what a view stands in, which can go in the same drawing as the word of it (the hub is there again, and does not know her computer yet): then the view is not drawn once more and sees nothing of it.
 * `at`: where it stands, null while the owner has it closed; `whose`: the session it is of. Another session, or none, in the same place: it went by itself.
 */
export function useGoesDriven(at: string | null, whose: string | undefined): void {
  const was = useRef({ at, whose }), drove = at !== null && at === was.current.at && whose !== was.current.whose ? document.activeElement?.closest('.bv-driving') : null;
  // One that is there still stands somewhere else: hers over the page of a session that is gone.
  useLayoutEffect(() => { was.current = { at, whose }; if (drove && !drove.isConnected) keysAreNobodys(); });
}

const SAID = 'keys are nobody\'s';
let over = (): void => undefined;

/** They drive it, as its view says again, for the hold went on while its computer was out of reach: keys that are still in the view count as they did before. */
export const keysAreItsAgain = (): void => { if (hasTheKeys()) over(); };

export function keysAreNobodys(): void {
  over();
  const from = Date.now(), none = (e: Event) => { e.stopImmediatePropagation(); e.preventDefault(); };
  const key = (e: KeyboardEvent) => {
    // Kept from the browser too, which would take the keys to a line of its own.
    if (e.type === 'keydown' && e.key === LEAVE && !e.repeat) { e.preventDefault(); over(); return; }
    none(e);
    if (e.type === 'keydown' && !ui.get().toasts.some((t) => t.key === SAID)) ui.toast('warn', 'What you typed went nowhere', `It was meant for a browser that you were driving. Tap or click anything, or press ${LEAVE}, and your keys count again.`, SAID);
  };
  /** The last press began before it went or right after (kit/moved.ts): it was on its way to the picture, and says nothing of whose the keys are. Nor does it lead into the terminal or a field that is there now. */
  let late = true;
  const press = (e: MouseEvent) => {
    // What reads a page aloud presses with neither a pointer nor a key.
    if (e.type === 'pointerdown') late = Date.now() - from < STILL_MS; else if (e.type === 'click' && e.detail === 0) late = false;
    if (!late) over(); else if ((e.target as Element | null)?.closest('.term-wrap') || takesLetters(e.target)) none(e);
  };
  const on: [string, (e: never) => void][] = [['keydown', key], ['keyup', key], ['pointerdown', press], ['mousedown', press], ['click', press]];
  for (const [what, fn] of on) window.addEventListener(what, fn as EventListener, true);
  over = () => { over = () => undefined; for (const [what, fn] of on) window.removeEventListener(what, fn as EventListener, true); ui.unsay(SAID); };
}
