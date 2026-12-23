// The supervisor's budget as the hub keeps it (V-4, rules/budget.ts decides). What it spent is in its own table
// (store/budget.ts), out of reach of the events' prune: a start is recorded the moment it is allowed (taken back if it
// never happened), a studio call the moment it is sent to Gemini (taken back only if Gemini billed nothing), and every
// worker started for it by the spawn id the node keeps with the session, so a worker stays hers whatever becomes of the
// task that started it. Its workers are those live ones (on a node whose sessions the hub does not know right now: as
// last recorded, for two days at most from when it left, whatever hubs start meanwhile), plus a place for each of its tasks waiting for a worker, plus starts in flight
// and starts the node did not answer (until it reports, or 2 minutes while it is linked). Only the supervisor spends;
// the owner never does.
import crypto from 'node:crypto';
import { WORKTREE_SPAWN_MS, type SessionInfo, type TaskInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { budgetRefusal, DAY_MS, HOUR_MS, type BudgetSpend, type BudgetUsage, type SupervisorLimits } from '../rules/index.ts';
import { BUDGET_KEEP_MS, type Db } from '../store/index.ts';

/**
 * A start the supervisor may make: `spawnId` goes to the node; `done` once it answered (with the session it started, also
 * recorded by its id: a node too old to keep the spawn id still counts it), `refused` if it never happened, `unsure` if
 * the node may have started it without answering (a timeout, a lost link).
 */
export interface StartHold { spawnId: string; done(started?: SessionInfo): void; refused(): void; unsure(nodeId: string): void }
/** What the hub knows of its node links. */
export interface BudgetLinks {
  /** Every online node has reported its sessions: until then the hub cannot count its workers. */
  allReported(): boolean;
  /** The sessions that run on a node and that the hub can neither read nor knows (unread.ts): a worker of hers among them holds its place. */
  unread(): ReadonlyArray<Pick<SessionInfo, 'id' | 'nodeId' | 'spawnId'>>;
  /** This node is linked and has reported its sessions: the hub's map shows what runs there. */
  reported(nodeId: string): boolean;
}

/** How long a start the node did not answer holds a place while its node is linked: it reports a session it started. */
export const UNSURE_START_MS = 120_000;
/** A studio call it may make: `sent` as it goes to Gemini (it costs from then), `refund` if Gemini billed nothing, `done` either way. */
export interface StudioHold { sent(): void; refund(): void; done(): void }

/** Task statuses that wait for a worker of their own: queued, or claimed while the node starts one. */
const WAITING = new Set(['queued', 'working']);

const keysOf = (s: Pick<SessionInfo, 'id' | 'spawnId'>) => [`session:${s.id}`, ...(s.spawnId ? [`spawn:${s.spawnId}`] : [])];

export class SupervisorBudget {
  /** Starts of its own (spawns, filings, restarts) not settled yet: each holds a worker's place meanwhile. */
  private flyingWorkers = 0;
  /** The spawn ids among them. */
  private readonly flyingSpawns = new Set<string>();
  private flyingStudio = 0;
  constructor(
    private readonly limits: SupervisorLimits, private readonly db: Db, private readonly sessions: ReadonlyMap<string, SessionInfo>,
    private readonly links: BudgetLinks, private readonly now = () => Date.now(),
  ) {}

  /**
   * This hub serves now (the public port is its own): what ran on a node linked to a hub before it, with no close
   * recorded (a crash), counts as last seen from now. Not at construction: a canary that never serves stamps nothing.
   */
  serving(linked: readonly string[] = []): void { this.db.budget.hubStarted(new Date(this.now()), linked); }

  /**
   * A node's inventory arrived: its sessions are known from it now (each is seen as the hub records it; until then, and when its
   * entry has no id to read, as last read: the hub has let go of those the node lists no more). A start it is
   * still making a worktree for (`starting`, by spawn id) is settled by neither: it keeps its place for as long as a
   * worktree may take, dated ahead so that UNSURE_START_MS ends then. One the hub still waits on holds its place already.
   */
  inventory(nodeId: string, starting: readonly string[] = []): void {
    this.db.budget.nodeReported(nodeId);
    this.db.budget.stillStarting(starting.filter((id) => !this.flyingSpawns.has(id)).map((id) => `spawn:${id}`), nodeId, new Date(this.now() + WORKTREE_SPAWN_MS - UNSURE_START_MS));
    for (const s of this.sessions.values()) if (s.nodeId === nodeId) this.seen(s);
  }

  /** A node's link closed: her workers there count as last seen. */
  offline(nodeId: string): void { this.db.budget.nodeLeft(nodeId, new Date(this.now()), UNSURE_START_MS); }

  /** A session as its node reported it: where her worker runs and whether it is live is recorded. One without a `role` or a `state` (they cannot be read) may be a worker, and runs. */
  seen(s: Pick<SessionInfo, 'id' | 'nodeId' | 'spawnId'> & Partial<Pick<SessionInfo, 'role' | 'state'>>): void {
    if ((s.role ?? 'worker') === 'worker') this.db.budget.seen(keysOf(s), s.nodeId, s.id, s.state !== 'exited', new Date(this.now()));
  }

  /** A session its node removed. */
  gone(sessionId: string): void { this.db.budget.gone(sessionId); }

  /** Where the supervisor stands, in flight included. */
  usage(): BudgetUsage {
    const t = this.now();
    const cap = (n: number | undefined) => n ?? null;
    const workers = this.workers();
    return {
      workers: { used: workers.live.size + workers.unsure + workers.waiting + this.flyingWorkers, cap: cap(this.limits.workers) },
      startsLastHour: { used: this.db.budget.since('start', new Date(t - HOUR_MS).toISOString()).count, cap: cap(this.limits.startsPerHour) },
      studioLastDay: { used: this.db.budget.since('studio', new Date(t - DAY_MS).toISOString()).count, cap: cap(this.limits.studioPerDay) },
    };
  }

  /**
   * Its live workers (started for it by a spawn, a task or a restart; or working a task of its own): on a reported node
   * from the hub's map and what runs there unread, elsewhere as last recorded (for two days at most); its starts the node did not answer (`unsure`,
   * those not known as a session yet); and how many of its tasks wait for one (each holds a place).
   */
  workers(): { live: Set<string>; unsure: number; waiting: number; waitingTasks: Set<number> } {
    const t = this.now();
    const live = [...this.sessions.values()].filter((s) => s.role === 'worker' && s.state !== 'exited' && this.links.reported(s.nodeId));
    const unread = this.links.unread().filter((s) => this.links.reported(s.nodeId));
    const keys = this.db.budget.workers([...live, ...unread].flatMap(keysOf));
    const mine = new Set([...live, ...unread].filter((s) => keysOf(s).some((k) => keys.has(k))).map((s) => s.id));
    let unsure = 0;
    for (const r of this.db.budget.running()) {
      if (this.links.reported(r.nodeId)) {
        // Its node reports what runs there: only a start it has not answered yet, for a while.
        if (!r.unsure || Date.parse(r.at) < t - UNSURE_START_MS) continue;
      } else if (Date.parse(r.leftAt ?? r.at) < t - BUDGET_KEEP_MS) continue; // a node gone for days
      if (r.sessionId) mine.add(r.sessionId); else unsure++;
    }
    const waitingTasks = new Set<number>();
    for (const x of this.db.tasks.list({ active: true, limit: 200 })) {
      if (x.createdBy !== 'supervisor') continue;
      if (x.sessionId && mine.has(x.sessionId)) continue;
      const s = x.sessionId ? this.sessions.get(x.sessionId) : undefined;
      if (s && s.state !== 'exited') mine.add(s.id);
      else if (WAITING.has(x.status)) waitingTasks.add(x.id);
    }
    return { live: mine, unsure, waiting: waitingTasks.size, waitingTasks };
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
    this.flyingSpawns.add(spawnId);
    let open = true;
    const land = () => { if (open) { open = false; this.flyingWorkers--; this.flyingSpawns.delete(spawnId); return true; } return false; };
    return {
      spawnId,
      done: (started) => { land(); if (started) this.started(started); },
      // Held from now by its record, not in flight: until its node reports it (or, linked, a while), across a hub restart.
      unsure: (nodeId) => { if (land() && key) this.db.budget.unsure(key, nodeId, spend === 'restart' ? sessionId ?? null : null, new Date(this.now()), !this.links.reported(nodeId)); },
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

  /** A worker started for it, by the session's id (besides the spawn id the node keeps, which an older node drops). */
  started(s: SessionInfo): void { this.db.budget.worker(`session:${s.id}`, new Date(this.now())); this.seen(s); }

  /** Its task's worker the node refused, or was never asked for: it is nobody's (a waiting task asks every few seconds). */
  notStarted(spawnId: string): void { this.db.budget.notWorker(`spawn:${spawnId}`); }

  /** Its task's worker the node did not answer: held by its record until the node reports (as a spawn's is). */
  unsure(spawnId: string, nodeId: string): void { this.db.budget.unsure(`spawn:${spawnId}`, nodeId, null, new Date(this.now()), !this.links.reported(nodeId)); }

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
    if (needsWorkers && !this.links.allReported()) throw new HttpError(503, "wait until every online computer has reported its sessions: the supervisor's workers cannot be counted yet");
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
