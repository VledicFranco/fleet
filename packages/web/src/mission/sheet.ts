// How much of the canvas's foot what stands there takes, where that is not always the same: what the canvas brings into view
// stands clear of it. The closed sheet of what needs the owner, on a phone, and the dock while it says why she cannot wake.
// The sheet: measured, for it is as high as its first question. It counts in steps, and only grows for as long as something
// waits, so that the canvas does not move with every question. An open sheet moves nothing: it is there for a moment.
import { useLayoutEffect, useState, type RefObject } from 'react';

const STEP = 48;
/** What is left of the canvas at least, or it would bring things into view in a slit. */
const LEAST = 160;

/** `before`: what it took until now. */
export const sheetRoom = (before: number, high: number): number => Math.max(before, Math.ceil(high / STEP) * STEP);
/** `free`: what the page's bars leave of the screen's height. */
export const sheetWithin = (took: number, free: number): number => Math.min(took, Math.max(0, free - LEAST));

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
  const [now, set] = useState({ took: 0, screen: window.innerHeight });
  useLayoutEffect(() => { if (!waits) set((was) => ({ ...was, took: 0 })); }, [waits]);
  const sheet = useStanding(foot, closed, '[data-testid="needs-you"]');
  useLayoutEffect(() => {
    if (!sheet) return;
    const read = () => set((was) => {
      const took = sheetRoom(was.took, sheet.offsetHeight), screen = window.innerHeight;
      return took === was.took && screen === was.screen ? was : { took, screen };
    });
    read();
    const watch = new ResizeObserver(read);
    watch.observe(sheet);
    window.addEventListener('resize', read);
    return () => { watch.disconnect(); window.removeEventListener('resize', read); };
  }, [sheet]);
  return sheetWithin(now.took, now.screen - bars);
}

/** The dock's row as it mostly is (lysica.css, .lys-dock-row). */
const ROW = 60;

/**
 * How much higher the dock is than its row mostly is, while it says why she cannot wake (`says`), which it says whole. Not what an
 * answer of hers over it or a long line in it take: those are there for a moment.
 */
export function useDockMore(foot: RefObject<HTMLElement>, says: boolean): number {
  const [more, setMore] = useState(0);
  const row = useStanding(foot, says, '.lys-dock-row');
  useLayoutEffect(() => {
    if (!row) return setMore(0);
    const read = () => setMore(Math.max(0, row.offsetHeight - ROW));
    read();
    const watch = new ResizeObserver(read);
    watch.observe(row);
    return () => watch.disconnect();
  }, [row]);
  return more;
}
