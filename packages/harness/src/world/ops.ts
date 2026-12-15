// Harness library · `world/`: what a harness may ask of the world view. It never returns a new view: it returns
// operations, and code applies them (apply.ts). An operation carries only what the harness knows (the claim, its label,
// the ids of the evidence it read); everything the kernel must vouch for (the id, the integrity, the roots, the time)
// is absent from the type, so a harness cannot write it. The research behind it: with dependencies recorded, facts
// acted on after their support failed fell from 62 % to 0.3 %.
import { beginsWithWord, type EvidenceId, type FactId } from '../base/index.ts';
import type { Certainty } from '../belief/index.ts';
import type { Claim } from './facts.ts';

export interface FactDraft {
  claim: Claim;
  certainty: Certainty;
  /** The observations this rests on, by the ids the broker gave. None: a statement with nothing behind it. */
  evidence?: readonly EvidenceId[];
  /** The facts this was worked out from: retracting one of them makes this one stale. */
  derivedFrom?: readonly FactId[];
  valid?: { from?: number; to?: number };
}

export type Op =
  | ({ op: 'add' } & FactDraft)
  | ({ op: 'supersede'; fact: FactId } & FactDraft)
  | { op: 'invalidate'; fact: FactId; reason: string; evidence?: readonly EvidenceId[] }
  | { op: 'attach'; fact: FactId; evidence: readonly EvidenceId[] }
  | { op: 'artifact'; kind: string; ref: string; title?: string }
  | { op: 'directive'; kind: 'constraint' | 'decision' | 'ruled_out'; text: string };

/** The operations as a harness writes them. */
export const add = (draft: FactDraft): Op => ({ op: 'add', ...draft });
export const supersede = (fact: FactId, draft: FactDraft): Op => ({ op: 'supersede', fact, ...draft });
export const invalidate = (fact: FactId, reason: string, evidence?: readonly EvidenceId[]): Op => ({ op: 'invalidate', fact, reason, ...(evidence ? { evidence } : {}) });
export const attach = (fact: FactId, evidence: readonly EvidenceId[]): Op => ({ op: 'attach', fact, evidence });
export const artifact = (kind: string, ref: string, title?: string): Op => ({ op: 'artifact', kind, ref, ...(title ? { title } : {}) });
export const directive = (kind: 'constraint' | 'decision' | 'ruled_out', text: string): Op => ({ op: 'directive', kind, text });

/** Why the kernel did not apply an operation as written. Closed words: a trace and a count carry them. */
export const REFUSALS = ['unknown_evidence', 'unknown_fact', 'not_live', 'lower_integrity', 'malformed', 'reserved'] as const;

/**
 * The subjects only the kernel writes about: what it performed (`effect:<id>`). A harness's fact about one is refused
 * however it spells it (spaces, capitals, full width, characters that print as nothing, the look-alike letters
 * `beginsWithWord` knows, any sign for the colon): what would read as the kernel's line once shown is refused.
 */
export const isReservedSubject = (subject: string): boolean => beginsWithWord(subject, 'effect');
export type Refusal = (typeof REFUSALS)[number];
