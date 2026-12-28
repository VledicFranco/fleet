// How much of the canvas's foot what stands there takes, where that is not always the same: what the canvas brings into view
// stands clear of it. The closed sheet of what needs the owner, on a phone: measured, for it is as high as its first question. It counts in steps, and only grows for as long as something
// waits, so that the canvas does not move with every question. An open sheet moves nothing: it is there for a moment.
import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import { flushSync } from 'react-dom';

const STEP = 48;
/** What is left of the canvas at least, or it would bring things into view in a slit. */
const LEAST = 160;

/** What the canvas keeps clear at its right: a panel at its side or the open tray (`stands`), and beside that the conversation where it is at the right (`chat`), else the window's edge. */
export const rightRoom = (stands: number, chat: number, edge: number): number => stands + (chat || edge);

/** `before`: what it took until now. */
export const sheetRoom = (before: number, high: number): number => Math.max(before, Math.ceil(high / STEP) * STEP);
/** The least slit a card the canvas brings into view stands whole in: the card at its smallest, and the edge kept under it. */
const CARD = 112;
/**
 * `free`: what the page's bars leave of the screen's height. `real`: how high the sheet stands. A sheet higher than leaves the canvas its least lies over
 * what was planned: where a card still stands whole over it, the canvas goes by the sheet as it is, so that a card brought into view is not under it.
 */
export const sheetWithin = (took: number, free: number, real = 0): number => {
  const planned = Math.min(took, Math.max(0, free - LEAST));
  return real > planned && free - real >= CARD ? real : planned;
};

/**
 * What `read` finds on the page, looked for after every drawing. It is set only when it is another: while some other change of the page
 * still waits, React draws again for the same value too, and the page would go round until React gives it up (its error 185: no canvas, no tray).
 * What waits is useSheet's object, made anew at each of those drawings, so both places that use this need it (useStanding, and firstHeight in
 * Mission.tsx): where either sets the same value again, tray.spec.ts is red as a phone is turned and as its address bar moves.
 */
export function useDrawn<T extends HTMLElement | number | null>(read: () => T, before: T): T {
  const [it, setIt] = useState(before);
  useLayoutEffect(() => { const now = read(); if (now !== it) setIt(now); });
  return it;
}

/** What stands at the canvas's foot under this selector, while it is asked for: it comes and goes on its own. */
const useStanding = (foot: RefObject<HTMLElement>, asked: boolean, selector: string) =>
  useDrawn<HTMLElement | null>(() => (asked ? foot.current?.querySelector<HTMLElement>(selector) : null) ?? null, null);

/** `waits`: something is in it, on show or under a panel; `closed`: it is on show, and closed; `bars`: what the page's other controls take of the height. */
export function useSheet(foot: RefObject<HTMLElement>, waits: boolean, closed: boolean, bars: number): number {
  const [now, set] = useState({ took: 0, real: 0, screen: window.innerHeight });
  useLayoutEffect(() => { if (!waits) set((was) => ({ ...was, took: 0, real: 0 })); }, [waits]);
  const sheet = useStanding(foot, closed, '[data-testid="needs-you"]');
  useLayoutEffect(() => {
    if (!sheet) return;
    const read = () => set((was) => {
      const took = sheetRoom(was.took, sheet.offsetHeight), real = Math.max(was.real, sheet.offsetHeight), screen = window.innerHeight;
      return took === was.took && real === was.real && screen === was.screen ? was : { took, real, screen };
    });
    read();
    const watch = new ResizeObserver(read);
    watch.observe(sheet);
    window.addEventListener('resize', read);
    return () => { watch.disconnect(); window.removeEventListener('resize', read); };
  }, [sheet]);
  return sheetWithin(now.took, now.screen - bars, now.real);
}

/**
 * What her words over her line may have where a decision card waits folded over them, settled between the two that know: a height of the screen says neither how long the card is nor what else takes
 * room. `lacks` is the sheet's: what the card's answers would lack over a conversation that takes so much of the foot, and, `asked`, the question over them with it; null: it was answered and stays
 * its moment, in which nothing moves it. `fit` is the conversation's, for as long as it is her line alone (app/Chat.tsx): it gives her words what that leaves them, again each time the sheet's room or
 * its question changes, and says how high it is then. `drawing`: the page is being drawn just now.
 */
export interface WordsRoom { lacks: ((foot: number, asked?: boolean) => number | null) | null; fit: ((drawing: boolean) => number) | null }

/**
 * What the folded sheet lacks for the answers of what stands in it, in pixels: where the conversation under it leaves too little, its list scrolls and the
 * last answer is under its end (decisions.css). Counted from the lowest button to the list's end, with the question's own edge and the list's under it, as the
 * answers stand where the sheet has its room; a button in words that scroll by themselves there (a card's, a command's) is no answer. Told as it is found, for the question that
 * stands there, and `null` once nothing waits (app/Chat.tsx). As another question takes its place, what that one lacks is told once, `anew`: counted over the
 * conversation at the owner's own height (`own`: what that takes of the foot; null where the conversation is not under the sheet). The sheet is laid by that
 * for the measure alone, and by what it was laid by again before anything is drawn: the conversation gives way to each question by what that one lacks and no
 * longer, and is never drawn open in between, where her answer over her line would go with it (lysica/LysicaView.tsx). `would`: filled for as long as the
 * sheet stands folded, for who opens the conversation under it: what the question in it would lack over one that takes so much of the foot (0: nothing, or
 * none waits), measured the same way with nothing drawn. `words`: her words over her line give way to a card before anything is counted here.
 */
export function useLacks(foot: RefObject<HTMLElement>, waits: boolean, closed: boolean, own: number | null, tell?: (lacks: number | null, anew?: boolean) => void, would?: MutableRefObject<((foot: number) => number) | null>, words?: MutableRefObject<WordsRoom>): void {
  const to = useRef(tell), free = useRef(own);
  to.current = tell;
  free.current = own;
  /** The question the room was last taken for. */
  const about = useRef<string | null>(null);
  useLayoutEffect(() => { if (!waits) { about.current = null; to.current?.(null); } }, [waits]);
  useEffect(() => () => to.current?.(null), []);
  const list = useStanding(foot, closed, '[data-testid="needs-you"] .tray-list');
  useLayoutEffect(() => {
    if (!list) return undefined;
    const inWords = (b: Element) => { for (let e = b.parentElement; e && e !== list; e = e.parentElement) if (e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY)) return true; return false; };
    /** As the sheet is laid now; 0: its answers are whole, or it has none. */
    const lack = (): number => {
      const low = Math.max(0, ...[...list.querySelectorAll('button, a[href]')].filter((b) => !inWords(b)).map((b) => b.getBoundingClientRect().bottom));
      const edges = [list, list.querySelector('.decision')].reduce((all, e) => all + ((e && parseFloat(getComputedStyle(e).paddingBottom)) || 0), 0);
      return low > 0 ? Math.max(0, Math.ceil(low + list.scrollTop + edges - list.getBoundingClientRect().bottom)) : 0;
    };
    /** What the question lacks in the words of its card, which scroll by themselves where the answers under them need the room (decisions.css; their last lines fade over the space at their end). */
    const cut = (): number => {
      const what = list.querySelector('.decision-what'), all = what?.parentElement;
      return what && all ? Math.max(0, Math.ceil(what.getBoundingClientRect().bottom + all.scrollTop + (parseFloat(getComputedStyle(all).paddingBottom) || 0) - all.getBoundingClientRect().bottom)) : 0;
    };
    /** The same over a conversation that takes `at` of the foot: laid by that for the measure alone. */
    const lackAt = (at: number, asked = false): number => {
      const e = foot.current;
      if (!e) return 0;
      e.style.setProperty('--chat-foot', `${at}px`);
      try { return lack() + (asked ? cut() : 0); } finally { e.style.removeProperty('--chat-foot'); }
    };
    if (would) would.current = (at) => (list.querySelector('.decision:not(.gone)') ? lackAt(at) : 0);
    if (words) words.current.lacks = (at, asked) => { const q = list.querySelector('.decision'); return !q?.matches('.decision-card') ? 0 : q.matches('.gone') ? null : lackAt(at, asked); };
    /** `now`: no drawing is under way (an observer calls), and the page is drawn with what is told before anything else looks at it. */
    const read = (now: boolean) => {
      const high = words?.current.fit?.(!now), say = (px: number | null, anew = false) => (now ? flushSync(() => to.current?.(px, anew)) : to.current?.(px, anew));
      // One that is answered and still goes stands for nothing.
      const key = list.querySelector('.decision:not(.gone)')?.getAttribute('data-key') ?? null;
      if (key === null) return;
      const next = about.current !== null && key !== about.current, at = free.current;
      about.current = key;
      if (next && foot.current && at !== null) { say(lackAt(at), true); return; }
      // Beside the canvas, or under a conversation that is the page, nothing is held back: what was is over, and nothing is drawn by it.
      if (next) say(null);
      const px = high === undefined ? lack() : lackAt(high);
      if (px > 0) say(px);
    };
    read(false);
    // Its box is as high as the page lets it be, whatever is in it: what comes into it is looked at too.
    const sized = new ResizeObserver(() => read(true)), filled = new MutationObserver(() => read(true));
    sized.observe(list);
    filled.observe(list, { childList: true, subtree: true, characterData: true });
    // A note under the bar takes from the sheet's room: as one goes there is more of it, of which a list that has all it needs says nothing.
    const notes = document.querySelector('.hud-notes');
    if (notes) filled.observe(notes, { childList: true });
    return () => {
      sized.disconnect();
      filled.disconnect();
      if (would) would.current = null;
      if (words) { words.current.lacks = null; words.current.fit?.(true); }
    };
  }, [list]);
}
