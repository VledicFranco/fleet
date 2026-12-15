// Harness library · `topology/`: what a harness has shown it can do, kept apart from what it says. For each harness and
// region the store keeps a count of verified successes and of failures as a Beta distribution; its mean ranks the
// candidates, read with the benefit of the doubt so one early failure does not hand a region to a middling harness for
// good. A declaration sets the prior; outcomes move it. The research behind it: every router that worked estimated competence from outcomes
// (a 3.66x gain from a mismatched to a matched specialist), and none trusted the description alone.
import type { HarnessId } from '../base/index.ts';
import { type Region, regionKey } from './taxonomy.ts';

export interface Beta {
  a: number;
  b: number;
}

/** What a harness that declared a region starts with: a mild vote of confidence, worth two observations. */
export const DECLARED_PRIOR: Beta = { a: 1.5, b: 0.5 };

export const mean = (x: Beta): number => x.a / (x.a + x.b);

/**
 * The estimate read with the benefit of the doubt: its mean plus `z` standard deviations. Few outcomes leave it wide, so
 * a harness that failed once is tried again before a middling one that has run a hundred times keeps the region; many
 * outcomes bring it down to the mean. No chance in it: the same counts give the same number.
 */
export const optimistic = (x: Beta, z = 1): number => {
  const n = x.a + x.b;
  return Math.min(1, mean(x) + z * Math.sqrt((x.a * x.b) / (n * n * (n + 1))));
};

/** How many outcomes stand behind an estimate, beyond its prior. */
export const observations = (x: Beta, prior: Beta = DECLARED_PRIOR): number => Math.max(0, x.a + x.b - prior.a - prior.b);

export type CompetenceTable = Record<string, Beta>;

export interface Competence {
  of(harness: HarnessId, region: Region): Beta;
  /** One outcome in a region: a verified success, or a failure. A hand-off is neither. */
  record(harness: HarnessId, region: Region, success: boolean): void;
  /** A draw from the estimate, for a router that explores (Thompson sampling); `random` answers in [0, 1). */
  sample(harness: HarnessId, region: Region, random: () => number): number;
  snapshot(): CompetenceTable;
}

const keyOf = (harness: HarnessId, region: Region): string => `${harness}|${regionKey(region)}`;

/** A draw from a Beta distribution with small integer-ish parameters: the mean of its order statistics is enough here. */
function drawBeta(x: Beta, random: () => number): number {
  // Gamma draws by the sum of exponentials (shape rounded up), which is exact for integer shapes and close for ours
  const gamma = (shape: number): number => {
    let sum = 0;
    for (let i = 0; i < Math.max(1, Math.round(shape * 2)); i++) sum -= Math.log(Math.max(1e-12, 1 - random()));
    return sum;
  };
  const ga = gamma(x.a);
  const gb = gamma(x.b);
  return ga / (ga + gb);
}

export function competence(from: CompetenceTable = {}, prior: Beta = DECLARED_PRIOR): Competence {
  const table: CompetenceTable = { ...from };
  const of = (harness: HarnessId, region: Region): Beta => table[keyOf(harness, region)] ?? prior;
  return {
    of,
    record(harness, region, success) {
      const now = of(harness, region);
      table[keyOf(harness, region)] = success ? { a: now.a + 1, b: now.b } : { a: now.a, b: now.b + 1 };
    },
    sample: (harness, region, random) => drawBeta(of(harness, region), random),
    snapshot: () => ({ ...table }),
  };
}
