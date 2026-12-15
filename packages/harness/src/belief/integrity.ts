// Harness library · `belief/`: where a fact came from, kept apart from how sure its author was. A harness cannot write
// this label: the kernel assigns it from the evidence the fact cites, and a fact derived from others takes the lowest
// label among them. What the system may believe is then the smaller of two numbers: what the label on the fact has
// meant (calibration) and the ceiling its source allows. The research behind it: a confident poisoned memory scored
// 0.96 on content alone, and a ceiling by source took the attack's success to zero in simulation.
import { type Calibration, type Certainty, clampProbability, PRIOR_CALIBRATION } from './certainty.ts';

/**
 * The sources, least trusted first:
 * - `untrusted`: text from outside the boundary (an uploaded document, an inbound message, a web page);
 * - `model`: a model's own statement with no evidence behind it;
 * - `principal`: what the signed-in person said;
 * - `record`: a read of the system of record through a capability, or code computed only from such reads.
 */
export const INTEGRITY = ['untrusted', 'model', 'principal', 'record'] as const;
export type Integrity = (typeof INTEGRITY)[number];

export const isIntegrity = (value: unknown): value is Integrity => typeof value === 'string' && (INTEGRITY as readonly string[]).includes(value);

const levelOf = (label: Integrity): number => INTEGRITY.indexOf(label);

/** The lower of two labels: what a fact built from both may claim. */
export const meet = (a: Integrity, b: Integrity): Integrity => (levelOf(a) <= levelOf(b) ? a : b);

/** The lowest label of a list; `record` for an empty one (the identity of `meet`). */
export const meetAll = (labels: readonly Integrity[]): Integrity => labels.reduce(meet, 'record' as Integrity);

/** Whether `a` is at least as trusted as `b`. */
export const atLeast = (a: Integrity, b: Integrity): boolean => levelOf(a) >= levelOf(b);

/** The most a fact from each source may be believed, whatever its author's label says. */
export type Ceilings = Readonly<Record<Integrity, number>>;

/**
 * The ceilings a deployment starts with. `untrusted` sits at one half on purpose: such a fact can open a question but
 * cannot settle one alone. A deployment that measured its own sources replaces this table.
 */
export const DEFAULT_CEILINGS: Ceilings = { untrusted: 0.5, model: 0.75, principal: 0.9, record: 0.99 };

/** What decides how much a fact is believed: the harness's table and the deployment's ceilings. */
export interface TrustPolicy {
  /** The table for a harness's labels; a harness with none uses the prior. */
  calibrationOf(harness: string): Calibration;
  ceilings: Ceilings;
}

export const defaultTrust = (calibrations: Readonly<Record<string, Calibration>> = {}, ceilings: Ceilings = DEFAULT_CEILINGS): TrustPolicy => ({
  calibrationOf: (harness) => calibrations[harness] ?? PRIOR_CALIBRATION,
  ceilings,
});

/**
 * How much one fact is believed: what its label has meant, no further from one half than its source allows. The
 * ceiling bounds a statement for a claim and a statement against it alike: text nobody vouched for can no more rule a
 * record out than rule its own value in.
 */
export function trustOf(f: { certainty: Certainty; integrity: Integrity; by: string }, policy: TrustPolicy): number {
  const calibrated = policy.calibrationOf(f.by)[f.certainty];
  const ceiling = Math.max(0.5, policy.ceilings[f.integrity]);
  return clampProbability(Math.min(Math.max(calibrated, 1 - ceiling), ceiling));
}
