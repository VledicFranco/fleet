// The hub's task runner (RFC 002 A-4): files tasks, hands each to a worker session with its brief, keeps its lease
// while the worker lives, and decides the outcome by the task's done-check when the worker stops, never by what the
// worker says. Decisions are rules/tasks.ts; this file does them: spawn, check, prompt again, record, announce
// (`task.*` events). A step that fails is logged and retried on the next tick; nothing here throws into the hub.
import { DoneCheck, type FleetEvent, type SessionInfo, type TaskInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import {
  afterCheck, afterLapse, checkVerdict, FINAL, leaseStep, retryPrompt, TASK_LIMITS, taskCharter, taskPrompt, type TaskMove,
} from '../rules/index.ts';
import { ACTIVE_TASKS, type TaskStore } from '../store/index.ts';

export interface TaskInput {
  key?: unknown; objective?: unknown; output?: unknown; done?: unknown; nodeId?: unknown; cwd?: unknown;
  accountId?: unknown; model?: unknown; deadlineMinutes?: unknown; maxAttempts?: unknown;
}

export interface TaskRunnerOptions { tickMs?: number; now?: () => number; log?: (line: string) => void }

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
  private ticking = false;
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  private readonly onEvent = (ev: FleetEvent) => { if (ev.kind === 'hook.Stop' && ev.sessionId) void this.stopped(ev.sessionId); };

  constructor(private readonly hub: Hub, readonly store: TaskStore, private readonly o: TaskRunnerOptions = {}) {
    this.now = o.now ?? Date.now;
    this.log = o.log ?? ((l) => console.log(`[fleet-hub] ${l}`));
  }

  start(): void {
    this.hub.bus.on('event', this.onEvent);
    this.timer = setInterval(() => void this.tick(), this.o.tickMs ?? 5_000);
    this.timer.unref();
  }

  stop(): void {
    this.hub.bus.off('event', this.onEvent);
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Files a task (or returns the one filed under the same key). Refusals are HttpErrors the routes pass on. */
  create(input: TaskInput, createdBy: string): { task: TaskInfo; existing: boolean } {
    const objective = text(input.objective, 'objective', TASK_LIMITS.objectiveMax);
    const output = text(input.output, 'output', TASK_LIMITS.outputMax);
    const parsed = DoneCheck.safeParse(input.done);
    if (!parsed.success) throw new HttpError(400, 'done must be {kind: "file", path, contains?} or {kind: "owner"}');
    const nodeId = text(input.nodeId, 'nodeId', 200);
    const cwd = text(input.cwd, 'cwd', 1000);
    const key = input.key === undefined ? `task:${objective.slice(0, 80)}:${nodeId}:${cwd}:${this.now()}` : text(input.key, 'key', TASK_LIMITS.keyMax);
    const old = this.store.byKey(key);
    if (old) return { task: old, existing: true };
    if (!this.hub.nodes.has(nodeId)) throw new HttpError(404, 'no such node');
    const accountId = input.accountId ? text(input.accountId, 'accountId', 200) : null;
    if (accountId && this.hub.accounts.get(accountId)?.nodeId !== nodeId) throw new HttpError(400, 'account is not on that node');
    const active = this.store.list({ active: true, limit: 200 });
    if (active.length >= TASK_LIMITS.maxActive) throw new HttpError(429, `${TASK_LIMITS.maxActive} tasks are already running`);
    const dayAgo = new Date(this.now() - 86_400_000).toISOString();
    if (this.store.countSince(dayAgo) >= TASK_LIMITS.perDay) throw new HttpError(429, `at most ${TASK_LIMITS.perDay} tasks a day`);
    // One writer per folder: a second task, or any running worker, in the same folder would write the same tree.
    if (active.some((t) => t.nodeId === nodeId && t.cwd === cwd)) throw new HttpError(409, 'a task is already working in that folder');
    if ([...this.hub.sessions.values()].some((s) => s.nodeId === nodeId && s.cwd === cwd && s.role === 'worker' && s.state !== 'exited')) {
      throw new HttpError(409, 'a worker is already running in that folder');
    }
    const deadline = whole(input.deadlineMinutes, 'deadlineMinutes', 1, TASK_LIMITS.deadlineMinutes.max, TASK_LIMITS.deadlineMinutes.default);
    const out = this.store.add({
      key, objective, output, done: parsed.data, nodeId, cwd, accountId, model: input.model ? text(input.model, 'model', 100) : null,
      maxAttempts: whole(input.maxAttempts, 'maxAttempts', 1, TASK_LIMITS.attempts.max, TASK_LIMITS.attempts.default),
      deadlineAt: new Date(this.now() + deadline * 60_000).toISOString(), createdBy,
    }, this.iso());
    this.announce(out.task, 'task.created');
    queueMicrotask(() => void this.tick());
    return out;
  }

  /** Stops tracking a task; its worker keeps running (the owner or Lysica decides about it). */
  cancel(id: number): TaskInfo {
    const t = this.must(id);
    if (FINAL.includes(t.status)) throw new HttpError(409, `task ${id} already ended (${t.status})`);
    return this.finish(t, 'canceled', { reason: 'canceled' }) ?? this.must(id);
  }

  /** The owner's word on a task whose check is the owner. */
  confirm(id: number, ok: boolean): TaskInfo {
    const t = this.must(id);
    if (t.status !== 'suspended') throw new HttpError(409, `task ${id} is not waiting for the owner (${t.status})`);
    const done = ok ? this.finish(t, 'solved', { reason: 'the owner confirmed', verified: true }) : this.finish(t, 'residual', { reason: 'owner_rejected' });
    return done ?? this.must(id);
  }

  /** One pass over the active tasks. Re-entrant calls are skipped. */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      for (const t of this.store.list({ active: true, limit: 200 })) {
        try { await this.step(t); } catch (e) { this.log(`task ${t.id}: ${e instanceof Error ? e.message : e}`); }
      }
    } finally {
      this.ticking = false;
    }
  }

  private async step(t: TaskInfo): Promise<void> {
    const session = t.sessionId ? this.hub.sessions.get(t.sessionId) ?? null : null;
    const node = this.hub.nodes.get(t.nodeId);
    const nodeReady = Boolean(node?.online && this.hub.reported.has(t.nodeId));
    switch (leaseStep(t, { session, nodeReady }, this.now())) {
      case 'deadline': this.finish(t, 'residual', { reason: 'deadline' }); return;
      case 'claim': await this.claim(t); return;
      case 'renew': case 'hold': this.store.update(t.id, { attempts: t.attempts }, { leaseUntil: this.leaseEnd() }, this.iso()); return;
      case 'wait': return;
      case 'lapse': this.move(t, afterLapse(t), true); return;
    }
  }

  /** Hands a queued task to a new worker session. */
  private async claim(t: TaskInfo): Promise<void> {
    const accountId = t.accountId && this.hub.accounts.get(t.accountId)?.status === 'ready' ? t.accountId : this.hub.pickAccount(t.nodeId)?.id;
    if (!accountId) { this.store.update(t.id, { attempts: t.attempts, from: ['queued'] }, { reason: 'no_account' }, this.iso()); return; }
    const attempts = t.attempts + 1;
    const claimed = this.store.update(t.id, { attempts: t.attempts, from: ['queued'] }, { status: 'working', attempts, leaseUntil: this.leaseEnd(), reason: null, accountId }, this.iso());
    if (!claimed) return;
    let s: SessionInfo;
    try {
      s = await this.hub.rpc(t.nodeId, 'session.spawn', {
        accountId, cwd: t.cwd, name: `task-${t.id}`, model: t.model ?? undefined, role: 'worker', grant: 'observe',
        prompt: taskPrompt(t), appendSystemPrompt: taskCharter(t),
      });
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      this.log(`task ${t.id}: spawn failed (${why})`);
      if (attempts >= t.maxAttempts) this.finish(claimed, 'residual', { reason: 'spawn_failed' });
      else this.store.update(t.id, { attempts, from: ['working'] }, { status: 'queued', leaseUntil: null, reason: 'spawn_failed' }, this.iso());
      return;
    }
    const working = this.store.update(t.id, { attempts, from: ['working'] }, { sessionId: s.id }, this.iso());
    if (working) this.announce(working, 'task.started');
  }

  /** A session stopped (Claude Code's Stop hook): if it holds a working task, its claim is checked now. */
  private async stopped(sessionId: string): Promise<void> {
    const t = this.store.bySession(sessionId);
    if (!t || t.status !== 'working') return;
    const verifying = this.store.update(t.id, { attempts: t.attempts, from: ['working'] }, { status: 'verifying' }, this.iso());
    if (!verifying) return;
    this.announce(verifying, 'task.verifying');
    if (t.done.kind === 'owner') {
      const waiting = this.store.update(t.id, { attempts: t.attempts, from: ['verifying'] }, { status: 'suspended', reason: 'waiting for the owner' }, this.iso());
      if (waiting) this.announce(waiting, 'task.suspended');
      return;
    }
    let verdict: { pass: boolean; reason: string };
    try {
      const a = await this.hub.rpc(t.nodeId, 'session.check', { sessionId, path: t.done.path, contains: t.done.contains });
      verdict = checkVerdict(t.done, a);
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      if (/unknown method|unhandled/.test(why)) { this.finish(verifying, 'residual', { reason: 'check_unavailable' }); return; }
      this.log(`task ${t.id}: check failed to run (${why}); back to working, checked at the next stop`);
      this.store.update(t.id, { attempts: t.attempts, from: ['verifying'] }, { status: 'working', reason: 'check could not run' }, this.iso());
      return;
    }
    this.move(verifying, afterCheck(t, verdict), false);
  }

  /** Applies a move decided by the rules. `fresh`: a retry starts a new worker (after a lapse) rather than prompting the same one. */
  private move(t: TaskInfo, m: TaskMove, fresh: boolean): void {
    if (m.to === 'solved') { this.finish(t, 'solved', { reason: m.reason, verified: true }); return; }
    if (m.to === 'residual') { this.finish(t, 'residual', { reason: m.reason }); return; }
    if (fresh) {
      const q = this.store.update(t.id, { attempts: t.attempts }, { status: 'queued', sessionId: null, leaseUntil: null, reason: m.reason }, this.iso());
      if (q) this.announce(q, 'task.requeued');
      return;
    }
    const again = this.store.update(t.id, { attempts: t.attempts, from: ['verifying'] }, { status: 'working', attempts: t.attempts + 1, reason: m.reason, leaseUntil: this.leaseEnd() }, this.iso());
    if (!again || !t.sessionId) return;
    this.announce(again, 'task.retried');
    void this.hub.rpc(t.nodeId, 'session.submit', { sessionId: t.sessionId, text: retryPrompt(t, m.reason) })
      .catch((e: unknown) => this.log(`task ${t.id}: could not send the retry (${e instanceof Error ? e.message : e})`));
  }

  private finish(t: TaskInfo, status: 'solved' | 'residual' | 'canceled', p: { reason: string; verified?: boolean }): TaskInfo | null {
    const done = this.store.update(t.id, { attempts: t.attempts, from: ACTIVE_TASKS }, { status, reason: p.reason, verified: p.verified ?? false, leaseUntil: null, finishedAt: this.iso() }, this.iso());
    if (done) this.announce(done, `task.${status}`);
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
