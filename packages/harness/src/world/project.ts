// Harness library · `world/`: the world view, computed. It is a projection of the log at a moment: the facts that still
// stand, one belief per thing claimed (pooled in code from every standing statement of it, a shared root counted once),
// the conflicts kept as conflicts, and the artifacts and directives as written. A harness reads this; it never writes it.
import type { FactId, Json } from '../base/index.ts';
import { stable } from '../base/index.ts';
import { atLeast, DEFAULT_POOLING, defaultTrust, type Evidence, type Integrity, meet, pool, type PoolingPolicy, type Support, type TrustPolicy, trustOf } from '../belief/index.ts';
import type { AnyEvent } from './events.ts';
import { type Artifact, claimKey, type Directive, type Fact, type FactStatus } from './facts.ts';
import { readLog } from './log.ts';

/** One value some standing fact gives a claim, and how much the pooled statements believe it. */
export interface Candidate {
  value: Json;
  p: number;
  facts: readonly FactId[];
}

/** What the view believes about one thing: the best-supported value first. */
export interface Belief {
  subject: string;
  predicate: string;
  value: Json;
  p: number;
  candidates: readonly Candidate[];
  /** Strong statements on both sides: a person or a better source has to settle it. */
  conflict: boolean;
  /** Distinct evidence roots behind the leading value. */
  roots: number;
}

export interface WorldView {
  at: number;
  facts: readonly Fact[];
  beliefs: readonly Belief[];
  conflicts: readonly Belief[];
  artifacts: readonly Artifact[];
  directives: readonly Directive[];
  /** Any fact ever written, by id, and whether it stands. */
  fact(id: FactId): Fact | undefined;
  status(id: FactId): FactStatus | undefined;
  evidence(id: string): Evidence | undefined;
  /** The belief about one thing, if any fact states it. */
  belief(subject: string, predicate: string): Belief | undefined;
  /** How many operations the kernel refused to apply as written. */
  refused: number;
  /** Standing facts left out of this view because their integrity is under its floor. */
  withheld: number;
  /** The lowest integrity among the facts, directives and artifacts this view shows; `record` when it shows none. */
  lowest: Integrity;
}

export interface ViewPolicy {
  trust: TrustPolicy;
  pooling: PoolingPolicy;
  /** The lowest integrity shown: facts and directives under it are withheld, by id too. Unset: everything. */
  floor?: Integrity;
}

export const DEFAULT_VIEW_POLICY: ViewPolicy = { trust: defaultTrust(), pooling: DEFAULT_POOLING };

/**
 * Which facts are one witness: two facts that share an evidence root are, and so are two facts each sharing a root with
 * a third. Each group gets one name, so pooling counts it once whichever side its facts are on.
 */
function witnesses(facts: readonly Fact[]): Map<FactId, string> {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== undefined && parent.get(r) !== r) r = parent.get(r) as string;
    parent.set(x, r);
    return r;
  };
  for (const f of facts) {
    const [first, ...rest] = f.roots;
    if (first === undefined) continue;
    if (!parent.has(first)) parent.set(first, first);
    for (const r of rest) {
      if (!parent.has(r)) parent.set(r, r);
      parent.set(find(r), find(first));
    }
  }
  const out = new Map<FactId, string>();
  for (const f of facts) out.set(f.id, f.roots[0] === undefined ? `fact:${f.id}` : find(f.roots[0]));
  return out;
}

export function project(log: readonly AnyEvent[], at: number, policy: ViewPolicy = DEFAULT_VIEW_POLICY): WorldView {
  const reading = readLog(log, at);
  const visible = (integrity: Integrity): boolean => policy.floor === undefined || atLeast(integrity, policy.floor);
  const standing = [...reading.facts.values()].filter((f) => reading.status.get(f.id) === 'live');
  const live = standing.filter((f) => visible(f.integrity));
  const directives = reading.directives.filter((d) => visible(d.integrity));
  const artifacts = reading.artifacts.filter((a) => visible(a.integrity));

  const groups = new Map<string, Fact[]>();
  for (const f of live) {
    const key = claimKey(f.claim);
    const list = groups.get(key);
    if (list) list.push(f);
    else groups.set(key, [f]);
  }

  const beliefs: Belief[] = [];
  for (const facts of groups.values()) {
    const witness = witnesses(facts);
    const values = new Map<string, { value: Json; facts: Fact[] }>();
    for (const f of facts) {
      const k = stable(f.claim.value);
      const v = values.get(k);
      if (v) v.facts.push(f);
      else values.set(k, { value: f.claim.value, facts: [f] });
    }
    const scored: (Candidate & { conflict: boolean; roots: number })[] = [];
    for (const [k, v] of values) {
      // the most any statement on each side could be believed, by where it came from: 0 while that side has none
      const best = { for: 0, against: 0 };
      const supports: Support[] = facts.flatMap((f) => {
        const trust = trustOf(f, policy.trust);
        const same = stable(f.claim.value) === k;
        // A fact that states this value speaks for it, or against it when its label is below one half. A fact that
        // believes another value speaks against this one. A fact that doubts another value says nothing about this
        // one: «not 999» is not «100».
        if (!same && trust < 0.5) return [];
        const side: Support['side'] = same && trust >= 0.5 ? 'for' : 'against';
        const p = trust >= 0.5 ? trust : 1 - trust;
        const ceiling = Math.max(0.5, policy.trust.ceilings[f.integrity]);
        // a statement that adds nothing («open») lends its source's ceiling to nobody
        if (p > policy.pooling.prior) best[side] = Math.max(best[side], ceiling);
        return [{ root: witness.get(f.id) ?? f.id, p, side, tier: { name: f.integrity, ceiling } }];
      });
      // Pooling adds what different roots say, and a root is whatever a fact cites: a model that restates one claim
      // over six things it read has six roots and still one author. So what one kind of source adds stops at that
      // kind's ceiling (the tier above), and the sum is bounded as each statement is: no number of statements lifts a
      // belief above the ceiling of the best integrity that speaks for it, or sinks it further than the best against.
      const pooled = pool(supports, policy.pooling);
      const p = Math.min(Math.max(pooled.p, best.against === 0 ? 0 : 1 - best.against), best.for === 0 ? 1 : best.for);
      scored.push({ value: v.value, p, facts: v.facts.map((f) => f.id), conflict: pooled.conflict, roots: pooled.roots.for });
    }
    scored.sort((a, b) => b.p - a.p);
    const top = scored[0];
    const first = facts[0];
    if (!top || !first) continue;
    const candidates: Candidate[] = scored.map((c) => ({ value: c.value, p: c.p, facts: c.facts }));
    beliefs.push({ subject: first.claim.subject, predicate: first.claim.predicate, value: top.value, p: top.p, candidates, conflict: top.conflict, roots: top.roots });
  }

  const byKey = new Map(beliefs.map((b) => [claimKey(b), b]));
  return {
    at,
    facts: live,
    beliefs,
    conflicts: beliefs.filter((b) => b.conflict),
    artifacts,
    directives,
    fact: (id) => {
      const f = reading.facts.get(id);
      return f && visible(f.integrity) ? f : undefined;
    },
    status: (id) => (reading.facts.get(id) && visible((reading.facts.get(id) as Fact).integrity) ? reading.status.get(id) : undefined),
    evidence: (id) => reading.evidence.get(id),
    belief: (subject, predicate) => byKey.get(claimKey({ subject, predicate })),
    refused: reading.refused,
    withheld: standing.length - live.length,
    lowest: [...live.map((f) => f.integrity), ...directives.map((d) => d.integrity), ...artifacts.map((a) => a.integrity)].reduce(meet, 'record' as Integrity),
  };
}
