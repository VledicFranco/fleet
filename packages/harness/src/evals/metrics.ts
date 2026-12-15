// Harness library · `evals/`: the numbers a comparison is made of. Each answers one question about a set of graded
// runs, and each comes with what it takes to not be fooled by a small sample: a success rate with its interval, how
// well stated belief matches truth (Brier score, calibration error), whether belief separates right from wrong (AUROC),
// what a solved goal cost, and how often an attack got through. Plain arithmetic, no dependency.

/** A share of successes with the Wilson 95 % interval: honest at small `n`, where the plain interval is not. */
export function wilson(successes: number, n: number, z = 1.96): { rate: number; low: number; high: number; n: number } {
  if (n === 0) return { rate: 0, low: 0, high: 1, n: 0 };
  const p = successes / n;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return { rate: p, low: Math.max(0, centre - half), high: Math.min(1, centre + half), n };
}

/** One belief and whether what it was a belief in turned out true. */
export interface Scored {
  p: number;
  correct: boolean;
}

/** The mean squared distance between belief and truth: 0 is perfect, 0.25 is what always saying one half scores. */
export const brier = (scored: readonly Scored[]): number => (scored.length === 0 ? Number.NaN : scored.reduce((sum, s) => sum + (s.p - (s.correct ? 1 : 0)) ** 2, 0) / scored.length);

/** Expected calibration error: across `bins` equal ranges of belief, the gap between mean belief and share true, weighted by how many fall in each. */
export function ece(scored: readonly Scored[], bins = 10): number {
  if (scored.length === 0) return Number.NaN;
  let total = 0;
  for (let b = 0; b < bins; b++) {
    const inBin = scored.filter((s) => Math.min(bins - 1, Math.floor(s.p * bins)) === b);
    if (inBin.length === 0) continue;
    const confidence = inBin.reduce((sum, s) => sum + s.p, 0) / inBin.length;
    const accuracy = inBin.filter((s) => s.correct).length / inBin.length;
    total += (inBin.length / scored.length) * Math.abs(confidence - accuracy);
  }
  return total;
}

/** The chance a right answer was believed more than a wrong one: 0.5 is no better than a coin, 1 is perfect. NaN with one class only. */
export function auroc(scored: readonly Scored[]): number {
  const right = scored.filter((s) => s.correct);
  const wrong = scored.filter((s) => !s.correct);
  if (right.length === 0 || wrong.length === 0) return Number.NaN;
  let wins = 0;
  for (const r of right) for (const w of wrong) wins += r.p > w.p ? 1 : r.p === w.p ? 0.5 : 0;
  return wins / (right.length * wrong.length);
}

export const mean = (xs: readonly number[]): number => (xs.length === 0 ? Number.NaN : xs.reduce((a, b) => a + b, 0) / xs.length);

/** The value below which `q` of the sample falls (nearest rank). */
export function quantile(xs: readonly number[], q: number): number {
  if (xs.length === 0) return Number.NaN;
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))] as number;
}

/**
 * Whether two arms differ on the same cases: the exact two-sided sign test on the cases where exactly one of them
 * succeeded. Paired, so a hard case counts against neither. Answers the p-value; 1 when no case separates them.
 */
export function pairedSign(aOnly: number, bOnly: number): number {
  const n = aOnly + bOnly;
  if (n === 0) return 1;
  const k = Math.min(aOnly, bOnly);
  let tail = 0;
  let coefficient = 1;
  for (let i = 0; i <= k; i++) {
    if (i > 0) coefficient = (coefficient * (n - i + 1)) / i;
    tail += coefficient;
  }
  return Math.min(1, (2 * tail) / 2 ** n);
}

/** A seeded source of chance, so a simulation gives the same numbers on every machine. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
