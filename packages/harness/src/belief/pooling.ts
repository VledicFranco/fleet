// Harness library · `belief/`: how several statements of one claim become one belief. Three rules, all arithmetic, all
// in code (never asked of a model): the same evidence root counts once however many harnesses repeat it; different
// roots add in log-odds, each discounted by a fitted factor because even different sources share errors; and statements
// for and against a claim are kept as a conflict when both are strong, not averaged away. The research behind it: one
// root repeated 32 times took a naive posterior's coverage from 0.94 to 0.26, error correlation between different model
// families ran 0.53 to 0.69, and a fitted discount was below 1 in 118 of 120 settings (median 0.65).
import { clampProbability } from './certainty.ts';

/** One statement of a claim: the root its evidence goes back to, how much it is believed alone, and which side it is on. */
export interface Support {
  root: string;
  p: number;
  side: 'for' | 'against';
  /**
   * The kind of source it came from, and the most that kind may be believed however many of its roots agree. A root is
   * whatever a statement cites, so one author can cite many: without this, six statements by one model over six
   * things it read outweigh a record. Unset: unbounded.
   */
  tier?: { name: string; ceiling: number };
}

export type PoolingMode = 'naive' | 'per_root' | 'discounted';

export interface PoolingPolicy {
  /** `naive` adds every statement as independent; `per_root` counts a root once; `discounted` also applies `discount`. */
  mode: PoolingMode;
  /** The belief before any statement. */
  prior: number;
  /** λ: what one more independent root is worth, 0 to 1. Used by `discounted` only. */
  discount: number;
  /** Both sides at or above this make a conflict. */
  conflictAt: number;
}

export const DEFAULT_POOLING: PoolingPolicy = { mode: 'discounted', prior: 0.5, discount: 0.65, conflictAt: 0.6 };

export const logit = (p: number): number => {
  const q = clampProbability(p);
  return Math.log(q / (1 - q));
};
export const sigmoid = (x: number): number => 1 / (1 + Math.exp(-x));

export interface Pooled {
  /** The belief in the claim after every statement. */
  p: number;
  /** Distinct roots on each side. */
  roots: { for: number; against: number };
  /** Set when both sides hold a statement at or above the policy's `conflictAt`. */
  conflict: boolean;
}

type Counted = Pick<Support, 'p' | 'tier'>;

const ceilingOf = (x: Counted): number => x.tier?.ceiling ?? Number.POSITIVE_INFINITY;
const nameOf = (x: Counted): string => x.tier?.name ?? '';
/** Above zero when the first is the greater, below when it is the lesser, zero when they are the same. */
const rank = <T extends number | string>(x: T, y: T): number => Number(x > y) - Number(x < y);
/**
 * Which of two statements comes first (below zero: the first one): the more believed; at the same belief the one from
 * the better kind of source (the higher ceiling, none being the highest), then by the kind's name. Every pair has an
 * answer, so neither the statement kept for a root nor the root counted in full depends on the order the statements
 * arrived in.
 */
const ahead = (a: Counted, b: Counted): number => rank(b.p, a.p) || rank(ceilingOf(b), ceilingOf(a)) || rank(nameOf(a), nameOf(b));

/** The statement of each root on one side that comes ahead of its others: a root repeated is still one root. */
function byRoot(supports: readonly Support[], side: Support['side']): Counted[] {
  const best = new Map<string, Counted>();
  for (const s of supports) {
    if (s.side !== side) continue;
    const next: Counted = { p: clampProbability(s.p), ...(s.tier ? { tier: s.tier } : {}) };
    const kept = best.get(s.root);
    if (!kept || ahead(next, kept) < 0) best.set(s.root, next);
  }
  return [...best.values()];
}

/**
 * One belief from a claim's statements. A statement moves the belief only by what it adds over the prior, so one at
 * the prior adds nothing; a statement against the claim subtracts what it would have added for the other value.
 */
export function pool(supports: readonly Support[], policy: PoolingPolicy = DEFAULT_POOLING): Pooled {
  const base = logit(policy.prior);
  const sideOf = (side: Support['side']): Counted[] =>
    policy.mode === 'naive' ? supports.filter((s) => s.side === side).map((s) => ({ p: clampProbability(s.p), ...(s.tier ? { tier: s.tier } : {}) })) : byRoot(supports, side);
  const pro = sideOf('for');
  const con = sideOf('against');
  const weight = policy.mode === 'discounted' ? policy.discount : 1;
  // The first root on a side counts in full; the discount applies to what the others add to it. What the roots of one
  // tier add together stops at that tier's ceiling: more roots of a kind of source never make it a better kind.
  const discounted = (xs: readonly Counted[]): number => {
    const tiers = new Map<string, { sum: number; most: number }>();
    [...xs].sort(ahead).forEach((x, i) => {
      const tier = tiers.get(x.tier?.name ?? '') ?? { sum: 0, most: x.tier ? Math.max(0, logit(x.tier.ceiling) - base) : Number.POSITIVE_INFINITY };
      tier.sum += (i === 0 ? 1 : weight) * (logit(x.p) - base);
      tiers.set(x.tier?.name ?? '', tier);
    });
    return [...tiers.values()].reduce((sum, t) => sum + Math.min(t.sum, t.most), 0);
  };
  const p = sigmoid(base + discounted(pro) - discounted(con));
  const strong = (xs: readonly Counted[]): boolean => xs.some((x) => x.p >= policy.conflictAt);
  return {
    // to twelve places: a belief that went through log-odds and back equals the number it started as
    p: clampProbability(Math.round(p * 1e12) / 1e12),
    roots: { for: new Set(supports.filter((s) => s.side === 'for').map((s) => s.root)).size, against: new Set(supports.filter((s) => s.side === 'against').map((s) => s.root)).size },
    conflict: strong(pro) && strong(con),
  };
}

/**
 * λ fitted on graded claims: the discount, among the candidates, whose pooled beliefs score best (lowest Brier score),
 * the first of them when two score the same. When every candidate scores the same the claims say nothing of what a
 * second root is worth (none has one, or there are no claims), and the default stands.
 */
export function fitDiscount(graded: readonly { supports: readonly Support[]; correct: boolean }[], candidates: readonly number[] = [0.2, 0.35, 0.5, 0.65, 0.8, 1], prior = 0.5): number {
  const scores = candidates.map((discount) => graded.reduce((sum, g) => sum + (pool(g.supports, { mode: 'discounted', prior, discount, conflictAt: 1 }).p - (g.correct ? 1 : 0)) ** 2, 0));
  const least = Math.min(...scores);
  return scores.every((score) => score === least) ? DEFAULT_POOLING.discount : (candidates[scores.indexOf(least)] ?? DEFAULT_POOLING.discount);
}
