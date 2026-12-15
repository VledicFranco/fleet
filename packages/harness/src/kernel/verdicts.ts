// Harness library · `kernel/`: the kernel's own words on a run: whether a request that says «solved» was denied
// something on the way (a refused change, a step nobody was allowed to take), the name it writes under, and how a run
// ended told in closed words alone to a harness that may not read the other run's own.
import { readEffects } from '../capability/index.ts';
import type { Goal, Outcome } from '../goal/index.ts';
import type { Delegated } from '../unit/index.ts';
import type { AnyEvent } from '../world/index.ts';
import { isDenied } from './log.ts';

/** The closed word for why a request that says «solved» is not: a change was refused, or a step was not allowed. */
export type Denial = 'effect_refused' | 'step_not_authorized';

/**
 * An outcome, read against what was denied on the way: «solved» does not stand over a refused change or a step nobody
 * was allowed to take, and any other ending carries the word as its note unless it has one.
 */
export const settle = (outcome: Outcome, goal: Goal, denial: Denial | null): Outcome => {
  if (denial === null) return outcome;
  if (outcome.status === 'solved') return { status: 'residual', reason: 'not_authorized', goal, note: denial };
  return outcome.note === undefined ? { ...outcome, note: denial } : outcome;
};

/**
 * What a whole request was denied, by its log: every change the rule refused and nobody has made or offered since,
 * every change nobody declared, and every step nobody was allowed to take. Not scoped to a run: a request taken up
 * again after a person's yes answers for its first leg too.
 */
export const denialOf = (log: readonly AnyEvent[]): Denial | null => {
  const written = log.filter(isDenied);
  if (readEffects(log).refused.size > 0 || written.some((d) => d.what === 'change')) return 'effect_refused';
  return written.some((d) => d.what === 'step') ? 'step_not_authorized' : null;
};

/** The name the kernel writes under: what it performed is its own statement, not a harness's. */
export const KERNEL = 'kernel';

/** How a run ended, in the kernel's closed words and none of its own: the goal as it was given, no note, no sentence. */
export const closedWords = (done: Delegated, given: Goal): Delegated => {
  const o = done.outcome;
  const outcome: Outcome =
    o.status === 'solved'
      ? { status: 'solved', verified: o.verified }
      : o.status === 'residual'
        ? { status: 'residual', reason: o.reason, goal: given }
        : { status: 'suspended', awaiting: { kind: o.awaiting.kind, what: 'waits for something outside this run', ...(o.awaiting.intents ? { intents: o.awaiting.intents } : {}) }, goal: given };
  return { outcome, view: done.view, goal: given, taint: done.taint };
};
