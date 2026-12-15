// Harness library · `goal/`: how a run ends, as a closed union. Three ends, and code can tell them apart: the goal is
// solved; something remains (with the goal that remains and a reason from a closed list, so «not my field» is not read
// as «I failed»); or the run waits for something outside it (a person's endorsement, an answer, a time). A harness
// states a claim; the kernel answers the outcome, and only it writes `verified`. The research behind it: every
// framework that scales has the third state, and a hand-off with no stated reason is where the lost task hides.
import type { EffectId } from '../base/index.ts';
import type { Goal, GoalDraft } from './goal.ts';

/**
 * Why something remains.
 * A harness's own: `out_of_scope` (not its field: send it on), `partial` (it did part), `blocked` (something it needs is
 * missing), `failed` (it tried and could not).
 * The kernel's findings, which a harness that ran another passes on as they came: `unverified` (it said solved and the goal's test says no), `budget`, `hop_limit`, `loop`, `no_harness`
 * (nobody on the map takes it), `not_authorized` (the grant lacks what the harness must have; or, with the note
 * `effect_refused`, the rule refused a change proposed in the run, and with `step_not_authorized`, a step found only
 * harnesses the request may not use), `protected` (its operations broke a protected condition), `crashed` (it threw).
 */
export const REASONS = ['out_of_scope', 'partial', 'blocked', 'failed', 'unverified', 'budget', 'hop_limit', 'loop', 'no_harness', 'not_authorized', 'protected', 'crashed'] as const;
export type Reason = (typeof REASONS)[number];

export interface Awaiting {
  kind: 'endorsement' | 'input' | 'time';
  /** One sentence for whoever is awaited. */
  what: string;
  /** The intents held, when it is an endorsement that is awaited. */
  intents?: readonly EffectId[];
}

/** What a harness says of its own run. */
export type Claim = { status: 'solved'; note?: string } | { status: 'residual'; reason: Reason; goal?: GoalDraft | Goal; note?: string } | { status: 'suspended'; awaiting: Awaiting; note?: string };

/** What the kernel answers for a run. */
export type Outcome =
  | { status: 'solved' /** Whether the goal's own test passed; false when the goal has none. */; verified: boolean; note?: string }
  | { status: 'residual'; reason: Reason; goal: Goal; note?: string }
  | { status: 'suspended'; awaiting: Awaiting; goal: Goal; note?: string };

/** The claims as a harness writes them. */
export const solved = (note?: string): Claim => ({ status: 'solved', ...(note ? { note } : {}) });
export const residual = (reason: Reason, goal?: GoalDraft | Goal, note?: string): Claim => ({ status: 'residual', reason, ...(goal ? { goal } : {}), ...(note ? { note } : {}) });
export const suspended = (awaiting: Awaiting, note?: string): Claim => ({ status: 'suspended', awaiting, ...(note ? { note } : {}) });

/** An outcome, passed on by a harness that ran another: what the inner run answered is what this one claims. */
export const passOn = (outcome: Outcome): Claim => {
  if (outcome.status === 'solved') return { status: 'solved', ...(outcome.note ? { note: outcome.note } : {}) };
  if (outcome.status === 'suspended') return { status: 'suspended', awaiting: outcome.awaiting, ...(outcome.note ? { note: outcome.note } : {}) };
  return { status: 'residual', reason: outcome.reason, goal: outcome.goal, ...(outcome.note ? { note: outcome.note } : {}) };
};

/** Whether a reason means the harness did not do the work, as against the work not being its own. */
export const isFailure = (reason: Reason): boolean => reason === 'failed' || reason === 'unverified' || reason === 'protected' || reason === 'crashed';
