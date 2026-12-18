// The supervisor's budget as the hub keeps it (V-4, rules/budget.ts decides). What it spent is in its own table
// (store/budget.ts), out of reach of the events' prune: a start is recorded the moment it is allowed (taken back if the
// node refuses it), a studio call when Gemini answers, and every worker started for it by the spawn id the node keeps
// with the session, so a worker stays hers whatever becomes of the task that started it. Its workers are those live
// ones, plus a place for each of its tasks still waiting for a worker, plus spawns in flight. Only the supervisor
// spends; the owner never does.
import crypto from 'node:crypto';
import type { SessionInfo, TaskInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { budgetRefusal, DAY_MS, HOUR_MS, type BudgetSpend, type BudgetUsage, type SupervisorLimits } from '../rules/index.ts';
import type { Db } from '../store/index.ts';

/** A start the supervisor may make: `spawnId` goes to the node; `done` once it answered, `refused` if it refused. */
export interface StartHold { spawnId: string; done(): void; refused(): void }
/** A studio call it may make: `spent` once Gemini answered (it costs from then), `done` either way. */
export interface StudioHold { spent(): void; done(): void }

export class SupervisorBudget {
  /** Spawns (and restarts) of its own the node has not answered yet: each holds a worker's place meanwhile. */
  private flyingWorkers = 0;
  private flyingStudio = 0;

  constructor(
    private readonly limits: SupervisorLimits, private readonly db: Db, private readonly sessions: ReadonlyMap<string, SessionInfo>,
    /** Every online node has reported its sessions: until then the hub cannot count its workers. */
    private readonly allReported: () => boolean, private readonly now = () => Date.now(),
  ) {}

  /** Where the supervisor stands, in flight included. */
  usage(): BudgetUsage {
    const t = this.now();
    const cap = (n: number | undefined) => n ?? null;
    const workers = this.workers();
    return {
      workers: { used: workers.live.size + workers.waiting + this.flyingWorkers, cap: cap(this.limits.workers) },
      startsLastHour: { used: this.db.budget.since('start', new Date(t - HOUR_MS).toISOString()).count, cap: cap(this.limits.startsPerHour) },
      studioLastDay: { used: this.db.budget.since('studio', new Date(t - DAY_MS).toISOString()).count + this.flyingStudio, cap: cap(this.limits.studioPerDay) },
    };
  }

  /**
   * Its live workers (started for it by a spawn, a task or a restart; or working a task of its own) and how many of its
   * tasks still wait for one (each holds a place, so a filing cannot queue workers the cap would refuse).
   */
  workers(): { live: Set<string>; waiting: number; waitingTasks: Set<number> } {
    const live = [...this.sessions.values()].filter((s) => s.role === 'worker' && s.state !== 'exited');
    const keys = this.db.budget.workers(live.flatMap((s) => [`session:${s.id}`, ...(s.spawnId ? [`spawn:${s.spawnId}`] : [])]));
    const mine = new Set(live.filter((s) => keys.has(`session:${s.id}`) || (s.spawnId !== undefined && keys.has(`spawn:${s.spawnId}`))).map((s) => s.id));
    const tasks = this.db.tasks.list({ active: true, limit: 200 }).filter((x) => x.createdBy === 'supervisor');
    const waitingTasks = new Set<number>();
    for (const x of tasks) {
      if (x.sessionId && live.some((s) => s.id === x.sessionId)) mine.add(x.sessionId);
      else waitingTasks.add(x.id);
    }
    return { live: mine, waiting: waitingTasks.size, waitingTasks };
  }

  /**
   * A start of the supervisor's (a spawn, a task filed, or `restart`: a handoff that starts an exited session again),
   * checked and recorded at once so two cannot take the last place; null for anyone else. A spawn's or restart's worker
   * is recorded as its own before the node is asked, so a start the node answers late is still counted.
   */
  start(actor: string, spend: 'spawn' | 'task' | 'restart', sessionId?: string): StartHold | null {
    if (actor !== 'supervisor') return null;
    this.check(spend === 'restart' ? 'spawn' : spend);
    const spawnId = crypto.randomUUID();
    const key = spend === 'restart' ? `session:${sessionId}` : spend === 'spawn' ? `spawn:${spawnId}` : null;
    const id = this.db.budget.spend('start', new Date(this.now()));
    if (key) { this.db.budget.worker(key, new Date(this.now())); this.flyingWorkers++; }
    let open = key !== null;
    const land = () => { if (open) { open = false; this.flyingWorkers--; } };
    return { spawnId, done: land, refused: () => { land(); this.db.budget.unspend(id); if (key && spend !== 'restart') this.db.budget.notWorker(key); } };
  }

  /**
   * The worker of a task the supervisor filed, checked against its workers limit (the task already holds its own place)
   * and recorded as its own; null for the owner's task. Its start was counted when it was filed.
   */
  taskWorker(t: TaskInfo): StartHold | null {
    if (t.createdBy !== 'supervisor') return null;
    this.check('worker', t.id);
    const spawnId = crypto.randomUUID();
    this.db.budget.worker(`spawn:${spawnId}`, new Date(this.now()));
    return { spawnId, done: () => {}, refused: () => this.db.budget.notWorker(`spawn:${spawnId}`) };
  }

  /** A studio call of the supervisor's, held while Gemini works; null for anyone else. */
  studio(actor: string): StudioHold | null {
    if (actor !== 'supervisor') return null;
    this.check('studio');
    this.flyingStudio++;
    let spent = false;
    let open = true;
    return {
      spent: () => { if (!spent) { spent = true; this.db.budget.spend('studio', new Date(this.now())); } },
      done: () => { if (open) { open = false; this.flyingStudio--; } },
    };
  }

  /** Throws the 429 (or 503 while the hub cannot count its workers) for a spend past a limit. */
  private check(spend: BudgetSpend, ownTask?: number): void {
    const l = this.limits;
    const needsWorkers = l.workers !== undefined && spend !== 'studio';
    const needsStarts = l.startsPerHour !== undefined && (spend === 'spawn' || spend === 'task');
    const needsStudio = l.studioPerDay !== undefined && spend === 'studio';
    if (!needsWorkers && !needsStarts && !needsStudio) return;
    if (needsWorkers && !this.allReported()) throw new HttpError(503, "wait until every online computer has reported its sessions: the supervisor's workers cannot be counted yet");
    const u = this.usage();
    // A task's own worker: the task is one of those waiting, so it does not count against itself.
    if (ownTask !== undefined && this.workers().waitingTasks.has(ownTask)) u.workers.used--;
    const t = this.now();
    const refused = budgetRefusal(spend, u, {
      starts: this.db.budget.since('start', new Date(t - HOUR_MS).toISOString()).oldest,
      studio: this.db.budget.since('studio', new Date(t - DAY_MS).toISOString()).oldest,
    });
    if (refused) throw new HttpError(refused.status, refused.error);
  }
}
