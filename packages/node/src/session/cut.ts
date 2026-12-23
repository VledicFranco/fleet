// What a stop of this computer's node cuts of a session's work (docs/spec.md «Work a restart cut»): its turn, a question that waits for an
// answer, or nothing. It is saved with the session (daemon/saved.ts), so that the next start can tell the hub, which has the session go on.
// Pure. In doubt nothing is cut: a session nobody goes on for is as it was before this, one that somebody stopped must not be set going again.
import type { SessionState } from '@fleet/protocol';

export type Cut = 'turn' | 'question';

/** What is known of a session beyond its state. */
export interface AtWork {
  /** It is being stopped for good. */
  killed: boolean;
  /** When a hook last said that its turn goes on, and when a key that stops one (Esc, Ctrl-C) was last typed into its terminal, whoever did. */
  workedAt: number;
  stopKeyAt: number;
  /** Its screen, as last read, says that it works. */
  spinner: boolean;
}

/** A hook that was on its way as the key was pressed (its command has a process to start) comes this much later, and says nothing of what the key did. */
const ON_ITS_WAY_MS = 1000;
/** The keys that stop a turn. */
const STOPS = /^[\x1b\x03]+$/;
export const stopsTurn = (keys: string): boolean => STOPS.test(keys);

/**
 * `state`: the one under a question that only its terminal shows (`ManagedSession.base`), as a turn goes on under that.
 * No hook tells that somebody stopped a turn (https://code.claude.com/docs/en/hooks, «Stop»: not on a user interrupt), so such a session is `busy`
 * until its next prompt: its turn is over once the key was typed, nothing went on after it and the screen does not say that it works. The
 * screen alone does not tell: a short one has no room for the spinner under a long list.
 */
export function cutOf(state: SessionState, w: AtWork): Cut | null {
  if (w.killed) return null;
  if (state === 'awaiting-permission') return 'question';
  return state === 'busy' && (w.spinner || w.workedAt - ON_ITS_WAY_MS > w.stopKeyAt) ? 'turn' : null;
}
