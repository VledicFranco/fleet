// The line to Lysica while it takes nothing (UX.md rule 10): why, and where what she waits for is answered in her terminal, the way there. All of
// it is one button then: a click on a line that is off is answered.
import { navigate } from '../kit/index.ts';

/** `terminal`: her session, where her terminal is the way. */
export function LineOff({ why, terminal }: { why: string; terminal: string | null }) {
  if (terminal === null) return <span className="lys-off" data-testid="lys-off">{why}</span>;
  return (
    <button className="lys-off" onClick={() => navigate(`/session/${terminal}`)} title="Open her terminal" data-testid="lys-off">
      <span>{why}</span> <span className="btn btn-small">Open</span>
    </button>
  );
}
