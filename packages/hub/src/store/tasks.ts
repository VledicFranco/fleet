// The hub's task records (RFC 002 A-4), on the hub's SQLite file: Mili's mailbox in Fleet's shape. A task has a key
// (the same key twice is the same task), a brief, a done-check, a lease while a worker holds it, attempts, a deadline
// and an outcome. Writes are guarded by the attempt they belong to, so a stale step (a worker that lost its lease)
// cannot overwrite a newer one. Pure storage: what happens next is decided in rules/tasks.ts, done in tasks/.
import type { DatabaseSync } from 'node:sqlite';
import type { DoneCheck, TaskInfo, TaskStatus, WrittenWith } from '@fleet/protocol';
import { addColumns, writtenWith } from './columns.ts';

type Row = Record<string, unknown>;

export interface NewTask {
  key: string;
  objective: string;
  output: string;
  done: DoneCheck;
  nodeId: string;
  cwd: string;
  accountId: string | null;
  model: string | null;
  maxAttempts: number;
  deadlineAt: string;
  createdBy: string;
  integrity?: WrittenWith;
}

/**
 * Three things stay on this record, and nobody outside the hub is told. `stopOwed`: Fleet ended the task and its worker
 * is still to be stopped (A-24). `ownerWrote`: '' as a hub that notes where the owner writes starts a worker for it.
 * `briefOwed`: the worker that was never told the task (`briefUntold`), null once it is.
 * `toldIn` is written with the end: 0 where the supervisor is still to be told of it, null where nobody is (A-25); what became of that `told` and `untoldYet` write.
 */
export type TaskPatch = Partial<Pick<TaskInfo, 'status' | 'sessionId' | 'accountId' | 'attempts' | 'leaseUntil' | 'reason' | 'verified' | 'finishedAt' | 'cwd' | 'startedAt' | 'checkedAt' | 'suggestionId' | 'startLost'> & { stopOwed: boolean; ownerWrote: ''; briefOwed: string | null; toldIn: 0 | null }>;

/**
 * An ended task whose worker is still to be stopped. `asked`: Fleet's last stop may end it, or did. `ownerWrote`: the
 * session of it the owner wrote in, '' for none, null where nobody noted it: a release before A-24 started its worker.
 */
export type OwedStop = TaskInfo & { asked: boolean; ownerWrote: string | null };

/** `told_in` of an end she is still to be told of, but not by itself: so many notes on it did not go in that it goes along with a later one. The page is told of it as of any she is still to be told of. */
const GIVEN_UP = -1;

const COLS: Record<keyof TaskPatch, string> = {
  status: 'status', sessionId: 'session_id', accountId: 'account_id', attempts: 'attempts', leaseUntil: 'lease_until',
  reason: 'reason', verified: 'verified', finishedAt: 'finished_at', cwd: 'cwd', startedAt: 'started_at', checkedAt: 'checked_at', suggestionId: 'suggestion_id', startLost: 'start_lost', stopOwed: 'stop_owed', ownerWrote: 'owner_wrote',
  briefOwed: 'brief_owed', toldIn: 'told_in',
};

export const ACTIVE: readonly TaskStatus[] = ['queued', 'working', 'verifying', 'suspended'];

export class TaskStore {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, objective TEXT NOT NULL,
        output TEXT NOT NULL, done TEXT NOT NULL, node_id TEXT NOT NULL, cwd TEXT NOT NULL, account_id TEXT, model TEXT,
        session_id TEXT, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL,
        lease_until TEXT, deadline_at TEXT NOT NULL, reason TEXT, verified INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, finished_at TEXT, started_at TEXT, checked_at TEXT, suggestion_id INTEGER, start_lost INTEGER, stop_owed INTEGER, owner_wrote TEXT, brief_owed TEXT, told_in INTEGER);
      CREATE INDEX IF NOT EXISTS tasks_status ON tasks(status, id);
    `);
    // A table made before these columns existed gets them.
    addColumns(db, 'tasks', { started_at: 'TEXT', checked_at: 'TEXT', suggestion_id: 'INTEGER', start_lost: 'INTEGER', integrity: 'TEXT', stop_owed: 'INTEGER', owner_wrote: 'TEXT', brief_owed: 'TEXT', told_in: 'INTEGER' });
    db.exec('CREATE INDEX IF NOT EXISTS tasks_stop_owed ON tasks(id) WHERE stop_owed > 0'); // 1: owed; 2: and asked for
    db.exec('CREATE INDEX IF NOT EXISTS tasks_told_in ON tasks(told_in) WHERE told_in IS NOT NULL'); // 0: still to be told, GIVEN_UP: with a later note
  }

  /** Files a task, or returns the one already filed under its key (`existing`). */
  add(t: NewTask, now = new Date().toISOString()): { task: TaskInfo; existing: boolean } {
    const old = this.byKey(t.key);
    if (old) return { task: old, existing: true };
    const r = this.db.prepare(`INSERT INTO tasks (key, objective, output, done, node_id, cwd, account_id, model, status, max_attempts,
      deadline_at, created_by, integrity, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?)`)
      .run(t.key, t.objective, t.output, JSON.stringify(t.done), t.nodeId, t.cwd, t.accountId, t.model, t.maxAttempts, t.deadlineAt, t.createdBy, t.integrity ?? null, now, now);
    return { task: this.get(Number(r.lastInsertRowid))!, existing: false };
  }

  get(id: number): TaskInfo | null {
    const r = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Row | undefined;
    return r ? toTask(r) : null;
  }

  byKey(key: string): TaskInfo | null {
    const r = this.db.prepare('SELECT * FROM tasks WHERE key = ?').get(key) as Row | undefined;
    return r ? toTask(r) : null;
  }

  bySession(sessionId: string): TaskInfo | null {
    const r = this.db.prepare(`SELECT * FROM tasks WHERE session_id = ? AND status IN (${ACTIVE.map(() => '?').join(',')}) ORDER BY id DESC LIMIT 1`).get(sessionId, ...ACTIVE) as Row | undefined;
    return r ? toTask(r) : null;
  }

  /**
   * The newest first: all of them, or those that go on (`active`) and those whose end the owner has yet to see (`unseen`: the last reply of the supervisor's they saw; protocol
   * `endUnseen`). With both, those that go on come before any that ended, so that `limit` leaves none of them out for one.
   */
  list(o: { active?: boolean; unseen?: number; limit?: number } = {}): TaskInfo[] {
    const goesOn = `status IN (${ACTIVE.map(() => '?').join(',')})`, both = o.active && o.unseen !== undefined;
    const some = [...(o.active ? [goesOn] : []), ...(o.unseen === undefined ? [] : ['told_in <= 0 OR told_in > ?'])];
    const args = [...(o.active ? ACTIVE : []), ...(o.unseen === undefined ? [] : [o.unseen]), ...(both ? ACTIVE : [])];
    return (this.db.prepare(`SELECT * FROM tasks ${some.length ? `WHERE ${some.join(' OR ')}` : ''} ORDER BY ${both ? `${goesOn} DESC, ` : ''}id DESC LIMIT ?`).all(...args, Math.min(o.limit ?? 50, 200)) as Row[]).map(toTask);
  }

  /** The ended tasks the supervisor is still to be told of, the oldest first. */
  untold(): TaskInfo[] { return (this.db.prepare('SELECT * FROM tasks WHERE told_in <= 0 ORDER BY id').all() as Row[]).map(toTask); }

  /** By this event she was told that these ended. */
  told(ids: readonly number[], event: number): void {
    const write = this.db.prepare('UPDATE tasks SET told_in = ? WHERE id = ? AND told_in IS NOT NULL');
    for (const id of ids) write.run(event, id);
  }

  /** After all she was not told of these, and is still to be: of those `givenUp` with a later note only. */
  untoldYet(ids: readonly number[], givenUp: readonly number[] = []): void {
    this.told(ids, 0);
    this.told(givenUp, GIVEN_UP);
  }

  /** Whether she is still to be told that this one ended, and no note is tried for it alone any more. */
  givenUp(id: number): boolean { return this.db.prepare('SELECT 1 FROM tasks WHERE id = ? AND told_in = ?').get(id, GIVEN_UP) !== undefined; }

  /** Whether the stop of this task's worker is still owed. */
  owes(id: number): boolean { return this.db.prepare('SELECT 1 FROM tasks WHERE id = ? AND stop_owed > 0').get(id) !== undefined; }

  /** The ended tasks whose worker is still to be stopped, the oldest first. */
  owed(): OwedStop[] {
    return (this.db.prepare('SELECT * FROM tasks WHERE stop_owed > 0 ORDER BY id').all() as Row[]).map((r) => ({ ...toTask(r), asked: Number(r.stop_owed) > 1, ownerWrote: (r.owner_wrote as string) ?? null }));
  }

  /**
   * The stop owed is asked for in this session (`may`: it may end it), or is known to have done nothing, or somebody else's came
   * after it: whichever hub sees the session end then knows whether Fleet ended it. A worker whose start was never answered is on
   * the record from here on.
   */
  stopAsked(id: number, sessionId: string, may: boolean): void {
    this.db.prepare('UPDATE tasks SET stop_owed = ?, session_id = coalesce(session_id, ?) WHERE id = ? AND stop_owed > 0').run(may ? 2 : 1, sessionId, id);
  }

  /** Its worker has ended, or stays: no stop is owed any more. False when none was. */
  stopSettled(id: number): boolean {
    return this.db.prepare('UPDATE tasks SET stop_owed = NULL WHERE id = ? AND stop_owed > 0').run(id).changes > 0;
  }

  /**
   * The owner wrote in this session, the task's worker as far as is known: kept while the task runs or its stop is owed.
   * By the session, since a worker that went away is replaced by one they never wrote in; and apart from `update`, since
   * the hub that hears their keys need not be the one that ends the task (ADR-006).
   */
  ownerWrote(id: number, sessionId: string): void {
    this.db.prepare(`UPDATE tasks SET owner_wrote = ? WHERE id = ? AND (session_id IS NULL OR session_id = ?) AND owner_wrote IS NOT ?
      AND (stop_owed > 0 OR status IN (${ACTIVE.map(() => '?').join(',')}))`).run(sessionId, id, sessionId, sessionId, ...ACTIVE);
  }

  /** This session's first prompt never went in: the task's brief, where it is the worker of one at work. By the session, as `ownerWrote`: another worker has its own. */
  briefUntold(id: number, sessionId: string): void {
    this.db.prepare(`UPDATE tasks SET brief_owed = ? WHERE id = ? AND status IN (${ACTIVE.map(() => '?').join(',')})`).run(sessionId, id, ...ACTIVE);
  }

  /** Whether the task's worker was never told it. */
  owesBrief(id: number): boolean {
    return this.db.prepare('SELECT 1 FROM tasks WHERE id = ? AND brief_owed = session_id').get(id) !== undefined;
  }

  /** How many tasks were filed since `since` (an ISO time). */
  countSince(since: string): number {
    return Number((this.db.prepare('SELECT count(*) n FROM tasks WHERE created_at >= ?').get(since) as Row).n);
  }

  /**
   * Applies a change only while the task is still at `attempts` and in `from` (when given): returns the new record,
   * or null when a newer step got there first.
   */
  update(id: number, guard: { attempts: number; from?: readonly TaskStatus[] }, patch: TaskPatch, now = new Date().toISOString()): TaskInfo | null {
    const keys = Object.keys(patch) as (keyof TaskPatch)[];
    const sets = keys.map((k) => `${COLS[k]} = ?`);
    const vals = keys.map((k) => { const v = patch[k]; return typeof v === 'boolean' ? Number(v) : (v ?? null); });
    const from = guard.from ? ` AND status IN (${guard.from.map(() => '?').join(',')})` : '';
    const r = this.db.prepare(`UPDATE tasks SET ${[...sets, 'updated_at = ?'].join(', ')} WHERE id = ? AND attempts = ?${from}`)
      .run(...vals, now, id, guard.attempts, ...(guard.from ?? []));
    return r.changes ? this.get(id) : null;
  }
}

function toTask(r: Row): TaskInfo {
  return {
    id: Number(r.id), key: String(r.key), objective: String(r.objective), output: String(r.output), done: JSON.parse(String(r.done)),
    nodeId: String(r.node_id), cwd: String(r.cwd), accountId: (r.account_id as string) ?? null, model: (r.model as string) ?? null,
    sessionId: (r.session_id as string) ?? null, status: r.status as TaskStatus, attempts: Number(r.attempts), maxAttempts: Number(r.max_attempts),
    leaseUntil: (r.lease_until as string) ?? null, deadlineAt: String(r.deadline_at), reason: (r.reason as string) ?? null, verified: Boolean(r.verified),
    createdBy: String(r.created_by), integrity: writtenWith(r.integrity), createdAt: String(r.created_at), updatedAt: String(r.updated_at),
    startedAt: (r.started_at as string) ?? null, checkedAt: (r.checked_at as string) ?? null,
    suggestionId: r.suggestion_id === null || r.suggestion_id === undefined ? null : Number(r.suggestion_id), startLost: Boolean(r.start_lost), finishedAt: (r.finished_at as string) ?? null,
    ...(r.told_in === null || r.told_in === undefined ? {} : { toldIn: Number(r.told_in) > 0 ? Number(r.told_in) : null }),
  };
}
