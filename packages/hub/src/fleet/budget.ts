// The supervisor's budget as the hub keeps it (V-4, rules/budget.ts decides). What it spent is in its own table
// (store/budget.ts), out of reach of the events' prune: a start is recorded the moment it is allowed (taken back if it
// never happened), a studio call the moment it is sent to Gemini (taken back only if Gemini billed nothing), and every
// worker started for it by the spawn id the node keeps with the session, so a worker stays hers whatever becomes of the
// task that started it. Its workers are those live ones (on a node this hub has not heard from since it started, as
// last recorded), plus a place for each of its tasks waiting for a worker, plus starts in flight. Only the supervisor
// spends; the owner never does.
import crypto from 'node:crypto';
import type { SessionInfo, TaskInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { budgetRefusal, DAY_MS, HOUR_MS, type BudgetSpend, type BudgetUsage, type SupervisorLimits } from '../rules/index.ts';
import type { Db } from '../store/index.ts';

/** A start the supervisor may make: `spawnId` goes to the node; `done` once it answered, `refused` if it never happened. */
export interface StartHold { spawnId: string; done(): void; refused(): void }
/** A studio call it may make: `sent` as it goes to Gemini (it costs from then), `refund` if Gemini billed nothing, `done` either way. */
export interface StudioHold { sent(): void; refund(): void; done(): void }

/** Task statuses that wait for a worker of their own: queued, or claimed while the node starts one. */
const WAITING = new Set(['queued', 'working']);

const keysOf = (s: SessionInfo) => [`session:${s.id}`, ...(s.spawnId ? [`spawn:${s.spawnId}`] : [])];

export class SupervisorBudget {
  /** Starts of its own (spawns, filings, restarts) not settled yet: each holds a worker's place meanwhile. */
  private flyingWorkers = 0;
  private flyingStudio = 0;
  /** Nodes whose sessions this hub knows from their own inventory: the others are counted as last recorded. */
  private readonly heard = new Set<string>();

  constructor(
    private readonly limits: SupervisorLimits, private readonly db: Db, private readonly sessions: ReadonlyMap<string, SessionInfo>,
    /** Every online node has reported its sessions: until then the hub cannot count its workers. */
    private readonly allReported: () => boolean, private readonly now = () => Date.now(),
  ) {}

  /** A node's inventory arrived: its sessions are known from it now (each is seen as the hub records it). */
  inventory(nodeId: string): void { this.heard.add(nodeId); this.db.budget.nodeReported(nodeId); }

  /** A session as its node reported it: where her worker runs and whether it is live is recorded. */
  seen(s: SessionInfo): void {
    if (s.role === 'worker') this.db.budget.seen(keysOf(s), s.nodeId, s.id, s.state !== 'exited', new Date(this.now()));
  }

  /** A session its node removed. */
  gone(sessionId: string): void { this.db.budget.gone(sessionId); }

  /** Where the supervisor stands, in flight included. */
  usage(): BudgetUsage {
    const t = this.now();
    const cap = (n: number | undefined) => n ?? null;
    const workers = this.workers();
    return {
      workers: { used: workers.live.size + workers.waiting + this.flyingWorkers, cap: cap(this.limits.workers) },
      startsLastHour: { used: this.db.budget.since('start', new Date(t - HOUR_MS).toISOString()).count, cap: cap(this.limits.startsPerHour) },
      studioLastDay: { used: this.db.budget.since('studio', new Date(t - DAY_MS).toISOString()).count, cap: cap(this.limits.studioPerDay) },
    };
  }

  /**
   * Its live workers (started for it by a spawn, a task or a restart; or working a task of its own), those on nodes not
   * heard from yet as last recorded, and how many of its tasks wait for one (each holds a place).
   */
  workers(): { live: Set<string>; waiting: number; waitingTasks: Set<number> } {
    const live = [...this.sessions.values()].filter((s) => s.role === 'worker' && s.state !== 'exited' && this.heard.has(s.nodeId));
    const keys = this.db.budget.workers(live.flatMap(keysOf));
    const mine = new Set(live.filter((s) => keysOf(s).some((k) => keys.has(k))).map((s) => s.id));
    for (const r of this.db.budget.liveElsewhere(this.heard)) mine.add(r.sessionId);
    const waitingTasks = new Set<number>();
    for (const x of this.db.tasks.list({ active: true, limit: 200 })) {
      if (x.createdBy !== 'supervisor') continue;
      const s = x.sessionId ? this.sessions.get(x.sessionId) : undefined;
      if (s && s.state !== 'exited') mine.add(s.id);
      else if (WAITING.has(x.status)) waitingTasks.add(x.id);
    }
    return { live: mine, waiting: waitingTasks.size, waitingTasks };
  }

  /**
   * A start of the supervisor's (a spawn, a task filed, or `restart`: a handoff that starts an exited session again),
   * checked and recorded at once so two cannot take the last place; null for anyone else. It holds a worker's place
   * until settled; a spawn's or restart's worker is recorded as its own before the node is asked, so a start the node
   * answers late is still counted.
   */
  start(actor: string, spend: 'spawn' | 'task' | 'restart', sessionId?: string): StartHold | null {
    if (actor !== 'supervisor') return null;
    this.check(spend === 'restart' ? 'spawn' : spend);
    const spawnId = crypto.randomUUID();
    const key = spend === 'restart' ? `session:${sessionId}` : spend === 'spawn' ? `spawn:${spawnId}` : null;
    const id = this.db.budget.spend('start', new Date(this.now()));
    const fresh = key ? this.db.budget.worker(key, new Date(this.now())) : false;
    this.flyingWorkers++;
    let open = true;
    const land = () => { if (open) { open = false; this.flyingWorkers--; return true; } return false; };
    return {
      spawnId,
      done: () => { land(); },
      // Taken back once: the start, and its worker if this start recorded it (a session already hers stays hers).
      refused: () => { if (land()) { this.db.budget.unspend(id); if (key && fresh) this.db.budget.notWorker(key); } },
    };
  }

  /**
   * The worker of a task the supervisor filed, checked against its workers limit (the task already holds its own place)
   * and recorded as its own; its spawn id, or null for the owner's task. Its start was counted when it was filed.
   */
  taskWorker(t: TaskInfo): string | null {
    if (t.createdBy !== 'supervisor') return null;
    this.check('worker', t.id);
    const spawnId = crypto.randomUUID();
    this.db.budget.worker(`spawn:${spawnId}`, new Date(this.now()));
    return spawnId;
  }

  /** A studio call of the supervisor's, held while Gemini works; null for anyone else. */
  studio(actor: string): StudioHold | null {
    if (actor !== 'supervisor') return null;
    this.check('studio');
    // Until it is sent (and recorded), it holds its place here.
    this.flyingStudio++;
    let id: number | null = null;
    let waiting = true;
    const settle = () => { if (waiting) { waiting = false; this.flyingStudio--; } };
    return {
      sent: () => { if (id === null) { id = this.db.budget.spend('studio', new Date(this.now())); settle(); } },
      refund: () => { if (id !== null) this.db.budget.unspend(id); },
      done: settle,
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
    // Studio calls held but not sent yet are not recorded: they hold their place here.
    u.studioLastDay.used += this.flyingStudio;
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
