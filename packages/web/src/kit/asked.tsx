// What a yes allows, word for word: a command, a file, an address (UX.md rule 2). Wherever it is answered it is drawn here, so that
// nobody approves half of one unawares: where its place has no room for all of it, it is cut through the middle of a line, and words under it say how
// many lines more there are. A tap on them shows them all; the answers wait for neither. A website's name is never cut. How high its place is, app.css says (`.asked-lines`).
import { useLayoutEffect, useRef, useState } from 'react';
import { Icon } from './icons.tsx';

export interface Rest {
  /** Lines that cannot be read whole yet, the one that is cut among them. Once it is scrolled to its end: how many are gone above. */
  below: number; above: number;
  /** How far down its box it is cut: through the middle of the last line that is at least half in sight. Null: its end is in sight. */
  cut: number | null;
}

/** What is out of sight of lines `line` high, `tall` together, in a box that shows `view` of them from `top` on (all in pixels). */
export function restOf({ tall, view, top, line }: { tall: number; view: number; top: number; line: number }): Rest {
  // A pixel is the rounding of what the browser says of them.
  if (tall - view - top <= 1) return { below: 0, above: top <= 1 ? 0 : Math.ceil((top - 1) / line), cut: null };
  const last = Math.max(0, Math.floor((top + view) / line - .5));
  return { below: Math.max(1, Math.round(tall / line) - last), above: 0, cut: (last + .5) * line - top };
}

const lines = (n: number): string => (n === 1 ? 'line' : 'lines');

/** Give it a key: the next question opens at its beginning, not where the last one was left. `whole`: open from the first moment, over its answers, however long. */
export function AskedFor({ text, whole = false }: { text: string; whole?: boolean }) {
  const box = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(whole);
  const [{ below, above }, setRest] = useState({ below: 0, above: 0 });
  // Before it is drawn, and again as its box or its letters change: at no moment does a part of it look like the whole.
  useLayoutEffect(() => {
    const e = box.current!;
    const look = () => {
      const at = { tall: e.scrollHeight, view: e.clientHeight, top: e.scrollTop };
      const rest = restOf({ ...at, line: at.tall - at.view > 1 ? parseFloat(getComputedStyle(e).lineHeight) : 1 });
      e.style.setProperty('--cut', rest.cut === null ? '200%' : `${rest.cut}px`);
      setRest((was) => (was.below === rest.below && was.above === rest.above ? was : rest));
    };
    look();
    const sizes = new ResizeObserver(look);
    for (const one of [e, ...e.children]) sizes.observe(one);
    e.addEventListener('scroll', look);
    return () => { sizes.disconnect(); e.removeEventListener('scroll', look); };
  }, [text, open]);
  return (
    <>
      <code ref={box} className={`asked-lines${open ? ' open' : ''}`} tabIndex={-1} data-testid="asked-lines"><span>{text}</span></code>
      {below + above > 0 && (
        <button type="button" className="asked-more" onClick={() => { setOpen(true); box.current?.focus({ preventScroll: true }); }} data-testid="asked-more">
          <Icon name={below ? 'down' : 'up'} size={13} />{below ? `${below} more ${lines(below)}` : `${above} ${lines(above)} above`}
        </button>
      )}
    </>
  );
}
