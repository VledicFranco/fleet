// Harness library · `base/`: names for the things a run refers to. Each is a plain string with a prefix that says what it
// is (`f12` a fact, `e3` a piece of evidence, `g2` a goal), handed out by a counter the run owns, so two runs of the same
// inputs give the same ids and a trace can be compared line by line. Nothing here reads a clock or a random source.

export type FactId = string;
export type EvidenceId = string;
export type GoalId = string;
export type HarnessId = string;
export type EffectId = string;

export type IdKind = 'f' | 'e' | 'g' | 'x';

/** The next id of each kind. A run threads one counter through everything it creates. */
export interface Ids {
  next(kind: IdKind): string;
  /** How many of each kind were handed out: what a resumed run starts from. */
  snapshot(): Readonly<Record<IdKind, number>>;
}

export function ids(from: Partial<Record<IdKind, number>> = {}): Ids {
  const counts: Record<IdKind, number> = { f: from.f ?? 0, e: from.e ?? 0, g: from.g ?? 0, x: from.x ?? 0 };
  return {
    next(kind) {
      counts[kind] += 1;
      return `${kind}${counts[kind]}`;
    },
    snapshot: () => ({ ...counts }),
  };
}

/** A closed word for logs and keys: lower-case letters, digits, `_`, `-`, `.` and `/`, at most 64 characters. */
export const isWord = (text: string): boolean => /^[a-z0-9][a-z0-9_./-]{0,63}$/.test(text);
