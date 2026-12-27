// The line to Lysica while it takes nothing (UX.md rule 10): why, and where what she waits for is answered in her terminal, the way there. All of
// it is one button then: a click on a line that is off is answered.
import { useEffect, useRef, type ReactNode } from 'react';
import { navigate } from '../kit/index.ts';
import { useStays } from './stays.ts';

/** `terminal`: her session, where her terminal is the way. */
export function LineOff({ why, terminal }: { why: string; terminal: string | null }) {
  if (terminal === null) return <span className="lys-off" data-testid="lys-off">{why}</span>;
  return (
    <button className="lys-off" onClick={() => navigate(`/session/${terminal}`)} title="Open her terminal" data-testid="lys-off">
      <span>{why}</span> <span className="btn btn-small">Open</span>
    </button>
  );
}

/** What she waits for, over the conversation on her page. Where the line leads to her terminal it is said there alone (lysica.css), but the notice stays while a keyboard stands on its button. */
export function Notice({ children, covered = false }: { children: ReactNode; /** A page lies over the conversation: the focus is not in it then, and nothing told of its going. */ covered?: boolean }) {
  const at = useRef<HTMLDivElement>(null), { kept, keep, left } = useStays(() => at.current?.contains(document.activeElement) ?? false);
  useEffect(() => { if (covered) keep(false); }, [covered]);
  return <div ref={at} className={`callout lys-gate${kept ? ' stays' : ''}`} onFocus={() => keep(true)} onBlur={left} data-testid="lys-gate">{children}</div>;
}
