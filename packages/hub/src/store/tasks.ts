// The hub's task records (RFC 002 A-4), on the hub's SQLite file: Mili's mailbox in Fleet's shape. A task has a key
// (the same key twice is the same task), a brief, a done-check, a lease while a worker holds it, attempts, a deadline
// and an outcome. Writes are guarded by the attempt they belong to, so a stale step (a worker that lost its lease)
// cannot overwrite a newer one. Pure storage: what happens next is decided in rules/tasks.ts, done in tasks/.
import type { DatabaseSync } from 'node:sqlite';
import type { DoneCheck, TaskInfo, TaskStatus } from '@fleet/protocol';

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
}

export type TaskPatch = Partial<Pick<TaskInfo, 'status' | 'sessionId' | 'accountId' | 'attempts' | 'leaseUntil' | 'reason' | 'verified' | 'finishedAt' | 'cwd' | 'startedAt' | 'checkedAt' | 'suggestionId' | 'startLost'>>;

const COLS: Record<keyof TaskPatch, string> = {
  status: 'status', sessionId: 'session_id', accountId: 'account_id', attempts: 'attempts', leaseUntil: 'lease_until',
  reason: 'reason', verified: 'verified', finishedAt: 'finished_at', cwd: 'cwd', startedAt: 'started_at', checkedAt: 'checked_at', suggestionId: 'suggestion_id', startLost: 'start_lost',
};

export const ACTIVE: readonly TaskStatus[] = ['queued', 'working', 'verifying', 'suspended'];

export class TaskStore {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, objective TEXT NOT NULL,
        output TEXT NOT NULL, done TEXT NOT NULL, node_id TEXT NOT NULL, cwd TEXT NOT NULL, account_id TEXT, model TEXT,
        session_id TEXT, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL,
        lease_until TEXT, deadline_at TEXT NOT NULL, reason TEXT, verified INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, finished_at TEXT, started_at TEXT, checked_at TEXT, suggestion_id INTEGER, start_lost INTEGER);
      CREATE INDEX IF NOT EXISTS tasks_status ON tasks(status, id);
    `);
    // A table made before these columns existed gets them.
    const have = new Set((db.prepare('PRAGMA table_info(tasks)').all() as Row[]).map((c) => String(c.name)));
    for (const [c, type] of [['started_at', 'TEXT'], ['checked_at', 'TEXT'], ['suggestion_id', 'INTEGER'], ['start_lost', 'INTEGER']]) if (!have.has(c)) db.exec(`ALTER TABLE tasks ADD COLUMN ${c} ${type}`);
  }

  /** Files a task, or returns the one already filed under its key (`existing`). */
  add(t: NewTask, now = new Date().toISOString()): { task: TaskInfo; existing: boolean } {
    const old = this.byKey(t.key);
    if (old) return { task: old, existing: true };
    const r = this.db.prepare(`INSERT INTO tasks (key, objective, output, done, node_id, cwd, account_id, model, status, max_attempts,
      deadline_at, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?)`)
      .run(t.key, t.objective, t.output, JSON.stringify(t.done), t.nodeId, t.cwd, t.accountId, t.model, t.maxAttempts, t.deadlineAt, t.createdBy, now, now);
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

  list(o: { active?: boolean; limit?: number } = {}): TaskInfo[] {
    const where = o.active ? `WHERE status IN (${ACTIVE.map(() => '?').join(',')})` : '';
    const args = o.active ? [...ACTIVE] : [];
    return (this.db.prepare(`SELECT * FROM tasks ${where} ORDER BY id DESC LIMIT ?`).all(...args, Math.min(o.limit ?? 50, 200)) as Row[]).map(toTask);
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
    createdBy: String(r.created_by), createdAt: String(r.created_at), updatedAt: String(r.updated_at),
    startedAt: (r.started_at as string) ?? null, checkedAt: (r.checked_at as string) ?? null,
    suggestionId: r.suggestion_id === null || r.suggestion_id === undefined ? null : Number(r.suggestion_id), startLost: Boolean(r.start_lost), finishedAt: (r.finished_at as string) ?? null,
  };
}
