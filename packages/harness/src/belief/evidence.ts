// Harness library · `belief/`: what a fact rests on. A piece of evidence is one observation a capability returned during
// a run: which capability and call, the root it goes back to (the record, the document, the catalog version, the model),
// and the integrity of that source. The broker writes it; a harness only cites its id. Two observations of one root are
// one witness, however many harnesses made them.
import type { EvidenceId } from '../base/index.ts';
import type { Integrity } from './integrity.ts';

export interface Evidence {
  id: EvidenceId;
  /** What the observation goes back to, in the capability's own terms: `crm:deal/d-7`, `catalog@3f9c`, `model:claude-haiku-5-5`. */
  root: string;
  integrity: Integrity;
  /** The capability and call that made it: closed words, never arguments or results. */
  source: { capability: string; call: string };
  /** The harness that held the capability when it was observed. */
  by: string;
  at: number;
}

/** The roots a list of evidence goes back to, each once. */
export const rootsOf = (evidence: readonly Evidence[]): string[] => [...new Set(evidence.map((e) => e.root))].sort();
