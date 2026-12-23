// What is left to do with a session that ended: to take it off the list. It takes no
// press for a second after it came: whoever presses Stop twice removes nothing.
import { useEffect, useState } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { Icon, removeTitle } from '../kit/index.ts';

/** Longer than a slow second press. */
const RESTS_MS = 1000;

export function Remove({ s, busy, onRemove }: { s: SessionInfo; busy: boolean; onRemove: () => void }) {
  const [on, setOn] = useState(false);
  useEffect(() => { const t = setTimeout(() => setOn(true), RESTS_MS); return () => clearTimeout(t); }, []);
  return (
    <button className="btn btn-small" disabled={busy} aria-disabled={!on || undefined} onClick={() => { if (on) onRemove(); }} title={removeTitle(s)} data-testid="forget-session"><Icon name="trash" size={13} /> Remove from list</button>
  );
}
