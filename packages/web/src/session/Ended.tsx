// What is left to do with a session that ended: to start a worker again in the same conversation (H-10), and to take it off the list. Neither
// takes a press for a second after it came: whoever presses Stop twice starts nothing again and removes nothing.
import { useEffect, useState } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { give, MOVES_MS, notCounted, STARTING_AGAIN, stillAsked, unanswered } from '../data/index.ts';
import { Icon, removeTitle } from '../kit/index.ts';

/** Longer than a slow second press. */
const RESTS_MS = 1000;

/** What a button that has just come says of itself, and does: nothing yet. */
function useRested(act: () => void): { 'aria-disabled': true | undefined; onClick: () => void } {
  const [on, setOn] = useState(false);
  useEffect(() => { const t = setTimeout(() => setOn(true), RESTS_MS); return () => clearTimeout(t); }, []);
  return { 'aria-disabled': !on || undefined, onClick: () => { if (on) act(); } };
}

export function Remove({ s, busy, onRemove }: { s: SessionInfo; busy: boolean; onRemove: () => void }) {
  return (
    <button className="btn btn-small" disabled={busy} {...useRested(onRemove)} title={removeTitle(s)} data-testid="forget-session"><Icon name="trash" size={13} /> Remove from list</button>
  );
}

/**
 * `away`: the name of its computer while that is offline: only it can start one again. `go` has it done, and says on its page what the hub refused. Where no reply came the worker
 * itself tells whether it was started, once the hub and its computer are there: until then this button alone waits, and a toast says so where it was not.
 */
export function StartAgain({ s, busy, away, go }: { s: SessionInfo; busy: boolean; away: string | null; go: (start: () => Promise<void>) => void }) {
  const [unsure, setUnsure] = useState(false);
  const start = async () => {
    try { await give(`/api/sessions/${encodeURIComponent(s.id)}/start-again`); } catch (e) {
      if (!unanswered(e)) throw e;
      setUnsure(true);
      void notCounted(e, stillAsked.ended(s), MOVES_MS, STARTING_AGAIN).finally(() => setUnsure(false));
    }
  };
  return (
    <button className="btn btn-small btn-primary" disabled={busy || unsure || away !== null} {...useRested(() => go(start))} title={away === null ? 'The same conversation, on the same account. What ran beside it is not brought back.' : `${away} is offline`} data-testid="start-again"><Icon name="refresh" size={13} /> Start again</button>
  );
}
