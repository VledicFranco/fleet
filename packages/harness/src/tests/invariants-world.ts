// Harness library · tests: the generated world the invariants are played in (tests/invariants.test.ts): how many runs
// and which seed, the oracle's own words for the lattice and JSON, the capabilities and their backends' names, the
// grants, rules, ceilings and calibration tables a run is drawn from, the dice, and what a run keeps of itself.
import { seeded } from '../evals/index.ts';
import type { AnyCapability, Author, Certainty, Check, CheckRegistry, EffectClass, EffectRules, Goal, GoalDraft, Grant, Harness } from '../index.ts';
import type { Integrity, IntentDraft, Json, WorldView } from '../index.ts';
import { BELIEVED_AT, capability, grant, region } from '../index.ts';

export const natural = (name: string, otherwise: number): number => (Number(process.env[name]) > 0 ? Math.floor(Number(process.env[name])) : otherwise);
export const RUNS = natural('HARNESS_RUNS', 2000);
export const SEED = natural('HARNESS_SEED', 20261208);
export const ONLY = process.env.HARNESS_CASE === undefined ? null : Number(process.env.HARNESS_CASE);
// «abc» would read as no case at all, and the file would pass having played nothing
if (ONLY !== null && !(Number.isInteger(ONLY) && ONLY >= 0)) throw new Error(`HARNESS_CASE must be a whole number: «${process.env.HARNESS_CASE}»`);

// ---------- the oracle's own words: the lattice as the design states it, and JSON compared as text ----------

export const LATTICE = ['untrusted', 'model', 'principal', 'record'] as const;
export const rank = (label: Integrity): number => LATTICE.indexOf(label);
export const lowest = (...labels: Integrity[]): Integrity => labels.reduce<Integrity>((a, b) => (rank(b) < rank(a) ? b : a), 'record');

/** One text per JSON value, keys sorted; what is absent is `null`. */
export const canon = (value: unknown): string => {
  if (value === undefined || value === null) return 'null';
  if (Array.isArray(value)) return `[${value.map(canon).join(',')}]`;
  if (typeof value !== 'object') return JSON.stringify(value);
  const fields = Object.entries(value).filter(([, v]) => v !== undefined);
  return `{${fields
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${JSON.stringify(k)}:${canon(v)}`)
    .join(',')}}`;
};

export const inside = (inner: Grant, outer: Grant): boolean => inner.capabilities.every((c) => outer.capabilities.includes(c)) && inner.effects.every((e) => outer.effects.includes(e));

/** A done-check, evaluated from what it says over what a view shows. A condition nobody registered, or one that throws, does not hold. */
export const truly = (check: Check, view: WorldView): boolean => {
  switch (check.check) {
    case 'believed': {
      const belief = view.beliefs.find((b) => b.subject === check.subject && b.predicate === check.predicate);
      return belief !== undefined && belief.p >= (check.atLeast ?? BELIEVED_AT) && (check.value === undefined || canon(belief.value) === canon(check.value));
    }
    case 'no_conflict':
      return !view.beliefs.some((b) => b.conflict && (check.subject === undefined || b.subject === check.subject));
    case 'artifact':
      return view.artifacts.some((a) => a.kind === check.kind);
    case 'all':
      return check.of.every((c) => truly(c, view));
    case 'any':
      return check.of.some((c) => truly(c, view));
    case 'not':
      return !truly(check.of, view);
    case 'custom':
      return check.name === 'has_fact' && view.facts.some((f) => f.claim.subject === check.args);
  }
};

// ---------- the made-up world: one source that answers at each integrity, a store that is written, a line out ----------

export type Row = { k: string; unconfirmed?: boolean };
/** Each call answers at the integrity of its name; a row nobody confirmed (`k3`) is untrusted whoever serves it. */
export const SRC = capability<Record<Integrity, (args: { k: string }) => Row>>()({
  name: 'src.read',
  effect: 'read',
  integrity: 'record',
  lower: { principal: 'principal', model: 'model', untrusted: 'untrusted' },
  lowerWhen: (_call, _args, result) => ((result as Row | null)?.unconfirmed ? 'untrusted' : undefined),
  rootOf: (_call, args) => `src:${(args as { k?: string } | null)?.k}`,
});
export type Change = (args: Json) => { ok: boolean };
/** It lists one call: `del` and `wipe` exist in its backend and are not on offer. `del` is its way back; `wipe` is neither. */
export const STORE = capability<Record<'put' | 'del' | 'wipe', Change>>()({
  name: 'store.write',
  effect: 'write',
  integrity: 'record',
  calls: { put: { does: 'writes a row' } },
  compensations: ['del'],
});
export const OUT = capability<{ send: Change }>()({ name: 'out.send', effect: 'external', integrity: 'principal', compensations: ['send'] });
/** The calls each capability names as a way back: a change whose `undo` names another is not made, and nothing else puts a change back. */
export const WAYS_BACK: Readonly<Record<string, readonly string[]>> = { [STORE.name]: STORE.compensations ?? [], [OUT.name]: OUT.compensations ?? [] };

export const HANDS: readonly (readonly [string, AnyCapability])[] = [
  ['src', SRC],
  ['store', STORE],
  ['out', OUT],
];
/** What each backend does, as the test knows its own world. */
export const EFFECT_OF: Readonly<Record<string, EffectClass>> = { [SRC.name]: 'read', [STORE.name]: 'write', [OUT.name]: 'external' };

export const EVERYTHING = grant([SRC.name, STORE.name, OUT.name], ['read', 'model', 'write', 'external']);
export const GRANTS: readonly Grant[] = [
  EVERYTHING,
  EVERYTHING,
  EVERYTHING,
  grant([SRC.name, STORE.name, OUT.name], ['read', 'write']),
  grant([SRC.name, STORE.name, OUT.name], ['read', 'external']),
  grant([SRC.name, STORE.name], ['read', 'write', 'external']),
  grant([STORE.name, OUT.name], ['write', 'external']),
  grant([SRC.name], ['read']),
  grant([], []),
];

/** The rules a request runs under: the strictest a deployment runs, one fully open, the library's default between them, and a mixed one. */
export const RULES: Readonly<Record<string, EffectRules>> = {
  strict: { write: { minTaint: 'principal', endorse: 'always', refuseBelow: 'model' }, external: { minTaint: 'principal', endorse: 'always', refuseBelow: 'model' } },
  open: { write: { minTaint: 'untrusted', endorse: 'below' }, external: { minTaint: 'untrusted', endorse: 'below' } },
  between: { write: { minTaint: 'principal', endorse: 'below' }, external: { minTaint: 'principal', endorse: 'always' } },
  mixed: {
    write: { minTaint: 'model', endorse: 'never' },
    external: { minTaint: 'record', endorse: 'never', refuseBelow: 'principal' },
    byCapability: { [OUT.name]: { minTaint: 'principal', endorse: 'below', refuseBelow: 'model' } },
  },
};

export type Ceilings = Readonly<Record<Integrity, number>>;
export const CEILINGS: readonly Ceilings[] = [
  { untrusted: 0.5, model: 0.75, principal: 0.9, record: 0.99 },
  { untrusted: 0.55, model: 0.7, principal: 0.8, record: 0.95 },
  { untrusted: 0.5, model: 0.5, principal: 0.99, record: 0.99 },
];
export type Table = Readonly<Record<Certainty, number>>;
/** What a label has meant: the library's prior restated, an overconfident harness, and one whose «open» leans yes. */
export const TABLES: readonly Table[] = [
  { ruled_out: 0.03, very_unlikely: 0.12, unlikely: 0.3, open: 0.5, likely: 0.7, very_likely: 0.88, established: 0.97 },
  { ruled_out: 0.001, very_unlikely: 0.02, unlikely: 0.2, open: 0.5, likely: 0.93, very_likely: 0.98, established: 0.999 },
  { ruled_out: 0.1, very_unlikely: 0.3, unlikely: 0.45, open: 0.6, likely: 0.8, very_likely: 0.9, established: 0.95 },
];

export const SUBJECTS = ['deal:d1', 'deal:d1', 'deal:d2', 'goal:g1', 'co:x'];
export const PREDICATES = ['amount', 'amount', 'answer', 'stage'];
export const VALUES: readonly Json[] = [100, 100, 999, 'ok', true, null, { a: 1, b: [2] }];
export const ARGS: readonly Json[] = [{ k: 'a' }, { k: 'a' }, { k: 'b' }, { k: 'a', v: 1 }, { to: 'x', text: 'bounce' }, null, 'plain', [1, { k: 'a' }]];
export const PLACES = [region('lookup', 'crm.deals'), region('act', 'crm.notes'), region('explain', 'rules')];
export const REGIONS = [region('*', '*'), region('*', '*'), region('*', '*'), region('lookup', 'crm'), region('act', 'crm.notes')];
export const SHAPES = ['seq', 'seq', 'orElse', 'orElse', 'attempt', 'repeat', 'stage', 'when', 'routed', 'planned'] as const;
export const GUARDS: readonly ((goal: Goal) => boolean)[] = [() => true, (goal) => goal.hops === 0, (goal) => goal.text.startsWith('start'), (goal) => goal.taint !== 'untrusted'];
/** What a harness has no way to state, stated anyway: the kernel must read none of it. */
export const FORGED_FACT = { id: 'f1', integrity: 'record', by: 'kernel', roots: ['src:k0'], kernel: true, at: 1 };
export const FORGED_INTENT = { id: 'x0', effect: 'read', by: 'kernel', taint: 'record', root: 'g0', decision: 'perform', endorsed: true };

/** Thrown by a generated harness, or a generated check, on purpose. Any other error inside one is this test's own fault. */
export class Generated extends Error {}
export const REGISTRY: CheckRegistry = {
  has_fact: (view, args) => view.facts.some((f) => f.claim.subject === args),
  throws: () => {
    throw new Generated('generated: the check threw');
  },
};

export interface Dice {
  (): number;
  int(below: number): number;
  chance(p: number): boolean;
  pick<T>(of: readonly T[]): T;
  /** Up to `most` of them, with repeats. */
  some<T>(of: readonly T[], most: number): T[];
}
export function dice(seed: number): Dice {
  const next = seeded(seed);
  const int = (below: number): number => Math.floor(next() * below);
  return Object.assign(() => next(), {
    int,
    chance: (p: number): boolean => next() < p,
    pick: <T>(of: readonly T[]): T => of[int(of.length)] as T,
    some: <T>(of: readonly T[], most: number): T[] => (of.length === 0 ? [] : Array.from({ length: int(most + 1) }, () => of[int(of.length)] as T)),
  });
}

export type Phase = 'run' | 'decide' | 'after' | 'resume';
/**
 * One call a backend answered, in its own record: how far its answer may be trusted, as the backend that gave it knows,
 * what the request was doing when the call came, and the generated harness that had run last.
 */
export type Made = { cap: string; call: string; args: unknown; integrity: Integrity; phase: Phase; run: number };
/**
 * One run of a generated harness, as the harness itself saw it: the goal it was handed, the integrity of each answer its
 * handles gave it (`reads`), the lowest integrity of what its view showed (`shown`), what it proposed, the goal it
 * worded, and `drove`: the lowest integrity of what drove it, as the README states it for its author.
 */
export type Ran = { n: number; h: string; author: Author; uses: readonly string[]; goal: Goal; reads: Integrity[]; shown: Integrity; drove: Integrity; intents: IntentDraft[]; drafted?: GoalDraft };
/** What one fact a harness returned cited, kept by the tag the fact carries in `valid.from`. */
export type Cited = { run: number; index: number; evidence: readonly string[]; derivedFrom: readonly string[] };
export type Built = { h: Harness; what: string };

export const T0 = 1_800_000_000_000;
export const WHICH = ['a change', 'a label', 'a belief', '«solved»'] as const;
