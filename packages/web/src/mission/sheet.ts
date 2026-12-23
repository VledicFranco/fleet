// How much of a phone's canvas the closed sheet of what needs the owner takes: what the canvas brings into view stands clear
// of it. Measured, for the sheet is as high as its first question. It counts in steps, and only grows for as long as something
// waits, so that the canvas does not move with every question. An open sheet moves nothing: it is there for a moment.
import { useLayoutEffect, useState, type RefObject } from 'react';

const STEP = 48;
/** What is left of the canvas at least, or it would bring things into view in a slit. */
const LEAST = 160;

/** `before`: what it took until now. */
export const sheetRoom = (before: number, high: number): number => Math.max(before, Math.ceil(high / STEP) * STEP);
/** `free`: what the page's bars leave of the screen's height. */
export const sheetWithin = (took: number, free: number): number => Math.min(took, Math.max(0, free - LEAST));

/** `waits`: something is in it, on show or under a panel; `closed`: it is on show, and closed; `bars`: what the page's other controls take of the height. */
export function useSheet(foot: RefObject<HTMLElement>, waits: boolean, closed: boolean, bars: number): number {
  const [now, set] = useState({ took: 0, screen: window.innerHeight });
  useLayoutEffect(() => { if (!waits) set((was) => ({ ...was, took: 0 })); }, [waits]);
  const [sheet, setSheet] = useState<HTMLElement | null>(null);
  // Looked for after every drawing: it comes and goes on its own (Decisions.tsx).
  useLayoutEffect(() => setSheet((closed ? foot.current?.querySelector<HTMLElement>('[data-testid="needs-you"]') : null) ?? null));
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
