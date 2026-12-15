// Harness library · `world/`: a condition on the world view, written as data. A goal's «done» and a protected condition
// are both one of these, so code that did not do the work can test them, a trace can store them and a policy can be
// read without running anything. The closed forms cover what the kernel itself needs; `custom` names a predicate the
// deployment registered, for a business's own tests.
import type { Json } from '../base/index.ts';
import { sameJson } from '../base/index.ts';
import type { WorldView } from './project.ts';

export type Check =
  | { check: 'believed'; subject: string; predicate: string; atLeast?: number; value?: Json }
  | { check: 'no_conflict'; subject?: string }
  | { check: 'artifact'; kind: string }
  | { check: 'all'; of: readonly Check[] }
  | { check: 'any'; of: readonly Check[] }
  | { check: 'not'; of: Check }
  | { check: 'custom'; name: string; args?: Json };

/** A deployment's own predicates, by name. One that is not registered fails: an unknown condition is never a pass. */
export type CheckRegistry = Readonly<Record<string, (view: WorldView, args: Json | undefined) => boolean>>;

/** How sure «believed» asks the view to be when the check does not say. */
export const BELIEVED_AT = 0.7;

export function holds(check: Check, view: WorldView, registry: CheckRegistry = {}): boolean {
  switch (check.check) {
    case 'believed': {
      const b = view.belief(check.subject, check.predicate);
      if (!b || b.p < (check.atLeast ?? BELIEVED_AT)) return false;
      return check.value === undefined || sameJson(b.value, check.value);
    }
    case 'no_conflict':
      return !view.conflicts.some((b) => check.subject === undefined || b.subject === check.subject);
    case 'artifact':
      return view.artifacts.some((a) => a.kind === check.kind);
    case 'all':
      return check.of.every((c) => holds(c, view, registry));
    case 'any':
      return check.of.some((c) => holds(c, view, registry));
    case 'not':
      return !holds(check.of, view, registry);
    case 'custom': {
      const fn = registry[check.name];
      return fn ? fn(view, check.args) === true : false;
    }
  }
}

/** The checks as a goal's author writes them. */
export const believed = (subject: string, predicate: string, opts: { atLeast?: number; value?: Json } = {}): Check => ({ check: 'believed', subject, predicate, ...opts });
export const allOf = (...of: Check[]): Check => ({ check: 'all', of });
export const anyOf = (...of: Check[]): Check => ({ check: 'any', of });
export const noConflict = (subject?: string): Check => ({ check: 'no_conflict', ...(subject ? { subject } : {}) });
