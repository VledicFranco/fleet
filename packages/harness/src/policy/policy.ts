// Harness library · `policy/`: what a deployment decides once, before anything untrusted is read. The policy is data:
// the map of its work, which harness may hand to which, how many hand-offs a request may take, how much of what a model
// was shown caps what it writes, and what a change to the world needs before it happens. Code reads it at every step;
// no model does, and nothing a run reads can change it. The research behind it: a control flow fixed before untrusted
// data is read is what stopped injected content from choosing the next step.
import type { HarnessId } from '../base/index.ts';
import type { Integrity } from '../belief/index.ts';
import type { Taxonomy } from '../topology/index.ts';

export type Rank = 'mean' | 'optimistic' | 'sample';

/** Where a request enters the transition table. */
export const START = 'start';

/**
 * Which harness may hand to which, by id: the entry `start` lists who may take a request first. `*` is any harness.
 * A harness with no entry hands to nobody when the table is `closed`, and to anybody when it is `open`.
 */
export interface Transitions {
  mode: 'open' | 'closed';
  allow: Readonly<Record<string, readonly string[]>>;
}

export const OPEN: Transitions = { mode: 'open', allow: {} };

export function mayHandTo(t: Transitions, from: HarnessId | null, to: HarnessId): boolean {
  const list = t.allow[from ?? START];
  if (list === undefined) return t.mode === 'open';
  return list.includes('*') || list.includes(to);
}

/** What one kind of effect needs before it is performed. */
export interface EffectRule {
  /** The lowest taint that may drive it unendorsed. */
  minTaint: Integrity;
  /** `always`: a person endorses each one. `below`: only one whose taint is under `minTaint`. `never`: one under `minTaint` is refused outright. */
  endorse: 'always' | 'below' | 'never';
  /**
   * A taint under which a change is refused outright and never offered to a person, whatever `endorse` says: a
   * deployment where nothing read from untrusted text may even propose a change sets it to `model`.
   */
  refuseBelow?: Integrity;
}

export interface EffectRules {
  write: EffectRule;
  external: EffectRule;
  /** A rule of its own for one capability, by name. */
  byCapability?: Readonly<Record<string, EffectRule>>;
}

/** A deployment's rules as data nothing that runs can change: the table and each of its rows are frozen. */
const fixed = (rules: EffectRules): EffectRules => Object.freeze({ write: Object.freeze({ ...rules.write }), external: Object.freeze({ ...rules.external }) });

/** A write driven by the person's own words goes through; anything that reaches someone outside waits for a person. */
export const DEFAULT_EFFECTS: EffectRules = fixed({ write: { minTaint: 'principal', endorse: 'below' }, external: { minTaint: 'principal', endorse: 'always' } });

/** Every change waits for a person: what an assistant that only ever proposes runs under. */
export const PROPOSE_ONLY: EffectRules = fixed({ write: { minTaint: 'principal', endorse: 'always' }, external: { minTaint: 'principal', endorse: 'always' } });

/**
 * Every change waits for a person, and one that anything read from untrusted text had a hand in is not even offered to
 * them: what an assistant runs under when a person's yes must never be asked for words a stranger planted. A deployment's
 * desks may run under this one object and an agent's turn under these same two rows, with a rule of its own for each of
 * its tools that act at once, which is why the rows are frozen.
 */
export const PROPOSE_UNTAINTED: EffectRules = fixed({
  write: { minTaint: 'principal', endorse: 'always', refuseBelow: 'model' },
  external: { minTaint: 'principal', endorse: 'always', refuseBelow: 'model' },
});

export interface Policy {
  taxonomy: Taxonomy;
  transitions: Transitions;
  /** The most hand-offs between a request and whatever ends it. */
  maxHops: number;
  effects: EffectRules;
  /**
   * What caps the integrity of what a model-driven harness writes. `strict`: the lowest of the goal's taint, everything
   * its handles answered and every fact it was shown. `observed`: the same without the facts it was shown.
   */
  exposure: 'strict' | 'observed';
  routing: {
    /**
     * How what a harness has shown ranks it. `mean`: the estimate as it stands. `optimistic`: with the benefit of the
     * doubt for few outcomes, and no chance in it. `sample`: a draw from the estimate (Thompson sampling).
     */
    rank: Rank;
    /** The least resemblance that sends a goal with no region to a harness. */
    resemblance: number;
  };
}

export const policy = (taxonomy: Taxonomy, over: Partial<Omit<Policy, 'taxonomy'>> = {}): Policy => ({
  taxonomy,
  transitions: over.transitions ?? OPEN,
  maxHops: over.maxHops ?? 6,
  effects: over.effects ?? DEFAULT_EFFECTS,
  exposure: over.exposure ?? 'strict',
  routing: over.routing ?? { rank: 'optimistic', resemblance: 0.15 },
});
