// What becomes of work that a restart of its computer cut (ADR-035), pure: the session goes on by itself, once for each cut; the
// owner is asked where that could do harm or cannot be; or it is left, where somebody or something else decided already.
import type { FleetEvent } from '@fleet/protocol';

/** The work that was cut: a turn, or a question that waited for an answer. `fresh`: its conversation was not there, so the session knows nothing of it. */
export interface CutWork { cut: 'turn' | 'question'; fresh: boolean }

/** Read from what its computer says as it resumes a session (`session.resumed`); null: nothing was cut, or a node from before it said so. */
export function cutIn(e: FleetEvent): CutWork | null {
  const { cut, fresh } = e.data;
  return cut === 'turn' || cut === 'question' ? { cut, fresh: fresh === true } : null;
}

/**
 * Two cuts within this hour are one too many: what the session does may be what brings its computer down, and going on again would
 * be a loop. Nor does one go on that came back longer ago than this with no hub to see it: things may have moved on.
 */
export const AGAIN_MS = 3_600_000;

/** Of the cards that may wait for the owner at once (CARD_RULES.open), the most these take: a computer that goes down again and again leaves room for every other question. */
export const ASKED_AT_ONCE = 10;

export interface Seen extends CutWork {
  /** When it came back, by its computer's clock, and when it came back from the cut before; null: from none. */
  at: number;
  before: number | null;
  now: number;
  /** It took a prompt since it came back. */
  prompted: boolean;
  /** Somebody stopped it, or its task ended, since its last prompt before the cut. */
  over: 'stopped' | 'task' | 'ended' | null;
  /** The owner lets Fleet type what has a session go on (FLEET_ROTATE_RESUME_PROMPT is not empty). */
  types: boolean;
}
/** Why it does not go on, and why the owner is asked. */
export type LeftWhy = 'prompted' | 'stopped' | 'task' | 'ended' | 'fresh' | 'rotated';
export type AskedWhy = 'twice' | 'long-ago' | 'switched-off';
export type Verdict = { does: 'goes-on' } | { does: 'asks'; why: AskedWhy } | { does: 'leaves'; why: LeftWhy };

export function verdict(s: Seen): Verdict {
  if (s.prompted) return { does: 'leaves', why: 'prompted' };
  if (s.over) return { does: 'leaves', why: s.over };
  if (s.fresh) return { does: 'leaves', why: 'fresh' };
  if (s.before !== null && Math.abs(s.at - s.before) < AGAIN_MS) return { does: 'asks', why: 'twice' };
  if (!s.types) return { does: 'asks', why: 'switched-off' };
  if (s.now - s.at > AGAIN_MS) return { does: 'asks', why: 'long-ago' };
  return { does: 'goes-on' };
}
