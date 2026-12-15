// Harness library · `world/`: what a world view holds. A fact is one claim (a subject, a predicate and a value, so code
// can tell two statements of the same thing from two different things), the label its author gave it, and what the
// kernel stamped on it: who wrote it, the evidence and roots it rests on, the facts it was derived from, the integrity
// of its source and the interval it holds for. Beside the facts travel two things a summary tends to lose: artifacts
// (work products, by reference) and directives (constraints, decisions, options ruled out).
import type { EvidenceId, FactId, HarnessId, Json } from '../base/index.ts';
import { stable } from '../base/index.ts';
import type { Certainty, Integrity } from '../belief/index.ts';

/** One statement: «the `predicate` of `subject` is `value`». Two claims with the same subject and predicate are about the same thing. */
export interface Claim {
  subject: string;
  predicate: string;
  value: Json;
}

/** What two claims about the same thing share. */
export const claimKey = (c: { subject: string; predicate: string }): string => stable([c.subject, c.predicate]);

export interface Fact {
  id: FactId;
  claim: Claim;
  /** The author's label, stamped when it finished. */
  certainty: Certainty;
  /** The kernel's label: the lowest integrity among the evidence and the facts this one rests on. */
  integrity: Integrity;
  by: HarnessId;
  evidence: readonly EvidenceId[];
  /** The roots the evidence goes back to (and those of the facts it was derived from), each once. */
  roots: readonly string[];
  derivedFrom: readonly FactId[];
  /** The interval the claim holds for, in epoch ms; no `to` means until something says otherwise. */
  valid: { from: number; to?: number };
  at: number;
}

/** Why a fact is no longer part of the view: replaced, retracted, resting on a fact that was, or past its interval. */
export type FactStatus = 'live' | 'superseded' | 'invalidated' | 'stale' | 'expired';

/** A work product by reference (a file, a draft, a table): the view names it, a capability reads it. */
export interface Artifact {
  kind: string;
  ref: string;
  title?: string;
  by: HarnessId;
  /** At most `model`, and no higher than what drove the harness that named it: a view with a floor above it does not show it. */
  integrity: Integrity;
  at: number;
}

/** A sentence every later harness must read as written: a constraint, a decision taken, or an option ruled out. */
export interface Directive {
  kind: 'constraint' | 'decision' | 'ruled_out';
  text: string;
  by: HarnessId;
  integrity: Integrity;
  at: number;
}
