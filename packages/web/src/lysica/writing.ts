// Tells the hub that the owner is writing or speaking to her on this page (E-12 AC-3): it then holds back Fleet's own note
// about what happened outside, so their words go in first. The hub forgets it in ten seconds (hub events/telling.ts), so it is
// said again and again while it lasts, by every box of hers there is: the dock, her panel, and her session's own page.
import { useEffect, useRef } from 'react';
import { lysicaApi } from '../data/index.ts';

const AGAIN_MS = 4000;
/** A draft nobody has touched for this long, or that is not looked at, is left lying, and holds nothing back. */
const LEFT_MS = 120_000;

let saidAt = -Infinity;
/** At most once in a while, however many boxes and keys. A hub that does not hear it tells her a little sooner: nothing to say to the owner. */
function say(): void {
  if (Math.abs(Date.now() - saidAt) < AGAIN_MS) return;
  saidAt = Date.now();
  void lysicaApi.writing().catch(() => undefined);
}

/** `words`: what stands in the box. `speaking`: the microphone is open, or what was said is being written down and sent. `hers`: the box is one of hers. */
export function useWriting(words: string, speaking = false, hers = true): void {
  const was = useRef(words); // a draft that was there when the box came on screen is not being written
  const wroteAt = useRef(-Infinity);
  const written = hers && words.trim() !== '';
  useEffect(() => {
    if (was.current === words) return;
    was.current = words;
    wroteAt.current = Date.now();
    if (written) say();
  }, [words, written]);
  useEffect(() => {
    if (!hers || (!written && !speaking)) return;
    if (speaking) say();
    const again = setInterval(() => { if (speaking || (!document.hidden && Date.now() - wroteAt.current < LEFT_MS)) say(); }, AGAIN_MS);
    return () => clearInterval(again);
  }, [written, speaking, hers]);
}
