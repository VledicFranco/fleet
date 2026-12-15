// Harness library · `world/`: the log. The world view is not stored: it is what the events below project to
// (project.ts), so any harness may be shown the trace and a retraction is one more line, never an edit. Only code
// appends here: the broker an observation, the kernel what it applied of a harness's operations and what it refused.
// A layer above adds its own event types to the same list (a goal opened, a harness ran): the projection skips what it
// does not know.
import type { FactId, HarnessId } from '../base/index.ts';
import type { Evidence, Integrity } from '../belief/index.ts';
import type { Artifact, Directive, Fact } from './facts.ts';
import type { Refusal } from './ops.ts';

export type WorldEvent =
  | { type: 'evidence'; evidence: Evidence }
  | { type: 'fact'; fact: Fact; supersedes?: FactId }
  | { type: 'invalidated'; fact: FactId; reason: string; by: HarnessId; at: number }
  | { type: 'attached'; fact: FactId; evidence: readonly string[]; roots: readonly string[]; integrity: Integrity; by: HarnessId; at: number }
  | { type: 'artifact'; artifact: Artifact }
  | { type: 'directive'; directive: Directive }
  | { type: 'refused'; op: string; why: Refusal; fact?: FactId; by: HarnessId; at: number };

const WORLD_TYPES = new Set(['evidence', 'fact', 'invalidated', 'attached', 'artifact', 'directive', 'refused']);

/** Any event of a run's log: the world's own, or one a layer above defined. */
export interface AnyEvent {
  readonly type: string;
}

export const isWorldEvent = (e: AnyEvent): e is WorldEvent => WORLD_TYPES.has(e.type);
