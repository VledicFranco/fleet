// What becomes of work that a restart of its computer cut (ADR-035), pure: the session goes on by itself, once for each cut; the
// owner is asked where that could do harm or cannot be; or it is left, where somebody or something else decided already.
import type { FleetEvent } from '@fleet/protocol';

/**
 * The work that was cut: a turn, or a question that waited for an answer. `fresh`: its conversation was not there, so the session knows nothing of it.
 * `since`: how long before it came back it was last seen at work, in ms, by its computer's own clock; null: not known. One long command shows nothing
 * of itself meanwhile, so its computer may have been away for less.
 */
export interface CutWork { cut: 'turn' | 'question'; fresh: boolean; since: number | null }

/** Read from what its computer says as it resumes a session (`session.resumed`); null: nothing was cut, or a node from before it said so. */
export function cutIn(e: FleetEvent): CutWork | null {
  const { cut, fresh, cutAt } = e.data, since = typeof cutAt === 'string' ? Date.parse(e.at) - Date.parse(cutAt) : NaN;
  return cut === 'turn' || cut === 'question' ? { cut, fresh: fresh === true, since: since >= 0 ? since : null } : null;
}

/**
 * Two cuts within this hour are one too many: what the session does may be what brings its computer down, and going on again would
 * be a loop. Nor does one go on that came back longer ago than this with no hub to see it: things may have moved on.
 */
export const AGAIN_MS = 3_600_000;

/** How long a cut is remembered, from when a hub heard of it: longer than the hour, as the hub's own clock may be set in between. */
export const KEPT_MS = 24 * AGAIN_MS;

/** Of the cards that may wait for the owner at once (CARD_RULES.open), the most these take: a computer that goes down again and again leaves room for every other question. */
export const ASKED_AT_ONCE = 10;

export interface Seen extends Pick<CutWork, 'cut' | 'fresh'> {
  /** When it came back, by its computer's clock, and this hub's time now. */
  at: number;
  now: number;
  /** The cut before: when it came back from that, by its computer's clock, and when a hub heard of it; null: none. One clock may be hours off, or be set right between the two. */
  before: { at: number; heard: number } | null;
  /** The owner had not said yes to going on after the cut before, and that still counts (cuts.ts, `undecided`). */
  undecided: boolean;
  /** It took a prompt since it came back. */
  prompted: boolean;
  /** Somebody stopped it, or its task ended, since its last prompt before the cut; or it is a session of Lysica's that another replaced. */
  over: OverWhy | null;
  /** The owner lets Fleet type what has a session go on (FLEET_ROTATE_RESUME_PROMPT is not empty). */
  types: boolean;
}
/** Why it does not go on, and why the owner is asked. */
export type OverWhy = 'stopped' | 'replaced' | 'task' | 'ended';
export type LeftWhy = 'prompted' | 'fresh' | OverWhy;
export type AskedWhy = 'twice' | 'undecided' | 'long-ago' | 'switched-off';
export type Verdict = { does: 'goes-on' } | { does: 'asks'; why: AskedWhy } | { does: 'leaves'; why: LeftWhy };

/**
 * Whether these two cuts lie within the hour: by the computer's clock, or, as that may be set right between the two, by when a hub heard of each. One it
 * heard of long after it was, or so that clock says, was not timed by it: that one was asked about, and nothing was started.
 */
const secondOf = (before: { at: number; heard: number }, s: Pick<Seen, 'at' | 'now'>): boolean =>
  Math.abs(s.at - before.at) < AGAIN_MS || (!(before.heard - before.at > AGAIN_MS) && Math.abs(s.now - before.heard) < AGAIN_MS);

export function verdict(s: Seen): Verdict {
  if (s.prompted) return { does: 'leaves', why: 'prompted' };
  if (s.over) return { does: 'leaves', why: s.over };
  if (s.fresh) return { does: 'leaves', why: 'fresh' };
  if (s.before && secondOf(s.before, s)) return { does: 'asks', why: 'twice' };
  if (s.undecided) return { does: 'asks', why: 'undecided' }; // however long ago that cut was
  if (!s.types) return { does: 'asks', why: 'switched-off' };
  if (s.now - s.at > AGAIN_MS) return { does: 'asks', why: 'long-ago' };
  return { does: 'goes-on' };
}
