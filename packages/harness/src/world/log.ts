// Harness library · `world/`: one reading of the log, shared by what applies operations and what projects a view. It
// answers three questions: which observations exist, what each fact is now (after any evidence attached to it), and
// whether it still stands. A fact stops standing when it is replaced or retracted, when a fact it was derived from
// stopped standing (so a retraction propagates), or when its interval ended.
import type { EvidenceId, FactId } from '../base/index.ts';
import type { Evidence } from '../belief/index.ts';
import { meet } from '../belief/index.ts';
import { type AnyEvent, isWorldEvent } from './events.ts';
import type { Artifact, Directive, Fact, FactStatus } from './facts.ts';

export interface LogReading {
  evidence: Map<EvidenceId, Evidence>;
  /** Every fact ever written, as it is now, in the order written. */
  facts: Map<FactId, Fact>;
  status: Map<FactId, FactStatus>;
  artifacts: Artifact[];
  directives: Directive[];
  /** Operations the kernel did not apply as written, by fact where one was named. */
  refused: number;
}

/** What the log says at `now` (epoch ms). Without `now`, no fact has expired. */
export function readLog(log: readonly AnyEvent[], now?: number): LogReading {
  const evidence = new Map<EvidenceId, Evidence>();
  const facts = new Map<FactId, Fact>();
  const base = new Map<FactId, FactStatus>();
  const artifacts: Artifact[] = [];
  const directives: Directive[] = [];
  let refused = 0;
  for (const e of log) {
    if (!isWorldEvent(e)) continue;
    switch (e.type) {
      case 'evidence':
        evidence.set(e.evidence.id, e.evidence);
        break;
      case 'fact':
        facts.set(e.fact.id, e.fact);
        base.set(e.fact.id, 'live');
        if (e.supersedes && base.get(e.supersedes) === 'live') base.set(e.supersedes, 'superseded');
        break;
      case 'invalidated':
        if (base.get(e.fact) === 'live') base.set(e.fact, 'invalidated');
        break;
      case 'attached': {
        const f = facts.get(e.fact);
        if (f) {
          facts.set(e.fact, {
            ...f,
            evidence: [...new Set([...f.evidence, ...e.evidence])],
            roots: [...new Set([...f.roots, ...e.roots])].sort(),
            integrity: meet(f.integrity, e.integrity),
          });
        }
        break;
      }
      case 'artifact':
        artifacts.push(e.artifact);
        break;
      case 'directive':
        directives.push(e.directive);
        break;
      case 'refused':
        refused += 1;
        break;
    }
  }
  // a fact is written after the facts it was derived from, so one pass in order settles what is stale
  const status = new Map<FactId, FactStatus>();
  for (const [id, f] of facts) {
    const own = base.get(id) ?? 'live';
    if (own !== 'live') status.set(id, own);
    else if (f.derivedFrom.some((d) => status.get(d) !== undefined && status.get(d) !== 'live')) status.set(id, 'stale');
    else if (now !== undefined && f.valid.to !== undefined && f.valid.to < now) status.set(id, 'expired');
    else status.set(id, 'live');
  }
  return { evidence, facts, status, artifacts, directives, refused };
}
