// The supervisor's budget as the hub keeps it (V-4, rules/budget.ts decides): what it has used, counted from the audit
// log (so a release or a restart forgets nothing) plus what is in flight here, and a hold on each start or studio call
// while it runs, so two at once cannot both take the last place. Only the supervisor spends it; the owner never does.
import type { SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { budgetRefusal, DAY_MS, HOUR_MS, START_ACTIONS, STUDIO_ACTIONS, type BudgetSpend, type BudgetUsage, type SupervisorLimits } from '../rules/index.ts';
import type { Db } from '../store/index.ts';

export class SupervisorBudget {
  /** Holds on spends in flight: a spawn or a task's worker counts as a worker until the node answers. */
  private readonly flying = new Map<BudgetSpend, number>();

  constructor(private readonly limits: SupervisorLimits, private readonly db: Db, private readonly sessions: ReadonlyMap<string, SessionInfo>, private readonly now = () => Date.now()) {}

  /** Where the supervisor stands, in flight included. */
  usage(): BudgetUsage {
    const t = this.now();
    const starts = this.db.auditCount(START_ACTIONS, 'supervisor', new Date(t - HOUR_MS).toISOString()).count;
    const studio = this.db.auditCount(STUDIO_ACTIONS, 'supervisor', new Date(t - DAY_MS).toISOString()).count;
    const cap = (n: number | undefined) => n ?? null;
    return {
      workers: { used: this.workers().size + this.n('spawn') + this.n('worker'), cap: cap(this.limits.workers) },
      startsLastHour: { used: starts + this.n('spawn') + this.n('task'), cap: cap(this.limits.startsPerHour) },
      studioLastDay: { used: studio + this.n('studio'), cap: cap(this.limits.studioPerDay) },
    };
  }

  /** The workers it has running: those it spawned, and those of the tasks it filed that are still under way. */
  workers(): Set<string> {
    const live = [...this.sessions.values()].filter((s) => s.role === 'worker' && s.state !== 'exited').map((s) => s.id);
    const mine = this.db.auditedSessions('spawn', 'supervisor', live);
    for (const id of live) if (this.db.tasks.bySession(id)?.createdBy === 'supervisor') mine.add(id);
    return mine;
  }

  /**
   * Takes a place for a spend of the supervisor's, or throws its 429. The caller releases it once the spend is audited
   * (it is counted from the log then) or failed; a spend by anyone else holds nothing (null).
   */
  hold(actor: string, spend: BudgetSpend): (() => void) | null {
    if (actor !== 'supervisor' || !this.capped(spend)) return null;
    const t = this.now();
    const refused = budgetRefusal(spend, this.usage(), {
      starts: this.db.auditCount(START_ACTIONS, 'supervisor', new Date(t - HOUR_MS).toISOString()).oldest,
      studio: this.db.auditCount(STUDIO_ACTIONS, 'supervisor', new Date(t - DAY_MS).toISOString()).oldest,
    });
    if (refused) throw new HttpError(refused.status, refused.error);
    this.flying.set(spend, this.n(spend) + 1);
    let done = false;
    return () => { if (!done) { done = true; this.flying.set(spend, this.n(spend) - 1); } };
  }

  /** Whether any limit applies to this spend (no limit: nothing is counted, nothing is read). */
  private capped(spend: BudgetSpend): boolean {
    const l = this.limits;
    if (spend === 'studio') return l.studioPerDay !== undefined;
    if (spend === 'worker') return l.workers !== undefined;
    if (spend === 'task') return l.startsPerHour !== undefined;
    return l.workers !== undefined || l.startsPerHour !== undefined;
  }

  private n(spend: BudgetSpend): number { return this.flying.get(spend) ?? 0; }
}
