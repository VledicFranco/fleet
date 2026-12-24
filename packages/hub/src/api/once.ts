// What keeps a request that is sent again from being done again: the id its sender gave it, a start's (starts.ts), a message's (marks.ts) or an answer's (answers.ts). The
// first one with an id is written down before anything is done for it, in the file two hubs of a release share (ADR-006, ADR-016): of the
// two, one alone is it. What is kept beside the id, for how long, and what one sent again is told, is each one's own.
import crypto from 'node:crypto';
import type { FeatureState } from '../store/index.ts';

/** What was sent with an id, as it is kept: enough to know other words by, and never the words. */
export const hashOf = (text: string): string => crypto.createHash('sha256').update(text).digest('hex');

/** What is kept of `id`: `mine` itself where this is the first with it, and then those of longer than `keptMs` ago go. Throws where it cannot be written down. */
export function firstOf<T extends { at: number }>(kept: FeatureState<T>, id: string, mine: T, keptMs: number): T {
  const first = kept.update(id, (was) => was ?? mine)!;
  if (first === mine) for (const [old, x] of kept.all()) if (x.at <= mine.at - keptMs) kept.delete(old);
  return first;
}
