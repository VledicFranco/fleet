// What asks the owner something stands in a page that moves by itself, and a tap that was on its way then was meant for
// what stood there before (UX.md rule 2). One rule for all of it (`useStill`, worn by `AnswerButton` and `StillBox`, widgets.tsx):
// a button takes no tap for a moment after it appeared, after its words changed, or after it moved, whatever moved it. A box that is
// written in (the prompt box, the terminal's keys) takes none after it appeared or the page laid it elsewhere: there what is written changes the words, and the owner scrolls it.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** Longer than a double tap, shorter than it takes to read what came instead. */
export const STILL_MS = 450;

/**
 * The class of a panel or a dialog for a moment after it opened, where the finger that opened it still is: what is in it takes
 * no tap until then (app.css), and nothing behind it gets one either. The keyboard is not held up.
 */
export const useArriving = (what: string): string => (useMoved(what, true) ? ' arriving' : '');

/**
 * True for a moment after what is shown (`now` names it) changed: the rule for what a plugin's own face draws, whose buttons
 * this page does not know. `arriving`: also when it first appears.
 */
export function useMoved(now: string, arriving = false): boolean {
  const [settled, setSettled] = useState<string | null>(arriving ? null : now);
  useEffect(() => {
    if (settled === now) return;
    // What was there before is new as well, should it come back within the moment.
    setSettled(null);
    const t = setTimeout(() => setSettled(now), STILL_MS);
    return () => clearTimeout(t);
  }, [now]);
  return settled !== now;
}

/** Places come in whole pixels: less than this is their rounding, not a move. Many small ones together are one. */
const ROUNDING_PX = 2;

/**
 * `seen`: where a finger finds it. `laid`: where it stands in what it scrolls with, and how far that scrolls. A transform
 * counts in neither: a button that gives under the finger, and a banner that rises as it comes, stand where they will be.
 * Scrolling is the owner's: nothing that asks stands in a list that the page scrolls by itself (her question is under her thread).
 * `stands`: the same for a box, whatever the length of the page after it. What sticks to an edge of the screen is told as laid elsewhere with each scroll: there (`sticks`)
 * only its place in what sticks counts, and how high that is. `along`, `room`: how far all of it is scrolled, and how far it can be; a page that springs back from past its end was scrolled to that end. `by`: all that a finger scrolls, a page that was pinched larger too.
 */
function placeOf(e: HTMLElement): { seen: [number, number]; laid: string; stands: string; sticks: boolean; along: number; room: number; by: string } {
  let x = 0, y = 0, over = 0, up = 0, along = 0, room = 0, far = '', stuck: string | null = null;
  for (let at: HTMLElement | null = e; at; at = at.offsetParent as HTMLElement | null) {
    if (getComputedStyle(at).position === 'sticky') stuck = `${x} ${y} of ${at.offsetHeight}`;
    x += at.offsetLeft; y += at.offsetTop;
  }
  for (let at = e.parentElement; at; at = at.parentElement) { const most = at.scrollHeight - at.clientHeight; over += at.scrollLeft; up += at.scrollTop; along += Math.min(at.scrollTop, most); room += most; far += ` ${most}`; }
  // What a phone's keyboard leaves of the screen: as it goes, all of the page moves.
  const screen = window.visualViewport, high = Math.round(screen?.height ?? 0), right = screen?.offsetLeft ?? 0, down = screen?.offsetTop ?? 0;
  return {
    seen: [x - over - right, y - up - down],
    laid: `${x} ${y}${far} ${high}`, stands: `${stuck ?? `${x} ${y}`} ${high}`, sticks: stuck !== null, along, room, by: `${over} ${up} ${right} ${down}`,
  };
}

/** One button on the page, or one box, for as long as it is there. */
class Stand {
  /** It takes no tap now. */
  held = false;
  private at: Pick<ReturnType<typeof placeOf>, 'laid' | 'stands' | 'along' | 'by'> | null = null;
  private seen: [number, number] = [0, 0];
  private says = '';
  private answers: string | null = '';
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly around = new WeakSet<Element>();
  private readonly again = (): void => { this.look(); };
  private readonly sizes = new ResizeObserver(this.again);

  constructor(private readonly button: HTMLElement, private readonly draw: (held: boolean) => void, private readonly ms: number) {
    document.addEventListener('scroll', this.again, true);
    for (const what of ['scroll', 'resize']) window.visualViewport?.addEventListener(what, this.again);
  }

  /** After a render, which may have put something new beside it: whatever is beside it, or beside what it is in, pushes it when its size changes. */
  drawn(answers: string | null): void {
    this.answers = answers;
    this.look();
    for (let at: Element = this.button; at.parentElement; at = at.parentElement) {
      for (const one of at.parentElement.children) if (!this.around.has(one)) { this.around.add(one); this.sizes.observe(one); }
    }
  }

  /** Looks where it stands. Called by the tap itself too: that may come before the browser has told of what it just moved. */
  look(): boolean {
    const now = placeOf(this.button), was = this.at, says = this.answers === null ? '' : `${this.answers}\n${this.button.textContent}`;
    const elsewhere = now.seen.some((at, i) => Math.abs(at - this.seen[i]) > ROUNDING_PX);
    if (!was || says !== this.says || (elsewhere && this.pushed(now, was))) this.hold();
    if (elsewhere) this.seen = now.seen;
    Object.assign(this, { at: now, says });
    return this.held;
  }

  /** What is seen elsewhere was not scrolled there by the owner. */
  private pushed(now: ReturnType<typeof placeOf>, was: NonNullable<Stand['at']>): boolean {
    // A button in a list that is as it was: the owner scrolled it, or a move that holds it already goes on.
    if (this.answers !== null && !now.sticks) return this.held || now.laid !== was.laid;
    // A box, and a button in one that sticks to an edge: laid elsewhere, or scrolled because the page is shorter now than it was scrolled. One that sticks to an edge moved by itself where nothing was scrolled.
    return now.stands !== was.stands || was.along > now.room + 1 || (now.sticks && now.by === was.by);
  }

  private hold(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.held = false; this.draw(false); }, this.ms);
    this.held = true;
    this.draw(true);
  }

  gone(): void {
    clearTimeout(this.timer);
    this.sizes.disconnect();
    document.removeEventListener('scroll', this.again, true);
    for (const what of ['scroll', 'resize']) window.visualViewport?.removeEventListener(what, this.again);
  }
}

/** The rule for one button, or for what a switch stands in with its words. `answers`: what it answers, in words; null: a box, of which only where it stands counts. `takes`: whether a tap that lands now is meant for it.
 *  `ms`: for how long it takes none; longer (`SECOND_TAP_MS`) for what gives much away where a tap that seemed not to count is tapped again. */
export function useStill<E extends HTMLElement = HTMLButtonElement>(answers: string | null, ms = STILL_MS): { ref: RefObject<E>; held: boolean; takes: () => boolean } {
  const ref = useRef<E>(null), stand = useRef<Stand | null>(null);
  const [held, draw] = useState(true);
  useLayoutEffect(() => {
    const it = stand.current = new Stand(ref.current!, draw, ms);
    return () => it.gone();
  }, []);
  useLayoutEffect(() => stand.current!.drawn(answers));
  return { ref, held, takes: () => !stand.current!.look() };
}

/** Longer than a second tap on a button that seemed not to react: a person taps again after half a second or more. */
export const SECOND_TAP_MS = 900;
/** How long what was answered, or ended by itself, stays where it was. */
const GONE_MS = SECOND_TAP_MS;
/** How long an answer that was taken keeps its buttons off when what it answers does not go. */
export const SETTLE_MS = 2000;
/** The same for a yes to trusting a folder: its computer types it within a second or two, and refuses another for 5 s after that (node session/trust.ts). One whose reply was lost has as long before it is said not to have counted. */
export const YES_MS = 7000;

export interface Steady<T> { item: T; key: string; /** It is over: drawn as it was, and takes no answer. */ gone: boolean }

/**
 * A list whose rows stay where the owner saw them first: what is new comes after what is there, and what is over stays a
 * moment. `keep`: how many are on show and so keep their place; the rest, and all of them while it is 0, stand in the order given.
 * `first`: what goes before all the others, wherever those stood; among themselves both keep their places.
 */
export function steady<T>(before: ReadonlyArray<Steady<T>>, items: readonly T[], keyOf: (x: T) => string, keep: number, first?: (x: T) => boolean): Array<Steady<T>> {
  const now = new Map(items.map((x) => [keyOf(x), x]));
  // Nothing on show keeps its place any more: what is over goes where it stood among the others.
  const held = before.slice(0, keep).map((r): Steady<T> => { const item = now.get(r.key); return item === undefined ? { ...r, gone: true } : { item, key: r.key, gone: false }; });
  const has = new Set(held.map((r) => r.key));
  const rows = [...held, ...items.filter((x) => !has.has(keyOf(x))).map((item) => ({ item, key: keyOf(item), gone: false }))];
  return first ? [...rows.filter((r) => first(r.item)), ...rows.filter((r) => !first(r.item))] : rows;
}

/** `steady` over time. */
export function useSteady<T>(items: readonly T[], keyOf: (x: T) => string, keep: number, first?: (x: T) => boolean): Array<Steady<T>> {
  const [, again] = useState(0);
  const last = useRef<Array<Steady<T>>>([]), ends = useRef(new Map<string, number>());
  const at = Date.now();
  const rows = steady(last.current, items, keyOf, keep, first).filter((r) => {
    const end = ends.current.get(r.key);
    if (r.gone && end === undefined) ends.current.set(r.key, at + GONE_MS);
    if (r.gone && (end === undefined || end > at)) return true;
    ends.current.delete(r.key);
    return !r.gone;
  });
  last.current = rows;
  const next = Math.min(...rows.filter((r) => r.gone).map((r) => ends.current.get(r.key)!));
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const t = setTimeout(() => again((n) => n + 1), Math.max(0, next - Date.now()) + 5);
    return () => clearTimeout(t);
  }, [next]);
  return rows;
}
