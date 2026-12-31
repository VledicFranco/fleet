// Whether what the hub said of the tasks is known to be so now (H-22): one pure rule over what the hook that asks sees (useTasks.ts feeds it and reads
// it), with no clock and no request in it. «No decision waits.» rests on it, so a test walks every order of these events, up to seven of them with four
// askings, and holds the rule at each state reached (known.test.ts).

/** An asking that is out for longer says nothing yet: what was answered before it is no longer known to be so. */
export const SLOW_MS = 2000;

/**
 * What was asked and what came of it. `last`: the newest asking; they are numbered as they begin. `floor`: no asking up to it answers any more: it began
 * before the hub went or came back, or before the page was left or seen again. `stands`: the asking whose answer stands; 0: none since then. `lost`: the
 * newest asking that failed or ran out. `out`: the askings newer than the answer that stands that may still answer, oldest first, each with when it began.
 * `away`: the hub is out of reach.
 */
export interface Asked { last: number; floor: number; stands: number; lost: number; out: ReadonlyArray<{ n: number; at: number }>; away: boolean }

export const NOTHING_ASKED: Asked = { last: 0, floor: 0, stands: 0, lost: 0, out: [], away: false };

/**
 * What the hook sees. `asks`: an asking begins at `at`: it is `last + 1`. `answers`, `fails`: asking `n` did. `late`: asking `n` ran past its 2 s; it may
 * still answer. `away`, `back`: the hub went, and is there again. `anew`: the page is left or seen again, or something else is asked for.
 */
export type Heard = { t: 'asks'; at: number } | { t: 'answers' | 'fails' | 'late'; n: number } | { t: 'away' | 'back' | 'anew' };

/** Whether asking `n` still counts: it began since the hub came back and since the page was last left or seen again, and is newer than the answer that stands. */
const counts = (s: Asked, n: number): boolean => n > s.floor && n > s.stands;

/** Nothing asked so far answers any more, and no answer stands. */
const over = (s: Asked): Asked => ({ ...s, floor: s.last, stands: 0, out: [] });

/** What is asked after `e`. An answer that counts is taken, also after a later asking began: tasks that change one after another do not hold the page to an old answer. */
export function heard(s: Asked, e: Heard): Asked {
  switch (e.t) {
    case 'asks': return { ...s, last: s.last + 1, out: [...s.out, { n: s.last + 1, at: e.at }] };
    // An answer is taken when it is newer than the one that stands, also after a later asking began; the askings before it can add nothing.
    case 'answers': return counts(s, e.n) ? { ...s, stands: e.n, out: s.out.filter((a) => a.n > e.n) } : s;
    case 'fails': return counts(s, e.n) ? { ...s, lost: Math.max(s.lost, e.n), out: s.out.filter((a) => a.n !== e.n) } : s;
    case 'late': return counts(s, e.n) ? { ...s, lost: Math.max(s.lost, e.n) } : s;
    case 'away': return { ...over(s), away: true };
    case 'back': return { ...over(s), away: false };
    default: return over(s);
  }
}

/**
 * Whether the answer that stands is known to be so at `now`. The rule, which known.test.ts holds at every state of every order of the events above, up to seven
 * events with four askings: the tasks are known exactly when the hub is not away, the newest answer of this stretch stands, and no newer asking failed, ran out
 * or is out for more than 2 s. A stretch begins as the page is opened, as it is left or seen again, and as the hub goes or comes back: an answer counts only in
 * the stretch its asking began in. So the tasks are never known before the first answer of a stretch, the answer that stands never goes back to an older one,
 * and an asking that failed or ran out is in doubt no longer than until a newer one answers.
 */
export function known(s: Asked, now: number): boolean {
  if (s.away) return false; // the hub has not come back
  if (s.stands === 0) return false; // no answer since the page was opened, seen again, or the hub came back
  if (s.lost > s.stands) return false; // a newer asking failed or ran out
  if (s.out.some((a) => now - a.at > SLOW_MS)) return false; // a newer asking has been out for more than 2 s
  return true;
}
