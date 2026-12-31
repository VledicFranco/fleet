// The hub's task runner (RFC 002 A-4): files tasks, hands each to a worker session with its brief, keeps its lease
// while the worker lives, and decides the outcome by the task's done-check when the worker stops, never by what the
// worker says. Decisions are rules/tasks.ts; this file does them: spawn, check, prompt again, record, announce
// (`task.*` events). Every write names the statuses it may change, so a stale step (a tick that read the task before a
// Stop decided it) never brings a task back; a final task stays final. A step that fails is logged and retried on a
// later tick; nothing here throws into the hub. What becomes of the worker once its task ended is workers.ts; how Fleet prompts it, prompts.ts; how Lysica hears of the end, told.ts.
import { DoneCheck, supervisorWordsRefusal, type Actor, type FleetEvent, type SessionInfo, type TaskInfo, type TaskStatus, type WrittenWith } from '@fleet/protocol';
import { HttpError, noRoom, saysNoRoom } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import {
  afterCheck, afterLapse, cancelStops, checkVerdict, deadlineReason, DRIVE_ALL, endStops, FINAL, leaseStep, leavesFor, lowest, pastDeadline, retryPrompt, roomReason,
  TASK_LIMITS, taskCharter, taskPrompt, tellsHer, trustOfWords, waitsForTask, type TaskMove,
} from '../rules/index.ts';
import { ACTIVE_TASKS, type TaskStore } from '../store/index.ts';
import { TaskFolders } from './folders.ts';
import { promptsAs, TaskPrompts, wordsOf } from './prompts.ts';
import { TaskWorkers } from './workers.ts';

export interface TaskInput {
  key?: unknown; objective?: unknown; output?: unknown; done?: unknown; nodeId?: unknown; cwd?: unknown;
  accountId?: unknown; model?: unknown; deadlineMinutes?: unknown; maxAttempts?: unknown;
}

/** `held`: whether what becomes of a session's work, cut by a restart of its computer, is still open (cuts/). */
export interface TaskRunnerOptions { tickMs?: number; now?: () => number; log?: (line: string) => void; held?: (sessionId: string) => boolean }

const RUNNING: readonly TaskStatus[] = ['working', 'verifying'];

/** How many of the active tasks run, and what the others wait for: those count towards the limit too. */
function activity(active: TaskInfo[], nodeName: (id: string) => string): string {
  const n = new Map<string, number>();
  for (const t of active) {
    const does = RUNNING.includes(t.status) ? 'running' : t.status === 'suspended' ? 'waiting for the owner' : saysNoRoom(t.reason) ? `waiting for room on ${nodeName(t.nodeId)}` : 'waiting to start';
    n.set(does, (n.get(does) ?? 0) + 1);
  }
  return [...n].sort(([a], [b]) => a.localeCompare(b)).map(([does, count]) => `${count} ${does}`).join(', ');
}

const text = (v: unknown, name: string, max: number): string => {
  if (typeof v !== 'string' || !v.trim()) throw new HttpError(400, `${name} is required`);
  if (v.length > max) throw new HttpError(400, `${name} is longer than ${max} characters`);
  return v.trim();
};
const whole = (v: unknown, name: string, min: number, max: number, dflt: number): number => {
  if (v === undefined || v === null) return dflt;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${name} must be a whole number from ${min} to ${max}`);
  return n;
};

export class TaskRunner {
  private timer: NodeJS.Timeout | null = null;
  private pass: Promise<void> | null = null;
  private again = false;
  private readonly checking = new Set<number>();
  /** The computers that had no room for a worker when asked in this pass, and why: one answer for every task waiting there. */
  private readonly full = new Map<string, string>();
  /** One writer per folder: asked before a worker starts here, and by the routes that start or remove a session. */
  readonly folders: TaskFolders;
  /** The tasks' workers: told by the routes that the owner wrote in one, or that one is stopped by hand. */
  readonly workers: TaskWorkers;
  /** What Fleet types into them. */
  private readonly prompts: TaskPrompts;
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  private readonly onEvent = (ev: FleetEvent) => {
    this.folders.settled(ev);
    if (ev.kind === 'hook.Stop' && ev.sessionId) void this.stopped(ev.sessionId);
    if (ev.kind === 'session.exited' && ev.sessionId && ev.nodeId) this.workers.ended(ev.sessionId, ev.nodeId, ev.at);
    if (ev.kind === 'session.initial-prompt.skipped' && ev.sessionId) this.workers.untold(ev.sessionId);
  };
  private readonly onTyped = (sessionId: string) => { this.workers.ownerWrote(sessionId); };

  constructor(private readonly hub: Hub, readonly store: TaskStore, private readonly o: TaskRunnerOptions = {}) {
    this.now = o.now ?? Date.now;
    this.folders = new TaskFolders(hub, store, this.now);
    this.log = o.log ?? ((l) => console.log(`[fleet-hub] ${l}`));
    this.workers = new TaskWorkers(hub, store, this.now, this.log);
    this.prompts = new TaskPrompts(hub, store, this.now, this.log, (t, kind) => { this.announce(t, kind); });
  }

  start(): void {
    this.hub.bus.on('event', this.onEvent);
    this.hub.bus.on('typed', this.onTyped);
    this.timer = setInterval(() => { this.tick().catch((e: unknown) => this.log(`tasks: ${e instanceof Error ? e.message : e}`)); }, this.o.tickMs ?? 5_000);
    this.timer.unref();
  }

  stop(): void {
    this.hub.bus.off('event', this.onEvent);
    this.hub.bus.off('typed', this.onTyped);
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * Files a task (or returns the one filed under the same key). Refusals are HttpErrors the routes pass on. `integrity`:
   * how far Lysica could be trusted when she filed it, kept with its words (A-17).
   */
  async create(input: TaskInput, createdBy: string, integrity?: WrittenWith): Promise<{ task: TaskInfo; existing: boolean }> {
    const objective = text(input.objective, 'objective', TASK_LIMITS.objectiveMax);
    // Its worker's first prompt (taskPrompt).
    const words = createdBy === 'supervisor' ? supervisorWordsRefusal(objective) : null;
    if (words) throw new HttpError(409, words);
    const output = text(input.output, 'output', TASK_LIMITS.outputMax);
    const parsed = DoneCheck.safeParse(input.done);
    if (!parsed.success) throw new HttpError(400, 'done must be {kind: "file", path, contains?} or {kind: "owner"}');
    const nodeId = text(input.nodeId, 'nodeId', 200);
    const given = text(input.cwd, 'cwd', 1000);
    const key = input.key === undefined ? `task:${objective.slice(0, 80)}:${nodeId}:${given}:${this.now()}` : text(input.key, 'key', TASK_LIMITS.keyMax);
    const old = this.store.byKey(key);
    if (old) return { task: old, existing: true };
    if (!this.hub.nodes.has(nodeId)) throw new HttpError(404, 'no such node');
    const cwd = await this.folders.resolveFolder(nodeId, given);
    const accountId = input.accountId ? text(input.accountId, 'accountId', 200) : null;
    if (accountId && this.hub.accounts.get(accountId)?.nodeId !== nodeId) throw new HttpError(400, 'account is not on that node');
    const active = this.store.list({ active: true, limit: 200 });
    if (active.length >= TASK_LIMITS.maxActive) throw new HttpError(429, `${active.length} tasks are active, the most there may be: ${activity(active, (id) => this.hub.nodes.get(id)?.name ?? id)}. One must end or be canceled first`);
    const dayAgo = new Date(this.now() - 86_400_000).toISOString();
    if (this.store.countSince(dayAgo) >= TASK_LIMITS.perDay) throw new HttpError(429, `at most ${TASK_LIMITS.perDay} tasks a day`);
    const busy = this.folders.folderBusy(nodeId, cwd, null);
    if (busy) throw new HttpError(409, busy);
    const removal = this.folders.removalNear(nodeId, cwd);
    if (removal) throw removal;
    const deadline = whole(input.deadlineMinutes, 'deadlineMinutes', 1, TASK_LIMITS.deadlineMinutes.max, TASK_LIMITS.deadlineMinutes.default);
    const out = this.store.add({
      key, objective, output, done: parsed.data, nodeId, cwd, accountId, model: input.model ? text(input.model, 'model', 100) : null,
      maxAttempts: whole(input.maxAttempts, 'maxAttempts', 1, TASK_LIMITS.attempts.max, TASK_LIMITS.attempts.default),
      deadlineAt: new Date(this.now() + deadline * 60_000).toISOString(), createdBy, integrity,
    }, this.iso());
    this.announce(out.task, 'task.created');
    queueMicrotask(() => void this.tick());
    return out;
  }

  /** Ends a task for `by`; its worker is stopped too, unless it is not theirs to stop (rules cancelStops) or the owner wrote in it. */
  cancel(id: number, by: Actor): TaskInfo {
    const t = this.must(id);
    // Also by the owner's no to its retry that no tick has seen yet: its worker is then left for them.
    if (FINAL.includes(t.status) || this.retryDecided(t)) throw new HttpError(409, `task ${id} already ended (${this.must(id).status})`);
    const worker = (t.sessionId ? this.hub.sessions.get(t.sessionId) : undefined) ?? { role: 'worker', grant: 'observe' };
    const leaves = !cancelStops(by, t.createdBy, worker, this.hub.db.setting(DRIVE_ALL) === 'true');
    return this.finish(t, 'canceled', { reason: 'canceled', leaves }) ?? this.must(id);
  }

  /** The owner's word on a task whose check is the owner. */
  confirm(id: number, ok: boolean): TaskInfo {
    const t = this.must(id);
    if (t.status !== 'suspended') throw new HttpError(409, `task ${id} is not waiting for the owner (${t.status})`);
    const done = ok ? this.finish(t, 'solved', { reason: 'the owner confirmed', verified: true }) : this.finish(t, 'residual', { reason: 'owner_rejected' });
    return done ?? this.must(id);
  }

  /**
   * One pass over the active tasks; it never rejects. A call while a pass runs joins it and asks for another pass (at
   * most three in a row); one still owed after that, or asked for as the pass ends, starts right after it.
   */
  tick(): Promise<void> {
    // A hub handing over to a newer release (ADR-006) leaves its tasks to that hub, which shares the database.
    if (this.hub.handingOver) return Promise.resolve();
    this.overdue();
    if (this.pass) { this.again = true; return this.pass; }
    // Assigned before any of the pass runs: a pass with nothing to do finishes at once, and must not leave the guard set.
    const run = async () => {
      let passes = 0;
      try {
        do {
          this.again = false;
          this.full.clear();
          // The oldest first: where there is room for one, the task that has waited longest gets it.
          for (const { id } of this.store.list({ active: true, limit: 200 }).reverse()) {
            try { await this.step(id); } catch (e) { this.log(`task ${id}: ${e instanceof Error ? e.message : e}`); }
          }
        } while (this.again && ++passes < 3); // no waiter starves
        this.hub.bus.emit('tasks.ticked'); // an end a workstream was not told of is found now (workstreams/follow.ts)
      } catch (e) {
        this.log(`tasks: ${e instanceof Error ? e.message : e}`); // the store went away (shutting down)
      }
    };
    this.pass = Promise.resolve().then(run).finally(() => {
      this.pass = null;
      if (this.again && this.timer) { this.again = false; void this.tick(); }
    });
    return this.pass;
  }

  /**
   * Ends the tasks whose time is up and asks for the stops owed (A-24): at each tick at once, beside a pass that may be
   * waiting for a slow computer's answer.
   */
  private overdue(): void {
    try {
      for (const t of this.store.list({ active: true, limit: 200 })) {
        if (pastDeadline(t, this.now()) && !this.retryDecided(t)) this.finish(t, 'residual', { reason: deadlineReason(t) });
      }
      this.workers.stopOwed();
    } catch (e) {
      this.log(`tasks: ${e instanceof Error ? e.message : e}`); // the store went away (shutting down)
    }
  }

  private async step(id: number): Promise<void> {
    const t = this.store.get(id); // read now, not when the tick started: a Stop may have decided it meanwhile
    if (!t || FINAL.includes(t.status)) return;
    const session = t.sessionId ? this.hub.sessions.get(t.sessionId) ?? null : null;
    const node = this.hub.nodes.get(t.nodeId);
    // Its worker listed and not read (Hub.unread) is no worker gone: the task is held as while its computer has not reported.
    // The same for one whose work a restart cut, until it goes on or the owner said: a retry would start it again, and cost an attempt.
    const nodeReady = Boolean(node?.online && this.hub.reported.has(t.nodeId) && !(t.sessionId && (this.hub.unread.has(t.sessionId) || this.o.held?.(t.sessionId))));
    if (t.suggestionId !== null && !this.retryPending(t)) { this.retryDecided(t); return; } // the worker's next stop decides
    const step = leaseStep(t, { session, nodeReady }, this.now());
    if (session && (step === 'renew' || step === 'recheck') && this.store.owesBrief(t.id)) { if (!this.checking.has(t.id)) this.prompts.tell(t, session); return; } // not while its file is read (`stopped`)
    switch (step) {
      case 'deadline': this.finish(t, 'residual', { reason: deadlineReason(t) }); return;
      case 'claim': await this.claim(t); return;
      case 'renew': case 'hold': this.store.update(t.id, { attempts: t.attempts, from: RUNNING }, { leaseUntil: this.leaseEnd() }, this.iso()); return;
      case 'recheck': await this.verify(t); return;
      case 'wait': return;
      case 'lapse':
        // No session yet: nobody heard the answer to its start (a hub that died as it asked, or `claim` below). Its worker may run.
        if (t.sessionId !== null) this.move(t, afterLapse(t), true); else if (!this.adopt(t)) this.startFailed(t, true);
        return;
    }
  }

  /** Takes the worker already running under the task's name in its folder, if there is one: a spawn whose answer was lost. */
  private adopt(t: TaskInfo): boolean {
    const worker = this.workers.running(t);
    if (!worker) return false;
    const back = this.store.update(t.id, { attempts: t.attempts, from: ['queued', 'working'] }, { status: 'working', attempts: Math.max(1, t.attempts), sessionId: worker.id, leaseUntil: this.leaseEnd(), reason: null, checkedAt: this.iso(), startedAt: t.startedAt ?? worker.createdAt ?? null }, this.iso());
    if (back) this.announce(back, 'task.started');
    return true;
  }

  /** Hands a queued task to its worker that already runs, or to a new one. */
  private async claim(t: TaskInfo): Promise<void> {
    if (this.adopt(t)) return;
    // Another worker in its folder, or git still removing a removed session's worktree there: each its own reason, as the owner reads it.
    const busy = this.folders.folderBusy(t.nodeId, t.cwd, null, t.id) ? 'folder_busy' : this.folders.removalNear(t.nodeId, t.cwd) ? 'worktree_removing' : null;
    if (busy) { this.store.update(t.id, { attempts: t.attempts, from: ['queued'] }, { reason: busy }, this.iso()); return; }
    // The task's own account (it was filed with it, or its worker before started there) while it is ready and has a place under its session cap (H-3),
    // else the one with most headroom; also where its own may be empty still and that one is not (ADR-047).
    const own = t.accountId ? this.hub.accounts.get(t.accountId) : undefined, best = this.hub.pickAccount(t.nodeId);
    const ownOk = own?.status === 'ready' && !this.hub.fullAccounts().has(own.id) && !leavesFor(own, best, this.now());
    const accountId = (ownOk ? own : best)?.id;
    if (!accountId) { this.store.update(t.id, { attempts: t.attempts, from: ['queued'] }, { reason: 'no_account' }, this.iso()); return; }
    // A computer that says it has no room (its last reading, or its answer to another task in this pass; O-12) is not asked.
    const full = this.full.get(t.nodeId) ?? this.hub.resources.refuses(t.nodeId);
    if (full) { this.store.update(t.id, { attempts: t.attempts, from: ['queued'] }, { reason: roomReason(full) }, this.iso()); return; }
    // A task the supervisor filed starts its worker only while its budget has a place (V-4); it waits queued till then.
    // Its worker is recorded as the supervisor's by the spawn id the node keeps, whatever becomes of the task.
    let spawnId: string | null;
    try { spawnId = this.hub.budget.taskWorker(t); } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      this.store.update(t.id, { attempts: t.attempts, from: ['queued'] }, { reason: 'supervisor_budget' }, this.iso());
      return;
    }
    const attempts = t.attempts + 1;
    const claimed = this.store.update(t.id, { attempts: t.attempts, from: ['queued'] }, { status: 'working', attempts, leaseUntil: this.leaseEnd(), reason: null, accountId, checkedAt: this.iso(), ownerWrote: '' }, this.iso());
    if (!claimed) return;
    let s: SessionInfo;
    try {
      s = await this.hub.rpc(t.nodeId, 'session.spawn', {
        // autoRotate: a task outlives an account that runs out (P-5).
        accountId, cwd: t.cwd, name: `task-${t.id}`, model: t.model ?? undefined, role: 'worker', grant: 'observe', autoRotate: true,
        prompt: taskPrompt(t), ...(t.createdBy === 'supervisor' ? { by: 'supervisor' as const } : {}), appendSystemPrompt: taskCharter(t), ...(spawnId ? { spawnId } : {}),
      });
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      // The node may have started it (a timeout, a lost link): her worker's place is held until it reports (V-4).
      if (spawnId) { if (e instanceof HttpError && e.unsent) this.hub.budget.notStarted(spawnId); else this.hub.budget.unsure(spawnId, t.nodeId); }
      // No room there now (its session cap, its memory limit; O-12): the task is as before this pass, no attempt charged,
      // and waits for some until its deadline. The same when the computer was gone before it was asked.
      const room = noRoom(e) ? roomReason(why) : null;
      if (room) this.full.set(t.nodeId, room);
      const away = e instanceof HttpError && e.status >= 503; // offline or shutting down; or, sent and not answered, a lost link or a timeout
      if (room || (away && e.unsent)) {
        this.store.update(t.id, { attempts, from: ['working'] }, { status: 'queued', attempts: t.attempts, accountId: t.accountId, leaseUntil: null, reason: room ?? 'spawn_failed' }, this.iso());
        return;
      }
      this.log(`task ${t.id}: spawn failed (${why})`);
      // The last start it may have got no answer: whether its worker runs shows once the computer has reported. Till then it
      // stays as a hub that died would leave it, and the lapse judges it.
      if (away && claimed.startLost && attempts >= claimed.maxAttempts) return;
      this.startFailed(claimed, away, t.accountId);
      return;
    }
    if (spawnId) this.hub.budget.started(s);
    // The node's answer carries the folder's real path (symlinks resolved): the task keeps it for the one-writer rule. Also one that
    // ended meanwhile (canceled as its worker started): by its session that worker is stopped.
    const working = this.store.update(t.id, { attempts, from: ['working', ...FINAL] }, { sessionId: s.id, cwd: s.cwd, startedAt: t.startedAt ?? s.createdAt ?? null }, this.iso());
    if (working?.status === 'working') this.announce(working, 'task.started');
  }

  /**
   * A start with no worker to show for it costs an attempt, and is tried again while some remain. `unanswered`: the hub
   * died as it asked, the link was lost, or no answer came in time. The first such start is free (a worker that did start
   * is adopted by its name), and recorded, so that the next one is not, whatever the computer said in between and whichever
   * hub asks: a start that brings its computer down must not be repeated until the deadline.
   */
  private startFailed(t: TaskInfo, unanswered: boolean, accountId = t.accountId): void {
    const free = unanswered && !t.startLost;
    if (!free && t.attempts >= t.maxAttempts) { this.finish(t, 'residual', { reason: 'spawn_failed' }); return; }
    this.store.update(t.id, { attempts: t.attempts, from: ['working'] }, { status: 'queued', leaseUntil: null, reason: 'spawn_failed', ...(free ? { attempts: t.attempts - 1, accountId, startLost: true } : {}) }, this.iso());
  }

  /** A session stopped (Claude Code's Stop hook): if it holds a working task, its claim is checked now. */
  private async stopped(sessionId: string): Promise<void> {
    const t = this.store.bySession(sessionId);
    if (t?.status !== 'working' || this.o.held?.(sessionId)) return;
    if (t.suggestionId !== null && !this.retryPending(t) && this.retryDecided(t)) return; // the owner dismissed its retry
    // A turn of somebody else's: the next tick tells it the task, unless the file is there, as where the owner gave it the task by hand.
    if (t.done.kind !== 'file' && this.untold(t)) return;
    await this.verify(this.store.get(t.id) ?? t);
  }

  /**
   * Whether its worker is still to be told it: by its computer, which types it in by itself, or by Fleet, once that gave it up. As that computer last said, up to 40 ms
   * after the fact: a turn shorter than that is taken for one of before, and the task is looked at again within `recheckMs`.
   */
  private untold(t: TaskInfo): boolean { return this.store.owesBrief(t.id) || waitsForTask(t.sessionId ? this.hub.sessions.get(t.sessionId) : null); }

  /**
   * Checks a working (or still-verifying) task's claim and applies what the rules decide. One check per task at a time.
   * While a retry waits with the owner as a suggestion, the file is only read again: a pass solves the task, a failure
   * changes nothing (no second suggestion, no attempt spent).
   */
  private async verify(t: TaskInfo): Promise<void> {
    if (this.checking.has(t.id) || !t.sessionId) return;
    this.checking.add(t.id);
    const untold = this.untold(t); // as that turn ended: its computer may type it in while the file is read
    try {
      const verifying = this.store.update(t.id, { attempts: t.attempts, from: ['working', 'verifying'] }, { status: 'verifying', checkedAt: this.iso() }, this.iso());
      if (!verifying) return;
      if (t.status !== 'verifying') this.announce(verifying, 'task.verifying');
      if (t.done.kind === 'owner') {
        const waiting = this.store.update(t.id, { attempts: t.attempts, from: ['verifying'] }, { status: 'suspended', reason: 'waiting for the owner', leaseUntil: null }, this.iso());
        if (waiting) this.announce(waiting, 'task.suspended');
        return;
      }
      // The node's clock: the file must be newer than the task's first worker (a later worker may finish an earlier one's file).
      const since = verifying.startedAt ?? this.hub.sessions.get(t.sessionId)?.createdAt;
      let verdict: { pass: boolean; reason: string };
      try {
        const a = await this.hub.rpc(t.nodeId, 'session.check', { sessionId: t.sessionId, path: t.done.path, contains: t.done.contains, since });
        verdict = checkVerdict(t.done, a);
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        if (/unknown method|unhandled/.test(why)) { this.finish(verifying, 'residual', { reason: 'check_unavailable' }); return; }
        this.log(`task ${t.id}: the check could not run (${why}); it runs again on a later tick`);
        // (One not told yet is not left to a later tick, which would find its worker in the middle of the task: the end of that turn is what is checked.)
        this.store.update(t.id, { attempts: t.attempts, from: ['verifying'] }, { reason: 'check could not run', ...(untold ? { status: 'working' } : {}) }, this.iso());
        return;
      }
      // Whatever made the worker stop (a re-check, or a turn the owner started), a retry still waiting with the owner is
      // not suggested again nor charged again: the file is read, and only a pass changes anything. Nor is a worker that was never told the task sent back over it.
      if (!verdict.pass && (this.retryPending(verifying) || untold || this.untold(t))) {
        this.store.update(t.id, { attempts: t.attempts, from: ['verifying'] }, { status: 'working', checkedAt: this.iso() }, this.iso());
        return;
      }
      this.move(verifying, afterCheck(verifying, verdict), false);
    } finally {
      this.checking.delete(t.id);
    }
  }

  /** Applies a move decided by the rules. `fresh`: a retry starts a new worker (after a lapse) rather than prompting the same one. */
  private move(t: TaskInfo, m: TaskMove, fresh: boolean): void {
    if (m.to === 'solved') { this.finish(t, 'solved', { reason: m.reason, verified: true }); return; }
    if (m.to === 'residual') { this.finish(t, 'residual', { reason: m.reason }); return; }
    if (fresh) {
      const q = this.store.update(t.id, { attempts: t.attempts, from: RUNNING }, { status: 'queued', sessionId: null, leaseUntil: null, reason: m.reason, suggestionId: null }, this.iso());
      if (q) { this.dropSuggestion(t); this.announce(q, 'task.requeued'); }
      return;
    }
    this.sendBack(t, m.reason);
  }

  /**
   * Sends the worker back after a failed check, under the same arbitration as any prompt: the owner typing in that
   * session wins (the retry waits for a later check), and a worker Lysica only observes gets a suggestion, not a prompt.
   * So does a note of Fleet's on its way in, whose turn ends in that check; and so does what the session shows, for a task Lysica filed (A-23), and words
   * that stand in its prompt box, whoever filed it: those only its computer sees (`wordsOf`).
   */
  private sendBack(t: TaskInfo, why: string): void {
    const s = t.sessionId ? this.hub.sessions.get(t.sessionId) : undefined;
    if (!s) return;
    const actor = promptsAs(t), a = this.prompts.may(actor, s), prompt = retryPrompt(t, why), waits = this.prompts.waits(actor, s, a, a.verdict === 'suggest' ? null : prompt);
    if (waits !== null) {
      this.store.update(t.id, { attempts: t.attempts, from: ['verifying'] }, { status: 'working', reason: `retry waits: ${waits}`, checkedAt: this.iso() }, this.iso());
      return;
    }
    const again = this.store.update(t.id, { attempts: t.attempts, from: ['verifying'] }, { status: 'working', attempts: t.attempts + 1, reason: why, leaseUntil: this.leaseEnd(), checkedAt: this.iso() }, this.iso());
    if (!again) return;
    if (a.verdict === 'suggest') {
      this.announce(again, 'task.retried');
      this.dropSuggestion(t); // never two pending: verify never sends back while one waits; this guards any other path
      const sug = this.hub.db.addSuggestion(s.id, prompt, lowest(['model', trustOfWords(t.createdBy === 'human', t.integrity)])); // the hub's words, and the task's in them
      this.hub.suggestionChanged(sug);
      this.store.update(t.id, { attempts: again.attempts, from: RUNNING }, { suggestionId: sug.id }, this.iso());
      return;
    }
    // Never held at its computer behind another prompt of Fleet's (`wait: false`): the owner may begin to type, or take the grant back, meanwhile.
    // Refused there with nothing typed (`unsent`), or typed and not known to be in, as somebody typed behind it (`reason`, F12), it waits like one the hub
    // held back: its attempt is given back, and the next failed check sends it again.
    // So it is said sent back only once its computer took it, or might have (any other failure), and only while the task has
    // not ended (the owner may cancel it, its deadline end it, while the computer answers): a later retry is said on its own.
    const said = () => { const now = this.store.get(t.id); if (now && !FINAL.includes(now.status)) this.announce({ ...now, attempts: again.attempts }, 'task.retried'); };
    const waitsStill = (why: string) => { this.store.update(t.id, { attempts: again.attempts, from: ['working'] }, { attempts: t.attempts, reason: `retry waits: ${why}` }, this.iso()); };
    void this.hub.rpc(t.nodeId, 'session.submit', { sessionId: s.id, text: prompt, wait: false, ...wordsOf(actor) }).then((r) => (r.reason ? waitsStill(r.reason) : said()), (e: unknown) => {
      this.log(`task ${t.id}: could not send the retry (${e instanceof Error ? e.message : e}); checked again later`);
      if (e instanceof HttpError && e.unsent) waitsStill(e.message);
      else said();
    });
  }

  /** Whether the task's retry still waits with the owner as a pending suggestion. */
  private retryPending(t: TaskInfo): boolean {
    const status = t.suggestionId === null ? null : this.hub.db.suggestion(t.suggestionId)?.status;
    return status === 'pending' || status === 'sending'; // sending: the owner accepted it and it is on its way
  }

  /**
   * The owner answered the suggestion holding the task's retry. Accepted: the marker goes and the task runs as usual
   * (the worker's next stop is checked). Dismissed: the owner declined the retry, and the task ends `retry_dismissed`.
   * True when the task ended.
   */
  private retryDecided(t: TaskInfo): boolean {
    if (t.suggestionId === null || this.retryPending(t)) return false;
    const status = this.hub.db.suggestion(t.suggestionId)?.status;
    if (status === 'dismissed') return this.finish(t, 'residual', { reason: 'retry_dismissed' }) !== null;
    this.store.update(t.id, { attempts: t.attempts }, { suggestionId: null, checkedAt: this.iso() }, this.iso());
    return false;
  }

  /** A task leaving its worker takes its pending retry suggestion with it: accepting it later would prompt a dead session. */
  private dropSuggestion(t: TaskInfo): void {
    if (!this.retryPending(t)) return;
    const s = this.hub.db.withdrawSuggestion(t.suggestionId!);
    if (s) this.hub.suggestionChanged(s);
  }

  /** `leaves`: its worker runs on, whatever the end (a cancel of Lysica's, `cancel`). */
  private finish(t: TaskInfo, status: 'solved' | 'residual' | 'canceled', p: { reason: string; verified?: boolean; leaves?: boolean }): TaskInfo | null {
    // Whose stop is owed, and that Lysica is still to be told (told.ts), is written in the same step as the end: a hub that dies here loses none of it.
    const stopOwed = !p.leaves && endStops(t, p.reason);
    const done = this.store.update(t.id, { attempts: t.attempts, from: ACTIVE_TASKS }, { status, reason: p.reason, verified: p.verified ?? false, leaseUntil: null, finishedAt: this.iso(), stopOwed, toldIn: tellsHer(t, status) ? 0 : null }, this.iso());
    if (done) { this.dropSuggestion(t); this.announce(done, `task.${status}`); }
    return done;
  }

  private announce(t: TaskInfo, kind: string): void {
    this.hub.event({ kind, actor: 'system', sessionId: t.sessionId, nodeId: t.nodeId, accountId: t.accountId, data: { task: t.id, status: t.status, attempts: t.attempts, reason: t.reason } });
  }

  private must(id: number): TaskInfo {
    const t = this.store.get(id);
    if (!t) throw new HttpError(404, `there is no task ${id}`);
    return t;
  }

  private iso(): string { return new Date(this.now()).toISOString(); }
  private leaseEnd(): string { return new Date(this.now() + TASK_LIMITS.leaseMs).toISOString(); }
}
